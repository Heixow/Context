// @vitest-environment node
import { createServer, type Server } from 'node:http'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ProxyService, buildTargetUrl, type ProxyCapturePayload } from '../electron/services/proxy'
import { engine } from './helpers'

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return address.port
}

async function waitFor<T>(read: () => T | undefined, timeoutMs = 3000): Promise<T> {
  const started = Date.now()
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('ProxyService', () => {
  let upstream: Server
  let upstreamPort = 0
  let proxy: ProxyService
  let captured: ProxyCapturePayload[] = []
  let captureError = false

  beforeEach(async () => {
    captured = []
    captureError = false
    upstream = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => chunks.push(chunk))
      request.on('end', () => {
        if (request.url?.includes('/messages')) {
          response.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache'
          })
          response.write(
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1}}}\n\n'
          )
          response.write(
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}\n\n'
          )
          setTimeout(() => {
            response.write(
              'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":5}}\n\n'
            )
            response.write('event: message_stop\ndata: {"type":"message_stop"}\n\n')
            response.end()
          }, 20)
          return
        }
        if (request.url?.includes('/chat/completions')) {
          response.writeHead(200, {
            'content-type': 'text/event-stream',
            'cache-control': 'no-cache'
          })
          response.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n')
          setTimeout(() => {
            response.write(
              'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}\n\n'
            )
            response.write('data: [DONE]\n\n')
            response.end()
          }, 20)
          return
        }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ ok: true, url: request.url }))
      })
    })
    upstreamPort = await listen(upstream)

    proxy = new ProxyService({
      engine: engine,
      onCapture: async (payload) => {
        if (captureError) throw new Error('capture failed')
        captured.push(payload)
      },
      onStatus: () => undefined,
      onWarning: () => undefined
    })
    await proxy.start({
      enabled: true,
      port: 0,
      upstreamBaseUrl: `http://127.0.0.1:${upstreamPort}`
    })
  })

  afterEach(async () => {
    await proxy.stop()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  })

  it('forwards SSE unchanged and captures the request with usage', async () => {
    const status = proxy.getStatus()
    expect(status.running).toBe(true)
    expect(status.url).toMatch(/^http:\/\/127\.0\.0\.1:/)

    const response = await fetch(`${status.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer secret' },
      body: JSON.stringify({
        model: 'gpt-test',
        stream: true,
        messages: [
          { role: 'system', content: 'be nice' },
          { role: 'user', content: 'hello' }
        ],
        tools: [{ type: 'function', function: { name: 'search', parameters: { type: 'object' } } }]
      })
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const text = await response.text()
    expect(text).toContain('"content":"hi"')
    expect(text).toContain('[DONE]')

    const payload = await waitFor(() => captured[0])
    expect(payload.parsed.model).toBe('gpt-test')
    expect(payload.parsed.system).toBe('be nice')
    expect(payload.parsed.messages).toHaveLength(1)
    expect(payload.parsed.tools[0].name).toBe('search')
    expect(payload.usage).toMatchObject({ promptTokens: 5, completionTokens: 1, source: 'api' })
    expect(payload.upstreamStatus).toBe(200)
    expect(payload.endpoint).toBe('/v1/chat/completions')
  })

  it('captures Anthropic /v1/messages and merges streaming usage', async () => {
    const status = proxy.getStatus()
    const response = await fetch(`${status.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        stream: true,
        max_tokens: 100,
        system: 'be nice',
        messages: [{ role: 'user', content: 'hello' }],
        tools: [{ name: 'search', description: '搜索', input_schema: { type: 'object' } }]
      })
    })

    expect(response.status).toBe(200)
    const text = await response.text()
    expect(text).toContain('message_start')
    expect(text).toContain('message_stop')

    const payload = await waitFor(() => captured[0])
    expect(payload.endpoint).toBe('/v1/messages')
    expect(payload.parsed.model).toBe('deepseek-chat')
    expect(payload.parsed.system).toBe('be nice')
    expect(payload.parsed.messages).toHaveLength(1)
    expect(payload.parsed.tools[0]).toMatchObject({
      name: 'search',
      parameters: { type: 'object' }
    })
    expect(payload.usage).toMatchObject({ promptTokens: 12, completionTokens: 5, source: 'api' })
  })

  it('stays fail-open when capture throws', async () => {
    captureError = true
    const status = proxy.getStatus()
    const response = await fetch(`${status.url}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'x' }] })
    })
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('hi')
    expect(captured).toHaveLength(0)
  })

  it('passes non-chat paths through without capturing', async () => {
    const status = proxy.getStatus()
    const response = await fetch(`${status.url}/v1/models`)
    expect(await response.json()).toMatchObject({ ok: true, url: '/v1/models' })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(captured).toHaveLength(0)
  })

  it('prefixes the upstream base path when needed', () => {
    expect(buildTargetUrl('https://api.test/v1', '/chat/completions').toString()).toBe(
      'https://api.test/v1/chat/completions'
    )
    expect(buildTargetUrl('https://api.test/v1', '/v1/chat/completions').toString()).toBe(
      'https://api.test/v1/chat/completions'
    )
    expect(buildTargetUrl('https://api.test', '/v1/models?x=1').toString()).toBe(
      'https://api.test/v1/models?x=1'
    )
  })
})
