import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CapturedFrame, FrameSummary, SelectionFile, Session } from '@shared/types'
import { frameToView, sessionsToView } from '@/data/adapters'
import {
  mockFrame,
  sessions as mockSessions,
  type MockFrame,
  type MockSession
} from '@/mocks/frame'
import { makeStressFrame } from '@/mocks/stress'

export type ContextStatus = 'loading' | 'ready' | 'empty' | 'error'

export interface ContextData {
  status: ContextStatus
  sessions: MockSession[]
  frame: MockFrame
  selectedSessionId: string | null
  selectedFrameId: string | null
  isMock: boolean
  error?: string
  selectSession: (sessionId: string) => void
  selectFrame: (frameId: string) => void
  refresh: () => void
  createSession: () => void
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

  const sessionRef = useRef<string | null>(null)
  const frameRef = useRef<string | null>(null)

  const fail = useCallback((cause: unknown) => {
    setError(toMessage(cause))
    setStatus('error')
  }, [])

  const openFrame = useCallback(
    async (sessionId: string, frameId: string) => {
      try {
        const frameResult = await window.api.frames.get(sessionId, frameId)
        if (!frameResult.ok) throw new Error(frameResult.error.message)
        const selectionResult = await window.api.selection.read(sessionId)
        if (!selectionResult.ok) throw new Error(selectionResult.error.message)
        setSelectedFrameId(frameId)
        frameRef.current = frameId
        setRawFrame(frameResult.data)
        setSelection(selectionResult.data)
        setStatus('ready')
      } catch (cause) {
        fail(cause)
      }
    },
    [fail]
  )

  const openSession = useCallback(
    async (sessionId: string, preferredFrameId?: string) => {
      setSelectedSessionId(sessionId)
      sessionRef.current = sessionId
      setFrames([])
      setRawFrame(null)
      setSelection(null)
      setSelectedFrameId(null)
      frameRef.current = null
      try {
        const framesResult = await window.api.frames.list(sessionId)
        if (!framesResult.ok) throw new Error(framesResult.error.message)
        setFrames(framesResult.data)
        const next =
          framesResult.data.find((frame) => frame.id === preferredFrameId) ?? framesResult.data[0]
        if (next) {
          await openFrame(sessionId, next.id)
        } else {
          setStatus('ready')
        }
      } catch (cause) {
        fail(cause)
      }
    },
    [fail, openFrame]
  )

  const loadSessions = useCallback(async () => {
    if (forceMock) return
    setError(undefined)
    setStatus('loading')
    try {
      const result = await window.api.sessions.list()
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

  useEffect(() => {
    if (!forceMock) void loadSessions()
  }, [forceMock, loadSessions])

  useEffect(() => {
    if (forceMock) return
    return window.api.events.on((event) => {
      if (event.type === 'frames:changed' && event.sessionId === sessionRef.current) {
        void openSession(event.sessionId, frameRef.current ?? undefined)
      }
    })
  }, [forceMock, openSession])

  const displaySessions = useMemo(() => {
    if (forceMock) return mock.sessions
    return sessionsToView(sessions, selectedSessionId, frames, selectedFrameId)
  }, [forceMock, mock.sessions, sessions, selectedSessionId, frames, selectedFrameId])

  const displayFrame = useMemo(() => {
    if (forceMock) return mock.frame
    if (!rawFrame) return mockFrame
    const sessionTitle =
      sessions.find((session) => session.id === selectedSessionId)?.title ?? '未命名会话'
    const dropped = new Set(
      Object.values(selection?.annotations ?? {})
        .filter((annotation) => annotation.decision === 'drop')
        .map((annotation) => annotation.fingerprint)
    )
    return frameToView(rawFrame, sessionTitle, dropped)
  }, [forceMock, mock.frame, rawFrame, sessions, selectedSessionId, selection])

  return {
    status: forceMock ? 'ready' : status,
    sessions: displaySessions,
    frame: displayFrame,
    selectedSessionId: forceMock ? 'session-compaction' : selectedSessionId,
    selectedFrameId: forceMock ? mock.frame.id : selectedFrameId,
    isMock: forceMock,
    error,
    selectSession,
    selectFrame,
    refresh: loadSessions,
    createSession
  }
}
