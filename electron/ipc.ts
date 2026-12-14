import { app, dialog, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC_CHANNELS } from '../shared/ipc'
import type {
  AppEvent,
  AppInfo,
  ChatSendInput,
  ConfigPatch,
  ExportResult,
  IpcResult,
  SessionCreateInput,
  SessionPatch,
  SelectionSetInput
} from '../shared/types'
import type { Engine } from '../shared/engine'
import { isRecord } from '@shared/lib'
import type { ChatPipeline } from './services/chat-pipeline'
import type { ConfigStore } from './services/config'
import { AppError, toErrorPayload } from './services/errors'
import { buildSessionExport, type ExportKind } from './services/export'
import { importSessionFromFile } from './services/import'
import type { ProxyService } from './services/proxy'
import type { SessionStore } from './services/session-store'

export interface IpcDependencies {
  store: SessionStore
  config: ConfigStore
  pipeline: ChatPipeline
  proxy: ProxyService
  engine: Engine
  appInfo: AppInfo
  getWindow: () => BrowserWindow | null
  emit: (event: AppEvent) => void
  now?: () => Date
}

function requireRecord(value: unknown, field: string): Record<string, unknown> {
  if (!isRecord(value)) throw new AppError('INVALID_INPUT', `${field} 必须是对象`)
  return value
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new AppError('INVALID_INPUT', `${field} 必须是非空字符串`)
  }
  return value
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new AppError('INVALID_INPUT', `${field} 必须是字符串`)
  return value
}

function stringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new AppError('INVALID_INPUT', `${field} 必须是字符串数组`)
  }
  return value
}

function parseSessionCreate(value: unknown): SessionCreateInput {
  if (value === undefined || value === null) return {}
  const record = requireRecord(value, 'input')
  return {
    title: optionalString(record.title, 'title'),
    system: optionalString(record.system, 'system'),
    kind: record.kind === 'proxy' ? 'proxy' : record.kind === 'chat' ? 'chat' : undefined
  }
}

function parseSessionPatch(value: unknown): SessionPatch {
  const record = requireRecord(value, 'patch')
  const patch: SessionPatch = {
    title: optionalString(record.title, 'title'),
    system: optionalString(record.system, 'system')
  }
  if (patch.title === undefined && patch.system === undefined) {
    throw new AppError('INVALID_INPUT', '没有需要更新的字段')
  }
  return patch
}

function parseConfigPatch(value: unknown): ConfigPatch {
  const record = requireRecord(value, 'patch')
  const patch: ConfigPatch = {}
  if (record.provider !== undefined) {
    requireRecord(record.provider, 'provider')
    patch.provider = record.provider as ConfigPatch['provider']
  }
  if (record.matching !== undefined) {
    requireRecord(record.matching, 'matching')
    patch.matching = record.matching as ConfigPatch['matching']
  }
  if (record.proxy !== undefined) {
    requireRecord(record.proxy, 'proxy')
    patch.proxy = record.proxy as ConfigPatch['proxy']
  }
  if (record.retention !== undefined) {
    requireRecord(record.retention, 'retention')
    patch.retention = record.retention as ConfigPatch['retention']
  }
  return patch
}

function parseChatInput(value: unknown): ChatSendInput {
  const record = requireRecord(value, 'input')
  const sessionId = record.sessionId
  if (sessionId !== null && sessionId !== undefined && typeof sessionId !== 'string') {
    throw new AppError('INVALID_INPUT', 'sessionId 必须是字符串或 null')
  }
  return {
    sessionId: typeof sessionId === 'string' ? sessionId : null,
    text: requireString(record.text, 'text'),
    system: optionalString(record.system, 'system'),
    dropFingerprints:
      record.dropFingerprints === undefined
        ? undefined
        : stringArray(record.dropFingerprints, 'dropFingerprints'),
    confirmed: record.confirmed === true
  }
}

