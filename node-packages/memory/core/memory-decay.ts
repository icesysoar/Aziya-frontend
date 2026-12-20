/**
 * memory-decay.ts — 记忆衰减判据（吸收自 IcesyAgent 的遗忘模型：指数衰减 + 最小龄 + 门槛）
 * ============================================================================
 * 三件套一个尺子，零 I/O、时钟可注入（判据只住这一份）：
 *   有效重要度 eff = importance × exp(-龄天数 / λ)，λ 取 14 天 —— 未标注(0)条目恒为 0，不衰减不消失
 *   衰减遗忘 = 已标注且 eff < 0.02 且龄 ≥ 7 天（标注未过门槛就遗忘 = 误杀，故设最小龄）
 *   pinned 永不衰减遗忘（用户显式置顶）
 * 命中加分 +0.03/次（上限 1）：被注入的条目重要度逐次抬升，常用记忆自动变重要 ——
 *   这是「衰减遗忘」的安全网：没有它，所有未标注重要度条目都会在 1-2 个月内全被忘光。
 * 写盘（加标志 / 抬重要度）住 mock/memory-file-store.ts，本文件只给数。
 */
export const MEMORY_DECAY_LAMBDA_DAYS = 14
export const MEMORY_FORGET_MIN_AGE_DAYS = 7
export const MEMORY_FORGET_EFFECTIVE_THRESHOLD = 0.02
export const MEMORY_HIT_BUMP = 0.03
export const MEMORY_IMPORTANCE_MAX = 1
export const MEMORY_AUTO_DISTILL_MIN = 20
export const MEMORY_CREDIT_MIN_IMPORTANCE = 0.05
export const MEMORY_CLOSE_FLUSH_MIN = 1
export const MEMORY_DEEP_LEDGER_DROP_AGE_DAYS = 30
// 一轮（一次开机 sweep）最多遗忘多少条 —— 宁漏勿杀：误删的能经 forgotten.json + unforget 找回，
// 一次批量误杀是盘上直接消失。按有效重要度从弱到强删，保留最强记忆。
export const MEMORY_MAX_FORGET_PER_ROUND = 10

const DAY_MS = 86_400_000

export type MemoryLike = { id?: string; created?: number | unknown; importance?: number | unknown; pinned?: unknown }

/** 有效重要度：importance × exp(-龄/λ)。未标注(0/缺)恒 0；龄非数当作 0 岁。 */
export function effectiveMemoryImportance(entry: MemoryLike, now: number): number {
  const imp = Number(entry?.importance)
  if (!Number.isFinite(imp) || imp <= 0) return 0
  const created = Number(entry?.created)
  const age = created > 0 ? Math.max(0, now - created) / DAY_MS : 0
  return imp * Math.exp(-age / MEMORY_DECAY_LAMBDA_DAYS)
}

/** 是否该被衰减遗忘：已标注、过最小龄、有效重要度掉到门槛下、未 pinned。未标注项（importance 0）不触发。 */
export function shouldForgetByDecay(entry: MemoryLike, now: number): boolean {
  if (entry?.pinned) return false
  const eff = effectiveMemoryImportance(entry, now)
  if (eff <= 0) return false
  const created = Number(entry?.created)
  if (!Number.isFinite(created)) return false
  const ageDays = (now - created) / DAY_MS
  return ageDays >= MEMORY_FORGET_MIN_AGE_DAYS && eff < MEMORY_FORGET_EFFECTIVE_THRESHOLD
}

/** 命中加分：min(1, importance + bump)；未标注(0)也加分 —— 常用记忆自动晋升到「标注过」档。 */
export function bumpImportance(importanceIn: unknown, amount = MEMORY_HIT_BUMP): number {
  const imp = Number(importanceIn)
  if (!Number.isFinite(imp)) return Math.min(MEMORY_IMPORTANCE_MAX, amount)
  return Math.min(MEMORY_IMPORTANCE_MAX, imp + amount)
}