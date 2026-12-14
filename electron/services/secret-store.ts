import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { KeyStorage } from '../../shared/types'
import { AppError } from './errors'

/** 加密能力端口；主进程注入 Electron safeStorage，测试注入假实现。 */
export interface CipherPort {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(payload: Buffer): string
}

export interface SecretStoreOptions {
  filePath: string
  cipher: CipherPort
  onWarning?: (message: string) => void
}

/**
 * API Key 存储。
 *
 * - 系统加密可用时，只落盘密文（`secrets.bin`，base64）。
 * - 加密不可用时退化为「仅本次进程内存」，绝不写明文；此时写操作会删除旧密文，
 *   避免下次启动悄悄使用旧 key。
 */
export class FileSecretStore {
  private readonly filePath: string
  private readonly cipher: CipherPort
  private readonly onWarning?: (message: string) => void
  private memoryKey: string | null = null

  constructor(options: SecretStoreOptions) {
    this.filePath = options.filePath
    this.cipher = options.cipher
    this.onWarning = options.onWarning
  }

  async read(): Promise<string | null> {
    if (this.memoryKey) return this.memoryKey
    const payload = await this.readFile()
    if (!payload) return null
    if (!this.cipher.isAvailable()) {
      this.onWarning?.('系统加密不可用，无法解密已保存的 API Key')
      return null
    }
    try {
      return this.cipher.decrypt(payload)
    } catch {
      this.onWarning?.('API Key 解密失败，请重新设置')
      return null
    }
  }

  async write(apiKey: string): Promise<KeyStorage> {
    const key = apiKey.trim()
    if (!key) throw new AppError('INVALID_INPUT', 'API Key 不能为空')

    if (!this.cipher.isAvailable()) {
      this.memoryKey = key
      await rm(this.filePath, { force: true }).catch(() => undefined)
      this.onWarning?.('系统加密不可用，API Key 仅保存在本次运行的内存中')
      return 'memory'
    }

    const encrypted = this.cipher.encrypt(key)
    await mkdir(dirname(this.filePath), { recursive: true })
    const temp = `${this.filePath}.${process.pid}.tmp`
    await writeFile(temp, encrypted.toString('base64'), 'utf8')
    await rename(temp, this.filePath)
    this.memoryKey = null
    return 'encrypted'
  }

  async clear(): Promise<void> {
    this.memoryKey = null
    await rm(this.filePath, { force: true })
  }

  async has(): Promise<boolean> {
    if (this.memoryKey) return true
    if (!this.cipher.isAvailable()) return false
    return (await this.readFile()) !== null
  }

  async storage(): Promise<KeyStorage> {
    if (this.memoryKey) return 'memory'
    return (await this.readFile()) !== null ? 'encrypted' : 'none'
  }

  private async readFile(): Promise<Buffer | null> {
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const trimmed = raw.trim()
      if (!trimmed) return null
      return Buffer.from(trimmed, 'base64')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      this.onWarning?.(`读取 API Key 失败: ${(error as Error).message}`)
      return null
    }
  }
}
