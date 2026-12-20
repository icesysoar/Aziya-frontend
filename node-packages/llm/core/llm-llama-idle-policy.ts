/**
 * llama-idle-policy.ts — 「本地模型空闲多久就自己放掉显存」这一格的唯一口径
 * ============================================================================
 * 用户 2026-10-23 的裁定原话：「使用的时候它才加载；加载完后，比如 1 分钟或者 5 分钟，
 * 它就自动卸载掉（可以设置个时间，指定多少分钟后卸载）—— 而不是一开启就给我运行起来，
 * 导致我电脑卡得要死。」
 * 机制不自己造：盘上那颗 `llama-server.exe`（build 10488）原生带
 * `--sleep-idle-seconds SECONDS`（空闲若干秒后进入睡眠 = 把权重换出显存）。
 * 所以我们只负责**把这一格翻成那个旗标**，不当计时器、不写看门狗 —— 进程自己放。
 * 语义：`0` = 不睡眠（载上就一直占着，老行为）；`-1`/NaN/读不到 = 用默认值。
 */

/** 默认两分钟：够跑完一轮工具回环，又不会让他合上笔记本之后卡一晚上 */
export const LLAMA_IDLE_DEFAULT_MINUTES = 2
export const LLAMA_IDLE_MIN_MINUTES = 0
export const LLAMA_IDLE_MAX_MINUTES = 240

/** 把界面上填的那一格（字符串/数字都收）折成秒；越界夹回来，读不到用默认。 */
export function llamaIdleSeconds(raw: unknown): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return LLAMA_IDLE_DEFAULT_MINUTES * 60
  const n = Number(raw)
  if (!Number.isFinite(n)) return LLAMA_IDLE_DEFAULT_MINUTES * 60
  const min = Math.min(LLAMA_IDLE_MAX_MINUTES, Math.max(LLAMA_IDLE_MIN_MINUTES, Math.trunc(n)))
  return min * 60
}

/** 该不该把旗标传下去：0/没给 表示"就一直占着"，那时**不许**传旗标（传 0 会被对端当非法值） */
export function llamaIdleArg(seconds: number | undefined): string[] {
  const s = Math.trunc(Number(seconds) || 0)
  return s > 0 ? ['--sleep-idle-seconds', String(s)] : []
}
