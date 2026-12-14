/**
 * OpenAI wire <-> 内部模型 —— 已迁移到 C 线 `@shared/lib/parse`（纯函数）。
 * 这里保留转发，避免 B 侧 import 路径漂移；最终语义以 `@shared/lib/parse` 为准。
 */
export {
  isRecord,
  contentBlocks,
  parseTools,
  parseChatRequestBody,
  anthropicBlocks,
  parseAnthropicTools,
  parseAnthropicRequestBody,
  parseProxyRequestBody,
  toWireTools,
  toWireMessages,
  buildRequestBody,
  blocksToText
} from '@shared/lib/parse'
export type { ParsedRequest, RequestBuildInput } from '@shared/lib/parse'