function parseSelectionInput(value: unknown): SelectionSetInput {
  const record = requireRecord(value, 'input')
  if (record.decision !== 'keep' && record.decision !== 'drop') {
    throw new AppError('INVALID_INPUT', 'decision 必须是 keep 或 drop')
  }
  const role = record.role
  if (role !== 'user' && role !== 'assistant' && role !== 'tool' && role !== 'system') {
    throw new AppError('INVALID_INPUT', 'role 非法')
  }
  return {
    sessionId: requireString(record.sessionId, 'sessionId'),
    messageId: requireString(record.messageId, 'messageId'),
    fingerprint: requireString(record.fingerprint, 'fingerprint'),
    role,
    preview: typeof record.preview === 'string' ? record.preview : '',
    decision: record.decision
  }
}

function assertTrusted(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url ?? event.sender.getURL()
  if (!senderUrl) throw new AppError('FORBIDDEN', '无法确认 IPC 来源')

  if (senderUrl.startsWith('file://')) return

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    try {
      if (new URL(senderUrl).origin === new URL(devUrl).origin) return
    } catch {
      // 落到下面的拒绝分支。
    }
  }

  throw new AppError('FORBIDDEN', `不可信的 IPC 来源: ${senderUrl}`)
}

/**
 * IPC 注册：所有处理函数统一返回 IpcResult，错误不跨进程抛异常。
 * 这里只做参数校验与编排，业务在 services 中，便于单测。
 */
