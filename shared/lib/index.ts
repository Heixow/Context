/**
 * C 线核心上下文引擎（纯函数，无 Electron / React 依赖）。
 *
 * 别名 `@shared`：`import { createSharedEngine } from '@shared/lib'`。
 * 每个模块都有对应的 Vitest 单测（见 `shared/lib/*.test.ts`）。
 */

export { createSharedEngine } from './engine'

export { fingerprint, canonicalize } from './fingerprint'
export { estimateTokens, normalizeUsage } from './tokens'
export { mergeSelection, applyMatches } from './selection'
export { validate } from './validate'
export { createMessage, messageText, messagePreview } from './message'
export type { MessageDeps } from './message'
export { isToolCall, isToolResult, isTextBlock, blocksToText, blocksToPlainText } from './blocks'
export {
  isRecord,
  contentBlocks,
  parseTools,
  parseChatRequestBody,
  toWireTools,
  toWireMessages,
  buildRequestBody
} from './parse'
export type { ParsedRequest, RequestBuildInput } from './parse'
export { buildSeed, buildMarkdown } from './export'
export { parseTranscript } from './transcript'
export { mergeAnnotations, mergeFrames } from './session'
