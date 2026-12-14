// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildTokenCounts, findNovelWords, tokenize } from './overlap'

describe('tokenize', () => {
  it('emits lowercase latin words and cjk bigrams with offsets', () => {
    const tokens = tokenize('MessageCard 组件')
    expect(tokens.map((token) => token.text)).toEqual(['messagecard', '组件'])
    expect(tokens[0]).toMatchObject({ start: 0, end: 11 })
  })

  it('skips single-character latin words and stopwords', () => {
    const tokens = tokenize('a the 我们')
    expect(tokens).toEqual([])
  })
})

describe('buildTokenCounts', () => {
  it('counts tokens across texts', () => {
    const counts = buildTokenCounts(['MessageCard 组件', 'MessageCard 组件'])
    expect(counts.get('messagecard')).toBe(2)
    expect(counts.get('组件')).toBe(2)
  })
})

describe('findNovelWords', () => {
  it('returns tokens that appear only in this message (novel content)', () => {
    const counts = buildTokenCounts(['apple banana', 'apple orange'])
    expect(findNovelWords('apple orange', counts)).toEqual(new Set(['orange']))
  })

  it('returns every token when nothing repeats', () => {
    const counts = buildTokenCounts(['apple banana'])
    expect(findNovelWords('apple banana', counts)).toEqual(new Set(['apple', 'banana']))
  })

  it('returns all cjk bigrams when nothing repeats', () => {
    const counts = buildTokenCounts(['上下文重叠'])
    expect(findNovelWords('上下文重叠', counts)).toEqual(new Set(['上下', '下文', '文重', '重叠']))
  })
})
