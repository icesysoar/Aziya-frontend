/**
 * capability-scope.ts — 最小 scope/effect 追踪器 (对标 dsh ctx.effect; 是 HMR/级联清理前提)。
 *
 * 叶子模块：仅依赖 Logger，**不回边**到 node-capability / node-package / boards，
 * 因此用它取代 node-package.ts 与 node-capability.ts 各自的本地副本后，ESM 循环自然断开，
 * 无需先做 nodes-55 即可消除双份同构实现 (nodes-56)。
 */
import { logger } from './core-logger.ts'
export interface CapabilityScope {
  effect(fn: unknown): () => void
  dispose(): void
  readonly disposed: boolean
}

export function createCapabilityScope() {
  const effects: (() => void)[] = []
  let disposed = false
  return {
    effect(fn: unknown): () => void {
      if (typeof fn !== 'function') return () => {}
      if (disposed) {
        try {
          ;(fn as () => void)()
        } catch (e) {
          logger.warn('CapabilityScope', e)
        }
        return () => {}
      }
      effects.push(fn as () => void)
      return () => {
        const i = effects.indexOf(fn as () => void)
        if (i >= 0) effects.splice(i, 1)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (let i = effects.length - 1; i >= 0; i--) {
        try {
          effects[i]()
        } catch (e) {
          logger.warn('CapabilityScope', e)
        }
      }
      effects.length = 0
    },
    get disposed() {
      return disposed
    },
  }
}
