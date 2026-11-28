/**
 * soft-fail.ts —— 「这颗失败了，但按 on_error=ignore 让整图继续」的唯一记号（一处定义）
 * 为什么要单立这一处：执行器把错误串留在出口里是给画布那一格看的（既有契约，
 * `automation-executors.test.ts` ⑥ 钉着），可"它到底算不算成功"必须由运行面记账。
 * 两头没有同一个记号时的读数就是实测到的那一幕：结尾印「成功 17/17」，
 * 而其中两颗的出口其实写着 `error: …` —— 把没做成说成做成，与宪法 §1.6 相反。
 */
export const SOFT_FAIL_KEY = '__softFail'

export interface SoftFailure {
  nodeId: string
  nodeType: string
  error: string
}

/** 从执行器出口里取走那个记号（就地摘掉 ⇒ 它不是数据，不许当一格产出流进下游） */
export function takeSoftFail(out: Record<string, unknown> | null | undefined, nodeId: string, nodeType: string): SoftFailure | null {
  if (!out || typeof out !== 'object') return null
  const raw = out[SOFT_FAIL_KEY]
  if (raw === undefined || raw === null || raw === '') return null
  delete out[SOFT_FAIL_KEY]
  return { nodeId, nodeType, error: String(raw) }
}

/** 摘要那一行怎么交代这些颗（没有就一句话都不说，别造噪音） */
export function softFailSummaryLine(fails: SoftFailure[]): string {
  if (!fails.length) return ''
  return `[Engine] ⚠ 另有 ${fails.length} 颗按「出错继续」跳过（不算成功）：${fails.map((f) => `${f.nodeId} → ${f.error}`).join(' ｜ ')}`.slice(0, 900)
}
