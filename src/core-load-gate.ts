/**
 * load-gate.ts — 宿主负载闸的判定本体（第4件 b，纯函数、零依赖）
 * ============================================================================
 * 案例那条是「任一维过 90% 就不许再往里派活」，它值一整个功能是那条规矩后面有一次
 * OCR 六路把一台 15.2GB 的机器按死。判定与取样分开：本文件只判，取样在 mock/host-load.ts，
 * 所以浏览器侧不许 import 本仓任何碰 node:os 的东西（客户端→Node 违规边是 build 门拦的那一条）。
 *
 * 判不出的那一档单独存在，而且**绝不当成「负载不高」**：读不到就是读不到（同 pid 存活那条
 * 「读不到进程清单只说判不出、不说没人持锁」）。
 */

/** 派发到这条线就停（子代理、唤醒、无头回合） */
export const LOAD_GUARD_PCT = 90
/**
 * 重活线（构建 / 全盘扫描类）。⚠ 这一档**现在只进读数，不拦路**：那条活是人跑的 npm 命令，
 * 拦它等于改别人的门禁默认。留着这条线是为了读数与周报能点名「已经到 95% 了还在起构建」。
 * （原先这里挂着一个 heavyAllowed，但 95 高于 90 —— 派活线先到，它永远不可能单独为假，
 * 是一段判据不成立的死码，本轮摘掉。）
 */
export const LOAD_HEAVY_PCT = 95

export interface HostLoadSample {
  /** 内存已用百分比（0–100）。null = 这一维读不出来 */
  memPct: number | null
  /** CPU 已用百分比（0–100）。null = 还没有第二个采样点（CPU 是差分量，一次读数算不出） */
  cpuPct: number | null
  /** 取样时刻（ms），只进读数不进判定 */
  at?: number
}

export type LoadVerdict =
  | { allowed: true; sample: HostLoadSample; worst: number | null }
  | { allowed: false; reason: 'mem' | 'cpu'; pct: number; sample: HostLoadSample }

/**
 * 读数折成数。**null/undefined/空串一律算「判不出」并保持 null** —— 先 Number(null) 会得 0，
 * 于是「读不到」被洗成「负载 0%」，这道保护就永远不会响（本仓点名过的那一族静默空转判据）。
 */
const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** 一维的读数进不进这条线。null（读不出）一律不进 —— 但也绝不报告成「低」 */
function over(pct: number | null, threshold: number): boolean {
  return pct != null && pct >= threshold
}

/**
 * 派发前问一句。任一维 ≥ LOAD_GUARD_PCT ⇒ 拒。
 * 两维都读不出 ⇒ 放行（fail-open：这台机器读不到自己就少一道保护，不是多一道拒绝，
 * 但读数必须把「判不出」原样带出去，不许洗成 0%）。
 */
export function verdictForDispatch(sample: HostLoadSample, opts?: { ignoreCpu?: boolean }): LoadVerdict {
  const mem = num(sample && sample.memPct)
  const cpu = num(sample && sample.cpuPct)
  // ignoreCpu：这条线跑在**远端**（云端提供方）时，本机 CPU 与它的推理无关 ——
  // 2026-10-24 实拍：机器被别的活压到 99%，群聊里用云端 deepseek 的成员一轮都派不出去。
  // 内存那一维照旧：本机没内存了，编排进程自己也跑不动。判不出落点时调用方不许传这一格。
  if (over(mem, LOAD_GUARD_PCT)) return { allowed: false, reason: 'mem', pct: mem!, sample: { ...sample, memPct: mem, cpuPct: cpu } }
  if (!opts?.ignoreCpu && over(cpu, LOAD_GUARD_PCT)) return { allowed: false, reason: 'cpu', pct: cpu!, sample: { ...sample, memPct: mem, cpuPct: cpu } }
  const worst = Math.max(mem == null ? -1 : mem, cpu == null ? -1 : cpu)
  return { allowed: true, sample: { ...sample, memPct: mem, cpuPct: cpu }, worst: worst < 0 ? null : worst }
}

/** 给人的一句话：拒因、两维读数、判不出的那一维要说「判不出」而不是 0% */
export function loadText(v: Extract<LoadVerdict, { allowed: false }>): string {
  const fmt = (n: number | null) => (n == null ? '判不出' : `${n.toFixed(1)}%`)
  const which = v.reason === 'mem' ? '内存' : 'CPU'
  return `${LOAD_GATE_MARK}：${which} ${v.pct.toFixed(1)}% ≥ ${LOAD_GUARD_PCT}% —— 这一轮不派新活` +
    `（内存 ${fmt(v.sample.memPct)} / CPU ${fmt(v.sample.cpuPct)}）。等它落下来再跑，不要重试硬撞。`
}

/**
 * 这句拒因的**唯一字面量**（写的人与认的人共读这一处）。
 * 为什么要有常量：群聊那一侧要把「负载闸拦下」与「模型坏了」分开处理，而它手里只有一句
 * 抛上来的错误文本 —— 各处再抄一遍「负载闸」字样，抄错一次就静默退回"她坏了"那一档
 * （2026-10-24 实拍：机器压满时气泡说的是「请在设置→模型服务核对 provider」）。
 */
export const LOAD_GATE_MARK = '负载闸'

/** 这句话是不是负载闸的拒因（不是模型坏了、不是提供方答了错） */
export function isLoadGateRefusal(err: unknown): boolean {
  const s = err instanceof Error ? err.message : String(err ?? '')
  return s.includes(LOAD_GATE_MARK) && s.includes('不派新活')
}

/** 读数侧那一行（周报与屏上那格共读这一份措辞） */
export function loadReadout(sample: HostLoadSample): string {
  const fmt = (n: number | null) => (n == null ? '判不出' : `${n.toFixed(1)}%`)
  return `负载读数 内存 ${fmt(sample.memPct)} / CPU ${fmt(sample.cpuPct)}` +
    `（派活线 ${LOAD_GUARD_PCT}%，重活线 ${LOAD_HEAVY_PCT}%）`
}
