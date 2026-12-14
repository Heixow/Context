import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyMatches, mergeSelection, validate } from '@shared/lib'
import type {
  CapturedFrame,
  ChatPreview,
  Decision,
  FrameSummary,
  MessageRole,
  SelectionFile,
  Session
} from '@shared/types'
import { frameToView, sessionsToView } from '@/data/adapters'
import {
  emptyFrame,
  mockFrame,
  sessions as mockSessions,
  type MockFrame,
  type MockSession
} from '@/mocks/frame'
import { makeStressFrame } from '@/mocks/stress'

export type ContextStatus = 'loading' | 'ready' | 'empty' | 'no-frames' | 'error'
export type MatchingPolicy = 'auto' | 'suggest'

export type SendOutcome =
  | { status: 'started' }
  | { status: 'needs_confirmation'; preview: ChatPreview }
  | { status: 'error'; message: string }
  | { status: 'mock' }

export type MoveOutcome = { ok: true } | { ok: false; message: string }

export type ExportOutcome =
  | { status: 'saved'; path?: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
  | { status: 'mock' }

export interface ContextData {
  status: ContextStatus
  sessions: MockSession[]
  frame: MockFrame
  rawFrame: CapturedFrame | null
  selectedSessionId: string | null
  selectedFrameId: string | null
  isMock: boolean
  error?: string
  policy: MatchingPolicy
  streamingText: string
  showOverlap: boolean
  toggleOverlap: () => void
  chatError?: string
  mergeMode: boolean
  selectedFrameIds: string[]
  selectSession: (sessionId: string) => void
  selectFrame: (frameId: string) => void
  setDecision: (input: DecisionInput) => void
  setPolicy: (policy: MatchingPolicy) => void
  sendMessage: (
    text: string,
    dropFingerprints?: string[],
    confirmed?: boolean
  ) => Promise<SendOutcome>
  toggleMerge: () => void
  toggleFrameSelection: (frameId: string) => void
  moveFrames: (targetSessionId: string) => Promise<MoveOutcome>
  exportSession: (format: 'markdown' | 'seed') => Promise<ExportOutcome>
  clearChatError: () => void
  refresh: () => void
  createSession: () => void
  removeSession: (sessionId: string) => Promise<string | null>
}

export interface DecisionInput {
  messageId: string
  fingerprint: string
  role: MessageRole
  preview: string
  decision: Decision
}

function hasApi(): boolean {
  return typeof window !== 'undefined' && typeof window.api !== 'undefined'
}

function toMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

export function useContextData(): ContextData {
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const forceMock = !hasApi() || params.get('mock') === '1'
  const stress = Number(params.get('stress'))
  const mock = useMemo(
    () => ({
      sessions: mockSessions,
      frame:
        Number.isFinite(stress) && stress > 0 ? makeStressFrame(Math.min(stress, 2000)) : mockFrame
    }),
    [stress]
  )

  const [status, setStatus] = useState<ContextStatus>(forceMock ? 'ready' : 'loading')
  const [sessions, setSessions] = useState<Session[]>([])
  const [frames, setFrames] = useState<FrameSummary[]>([])
  const [selection, setSelection] = useState<SelectionFile | null>(null)
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null)
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null)
  const [rawFrame, setRawFrame] = useState<CapturedFrame | null>(null)
  const [error, setError] = useState<string | undefined>()
  const [policy, setPolicyState] = useState<MatchingPolicy>('auto')
  const [streamingText, setStreamingText] = useState('')
  const [showOverlap, setShowOverlap] = useState(true)
  const [chatError, setChatError] = useState<string | undefined>()
  const [mergeMode, setMergeMode] = useState(false)
  const [selectedFrameIds, setSelectedFrameIds] = useState<string[]>([])
  const [mockDropped, setMockDropped] = useState<Set<string>>(
    () =>
      new Set(mock.frame.messages.filter((message) => message.dropped).map((message) => message.id))
  )

  const sessionRef = useRef<string | null>(null)
  const frameRef = useRef<string | null>(null)
  const loadTokenRef = useRef(0)
  const activeRequestRef = useRef<string | null>(null)
  const streamBufferRef = useRef('')
  const streamTimerRef = useRef<number | null>(null)

  const flushStream = useCallback(() => {
    streamTimerRef.current = null
    const chunk = streamBufferRef.current
    if (!chunk) return
    streamBufferRef.current = ''
    setStreamingText((previous) => previous + chunk)
  }, [])

  const clearStream = useCallback(() => {
    if (streamTimerRef.current !== null) {
      window.clearTimeout(streamTimerRef.current)
      streamTimerRef.current = null
    }
    streamBufferRef.current = ''
    setStreamingText('')
  }, [])

  useEffect(
    () => () => {
      if (streamTimerRef.current !== null) window.clearTimeout(streamTimerRef.current)
    },
    []
  )

  const fail = useCallback((cause: unknown) => {
    setError(toMessage(cause))
    setStatus('error')
  }, [])

  const openFrame = useCallback(
    async (sessionId: string, frameId: string, token?: number) => {
      const requestToken = token ?? ++loadTokenRef.current
      try {
        const frameResult = await window.api.frames.get(sessionId, frameId)
        if (requestToken !== loadTokenRef.current) return
        if (!frameResult.ok) throw new Error(frameResult.error.message)
        const selectionResult = await window.api.selection.read(sessionId)
        if (requestToken !== loadTokenRef.current) return
        if (!selectionResult.ok) throw new Error(selectionResult.error.message)
        setSelectedFrameId(frameId)
        frameRef.current = frameId
        setRawFrame(frameResult.data)
        setSelection(selectionResult.data)
        setStatus('ready')
      } catch (cause) {
        if (requestToken !== loadTokenRef.current) return
        fail(cause)
      }
    },
    [fail]
  )

  const openSession = useCallback(
    async (sessionId: string, preferredFrameId?: string) => {
      const token = ++loadTokenRef.current
      const switchedSession = sessionRef.current !== sessionId
      setSelectedSessionId(sessionId)
      sessionRef.current = sessionId
      if (switchedSession) {
        // 同一会话内刷新时保留当前画面，避免捕获/完成时闪白。
        setFrames([])
        setRawFrame(null)
        setSelection(null)
        setSelectedFrameId(null)
        frameRef.current = null
      }
      try {
        const framesResult = await window.api.frames.list(sessionId)
        if (token !== loadTokenRef.current) return
        if (!framesResult.ok) throw new Error(framesResult.error.message)
        setFrames(framesResult.data)
        const next =
          framesResult.data.find((frame) => frame.id === preferredFrameId) ?? framesResult.data[0]
        if (next) {
          await openFrame(sessionId, next.id, token)
        } else {
          setStatus('no-frames')
        }
      } catch (cause) {
        if (token !== loadTokenRef.current) return
        fail(cause)
      }
    },
    [fail, openFrame]
  )

  const loadSessions = useCallback(async () => {
    if (forceMock) return
    const token = ++loadTokenRef.current
    setError(undefined)
    setStatus('loading')
    try {
      const result = await window.api.sessions.list()
      if (token !== loadTokenRef.current) return
      if (!result.ok) throw new Error(result.error.message)
      setSessions(result.data)
      if (result.data.length === 0) {
        setFrames([])
        setRawFrame(null)
        setSelection(null)
        setSelectedSessionId(null)
        setSelectedFrameId(null)
        sessionRef.current = null
        frameRef.current = null
        setStatus('empty')
        return
      }
      const current =
        result.data.find((session) => session.id === sessionRef.current) ?? result.data[0]
      await openSession(current.id)
    } catch (cause) {
      if (token !== loadTokenRef.current) return
      fail(cause)
    }
  }, [fail, forceMock, openSession])

  const selectSession = useCallback(
    (sessionId: string) => {
      if (forceMock) return
      void openSession(sessionId)
    },
    [forceMock, openSession]
  )

  const selectFrame = useCallback(
    (frameId: string) => {
      if (forceMock) return
      const sessionId = sessionRef.current
      if (!sessionId) return
      void openFrame(sessionId, frameId)
    },
    [forceMock, openFrame]
  )

  const createSession = useCallback(() => {
    if (forceMock) return
    void (async () => {
      try {
        const result = await window.api.sessions.create({ title: '新会话' })
        if (!result.ok) throw new Error(result.error.message)
        await loadSessions()
      } catch (cause) {
        fail(cause)
      }
    })()
  }, [fail, forceMock, loadSessions])

  const setDecision = useCallback(
    (input: DecisionInput) => {
      if (forceMock) {
        setMockDropped((previous) => {
          const next = new Set(previous)
          if (input.decision === 'drop') next.add(input.messageId)
          else next.delete(input.messageId)
          return next
        })
        return
      }
      const sessionId = sessionRef.current
      if (!sessionId) return
      void (async () => {
        try {
          const result = await window.api.selection.set({ sessionId, ...input })
          if (!result.ok) throw new Error(result.error.message)
          setSelection(result.data)
        } catch (cause) {
          fail(cause)
        }
      })()
    },
    [fail, forceMock]
  )

  const setPolicy = useCallback(
    (next: MatchingPolicy) => {
      setPolicyState(next)
      if (forceMock) return
      void (async () => {
        try {
          const result = await window.api.config.update({ matching: { policy: next } })
          if (!result.ok) throw new Error(result.error.message)
          setPolicyState(result.data.matching.policy)
        } catch (cause) {
          setChatError(toMessage(cause))
        }
      })()
    },
    [forceMock]
  )

  const sendMessage = useCallback(
    async (
      text: string,
      dropFingerprints?: string[],
      confirmed?: boolean
    ): Promise<SendOutcome> => {
      if (forceMock) return { status: 'mock' }
      setChatError(undefined)
      try {
        const result = await window.api.chat.send({
          sessionId: sessionRef.current,
          text,
          dropFingerprints,
          confirmed
        })
        if (!result.ok) return { status: 'error', message: result.error.message }
        if (result.data.status === 'needs_confirmation') {
          return { status: 'needs_confirmation', preview: result.data.preview }
        }
        sessionRef.current = result.data.sessionId
        setSelectedSessionId(result.data.sessionId)
        activeRequestRef.current = result.data.requestId
        // 立即打开本轮的新帧，保证发送后视图切到最新对话，而不是停留在旧帧。
        void openFrame(result.data.sessionId, result.data.frameId)
        return { status: 'started' }
      } catch (cause) {
        return { status: 'error', message: toMessage(cause) }
      }
    },
    [forceMock, openFrame]
  )

  const clearChatError = useCallback(() => setChatError(undefined), [])

  const removeSession = useCallback(
    async (sessionId: string): Promise<string | null> => {
      if (forceMock) return 'mock 模式：无法删除'
      try {
        const result = await window.api.sessions.remove(sessionId)
        if (!result.ok) return result.error.message
        await loadSessions()
        return null
      } catch (cause) {
        return toMessage(cause)
      }
    },
    [forceMock, loadSessions]
  )

  const toggleOverlap = useCallback(() => setShowOverlap((previous) => !previous), [])

  const toggleMerge = useCallback(() => {
    setMergeMode((previous) => !previous)
    setSelectedFrameIds([])
  }, [])

  const toggleFrameSelection = useCallback((frameId: string) => {
    setSelectedFrameIds((previous) =>
      previous.includes(frameId) ? previous.filter((id) => id !== frameId) : [...previous, frameId]
    )
  }, [])

  const moveFrames = useCallback(
    async (targetSessionId: string): Promise<MoveOutcome> => {
      if (forceMock) {
        setMergeMode(false)
        setSelectedFrameIds([])
        return { ok: true }
      }
      const sourceSessionId = sessionRef.current
      if (!sourceSessionId) return { ok: false, message: '当前没有选中会话。' }
      if (selectedFrameIds.length === 0) return { ok: false, message: '请先选择要合并的帧。' }
      try {
        const result = await window.api.frames.move(
          sourceSessionId,
          selectedFrameIds,
          targetSessionId
        )
        if (!result.ok) throw new Error(result.error.message)
        setMergeMode(false)
        setSelectedFrameIds([])
        await loadSessions()
        return { ok: true }
      } catch (cause) {
        return { ok: false, message: toMessage(cause) }
      }
    },
    [forceMock, loadSessions, selectedFrameIds]
  )

  const exportSession = useCallback(
    async (format: 'markdown' | 'seed'): Promise<ExportOutcome> => {
      if (forceMock) return { status: 'mock' }
      const sessionId = sessionRef.current
      if (!sessionId) return { status: 'error', message: '当前没有选中会话。' }
      try {
        const result =
          format === 'markdown'
            ? await window.api.export.markdown(sessionId)
            : await window.api.export.seed(sessionId)
        if (!result.ok) return { status: 'error', message: result.error.message }
        if (!result.data.saved) return { status: 'cancelled' }
        return { status: 'saved', path: result.data.path }
      } catch (cause) {
        return { status: 'error', message: toMessage(cause) }
      }
    },
    [forceMock]
  )

  useEffect(() => {
    if (!forceMock) void loadSessions()
  }, [forceMock, loadSessions])

  useEffect(() => {
    if (forceMock) return
    void (async () => {
      const result = await window.api.config.read()
      if (result.ok) setPolicyState(result.data.matching.policy)
    })()
  }, [forceMock])

  useEffect(() => {
    if (forceMock) return
    return window.api.events.on((event) => {
      if (event.type === 'chat:delta') {
        if (activeRequestRef.current && event.requestId !== activeRequestRef.current) return
        streamBufferRef.current += event.delta
        if (streamTimerRef.current === null) {
          streamTimerRef.current = window.setTimeout(flushStream, 80)
        }
        return
      }
      if (event.type === 'chat:done') {
        if (activeRequestRef.current && event.requestId !== activeRequestRef.current) return
        activeRequestRef.current = null
        clearStream()
        void openSession(event.sessionId, event.frameId)
        return
      }
      if (event.type === 'chat:error') {
        if (activeRequestRef.current && event.requestId !== activeRequestRef.current) return
        activeRequestRef.current = null
        clearStream()
        setChatError(event.error.message)
        return
      }
      if (event.type === 'frames:changed') {
        if (!sessionRef.current || event.sessionId === sessionRef.current) {
          // 新捕获或本轮完成时一律切到最新帧；移动/淘汰时尽量停留在当前帧。
          const preferLatest = event.reason === 'captured' || event.reason === 'completed'
          void openSession(
            event.sessionId,
            preferLatest ? undefined : (frameRef.current ?? undefined)
          )
        } else {
          void (async () => {
            const result = await window.api.sessions.list()
            if (result.ok) setSessions(result.data)
          })()
        }
      }
    })
  }, [forceMock, openSession, flushStream, clearStream])

  const displaySessions = useMemo(() => {
    if (forceMock) return mock.sessions
    return sessionsToView(sessions, selectedSessionId, frames, selectedFrameId)
  }, [forceMock, mock.sessions, sessions, selectedSessionId, frames, selectedFrameId])

  const mockDisplayFrame = useMemo(() => {
    const messages = mock.frame.messages.map((message) => ({
      ...message,
      dropped: mockDropped.has(message.id)
    }))
    const droppedMessages = messages.filter((message) => message.dropped)
    const droppedTokens = droppedMessages.reduce((sum, message) => sum + message.tokens, 0)
    return {
      ...mock.frame,
      messages,
      droppedTokens,
      keptTokens: Math.max(0, mock.frame.tokens - droppedTokens),
      matchCount: droppedMessages.length
    }
  }, [mock.frame, mockDropped])

  const displayFrame = useMemo(() => {
    if (forceMock) return mockDisplayFrame
    const sessionTitle =
      sessions.find((session) => session.id === selectedSessionId)?.title ?? '加载中'
    if (!rawFrame) return emptyFrame(sessionTitle)

    // 帧体里的 `messages` 是发送给上游的请求；助手回复单独存在 `response.message`。
    // 展示时要把它拼回来，否则当前这轮的回复要等下一次发送才会作为历史出现。
    const messages =
      rawFrame.response?.message === undefined
        ? rawFrame.messages
        : [...rawFrame.messages, rawFrame.response.message]

    const effective = mergeSelection(selection?.annotations ?? {})
    const match = applyMatches(messages, effective)
    const validation = validate(match.messages)
    return frameToView({ ...rawFrame, messages }, sessionTitle, {
      droppedFingerprints: new Set(match.removed),
      cascadedMessageIds: new Set(match.cascadedIds),
      validationIssues: validation.issues,
      showOverlap
    })
  }, [forceMock, mockDisplayFrame, rawFrame, sessions, selectedSessionId, selection, showOverlap])

  return {
    status: forceMock ? 'ready' : status,
    sessions: displaySessions,
    frame: displayFrame,
    rawFrame,
    selectedSessionId: forceMock ? 'session-compaction' : selectedSessionId,
    selectedFrameId: forceMock ? mock.frame.id : selectedFrameId,
    isMock: forceMock,
    error,
    policy,
    streamingText,
    showOverlap,
    toggleOverlap,
    chatError,
    mergeMode,
    selectedFrameIds,
    selectSession,
    selectFrame,
    setDecision,
    setPolicy,
    sendMessage,
    toggleMerge,
    toggleFrameSelection,
    moveFrames,
    exportSession,
    clearChatError,
    refresh: loadSessions,
    createSession,
    removeSession
  }
}
