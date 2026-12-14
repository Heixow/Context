import type { CapturedFrame, CapturedMessage, EffectiveSelection, ToolDefinition } from '../types'
import type { SeedPayload } from '../engine'
import { buildRequestBody } from './parse'

/**
 * 导出（README 3.5）：可重放的请求体（seed.json）与人类可读的上下文快照（Markdown）。
 * 导出前必须通过结构校验（由调用方负责），这里只负责内容生成。
 */

/** 生成可重放的请求体；不含任何凭证，只含 model / system / messages / tools / 透传参数。 */
export function buildSeed(payload: SeedPayload): Record<string, unknown> {
  return buildRequestBody({
    model: payload.model,
    system: payload.system,
    tools: payload.tools,
    request: payload.request,
    messages: payload.messages,
    stream: payload.request.stream
  })
}

interface MarkdownInput {
  frame: CapturedFrame
  messages: CapturedMessage[]
  sessionTitle: string
  selection: EffectiveSelection
}

/** 生成人类可读的上下文快照，逐条标注 keep/drop 与 token 估算。 */
export function buildMarkdown(input: MarkdownInput): string {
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
            frame.tools.map((tool: ToolDefinition) => tool.raw ?? tool),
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
