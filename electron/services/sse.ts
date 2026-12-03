export interface SseEvent {
  event?: string
  id?: string
  data: string
}

interface EventBoundary {
  index: number
  length: number
}

function findBoundary(buffer: string): EventBoundary | null {
  for (let index = 0; index < buffer.length - 1; index += 1) {
    const character = buffer[index]
    if (character === '\n' && buffer[index + 1] === '\n') {
      return { index, length: 2 }
    }
    if (
      character === '\r' &&
      buffer[index + 1] === '\n' &&
      buffer[index + 2] === '\r' &&
      buffer[index + 3] === '\n'
    ) {
      return { index, length: 4 }
    }
  }
  return null
}

function parseEvent(raw: string): SseEvent | null {
  const data: string[] = []
  let event: string | undefined
  let id: string | undefined

  for (const line of raw.split(/\r\n|\n|\r/)) {
    if (!line || line.startsWith(':')) continue
    const separator = line.indexOf(':')
    const field = separator === -1 ? line : line.slice(0, separator)
    let value = separator === -1 ? '' : line.slice(separator + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'data') data.push(value)
    else if (field === 'event') event = value
    else if (field === 'id') id = value
  }

  if (data.length === 0) return null
  return { data: data.join('\n'), event, id }
}

/**
 * 增量 SSE 解码器。
 *
 * 上游 chunk 可能在任意位置切断（包括多字节字符与 `\r\n`），因此不能假设
 * 一个 chunk 就是一个事件；这里保留未完成的尾部，交给下一次 push 或 flush。
 */
export class SseDecoder {
  private buffer = ''
  private readonly decoder = new TextDecoder()

  push(chunk: Uint8Array | string): SseEvent[] {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    return this.drain(false)
  }

  flush(): SseEvent[] {
    this.buffer += this.decoder.decode()
    return this.drain(true)
  }

  private drain(final: boolean): SseEvent[] {
    const events: SseEvent[] = []
    for (;;) {
      const boundary = findBoundary(this.buffer)
      if (!boundary) break
      const raw = this.buffer.slice(0, boundary.index)
      this.buffer = this.buffer.slice(boundary.index + boundary.length)
      const event = parseEvent(raw)
      if (event) events.push(event)
    }

    if (final && this.buffer.length > 0) {
      const event = parseEvent(this.buffer)
      if (event) events.push(event)
      this.buffer = ''
    }

    return events
  }
}
