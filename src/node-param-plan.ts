// node-param-plan.ts — 参数行的单一规划处（票 05）：定义 → 有序行 → 控件 props
// 壳不认识任何具体业务节点：label/help/showWhen 全从 def 的 meta 读，缺字段自然回落
// 控件分派与传参复用 core-registry 的 planWidgetControl/controlProps，不在本文件另算一遍
import { planWidgetControl, controlProps } from './core-registry.ts'
import type { WidgetControlPlan } from './core-registry.ts'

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
    const disabled = opts.wiredKeys ? opts.wiredKeys.includes(name) : !!opts.isDisabled?.(name)
    // 剥掉本文件消费的三格，剩下的原样交给注册表
    const { label: metaLabel, help: metaHelp, showWhen, ...cleanMeta } = meta
    const plan: WidgetControlPlan | null = planWidgetControl(head, cleanMeta)
    const label = typeof metaLabel === 'string' && metaLabel ? metaLabel : name
    rows.push({
      key: name,
      label,
      help: typeof metaHelp === 'string' ? metaHelp : '',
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
    })
  }
  for (const name of (order.required || [])) push(name, def.input?.required?.[name], true)
  for (const name of (order.optional || [])) push(name, def.input?.optional?.[name], false)
  return rows
}
