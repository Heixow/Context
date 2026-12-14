// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Annotation, CapturedMessage } from '../types'
import { applyMatches, mergeSelection } from './selection'
import { makeMessage, text } from './test-helpers'

function annotation(decision: 'keep' | 'drop'): Annotation {
  return {
    fingerprint: 'fp',
    decision,
    messageId: 'msg_1',
    role: 'user',
    preview: 'x',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function conversation(): {
  messages: CapturedMessage[]
  call: CapturedMessage
  result: CapturedMessage
} {
  const user = makeMessage('user', [text('帮我查一下')])
  const call = makeMessage('assistant', [
    text('正在查询'),
    { type: 'tool_call', id: 'call_1', name: 'search', arguments: '{"q":"x"}' }
  ])
  const result = makeMessage('tool', [
    { type: 'tool_result', toolCallId: 'call_1', content: '结果' }
  ])
  const final = makeMessage('assistant', [text('查到了')])
  return { messages: [user, call, result, final], call, result }
}

describe('mergeSelection', () => {
  it('reduces annotations to fingerprint -> decision', () => {
    expect(mergeSelection({ fp: annotation('drop') })).toEqual({ fp: 'drop' })
    expect(mergeSelection({ fp: annotation('keep') })).toEqual({ fp: 'keep' })
  })

  it('returns empty selection for empty annotations', () => {
    expect(mergeSelection({})).toEqual({})
  })
})

describe('applyMatches', () => {
  it('keeps everything when selection is empty', () => {
    const { messages } = conversation()
    const result = applyMatches(messages, {})
    expect(result.messages).toEqual(messages)
    expect(result.removed).toEqual([])
    expect(result.cascadedIds).toEqual([])
  })

  it('drops a matching message and cascades its tool pair', () => {
    const { messages, call, result } = conversation()

    const dropResult = applyMatches(messages, { [result.fingerprint]: 'drop' })
    expect(dropResult.messages.map((m) => m.id)).toEqual([messages[0].id, messages[3].id])
    expect(dropResult.removed).toContain(result.fingerprint)
    expect(dropResult.cascadedIds).toContain(call.id)

    const dropCall = applyMatches(messages, { [call.fingerprint]: 'drop' })
    expect(dropCall.messages.map((m) => m.id)).toEqual([messages[0].id, messages[3].id])
    expect(dropCall.cascadedIds).toContain(result.id)
  })

  it('does not mutate its inputs', () => {
    const { messages, result } = conversation()
    const before = messages.map((m) => m.id)
    applyMatches(messages, { [result.fingerprint]: 'drop' })
    expect(messages.map((m) => m.id)).toEqual(before)
  })

  it("only orphans the dropped call's result, leaving independent pairs intact", () => {
    const user = makeMessage('user', [text('go')])
    const callA = makeMessage('assistant', [
      { type: 'tool_call', id: 'a', name: 'a', arguments: '{}' }
    ])
    const resultA = makeMessage('tool', [{ type: 'tool_result', toolCallId: 'a', content: 'x' }])
    const callB = makeMessage('assistant', [
      { type: 'tool_call', id: 'b', name: 'b', arguments: '{}' }
    ])
    const resultB = makeMessage('tool', [{ type: 'tool_result', toolCallId: 'b', content: 'y' }])

    const result = applyMatches([user, callA, resultA, callB, resultB], {
      [callA.fingerprint]: 'drop'
    })
    expect(result.messages.map((m) => m.id)).toEqual([user.id, callB.id, resultB.id])
    expect(result.cascadedIds).toEqual([resultA.id])
  })
})
