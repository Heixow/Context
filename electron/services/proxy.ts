import {
  createServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Socket } from 'node:net'
import type { ProxyConfig, ProxyStatus, TokenUsage } from '../../shared/types'
import type { Engine } from '../../shared/engine'
import { AppError } from './errors'
import { newId } from './ids'
import type { MessageDeps } from './messages'
import { UsageSniffer } from './usage-sniffer'
import { parseProxyRequestBody, type ParsedRequest } from './wire'

const HOP_BY_HOP = new Set([
  'connection',
  'proxy-connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'trailer',
  'te',
  'proxy-authenticate',
  'proxy-authorization'
])

export interface ProxyCapturePayload {
  parsed: ParsedRequest
  endpoint: string
  createdAt: string
  usage: TokenUsage
  upstreamStatus?: number
}

export interface ProxyServiceOptions {
  engine: Engine
  onCapture: (payload: ProxyCapturePayload) => Promise<void>
  onStatus: (status: ProxyStatus) => void
  onWarning?: (message: string) => void
  now?: () => Date
  /** 单个请求体最大捕获字节数，超过则只转发不捕获。 */
  maxCaptureBytes?: number
}

function filterHeaders(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const output: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue
    if (HOP_BY_HOP.has(key.toLowerCase())) continue
    if (key.toLowerCase() === 'host') continue
    output[key] = value
  }
  return output
}

export function buildTargetUrl(baseUrl: string, requestUrl: string): URL {
  const base = new URL(baseUrl)
  const incoming = new URL(requestUrl, 'http://127.0.0.1')
  const basePath = base.pathname.replace(/\/+$/, '')
  let path = incoming.pathname

  if (basePath && basePath !== '/' && path !== basePath && !path.startsWith(`${basePath}/`)) {
    path = `${basePath}${path.startsWith('/') ? path : `/${path}`}`
  }

  return new URL(`${path}${incoming.search}`, base.origin)
}

/** 可捕获的对话请求：OpenAI 兼容 `/chat/completions` 与 Anthropic `/v1/messages`。 */
function isCapturablePath(pathname: string): boolean {
  return pathname.endsWith('/chat/completions') || pathname.endsWith('/messages')
}

/**
 * 本机回环反向代理。
 *
 * 不变量：
 * - 只监听 127.0.0.1。
 * - 请求与响应原样流式转发，SSE 不缓冲、不改写。
 * - 捕获、解析、落盘的任何异常都被吞掉，不影响转发（fail-open）。
 */
export class ProxyService {
  private readonly engine: Engine
  private readonly onCapture: (payload: ProxyCapturePayload) => Promise<void>
  private readonly onStatus: (status: ProxyStatus) => void
  private readonly onWarning?: (message: string) => void
  private readonly now: () => Date
  private readonly maxCaptureBytes: number

  private server: Server | null = null
  private config: ProxyConfig | null = null
  private port = 0
  private captured = 0
  private lastError: string | undefined
  private readonly sockets = new Set<Socket>()

  constructor(options: ProxyServiceOptions) {
    this.engine = options.engine
    this.onCapture = options.onCapture
    this.onStatus = options.onStatus
    this.onWarning = options.onWarning
    this.now = options.now ?? (() => new Date())
    this.maxCaptureBytes = options.maxCaptureBytes ?? 8 * 1024 * 1024
  }

  getStatus(): ProxyStatus {
    return {
      running: this.server !== null,
      port: this.port,
      url: this.server ? `http://127.0.0.1:${this.port}` : null,
      upstreamBaseUrl: this.config?.upstreamBaseUrl ?? '',
      captured: this.captured,
      lastError: this.lastError
    }
  }

  async start(config: ProxyConfig): Promise<ProxyStatus> {
    if (this.server) return this.getStatus()
    if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65_535) {
      throw new AppError('PROXY', `非法端口: ${config.port}`)
    }

