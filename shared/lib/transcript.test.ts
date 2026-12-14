// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseTranscript } from './transcript'
import { engine } from './test-helpers'

const deps = {
  engine,
  now: () => new Date('2026-01-01T00:00:00.000Z'),
  newId: (() => {
    let counter = 0
    return () => `msg_t${++counter}`
  })()
}

describe('parseTranscript', () => {
  it('parses an array of role/content records', () => {
    const messages = parseTranscript(
      [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: [{ type: 'text', text: 'multi' }] }
      ],
      deps
    )
    expect(messages?.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(messages?.[0].blocks[0]).toEqual({ type: 'text', text: 'hi' })
  })

  it('ignores system and developer entries', () => {
    const messages = parseTranscript(
      [
        { role: 'system', content: 'you are helpful' },
        { role: 'user', content: 'hi' }
      ],
      deps
    )
    expect(messages?.map((m) => m.role)).toEqual(['user'])
  })

  it('returns null for unrecognized or empty input', () => {
    expect(parseTranscript(null, deps)).toBeNull()
    expect(parseTranscript('not an array', deps)).toBeNull()
    expect(parseTranscript([{ role: 'system', content: 'only system' }], deps)).toBeNull()
  })
})
