import {
  mockSystemBlocks,
  mockTools,
  type MockBlock,
  type MockFrame,
  type MockMessage
} from '@/mocks/frame'

const userTexts = [
  '帮我对比这两次请求的 system 段差异，重点看工具定义是否有变化。',
  '这段工具结果被标记为丢弃后，为什么下一次请求里又出现了？',
  '把当前会话里重复出现的文件内容合并成一条引用，给出方案。',
  '检查 token 统计和 API 返回值是否一致，给出差异来源。',
  '如果只保留最近三轮对话，哪些工具结果会成为孤儿？',
  '把这段长上下文按主题切成三块，并标出各自的依赖关系。'
]

const assistantTexts = [
  '先确认两次请求的 system 段是否完全一致。如果工具定义有增删，缓存前缀会失效，这会直接影响成本。',
  '这条消息在上一帧里被标记为丢弃，但本帧的指纹发生了变化，说明它被上游改写或重新排版过。指纹不命中时，已有标注不会自动继承。',
  '重复内容主要来自同一份文件被多次读取。建议保留第一次完整的 tool_result，后续改为引用同一 tool_use_id，并在导出时只展开一次。',
  'token 估算与 API 返回值存在偏差，原因有三点：中文按字符估算、JSON 结构额外开销、缓存字段是否计入输入。逐条数值只能用于相对比较，精确值以 usage 为准。',
  '如果只保留最近三轮，最早的工具调用会失去对应的结果。发送前必须做配对校验：被移除的 tool_use 必须连同 tool_result 一起移除，否则请求会被上游拒绝。',
  '按主题切分后，第一块是问题定义，第二块是文件读取，第三块是修改建议。三块之间的依赖主要是工具调用与结果，其余消息可以独立丢弃。',
  '这里还有一个隐性依赖：assistant 的结论引用了上一条工具结果中的具体行号。如果丢弃工具结果，结论会失去依据，建议保留或改写结论。',
  '从缓存角度看，删除中间消息会让后续前缀全部失效。净成本可能上升。删除应当用于消除污染与超限，而不是单纯追求更少的 token。'
]

export function makeStressFrame(count: number): MockFrame {
  const messages: MockMessage[] = Array.from({ length: count }, (_, index) => {
    const isUser = index % 2 === 0
    const blocks: MockBlock[] = []

    if (!isUser && index % 7 === 3) {
      blocks.push({ type: 'text', text: '我需要读取这个文件来确认上下文的来源。' })
      blocks.push({
        type: 'tool_use',
        name: 'Read',
        target: `src/features/module-${index}.ts`,
        preview: `{\n  "file_path": "src/features/module-${index}.ts",\n  "limit": 240\n}`
      })
    } else if (!isUser && index % 5 === 1) {
      blocks.push({ type: 'text', text: assistantTexts[index % assistantTexts.length] })
      blocks.push({
        type: 'list',
        items: ['先定位重复出现的上下文块', '再按消息指纹合并相同内容', '最后重算保留量与配对关系']
      })
    } else {
      blocks.push({
        type: 'text',
        text: isUser
          ? userTexts[index % userTexts.length]
          : assistantTexts[index % assistantTexts.length]
      })
    }

    return {
      id: `stress-${index}`,
      role: isUser ? 'user' : 'assistant',
      time: `${14 + Math.floor(index / 120)}:${String((index * 7) % 60).padStart(2, '0')}`,
      tokens: 80 + ((index * 137) % 1200),
      blocks,
      dropped: index % 9 === 4
    }
  })

  const system = 3104
  const tools = 3096
  const messageTokens = messages.reduce((sum, message) => sum + message.tokens, 0)
  const tokens = system + tools + messageTokens
  const droppedTokens = messages
    .filter((message) => message.dropped)
    .reduce((sum, message) => sum + message.tokens, 0)

  return {
    id: 'stress-frame',
    title: `压力测试 · ${count} 条消息`,
    time: '14:32:08',
    model: 'claude-sonnet-5',
    stream: true,
    toolCalls: messages.filter((message) =>
      message.blocks.some((block) => block.type === 'tool_use')
    ).length,
    tokens,
    keptTokens: tokens - droppedTokens,
    droppedTokens,
    matchCount: messages.filter((message) => message.dropped).length,
    validationOk: true,
    validationIssues: [],
    usage: { input: tokens, cacheRead: 0, cacheCreation: 0 },
    composition: { system, tools, messages: messageTokens },
    system: mockSystemBlocks,
    tools: mockTools,
    messages
  }
}
