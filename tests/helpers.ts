import type {
  CapturedFrame,
  CapturedMessage,
  ContentBlock,
  MessageRole,
  TokenUsage
} from '../shared/types'
import { createStubEngine } from '../electron/services/engine/stub'
import { createMessage } from '../electron/services/messages'

export const stubEngine = createStubEngine()

let counter = 0

export function makeMessage(
  role: MessageRole,
  blocks: ContentBlock[],
  id = `msg_${++counter}`
): CapturedMessage {
  return createMessage(
    {
      engine: stubEngine,
      now: () => new Date('2026-01-01T00:00:00.000Z'),
      newId: () => id
    },
    role,
    blocks
  )
}

export function text(value: string): ContentBlock {
  return { type: 'text', text: value }
}

export function usage(promptTokens = 10, completionTokens = 5): TokenUsage {
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    source: 'api'
  }
}

export function makeFrame(
  sessionId: string,
  messages: CapturedMessage[],
  overrides: Partial<CapturedFrame> = {}
): CapturedFrame {
  return {
    id: `frm_${++counter}`,
    sessionId,
    source: 'chat',
    createdAt: '2026-01-01T00:00:00.000Z',
    model: 'test-model',
    system: null,
    tools: [],
    messages,
    usage: usage(),
    request: { endpoint: '/v1/chat/completions', stream: true },
    response: { status: 'ok' },
    ...overrides
  }
}
