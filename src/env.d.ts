import type { ContextApi } from '../shared/ipc'

declare global {
  interface Window {
    api: ContextApi
  }
}

export {}
