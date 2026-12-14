import { useState, type KeyboardEvent } from 'react'
import type { MockFrame, MockSystemBlock, MockToolDef } from '@/mocks/frame'
import { formatNumber, formatPercent } from '@/utils/format'

type Tab = 'overview' | 'system' | 'tools'

const tabs: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'system', label: '系统提示' },
  { key: 'tools', label: '工具定义' }
]

interface OverviewProps {
  frame: MockFrame
  showOverlap?: boolean
  onToggleOverlap?: () => void
}

function Overview({ frame, showOverlap, onToggleOverlap }: OverviewProps) {
  const ratio = frame.tokens > 0 ? frame.keptTokens / frame.tokens : 0
  const share = (value: number) => (frame.tokens > 0 ? (value / frame.tokens) * 100 : 0)
  const composition = [
    { label: '系统', value: frame.composition.system },
    { label: '工具', value: frame.composition.tools },
    { label: '消息', value: frame.composition.messages }
  ]

  return (
    <div className="inspector-body">
      <div className="matchbox">
        <div className="match-title">
          <span>显示</span>
        </div>
        <label className="match-row inspector-switch">
          <input type="checkbox" checked={showOverlap ?? true} onChange={onToggleOverlap} />
          <span>高亮未出现词</span>
        </label>
        <div className="inspector-note">
          把消息里没在上下文（系统提示 / 工具 / 其他消息）出现过的词标红。
        </div>
      </div>

      <div>
        <div className="section-label">用量</div>
        <div className="stat-row">
          <span>输入总量</span>
          <b>{formatNumber(frame.tokens)}</b>
        </div>
        <div className="stat-row">
          <span>保留</span>
          <b>{formatNumber(frame.keptTokens)}</b>
        </div>
        <div className="stat-row">
          <span>已移除</span>
          <b>{formatNumber(frame.droppedTokens)}</b>
        </div>
        <div className="stat-row">
          <span>保留比例</span>
          <b>{formatPercent(ratio, 0)}</b>
        </div>
      </div>

      <div>
        <div className="section-label">内容构成</div>
        <div className="breakdown">
          {composition.map((item) => (
            <div className="brow" key={item.label}>
              <span>{item.label}</span>
              <div className="mini">
                <span style={{ width: `${share(item.value)}%` }} />
              </div>
              <span className="num">{formatNumber(item.value)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="matchbox">
        <div className="match-title">
          <span>自动匹配</span>
          <span>{frame.matchCount > 0 ? `移除 ${frame.matchCount} 条` : '没有命中'}</span>
        </div>
        <div className="match-row">
          <span>作用范围</span>
          <span>只处理消息</span>
        </div>
        <div className="match-row">
          <span>系统提示与工具</span>
          <span>始终保留</span>
        </div>
      </div>

      <div className="matchbox">
        <div className="match-title">
          <span>结构检查</span>
          <span className={frame.validationOk ? 'ok' : 'error'}>
            {frame.validationOk ? '通过' : `${frame.validationIssues.length} 个问题`}
          </span>
        </div>
        {frame.validationOk ? (
          <div className="match-row">
            <span>角色顺序与工具配对</span>
            <span>正常</span>
          </div>
        ) : (
          frame.validationIssues.map((issue, index) => (
            <div className="issue-row" key={`${issue.code}-${issue.messageId ?? 'none'}-${index}`}>
              <span>{issue.message}</span>
            </div>
          ))
        )}
      </div>

      <div className="matchbox">
        <div className="match-title">
          <span>接口用量</span>
          <span>模型返回</span>
        </div>
        <div className="match-row">
          <span>输入</span>
          <span>{formatNumber(frame.usage.input)}</span>
        </div>
        <div className="match-row">
          <span>缓存读取</span>
          <span>{formatNumber(frame.usage.cacheRead)}</span>
        </div>
        <div className="match-row">
          <span>缓存写入</span>
          <span>{formatNumber(frame.usage.cacheCreation)}</span>
        </div>
      </div>
    </div>
  )
}

const fixedNote = '系统提示和工具定义是请求的固定结构，只能查看，不能移除。'

function SystemPanel({ blocks }: { blocks: MockSystemBlock[] }) {
  return (
    <div className="inspector-body">
      <div className="inspector-note">{fixedNote}</div>
      {blocks.map((block) => (
        <div className="inspector-item" key={block.id}>
          <div className="inspector-item-head">
            <span>{block.label}</span>
            <span className="num">{formatNumber(block.tokens)}</span>
          </div>
          <p className="inspector-text">{block.text}</p>
        </div>
      ))}
    </div>
  )
}

function ToolsPanel({ tools }: { tools: MockToolDef[] }) {
  return (
    <div className="inspector-body">
      <div className="inspector-note">{fixedNote}</div>
      {tools.map((tool) => (
        <div className="inspector-item" key={tool.name}>
          <div className="inspector-item-head">
            <span className="tool-name">{tool.name}</span>
            <span className="num">{formatNumber(tool.tokens)}</span>
          </div>
          <p className="inspector-text">{tool.description}</p>
          <pre className="code inspector-code">{tool.schema}</pre>
        </div>
      ))}
    </div>
  )
}

interface InspectorProps {
  frame: MockFrame
  showOverlap?: boolean
  onToggleOverlap?: () => void
}

export default function Inspector({ frame, showOverlap, onToggleOverlap }: InspectorProps) {
  const [tab, setTab] = useState<Tab>('overview')

  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number | null = null
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = tabs.length - 1
    if (next === null) return
    event.preventDefault()
    setTab(tabs[next].key)
    const nodes =
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    nodes?.[next]?.focus()
  }

  return (
    <aside className="inspector" aria-label="上下文详情">
      <div className="tabs" role="tablist" aria-label="详情分类">
        {tabs.map((item, index) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            id={`tab-${item.key}`}
            aria-controls={`panel-${item.key}`}
            aria-selected={tab === item.key}
            tabIndex={tab === item.key ? 0 : -1}
            className={tab === item.key ? 'tab-on' : undefined}
            onClick={() => setTab(item.key)}
            onKeyDown={(event) => handleTabKey(event, index)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className="inspector-panel"
      >
        {tab === 'overview' && (
          <Overview frame={frame} showOverlap={showOverlap} onToggleOverlap={onToggleOverlap} />
        )}
        {tab === 'system' && <SystemPanel blocks={frame.system} />}
        {tab === 'tools' && <ToolsPanel tools={frame.tools} />}
      </div>
    </aside>
  )
}
