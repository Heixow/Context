// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { estimateTokens, normalizeUsage, usageFromWire } from './tokens'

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

describe('usageFromWire', () => {
  it('reads OpenAI usage', () => {
    expect(usageFromWire({ usage: { prompt_tokens: 10, completion_tokens: 4 } })).toMatchObject({
      promptTokens: 10,
      completionTokens: 4,
      totalTokens: 14,
      source: 'api'
    })
  })

  it('reads Anthropic usage from usage, message.usage or top level', () => {
    expect(usageFromWire({ usage: { input_tokens: 7, output_tokens: 3 } })).toMatchObject({
      promptTokens: 7,
      completionTokens: 3
    })
    expect(
      usageFromWire({
        type: 'message_start',
        message: { usage: { input_tokens: 7, output_tokens: 1 } }
      })
    ).toMatchObject({ promptTokens: 7, completionTokens: 1 })
    expect(usageFromWire({ type: 'message_delta', usage: { output_tokens: 9 } })).toMatchObject({
      completionTokens: 9
    })
  })

  it('returns null when no usage fields exist', () => {
    expect(usageFromWire({ usage: {} })).toBeNull()
    expect(usageFromWire(null)).toBeNull()
  })
})
