/**
 * compaction-lock.ts — 压缩决策的**跨进程互斥**（M2②，xx）。
 *
 * 为什么：`compaction-gate.ts` 的 inFlight 只是内存布尔，只盖**单个渲染进程**；
 * 双开窗口 / 活实例+冒烟实例 / 单聊(渲染)与群聊(服务端 scheduler) 两条压线同时
 * 压同一个会话 → 两边各自觉得「没人在压」，互相踩：摘要重复、检查点错序、token 预算
 * 被吃两遍。文件锁是所有进程共享的（谁 wx 独占创建谁跑；残留=上一轮异常死亡的铁证），
 * 正是 `mutation-lock.ts`（进化变异锁）那套已被 /锁住的判据。
 *
 * 行为裁定（复用 mutation-lock，不另立一份）：
 *   ① 拿锁用 wx 排他创建（原子，杜绝 check-then-create 竞态）；
 *   ② 恢复只清**死进程**残留：锁里 pid 还活着 = 另一实例正跑，动了就是破坏别人的锁；
 *      pid 探不到/内容坏 = 残骸，清；EPERM（活着只是没权限）不清。
 *   ③ 放锁只在拿到锁的 finally 配对调（本文件不做持有者校验，调用方保证配对）。
 *
 * 锁文件：`<MEMORY_STATE_ROOT>/compaction.lock/<slug>`，slug 由会话 id 安全化（
 * 防 path 穿越/非法字符）。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  acquireMutationLock,
  releaseMutationLock,
  recoverStaleMutationLock,
  defaultMutationLockDeps,
} from '../../../src/core-mutation-lock.ts'
import { MEMORY_STATE_ROOT, safeSegment } from '../../../src/core-runtime-data.ts'
export type CompactionLockDeps = { lockFile: string; isPidAlive?: (pid: number) => boolean }

export interface CompactionLeaseAcquire {
  ok: boolean
  holder?: { pid: number; at: string }
}
export interface CompactionLeaseRelease { ok: boolean }

/** 会话 id → 安全 slug（防 path 穿越/非法字符/空） */
export function compactionSlug(sessionId?: string | null): string {
  const raw = sessionId && sessionId.trim() ? sessionId : 'default'
  return safeSegment(raw).replace(/[/\\]/g, '_')
}

export function compactionLockDeps(sessionId?: string | null): CompactionLockDeps {
  const safe = compactionSlug(sessionId)
  const lockFile = path.join(MEMORY_STATE_ROOT, 'compaction.lock', `${safe}.lock`)
  return { lockFile }
}

/**
 * 拿压缩锁。成功 = 本次 wx 创建；失败 = 另实例正压（报持有者，供日志/重试判据）。
 * 先 recover 只清**死进程**的残留，再 wx 排他拿。
 */
export function acquireCompactionLock(sessionId?: string | null): CompactionLeaseAcquire {
  const deps = compactionLockDeps(sessionId)
  try {
    fs.mkdirSync(path.dirname(deps.lockFile), { recursive: true })
  } catch { /* 目录建不了 → 下面 acquire 自然失败 */ }
  recoverStaleMutationLock(deps)
  return acquireMutationLock(deps)
}

export function releaseCompactionLock(sessionId?: string | null): CompactionLeaseRelease {
  const deps = compactionLockDeps(sessionId)
  return { ok: releaseMutationLock(deps) }
}
