import { useEffect, useRef, useState } from 'react'
import type { ConfigView, ProxyStatus } from '@shared/types'
import type { ConnectionTestResult } from '@shared/ipc'

interface SettingsDialogProps {
  isMock: boolean
  onClose: () => void
}

interface SettingsForm {
  baseUrl: string
  model: string
  temperature: string
  maxTokens: string
  stream: boolean
  port: string
  upstreamBaseUrl: string
}

function numberOrUndefined(value: string): number | undefined {
  if (value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** http:// 的公开地址不会带上鉴权（或跳转后丢弃），几乎必然 401；只放行本机地址。 */
function isInsecureBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:') return false
    return !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
  } catch {
    return false
  }
}

const MODEL_OPTIONS = [
  { value: 'deepseek-chat', label: 'deepseek-chat（DeepSeek-V3）' },
  { value: 'deepseek-reasoner', label: 'deepseek-reasoner（DeepSeek-R1）' }
]

function modelOptions(
  model: string,
  extraModels: string[] = []
): Array<{ value: string; label: string }> {
  const options = [...MODEL_OPTIONS]
  for (const value of extraModels) {
    if (!options.some((option) => option.value === value)) {
      options.push({ value, label: value })
    }
  }
  if (model && !options.some((option) => option.value === model)) {
    options.push({ value: model, label: model })
  }
  return options
}

