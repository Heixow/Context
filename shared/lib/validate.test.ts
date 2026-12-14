// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CapturedMessage, MessageRole } from '../types'
import { validate } from './validate'
import { makeMessage, text } from './test-helpers'

function codes(messages: CapturedMessage[]): string[] {
  return validate(messages).issues.map((issue) => issue.code)
}

describe('validate', () => {
  it('accepts a well-formed conversation', () => {
    const messages = [makeMessage('user', [text('hi')]), makeMessage('assistant', [text('hello')])]
    expect(validate(messages)).toEqual({ ok: true, issues: [] })
  })

  it('rejects an empty context', () => {
    expect(validate([])).toMatchObject({ ok: false })
    expect(codes([])).toContain('empty_messages')
  })

  it('flags empty messages and empty text blocks with precise paths', () => {
    const messages = [
      makeMessage('user', []),
      makeMessage('assistant', [text('   ')]),
      makeMessage('user', [text('ok')])
    ]
    const result = validate(messages)
    expect(codes(messages)).toContain('empty_message')
    expect(codes(messages)).toContain('empty_text')
    const emptyText = result.issues.find((issue) => issue.code === 'empty_text')
    expect(emptyText?.path).toBe('messages[1].blocks[0]')
    const emptyMessage = result.issues.find((issue) => issue.code === 'empty_message')
    expect(emptyMessage?.path).toBe('messages[0]')
  })

  it('rejects system mixed into messages', () => {
    expect(codes([makeMessage('system', [text('x')])])).toContain('system_in_messages')
  })

  it('rejects unknown roles', () => {
    expect(codes([makeMessage('bogus' as MessageRole, [text('x')])])).toContain('unknown_role')
  })

  it('reports orphan tool results', () => {
    const messages = [
      makeMessage('user', [text('hi')]),
      makeMessage('tool', [{ type: 'tool_result', toolCallId: 'missing', content: 'x' }])
    ]
    const result = validate(messages)
    expect(codes(messages)).toContain('tool_result_orphan')
    expect(result.issues.find((i) => i.code === 'tool_result_orphan')?.path).toBe(
      'messages[1].blocks[0]'
    )
  })

  it('reports missing and duplicate tool call ids', () => {
    const missingId = [
      makeMessage('user', [text('hi')]),
      makeMessage('assistant', [{ type: 'tool_call', id: '', name: 'a', arguments: '{}' }])
    ]
    expect(codes(missingId)).toContain('tool_call_duplicate_id')

    const duplicate = [
      makeMessage('user', [text('hi')]),
      makeMessage('assistant', [
        { type: 'tool_call', id: 'dup', name: 'a', arguments: '{}' },
        { type: 'tool_call', id: 'dup', name: 'b', arguments: '{}' }
      ])
    ]
    expect(codes(duplicate)).toContain('tool_call_duplicate_id')
    expect(codes(duplicate)).toContain('tool_call_missing_result')
  })

  it('reports a tool call without a result', () => {
    const messages = [
      makeMessage('user', [text('hi')]),
      makeMessage('assistant', [{ type: 'tool_call', id: 'call_1', name: 'a', arguments: '{}' }])
    ]
    expect(codes(messages)).toContain('tool_call_missing_result')
  })

  it('reports illegal role alternation', () => {
    expect(
      codes([
        makeMessage('assistant', [text('no user before me')]),
        makeMessage('user', [text('hi')])
      ])
    ).toContain('role_alternation')

    expect(
      codes([
        makeMessage('user', [text('hi')]),
        makeMessage('assistant', [text('a')]),
        makeMessage('assistant', [text('b')])
      ])
    ).toContain('role_alternation')
  })
})
