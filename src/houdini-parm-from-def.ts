/**
 * houdini-parm-from-def.ts — object_info 定义 → HoudiniParm[] 的唯一归一（纯函数）
 * ============================================================================
 * 右侧属性栏 / 感叹号节点页 / 应用模式面板三处要吃同一棵参数树：
 *  - 定义里的声明（label/help/hint/group/folder/folderType/folderGroup/joinnext/nolabel/
 *    disablewhen/showWhen/menu/options/callback/autoscope/widget_type）由 planParamRows 读；
 *  - 这里只把它翻成 HoudiniParm（壳渲染器认的形状），不再另算一遍排版或控件。
 * 排版几何与覆盖层（data.parmInterface）分别由 houdini-parameter-layout / houdini-parm-interface 管。
 */
import type { HoudiniParm } from './houdini-parameter-layout.ts'
import { planParamRows } from './node-param-plan.ts'
import { normalizeSpareParams, spareParmRowOf } from './houdini-parm-toolbar.ts'

export interface NodeDefParmOpts {
  values?: Record<string, unknown>
  isWired?: (key: string) => boolean
  takeoverOf?: (key: string) => { driven?: boolean; label?: string } | null
  spareParams?: unknown
  variants?: readonly { id: string; name: string }[]
  variantCurrent?: string
  fallback?: string
}

/** widget 默认值：meta.default 优先；选项数组（无 widget_type 的原装 object_info）取首项 */
export function defaultOfWidget(widget: unknown): unknown {
  if (!Array.isArray(widget)) return undefined
  const meta = (widget[1] && typeof widget[1] === 'object' ? widget[1] : {}) as Record<string, any>
  if (meta.default !== undefined) return meta.default
  if (Array.isArray(widget[0]) && meta.widget_type === undefined) return widget[0][0]
  return undefined
}

export function houdiniParmsOfNodeDef(def: any, opts: NodeDefParmOpts = {}): HoudiniParm[] {
  const values = opts.values || {}
  const out: HoudiniParm[] = []
  const variants = opts.variants || []
  if (variants.length) {
    const current = opts.variantCurrent || ''
    out.push({
      key: '__variant__', label: '变体模板', value: current, control: 'select',
      props: {
        modelValue: current, label: '变体模板',
        options: [{ label: '自定义', value: '' }, ...variants.map((v) => ({ label: v.name, value: v.id }))],
      },
    })
  }
  if (!def) return out
  const rows = planParamRows(def, values, { fallback: opts.fallback })
  for (const row of rows) {
    if (!row.visible) continue
    const meta = (Array.isArray(row.widget) ? row.widget[1] : null) || {}
    if ((meta as { widget_type?: unknown }).widget_type === 'none') continue
    if (Array.isArray(row.widget) && row.widget[0] === 'COMFY_AUTOGROW_V3') continue
    const wired = !!opts.isWired?.(row.key)
    const takeover = opts.takeoverOf?.(row.key) || null
    const dft = defaultOfWidget(row.widget)
    out.push({
      key: row.key,
      label: row.label + (row.required ? ' *' : ''),
      help: row.help || undefined,
      value: values[row.key],
      defaultValue: dft,
      control: row.controlKind || undefined,
      tempComponent: row.tempComponent,
      props: row.props,
      folder: row.folder || row.group || '',
      folderType: row.folderType,
      folderGroup: row.folderGroup,
      joinnext: !!row.joinnext,
      nolabel: !!row.nolabel,
      // 已接线 / 子图接管（外部供值）都令该行禁用 —— 与旧配置表单的 takeover 判据同一处
      disablewhen: wired || !!takeover?.driven,
      wired,
      resettable: dft !== undefined,
      parmActions: row.parmActions,
    })
  }
  for (const sp of normalizeSpareParams(opts.spareParams)) out.push(spareParmRowOf(sp, values) as HoudiniParm)
  return out
}
