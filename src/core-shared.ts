/**
 * automation-actions/shared.ts —— 动作域共用的小件（错误取词、清单过滤、结果信封）。
 * 从 routes-automation.ts 原地搬出（§0 硬规则 2：`msg`/`applyListFilter` 各只许一份，
 * routes-automation 与 os-actions 共读这里）；行为逐字未动，判据在引用它们的既有锁里。
 */

/** 动作层的信封形状（routes-automation 自己的约定：{ok, error?, outputs?}） */
export interface AutomationResult {
  ok: boolean
  error?: string
  outputs: Record<string, string>
}

export function msg(e: unknown): string {
  return e && (e as { message?: string }).message ? (e as { message: string }).message : String(e)
}

/**
 * 清单类动作的共用过滤（会话 / 程序 / 窗口三颗本来都是零参数，用户口径：
 * 「每个节点必须界面有真正可以让用户调整的功能参数」⇒ 给它们同一套真旋钮：
 *   filter = 在指定几个字段上做大小写不敏感的子串匹配；limit = 只留前 N 条（0/非数 = 全部）。
 * 为什么共用一件而不是三颗各写一遍：三处语义必须一模一样，否则「filter 到底筛哪些字段」
 * 会变成三份行为差异（§0 硬规则 2）。
 */
export function applyListFilter(rows: any[], filter: unknown, limit: unknown, fields: string[]): any[] {
  const f = String(filter ?? '').trim().toLowerCase()
  let out = Array.isArray(rows) ? rows : []
  if (f) {
    out = out.filter((r: any) => {
      // '*' = 这一行里**任何一个字符串字段**命中就算（窗口那族的字段名由原生驱动给，
      // 写死一份名单迟早和驱动对不上；宁可"宽一点"也不要"筛不出东西"）
      if (fields.includes('*')) {
        return Object.keys(r || {}).some((k) => typeof r[k] === 'string' && r[k].toLowerCase().includes(f))
      }
      return fields.some((k) => String(r?.[k] ?? '').toLowerCase().includes(f))
    })
  }
  const n = Number.parseInt(String(limit ?? '0'), 10)
  if (Number.isFinite(n) && n > 0) out = out.slice(0, n)
  return out
}