    const server = createServer((request, response) => {
      void this.handle(request, response)
    })
    server.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.on('close', () => this.sockets.delete(socket))
    })

    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening)
        reject(error)
      }
      const onListening = () => {
        server.off('error', onError)
        resolve()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(config.port, '127.0.0.1')
    }).catch((error: Error) => {
      const code = (error as NodeJS.ErrnoException).code
      const message =
        code === 'EADDRINUSE' ? `端口 ${config.port} 已被占用` : `代理启动失败: ${error.message}`
      this.lastError = message
      throw new AppError('PROXY', message)
    })

    this.server = server
    this.config = config
    const address = server.address()
    this.port = typeof address === 'object' && address ? address.port : config.port
    this.lastError = undefined
    server.on('error', (error) => {
      this.lastError = `代理服务异常: ${error.message}`
      this.onWarning?.(this.lastError)
    })
    const status = this.getStatus()
    this.onStatus(status)
    return status
  }

  async stop(): Promise<ProxyStatus> {
    const server = this.server
    if (!server) return this.getStatus()
    this.server = null

    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()

    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      // close() 在有 keep-alive 连接时可能不回调；socket 已销毁，兜底超时。
      setTimeout(resolve, 300)
    })

    this.captured = 0
    const status = this.getStatus()
    this.onStatus(status)
    return status
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const config = this.config
    if (!config) {
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { message: 'proxy not started' } }))
      return
    }

    try {
      const target = buildTargetUrl(config.upstreamBaseUrl, request.url ?? '/')
      const endpoint = target.pathname
      const capture = isCapturablePath(endpoint)

      const chunks: Buffer[] = []
      let bytes = 0
      let overflow = false
      const sniffer = new UsageSniffer()
      let responseStatus: number | undefined
      let parsed: ParsedRequest | null = null

      if (capture) {
        request.on('data', (chunk: Buffer) => {
          if (overflow) return
          if (bytes + chunk.length > this.maxCaptureBytes) {
            overflow = true
            chunks.length = 0
            return
          }
          chunks.push(chunk)
          bytes += chunk.length
        })
      }

      const upstreamRequest: ClientRequest = (
        target.protocol === 'https:' ? httpsRequest : httpRequest
      )(
        target,
        {
          method: request.method,
          headers: filterHeaders(request.headers)
        },
        (upstreamResponse) => {
          responseStatus = upstreamResponse.statusCode ?? 502
          response.writeHead(responseStatus, filterHeaders(upstreamResponse.headers))
          response.flushHeaders()

          if (capture) {
            upstreamResponse.on('data', (chunk: Buffer) => sniffer.push(chunk))
          }
          upstreamResponse.pipe(response)
          upstreamResponse.on('end', () => {
            this.captureIfPossible({
              capture,
              overflow,
              parsed,
              endpoint,
              sniffer,
              upstreamStatus: responseStatus
            })
          })
          upstreamResponse.on('error', () => {
            response.destroy()
          })
        }
      )

      upstreamRequest.on('error', (error) => {
        this.lastError = `转发失败: ${error.message}`
        if (!response.headersSent) {
          response.writeHead(502, { 'content-type': 'application/json' })
          response.end(JSON.stringify({ error: { message: 'upstream request failed' } }))
        } else {
          response.destroy()
        }
        this.onWarning?.(this.lastError)
      })

      request.on('aborted', () => {
        upstreamRequest.destroy()
      })

      response.on('close', () => {
        if (!response.writableEnded) upstreamRequest.destroy()
      })

      request.on('end', () => {
        if (!capture || overflow) return
        try {
          const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          parsed = parseProxyRequestBody(raw, endpoint, this.messageDeps())
        } catch {
          parsed = null
        }
      })

      request.pipe(upstreamRequest)
    } catch (error) {
      this.onWarning?.(`代理异常: ${(error as Error).message}`)
      if (!response.headersSent) {
        response.writeHead(502, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: 'proxy internal error' } }))
      } else {
        response.destroy()
      }
    }
  }

  private captureIfPossible(input: {
    capture: boolean
    overflow: boolean
    parsed: ParsedRequest | null
    endpoint: string
    sniffer: UsageSniffer
    upstreamStatus?: number
  }): void {
    if (!input.capture || input.overflow || !input.parsed) return

    const parsed = input.parsed
    const estimatedPrompt =
      (parsed.system ? this.engine.estimateTokens(parsed.system) : 0) +
      parsed.messages.reduce((total, message) => total + message.tokenEstimate, 0)

    const payload: ProxyCapturePayload = {
      parsed,
      endpoint: input.endpoint,
      createdAt: this.now().toISOString(),
      usage: input.sniffer.usage() ?? {
        promptTokens: estimatedPrompt,
        completionTokens: 0,
        totalTokens: estimatedPrompt,
        source: 'estimate'
      },
      upstreamStatus: input.upstreamStatus
    }

    void this.onCapture(payload)
      .then(() => {
        this.captured += 1
        this.onStatus(this.getStatus())
      })
      .catch((error: unknown) => {
        this.onWarning?.(`代理帧落盘失败: ${(error as Error).message}`)
      })
  }

  private messageDeps(): MessageDeps {
    return {
      engine: this.engine,
      now: this.now,
      newId: () => newId('msg')
    }
  }
}
