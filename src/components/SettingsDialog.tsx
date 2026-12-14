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

  const testConnection = () =>
    run(async () => {
      setTestResult(undefined)
      const result = await window.api.config.testConnection()
      if (!result.ok) return result.error.message
      setTestResult(result.data)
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
          <h2>设置 · Provider 与代理</h2>
          <button type="button" className="preview-close" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="dialog-body settings-body">
          <section className="settings-group">
            <h3>Provider</h3>
            <label className="settings-field">
              <span>Base URL</span>
              <input
                value={form.baseUrl}
                onChange={(event) => setForm((f) => ({ ...f, baseUrl: event.target.value }))}
                placeholder="https://api.openai.com/v1"
              />
            </label>
            <label className="settings-field">
              <span>Model</span>
              <input
                value={form.model}
                onChange={(event) => setForm((f) => ({ ...f, model: event.target.value }))}
                placeholder="gpt-4o-mini"
              />
            </label>
            <div className="settings-row">
              <label className="settings-field">
                <span>Temperature</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={form.temperature}
                  onChange={(event) => setForm((f) => ({ ...f, temperature: event.target.value }))}
                />
              </label>
              <label className="settings-field">
                <span>Max Tokens</span>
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
                <span>流式</span>
              </label>
            </div>
            <div className="settings-actions">
              <button
                type="button"
                className="btn"
                onClick={saveProvider}
                disabled={busy || isMock}
              >
                保存 Provider
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={testConnection}
                disabled={busy || isMock}
              >
                测试连接
              </button>
            </div>
            {testResult && (
              <div className="dialog-note">
                连接成功 · {testResult.latencyMs}ms · 发现 {testResult.models.length} 个模型
              </div>
            )}
          </section>

          <section className="settings-group">
            <h3>API Key {config?.hasApiKey ? '· 已保存' : ''}</h3>
            <div className="settings-row">
              <input
                type="password"
                className="settings-key"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder="sk-…（仅本地加密存储，不回显）"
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
            <h3>反向代理 {proxy?.running ? '· 运行中' : ''}</h3>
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
                <span>上游 Base URL</span>
                <input
                  value={form.upstreamBaseUrl}
                  onChange={(event) =>
                    setForm((f) => ({ ...f, upstreamBaseUrl: event.target.value }))
                  }
                  placeholder="https://api.openai.com"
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
              {proxy?.url && <span className="settings-hint">外部客户端指向 {proxy.url}</span>}
            </div>
          </section>

          {error && (
            <div className="dialog-error" role="alert">
              {error}
            </div>
          )}
          {isMock && (
            <div className="dialog-note">
              mock 模式：设置已禁用，请在 Electron 应用内接入真实 Provider。
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
