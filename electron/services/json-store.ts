import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, resolve, sep } from 'node:path'
import { AppError } from './errors'

/** 串行化对同一份文件的读改写，避免并发标注/落盘互相覆盖。 */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve()

  run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.tail.then(task, task)
    this.tail = next.catch(() => undefined)
    return next
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

function isRetryableRenameError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
}

export interface JsonFileStoreOptions {
  /** 损坏文件的告警出口，默认静默；主进程会接到 logger。 */
  onWarning?: (message: string) => void
}

/**
 * 基于本地文件的 JSON 存储。
 *
 * - 所有写入走「临时文件 + rename」，避免半截 JSON。
 * - 读到损坏文件时改名保留现场并回退默认值，不让单个文件毁掉整个应用。
 * - 路径只能落在 root 内，防止会话 id 注入路径。
 */
export class JsonFileStore {
  private readonly root: string
  private readonly onWarning?: (message: string) => void

  constructor(root: string, options: JsonFileStoreOptions = {}) {
    this.root = resolve(root)
    this.onWarning = options.onWarning
  }

  getRoot(): string {
    return this.root
  }

  pathOf(relativePath: string): string {
    if (isAbsolute(relativePath)) {
      throw new AppError('STORAGE', `拒绝绝对路径: ${relativePath}`)
    }
    const full = resolve(this.root, relativePath)
    if (full !== this.root && !full.startsWith(this.root + sep)) {
      throw new AppError('STORAGE', `路径越界: ${relativePath}`)
    }
    return full
  }

  async ensureDir(relativePath: string): Promise<void> {
    await mkdir(this.pathOf(relativePath), { recursive: true })
  }

  async readJson<T>(relativePath: string, fallback: () => T): Promise<T> {
    const file = this.pathOf(relativePath)
    let raw: string
    try {
      raw = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback()
      throw new AppError('STORAGE', `读取失败: ${relativePath}`, error)
    }

    try {
      return JSON.parse(raw) as T
    } catch {
      const quarantine = `${file}.corrupt-${Date.now()}`
      try {
        await rename(file, quarantine)
      } catch {
        // 隔离失败不影响回退；下次写入仍会覆盖。
      }
      this.onWarning?.(`JSON 解析失败，已隔离 ${relativePath} -> ${quarantine}`)
      return fallback()
    }
  }

  async writeJson(relativePath: string, value: unknown): Promise<void> {
    const file = this.pathOf(relativePath)
    const directory = dirname(file)
    await mkdir(directory, { recursive: true })

    const temp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
    const serialized = `${JSON.stringify(value, null, 2)}\n`
    try {
      await writeFile(temp, serialized, 'utf8')
      try {
        await this.renameWithRetry(temp, file)
      } catch (error) {
        // Windows 上 AppData 被重定向到其他卷时，同目录 rename 也可能返回 EXDEV。
        if ((error as NodeJS.ErrnoException | undefined)?.code !== 'EXDEV') throw error
        await this.copyWithRetry(temp, file)
      }
      await rm(temp, { force: true }).catch(() => undefined)
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined)
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      throw new AppError('STORAGE', `写入失败: ${relativePath}${code ? ` (${code})` : ''}`, error)
    }
  }

  async remove(relativePath: string): Promise<void> {
    await rm(this.pathOf(relativePath), { recursive: true, force: true })
  }

  async list(relativePath: string): Promise<string[]> {
    try {
      return await readdir(this.pathOf(relativePath))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw new AppError('STORAGE', `列目录失败: ${relativePath}`, error)
    }
  }

  private async renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(from, to)
        return
      } catch (error) {
        if (attempt >= 3 || !isRetryableRenameError(error)) throw error
        await delay(15 * (attempt + 1))
      }
    }
  }

  private async copyWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await copyFile(from, to)
        return
      } catch (error) {
        if (attempt >= 3 || !isRetryableRenameError(error)) throw error
        await delay(15 * (attempt + 1))
      }
    }
  }
}
