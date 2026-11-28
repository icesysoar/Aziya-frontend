/**
 * mutation-lock.ts — evolution runner 的会话级变异锁文件（，拆卡② · EvoX B-10）。
 *
 * 为什么要把 passInFlight 内存互斥升级成锁文件：
 * ① 内存布尔只在本进程有效 —— 双开实例（活实例 + 冒烟实例）各有一份，互相看不见，
 *    两边同时提炼同时写 evolution-state.json 互踩；
 * ② 进程崩溃时内存标记跟着消失，下次启动看起来「什么都没发生过」，
 *    写了一半的 tmp 残骸就没人认领（实证：盘上躺 7 个 evolution-state.json.tmp-*）。
 * 锁文件 = 文件系统是所有进程共享的：谁创建成功谁跑（`wx` 排他创建），残留 = 上轮异常死亡的铁证。
 *
 * 行为裁定：
 * ① acquire 用 `wx` 排他创建 —— 「检查再创建」两步之间有竞态窗口，`wx` 一步原子完成；
 * ② recover 只清**死进程**的残留：锁里 pid 还活着 = 另一实例正在跑，动了就是破坏别人的锁
 *    （pid 探不到 = ESRCH 死 / 内容坏 = 残骸，都清；EPERM = 活着只是没权限看，不清）；
 * ③ release 只由拿到锁的 finally 调 —— 本文件不做持有者校验，调用方（runCycle）保证配对。
 */
import fs from 'node:fs'
import path from 'node:path'
import { isPidAlive } from './core-proc-alive.ts'
export interface MutationLockDeps {
  /** 锁文件绝对路径 */
  lockFile: string
  /** pid 探测（默认 process.kill(pid,0)：ESRCH=死，EPERM=活） */
  isPidAlive?: (pid: number) => boolean
}

export interface MutationAcquireResult {
  ok: boolean
  /** ok=false 时给出：锁里记录的 pid 与持有时刻（busy 回报/日志用） */
  holder?: { pid: number; at: string }
}

function readLock(deps: MutationLockDeps): { pid: number; at: string } | null {
  try {
    const raw = JSON.parse(fs.readFileSync(deps.lockFile, 'utf8'))
    const pid = Number(raw?.pid)
    return pid > 0 ? { pid, at: String(raw?.at || '') } : null
  } catch {
    return null
  }
}

/** 拿锁。成功 = 锁文件由本次创建（含 pid/at）；失败 = 已有人持有。 */
export function acquireMutationLock(deps: MutationLockDeps): MutationAcquireResult {
  const alive = deps.isPidAlive || isPidAlive
  try {
    const fd = fs.openSync(deps.lockFile, 'wx')
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }))
    } finally {
      fs.closeSync(fd)
    }
    return { ok: true }
  } catch {
    const holder = readLock(deps) || undefined
    return { ok: false, holder: holder && alive(holder.pid) ? holder : { pid: 0, at: '' } }
  }
}

/** 放锁（拿到锁的 finally 配对调）。文件不在 = 已经没了，照常返回 false 不抛。 */
export function releaseMutationLock(deps: MutationLockDeps): boolean {
  try {
    fs.unlinkSync(deps.lockFile)
    return true
  } catch {
    return false
  }
}

/**
 * 启动期残留回收：锁在且持有进程已死 = 上轮异常死亡，清掉并如实回报；
 * 持有进程活着 = 另一实例正在跑，**不动**（动了就是破坏别人的锁）。
 */
export function recoverStaleMutationLock(deps: MutationLockDeps): { found: boolean; removed: boolean; aliveHolder?: { pid: number; at: string } } {
  if (!fs.existsSync(deps.lockFile)) return { found: false, removed: false }
  const alive = deps.isPidAlive || isPidAlive
  const holder = readLock(deps)
  if (holder && alive(holder.pid)) {
    return { found: true, removed: false, aliveHolder: holder }
  }
  releaseMutationLock(deps)
  return { found: true, removed: true }
}

/** 生产锁文件路径（MEMORY_STATE_ROOT 下）；测试/隔离注入自己的 deps。 */
export function defaultMutationLockDeps(memoryStateRoot: string): MutationLockDeps {
  return { lockFile: path.join(memoryStateRoot, 'evolution.mutation.lock') }
}
