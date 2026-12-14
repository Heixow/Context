import type { Engine } from '../../../shared/engine'
import { createSharedEngine } from '@shared/lib'

let active: Engine = createSharedEngine()

/**
 * 引擎注入点。
 *
 * C 线的 `shared/lib` 已就绪，默认即使用 `createSharedEngine()`；
 * 测试或特殊场景仍可通过 `setEngine` 替换实现。
 */
export function setEngine(engine: Engine): void {
  active = engine
}

export function getEngine(): Engine {
  return active
}
