import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS, type ContextApi } from '../shared/ipc'
import type { AppEvent, IpcResult } from '../shared/types'

async function invoke<T>(channel: string, payload?: unknown): Promise<IpcResult<T>> {
  return ipcRenderer.invoke(channel, payload) as Promise<IpcResult<T>>
}

const api: ContextApi = {
  platform: process.platform,

  app: {
    info: () => invoke(IPC_CHANNELS.appInfo)
  },

  config: {
    read: () => invoke(IPC_CHANNELS.configRead),
    update: (patch) => invoke(IPC_CHANNELS.configUpdate, patch),
    setApiKey: (apiKey) => invoke(IPC_CHANNELS.configSetApiKey, apiKey),
    clearApiKey: () => invoke(IPC_CHANNELS.configClearApiKey),
    testConnection: () => invoke(IPC_CHANNELS.configTest)
  },

  sessions: {
    list: () => invoke(IPC_CHANNELS.sessionsList),
    create: (input) => invoke(IPC_CHANNELS.sessionsCreate, input),
    update: (sessionId, patch) => invoke(IPC_CHANNELS.sessionsUpdate, { sessionId, patch }),
    remove: (sessionId) => invoke(IPC_CHANNELS.sessionsRemove, sessionId),
    import: () => invoke(IPC_CHANNELS.sessionsImport)
  },

  frames: {
    list: (sessionId) => invoke(IPC_CHANNELS.framesList, sessionId),
    get: (sessionId, frameId) => invoke(IPC_CHANNELS.framesGet, { sessionId, frameId }),
    move: (sessionId, frameIds, targetSessionId) =>
      invoke(IPC_CHANNELS.framesMove, { sessionId, frameIds, targetSessionId })
  },

  selection: {
    read: (sessionId) => invoke(IPC_CHANNELS.selectionRead, sessionId),
    set: (input) => invoke(IPC_CHANNELS.selectionSet, input),
    clear: (sessionId) => invoke(IPC_CHANNELS.selectionClear, sessionId)
  },

  chat: {
    preview: (input) => invoke(IPC_CHANNELS.chatPreview, input),
    send: (input) => invoke(IPC_CHANNELS.chatSend, input),
    cancel: (requestId) => invoke(IPC_CHANNELS.chatCancel, requestId)
  },

  proxy: {
    status: () => invoke(IPC_CHANNELS.proxyStatus),
    start: (config) => invoke(IPC_CHANNELS.proxyStart, config),
    stop: () => invoke(IPC_CHANNELS.proxyStop)
  },

  export: {
    markdown: (sessionId) => invoke(IPC_CHANNELS.exportMarkdown, sessionId),
    seed: (sessionId) => invoke(IPC_CHANNELS.exportSeed, sessionId)
  },

  events: {
    on(listener: (event: AppEvent) => void): () => void {
      const wrapped = (_event: IpcRendererEvent, payload: AppEvent) => listener(payload)
      ipcRenderer.on(IPC_CHANNELS.event, wrapped)
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.event, wrapped)
      }
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
