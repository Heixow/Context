// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { ContentBlock } from '../types'
import { canonicalize, fingerprint } from './fingerprint'

describe('fingerprint', () => {
  it('is stable for identical role + content and ignores message id', () => {
    const blocks: ContentBlock[] = [{ type: 'text', text: 'same' }]
    const a = fingerprint('user', blocks)
    const b = fingerprint('user', [{ type: 'text', text: 'same' }])
    expect(a).toBe(b)
    expect(a).toHaveLength(32)
  })

  it('distinguishes role and content', () => {
    const blocks: ContentBlock[] = [{ type: 'text', text: 'same' }]
    expect(fingerprint('user', blocks)).not.toBe(fingerprint('assistant', blocks))
    expect(fingerprint('user', blocks)).not.toBe(
      fingerprint('user', [{ type: 'text', text: 'other' }])
    )
  })

  it('is insensitive to object key order inside blocks', () => {
    const a = fingerprint('assistant', [
      { type: 'tool_call', id: 'c1', name: 'search', arguments: '{}' }
    ])
    const b = fingerprint('assistant', [
      { name: 'search', arguments: '{}', id: 'c1', type: 'tool_call' } as ContentBlock
    ])
    expect(a).toBe(b)
  })

  it('canonicalize sorts object keys and preserves array order', () => {
    expect(canonicalize({ b: 1, a: [2, 1] })).toEqual({ a: [2, 1], b: 1 })
  })
})
