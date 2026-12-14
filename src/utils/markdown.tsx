import ReactMarkdown from 'react-markdown'

/** 宽松的 HAST 节点类型，只用于内部 rehype 插件。 */
interface HastNode {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildWordRegex(words: Set<string>): RegExp {
  const pattern = [...words]
    .map(escapeRegExp)
    .sort((a, b) => b.length - a.length)
    .join('|')
  return new RegExp(`(${pattern})`, 'gi')
}

function splitTextWithMarks(value: string, regex: RegExp): HastNode[] {
  const nodes: HastNode[] = []
  let cursor = 0
  regex.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = regex.exec(value)) !== null) {
    if (match.index > cursor) {
      nodes.push({ type: 'text', value: value.slice(cursor, match.index) })
    }
    nodes.push({
      type: 'element',
      tagName: 'mark',
      properties: {},
      children: [{ type: 'text', value: match[0] }]
    })
    cursor = match.index + match[0].length
  }
  if (cursor < value.length) {
    nodes.push({ type: 'text', value: value.slice(cursor) })
  }
  return nodes
}

function transform(node: HastNode, regex: RegExp): HastNode {
  if (node.type === 'text' || !node.children) return node
  const children: HastNode[] = []
  for (const child of node.children) {
    if (child.type === 'text') {
      // 代码（内联或围栏）里的内容不做高亮，避免破坏代码字面量。
      if (node.tagName === 'code') {
        children.push(child)
      } else {
        children.push(...splitTextWithMarks(child.value ?? '', regex))
      }
    } else {
      children.push(transform(child, regex))
    }
  }
  return { ...node, children }
}

/** rehype 插件：在 Markdown 文本节点里把「新增词」包成 <mark>，代码内容跳过。 */
function rehypeHighlightNovel(options: { words: Set<string> }) {
  const regex = buildWordRegex(options.words)
  return (tree: HastNode): HastNode => transform(tree, regex)
}

interface MarkdownTextProps {
  source: string
  novelWords?: string[]
}

/** 用 Markdown 渲染消息正文，并高亮「没在上下文出现」的新增词。 */
export default function MarkdownText({ source, novelWords }: MarkdownTextProps) {
  const words = new Set(novelWords ?? [])
  if (words.size === 0) {
    return <ReactMarkdown>{source}</ReactMarkdown>
  }
  return <ReactMarkdown rehypePlugins={[[rehypeHighlightNovel, { words }]]}>{source}</ReactMarkdown>
}
