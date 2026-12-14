import type {
  Annotation,
  CapturedFrame,
  CapturedMessage,
  FrameSummary,
  Session,
  SessionCreateInput,
  SessionPatch,
  SelectionFile,
  SelectionSetInput
} from '../../shared/types'
import { mergeAnnotations } from '@shared/lib'
import { AppError } from './errors'
import { isSafeId, newId } from './ids'
import { JsonFileStore, Mutex } from './json-store'
import { messagePreview } from './messages'

interface SessionsFile {
  version: 1
  sessions: Session[]
}

const SESSIONS_FILE = 'sessions.json'
const SIDECAR_DIR = 'sidecar'
const FRAMES_DIR = 'frames'

export interface SessionStoreOptions {
  root: string
  now?: () => Date
  onWarning?: (message: string) => void
}

export interface AddFrameResult {
  evicted: string[]
}

/**
 * 会话 / 帧 / 标注的唯一读写入口。
 *
 * 目录结构：
 *   sessions.json                     会话元数据
 *   frames/<sessionId>/index.json     帧摘要（列表页只读这个）
 *   frames/<sessionId>/<frameId>.json 完整帧
 *   sidecar/<sessionId>.json          标注（与帧分离，帧被淘汰也不丢）
 *
 * 全部操作串行化，避免自动匹配写入与代理捕获并发时互相覆盖。
 */
export class SessionStore {
  private readonly files: JsonFileStore
  private readonly mutex = new Mutex()
  private readonly now: () => Date
  private readonly onWarning?: (message: string) => void

  constructor(options: SessionStoreOptions) {
    this.files = new JsonFileStore(options.root, { onWarning: options.onWarning })
    this.now = options.now ?? (() => new Date())
    this.onWarning = options.onWarning
  }

  async init(): Promise<void> {
    await this.files.ensureDir(FRAMES_DIR)
    await this.files.ensureDir(SIDECAR_DIR)
    await this.mutex.run(async () => {
      const file = await this.readSessionsFile()
      if (!file) await this.writeSessions([])
    })
  }

  getDataRoot(): string {
    return this.files.getRoot()
  }

