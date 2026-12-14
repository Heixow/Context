import type { CapturedMessage, ValidationCode, ValidationIssue, ValidationResult } from '../types'
import { isTextBlock, isToolCall, isToolResult } from './blocks'

/**
 * 结构校验（README 4）：只保证结构合法，不保证语义完整。
 *
 * 覆盖：
 * - 空上下文 / 空消息 / 空文本
 * - system 混入 messages
 * - 未知角色
 * - 工具调用 id 缺失或重复、工具结果孤儿、工具调用缺结果
 * - 非法角色交替（助手前没有用户/工具触发）
 *
 * 每个 issue 都尽量带上 `messageId` 与 `path`（精确定位），
 * path 形如 `messages[0]` 或 `messages[0].blocks[1]`。
 */

function pathOfMessage(index: number): string {
  return `messages[${index}]`
}

function pathOfBlock(messageIndex: number, blockIndex: number): string {
  return `messages[${messageIndex}].blocks[${blockIndex}]`
}

function issue(
  code: ValidationCode,
  message: string,
  opts: { messageId?: string; path?: string } = {}
): ValidationIssue {
  return { code, message, ...opts }
}

export function validate(messages: CapturedMessage[]): ValidationResult {
  const issues: ValidationIssue[] = []
  if (messages.length === 0) {
    issues.push(issue('empty_messages', '上下文为空，至少需要一条用户消息'))
    return { ok: false, issues }
  }

  const callOwner = new Map<string, { messageId: string; messageIndex: number }>()
  const answered = new Set<string>()

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    const role = String(message.role)
    const messagePath = pathOfMessage(index)

    if (role === 'system') {
      issues.push(
        issue('system_in_messages', 'system 必须单独存储，不能混在 messages 中', {
          messageId: message.id,
          path: messagePath
        })
      )
      continue
    }

    if (role !== 'user' && role !== 'assistant' && role !== 'tool') {
      issues.push(
        issue('unknown_role', `未知角色: ${role}`, { messageId: message.id, path: messagePath })
      )
      continue
    }

    if (message.blocks.length === 0) {
      issues.push(
        issue('empty_message', '消息内容为空', { messageId: message.id, path: messagePath })
      )
    }

    message.blocks.forEach((block, blockIndex) => {
      if (isTextBlock(block) && block.text.trim().length === 0) {
        issues.push(
          issue('empty_text', '文本块为空', {
            messageId: message.id,
            path: pathOfBlock(index, blockIndex)
          })
        )
      }
    })

    if (role === 'assistant') {
      message.blocks.forEach((block, blockIndex) => {
        if (!isToolCall(block)) return
        if (!block.id) {
          issues.push(
            issue('tool_call_duplicate_id', '工具调用缺少 id', {
              messageId: message.id,
              path: pathOfBlock(index, blockIndex)
            })
          )
          return
        }
        if (callOwner.has(block.id)) {
          issues.push(
            issue('tool_call_duplicate_id', `工具调用 id 重复: ${block.id}`, {
              messageId: message.id,
              path: pathOfBlock(index, blockIndex)
            })
          )
          return
        }
        callOwner.set(block.id, { messageId: message.id, messageIndex: index })
      })
    }

    if (role === 'tool') {
      message.blocks.forEach((block, blockIndex) => {
        if (!isToolResult(block)) return
        if (!block.toolCallId || !callOwner.has(block.toolCallId)) {
          issues.push(
            issue('tool_result_orphan', `工具结果找不到对应的调用: ${block.toolCallId || '(空)'}`, {
              messageId: message.id,
              path: pathOfBlock(index, blockIndex)
            })
          )
          return
        }
        answered.add(block.toolCallId)
      })
    }
  }

  for (const [callId, owner] of callOwner) {
    if (!answered.has(callId)) {
      issues.push(
        issue('tool_call_missing_result', `工具调用缺少结果: ${callId}`, {
          messageId: owner.messageId,
          path: pathOfMessage(owner.messageIndex)
        })
      )
    }
  }

  let previous: string | null = null
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    const role = String(message.role)
    if (role === 'system') continue
    if (previous === null && role !== 'user') {
      issues.push(
        issue('role_alternation', '对话必须以用户消息开始', {
          messageId: message.id,
          path: pathOfMessage(index)
        })
      )
    }
    // 连续用户消息在 OpenAI 兼容协议里合法，且「做减法」后经常出现，
    // 因此只拦截「助手消息前没有用户/工具触发」这种真正非法的交替。
    if (previous === 'assistant' && role === 'assistant') {
      issues.push(
        issue('role_alternation', 'AI 消息前缺少用户输入或工具结果', {
          messageId: message.id,
          path: pathOfMessage(index)
        })
      )
    }
    previous = role
  }

  return { ok: issues.length === 0, issues }
}
