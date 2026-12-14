import type { Annotation, CapturedFrame } from '../types'

/**
 * 会话归并（README 2 / team-division C 线）：
 * 代理捕获的帧由用户手动合并到目标会话，伴随的标注也需要一并归并。
 * 纯函数，不含任何 I/O；写入由 B 线的 SessionStore 负责。
 */

export interface AnnotationMergeOptions {
  /** newer-wins：按 updatedAt 新者胜（默认）；target-wins：目标会话优先；incoming-wins：被合并方优先。 */
  strategy?: 'newer-wins' | 'target-wins' | 'incoming-wins'
}

export interface AnnotationConflict {
  fingerprint: string
  kept: Annotation
  discarded: Annotation
}

export interface AnnotationMergeResult {
  annotations: Record<string, Annotation>
  conflicts: AnnotationConflict[]
}

/** 合并两个会话的标注；同一指纹冲突时按策略二选一，并把被丢弃的一方记录下来。 */
export function mergeAnnotations(
  target: Record<string, Annotation>,
  incoming: Record<string, Annotation>,
  options: AnnotationMergeOptions = {}
): AnnotationMergeResult {
  const strategy = options.strategy ?? 'newer-wins'
  const merged: Record<string, Annotation> = { ...target }
  const conflicts: AnnotationConflict[] = []

  for (const [fingerprint, annotation] of Object.entries(incoming)) {
    const existing = merged[fingerprint]
    if (!existing) {
      merged[fingerprint] = annotation
      continue
    }

    let keepIncoming: boolean
    if (strategy === 'target-wins') {
      keepIncoming = false
    } else if (strategy === 'incoming-wins') {
      keepIncoming = true
    } else {
      // ISO 8601 字符串可直接字典序比较；时间相同则「正在合并进来的一方」胜出。
      keepIncoming = annotation.updatedAt >= existing.updatedAt
    }

    if (keepIncoming) {
      merged[fingerprint] = annotation
      conflicts.push({ fingerprint, kept: annotation, discarded: existing })
    } else {
      conflicts.push({ fingerprint, kept: existing, discarded: annotation })
    }
  }

  return { annotations: merged, conflicts }
}

/**
 * 合并两个帧集合：按 id 去重（incoming 覆盖 target），再按 createdAt 升序排列。
 * 帧是「有序集合」，时间升序保证会话语义连续。
 */
export function mergeFrames(target: CapturedFrame[], incoming: CapturedFrame[]): CapturedFrame[] {
  const byId = new Map<string, CapturedFrame>()
  for (const frame of target) byId.set(frame.id, frame)
  for (const frame of incoming) byId.set(frame.id, frame)
  return [...byId.values()].sort((a, b) => {
    const byTime = a.createdAt.localeCompare(b.createdAt)
    return byTime !== 0 ? byTime : a.id.localeCompare(b.id)
  })
}
