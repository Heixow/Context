import { app, BrowserWindow, dialog, shell } from 'electron'
import { join, resolve } from 'node:path'
import { IPC_CHANNELS } from '../shared/ipc'
import type { AppEvent, AppInfo, CapturedFrame } from '../shared/types'
import { registerIpcHandlers } from './ipc'
import { ChatPipeline } from './services/chat-pipeline'
import { ConfigStore } from './services/config'
import { getEngine } from './services/engine'
import { AppError } from './services/errors'
import { dayKey, newId } from './services/ids'
import { JsonFileStore } from './services/json-store'
import type { ProxyCapturePayload } from './services/proxy'
import { ProxyService } from './services/proxy'
import { safeStorageCipher } from './services/safe-storage'
import { FileSecretStore } from './services/secret-store'
import { SessionStore } from './services/session-store'

let mainWindow: BrowserWindow | null = null
let pipeline: ChatPipeline | null = null
let proxy: ProxyService | null = null
let shuttingDown = false

function warn(message: string): void {
  console.warn(`[acv] ${message}`)
}

function broadcast(event: AppEvent): void {
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  window.webContents.send(IPC_CHANNELS.event, event)
}

function isAllowedRendererUrl(url: string, devUrl: string | undefined): boolean {
  if (url.startsWith('file://')) return true
  if (!devUrl) return false
  try {
    return new URL(url).origin === new URL(devUrl).origin
  } catch {
    return false
  }
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: 'Agent Context Visualizer',
    backgroundColor: '#0f1115',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow = window
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  window.webContents.on('will-navigate', (event, url) => {
    if (isAllowedRendererUrl(url, process.env.ELECTRON_RENDERER_URL)) return
    event.preventDefault()
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return window
}

async function bootstrap(): Promise<void> {
  const dataDir = process.env.ACV_DATA_DIR
    ? resolve(process.env.ACV_DATA_DIR)
    : app.getPath('userData')

  const files = new JsonFileStore(dataDir, { onWarning: warn })
  const secrets = new FileSecretStore({
    filePath: join(dataDir, 'secrets.bin'),
    cipher: safeStorageCipher,
    onWarning: warn
  })
  const configStore = new ConfigStore(files, secrets)
  const store = new SessionStore({ root: dataDir, onWarning: warn })
  await store.init()

  const config = await configStore.read()
  const engine = getEngine()

  const captureProxyFrame = async (payload: ProxyCapturePayload): Promise<void> => {
    const date = new Date(payload.createdAt)
    const sessionId = `ses_proxy${dayKey(date)}`
    const title = `代理捕获 · ${String(date.getMonth() + 1).padStart(2, '0')}-${String(
      date.getDate()
    ).padStart(2, '0')}`
    await store.ensureSession(sessionId, { title, kind: 'proxy' })

    const failed = payload.upstreamStatus !== undefined && payload.upstreamStatus >= 400
    const frame: CapturedFrame = {
      id: newId('frm'),
      sessionId,
      source: 'proxy',
      createdAt: payload.createdAt,
      completedAt: payload.createdAt,
      model: payload.parsed.model || '(未知模型)',
      system: payload.parsed.system,
      tools: payload.parsed.tools,
      messages: payload.parsed.messages,
      usage: payload.usage,
      request: { ...payload.parsed.request, endpoint: payload.endpoint },
      response: {
        status: failed ? 'error' : 'ok',
        error: failed ? `HTTP ${payload.upstreamStatus}` : undefined
      }
    }

    const current = await configStore.read()
    const { evicted } = await store.addFrame(frame, current.retention.maxFramesPerSession)
    broadcast({ type: 'frames:changed', sessionId, reason: 'captured' })
    if (evicted.length > 0) {
      broadcast({ type: 'frames:changed', sessionId, reason: 'evicted' })
    }
  }

  proxy = new ProxyService({
    engine,
    onCapture: captureProxyFrame,
    onStatus: (status) => broadcast({ type: 'proxy:status', status }),
    onWarning: warn
  })

  pipeline = new ChatPipeline({
    store,
    engine,
    config: () => configStore.read(),
    apiKey: () => configStore.getApiKey(),
    emit: broadcast
  })

  const appInfo: AppInfo = {
    name: 'Agent Context Visualizer',
    version: app.getVersion(),
    electron: process.versions.electron ?? '',
    platform: process.platform,
    dataDir
  }

  registerIpcHandlers({
    store,
    config: configStore,
    pipeline,
    proxy,
    engine,
    appInfo,
    getWindow: () => mainWindow,
    emit: broadcast
  })

  createWindow()

  if (config.proxy.enabled) {
    void proxy.start(config.proxy).catch((error: unknown) => {
      warn(`代理自动启动失败: ${error instanceof Error ? error.message : String(error)}`)
    })
  }
}

const hasLock = app.requestSingleInstanceLock()

if (!hasLock) {
  app.quit()
} else {
  app.setAppUserModelId('com.ximingyu.contextvisualizer')

  app.on('second-instance', () => {
    const window = mainWindow
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })

  app
    .whenReady()
    .then(bootstrap)
    .catch((error: unknown) => {
      const message = error instanceof AppError ? error.message : String(error)
      warn(`启动失败: ${message}`)
      dialog.showErrorBox('启动失败', message)
      app.quit()
    })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  if (shuttingDown) return
  shuttingDown = true
  event.preventDefault()

  pipeline?.cancelAll()
  const finish = () => app.quit()
  if (proxy) {
    void proxy
      .stop()
      .catch(() => undefined)
      .finally(finish)
  } else {
    finish()
  }
})
