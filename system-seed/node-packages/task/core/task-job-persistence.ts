/**
 * mock/job-persistence.ts — 子代理/后台任务表的落盘宿主（Phase 4 ③）。
 * job 表此前纯内存、后端一重启整张蒸发 ⇒ 手里的 job_id 变「未知任务」；更坏是水合保留 running ⇒ 查不到被读成还在跑。
 * 三条口径：① 落的是账不是运行 —— 水合时 running 一律改判 `interrupted`（说明措辞住 jobs-registry 的 INTERRUPT_NOTE），
 * 保留 running 会让调用方永远轮询一个不会来的结果；② 读路径不制造文档（）—— 水合走 readState 纯读，只有真变更才 persistState；
 * ③ 写要合并 —— 500ms 防抖 + 退出前同步 flush，计时器一律 unref()（宪法 §2.3）。
 * 命名坑：`cron-jobs.json` 是定时任务定义（住 server.ts），本文件那份 `jobs.json` 是一次性后台任务的运行台账。
 */
import { MEMORY_STATE_ROOT } from '../../../src/core-runtime-data.ts'
import { readState, persistState } from '../../memory/core/memory-state-store.ts'
import { jobHydrate, jobSnapshot, onJobsChanged } from './task-jobs-registry.ts'
const DOMAIN = 'jobs'
const DEBOUNCE_MS = 500

let timer: ReturnType<typeof setTimeout> | null = null
let installed = false

/** 立刻写（防抖到期、以及进程退出前各走这里）。 */
export function flushJobsNow(): number {
  const jobs = jobSnapshot()
  persistState(MEMORY_STATE_ROOT, DOMAIN, { version: 1, savedAt: new Date().toISOString(), jobs })
  return jobs.length
}

function scheduleFlush(): void {
  if (timer) return
  timer = setTimeout(() => {
    timer = null
    try { flushJobsNow() } catch (e) { console.error('[jobs] 落盘失败（不影响任务本身）：', String(e)) }
  }, DEBOUNCE_MS)
  // 防抖计时器不许把进程吊住（同一条判据）
  ;(timer as unknown as { unref?: () => void }).unref?.()
}

/**
 * 开机调一次：水合盘上那份 + 装上变更回调。
 * 返回值用来在开机横幅上**说实话**（续存了几条、其中几条是被中断的），
 * 静默换状态与静默换数据盘同罪（那条判据）。
 */
export function installJobPersistence(): { restored: number; interrupted: number } {
  if (installed) return { restored: 0, interrupted: 0 }
  installed = true
  // 纯读：没有这份文档就是「从没跑过任务」，不该为此在盘上造一个空文件
  const doc = readState(MEMORY_STATE_ROOT, DOMAIN)
  const r = jobHydrate(doc && Array.isArray((doc as { jobs?: unknown[] }).jobs) ? (doc as { jobs: unknown[] }).jobs : [])
  onJobsChanged(scheduleFlush)
  // 退出前补一次：最后 500ms 内的变更（尤其是 jobMark 的终态）不能就这么丢
  process.once('exit', () => {
    // 退出路径不再抛出去，但要留下读数 —— 否则「最后一次写没写成」永远无人知道
    try {
      if (timer) { clearTimeout(timer); timer = null; flushJobsNow() }
    } catch (e) { console.error('[jobs] 退出前补写失败：', String(e)) }
  })
  return r
}

/** 测试与诊断用：当前是否已装（重复 install 不许把回调装两遍 —— 那会双写）。 */
