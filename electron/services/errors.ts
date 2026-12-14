import type { AppErrorPayload } from '../../shared/types'

export type AppErrorCode =
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'CONFIG'
  | 'VALIDATION_FAILED'
  | 'UPSTREAM'
  | 'STORAGE'
  | 'PROXY'
  | 'CONFLICT'
  | 'ABORTED'
  | 'UNKNOWN'

/** 主进程内部错误；跨 IPC 时统一转成 AppErrorPayload。 */
export class AppError extends Error {
  readonly code: AppErrorCode
  readonly details?: unknown

  constructor(code: AppErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.details = details
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError
}

export function toErrorPayload(error: unknown): AppErrorPayload {
  if (isAppError(error)) {
    return { code: error.code, message: error.message, details: error.details }
  }
  if (error instanceof Error) {
    return { code: 'UNKNOWN', message: error.message }
  }
  return { code: 'UNKNOWN', message: String(error) }
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { name?: unknown; code?: unknown }
  return candidate.name === 'AbortError' || candidate.code === 'ABORT_ERR'
}
