import type {
  AppConfig,
  ConfigPatch,
  ConfigView,
  ProviderConfig,
  ProxyConfig,
  RetentionConfig
} from '../../shared/types'
import type { ConnectionTestResult } from '../../shared/ipc'
import { AppError } from './errors'
import { JsonFileStore } from './json-store'
import type { FileSecretStore } from './secret-store'

export const DEFAULT_CONFIG: AppConfig = {
  version: 1,
  provider: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    stream: true
  },
  matching: {
    policy: 'suggest'
  },
  proxy: {
    enabled: false,
    port: 8787,
    upstreamBaseUrl: 'https://api.openai.com'
  },
  retention: {
    maxFramesPerSession: 500
  }
}

const CONFIG_FILE = 'config.json'
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'proxy-authorization',
  'cookie'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeBaseUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim().replace(/\/+$/, '')
  if (!trimmed) return fallback
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return fallback
    return trimmed
  } catch {
    return fallback
  }
}

function normalizeHeaders(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined
  const headers: Record<string, string> = {}
  for (const [key, headerValue] of Object.entries(value)) {
    if (typeof headerValue !== 'string') continue
    if (SENSITIVE_HEADERS.has(key.toLowerCase())) continue
    headers[key] = headerValue
  }
  return Object.keys(headers).length > 0 ? headers : undefined
}

function normalizeNumber(
  value: unknown,
  fallback: number | undefined,
  min: number,
  max: number
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  if (value < min || value > max) return fallback
  return value
}

function normalizeProvider(value: unknown): ProviderConfig {
  const raw = isRecord(value) ? value : {}
  const defaults = DEFAULT_CONFIG.provider
  const model =
    typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim() : defaults.model
  const maxTokens = normalizeNumber(raw.maxTokens, undefined, 1, 200_000)
  const temperature = normalizeNumber(raw.temperature, undefined, 0, 2)
  return {
    baseUrl: normalizeBaseUrl(raw.baseUrl, defaults.baseUrl),
    model,
    stream: typeof raw.stream === 'boolean' ? raw.stream : defaults.stream,
    temperature,
    maxTokens,
    headers: normalizeHeaders(raw.headers)
  }
}

function normalizeProxy(value: unknown): ProxyConfig {
  const raw = isRecord(value) ? value : {}
  const defaults = DEFAULT_CONFIG.proxy
  const port = normalizeNumber(raw.port, defaults.port, 1024, 65_535)
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    port: port === undefined ? defaults.port : Math.round(port),
    upstreamBaseUrl: normalizeBaseUrl(raw.upstreamBaseUrl, defaults.upstreamBaseUrl)
  }
}

function normalizeRetention(value: unknown): RetentionConfig {
  const raw = isRecord(value) ? value : {}
  const defaults = DEFAULT_CONFIG.retention
  const maxFrames = normalizeNumber(raw.maxFramesPerSession, defaults.maxFramesPerSession, 10, 5000)
  return {
    maxFramesPerSession:
      maxFrames === undefined ? defaults.maxFramesPerSession : Math.round(maxFrames)
  }
}

/** 任意来源的配置 -> 合法配置；非法字段回退默认值，忽略未知字段。 */
export function normalizeConfig(value: unknown): AppConfig {
  const raw = isRecord(value) ? value : {}
  const matching = isRecord(raw.matching) ? raw.matching : {}
  return {
    version: 1,
    provider: normalizeProvider(raw.provider),
    matching: {
      policy:
        matching.policy === 'auto' || matching.policy === 'suggest' ? matching.policy : 'suggest'
    },
    proxy: normalizeProxy(raw.proxy),
    retention: normalizeRetention(raw.retention)
  }
}

function mergeDefined<T extends object>(base: T, patch?: Partial<T>): T {
  if (!patch) return base
  const output: T = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) (output as Record<string, unknown>)[key] = value
  }
  return output
}

export class ConfigStore {
  private readonly files: JsonFileStore
  private readonly secrets: FileSecretStore
  private cached: AppConfig | null = null

  constructor(files: JsonFileStore, secrets: FileSecretStore) {
    this.files = files
    this.secrets = secrets
  }

  async read(): Promise<AppConfig> {
    if (this.cached) return this.cached
    const raw = await this.files.readJson<unknown>(CONFIG_FILE, () => null)
    const config = normalizeConfig(raw)
    if (raw === null) await this.files.writeJson(CONFIG_FILE, config)
    this.cached = config
    return config
  }

  async view(): Promise<ConfigView> {
    const [config, hasApiKey, keyStorage] = await Promise.all([
      this.read(),
      this.secrets.has(),
      this.secrets.storage()
    ])
    return { ...config, hasApiKey, keyStorage }
  }

  async update(patch: ConfigPatch): Promise<ConfigView> {
    const current = await this.read()
    const next = normalizeConfig({
      ...current,
      provider: mergeDefined(current.provider, patch.provider),
      matching: mergeDefined(current.matching, patch.matching),
      proxy: mergeDefined(current.proxy, patch.proxy),
      retention: mergeDefined(current.retention, patch.retention)
    })
    await this.files.writeJson(CONFIG_FILE, next)
    this.cached = next
    return this.view()
  }

  async setApiKey(apiKey: string): Promise<ConfigView> {
    await this.secrets.write(apiKey)
    return this.view()
  }

  async clearApiKey(): Promise<ConfigView> {
    await this.secrets.clear()
    return this.view()
  }

  getApiKey(): Promise<string | null> {
    return this.secrets.read()
  }

  /** 用 `/models` 做一次低成本的连通性检查；部分兼容服务没有该端点时会返回错误。 */
  async testConnection(fetchImpl: typeof fetch = fetch): Promise<ConnectionTestResult> {
    const config = await this.read()
    const key = await this.secrets.read()
    const url = `${config.provider.baseUrl.replace(/\/+$/, '')}/models`
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(config.provider.headers ?? {})
    }
    if (key) headers.authorization = `Bearer ${key}`

    const startedAt = Date.now()
    let response: Response
    try {
      response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(15_000) })
    } catch (error) {
      throw new AppError('UPSTREAM', `连接失败: ${(error as Error).message}`)
    }
    const latencyMs = Date.now() - startedAt
    const text = await response.text()

    if (!response.ok) {
      throw new AppError('UPSTREAM', `模型列表请求失败: HTTP ${response.status}`, {
        status: response.status,
        body: text.slice(0, 500)
      })
    }

    let models: string[] = []
    try {
      const parsed: unknown = JSON.parse(text)
      if (isRecord(parsed) && Array.isArray(parsed.data)) {
        models = parsed.data
          .map((item) => (isRecord(item) && typeof item.id === 'string' ? item.id : ''))
          .filter((id) => id.length > 0)
      }
    } catch {
      // 兼容服务可能返回非 JSON；HTTP 2xx 仍视为连通。
    }

    return { latencyMs, models }
  }
}
