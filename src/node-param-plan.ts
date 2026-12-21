// node-param-plan.ts — 参数行的单一规划处（票 05）：定义 → 有序行 → 控件 props
// 壳不认识任何具体业务节点：label/help/showWhen 全从 def 的 meta 读，缺字段自然回落
// 控件分派与传参复用 core-registry 的 planWidgetControl/controlProps，不在本文件另算一遍
import { planWidgetControl, controlProps } from './core-registry.ts'
import type { WidgetControlPlan } from './core-registry.ts'
import { evalParamExpressionWith } from './core-expr-eval.ts'

export interface ShowWhen { key: string; equals: unknown }

export interface ParamRow {
  key: string
  label: string
  help: string
  widget: unknown
  controlKind: string | null
  tempComponent?: unknown
  props: Record<string, unknown>
  visible: boolean
  required: boolean
  /** Houdini `bind` / `bindhandle`：参数绑定目标，原样透传给执行层；不进控件 props */
  bind?: string
  /** C02 参数元数据 `group`：参数分组名（空/缺省 = 无分组）；不进控件 props */
  group?: string
  /** C02 参数元数据 `expression`：参数级表达式源串（求值走 core-expr-eval；不进控件 props） */
  expression?: string
}

export interface PlanOpts {
  isDisabled?: (key: string) => boolean
  /** 已被线接走的控件名：禁用判定收进规划口，面板不再自己算（候选 5） */
  wiredKeys?: readonly string[]
  fallback?: string
}

// 等值 + 多条件 AND；无规则恒显示。用 Object.is 而非 ==，'0' 不能命中 0
export function isParamVisible(rule: ShowWhen | ShowWhen[] | undefined, values: Record<string, unknown>): boolean {
  if (!rule) return true
  const rules = Array.isArray(rule) ? rule : [rule]
  return rules.every((r) => !!r && typeof r.key === 'string' && Object.is(values?.[r.key], r.equals))
}

// Houdini `disablewhen`：条件禁用。规则形状与 showWhen 相同（{key,equals} 或数组，AND），
// 命中即返回 true（禁用）。与 showWhen 的区别：disablewhen 禁用但参数仍显示，showWhen 隐藏。
// 用 Object.is 严格相等，与 isParamVisible 同一口径（'0' 不命中 0）。
export function isParamDisabled(rule: ShowWhen | ShowWhen[] | undefined, values: Record<string, unknown>): boolean {
  if (!rule) return false
  const rules = Array.isArray(rule) ? rule : [rule]
  return rules.every((r) => !!r && typeof r.key === 'string' && Object.is(values?.[r.key], r.equals))
}

// widget 是 [head, meta] 元组：head 是选项数组或类型串，meta 里带 widget_type/default/候选等
function partsOfWidget(widget: unknown): { head: unknown; meta: Record<string, any> } {
  if (Array.isArray(widget)) {
    const second = widget[1]
    const meta = (second && typeof second === 'object' && !Array.isArray(second)) ? second as Record<string, any> : {}
    return { head: widget[0], meta }
  }
  return { head: widget, meta: {} }
}