  listSessions(): Promise<Session[]> {
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    })
  }

  getSession(sessionId: string): Promise<Session> {
    return this.mutex.run(() => this.requireSession(sessionId))
  }

  createSession(input: SessionCreateInput = {}): Promise<Session> {
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const timestamp = this.now().toISOString()
      const session: Session = {
        id: newId('ses'),
        title: this.normalizeTitle(input.title, '新会话'),
        kind: input.kind ?? 'chat',
        createdAt: timestamp,
        updatedAt: timestamp,
        frameCount: 0,
        system: input.system ?? ''
      }
      sessions.push(session)
      await this.writeSessions(sessions)
      return session
    })
  }

  /** 代理捕获按天复用同一个会话，避免每次请求都新建。 */
  ensureSession(
    sessionId: string,
    input: SessionCreateInput = {}
  ): Promise<{ session: Session; created: boolean }> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const existing = sessions.find((session) => session.id === sessionId)
      if (existing) return { session: existing, created: false }

      const timestamp = this.now().toISOString()
      const session: Session = {
        id: sessionId,
        title: this.normalizeTitle(input.title, '代理捕获'),
        kind: input.kind ?? 'proxy',
        createdAt: timestamp,
        updatedAt: timestamp,
        frameCount: 0,
        system: input.system ?? ''
      }
      sessions.push(session)
      await this.writeSessions(sessions)
      return { session, created: true }
    })
  }

  updateSession(sessionId: string, patch: SessionPatch): Promise<Session> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const session = sessions.find((item) => item.id === sessionId)
      if (!session) throw new AppError('NOT_FOUND', `会话不存在: ${sessionId}`)

      if (patch.title !== undefined) {
        session.title = this.normalizeTitle(patch.title, session.title)
      }
      if (patch.system !== undefined) session.system = patch.system
      session.updatedAt = this.now().toISOString()
      await this.writeSessions(sessions)
      return session
    })
  }

  deleteSession(sessionId: string): Promise<void> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const next = sessions.filter((session) => session.id !== sessionId)
      if (next.length === sessions.length) {
        throw new AppError('NOT_FOUND', `会话不存在: ${sessionId}`)
      }
      await this.writeSessions(next)
      await this.files.remove(this.framesDir(sessionId))
      await this.files.remove(this.sidecarPath(sessionId))
    })
  }

  addFrame(frame: CapturedFrame, maxFrames: number): Promise<AddFrameResult> {
    this.assertId(frame.sessionId)
    this.assertId(frame.id)
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const session = sessions.find((item) => item.id === frame.sessionId)
      if (!session) throw new AppError('NOT_FOUND', `会话不存在: ${frame.sessionId}`)

      await this.files.ensureDir(this.framesDir(frame.sessionId))
      // 先读索引再写帧体：索引缺失时 readIndex 会用帧体重建，
      // 若先写帧体会把新帧算进重建结果，随后 unshift 造成重复。
      const index = await this.readIndex(frame.sessionId)
      await this.files.writeJson(this.framePath(frame.sessionId, frame.id), frame)
      index.unshift(this.summarize(frame))

      const evicted: string[] = []
      while (index.length > Math.max(1, maxFrames)) {
        const oldest = index.pop()
        if (!oldest || oldest.id === frame.id) continue
        evicted.push(oldest.id)
        await this.files.remove(this.framePath(frame.sessionId, oldest.id))
      }

      await this.writeIndex(frame.sessionId, index)
      session.frameCount = index.length
      session.updatedAt = frame.createdAt
      await this.writeSessions(sessions)

      return { evicted }
    })
  }

  updateFrame(frame: CapturedFrame): Promise<void> {
    this.assertId(frame.sessionId)
    this.assertId(frame.id)
    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const session = sessions.find((item) => item.id === frame.sessionId)
      if (!session) throw new AppError('NOT_FOUND', `会话不存在: ${frame.sessionId}`)

      await this.files.writeJson(this.framePath(frame.sessionId, frame.id), frame)

      const index = await this.readIndex(frame.sessionId)
      const summary = this.summarize(frame)
      const position = index.findIndex((item) => item.id === frame.id)
      if (position >= 0) index[position] = summary
      else index.unshift(summary)
      await this.writeIndex(frame.sessionId, index)

      session.frameCount = index.length
      session.updatedAt = frame.completedAt ?? frame.createdAt
      await this.writeSessions(sessions)
    })
  }

  getFrame(sessionId: string, frameId: string): Promise<CapturedFrame | null> {
    this.assertId(sessionId)
    this.assertId(frameId)
    return this.mutex.run(async () => {
      const frame = await this.files.readJson<CapturedFrame | null>(
        this.framePath(sessionId, frameId),
        () => null
      )
      if (!frame || frame.id !== frameId || frame.sessionId !== sessionId) return null
      return frame
    })
  }

  listFrames(sessionId: string): Promise<FrameSummary[]> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      await this.requireSession(sessionId)
      return this.readIndex(sessionId)
    })
  }

  async latestFrame(sessionId: string): Promise<CapturedFrame | null> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      const index = await this.readIndex(sessionId)
      if (index.length === 0) return null
      return this.files.readJson<CapturedFrame | null>(
        this.framePath(sessionId, index[0].id),
        () => null
      )
    })
  }

  /**
   * 下一轮请求的上下文基座：最新一帧的消息，若该帧已成功则追加 assistant 回复。
   * 失败/中断帧中的用户消息仍然保留，避免用户输入从历史里消失。
   */
  async conversationBase(sessionId: string): Promise<CapturedMessage[]> {
    const frame = await this.latestFrame(sessionId)
    if (!frame) return []
    const messages = [...frame.messages]
    if (frame.response?.status === 'ok' && frame.response.message) {
      messages.push(frame.response.message)
    }
    return messages
  }

  moveFrames(
    sourceSessionId: string,
    frameIds: string[],
    targetSessionId: string
  ): Promise<Session> {
    this.assertId(sourceSessionId)
    this.assertId(targetSessionId)
    if (sourceSessionId === targetSessionId) {
      throw new AppError('INVALID_INPUT', '源会话与目标会话相同')
    }
    for (const frameId of frameIds) this.assertId(frameId)
    if (frameIds.length === 0) throw new AppError('INVALID_INPUT', '未选择要移动的帧')

    return this.mutex.run(async () => {
      const sessions = await this.readSessions()
      const source = sessions.find((item) => item.id === sourceSessionId)
      const target = sessions.find((item) => item.id === targetSessionId)
      if (!source) throw new AppError('NOT_FOUND', `会话不存在: ${sourceSessionId}`)
      if (!target) throw new AppError('NOT_FOUND', `会话不存在: ${targetSessionId}`)

      const sourceIndex = await this.readIndex(sourceSessionId)
      const targetIndex = await this.readIndex(targetSessionId)
      const moving = new Set(frameIds)
      const movingFingerprints = new Set<string>()

      for (const frameId of frameIds) {
        const frame = await this.files.readJson<CapturedFrame | null>(
          this.framePath(sourceSessionId, frameId),
          () => null
        )
        if (!frame) continue
        frame.sessionId = targetSessionId
        await this.files.ensureDir(this.framesDir(targetSessionId))
        await this.files.writeJson(this.framePath(targetSessionId, frame.id), frame)
        await this.files.remove(this.framePath(sourceSessionId, frameId))
        targetIndex.push(this.summarize(frame))
        for (const message of frame.messages) movingFingerprints.add(message.fingerprint)
      }

      const remaining = sourceIndex.filter((summary) => !moving.has(summary.id))
      targetIndex.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      await this.writeIndex(sourceSessionId, remaining)
      await this.writeIndex(targetSessionId, targetIndex)

      // 标注跟随消息走：只把「被移动帧」里出现指纹的标注并入目标会话，
      // 既让 keep/drop 决定随消息迁移，又不违反「跨会话不继承」。
      if (movingFingerprints.size > 0) {
        const sourceSelection = await this.readSelectionFile(sourceSessionId)
        const incoming: Record<string, Annotation> = {}
        for (const [fingerprint, annotation] of Object.entries(sourceSelection.annotations)) {
          if (movingFingerprints.has(fingerprint)) incoming[fingerprint] = annotation
        }
        if (Object.keys(incoming).length > 0) {
          const targetSelection = await this.readSelectionFile(targetSessionId)
          const merged = mergeAnnotations(targetSelection.annotations, incoming)
          targetSelection.annotations = merged.annotations
          targetSelection.updatedAt = this.now().toISOString()
          await this.files.writeJson(this.sidecarPath(targetSessionId), targetSelection)
        }
      }

      source.frameCount = remaining.length
      target.frameCount = targetIndex.length
      target.updatedAt = this.now().toISOString()
      await this.writeSessions(sessions)

      return target
    })
  }

  readSelection(sessionId: string): Promise<SelectionFile> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      await this.requireSession(sessionId)
      return this.readSelectionFile(sessionId)
    })
  }

  setAnnotation(input: SelectionSetInput): Promise<SelectionFile> {
    this.assertId(input.sessionId)
    return this.mutex.run(async () => {
      await this.requireSession(input.sessionId)
      const selection = await this.readSelectionFile(input.sessionId)
      const annotation: Annotation = {
        fingerprint: input.fingerprint,
        decision: input.decision,
        messageId: input.messageId,
        role: input.role,
        preview: input.preview,
        updatedAt: this.now().toISOString()
      }
      selection.annotations[input.fingerprint] = annotation
      selection.updatedAt = annotation.updatedAt
      await this.files.writeJson(this.sidecarPath(input.sessionId), selection)
      return selection
    })
  }

  clearSelection(sessionId: string): Promise<SelectionFile> {
    this.assertId(sessionId)
    return this.mutex.run(async () => {
      await this.requireSession(sessionId)
      const selection = this.emptySelection(sessionId)
      await this.files.writeJson(this.sidecarPath(sessionId), selection)
      return selection
    })
  }

  // -------------------------------------------------------------------------
  // 内部
  // -------------------------------------------------------------------------

  private framesDir(sessionId: string): string {
    return `${FRAMES_DIR}/${sessionId}`
  }

  private framePath(sessionId: string, frameId: string): string {
    return `${this.framesDir(sessionId)}/${frameId}.json`
  }

  private indexPath(sessionId: string): string {
    return `${this.framesDir(sessionId)}/index.json`
  }

  private sidecarPath(sessionId: string): string {
    return `${SIDECAR_DIR}/${sessionId}.json`
  }

  private async readSessionsFile(): Promise<SessionsFile | null> {
    return this.files.readJson<SessionsFile | null>(SESSIONS_FILE, () => null)
  }

  private async readSessions(): Promise<Session[]> {
    const file = await this.readSessionsFile()
    if (!file || !Array.isArray(file.sessions)) return []
    return file.sessions
      .filter((session) => this.isSession(session))
      .map((session) => ({ ...session, system: session.system ?? '' }))
  }

  private async writeSessions(sessions: Session[]): Promise<void> {
    const file: SessionsFile = { version: 1, sessions }
    await this.files.writeJson(SESSIONS_FILE, file)
  }

  private async requireSession(sessionId: string): Promise<Session> {
    this.assertId(sessionId)
    const sessions = await this.readSessions()
    const session = sessions.find((item) => item.id === sessionId)
    if (!session) throw new AppError('NOT_FOUND', `会话不存在: ${sessionId}`)
    return session
  }

  private async readIndex(sessionId: string): Promise<FrameSummary[]> {
    const raw = await this.files.readJson<unknown>(this.indexPath(sessionId), () => null)
    if (Array.isArray(raw) && raw.every((item) => this.isSummary(item))) {
      return raw as FrameSummary[]
    }

    // 索引缺失或损坏时，从帧体重建，避免崩溃后整段历史不可见。
    const names = await this.files.list(this.framesDir(sessionId))
    const frameNames = names.filter((name) => name.endsWith('.json') && name !== 'index.json')
    const summaries: FrameSummary[] = []
    for (const name of frameNames) {
      const frame = await this.files.readJson<CapturedFrame | null>(
        `${this.framesDir(sessionId)}/${name}`,
        () => null
      )
      if (frame) summaries.push(this.summarize(frame))
    }
    summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    if (summaries.length > 0) {
      await this.writeIndex(sessionId, summaries)
      this.onWarning?.(`已重建帧索引: ${sessionId}`)
    }
    return summaries
  }

  private async writeIndex(sessionId: string, summaries: FrameSummary[]): Promise<void> {
    await this.files.writeJson(this.indexPath(sessionId), summaries)
  }

  private summarize(frame: CapturedFrame): FrameSummary {
    const lastUser = [...frame.messages].reverse().find((message) => message.role === 'user')
    return {
      id: frame.id,
      sessionId: frame.sessionId,
      source: frame.source,
      createdAt: frame.createdAt,
      model: frame.model,
      messageCount: frame.messages.length,
      promptTokens: frame.usage?.promptTokens ?? 0,
      status: frame.response?.status ?? 'pending',
      preview: lastUser ? messagePreview(lastUser) : ''
    }
  }

  private emptySelection(sessionId: string): SelectionFile {
    return {
      version: 1,
      sessionId,
      updatedAt: this.now().toISOString(),
      annotations: {}
    }
  }

  private async readSelectionFile(sessionId: string): Promise<SelectionFile> {
    const raw = await this.files.readJson<Partial<SelectionFile> | null>(
      this.sidecarPath(sessionId),
      () => null
    )
    if (!raw || !raw.annotations || typeof raw.annotations !== 'object') {
      return this.emptySelection(sessionId)
    }
    return {
      version: 1,
      sessionId,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : this.now().toISOString(),
      annotations: raw.annotations
    }
  }

  private normalizeTitle(title: string | undefined, fallback: string): string {
    const value = (title ?? '').trim().replace(/\s+/g, ' ')
    if (!value) return fallback
    return value.length > 80 ? value.slice(0, 80) : value
  }

  private assertId(id: string): void {
    if (!isSafeId(id)) throw new AppError('INVALID_INPUT', `非法 id: ${id}`)
  }

  private isSession(value: unknown): value is Session {
    if (typeof value !== 'object' || value === null) return false
    const session = value as Partial<Session>
    return (
      typeof session.id === 'string' &&
      isSafeId(session.id) &&
      typeof session.title === 'string' &&
      (session.kind === 'chat' || session.kind === 'proxy') &&
      typeof session.createdAt === 'string' &&
      typeof session.updatedAt === 'string' &&
      typeof session.frameCount === 'number' &&
      (typeof session.system === 'string' || session.system === undefined)
    )
  }

  private isSummary(value: unknown): value is FrameSummary {
    if (typeof value !== 'object' || value === null) return false
    const summary = value as Partial<FrameSummary>
    return (
      typeof summary.id === 'string' &&
      typeof summary.sessionId === 'string' &&
      typeof summary.createdAt === 'string' &&
      typeof summary.messageCount === 'number' &&
      typeof summary.promptTokens === 'number' &&
      typeof summary.status === 'string'
    )
  }
}
