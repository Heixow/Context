import { randomUUID } from 'node:crypto'

export type IdPrefix = 'ses' | 'frm' | 'msg' | 'req'

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`
}

/**
 * id 会拼进文件路径，必须限定字符集，避免 `..` 或分隔符穿越。
 * 允许代理会话使用 `ses_proxy20251203` 这类可读的确定性 id。
 */
export function isSafeId(id: string): boolean {
  return /^[a-z]+_[a-z0-9_]{1,40}$/.test(id)
}

export function dayKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}${month}${day}`
}
