/**
 * use-stock-rev.ts — 板块「数据版本」轮询（前端同步）
 * ============================================================================
 * 用户 2026-10-29：「实际操盘了，工作流上面的仪表盘一点都不动，还要人去刷新」。
 * 后端每有一条写动作成功就把 `GET /api/stock/rev` 的版本推一格（判据 `src/mock/stock-rev.ts`），
 * 各板据此重读自己那一份 —— 不再靠人点刷新。
 *
 * 实现要点（专家复审后改的这一版）：
 *  - **一个进程只有一个定时器**：六块板同时挂着时，各起一个 5s 轮询 = 六份重复请求；这里收成单例，
 *    第一个订阅者启动、最后一个退订停表，回调按订阅表逐个广播。
 *  - 第一次只记基线（不然一进板就白刷一次）；读不到就等下一轮（后台信号，不是读数，不吵）。
 *
 * 用法（各板同一句）：
 *   useStockRev(() => { void reload() })
 */
import { onMounted, onUnmounted, readonly, ref } from 'vue'
import { stockApi } from '../net/core/net-api.ts'

const listeners = new Set<() => void>()
/** 最近一次读到的数据版本（给板子做「它在转」的显式读数：数字变了就是真读到了新版本） */
const revRef = ref(-1)
export const stockRevSeen = readonly(revRef)
let timer: ReturnType<typeof setInterval> | null = null
let last = -1

async function tick(): Promise<void> {
  try {
    const r = await stockApi<{ rev?: number }>('/api/stock/rev')
    const rev = Number(r?.rev) || 0
    revRef.value = rev
    if (last < 0) { last = rev; return }
    if (rev === last) return
    last = rev
    for (const fn of [...listeners]) {
      try { fn() } catch { /* 某块板自己报错不该拖累别的板 */ }
    }
  } catch { /* 后台信号读不到不吵，下一轮再问 */ }
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (!timer) {
    void tick()
    timer = setInterval(() => void tick(), 5000)
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size && timer) { clearInterval(timer); timer = null }
  }
}

/** 测试与排障用：当前订阅数（0 = 定时器已停） */
export function stockRevSubscribers(): number {
  return listeners.size
}

export function useStockRev(onChange: () => void): { stop: () => void } {
  let off: (() => void) | null = null
  onMounted(() => { off = subscribe(onChange) })
  onUnmounted(() => { if (off) { off(); off = null } })
  return { stop: () => { if (off) { off(); off = null } } }
}
