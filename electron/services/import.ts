import { readFile } from 'node:fs/promises'
import { isRecord, parseChatRequestBody, type ParsedRequest } from '@shared/lib'
import type { CapturedFrame, SessionImportResult } from '../../shared/types'
import type { Engine } from '../../shared/engine'
import { AppError } from './errors'
import { newId } from './ids'
import type { SessionStore } from './session-store'

interface ImportPayload {
  title?: string
  requests: unknown[]
}

/**
 * 识别导入文件的结构，支持三种写法：
 * 1. 单个 OpenAI 兼容请求体（即导出的 seed.json）→ 一帧；
 * 2. 请求体数组 → 多帧；
 * 3. `{ version, title, requests | frames: [请求体...] }` → 多帧，可带标题。
 */
export function collectImportRequests(raw: unknown): ImportPayload | null {
  if (Array.isArray(raw)) return { requests: raw }
  if (!isRecord(raw)) return null

  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined
  const list = Array.isArray(raw.requests)
    ? raw.requests
    : Array.isArray(raw.frames)
      ? raw.frames
      : null
  if (list) return { title, requests: list }
  // 单个请求体：带 messages 数组的对象
  if (Array.isArray(raw.messages)) return { title, requests: [raw] }
  return null
}

function deriveTitle(parsed: ParsedRequest[]): string | null {
  for (const request of [...parsed].reverse()) {
    const user = [...request.messages].reverse().find((message) => message.role === 'user')
    if (!user) continue
    const text = user.blocks
      .filter((block) => block.type === 'text')
      .map((block) => (block.type === 'text' ? block.text : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (text) return text.length > 30 ? `${text.slice(0, 30)}…` : text
  }
  return null
}

export interface ImportSessionOptions {
  store: SessionStore
  engine: Engine
  filePath: string
  now: () => Date
}

/**
 * 从 JSON 文件导入一个会话：解析文件里的请求体，逐条落成帧，
 * 让「会话」与「上下文」一起进入应用，可直接查看与继续对话。
 */
export async function importSessionFromFile(
  options: ImportSessionOptions
): Promise<SessionImportResult> {
  const { store, engine, filePath, now } = options

  let raw: unknown
  try {
    raw = JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    throw new AppError('INVALID_INPUT', `无法读取导入文件: ${(error as Error).message}`)
  }

  const payload = collectImportRequests(raw)
  if (!payload || payload.requests.length === 0) {
    throw new AppError('INVALID_INPUT', '导入文件里没有可识别的对话内容（需要 messages 数组）')
  }

  const deps = { engine, now, newId: () => newId('msg') }
  const parsed = payload.requests
    .map((request) => parseChatRequestBody(request, deps))
    .filter((request): request is ParsedRequest => request !== null)
  if (parsed.length === 0) {
    throw new AppError('INVALID_INPUT', '导入文件里的 messages 无法被识别为对话')
  }

  const session = await store.createSession({
    title: payload.title ?? deriveTitle(parsed) ?? '导入的会话',
    system: parsed[0].system ?? '',
    kind: 'chat'
  })

  let frameCount = 0
  for (const [index, request] of parsed.entries()) {
    const timestamp = new Date(now().getTime() + index).toISOString()
    const promptTokens =
      (request.system ? engine.estimateTokens(request.system) : 0) +
      request.messages.reduce((total, message) => total + message.tokenEstimate, 0)

    const frame: CapturedFrame = {
      id: newId('frm'),
      sessionId: session.id,
      source: 'chat',
      createdAt: timestamp,
      completedAt: timestamp,
      model: request.model || '导入',
      system: request.system,
      tools: request.tools,
      messages: request.messages,
      usage: {
        promptTokens,
        completionTokens: 0,
        totalTokens: promptTokens,
        source: 'estimate'
      },
      request: request.request,
      response: { status: 'ok' }
    }

    // 导入的帧全部保留，不按会话容量淘汰。
    await store.addFrame(frame, Number.MAX_SAFE_INTEGER)
    frameCount += 1
  }

  return {
    session: await store.getSession(session.id),
    frameCount,
    path: filePath
  }
}
