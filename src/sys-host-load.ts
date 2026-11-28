/**
 * host-load.ts — 宿主负载取样（Node 侧唯一碰 node:os 的那一格）
 * ============================================================================
 * 判定不住这里（住 runtime/agent/load-gate.ts），这里只把 os 的读数折成两维百分比。
 * CPU 是**差分量**：一次读数算不出占用率，要两个采样点相减 —— 所以第一次调用如实回
 * cpuPct:null（"判不出"），第二起才有数。Windows 上 os.loadavg() 恒回 [0,0,0]，
 * 拿它当负载就是拿一个永远是 0 的数写保护（本仓那类「静默空转的判据」正是这一族）。
 * 取样对象可注入：锁用假 os 打精确形状，运行时传真的。
 */
import realOs from 'node:os'
import { type HostLoadSample } from './core-load-gate.ts'
export interface HostOsLike {
  totalmem(): number
  freemem(): number
  cpus(): Array<{ times: { user: number; nice: number; sys?: number; system?: number; idle: number; irq: number } }>
}

/** 把每个核的累计 tick 折成 (空闲, 非空闲) 两个数（sys/system 两种写法都要认，宿主不同）
 *  ⚠ 参数取 cpus() 的**返回值**类型：写成 HostOsLike['cpus'] 拿到的是方法本身（`() => []`），
 *  typecheck 会一路报成「数组不是函数」＋测试里三处连带形状错（本笔就是这么撞上的）。 */
function sumTicks(cpus: ReturnType<HostOsLike['cpus']>): { idle: number; active: number } | null {
  if (!Array.isArray(cpus) || !cpus.length) return null
  let idle = 0
  let active = 0
  for (const c of cpus) {
    const t = c && c.times
    if (!t) return null
    idle += Number(t.idle) || 0
    active += (Number(t.user) || 0) + (Number(t.nice) || 0) + (Number(t.system ?? t.sys) || 0) + (Number(t.irq) || 0)
  }
  return { idle, active }
}

export function createHostLoadSampler(host: HostOsLike) {
  let prev: { idle: number; active: number } | null = null
  return function sample(): HostLoadSample {
    let memPct: number | null = null
    try {
      const total = Number(host.totalmem())
      const free = Number(host.freemem())
      if (Number.isFinite(total) && Number.isFinite(free) && total > 0) memPct = Math.max(0, Math.min(100, (1 - free / total) * 100))
    } catch {
      memPct = null
    }
    let cpuPct: number | null = null
    try {
      const now = sumTicks(host.cpus())
      if (now && prev) {
        const dIdle = now.idle - prev.idle
        const dActive = now.active - prev.active
        const span = dIdle + dActive
        // 跨度为 0（两次读数撞在同一 tick）⇒ 如实回判不出，不写 0%
        cpuPct = span > 0 ? Math.max(0, Math.min(100, (dActive / span) * 100)) : null
      }
      if (now) prev = now
    } catch {
      cpuPct = null
    }
    return { memPct, cpuPct, at: Date.now() }
  }
}

/** 运行时那一份（进程内单例：两个采样点之间要有间隔，各派生一份就永远只有第一次） */
export const sampleHostLoad = createHostLoadSampler(realOs as unknown as HostOsLike)
