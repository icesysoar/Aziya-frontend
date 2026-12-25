// node-param-plan.ts — 参数行的单一规划处（票 05）：定义 → 有序行 → 控件 props
// 壳不认识任何具体业务节点：label/help/showWhen 全从 def 的 meta 读，缺字段自然回落
// 控件分派与传参复用 core-registry 的 planWidgetControl/controlProps，不在本文件另算一遍
import { planWidgetControl, controlProps } from './core-registry.ts'
import type { WidgetControlPlan } from './core-registry.ts'
import { multiparmCountOf } from './houdini-parameter-layout.ts'
export { applyParamExpressions } from './node-param-expression.ts'
export type { ParamExpressionRow } from './node-param-expression.ts'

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
  /** Houdini 21 参数界面树：folder / folderType / folderGroup / joinnext / nolabel（不进控件 props） */
  folder?: string
  folderType?: 'collapsible' | 'simple' | 'tabs' | 'radiobuttons' | 'importblock' | 'multiparm'
  folderGroup?: string
  joinnext?: boolean
  nolabel?: boolean
  /** Houdini Multiparm Block 模板行：folder = 所属重复组路径，count = 当前份数（values 里存的份数，缺省 1） */
  multiparm?: { folder: string; count: number }
  /** G6 参数声明附加行为：menu / options / callback / autoscope（原样保留，不进控件 props） */
  parmActions?: Record<string, unknown>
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
    const {
      label: metaLabel, help: metaHelp, hint, showWhen, disablewhen, bind,
      group: metaGroup, expression: metaExpression,
      folder: metaFolder, folderType: metaFolderType, folderGroup: metaFolderGroup,
      joinnext: metaJoinnext, nolabel: metaNolabel, multiparm: metaMultiparm,
      menu: metaMenu, callback: metaCallback, autoscope: metaAutoscope,
      ...cleanMeta
    } = meta
    // options 仍留给控件（select 自带候选），只旁路读一份进 parmActions 供菜单声明判定
    const metaOptions = meta.options
    // G6 参数声明附加行为（menu / options / callback / autoscope）：原样挂到行上交给
    // HoudiniParamEditor 按 node-parm-actions 统一求值；menu/callback/autoscope 不进控件 props
    // （options 保留给 select 控件自带的候选，故不剥 cleanMeta 的 options）
    const parmActions: Record<string, unknown> = {}
    if (metaMenu !== undefined) parmActions.menu = metaMenu
    if (metaOptions !== undefined) parmActions.options = metaOptions
    if (metaCallback !== undefined) parmActions.callback = metaCallback
    if (metaAutoscope !== undefined) parmActions.autoscope = metaAutoscope
    const plan: WidgetControlPlan | null = planWidgetControl(head, cleanMeta)
    const label = typeof metaLabel === 'string' && metaLabel ? metaLabel : name
    // help 优先；缺 help 时用 Houdini hint；再缺回落空串
    const helpText = typeof metaHelp === 'string' && metaHelp
      ? metaHelp
      : (typeof hint === 'string' ? hint : '')
    // disablewhen 命中即禁用；与 wiredKeys 叠加，任一命中都禁用
    const disabledByRule = isParamDisabled(disablewhen as ShowWhen | ShowWhen[] | undefined, values || {})
    const disabled = wiredDisabled || disabledByRule
    // Houdini Multiparm Block：folderType==='multiparm'（或 meta.multiparm 显式声明）的行是重复组模板，
    // 份数从 values 读（与布局器同一口径 multiparmCountOf），编辑器加/删一份只需写回份数键
    const mpFolder = typeof metaFolder === 'string' ? metaFolder.trim().replace(/^\/+|\/+$/g, '') : ''
    const mpTemplate = metaFolderType === 'multiparm' || metaMultiparm === true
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
      ...(typeof metaFolder === 'string' && metaFolder ? { folder: metaFolder } : {}),
      ...(typeof metaFolderType === 'string' && metaFolderType ? { folderType: metaFolderType as ParamRow['folderType'] } : {}),
      ...(typeof metaFolderGroup === 'string' && metaFolderGroup ? { folderGroup: metaFolderGroup } : {}),
      ...(metaJoinnext ? { joinnext: true } : {}),
      ...(metaNolabel ? { nolabel: true } : {}),
      ...(mpTemplate && mpFolder ? { multiparm: { folder: mpFolder, count: multiparmCountOf(mpFolder, values || {}) } } : {}),
      ...(Object.keys(parmActions).length ? { parmActions } : {}),
    })
  }
  for (const name of (order.required || [])) push(name, def.input?.required?.[name], true)
  for (const name of (order.optional || [])) push(name, def.input?.optional?.[name], false)
  return rows
}

