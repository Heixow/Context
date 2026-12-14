import type { Engine } from '../../shared/engine'
import { AppError } from './errors'
import type { SessionStore } from './session-store'

export type ExportKind = 'markdown' | 'seed'

export interface ExportPayload {
  content: string
  filename: string
  mime: string
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > 0 ? cleaned.slice(0, 40) : 'context'
}

function timestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours()
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/**
 * 导出前必须通过结构校验；校验失败返回精确定位，不生成半成品文件。
 */
export async function buildSessionExport(
  store: SessionStore,
  engine: Engine,
  sessionId: string,
  kind: ExportKind,
  now: () => Date
): Promise<ExportPayload> {
  const session = await store.getSession(sessionId)
  const frame = await store.latestFrame(sessionId)
  if (!frame) throw new AppError('NOT_FOUND', '该会话还没有可导出的帧')

  const selectionFile = await store.readSelection(sessionId)
  const selection = engine.mergeSelection(selectionFile.annotations)
  const applied = engine.applyMatches(frame.messages, selection)
  const validation = engine.validate(applied.messages)
  if (!validation.ok) {
    throw new AppError('VALIDATION_FAILED', '导出前结构校验未通过', {
      issues: validation.issues
    })
  }

  const stamp = timestamp(now())
  if (kind === 'markdown') {
    return {
      content: engine.buildMarkdown({
        frame,
        messages: frame.messages,
        sessionTitle: session.title,
        selection
      }),
      filename: `${sanitizeFilename(session.title)}-${stamp}.md`,
      mime: 'text/markdown'
    }
  }

  const body = engine.buildSeed({
    model: frame.model,
    system: frame.system,
    messages: applied.messages,
    tools: frame.tools,
    request: frame.request
  })
  return {
    content: `${JSON.stringify(body, null, 2)}\n`,
    filename: `${sanitizeFilename(session.title)}-${stamp}.seed.json`,
    mime: 'application/json'
  }
}
