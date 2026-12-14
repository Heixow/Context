import type { MessageRole, ValidationIssue } from '@shared/types'

export type Role = 'user' | 'assistant'

export type MockBlock =
  | { type: 'text'; text: string; novelWords?: string[] }
  | { type: 'list'; items: string[] }
  | { type: 'tool_use'; name: string; target: string; preview: string }
  | { type: 'tool_result'; label: string; preview: string; tag: string }

export interface MockMessage {
  id: string
  role: Role
  time: string
  tokens: number
  blocks: MockBlock[]
  dropped?: boolean
  fingerprint?: string
  originalRole?: MessageRole
  preview?: string
}

export interface MockSystemBlock {
  id: string
  label: string
  text: string
  tokens: number
}

export interface MockToolDef {
  name: string
  description: string
  schema: string
  tokens: number
}

export interface MockFrame {
  id: string
  title: string
  time: string
  model: string
  stream: boolean
  toolCalls: number
  tokens: number
  keptTokens: number
  droppedTokens: number
  matchCount: number
  validationOk: boolean
  validationIssues: ValidationIssue[]
  usage: { input: number; cacheRead: number; cacheCreation: number }
  composition: { system: number; tools: number; messages: number }
  system: MockSystemBlock[]
  tools: MockToolDef[]
  messages: MockMessage[]
}

export interface MockFrameRef {
  id: string
  label: string
  tokens: number
  active?: boolean
}

export interface MockSession {
  id: string
  title: string
  meta: string
  frames?: MockFrameRef[]
  active?: boolean
}

export const sessions: MockSession[] = [
  {
    id: 'session-compaction',
    title: '上下文压缩分析',
    meta: '4 次请求 · 更新于 14:32',
    active: true,
    frames: [
      { id: 'frame-12', label: '第 12 次 · 14:32', tokens: 18432, active: true },
      { id: 'frame-11', label: '第 11 次 · 14:28', tokens: 16907 },
      { id: 'frame-10', label: '第 10 次 · 14:21', tokens: 15220 }
    ]
  },
  {
    id: 'session-proxy',
    title: 'Claude Code · 代理捕获',
    meta: '手动合并 · 3 次请求'
  },
  {
    id: 'session-unmerged',
    title: '未归并捕获',
    meta: '2 条 · 待处理'
  }
]

export const mockSystemBlocks: MockSystemBlock[] = [
  {
    id: 'sys-1',
    label: '系统提示',
    text: '你是 Claude Code，一个运行在终端里的软件工程助手。回答保持简洁，先读代码再改代码。',
    tokens: 1840
  },
  {
    id: 'sys-2',
    label: '环境信息',
    text: '工作目录 C:\\Users\\DELL\\Desktop\\CA；平台 win32；Git 仓库 main 分支；Node 26.6。',
    tokens: 812
  },
  {
    id: 'sys-3',
    label: '行为约束',
    text: '不泄露密钥；不执行破坏性命令；修改前先确认；输出使用 Markdown。',
    tokens: 452
  }
]

export const mockTools: MockToolDef[] = [
  {
    name: 'Read',
    description: '读取文件内容，支持偏移与行数限制。',
    schema: '{ "file_path": "string", "offset": "number?", "limit": "number?" }',
    tokens: 1240
  },
  {
    name: 'Edit',
    description: '对文件做精确字符串替换。',
    schema: '{ "file_path": "string", "old_string": "string", "new_string": "string" }',
    tokens: 1100
  },
  {
    name: 'Bash',
    description: '执行 shell 命令并返回输出。',
    schema: '{ "command": "string", "timeout": "number?" }',
    tokens: 756
  }
]

export function emptyFrame(title = '加载中'): MockFrame {
  return {
    id: '—',
    title,
    time: '--:--:--',
    model: '—',
    stream: false,
    toolCalls: 0,
    tokens: 0,
    keptTokens: 0,
    droppedTokens: 0,
    matchCount: 0,
    validationOk: true,
    validationIssues: [],
    usage: { input: 0, cacheRead: 0, cacheCreation: 0 },
    composition: { system: 0, tools: 0, messages: 0 },
    system: [],
    tools: [],
    messages: []
  }
}

export const mockFrame: MockFrame = {
  id: 'frame-12',
  title: '上下文压缩分析',
  time: '14:32:08',
  model: 'claude-sonnet-5',
  stream: true,
  toolCalls: 3,
  tokens: 18432,
  keptTokens: 12840,
  droppedTokens: 5592,
  matchCount: 3,
  validationOk: true,
  validationIssues: [],
  usage: { input: 18432, cacheRead: 2048, cacheCreation: 0 },
  composition: { system: 3104, tools: 3096, messages: 12232 },
  system: mockSystemBlocks,
  tools: mockTools,
  messages: [
    {
      id: 'msg-1',
      role: 'user',
      time: '14:31:52',
      tokens: 86,
      fingerprint: 'mock-fp-1',
      originalRole: 'user',
      preview: '帮我检查一下 MessageCard 为什么会重复渲染，并给出修改建议。',
      blocks: [
        { type: 'text', text: '帮我检查一下 MessageCard 为什么会重复渲染，并给出修改建议。' }
      ]
    },
    {
      id: 'msg-2',
      role: 'assistant',
      time: '14:31:58',
      tokens: 1204,
      fingerprint: 'mock-fp-2',
      originalRole: 'assistant',
      preview: '我先看一下组件实现和它的调用链，再定位重复渲染的来源。',
      blocks: [
        { type: 'text', text: '我先看一下组件实现和它的调用链，再定位重复渲染的来源。' },
        {
          type: 'tool_use',
          name: 'Read',
          target: 'src/components/MessageCard.tsx',
          preview: '{\n  "file_path": "src/components/MessageCard.tsx",\n  "limit": 240\n}'
        }
      ]
    },
    {
      id: 'msg-3',
      role: 'user',
      time: '14:32:01',
      tokens: 3110,
      fingerprint: 'mock-fp-3',
      originalRole: 'user',
      preview: '工具结果：MessageCard 文件内容',
      blocks: [
        {
          type: 'tool_result',
          label: '240 行 · 代码已折叠',
          tag: 'file',
          preview:
            "export function MessageCard({ message, selection, onToggle }) {\n  const blocks = useMemo(() => normalize(message.blocks), [message])\n  return (\n    <article className={cn('msg', selection[message.id])}>\n      {blocks.map(renderBlock)}\n    </article>\n  )\n}"
        }
      ]
    },
    {
      id: 'msg-4',
      role: 'assistant',
      time: '14:32:04',
      tokens: 1620,
      dropped: true,
      fingerprint: 'mock-fp-4',
      originalRole: 'assistant',
      preview: '另外我注意到项目里还保留了旧的渲染路径。',
      blocks: [
        {
          type: 'text',
          text: '另外我注意到项目里还保留了旧的渲染路径，那段代码可能已经不再被引用，建议一并清理。'
        }
      ]
    },
    {
      id: 'msg-5',
      role: 'assistant',
      time: '14:32:06',
      tokens: 2480,
      fingerprint: 'mock-fp-5',
      originalRole: 'assistant',
      preview: '重复渲染的原因是父组件每次渲染都会传入新的内联对象。',
      blocks: [
        {
          type: 'text',
          text: '重复渲染的原因是父组件每次渲染都会传入新的内联对象，导致 memo 比较失效。'
        },
        {
          type: 'list',
          items: [
            '将 options 提升为模块级常量或使用 useMemo',
            '把 onToggle 用 useCallback 固定引用',
            '拆分大对象 props，避免无关字段触发更新'
          ]
        }
      ]
    }
  ]
}