// 元信息只走行上的 label/help/visible，绝不带进控件 props（否则下拉会多一个 help 属性）
export function planParamRows(def: any, values: Record<string, unknown> = {}, opts: PlanOpts = {}): ParamRow[] {
  if (!def || typeof def !== 'object') return []
  const order = def.input_order
  if (!order || typeof order !== 'object') return []
  const rows: ParamRow[] = []
  const push = (name: string, widget: unknown, required: boolean): void => {
    if (typeof name !== 'string' || !name || name.startsWith('_')) return
    // 声明了顺序却没有定义体 ⇒ 没有可渲染的控件，跳掉（不摆一行空壳）
    if (widget == null) return
    const { head, meta } = partsOfWidget(widget)
    // wiredKeys 优先：给集合就只认集合，isDisabled 作为旧调用方兜底
    const wiredDisabled = opts.wiredKeys ? opts.wiredKeys.includes(name) : !!opts.isDisabled?.(name)
    // Houdini 原生词与本仓既有词并存：hint→help（help 优先不覆盖）、disablewhen→禁用、bind→行字段。
    // 本文件消费的格子全部剥掉，剩下的原样交给注册表，避免污染控件 props。
    const { label: metaLabel, help: metaHelp, hint, showWhen, disablewhen, bind, group: metaGroup, expression: metaExpression, ...cleanMeta } = meta
    const plan: WidgetControlPlan | null = planWidgetControl(head, cleanMeta)
    const label = typeof metaLabel === 'string' && metaLabel ? metaLabel : name
    // help 优先；缺 help 时用 Houdini hint；再缺回落空串
    const helpText = typeof metaHelp === 'string' && metaHelp
      ? metaHelp
      : (typeof hint === 'string' ? hint : '')
    // disablewhen 命中即禁用；与 wiredKeys 叠加，任一命中都禁用
    const disabledByRule = isParamDisabled(disablewhen as ShowWhen | ShowWhen[] | undefined, values || {})
    const disabled = wiredDisabled || disabledByRule
    rows.push({
      key: name,
      label,
      help: helpText,
      widget,
      controlKind: plan ? plan.type : null,
      tempComponent: plan?.component,
      props: plan ? controlProps(plan, {
        value: values?.[name] ?? '',
        label,
        disabled,
        fallback: opts.fallback ?? '#000000',
      }) : {},
      visible: isParamVisible(showWhen as ShowWhen | ShowWhen[] | undefined, values || {}),
      required,
      ...(typeof bind === 'string' && bind ? { bind } : {}),
      ...(typeof metaGroup === 'string' && metaGroup ? { group: metaGroup } : {}),
      ...(typeof metaExpression === 'string' && metaExpression ? { expression: metaExpression } : {}),
    })
  }
  for (const name of (order.required || [])) push(name, def.input?.required?.[name], true)
  for (const name of (order.optional || [])) push(name, def.input?.optional?.[name], false)
  return rows
}

/** 把来源未知的表达式异常统一成可读消息（含参数名，便于定位；不吞错） */
function expressionError(key: string, err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err)
  return new Error(`参数 ${key} 表达式失败: ${msg}`)
}

/**
 * C02 参数级表达式求值：按规划行里的 `expression` 元数据，用 core-expr-eval（受限词法+递归下降，
 * 禁 window/document/process）算出有效参数值；变量只取**同节点**参数（含其它表达式参数的结果），
 * 自引用/循环引用抛错不死循环；`resolveChannel` 提供 `ch('节点/参数')` 跨节点通道。
 * 无表达式参数保持原值不动。
 */
export function applyParamExpressions(
  rows: ParamRow[],
  values: Record<string, unknown>,
  resolveChannel?: (path: string) => number,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(values || {}) }
  const exprRows = new Map<string, ParamRow>()
  for (const r of rows || []) {
    if (r && typeof r.key === 'string' && typeof r.expression === 'string' && r.expression) exprRows.set(r.key, r)
  }
  if (!exprRows.size) return out
  const visiting = new Set<string>()
  const done = new Map<string, number>()
  const evalKey = (key: string): number => {
    if (done.has(key)) return done.get(key) as number
    const row = exprRows.get(key)
    if (!row) return Number(out[key] ?? 0)
    if (visiting.has(key)) throw expressionError(key, new Error(`表达式循环引用: ${key}`))
    visiting.add(key)
    try {
      const num = evalParamExpressionWith(row.expression as string, (name) => {
        if (exprRows.has(name)) return evalKey(name)
        return Number(out[name] ?? 0)
      }, resolveChannel)
      done.set(key, num)
      out[key] = num
      return num
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('参数 ') && err.message.includes('表达式')) throw err
      throw expressionError(key, err)
    } finally {
      visiting.delete(key)
    }
  }
  for (const key of exprRows.keys()) evalKey(key)
  return out
}
