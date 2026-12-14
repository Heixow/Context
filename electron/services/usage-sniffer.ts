import type { TokenUsage } from '../../shared/types'
import { usageFromWire } from '@shared/lib'

/**
 * 从 SSE 响应尾部嗅探 usage，不消费、不缓存整条响应。
 *
 * 代理链路只旁路观察数据块，绝不等待、不改写；解析失败一律忽略（fail-open）。
 */
export class UsageSniffer {
  private tail = ''
  private readonly limit: number
  private readonly decoder = new TextDecoder()

  constructor(limit = 64 * 1024) {
    this.limit = limit
  }

  push(chunk: Uint8Array | string): void {
    const text = typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    this.tail = (this.tail + text).slice(-this.limit)
  }

  usage(): TokenUsage | null {
    const direct = this.parse(this.tail)
    if (direct) return direct

    const lines = this.tail.split(/\r?\n/)
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index].trim()
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (!data || data === '[DONE]') continue
      const usage = this.parse(data)
      if (usage) return usage
    }
    return null
  }

  private parse(text: string): TokenUsage | null {
    const trimmed = text.trim()
    if (!trimmed || trimmed.startsWith('data:')) return null
    try {
      return usageFromWire(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
}
