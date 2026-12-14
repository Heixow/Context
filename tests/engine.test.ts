// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Annotation } from '../shared/types'
import { makeMessage, stubEngine, text } from './helpers'

function conversation() {
  const user = makeMessage('user', [text('帮我查一下')])
  const call = makeMessage('assistant', [
    text('正在查询'),
    { type: 'tool_call', id: 'call_1', name: 'search', arguments: '{"q":"x"}' }
  ])
  const result = makeMessage('tool', [
    { type: 'tool_result', toolCallId: 'call_1', content: '结果' }
  ])
  const final = makeMessage('assistant', [text('查到了')])
  return { user, call, result, final, messages: [user, call, result, final] }
}

describe('engine stub', () => {
  it('fingerprints role + content and ignores message metadata', () => {
    const a = makeMessage('user', [text('same')], 'msg_a')
    const b = makeMessage('user', [text('same')], 'msg_b')
    const differentRole = makeMessage('assistant', [text('same')], 'msg_c')

    expect(a.fingerprint).toBe(b.fingerprint)
    expect(a.fingerprint).not.toBe(differentRole.fingerprint)
    expect(a.fingerprint).toHaveLength(32)
  })

  it('estimates tokens for ascii and wide characters', () => {
    expect(stubEngine.estimateTokens('abcd')).toBe(1)
    expect(stubEngine.estimateTokens('你好')).toBe(2)
    expect(stubEngine.estimateTokens('')).toBe(0)
  })

  it('merges annotations with later decisions winning', () => {
    const annotation = (decision: 'keep' | 'drop'): Annotation => ({
      fingerprint: 'fp',
      decision,
      messageId: 'msg_1',
      role: 'user',
      preview: 'x',
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
    expect(stubEngine.mergeSelection({ fp: annotation('drop') }).fp).toBe('drop')
    expect(stubEngine.mergeSelection({ fp: annotation('keep') }).fp).toBe('keep')
    expect(stubEngine.mergeSelection({})).toEqual({})
  })

  it('drops matching messages and cascades tool pairing', () => {
    const { user, call, result, final, messages } = conversation()

    const dropResult = stubEngine.applyMatches(messages, { [result.fingerprint]: 'drop' })
    expect(dropResult.messages.map((message) => message.id)).toEqual([user.id, final.id])
    expect(dropResult.removed).toContain(result.fingerprint)
    expect(dropResult.cascadedIds).toContain(call.id)

    const dropCall = stubEngine.applyMatches(messages, { [call.fingerprint]: 'drop' })
    expect(dropCall.messages.map((message) => message.id)).toEqual([user.id, final.id])
    expect(dropCall.cascadedIds).toContain(result.id)
  })

  it('validates a well-formed tool conversation', () => {
    const { messages } = conversation()
    expect(stubEngine.validate(messages)).toEqual({ ok: true, issues: [] })
  })

  it('reports orphan tool results and duplicate call ids', () => {
    const user = makeMessage('user', [text('hi')])
    const orphan = makeMessage('tool', [
      { type: 'tool_result', toolCallId: 'missing', content: 'x' }
    ])
    const orphanResult = stubEngine.validate([user, orphan])
    expect(orphanResult.ok).toBe(false)
    expect(orphanResult.issues.map((issue) => issue.code)).toContain('tool_result_orphan')

    const duplicate = makeMessage('assistant', [
      { type: 'tool_call', id: 'dup', name: 'a', arguments: '{}' },
      { type: 'tool_call', id: 'dup', name: 'b', arguments: '{}' }
    ])
    const duplicateResult = stubEngine.validate([user, duplicate])
    expect(duplicateResult.issues.map((issue) => issue.code)).toContain('tool_call_duplicate_id')
  })

  it('reports illegal role alternation', () => {
    const first = makeMessage('assistant', [text('hi')])
    const second = makeMessage('user', [text('hello')])
    const third = makeMessage('user', [text('again')])

    const issues = stubEngine.validate([first, second, third]).issues.map((issue) => issue.code)
    expect(issues).toContain('role_alternation')
  })

  it('builds a replayable seed without routing metadata', () => {
    const { messages } = conversation()
    const seed = stubEngine.buildSeed({
      model: 'test-model',
      system: 'be nice',
      messages,
      tools: [],
      request: { endpoint: '/v1/chat/completions', stream: true, temperature: 0.2 }
    })

    expect(seed.model).toBe('test-model')
    expect(seed.stream).toBe(true)
    expect(seed.temperature).toBe(0.2)
    expect(Array.isArray(seed.messages)).toBe(true)
    expect((seed.messages as { role: string }[])[0]).toEqual({
      role: 'system',
      content: 'be nice'
    })
  })
})