export default function SettingsDialog({ isMock, onClose }: SettingsDialogProps) {
  const [config, setConfig] = useState<ConfigView | null>(null)
  const [proxy, setProxy] = useState<ProxyStatus | null>(null)
  const [form, setForm] = useState<SettingsForm>({
    baseUrl: '',
    model: '',
    temperature: '',
    maxTokens: '',
    stream: true,
    port: '8787',
    upstreamBaseUrl: ''
  })
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [testResult, setTestResult] = useState<ConnectionTestResult>()
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const [modelsNote, setModelsNote] = useState<string>()
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (isMock) return
    let cancelled = false
    setError(undefined)
    void (async () => {
      try {
        const [cfg, status] = await Promise.all([
          window.api.config.read(),
          window.api.proxy.status()
        ])
        if (cancelled) return
        if (cfg.ok) {
          setConfig(cfg.data)
          setForm({
            baseUrl: cfg.data.provider.baseUrl,
            model: cfg.data.provider.model,
            temperature: cfg.data.provider.temperature?.toString() ?? '',
            maxTokens: cfg.data.provider.maxTokens?.toString() ?? '',
            stream: cfg.data.provider.stream,
            port: cfg.data.proxy.port.toString(),
            upstreamBaseUrl: cfg.data.proxy.upstreamBaseUrl
          })
        } else {
          setError(cfg.error.message)
        }
        if (status.ok) setProxy(status.data)
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [isMock])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const run = async (action: () => Promise<string | undefined>): Promise<void> => {
    if (isMock) return
    setBusy(true)
    setError(undefined)
    const message = await action()
    setBusy(false)
    if (message) setError(message)
  }

  const saveProvider = () =>
    run(async () => {
      const result = await window.api.config.update({
        provider: {
          baseUrl: form.baseUrl,
          model: form.model,
          temperature: numberOrUndefined(form.temperature),
          maxTokens: numberOrUndefined(form.maxTokens),
          stream: form.stream
        }
      })
      if (!result.ok) return result.error.message
      setConfig(result.data)
      return undefined
    })

  const saveKey = () =>
    run(async () => {
      const result = await window.api.config.setApiKey(apiKey)
      if (!result.ok) return result.error.message
      setConfig(result.data)
      setApiKey('')
      return undefined
    })

  const clearKey = () =>
    run(async () => {
      const result = await window.api.config.clearApiKey()
      if (!result.ok) return result.error.message
      setConfig(result.data)
      return undefined
    })

  /** 测试连接 / 获取模型列表都使用「已保存」的密钥；输入框里有新密钥时先落盘。 */
  const persistDraftKey = async (): Promise<string | undefined> => {
    if (!apiKey.trim()) return undefined
    const saved = await window.api.config.setApiKey(apiKey.trim())
    if (!saved.ok) return saved.error.message
    setConfig(saved.data)
    setApiKey('')
    return undefined
  }

  const testConnection = () =>
    run(async () => {
      setTestResult(undefined)
      const keyError = await persistDraftKey()
      if (keyError) return keyError
      const result = await window.api.config.testConnection()
      if (!result.ok) return result.error.message
      setTestResult(result.data)
      return undefined
    })

  const fetchModels = () =>
    run(async () => {
      setModelsNote(undefined)
      const keyError = await persistDraftKey()
      if (keyError) return keyError
      const result = await window.api.config.testConnection()
      if (!result.ok) return result.error.message
      setFetchedModels(result.data.models)
      setModelsNote(
        result.data.models.length > 0
          ? `已获取 ${result.data.models.length} 个模型，已填入下拉框`
          : '服务未返回模型列表，仍使用预设选项'
      )
      return undefined
    })

  const startProxy = () =>
    run(async () => {
      const result = await window.api.proxy.start({
        port: numberOrUndefined(form.port),
        upstreamBaseUrl: form.upstreamBaseUrl
      })
      if (!result.ok) return result.error.message
      setProxy(result.data)
      const cfg = await window.api.config.read()
      if (cfg.ok) setConfig(cfg.data)
      return undefined
    })

  const stopProxy = () =>
    run(async () => {
      const result = await window.api.proxy.stop()
      if (!result.ok) return result.error.message
      setProxy(result.data)
      const cfg = await window.api.config.read()
      if (cfg.ok) setConfig(cfg.data)
      return undefined
    })

  return (
    <div className="dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        ref={dialogRef}
        className="dialog dialog-wide"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dialog-head">
          <h2>设置</h2>
          <button type="button" className="preview-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="dialog-body settings-body">
          <section className="settings-group">
            <h3>模型服务</h3>
            <p className="settings-desc">
              填写模型服务商提供的接口地址和模型名称。保存后就可以在本应用里直接对话。
            </p>
            <label className="settings-field">
              <span>接口地址</span>
              <input
                value={form.baseUrl}
                onChange={(event) => setForm((f) => ({ ...f, baseUrl: event.target.value }))}
                placeholder="例如 https://api.deepseek.com"
                aria-invalid={isInsecureBaseUrl(form.baseUrl)}
              />
            </label>
            {isInsecureBaseUrl(form.baseUrl) && (
              <p className="settings-warn" role="alert">
                公开模型服务必须使用 https://，写成 http:// 会导致鉴权失败（HTTP 401）。
              </p>
            )}
            <label className="settings-field">
              <span>模型名称</span>
              <select
                value={form.model}
                onChange={(event) => setForm((f) => ({ ...f, model: event.target.value }))}
              >
                {modelOptions(form.model, fetchedModels).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <details className="settings-advanced">
              <summary>高级选项</summary>
              <div className="settings-row">
                <label className="settings-field">
                  <span>温度（越高回答越随机）</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="2"
                    value={form.temperature}
                    onChange={(event) =>
                      setForm((f) => ({ ...f, temperature: event.target.value }))
                    }
                  />
                </label>
                <label className="settings-field">
                  <span>最大输出 tokens</span>
                  <input
                    type="number"
                    min="1"
                    value={form.maxTokens}
                    onChange={(event) => setForm((f) => ({ ...f, maxTokens: event.target.value }))}
                  />
                </label>
                <label className="settings-check">
                  <input
                    type="checkbox"
                    checked={form.stream}
                    onChange={(event) => setForm((f) => ({ ...f, stream: event.target.checked }))}
                  />
                  <span>边生成边显示</span>
                </label>
              </div>
            </details>
            <div className="settings-actions">
              <button
                type="button"
                className="btn"
                onClick={saveProvider}
                disabled={busy || isMock}
              >
                保存
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={testConnection}
                disabled={busy || isMock}
              >
                测试连接
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={fetchModels}
                disabled={busy || isMock}
              >
                获取模型列表
              </button>
            </div>
            {testResult && (
              <div className="dialog-note">
                连接成功 · 用时 {testResult.latencyMs}ms · 找到 {testResult.models.length}{' '}
                个可用模型
              </div>
            )}
            {modelsNote && <div className="dialog-note">{modelsNote}</div>}
          </section>

          <section className="settings-group">
            <h3>接口密钥{config?.hasApiKey ? '（已保存）' : ''}</h3>
            <p className="settings-desc">
              密钥只保存在本机，不会上传到任何地方。密钥必须与上面的接口地址属于同一家服务商（例如
              DeepSeek 的地址要配 DeepSeek 的密钥）；填写后点「保存密钥」，或直接点「测试连接 /
              获取模型列表」会自动保存。
            </p>
            <div className="settings-row">
              <input
                type="password"
                className="settings-key"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="粘贴你的 API 密钥（形如 sk-…）"
              />
              <button
                type="button"
                className="btn"
                onClick={saveKey}
                disabled={busy || isMock || !apiKey}
              >
                保存密钥
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={clearKey}
                disabled={busy || isMock}
              >
                清除
              </button>
            </div>
          </section>

          <section className="settings-group">
            <h3>本地转发代理{proxy?.running ? '（运行中）' : ''}</h3>
            <p className="settings-desc">
              打开后，把其他客户端（例如 Claude
              Code）的接口地址改成下面的本地地址，就能在这里看到它们实际发出的请求。
            </p>
            <div className="settings-row">
              <label className="settings-field">
                <span>端口</span>
                <input
                  type="number"
                  min="1024"
                  max="65535"
                  value={form.port}
                  onChange={(event) => setForm((f) => ({ ...f, port: event.target.value }))}
                />
              </label>
              <label className="settings-field">
                <span>转发到哪里（上游地址）</span>
                <input
                  value={form.upstreamBaseUrl}
                  onChange={(event) =>
                    setForm((f) => ({ ...f, upstreamBaseUrl: event.target.value }))
                  }
                  placeholder="例如 https://api.deepseek.com"
                />
              </label>
            </div>
            <div className="settings-actions">
              {proxy?.running ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={stopProxy}
                  disabled={busy}
                >
                  停止代理
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  onClick={startProxy}
                  disabled={busy || isMock}
                >
                  启动代理
                </button>
              )}
              {proxy?.url && <span className="settings-hint">其他客户端填写：{proxy.url}</span>}
            </div>
          </section>

          {error && (
            <div className="dialog-error" role="alert">
              {error}
            </div>
          )}
          {isMock && (
            <div className="dialog-note">演示模式下不能修改设置。请在桌面应用中打开本页面。</div>
          )}
        </div>
      </div>
    </div>
  )
}