export function registerIpcHandlers(deps: IpcDependencies): void {
  const now = deps.now ?? (() => new Date())

  const handle = <T>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, payload: unknown) => Promise<T> | T
  ): void => {
    ipcMain.handle(channel, async (event, payload): Promise<IpcResult<T>> => {
      try {
        assertTrusted(event)
        return { ok: true, data: await fn(event, payload) }
      } catch (error) {
        return { ok: false, error: toErrorPayload(error) }
      }
    })
  }

  const saveExport = async (sessionId: string, kind: ExportKind): Promise<ExportResult> => {
    const payload = await buildSessionExport(deps.store, deps.engine, sessionId, kind, now)
    const window = deps.getWindow()
    const filters =
      kind === 'markdown'
        ? [{ name: 'Markdown', extensions: ['md'] }]
        : [{ name: 'JSON', extensions: ['json'] }]
    const options = {
      title: kind === 'markdown' ? '导出上下文快照' : '导出可重放请求体',
      defaultPath: join(app.getPath('documents'), payload.filename),
      filters
    }
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)

    if (result.canceled || !result.filePath) return { saved: false }
    try {
      await writeFile(result.filePath, payload.content, 'utf8')
    } catch (error) {
      throw new AppError('STORAGE', `写入导出文件失败: ${(error as Error).message}`)
    }
    return {
      saved: true,
      path: result.filePath,
      bytes: Buffer.byteLength(payload.content, 'utf8')
    }
  }

  handle(IPC_CHANNELS.appInfo, () => deps.appInfo)
  handle(IPC_CHANNELS.configRead, () => deps.config.view())
  handle(IPC_CHANNELS.configUpdate, (_event, payload) =>
    deps.config.update(parseConfigPatch(payload))
  )
  handle(IPC_CHANNELS.configSetApiKey, (_event, payload) =>
    deps.config.setApiKey(requireString(payload, 'apiKey'))
  )
  handle(IPC_CHANNELS.configClearApiKey, () => deps.config.clearApiKey())
  handle(IPC_CHANNELS.configTest, () => deps.config.testConnection())

  handle(IPC_CHANNELS.sessionsList, () => deps.store.listSessions())
  handle(IPC_CHANNELS.sessionsCreate, (_event, payload) =>
    deps.store.createSession(parseSessionCreate(payload))
  )
  handle(IPC_CHANNELS.sessionsUpdate, (_event, payload) => {
    const record = requireRecord(payload, 'payload')
    return deps.store.updateSession(
      requireString(record.sessionId, 'sessionId'),
      parseSessionPatch(record.patch)
    )
  })
  handle(IPC_CHANNELS.sessionsRemove, (_event, payload) => {
    const sessionId = requireString(payload, 'sessionId')
    deps.pipeline.cancelSession(sessionId)
    return deps.store.deleteSession(sessionId).then(() => ({ id: sessionId }))
  })
  handle(IPC_CHANNELS.sessionsImport, async () => {
    const window = deps.getWindow()
    const options = {
      title: '导入会话',
      filters: [{ name: 'JSON', extensions: ['json'] }],
      properties: ['openFile' as const]
    }
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return importSessionFromFile({
      store: deps.store,
      engine: deps.engine,
      filePath: result.filePaths[0],
      now
    })
  })

  handle(IPC_CHANNELS.framesList, (_event, payload) =>
    deps.store.listFrames(requireString(payload, 'sessionId'))
  )
  handle(IPC_CHANNELS.framesGet, (_event, payload) => {
    const record = requireRecord(payload, 'payload')
    return deps.store
      .getFrame(
        requireString(record.sessionId, 'sessionId'),
        requireString(record.frameId, 'frameId')
      )
      .then((frame) => {
        if (!frame) throw new AppError('NOT_FOUND', '帧不存在')
        return frame
      })
  })
  handle(IPC_CHANNELS.framesMove, async (_event, payload) => {
    const record = requireRecord(payload, 'payload')
    const sourceSessionId = requireString(record.sessionId, 'sessionId')
    const targetSessionId = requireString(record.targetSessionId, 'targetSessionId')
    const frameIds = stringArray(record.frameIds, 'frameIds')
    const session = await deps.store.moveFrames(sourceSessionId, frameIds, targetSessionId)
    deps.emit({ type: 'frames:changed', sessionId: sourceSessionId, reason: 'moved' })
    deps.emit({ type: 'frames:changed', sessionId: targetSessionId, reason: 'moved' })
    return session
  })

  handle(IPC_CHANNELS.selectionRead, (_event, payload) =>
    deps.store.readSelection(requireString(payload, 'sessionId'))
  )
  handle(IPC_CHANNELS.selectionSet, (_event, payload) =>
    deps.store.setAnnotation(parseSelectionInput(payload))
  )
  handle(IPC_CHANNELS.selectionClear, (_event, payload) =>
    deps.store.clearSelection(requireString(payload, 'sessionId'))
  )

  handle(IPC_CHANNELS.chatPreview, (_event, payload) =>
    deps.pipeline.preview(parseChatInput(payload))
  )
  handle(IPC_CHANNELS.chatSend, (_event, payload) => deps.pipeline.send(parseChatInput(payload)))
  handle(IPC_CHANNELS.chatCancel, (_event, payload) => ({
    cancelled: deps.pipeline.cancel(requireString(payload, 'requestId'))
  }))

  handle(IPC_CHANNELS.proxyStatus, () => deps.proxy.getStatus())
  handle(IPC_CHANNELS.proxyStart, async (_event, payload) => {
    if (deps.proxy.getStatus().running) {
      throw new AppError('CONFLICT', '代理已在运行，请先停止再修改配置')
    }
    const patch = payload === undefined ? {} : requireRecord(payload, 'config')
    const current = await deps.config.read()
    const view = await deps.config.update({
      proxy: { ...current.proxy, ...patch, enabled: true }
    })
    return deps.proxy.start(view.proxy)
  })
  handle(IPC_CHANNELS.proxyStop, async () => {
    const status = await deps.proxy.stop()
    await deps.config.update({ proxy: { enabled: false } })
    return status
  })

  handle(IPC_CHANNELS.exportMarkdown, (_event, payload) =>
    saveExport(requireString(payload, 'sessionId'), 'markdown')
  )
  handle(IPC_CHANNELS.exportSeed, (_event, payload) =>
    saveExport(requireString(payload, 'sessionId'), 'seed')
  )
}
