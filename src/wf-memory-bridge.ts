/**
 * wf-memory-bridge.ts — 工作流「盘上文档 ↔ server 内存桶」单向同步桥
 * ============================================================================
 * 为什么要有这一层（2026-10-05 交叉验证抓到的 P0）：
 *   `/api/run/params`（run-surface.setGraphParams）走**直写盘**（tmp+rename，单测可直调、
 *   不拖 server）；而 routes-workflow 的 POST /api/workflow/default 用的是 server 的**内存桶**
 *   pageWorkflows，任何一次人保存都会 persistWorkflows() 把**全桶**内存写回盘 ——
 *   agent 刚写的参数若没进内存桶，就被那一次保存**整份静默冲掉**（实测复现：
 *   named 写 → 匿名写 → 盘上 lastActor 消失，正是用户侧一次保存把中间态抹平）。
 *   反向同理：agent 改完盘，内存桶 version 落后 ⇒ 人保存的乐观锁比对失真。
 *
 * 单向口径：**盘上文档 → 内存桶**（applyWfDoc），由 routes-run 在 params 落盘成功后调用；
 * 人保存路径本来就走内存桶，无需反向。run-surface 保持纯净（不 import server 依赖），
 * server.ts 开机把实现注册进来 —— 与 ws-server 的 getWsNotifier 同款桥模式。
 * ============================================================================
 */

let _sync: ((page: string) => boolean) | null = null

/** server.ts 开机注册（唯一注册者；重复注册以最后一次为准） */
export function registerWfMemorySync(fn: (page: string) => boolean): void {
  _sync = fn
}

/**
 * 把某页的盘上文档灌回内存桶。WS 未创建 / 单测直调 / server 未注册时返回 false（no-op），
 * 调用方按「尽力而为」处理 —— 落盘本身已成功，同步失败只影响内存桶新鲜度。
 */
export function syncWfMemory(page: string): boolean {
  if (!_sync) return false
  try {
    return _sync(page) === true
  } catch {
    return false
  }
}
