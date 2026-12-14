import type { Engine } from '../../../shared/engine'
import { createStubEngine } from './stub'

let active: Engine = createStubEngine()

/**
 * 引擎注入点。
 *
 * C 线交付 `shared/lib` 后，只需要在 main 启动时调用：
 *   setEngine(createSharedEngine())
 * 或把默认值换成 C 的实现，B 的其它代码不用改。
 */
export function setEngine(engine: Engine): void {
  active = engine
}

export function getEngine(): Engine {
  return active
}
