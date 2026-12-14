// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  buildRequestBody,
  contentBlocks,
  parseChatRequestBody,
  parseTools,
  toWireMessages
} from './parse'
import { engine, makeMessage, text } from './test-helpers'

const deps = {
  engine,
  now: () => new Date('2026-01-01T00:00:00.000Z'),
  newId: () => `msg_${Math.random().toString(16).slice(2)}`
}

describe('parseChatRequestBody', () => {
  it('parses an OpenAI chat request into the internal model', () => {
    const parsed = parseChatRequestBody(
      {
        model: 'gpt-test',
        stream: true,
        temperature: 0.5,
        max_tokens: 128,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'be nice' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'look' },
              { type: 'image_url', image_url: { url: 'https://example.test/a.png' } }
            ]
          },
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'call_1', type: 'function', function: { name: 'search', arguments: '{}' } }
            ]
          },
          { role: 'tool', tool_call_id: 'call_1', content: 'result' }
        ],
        tools: [
          {
            type: 'function',
            function: { name: 'search', description: 'search', parameters: { type: 'object' } }
          }
        ]
      },
      deps
    )

    expect(parsed).not.toBeNull()
    expect(parsed?.system).toBe('be nice')
    expect(parsed?.model).toBe('gpt-test')
    expect(parsed?.request.temperature).toBe(0.5)
    expect(parsed?.request.maxTokens).toBe(128)
    expect(parsed?.request.extras).toEqual({ response_format: { type: 'json_object' } })
    expect(parsed?.messages).toHaveLength(3)
    expect(parsed?.messages[0].blocks[1]).toMatchObject({
      type: 'image',
      url: 'https://example.test/a.png'
    })
    expect(parsed?.messages[1].blocks[0]).toMatchObject({
      type: 'tool_call',
      id: 'call_1',
      name: 'search'
    })
    expect(parsed?.messages[2].blocks[0]).toMatchObject({
      type: 'tool_result',
      toolCallId: 'call_1'
    })
    expect(parsed?.tools[0].name).toBe('search')
  })

  it('rejects bodies without a messages array', () => {
    expect(parseChatRequestBody({ model: 'm' }, deps)).toBeNull()
    expect(parseChatRequestBody(null, deps)).toBeNull()
  })
})

describe('contentBlocks', () => {
  it('parses strings, image parts and preserves unknown parts', () => {
    expect(contentBlocks('hi')).toEqual([{ type: 'text', text: 'hi' }])
    expect(contentBlocks(null)).toEqual([])
    const blocks = contentBlocks([
      { type: 'text', text: 'a' },
      { type: 'weird', x: 1 }
    ])
    expect(blocks[0]).toEqual({ type: 'text', text: 'a' })
    expect(blocks[1]).toEqual({ type: 'unknown', raw: { type: 'weird', x: 1 } })
  })
})

describe('parseTools', () => {
  it('ignores malformed tool definitions', () => {
    expect(parseTools(undefined)).toEqual([])
    expect(parseTools([{ type: 'function', function: { name: 'x' } }])[0].name).toBe('x')
    expect(parseTools([{ nope: true }])).toEqual([])
  })
})

describe('wire rebuild', () => {
  it('rebuilds wire messages including system and tool calls', () => {
    const user = makeMessage('user', [text('hello')])
    const assistant = makeMessage('assistant', [
      text('checking'),
      { type: 'tool_call', id: 'call_1', name: 'search', arguments: '{}' }
    ])
    const tool = makeMessage('tool', [{ type: 'tool_result', toolCallId: 'call_1', content: 'ok' }])

    const body = buildRequestBody({
      model: 'test-model',
      system: 'sys',
      tools: [],
      request: { endpoint: '/v1/chat/completions', stream: true, maxTokens: 64 },
      messages: [user, assistant, tool],
      stream: true
    })

    expect(body.model).toBe('test-model')
    expect(body.max_tokens).toBe(64)
    expect(body.stream_options).toEqual({ include_usage: true })
    expect(body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hello' },
      {
        role: 'assistant',
        content: 'checking',
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'search', arguments: '{}' } }
        ]
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' }
    ])
  })

  it('expands multiple tool results into separate wire messages', () => {
    const tool = makeMessage('tool', [
      { type: 'tool_result', toolCallId: 'c1', content: 'one' },
      { type: 'tool_result', toolCallId: 'c2', content: 'two' }
    ])
    expect(toWireMessages([tool])).toEqual([
      { role: 'tool', tool_call_id: 'c1', content: 'one' },
      { role: 'tool', tool_call_id: 'c2', content: 'two' }
    ])
  })
})
