import { useState, type KeyboardEvent } from 'react'
import type { MockFrame, MockSystemBlock, MockToolDef } from '@/mocks/frame'
import { formatNumber, formatPercent } from '@/utils/format'

const RADIUS = 34
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

type Tab = 'overview' | 'system' | 'tools'

const tabs: Array<{ key: Tab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'system', label: 'SYSTEM' },
  { key: 'tools', label: 'TOOLS' }
]

function Overview({ frame }: { frame: MockFrame }) {
  const ratio = frame.tokens > 0 ? frame.keptTokens / frame.tokens : 0
  const offset = CIRCUMFERENCE * (1 - ratio)
  const share = (value: number) => (frame.tokens > 0 ? (value / frame.tokens) * 100 : 0)
  const composition = [
    { label: 'SYSTEM', value: frame.composition.system },
    { label: 'TOOLS', value: frame.composition.tools },
    { label: 'MESSAGES', value: frame.composition.messages }
  ]

  return (
    <div className="inspector-body">
      <div className="gauge-row">
        <div className="gauge">
          <svg width="86" height="86" viewBox="0 0 86 86" aria-hidden="true">
            <circle cx="43" cy="43" r={RADIUS} fill="none" stroke="var(--bar-bg)" strokeWidth="6" />
            <circle
              cx="43"
              cy="43"
              r={RADIUS}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="6"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
              transform="rotate(-90 43 43)"
            />
            <circle
              cx="43"
              cy="43"
              r="41"
              fill="none"
              stroke="var(--line)"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
          </svg>
          <div className="gauge-label">
            <b>{formatPercent(ratio, 0)}</b>
            <span>保留</span>
          </div>
        </div>
        <div className="gauge-stats">
          <div className="stat-row">
            <span>总上下文</span>
            <b>{formatNumber(frame.tokens)}</b>
          </div>
          <div className="stat-row">
            <span>保留</span>
            <b>{formatNumber(frame.keptTokens)}</b>
          </div>
          <div className="stat-row">
            <span>丢弃</span>
            <b>{formatNumber(frame.droppedTokens)}</b>
          </div>
        </div>
      </div>

      <div>
        <div className="section-label">构成</div>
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
          <span className="ok">已生效</span>
        </div>
        <div className="match-row">
          <span>命中 drop 规则</span>
          <span>{frame.matchCount} 条</span>
        </div>
        <div className="match-row">
          <span>tool 配对校验</span>
          <span className={frame.validationOk ? 'ok' : undefined}>
            {frame.validationOk ? '通过' : '待检查'}
          </span>
        </div>
        <div className="match-row">
          <span>作用范围</span>
          <span>仅 messages</span>
        </div>
      </div>

      <div className="matchbox">
        <div className="match-title">
          <span>结构校验</span>
          <span className={frame.validationOk ? 'ok' : 'error'}>
            {frame.validationOk ? '通过' : `${frame.validationIssues.length} 个问题`}
          </span>
        </div>
        {frame.validationOk ? (
          <div className="match-row">
            <span>tool 配对与角色交替</span>
            <span>正常</span>
          </div>
        ) : (
          frame.validationIssues.map((issue, index) => (
            <div className="issue-row" key={`${issue.code}-${issue.messageId ?? 'none'}-${index}`}>
              <span className="issue-code">{issue.code}</span>
              <span>{issue.message}</span>
            </div>
          ))
        )}
      </div>

      <div className="matchbox">
        <div className="match-title">
          <span>精确用量</span>
          <span>API</span>
        </div>
        <div className="match-row">
          <span>input_tokens</span>
          <span>{formatNumber(frame.usage.input)}</span>
        </div>
        <div className="match-row">
          <span>cache_read</span>
          <span>{formatNumber(frame.usage.cacheRead)}</span>
        </div>
        <div className="match-row">
          <span>cache_creation</span>
          <span>{formatNumber(frame.usage.cacheCreation)}</span>
        </div>
      </div>
    </div>
  )
}

function SystemPanel({ blocks }: { blocks: MockSystemBlock[] }) {
  return (
    <div className="inspector-body">
      {blocks.map((block) => (
        <div className="inspector-item" key={block.id}>
          <div className="inspector-item-head">
            <span>{block.label}</span>
            <span className="num">{formatNumber(block.tokens)}</span>
          </div>
          <p className="inspector-text">{block.text}</p>
        </div>
      ))}
      <div className="inspector-note">SYSTEM 恒保留，不参与丢弃。</div>
    </div>
  )
}

function ToolsPanel({ tools }: { tools: MockToolDef[] }) {
  return (
    <div className="inspector-body">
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
      <div className="inspector-note">TOOLS 定义恒保留；移除工具会导致对应调用无法解析。</div>
    </div>
  )
}

interface InspectorProps {
  frame: MockFrame
}

export default function Inspector({ frame }: InspectorProps) {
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
    <aside className="inspector" aria-label="上下文检查器">
      <div className="tabs" role="tablist" aria-label="检查器视图">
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
        {tab === 'overview' && <Overview frame={frame} />}
        {tab === 'system' && <SystemPanel blocks={frame.system} />}
        {tab === 'tools' && <ToolsPanel tools={frame.tools} />}
      </div>
    </aside>
  )
}
