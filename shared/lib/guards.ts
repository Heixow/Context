/**
 * 通用类型守卫（纯函数，无依赖）。`isRecord` 之前在多个文件里各写一份，
 * 统一收敛到这里，避免再出现副本。
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
