// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { sha256Hex } from './sha256'

describe('sha256Hex', () => {
  const cases = [
    '',
    'abc',
    'The quick brown fox jumps over the lazy dog',
    '你好，世界',
    '🙂 emoji + 中文',
    'a'.repeat(1000)
  ]

  it('matches node:crypto for ascii and unicode inputs', () => {
    for (const input of cases) {
      const expected = createHash('sha256').update(input).digest('hex')
      expect(sha256Hex(input)).toBe(expected)
    }
  })

  it('returns 64 hex chars', () => {
    expect(sha256Hex('abc')).toMatch(/^[0-9a-f]{64}$/)
  })
})
