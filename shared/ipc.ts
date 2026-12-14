import type {
  AppEvent,
  AppInfo,
  CapturedFrame,
  ChatPreview,
  ChatSendInput,
  ChatSendResult,
  ConfigPatch,
  ConfigView,
  ExportResult,
  FrameSummary,
  IpcResult,
  ProxyConfig,
  ProxyStatus,
  SelectionFile,
  SelectionSetInput,
  Session,
  SessionCreateInput,
  SessionImportResult,
  SessionPatch
} from './types'

/**
 * A ↔ B 的 IPC 契约。
 *
 * - 通道名集中在此，preload 与主进程共用，避免字符串漂移。
 * - 所有请求返回 `IpcResult`，错误不跨进程抛异常，便于界面区分错误码。
 * - 事件走单一通道 `app:event`，按 `type` 分派。
 */
export const IPC_CHANNELS = {
  appInfo: 'app:info',

  configRead: 'config:read',
  configUpdate: 'config:update',
  configSetApiKey: 'config:set-api-key',
  configClearApiKey: 'config:clear-api-key',
  configTest: 'config:test',

  sessionsList: 'sessions:list',
  sessionsCreate: 'sessions:create',
  sessionsUpdate: 'sessions:update',
  sessionsRemove: 'sessions:remove',
  sessionsImport: 'sessions:import',

  framesList: 'frames:list',
  framesGet: 'frames:get',
  framesMove: 'frames:move',

  selectionRead: 'selection:read',
  selectionSet: 'selection:set',
  selectionClear: 'selection:clear',

  chatPreview: 'chat:preview',
  chatSend: 'chat:send',
  chatCancel: 'chat:cancel',

  proxyStatus: 'proxy:status',
  proxyStart: 'proxy:start',
  proxyStop: 'proxy:stop',

  exportMarkdown: 'export:markdown',
  exportSeed: 'export:seed',

  event: 'app:event'
} as const

export interface ConnectionTestResult {
  latencyMs: number
  models: string[]
}

/** 渲染层通过 `window.api` 访问的全部能力。 */
export interface ContextApi {
  readonly platform: string

  readonly app: {
    info(): Promise<IpcResult<AppInfo>>
  }

  readonly config: {
    read(): Promise<IpcResult<ConfigView>>
    update(patch: ConfigPatch): Promise<IpcResult<ConfigView>>
    /** 只写不读：渲染层永远拿不到明文密钥。 */
    setApiKey(apiKey: string): Promise<IpcResult<ConfigView>>
    clearApiKey(): Promise<IpcResult<ConfigView>>
    testConnection(): Promise<IpcResult<ConnectionTestResult>>
  }

  readonly sessions: {
    list(): Promise<IpcResult<Session[]>>
    create(input?: SessionCreateInput): Promise<IpcResult<Session>>
    update(sessionId: string, patch: SessionPatch): Promise<IpcResult<Session>>
    remove(sessionId: string): Promise<IpcResult<{ id: string }>>
    /** 从 JSON 文件导入会话及其上下文；返回 null 表示用户取消。 */
    import(): Promise<IpcResult<SessionImportResult | null>>
  }

  readonly frames: {
    list(sessionId: string): Promise<IpcResult<FrameSummary[]>>
    get(sessionId: string, frameId: string): Promise<IpcResult<CapturedFrame>>
    /** 代理帧手动合并到目标会话。 */
    move(
      sessionId: string,
      frameIds: string[],
      targetSessionId: string
    ): Promise<IpcResult<Session>>
  }

  readonly selection: {
    read(sessionId: string): Promise<IpcResult<SelectionFile>>
    set(input: SelectionSetInput): Promise<IpcResult<SelectionFile>>
    clear(sessionId: string): Promise<IpcResult<SelectionFile>>
  }

  readonly chat: {
    preview(input: ChatSendInput): Promise<IpcResult<ChatPreview>>
    send(input: ChatSendInput): Promise<IpcResult<ChatSendResult>>
    cancel(requestId: string): Promise<IpcResult<{ cancelled: boolean }>>
  }

  readonly proxy: {
    status(): Promise<IpcResult<ProxyStatus>>
    start(config?: Partial<ProxyConfig>): Promise<IpcResult<ProxyStatus>>
    stop(): Promise<IpcResult<ProxyStatus>>
  }

  readonly export: {
    markdown(sessionId: string): Promise<IpcResult<ExportResult>>
    seed(sessionId: string): Promise<IpcResult<ExportResult>>
  }

  readonly events: {
    /** 返回取消订阅函数。 */
    on(listener: (event: AppEvent) => void): () => void
  }
}
