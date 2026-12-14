// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { CapturedFrame } from '../types'
import { buildMarkdown, buildSeed } from './export'
import { makeMessage, text } from './test-helpers'

function frame(overrides: Partial<CapturedFrame> = {}): CapturedFrame {
  return {
    id: 'frm_1',
    sessionId: 'ses_1',
    source: 'chat',
    createdAt: '2026-01-01T00:00:00.000Z',
    model: 'test-model',
    system: 'be nice',
    tools: [],
    messages: [],
    request: { endpoint: '/v1/chat/completions', stream: true },
    response: { status: 'ok' },
    ...overrides
  }
}

describe('buildSeed', () => {
  it('produces a replayable body with system first and no credentials', () => {
    const messages = [makeMessage('user', [text('hi')])]
    const seed = buildSeed({
      model: 'test-model',
      system: 'be nice',
      messages,
      tools: [],
      request: { endpoint: '/v1/chat/completions', stream: true, temperature: 0.2 }
    })

    expect(seed.model).toBe('test-model')
    expect(seed.stream).toBe(true)
    expect(seed.temperature).toBe(0.2)
    expect((seed.messages as { role: string }[])[0]).toEqual({ role: 'system', content: 'be nice' })
    expect(seed).not.toHaveProperty('authorization')
  })
})

describe('buildMarkdown', () => {
  it('renders title, system, tools and message decisions', () => {
    const user = makeMessage('user', [text('hello')])
    const assistant = makeMessage('assistant', [text('world')])
    const markdown = buildMarkdown({
      frame: frame(),
      messages: [user, assistant],
      sessionTitle: 'Markdown',
      selection: { [assistant.fingerprint]: 'drop' }
    })

    expect(markdown).toContain('# Markdown')
    expect(markdown).toContain('## System')
    expect(markdown).toContain('## Tools')
    expect(markdown).toContain('hello')
    expect(markdown).toContain('DROP')
    expect(markdown).toContain('KEEP')
  })
})
