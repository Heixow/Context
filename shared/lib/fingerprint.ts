import { createHash } from 'node:crypto'
import type { ContentBlock, MessageRole } from '../types'

/**
 * 消息指纹（消息指纹 = 忽略元字段后对 role + 内容计算的稳定哈希）。
 *
 * 稳定性要求：
 * - 同一条消息在不同帧中出现时指纹一致（跨帧识别，是标注与自动匹配的键）。
 * - 忽略 id / 时间等元字段，只取 role 与内容块。
 * - 对象键排序后再序列化，保证字段顺序不同也得到相同指纹。
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 递归规范化：数组保持顺序，对象键排序，标量原样返回。 */
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (isRecord(value)) {
    const output: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      output[key] = canonicalize(value[key])
    }
    return output
  }
  return value
}

export function fingerprint(role: MessageRole, blocks: ContentBlock[]): string {
  const payload = JSON.stringify({ role, blocks: canonicalize(blocks) })
  return createHash('sha256').update(payload).digest('hex').slice(0, 32)
}
