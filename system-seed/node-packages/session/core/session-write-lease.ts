/**
 * session-write-lease.ts — task-3：会话持久化写租约（DSH `SessionWriteLease` 对齐）。
 *
 * 对齐 DSH `packages/session/session-persistence-jsonl/lease.ts`：
 *   · 独占写所有权（写者拿锁、reader 不碰锁）；
 *   · 崩溃自释（持有进程死，锁不再挡路）；
 *   · 活持有者不夺、无自动过期（DSH 无 expiry 的同一「可观」行为：
 *     一个活着（含 wedged）的写者会一直占着，直到它结束/被杀）；
 *   · 释放只由拿到租约的一方（finally 配对）。
 *
 * 机制裁定（2026-11-09）：复用本仓既有 `mutation-lock.ts` 的
 * 「wx 原子建锁 + pid/at + stale 回收」idiom，只做「每会话一个锁」：
 *   · 崩溃=死pid ⇒ 残留自动回收（等价 DSH 内核崩溃自释，机制不同、可观行为同）；
 *   · 活持有者 ⇒ 不夺、不回收（无 expiry）。
 *
 * 锁落点 `<sessionDir>/session.lock`（对齐 DSH 文件名）。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  acquireMutationLock,
  releaseMutationLock,
  recoverStaleMutationLock,
  type MutationLockDeps,
} from '../../../src/core-mutation-lock.ts'
/** 另一实例正（活）持有本会话写租约时抛。对齐 DSH `SessionAlreadyOwnedError`。 */
export class SessionAlreadyOwnedError extends Error {
  constructor(message: string) {
    super(message)
  }
}

/** 每会话一个写租约。拿锁成功即返回；`release` 幂等。 */
export interface SessionWriteLease {
  readonly lockFile: string
  /** 放租约。只由拿到租约的一方调用（finally 配对）；文件已无则不抛（幂等）。 */
  release(): void
}

export function sessionLockPath(sessionDir: string): string {
  return path.join(sessionDir, 'session.lock')
}

export interface AcquireSessionWriteLeaseOptions {
  /**
   * pid 探活；缺省 = `lib/proc-alive`（signal 0；ESRCH 算死、EPERM 算活）。
   * 测试可注入定死，避免 OS 差异。
   */
  isPidAlive?: (pid: number) => boolean
}

export function acquireSessionWriteLease(
  sessionDir: string,
  opts: AcquireSessionWriteLeaseOptions = {},
): SessionWriteLease {
  const deps: MutationLockDeps = { lockFile: sessionLockPath(sessionDir) }
  if (opts.isPidAlive) deps.isPidAlive = opts.isPidAlive

  // DSH 会 mkdir(dir, { recursive, mode 0o700 })；锁建在会话目录下，先确保目录在（幂等）。
  fs.mkdirSync(sessionDir, { recursive: true })

  // 崩溃自释：先回收死持有者残留；活持有者不动（见 recoverStaleMutationLock 裁定）。
  recoverStaleMutationLock(deps)

  const res = acquireMutationLock(deps)
  if (!res.ok) {
    const h = res.holder
    const msg = h
      ? `会话已占用：pid ${h.pid}（${h.at}）。活持有者不被夺走，等其结束或确认崩溃后重探。`
      : '会话锁忙。'
    throw new SessionAlreadyOwnedError(msg)
  }

  return {
    lockFile: deps.lockFile,
    release(): void {
      // releaseMutationLock 对「文件已无」不抛（return false）⇒ 天生幂等。
      releaseMutationLock(deps)
    },
  }
}
