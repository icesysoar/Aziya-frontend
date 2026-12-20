/**
 * reconcile.ts — 对账结论的**结构化契约**（纯函数，无 IO，不碰会话）。
 * ============================================================================
 * 为什么要有这一层：收口不能靠猜语气。对账轮的正文里允许夹任意解释，但**最后一行**必须是
 *
 *   【对账结论】{"outcome":"completed","items":[{"assignmentId":"asg_x","covered":true}]}
 *
 * 宿主只认这一行里的 JSON，且逐字段校验结构（条目数、id 集合、`covered` 必须是布尔）。
 * 「语气像通过了」「说了『全部搞定』」这类自然语言判断在这里一律不算数 —— 拿不到合法结论块
 * 就当「无法判定」，票保持 review，谁也别想靠一句漂亮话把票收掉。
 */

export const RECONCILE_MARKER = '【对账结论】'

export interface ReconcileItem {
  assignmentId: string
  covered: boolean
  /** 缺什么（给人和下一轮重派看）；`covered=true` 时忽略 */
  missing?: string
}

export interface ReconcileConclusion {
  /** 模型自报的总体结论；与逐条判据不一致时按「不可判定」处理（调用方负责） */
  outcome: 'completed' | 'blocked'
  items: ReconcileItem[]
}

export type ReconcileParse =
  | { ok: true; conclusion: ReconcileConclusion }
  | { ok: false; reason: string }

function nonEmpty(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * 从对账轮的正文里取出结论块。`expectedIds` 是这张票应有的指派 id（一个不多、一个不少）。
 * 任何一处不合契约都返回 `{ok:false}`，由调用方决定「不判定、保持 review」。
 */
export function parseReconcileConclusion(text: string, expectedIds: string[]): ReconcileParse {
  const ids = expectedIds.map((x) => nonEmpty(x)).filter(Boolean)
  if (!ids.length) return { ok: false, reason: '这张票没有可对账的指派' }

  // 只认**最后一行**以标记开头的；前面的解释文字（哪怕复述了标记）不算
  const lines = String(text ?? '').split(/\r?\n/)
  let payload = ''
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim()
    if (line.startsWith(RECONCILE_MARKER)) {
      payload = line.slice(RECONCILE_MARKER.length).trim()
      break
    }
  }
  if (!payload) return { ok: false, reason: `没有 ${RECONCILE_MARKER} 结论块` }

  let raw: unknown
  try {
    raw = JSON.parse(payload)
  } catch {
    return { ok: false, reason: '结论块不是合法 JSON（必须一行、不许换行/代码块）' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: '结论块必须是 JSON 对象' }
  }
  const obj = raw as Record<string, unknown>

  const outcome = nonEmpty(obj.outcome)
  if (outcome !== 'completed' && outcome !== 'blocked') {
    return { ok: false, reason: `outcome 只能是 completed / blocked，收到「${outcome || '(空)'}」` }
  }

  const list = obj.items
  if (!Array.isArray(list)) return { ok: false, reason: 'items 必须是数组' }
  if (list.length !== ids.length) {
    return { ok: false, reason: `items 条目数 ${list.length} 与指派数 ${ids.length} 不一致` }
  }

  const seen = new Set<string>()
  const items: ReconcileItem[] = []
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, reason: 'items 里每一项都必须是对象' }
    }
    const it = entry as Record<string, unknown>
    const assignmentId = nonEmpty(it.assignmentId)
    if (!ids.includes(assignmentId)) {
      return { ok: false, reason: `items 里出现了这张票没有的指派：${assignmentId || '(空)'}` }
    }
    if (seen.has(assignmentId)) return { ok: false, reason: `items 里指派重复：${assignmentId}` }
    if (typeof it.covered !== 'boolean') {
      return { ok: false, reason: `指派 ${assignmentId} 的 covered 必须是 true/false（不许用字符串/省略）` }
    }
    seen.add(assignmentId)
    const missing = nonEmpty(it.missing)
    items.push({
      assignmentId,
      covered: it.covered,
      ...(missing ? { missing } : {}),
    })
  }
  const absent = ids.filter((id) => !seen.has(id))
  if (absent.length) return { ok: false, reason: `items 漏了这些指派：${absent.join('、')}` }

  return { ok: true, conclusion: { outcome: outcome as 'completed' | 'blocked', items } }
}
