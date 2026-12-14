// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectImportRequests, importSessionFromFile } from '../electron/services/import'
import { SessionStore } from '../electron/services/session-store'
import { engine } from './helpers'

function body(userText: string, replyText?: string) {
  const messages: Array<Record<string, unknown>> = [{ role: 'user', content: userText }]
  if (replyText) messages.push({ role: 'assistant', content: replyText })
  return { model: 'deepseek-chat', messages }
}

describe('collectImportRequests', () => {
  it('accepts a single request body (seed.json)', () => {
    const payload = collectImportRequests(body('hi'))
    expect(payload?.requests).toHaveLength(1)
  })

  it('accepts arrays and objects with requests/frames', () => {
    expect(collectImportRequests([body('a'), body('b')])?.requests).toHaveLength(2)
    const wrapped = collectImportRequests({ title: '导入', requests: [body('a')] })
    expect(wrapped?.title).toBe('导入')
    expect(wrapped?.requests).toHaveLength(1)
    expect(collectImportRequests({ frames: [body('a')] })?.requests).toHaveLength(1)
  })

  it('rejects unrecognized payloads', () => {
    expect(collectImportRequests({ foo: 1 })).toBeNull()
    expect(collectImportRequests(null)).toBeNull()
    expect(collectImportRequests('text')).toBeNull()
  })
})

describe('importSessionFromFile', () => {
  let dir: string
  let store: SessionStore

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'acv-import-'))
    store = new SessionStore({ root: dir })
    await store.init()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const write = async (name: string, value: unknown): Promise<string> => {
    const path = join(dir, name)
    await writeFile(path, JSON.stringify(value), 'utf8')
    return path
  }

  it('imports a seed file as a session with one frame', async () => {
    const path = await write('seed.json', {
      model: 'deepseek-chat',
      messages: [
        { role: 'system', content: 'be nice' },
        { role: 'user', content: '你好' }
      ]
    })

    const result = await importSessionFromFile({
      store,
      engine,
      filePath: path,
      now: () => new Date()
    })
    expect(result.frameCount).toBe(1)
    expect(result.session.title).toBe('你好')

    const frames = await store.listFrames(result.session.id)
    expect(frames).toHaveLength(1)
    const frame = await store.getFrame(result.session.id, frames[0].id)
    expect(frame?.system).toBe('be nice')
    expect(frame?.messages.map((message) => message.role)).toEqual(['user'])
    expect(frame?.usage?.source).toBe('estimate')
  })

  it('imports multiple requests in order, newest last', async () => {
    const path = await write('session.json', {
      version: 1,
      title: '导出的对话',
      requests: [body('第一轮', '回答一'), body('第二轮', '回答二')]
    })

    const result = await importSessionFromFile({
      store,
      engine,
      filePath: path,
      now: () => new Date()
    })
    expect(result.frameCount).toBe(2)
    expect(result.session.title).toBe('导出的对话')

    const frames = await store.listFrames(result.session.id)
    expect(frames).toHaveLength(2)
    // 最新一帧在最前
    const newest = await store.getFrame(result.session.id, frames[0].id)
    expect(newest?.messages.at(-1)?.role).toBe('assistant')
    const base = await store.conversationBase(result.session.id)
    expect(base.at(-1)?.role).toBe('assistant')
  })

  it('rejects files without recognizable messages', async () => {
    const path = await write('bad.json', { foo: 'bar' })
    await expect(
      importSessionFromFile({ store, engine, filePath: path, now: () => new Date() })
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
