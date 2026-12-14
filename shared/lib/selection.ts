import type { Annotation, CapturedMessage, EffectiveSelection } from '../types'
import type { MatchResult } from '../engine'
import { isToolCall, isToolResult } from './blocks'

/**
 * 会话内标注合并为有效选择。
 *
 * 标注以指纹为键稀疏存储；同一指纹后写覆盖前写（sidecar 已保证），
 * 这里只是把 annotation 记录摊平成 `fingerprint -> decision`，未标注默认保留。
 */
export function mergeSelection(annotations: Record<string, Annotation>): EffectiveSelection {
  const selection: EffectiveSelection = {}
  for (const [fingerprint, annotation] of Object.entries(annotations)) {
    selection[fingerprint] = annotation.decision
  }
  return selection
}

/**
 * 发送前应用有效选择，只作用于 messages。
 *
 * 不变量（README 4）：工具调用与工具结果成对，移除一方必须移除另一方。
 * 消息级粒度：一条消息中只要有一处工具调用/结果失去配对，整条消息连带移除。
 */
export function applyMatches(
  messages: CapturedMessage[],
  selection: EffectiveSelection
): MatchResult {
  const dropped = new Set(
    Object.entries(selection)
      .filter(([, decision]) => decision === 'drop')
      .map(([fingerprint]) => fingerprint)
  )

  const removed = new Set<string>()
  const cascadedIds = new Set<string>()

  let kept = messages.filter((message) => {
    if (!dropped.has(message.fingerprint)) return true
    removed.add(message.fingerprint)
    return false
  })

  // 级联删除直到稳定：删除任一方的配对消息会让另一方失去配对。
  for (;;) {
    let changed = false

    const callIds = new Set<string>()
    for (const message of kept) {
      for (const block of message.blocks) {
        if (isToolCall(block)) callIds.add(block.id)
      }
    }

    const withoutOrphans: CapturedMessage[] = []
    for (const message of kept) {
      if (message.role !== 'tool') {
        withoutOrphans.push(message)
        continue
      }
      const results = message.blocks.filter(isToolResult)
      if (results.length > 0 && results.some((result) => !callIds.has(result.toolCallId))) {
        cascadedIds.add(message.id)
        changed = true
        continue
      }
      withoutOrphans.push(message)
    }

    const resultIds = new Set<string>()
    for (const message of withoutOrphans) {
      if (message.role !== 'tool') continue
      for (const block of message.blocks) {
        if (isToolResult(block)) resultIds.add(block.toolCallId)
      }
    }

    const withoutDanglingCalls: CapturedMessage[] = []
    for (const message of withoutOrphans) {
      const callBlocks = message.blocks.filter(isToolCall)
      if (callBlocks.length > 0 && callBlocks.some((call) => !resultIds.has(call.id))) {
        cascadedIds.add(message.id)
        changed = true
        continue
      }
      withoutDanglingCalls.push(message)
    }

    kept = withoutDanglingCalls
    if (!changed) break
  }

  return {
    messages: kept,
    removed: [...removed],
    cascadedIds: [...cascadedIds]
  }
}
