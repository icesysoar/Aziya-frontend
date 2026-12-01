/**
 * capabilities/panel-field.ts — 能力包 panel.fields 的形状与搜索命中判据（零依赖叶子）
 * ============================================================================
 * 为什么单独一片叶子：CapabilityPanel（渲染方）与 RightPanel（参数页外壳）都要问
 * 「这一格搜不搜得中」—— 前者过滤自己渲染的行，后者要靠答案决定空态说哪句话。
 * 判据住两处就等于「同一句搜索，两边各过滤一遍还可能过滤得不一样」（§0 硬规则 2）。
 *
 * 2026-10-16 属性栏 ComfyUI 化随搜索框一起落：ComfyUI 的 searchWidgets 用
 * Fuse.js 模糊匹配 name/label/type/value；我们不做模糊（不引第三方包，项目链上也不允许），
 * 用大小写不敏感子串覆盖同一四个维度里的三个（label/key/当前值）—— 类型维度对用户
 * 没有可读性（搜 'STRING' 不是用户会做的事），如实不做。
 */

export interface PanelField {
  key: string
  label: string
  kind?: string
  options?: unknown[]
  [k: string]: unknown
}

export interface PanelWidgetDefinition {
  type: string
  label?: string
  [k: string]: unknown
}

export function panelFieldsOfWidgets(widgets: Record<string, PanelWidgetDefinition>): PanelField[] {
  return Object.entries(widgets || {}).map(([key, widget]) => ({
    ...widget,
    key,
    label: String(widget.label || key),
    kind: widget.type,
  }))
}

export interface CapPanel {
  title?: string
  fields?: PanelField[]
}

/** 搜索命中：label / key / 当前值，大小写不敏感子串；空 query = 全命中 */
export function panelFieldHit(f: PanelField, values: Record<string, unknown> | undefined, query: string): boolean {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  const cur = String(values?.[f.key] ?? '').toLowerCase()
  return String(f.label).toLowerCase().includes(q)
    || String(f.key).toLowerCase().includes(q)
    || cur.includes(q)
}
