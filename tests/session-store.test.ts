// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SessionStore } from '../electron/services/session-store'
import { makeFrame, makeMessage, text } from './helpers'

describe('SessionStore', () => {
  let dir: string
  let store: SessionStore
  let tick = 0

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'acv-store-'))
    tick = 0
    store = new SessionStore({
      root: dir,
      now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++))
    })
    await store.init()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('creates and lists sessions', async () => {
    const session = await store.createSession({ title: '  第一个   会话  ' })
    expect(session.title).toBe('第一个 会话')
    expect(session.kind).toBe('chat')

    const sessions = await store.listSessions()
    expect(sessions.map((item) => item.id)).toEqual([session.id])
  })

  it('evicts the oldest frame but keeps annotations in the sidecar', async () => {
    const session = await store.createSession()
    const first = makeFrame(session.id, [makeMessage('user', [text('first')])])
    const second = makeFrame(session.id, [makeMessage('user', [text('second')])])
    const third = makeFrame(session.id, [makeMessage('user', [text('third')])])

    await store.addFrame(first, 2)
    await store.setAnnotation({
      sessionId: session.id,
      messageId: first.messages[0].id,
      fingerprint: first.messages[0].fingerprint,
      role: 'user',
      preview: 'first',
      decision: 'drop'
    })

    await store.addFrame(second, 2)
    const result = await store.addFrame(third, 2)

    expect(result.evicted).toEqual([first.id])
    const frames = await store.listFrames(session.id)
    expect(frames.map((frame) => frame.id)).toEqual([third.id, second.id])
    expect(await store.getFrame(session.id, first.id)).toBeNull()

    const selection = await store.readSelection(session.id)
    expect(selection.annotations[first.messages[0].fingerprint]?.decision).toBe('drop')
  })

  it('builds conversation base from the latest frame and successful reply', async () => {
    const session = await store.createSession()
    const user = makeMessage('user', [text('hi')])
    const reply = makeMessage('assistant', [text('hello')])
    const frame = makeFrame(session.id, [user], {
      response: { status: 'ok', message: reply }
    })
    await store.addFrame(frame, 10)

    const base = await store.conversationBase(session.id)
    expect(base.map((message) => message.id)).toEqual([user.id, reply.id])
  })

  it('keeps user input from a failed frame but not the partial reply', async () => {
    const session = await store.createSession()
    const user = makeMessage('user', [text('hi')])
    await store.addFrame(
      makeFrame(session.id, [user], { response: { status: 'error', error: 'boom' } }),
      10
    )

    const base = await store.conversationBase(session.id)
    expect(base.map((message) => message.id)).toEqual([user.id])
  })

  it('moves proxy frames into a chat session', async () => {
    const source = await store.createSession({ title: '代理', kind: 'proxy' })
    const target = await store.createSession({ title: '目标' })
    const first = makeFrame(source.id, [makeMessage('user', [text('one')])], {
      source: 'proxy'
    })
    const second = makeFrame(source.id, [makeMessage('user', [text('two')])], {
      source: 'proxy'
    })
    await store.addFrame(first, 10)
    await store.addFrame(second, 10)

    await store.moveFrames(source.id, [second.id], target.id)

    expect((await store.listFrames(source.id)).map((frame) => frame.id)).toEqual([first.id])
    expect((await store.listFrames(target.id)).map((frame) => frame.id)).toEqual([second.id])
    const moved = await store.getFrame(target.id, second.id)
    expect(moved?.sessionId).toBe(target.id)
  })

  it('rebuilds a corrupt frame index from frame bodies', async () => {
    const session = await store.createSession()
    const frame = makeFrame(session.id, [makeMessage('user', [text('hi')])])
    await store.addFrame(frame, 10)

    await writeFile(join(dir, 'frames', session.id, 'index.json'), 'not-json', 'utf8')

    const frames = await store.listFrames(session.id)
    expect(frames.map((item) => item.id)).toEqual([frame.id])
  })
})
