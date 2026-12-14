// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { estimateTokens, normalizeUsage } from './tokens'

describe('estimateTokens', () => {
  it('estimates ascii at 4 chars per token', () => {
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('')).toBe(0)
  })

  it('counts non-ascii characters one token each', () => {
    expect(estimateTokens('你好')).toBe(2)
    expect(estimateTokens('a你好')).toBe(3)
  })
})

describe('normalizeUsage', () => {
  it('marks usage as api when any upstream field is present', () => {
    expect(normalizeUsage({ promptTokens: 10, completionTokens: 5 })).toEqual({
      promptTokens: 10,
      completionTokens: 5,
      totalTokens: 15,
      source: 'api'
    })
  })

  it('falls back to estimate when no upstream fields are present', () => {
    expect(normalizeUsage({})).toEqual({
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      source: 'estimate'
    })
  })

  it('honours an explicit total', () => {
    expect(normalizeUsage({ promptTokens: 10, totalTokens: 42 })).toMatchObject({
      totalTokens: 42
    })
  })
})
