// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Annotation, CapturedFrame } from '../types'
import { mergeAnnotations, mergeFrames } from './session'

function annotation(decision: 'keep' | 'drop', updatedAt: string): Annotation {
  return {
    fingerprint: 'fp',
    decision,
    messageId: 'msg_1',
    role: 'user',
    preview: 'x',
    updatedAt
  }
}

function makeFrame(id: string, createdAt: string): CapturedFrame {
  return {
    id,
    sessionId: 'ses_1',
    source: 'proxy',
    createdAt,
    model: 'm',
    system: null,
    tools: [],
    messages: [],
    request: { endpoint: '/v1/chat/completions', stream: true }
  }
}

describe('mergeAnnotations', () => {
  it('merges disjoint annotations without conflicts', () => {
    const target = { a: annotation('drop', '2026-01-01T00:00:00.000Z') }
    const incoming = { b: annotation('keep', '2026-01-02T00:00:00.000Z') }
    const result = mergeAnnotations(target, incoming)
    expect(Object.keys(result.annotations)).toEqual(['a', 'b'])
    expect(result.conflicts).toEqual([])
  })

  it('resolves conflicts by newest updatedAt by default', () => {
    const older = annotation('drop', '2026-01-01T00:00:00.000Z')
    const newer = annotation('keep', '2026-01-02T00:00:00.000Z')
    const result = mergeAnnotations({ fp: older }, { fp: newer })
    expect(result.annotations.fp.decision).toBe('keep')
    expect(result.conflicts).toHaveLength(1)
    expect(result.conflicts[0].kept).toBe(newer)
    expect(result.conflicts[0].discarded).toBe(older)
  })

  it('supports target-wins and incoming-wins strategies', () => {
    const target = { fp: annotation('drop', '2026-01-02T00:00:00.000Z') }
    const incoming = { fp: annotation('keep', '2026-01-01T00:00:00.000Z') }

    expect(
      mergeAnnotations(target, incoming, { strategy: 'target-wins' }).annotations.fp.decision
    ).toBe('drop')
    expect(
      mergeAnnotations(target, incoming, { strategy: 'incoming-wins' }).annotations.fp.decision
    ).toBe('keep')
  })
})

describe('mergeFrames', () => {
  it('deduplicates by id with incoming winning and sorts by createdAt', () => {
    const target = [makeFrame('a', '2026-01-03T00:00:00.000Z')]
    const incoming = [
      makeFrame('b', '2026-01-01T00:00:00.000Z'),
      makeFrame('a', '2026-01-02T00:00:00.000Z')
    ]

    const merged = mergeFrames(target, incoming)
    expect(merged.map((f) => f.id)).toEqual(['b', 'a'])
    expect(merged.find((f) => f.id === 'a')?.createdAt).toBe('2026-01-02T00:00:00.000Z')
  })
})
