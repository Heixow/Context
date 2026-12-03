import { safeStorage } from 'electron'
import type { CipherPort } from './secret-store'

/**
 * Electron safeStorage 适配器。
 * 只允许 main 引用本文件，避免测试被迫加载 Electron。
 */
export const safeStorageCipher: CipherPort = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain: string) => safeStorage.encryptString(plain),
  decrypt: (payload: Buffer) => safeStorage.decryptString(payload)
}
