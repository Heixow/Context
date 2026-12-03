// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { AppConfig, AppEvent } from '../shared/types'
import { ChatPipeline } from '../electron/services/chat-pipeline'
import { DEFAULT_CONFIG } from '../electron/services/config'
import type { ChatClient, UpstreamHandlers, UpstreamResult } from '../electron/services/upstream'
import type { ChatRequest } from '../electron/services/upstream'
import { SessionStore } from '../electron/services/session-store'
import { makeFrame, makeMessage, stubEngine, text } from './helpers'

type Behavior = (
  request: ChatRequest,
  handlers: UpstreamHandlers,
  signal: AbortSignal
) => Promise<UpstreamResult>

class FakeClient implements ChatClient {
  readonly requests: ChatRequest[] = []
  constructor(private readonly behavior: Behavior) {}

  stream(
    request: ChatRequest,
    handlers: UpstreamHandlers,
    signal: AbortSignal
  ): Promise<UpstreamResult> {
    this.requests.push(request)
    return this.behavior(request, handlers, signal)
  }
}

async function waitForEvent(
  events: AppEvent[],
  predicate: (event: AppEvent) => boolean,
  timeoutMs = 3000
): Promise<AppEvent> {
  const started = Date.now()
  for (;;) {
    const found = events.find(predicate)
    if (found) return found
    if (Date.now() - started > timeoutMs) throw new Error('event timeout')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('ChatPipeline', () => {
  let dir: string
  let store: SessionStore
  let events: AppEvent[]
  let config: AppConfig
  let client: FakeClient
  let pipeline: ChatPipeline

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'acv-pipeline-'))
    store = new SessionStore({ root: dir })
    await store.init()
    events = []
    config = structuredClone(DEFAULT_CONFIG)
    config.provider.model = 'test-model'
    config.matching.policy = 'auto'

    client = new FakeClient(async (_request, handlers) => {
      handlers.onDelta('hi')
      handlers.onDelta('!')
      return {
        text: 'hi!',
        toolCalls: [],
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12, source: 'api' },
        finishReason: 'stop'
      }
    })

    pipeline = new ChatPipeline({
      store,
      engine: stubEngine,
      config: async () => config,
      apiKey: async () => 'sk-test',
      emit: (event) => events.push(event),
      createClient: () => client
    })
  })

  afterEach(async () => {
    pipeline.cancelAll()
    await rm(dir, { recursive: true, force: true })
  })

  it('persists a frame and continues from the completed turn', async () => {
    const first = await pipeline.send({ sessionId: null, text: 'hello' })
    expect(first.status).toBe('started')
    if (first.status !== 'started') return

    const done = await waitForEvent(
      events,
      (event) => event.type === 'chat:done' && event.requestId === first.requestId
    )
    expect(done.type).toBe('chat:done')

    const firstFrame = await store.getFrame(first.sessionId, first.frameId)
    expect(firstFrame?.messages.map((message) => message.role)).toEqual(['user'])
    expect(firstFrame?.response?.status).toBe('ok')
    expect(firstFrame?.response?.message?.blocks[0]).toMatchObject({ type: 'text', text: 'hi!' })
    expect(firstFrame?.usage).toMatchObject({ promptTokens: 10, completionTokens: 2 })

    const second = await pipeline.send({ sessionId: first.sessionId, text: 'again' })
    expect(second.status).toBe('started')
    if (second.status !== 'started') return
    await waitForEvent(
      events,
      (event) => event.type === 'chat:done' && event.requestId === second.requestId
    )

    const secondFrame = await store.getFrame(second.sessionId, second.frameId)
    expect(secondFrame?.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user'
    ])
    expect(client.requests).toHaveLength(2)
  })

  it('asks for confirmation in suggest mode and honors confirmed drops', async () => {
    config.matching.policy = 'suggest'
    const session = await store.createSession({ title: 'suggest' })
    const oldUser = makeMessage('user', [text('old question')])
    const oldReply = makeMessage('assistant', [text('old answer')])
    await store.addFrame(
      makeFrame(session.id, [oldUser, oldReply], { response: { status: 'error' } }),
      10
    )
    await store.setAnnotation({
      sessionId: session.id,
      messageId: oldReply.id,
      fingerprint: oldReply.fingerprint,
      role: 'assistant',
      preview: 'old answer',
      decision: 'drop'
    })

    const pending = await pipeline.send({ sessionId: session.id, text: 'new question' })
    expect(pending.status).toBe('needs_confirmation')
    if (pending.status !== 'needs_confirmation') return
    expect(pending.preview.dropCandidates).toEqual([oldReply.fingerprint])
    expect(client.requests).toHaveLength(0)

    const confirmed = await pipeline.send({
      sessionId: session.id,
      text: 'new question',
      confirmed: true
    })
    expect(confirmed.status).toBe('started')
    if (confirmed.status !== 'started') return
    await waitForEvent(
      events,
      (event) => event.type === 'chat:done' && event.requestId === confirmed.requestId
    )

    const frame = await store.getFrame(confirmed.sessionId, confirmed.frameId)
    expect(frame?.messages.map((message) => message.id)).toEqual([oldUser.id, expect.any(String)])
    expect(frame?.messages.some((message) => message.id === oldReply.id)).toBe(false)
  })

  it('lets an explicit empty drop list override stored annotations', async () => {
    const session = await store.createSession({ title: 'override' })
    const oldUser = makeMessage('user', [text('old question')])
    const oldReply = makeMessage('assistant', [text('old answer')])
    await store.addFrame(
      makeFrame(session.id, [oldUser, oldReply], { response: { status: 'error' } }),
      10
    )
    await store.setAnnotation({
      sessionId: session.id,
      messageId: oldReply.id,
      fingerprint: oldReply.fingerprint,
      role: 'assistant',
      preview: 'old answer',
      decision: 'drop'
    })

    const result = await pipeline.send({
      sessionId: session.id,
      text: 'keep everything',
      dropFingerprints: []
    })
    expect(result.status).toBe('started')
    if (result.status !== 'started') return
    await waitForEvent(
      events,
      (event) => event.type === 'chat:done' && event.requestId === result.requestId
    )

    const frame = await store.getFrame(result.sessionId, result.frameId)
    expect(frame?.messages.map((message) => message.id)).toEqual([
      oldUser.id,
      oldReply.id,
      expect.any(String)
    ])
  })

  it('never drops the message the user just typed', async () => {
    const session = await store.createSession({ title: 'repeat' })
    const oldUser = makeMessage('user', [text('repeat')])
    await store.addFrame(makeFrame(session.id, [oldUser], { response: { status: 'error' } }), 10)
    await store.setAnnotation({
      sessionId: session.id,
      messageId: oldUser.id,
      fingerprint: oldUser.fingerprint,
      role: 'user',
      preview: 'repeat',
      decision: 'drop'
    })

    const result = await pipeline.send({ sessionId: session.id, text: 'repeat' })
    expect(result.status).toBe('started')
    if (result.status !== 'started') return
    await waitForEvent(
      events,
      (event) => event.type === 'chat:done' && event.requestId === result.requestId
    )

    const frame = await store.getFrame(result.sessionId, result.frameId)
    expect(frame?.messages).toHaveLength(1)
    expect(frame?.messages[0].id).not.toBe(oldUser.id)
  })

  it('blocks a send whose context fails structural validation', async () => {
    const session = await store.createSession({ title: 'broken' })
    const assistantOnly = makeMessage('assistant', [text('no user before me')])
    await store.addFrame(
      makeFrame(session.id, [assistantOnly], { response: { status: 'error' } }),
      10
    )

    await expect(pipeline.send({ sessionId: session.id, text: 'hello' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    })
    expect(client.requests).toHaveLength(0)
  })

  it('records cancellation as an aborted frame', async () => {
    client = new FakeClient(
      (_request, _handlers, signal) =>
        new Promise<UpstreamResult>((_resolve, reject) => {
          const abort = () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            reject(error)
          }
          if (signal.aborted) {
            abort()
            return
          }
          signal.addEventListener('abort', abort)
        })
    )
    pipeline = new ChatPipeline({
      store,
      engine: stubEngine,
      config: async () => config,
      apiKey: async () => 'sk-test',
      emit: (event) => events.push(event),
      createClient: () => client
    })

    const result = await pipeline.send({ sessionId: null, text: 'long request' })
    expect(result.status).toBe('started')
    if (result.status !== 'started') return

    expect(pipeline.cancel(result.requestId)).toBe(true)
    const errorEvent = await waitForEvent(
      events,
      (event) => event.type === 'chat:error' && event.requestId === result.requestId
    )
    expect(errorEvent.type).toBe('chat:error')
    if (errorEvent.type === 'chat:error') expect(errorEvent.error.code).toBe('ABORTED')

    const frame = await store.getFrame(result.sessionId, result.frameId)
    expect(frame?.response?.status).toBe('aborted')
  })
})
