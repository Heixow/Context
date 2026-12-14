// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { SseDecoder } from '../electron/services/sse'

describe('SseDecoder', () => {
  it('reassembles events split across chunks and CRLF boundaries', () => {
    const decoder = new SseDecoder()
    const events = [
      ...decoder.push('data: {"a":1}\r'),
      ...decoder.push('\n\r\n'),
      ...decoder.push(': keepalive\n\n'),
      ...decoder.push('data: line1\ndata: line2\n\n')
    ]

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ data: '{"a":1}' })
    expect(events[1]).toMatchObject({ data: 'line1\nline2' })
  })

  it('flushes a trailing event without a blank line', () => {
    const decoder = new SseDecoder()
    expect(decoder.push('data: [DONE]')).toEqual([])
    expect(decoder.flush()).toEqual([{ data: '[DONE]', event: undefined, id: undefined }])
  })

  it('decodes multi-byte characters split in the middle', () => {
    const bytes = new TextEncoder().encode('data: 你好\n\n')
    const decoder = new SseDecoder()
    const first = decoder.push(bytes.slice(0, 8))
    const second = decoder.push(bytes.slice(8))
    expect([...first, ...second]).toEqual([{ data: '你好', event: undefined, id: undefined }])
  })

  it('keeps event names and ids', () => {
    const decoder = new SseDecoder()
    const events = decoder.push('event: delta\nid: 7\ndata: {"x":1}\n\n')
    expect(events).toEqual([{ event: 'delta', id: '7', data: '{"x":1}' }])
  })
})
