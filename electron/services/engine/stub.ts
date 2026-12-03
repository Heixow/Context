import { createHash } from 'node:crypto'
import type {
  Annotation,
  CapturedMessage,
  ContentBlock,
  EffectiveSelection,
  MessageRole,
  TokenUsage,
  ToolCallBlock,
  ToolResultBlock,
  ValidationIssue,
  ValidationResult
} from '../../../shared/types'
import type { Engine, MatchResult, SeedPayload } from '../../../shared/engine'
import { buildRequestBody, isRecord } from '../wire'

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (isRecord(value)) {
    const output: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      output[key] = canonicalize(value[key])
    }
    return output
  }
  return value
}

function isToolCall(block: ContentBlock): block is ToolCallBlock {
  return block.type === 'tool_call'
}

function isToolResult(block: ContentBlock): block is ToolResultBlock {
  return block.type === 'tool_result'
}

/**
 * C 线引擎的临时参考实现。
 *
 * 存在的唯一目的：在 `shared/lib` 冻结前让 B 的两条链路可以端到端跑通并写测试。
 * C 的实现合入后，通过 `electron/services/engine/index.ts` 的 `setEngine` 整体替换，
 * 不要把这里的规则当成最终语义。
 */
export function createStubEngine(): Engine {
  return {
    fingerprint(role: MessageRole, blocks: ContentBlock[]): string {
      const payload = JSON.stringify({ role, blocks: canonicalize(blocks) })
      return createHash('sha256').update(payload).digest('hex').slice(0, 32)
    },

    estimateTokens(text: string): number {
      let ascii = 0
      let wide = 0
      for (const character of text) {
        const code = character.codePointAt(0) ?? 0
        if (code > 127) wide += 1
        else ascii += 1
      }
      return Math.ceil(ascii / 4) + wide
    },

    mergeSelection(annotations: Record<string, Annotation>): EffectiveSelection {
      const selection: EffectiveSelection = {}
      for (const [fingerprint, annotation] of Object.entries(annotations)) {
        selection[fingerprint] = annotation.decision
      }
      return selection
    },

    applyMatches(messages: CapturedMessage[], selection: EffectiveSelection): MatchResult {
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

      // 工具调用与结果必须成对：删除任何一方都连带删除另一方，直到稳定。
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
    },

    validate(messages: CapturedMessage[]): ValidationResult {
      const issues: ValidationIssue[] = []
      if (messages.length === 0) {
        issues.push({ code: 'empty_messages', message: '上下文为空，至少需要一条用户消息' })
        return { ok: false, issues }
      }

      const callOwner = new Map<string, string>()
      const answered = new Set<string>()

      for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index]
        const role = String(message.role)
        if (role === 'system') {
          issues.push({
            code: 'system_in_messages',
            message: 'system 必须单独存储，不能混在 messages 中',
            messageId: message.id
          })
          continue
        }
        if (role !== 'user' && role !== 'assistant' && role !== 'tool') {
          issues.push({ code: 'unknown_role', message: `未知角色: ${role}`, messageId: message.id })
          continue
        }
        if (message.blocks.length === 0) {
          issues.push({ code: 'empty_message', message: '消息内容为空', messageId: message.id })
        }
        message.blocks.forEach((block, blockIndex) => {
          if (block.type === 'text' && block.text.trim().length === 0) {
            issues.push({
              code: 'empty_text',
              message: '文本块为空',
              messageId: message.id,
              path: `messages[${index}].blocks[${blockIndex}]`
            })
          }
        })

        if (role === 'assistant') {
          for (const block of message.blocks) {
            if (!isToolCall(block)) continue
            const call = block
            if (!call.id) {
              issues.push({
                code: 'tool_call_duplicate_id',
                message: '工具调用缺少 id',
                messageId: message.id
              })
              continue
            }
            if (callOwner.has(call.id)) {
              issues.push({
                code: 'tool_call_duplicate_id',
                message: `工具调用 id 重复: ${call.id}`,
                messageId: message.id
              })
              continue
            }
            callOwner.set(call.id, message.id)
          }
        }

        if (role === 'tool') {
          for (const block of message.blocks) {
            if (!isToolResult(block)) continue
            const result = block
            if (!result.toolCallId || !callOwner.has(result.toolCallId)) {
              issues.push({
                code: 'tool_result_orphan',
                message: `工具结果找不到对应的调用: ${result.toolCallId || '(空)'}`,
                messageId: message.id
              })
              continue
            }
            answered.add(result.toolCallId)
          }
        }
      }

      for (const [callId, messageId] of callOwner) {
        if (!answered.has(callId)) {
          issues.push({
            code: 'tool_call_missing_result',
            message: `工具调用缺少结果: ${callId}`,
            messageId
          })
        }
      }

      let previous: string | null = null
      for (const message of messages) {
        const role = String(message.role)
        if (role === 'system') continue
        if (previous === null && role !== 'user') {
          issues.push({
            code: 'role_alternation',
            message: '对话必须以用户消息开始',
            messageId: message.id
          })
        }
        // 连续用户消息在 OpenAI 兼容协议里合法，且「做减法」后经常出现，
        // 因此只拦截「助手消息前没有用户/工具触发」这种真正非法的交替。
        if (previous === 'assistant' && role === 'assistant') {
          issues.push({
            code: 'role_alternation',
            message: '助手消息前缺少用户输入或工具结果',
            messageId: message.id
          })
        }
        previous = role
      }

      return { ok: issues.length === 0, issues }
    },

    normalizeUsage(input): TokenUsage {
      const promptTokens = input.promptTokens ?? 0
      const completionTokens = input.completionTokens ?? 0
      const fromApi = input.promptTokens !== undefined || input.completionTokens !== undefined
      return {
        promptTokens,
        completionTokens,
        totalTokens: input.totalTokens ?? promptTokens + completionTokens,
        source: fromApi ? 'api' : 'estimate'
      }
    },

    buildSeed(payload: SeedPayload): Record<string, unknown> {
      return buildRequestBody({
        model: payload.model,
        system: payload.system,
        tools: payload.tools,
        request: payload.request,
        messages: payload.messages,
        stream: payload.request.stream
      })
    },

    buildMarkdown(input): string {
      const { frame, messages, sessionTitle, selection } = input
      const dropped = Object.entries(selection).filter(([, decision]) => decision === 'drop')
      const kept = messages.filter((message) => selection[message.fingerprint] !== 'drop')
      const lines: string[] = []

      lines.push(`# ${sessionTitle || '未命名会话'}`)
      lines.push('')
      lines.push(`- 帧：\`${frame.id}\``)
      lines.push(`- 来源：${frame.source === 'proxy' ? '代理捕获' : '应用内对话'}`)
      lines.push(`- 模型：${frame.model || '(未设置)'}`)
      lines.push(`- 时间：${frame.createdAt}`)
      if (frame.usage) {
        lines.push(
          `- token：prompt ${frame.usage.promptTokens} / completion ${frame.usage.completionTokens} / total ${frame.usage.totalTokens}（${
            frame.usage.source === 'api' ? 'API usage' : '本地估算'
          }）`
        )
      }
      lines.push(`- 消息：保留 ${kept.length} / 共 ${messages.length}，丢弃 ${dropped.length}`)
      lines.push('')

      lines.push('## System')
      lines.push('')
      lines.push(frame.system ? '```text\n' + frame.system + '\n```' : '_（无 system）_')
      lines.push('')

      lines.push('## Tools')
      lines.push('')
      lines.push(
        frame.tools.length > 0
          ? '```json\n' +
              JSON.stringify(
                frame.tools.map((tool) => tool.raw ?? tool),
                null,
                2
              ) +
              '\n```'
          : '_（无 tools）_'
      )
      lines.push('')

      lines.push('## Messages')
      lines.push('')
      messages.forEach((message, index) => {
        const decision = selection[message.fingerprint] === 'drop' ? 'DROP' : 'KEEP'
        lines.push(
          `### ${index + 1}. ${message.role} · ${decision} · ~${message.tokenEstimate} tokens · \`${message.fingerprint.slice(0, 12)}\``
        )
        lines.push('')
        for (const block of message.blocks) {
          if (block.type === 'text') {
            lines.push(block.text)
          } else if (block.type === 'tool_call') {
            lines.push(
              '```json\n' +
                JSON.stringify(
                  { tool_call: block.name, id: block.id, arguments: block.arguments },
                  null,
                  2
                ) +
                '\n```'
            )
          } else if (block.type === 'tool_result') {
            lines.push(
              '```json\n' +
                JSON.stringify({ tool_result: block.toolCallId, content: block.content }, null, 2) +
                '\n```'
            )
          } else {
            lines.push(`_[${block.type}]_`)
          }
          lines.push('')
        }
      })

      lines.push('## 选择摘要')
      lines.push('')
      if (dropped.length === 0) {
        lines.push('_没有丢弃项。_')
      } else {
        for (const [fingerprint] of dropped) {
          lines.push(`- 丢弃 \`${fingerprint.slice(0, 12)}\``)
        }
      }
      lines.push('')

      return lines.join('\n')
    }
  }
}
