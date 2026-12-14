import type {
  Annotation,
  CapturedMessage,
  ContentBlock,
  EffectiveSelection,
  MessageRole,
  TokenUsage,
  ValidationResult
} from '../types'
import type { Engine, MatchResult, SeedPayload } from '../engine'
import { fingerprint } from './fingerprint'
import { estimateTokens, normalizeUsage } from './tokens'
import { mergeSelection, applyMatches } from './selection'
import { validate } from './validate'
import { buildSeed, buildMarkdown } from './export'

/**
 * C 线核心上下文引擎的组装点。
 *
 * 全部实现来自 `shared/lib/**` 的纯函数，无 Electron / React 依赖。
 * 通过 `electron/services/engine` 注入给 B 线（见 docs/handoff-b.md 第八节）。
 */
export function createSharedEngine(): Engine {
  return {
    fingerprint(role: MessageRole, blocks: ContentBlock[]): string {
      return fingerprint(role, blocks)
    },

    estimateTokens(text: string): number {
      return estimateTokens(text)
    },

    mergeSelection(annotations: Record<string, Annotation>): EffectiveSelection {
      return mergeSelection(annotations)
    },

    applyMatches(messages: CapturedMessage[], selection: EffectiveSelection): MatchResult {
      return applyMatches(messages, selection)
    },

    validate(messages: CapturedMessage[]): ValidationResult {
      return validate(messages)
    },

    normalizeUsage(input): TokenUsage {
      return normalizeUsage(input)
    },

    buildSeed(payload: SeedPayload): Record<string, unknown> {
      return buildSeed(payload)
    },

    buildMarkdown(input): string {
      return buildMarkdown(input)
    }
  }
}
