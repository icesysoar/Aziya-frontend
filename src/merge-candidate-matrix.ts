/**
 * merge-candidate-matrix.ts — B 线收口清单的判据与清单导出。
 *
 * 问题：逐个手挑反例永远有下一对，B 线无法收口。
 * 收口方式：把「用户真实图里出现过、且输出端口签名相同」的动作对**一次判完**，
 * 得出有限清单——当前无一对可合并，即为这一版图的收口结论。
 *
 * 诚实边界：这一簇候选全是危险副作用动作（写文件/打印/抢焦点/按键/点击/移鼠标），
 * 真 cook 会动用户系统，按纪律绝不执行 ⇒ 判据是**可复现的声明契约**
 * （输出签名 + 输入签名 + danger + 族 + 标题），全部来自动作表唯一真相源，不靠猜。
 * 纯计算动作的真 cook 证伪另见 verify-merge-counterexample{,-2,-3}.test.ts。
 */
import { AUTOMATION_ACTIONS } from '../node-packages/automation/core/automation-actions.ts'

/** 用户真实图 ~/.aziya/workflows/*.json 里出现过的 auto.* 动作（扫描日期 2026-12-18） */
export const USER_GRAPH_ACTIONS: string[] = [
  'auto.browser_open', 'auto.dedupe', 'auto.foreach', 'auto.fs_read', 'auto.fs_write',
  'auto.get_date', 'auto.http_request', 'auto.if', 'auto.is_workday', 'auto.json_parse',
  'auto.log_print', 'auto.md_write', 'auto.os_activate_window', 'auto.os_capture',
  'auto.os_click_element', 'auto.os_get_window_state', 'auto.os_launch_app',
  'auto.os_move_mouse', 'auto.os_press_key', 'auto.regex_match', 'auto.schedule',
  'auto.set_var', 'auto.table_append', 'auto.table_clear', 'auto.table_read', 'auto.top_rows',
]

export interface ActionDecl {
  id: string
  label: string
  family: string
  outputs: string[]
  params: string[]
  danger: boolean
}

const DECLS = new Map<string, ActionDecl>()
for (const a of AUTOMATION_ACTIONS as Array<{
  action: string
  label?: string
  family?: string
  outputs?: string[]
  danger?: boolean
  params?: Array<{ name: string }>
}>) {
  DECLS.set(a.action, {
    id: a.action,
    label: String(a.label ?? ''),
    family: String(a.family ?? ''),
    outputs: (a.outputs ?? []).slice(),
    params: (a.params ?? []).map((p) => p.name),
    danger: a.danger === true,
  })
}

export function declOf(id: string): ActionDecl {
  const d = DECLS.get(id)
  if (!d) throw new Error(`动作表里没有 ${id}`)
  return d
}

/** 输出端口签名（排序后拼串）——「表面像」的唯一依据 */
export function outputSignature(d: ActionDecl): string {
  return d.outputs.slice().sort().join('|')
}

/** 输入端口签名（参数名排序拼串） */
export function inputSignature(d: ActionDecl): string {
  return d.params.slice().sort().join('|')
}

/** 旧判据（待证伪）：输出签名相同就算可合并 */
export function looksMergeableByOutput(a: ActionDecl, b: ActionDecl): boolean {
  return outputSignature(a) === outputSignature(b) && a.id !== b.id
}

/**
 * 正确判据：输出 + 输入 + 副作用标记 + 族 + 标题全一致才算可合并。
 * 任一项不同 ⇒ 两颗节点在老图里的端口契约或副作用行为不同，合并会改行为。
 */
export function equivalentByContract(a: ActionDecl, b: ActionDecl): boolean {
  return a.id !== b.id
    && outputSignature(a) === outputSignature(b)
    && inputSignature(a) === inputSignature(b)
    && a.danger === b.danger
    && a.family === b.family
    && a.label === b.label
}

/** 动作表里真实存在的 id（用户图里可能有老图残留类型如 auto.foreach，不在动作表 ⇒ 不进清单） */
export function resolvableIds(ids: string[]): string[] {
  return [...new Set(ids)].filter((id) => DECLS.has(id))
}

/** 给定动作 id 列表，列出所有「输出签名相同」的候选对 */
export function allSameOutputPairs(ids: string[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = []
  const seenIds = resolvableIds(ids)
  for (let i = 0; i < seenIds.length; i++) {
    for (let j = i + 1; j < seenIds.length; j++) {
      if (looksMergeableByOutput(declOf(seenIds[i]), declOf(seenIds[j]))) pairs.push([seenIds[i], seenIds[j]])
    }
  }
  return pairs
}

export interface VerdictRow {
  a: string
  b: string
  mode: 'contract-only'
  /** 对里是否含危险动作——含则绝不真 cook */
  hasDanger: boolean
  reason: string
  mergeable: boolean
}

export interface MergeVerdict {
  pairs: VerdictRow[]
  mergeable: VerdictRow[]
  notMergeable: VerdictRow[]
}

function diffReason(a: ActionDecl, b: ActionDecl): string {
  const parts: string[] = []
  if (inputSignature(a) !== inputSignature(b)) parts.push(`输入口不同(${inputSignature(a) || '空'} vs ${inputSignature(b) || '空'})`)
  if (a.danger !== b.danger) parts.push(`副作用标记不同(${a.danger} vs ${b.danger})`)
  if (a.family !== b.family) parts.push(`族不同(${a.family} vs ${b.family})`)
  if (a.label !== b.label) parts.push(`标题不同(${a.label} vs ${b.label})`)
  return parts.join('；') || '（声明一致，但未真 cook，不判合并）'
}

/** 收口清单：对用户图所有候选对逐一判定 */
export function mergeVerdict(ids: string[]): MergeVerdict {
  const pairs: VerdictRow[] = allSameOutputPairs(ids).map(([a, b]) => {
    const da = declOf(a)
    const db = declOf(b)
    return {
      a, b,
      mode: 'contract-only' as const,
      hasDanger: da.danger || db.danger,
      reason: diffReason(da, db),
      mergeable: equivalentByContract(da, db),
    }
  })
  return {
    pairs,
    mergeable: pairs.filter((r) => r.mergeable),
    notMergeable: pairs.filter((r) => !r.mergeable),
  }
}

/** 导出可复现清单文本（供证据落盘，不靠自述） */
export function renderVerdict(v: MergeVerdict): string {
  const lines = [
    '# B 线收口清单 · 用户真实图端口签名相同的候选对',
    `候选对总数=${v.pairs.length}  可合并=${v.mergeable.length}  不可合并=${v.notMergeable.length}`,
    '判据：输出签名 + 输入签名 + danger + 族 + 标题；危险动作不真 cook（会动用户系统），标 contract-only。',
    '',
  ]
  for (const r of v.pairs) lines.push(`[${r.mergeable ? 'MERGE' : 'NO'}] ${r.a} <> ${r.b} (${r.mode}, danger=${r.hasDanger}) :: ${r.reason}`)
  return lines.join('\n')
}
