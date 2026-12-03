// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildSessionExport } from '../electron/services/export'
import { SessionStore } from '../electron/services/session-store'
import { makeFrame, makeMessage, stubEngine, text } from './helpers'

describe('buildSessionExport', () => {
  let dir: string
  let store: SessionStore

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'acv-export-'))
    store = new SessionStore({ root: dir })
    await store.init()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('exports a replayable seed that excludes dropped messages', async () => {
    const session = await store.createSession({ title: '导出测试' })
    const user = makeMessage('user', [text('hello')])
    const reply = makeMessage('assistant', [text('world')])
    await store.addFrame(
      makeFrame(session.id, [user, reply], {
        system: 'be nice',
        request: { endpoint: '/v1/chat/completions', stream: true, temperature: 0.1 }
      }),
      10
    )
    await store.setAnnotation({
      sessionId: session.id,
      messageId: reply.id,
      fingerprint: reply.fingerprint,
      role: 'assistant',
      preview: 'world',
      decision: 'drop'
    })

    const payload = await buildSessionExport(
      store,
      stubEngine,
      session.id,
      'seed',
      () => new Date()
    )
    const body = JSON.parse(payload.content) as {
      messages: { role: string }[]
      temperature: number
    }

    expect(payload.filename.endsWith('.seed.json')).toBe(true)
    expect(body.messages).toEqual([
      { role: 'system', content: 'be nice' },
      { role: 'user', content: 'hello' }
    ])
    expect(body.temperature).toBe(0.1)
  })

  it('exports a human-readable markdown snapshot with decisions', async () => {
    const session = await store.createSession({ title: 'Markdown' })
    await store.addFrame(
      makeFrame(session.id, [
        makeMessage('user', [text('hello')]),
        makeMessage('assistant', [text('world')])
      ]),
      10
    )

    const payload = await buildSessionExport(
      store,
      stubEngine,
      session.id,
      'markdown',
      () => new Date()
    )
    expect(payload.filename.endsWith('.md')).toBe(true)
    expect(payload.content).toContain('# Markdown')
    expect(payload.content).toContain('## System')
    expect(payload.content).toContain('hello')
  })

  it('refuses to export a structurally invalid context', async () => {
    const session = await store.createSession({ title: 'broken' })
    await store.addFrame(
      makeFrame(session.id, [makeMessage('assistant', [text('no user')])], {
        response: { status: 'error' }
      }),
      10
    )

    await expect(
      buildSessionExport(store, stubEngine, session.id, 'seed', () => new Date())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' })
  })

  it('reports an empty session instead of exporting nothing', async () => {
    const session = await store.createSession()
    await expect(
      buildSessionExport(store, stubEngine, session.id, 'seed', () => new Date())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
