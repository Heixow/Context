// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CapturedMessage } from '../shared/types'
import { AppError } from '../electron/services/errors'
import { HttpChatClient, type ChatRequest } from '../electron/services/upstream'
import { makeMessage, text } from './helpers'

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    }
  })
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  })
}

function request(messages: CapturedMessage[], stream = true): ChatRequest {
  return {
    model: 'test-model',
    system: 'be concise',
    messages,
    tools: [],
    request: { endpoint: '/v1/chat/completions', stream, temperature: 0.3 },
    stream
  }
}

describe('HttpChatClient', () => {
  it('streams deltas, accumulates tool calls and reads usage', async () => {
    let body: Record<string, unknown> | null = null
    let headers: Record<string, string> | null = null

    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>
      headers = init?.headers as Record<string, string>
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"fn","arguments":"{\\"x\\":"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}}]}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":7,"completion_tokens":3,"total_tokens":10}}\n\n',
        'data: [DONE]\n\n'
      ])
    }) as unknown as typeof fetch

    const client = new HttpChatClient({
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-test',
      fetchImpl: fakeFetch
    })

    const deltas: string[] = []
    const result = await client.stream(
      request([makeMessage('user', [text('hi')])]),
      { onDelta: (delta) => deltas.push(delta) },
      new AbortController().signal
    )

    expect(deltas).toEqual(['Hel', 'lo'])
    expect(result.text).toBe('Hello')
    expect(result.toolCalls).toEqual([{ id: 'call_1', name: 'fn', arguments: '{"x":1}' }])
    expect(result.usage).toMatchObject({ promptTokens: 7, completionTokens: 3, source: 'api' })
    expect(result.finishReason).toBe('tool_calls')

    expect(body).not.toBeNull()
    const sent = body as unknown as Record<string, unknown>
    expect(sent.model).toBe('test-model')
    expect(sent.stream).toBe(true)
    expect(sent.stream_options).toEqual({ include_usage: true })
    expect((sent.messages as { role: string }[])[0]).toEqual({
      role: 'system',
      content: 'be concise'
    })
    expect(headers).toMatchObject({ authorization: 'Bearer sk-test' })
  })

  it('reads a non-streaming JSON response', async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch

    const client = new HttpChatClient({
      baseUrl: 'https://example.test/v1',
      apiKey: null,
      fetchImpl: fakeFetch
    })
    const result = await client.stream(
      request([makeMessage('user', [text('hi')])], false),
      { onDelta: () => undefined },
      new AbortController().signal
    )

    expect(result.text).toBe('hello')
    expect(result.usage?.totalTokens).toBe(3)
  })

  it('wraps HTTP errors without leaking credentials', async () => {
    const fakeFetch = (async () =>
      new Response('{"error":{"message":"bad key"}}', {
        status: 401
      })) as unknown as typeof fetch

    const client = new HttpChatClient({
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-secret',
      fetchImpl: fakeFetch
    })

    await expect(
      client.stream(
        request([makeMessage('user', [text('hi')])]),
        { onDelta: () => undefined },
        new AbortController().signal
      )
    ).rejects.toMatchObject({ code: 'UPSTREAM', details: { status: 401 } })
  })

  it('reports cancellation as ABORTED', async () => {
    const fakeFetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('aborted')
          error.name = 'AbortError'
          reject(error)
        })
      })) as unknown as typeof fetch

    const client = new HttpChatClient({
      baseUrl: 'https://example.test/v1',
      apiKey: null,
      fetchImpl: fakeFetch
    })
    const controller = new AbortController()
    const pending = client.stream(
      request([makeMessage('user', [text('hi')])]),
      { onDelta: () => undefined },
      controller.signal
    )
    controller.abort()

    await expect(pending).rejects.toBeInstanceOf(AppError)
    await expect(pending).rejects.toMatchObject({ code: 'ABORTED' })
  })
})
