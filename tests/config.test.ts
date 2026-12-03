// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../electron/services/config'
import { JsonFileStore } from '../electron/services/json-store'
import { FileSecretStore, type CipherPort } from '../electron/services/secret-store'
import { AppError } from '../electron/services/errors'

const fakeCipher: CipherPort = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
  decrypt: (payload) => payload.toString('utf8').replace(/^enc:/, '')
}

describe('normalizeConfig', () => {
  it('falls back to defaults for invalid fields', () => {
    const config = normalizeConfig({
      provider: { baseUrl: 'ftp://example.com', model: '  ', temperature: 99, maxTokens: 0 },
      proxy: { port: 1, upstreamBaseUrl: 'not a url' },
      retention: { maxFramesPerSession: 1 },
      matching: { policy: 'weird' }
    })

    expect(config.provider.baseUrl).toBe(DEFAULT_CONFIG.provider.baseUrl)
    expect(config.provider.model).toBe(DEFAULT_CONFIG.provider.model)
    expect(config.provider.temperature).toBeUndefined()
    expect(config.provider.maxTokens).toBeUndefined()
    expect(config.proxy.port).toBe(DEFAULT_CONFIG.proxy.port)
    expect(config.retention.maxFramesPerSession).toBe(DEFAULT_CONFIG.retention.maxFramesPerSession)
    expect(config.matching.policy).toBe('suggest')
  })

  it('never keeps credential-like headers in config', () => {
    const config = normalizeConfig({
      provider: {
        headers: { Authorization: 'Bearer nope', 'X-Api-Key': 'nope', 'x-custom': 'ok' }
      }
    })
    expect(config.provider.headers).toEqual({ 'x-custom': 'ok' })
  })
})

describe('ConfigStore', () => {
  let dir: string
  let configStore: ConfigStore

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'acv-config-'))
    const files = new JsonFileStore(dir)
    const secrets = new FileSecretStore({
      filePath: join(dir, 'secrets.bin'),
      cipher: fakeCipher
    })
    configStore = new ConfigStore(files, secrets)
    await configStore.read()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('merges partial updates without losing other fields', async () => {
    const view = await configStore.update({
      provider: { model: 'next-model' },
      matching: { policy: 'auto' }
    })

    expect(view.provider.model).toBe('next-model')
    expect(view.provider.baseUrl).toBe(DEFAULT_CONFIG.provider.baseUrl)
    expect(view.matching.policy).toBe('auto')
  })

  it('stores the API key encrypted and never exposes it in config.json', async () => {
    const view = await configStore.setApiKey('sk-super-secret')
    expect(view.hasApiKey).toBe(true)
    expect(view.keyStorage).toBe('encrypted')

    const secretFile = await readFile(join(dir, 'secrets.bin'), 'utf8')
    expect(secretFile).not.toContain('sk-super-secret')
    const configFile = await readFile(join(dir, 'config.json'), 'utf8')
    expect(configFile).not.toContain('sk-super-secret')

    expect(await configStore.getApiKey()).toBe('sk-super-secret')
    await configStore.clearApiKey()
    expect(await configStore.getApiKey()).toBeNull()
  })

  it('tests connectivity with the stored key and parses models', async () => {
    await configStore.setApiKey('sk-test')
    const calls: { url: string; init?: RequestInit }[] = []
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return new Response(JSON.stringify({ data: [{ id: 'model-a' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as typeof fetch

    const result = await configStore.testConnection(fakeFetch)
    expect(result.models).toEqual(['model-a'])
    expect(calls[0].url.endsWith('/models')).toBe(true)
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer sk-test')
  })

  it('surfaces upstream HTTP errors', async () => {
    const fakeFetch = (async () => new Response('bad key', { status: 401 })) as typeof fetch
    await expect(configStore.testConnection(fakeFetch)).rejects.toBeInstanceOf(AppError)
  })
})
