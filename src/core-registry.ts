/* ui/registry.ts — 全仓 UI 控件类型的**唯一注册表**（建，补齐）；用户 2026-10-18 原话：「弄个 UI 注册机制，然后只能在注册里面引用；如果引用的类型；对新功能不支持的时候就可以改进那个文件，后续那个 UI 类型就全面支持该类型的」；2026-10-21 裁定「所有节点的参数样式全部规范化」后，这里从 5 型扩到**全部参数型**；并加了两张表：· `UI_ALIASES` —— 同一个角色长出过的历史名字（multiline / int / bool / combo …）一律折到一型；· `planWidgetControl` / `controlProps` —— 三处渲染（画布 / 属性栏 / 各板）共用的**分派与传参**；三条规矩（都有闸，`ui-registry.test.ts` + `ui:check`）：① 板块与画布都只能从这张表取件，不许直接 import `ui/controls/*`；② 某一型不支持你要的功能 ⇒ **改它那个文件 + 这里的 `props` 契约**，改完所有引用自动跟上；③ 新增一型必须在这里登记，且必须带一条屏上判据（`spec.lock`）；新增一个 `widget_type` 词也必须进 `UI_ALIASES` 或 `canvasWidget`，否则 `ui:check` 红；版面（宽高、摆在哪一行）仍归各板，只有**控件本体**归这里 —— 两者混在一起就是旧病 */
// @spec-version: 1 — 这一层的破坏性改动要升号；号的本体在 src/scripts/token-coverage.ts 的 SPEC_LEDGER（两边不一致即红）
import type { Component } from 'vue'
import { UI_ALIASES, UI_TYPE_IDS, uiTypeOf, type UiType } from './ui-types.ts'
// 临时控件注册表（第三方版本）：官方词表未命中时查这里 —— 机制见 node-widget-temp.ts 头注
import { lookupTempWidget } from './node-widget-temp.ts'
export { UI_ALIASES, UI_TYPE_IDS, uiTypeOf }
export type { UiType }

import { AnSelect } from './node-select.ts'
import { ProviderModelSelect } from '../node-packages/llm/core/llm-model-select.ts'
import { AnNumberStepper } from './node-number.ts'
import { AnSlider } from './node-slider.ts'
import { AnToggle } from './node-toggle.ts'
import { AnTextInput } from './node-text-input.ts'
import { AnTextarea } from './node-text-area.ts'
import { AnColor } from './node-color-picker.ts'
import { AnFile } from './core-file-picker.ts'
import { AnSearch } from '../node-packages/tool/core/tool-searchbar.ts'
import { VaultSelect } from '../node-packages/kb/core/kb-vault-select.ts'
import { AnStructList } from './node-struct-list.ts'
import { AnExpression } from './node-expression.ts'
import { AnColor4 } from './node-color4-picker.ts'
import { AnButton } from './node-button.ts'
import { AnSeparator } from './node-separator.ts'
import { AnDirectory } from './core-directory-picker.ts'
import { AnRamp } from './node-ramp.ts'
export interface UiTypeSpec {
  id: UiType
  /** 给人读的型名（报错与文档用，不参与匹配） */
  label: string
  /** 唯一实现。板块与渲染器都从这里取，谁都不许自己 import 具体文件 */
  component: Component
  /** 属性契约：这一型公开吃什么。要加功能就**改这里 + 改那个组件** */
  props: string[]
  /** 画它的 CSS 选择器前缀 —— 形状只在那一处，本表只指路 */
  skin: string[]
  /** 对应的画布 widget 类型（`canvasWidget` 只作自描述，分派真值在 UI_ALIASES） */
  canvasWidget?: string[]
  /** 这一型的锁文件名（没有锁的型 = 没人能证明它还在工作，闸会红） */
  lock: string
  /** 一句话：这一型与相邻那一型的分工，防止又长出第五种"选一个值" */
  note?: string
}

export const UI_TYPES: Record<UiType, UiTypeSpec> = {
  text: {
    id: 'text',
    label: '单行文本',
    component: AnTextInput,
    props: ['modelValue', 'disabled', 'placeholder', 'datalist'],
    skin: ['.alpha-widget--text'],
    canvasWidget: ['text', 'auto', 'string'],
    lock: 'widget-skin',
    note: '`datalist` 非空 = 可自由输入 + 候选提示（原 allow_custom 那一档）；多行用 textarea。',
  },
  textarea: {
    id: 'textarea',
    label: '多行可拉伸文本',
    component: AnTextarea,
    props: ['modelValue', 'disabled', 'rows', 'placeholder'],
    skin: ['.alpha-widget--textarea'],
    canvasWidget: ['textarea', 'multiline', 'area', 'code'],
    lock: 'widget-skin',
    note: '尺寸/可拉伸/右下把手只在 `.alpha-widget--textarea` 一处（用户 2026-10-21：拉宽拉高与把手都必须同形）。',
  },
  select: {
    id: 'select',
    label: '下拉（只选不填）',
    component: AnSelect,
    props: ['modelValue', 'options', 'disabled', 'placeholder', 'searchPlaceholder', 'multiple'],
    skin: ['.an-select', '.alpha-select-pop'],
    canvasWidget: ['combo'],
    lock: 'select-menu-comfy-form',
    note: '值必须来自名单。要"能自由输入"用 model-select；名单 >4 才给搜索行（照参照物 contextMenuFilter.ts:22）。',
  },
  'multi-select': {
    id: 'multi-select',
    label: '多选集合（N 选多）',
    // 唯一实现就是 AnSelect 的多选档 —— 同一份弹层/搜索/皮肤，不另起炉灶
    component: AnSelect,
    props: ['modelValue', 'options', 'disabled', 'placeholder', 'searchPlaceholder', 'multiple'],
    skin: ['.an-select', '.alpha-select-pop'],
    canvasWidget: ['multiselect', 'tags'],
    lock: 'select-menu-comfy-form',
    note: '值是数组；工具白名单/技能引用/项目作用域这类集合槽位用它。与 select 共用实现，差别只在 multiple 恒真、值恒为数组。',
  },
  'struct-list': {
    id: 'struct-list',
    label: '结构化列表（每行多字段）',
    component: AnStructList,
    props: ['modelValue', 'fields', 'disabled'],
    skin: ['.an-struct-list'],
    canvasWidget: [],
    lock: 'agent-control-types',
    note: '数组里每格是一条记录（MCP 连接器/模型通道）；字段由 fields 声明，单格控件仍从注册表取，颜色尺寸全取壳 token。',
  },
  'model-select': {
    id: 'model-select',
    label: '下拉（可自定义值）',
    component: ProviderModelSelect,
    props: ['modelValue', 'disabled', 'mode', 'options'],
    skin: ['.provider-model-select', '.alpha-select-pop'],
    canvasWidget: [],
    lock: 'select-menu-comfy-form',
    note: '与 select 共用同一份弹层 markup；差别只在触发器写的是**值本身**（可名单外），弹层顶上那枚筛的是**候选**。',
  },
  number: {
    id: 'number',
    label: '数值步进器',
    component: AnNumberStepper,
    props: ['modelValue', 'min', 'max', 'step', 'label', 'disabled', 'nodeColor'],
    skin: ['.an-number-step'],
    canvasWidget: ['int', 'float', 'number', 'slider'],
    lock: 'comfyui-nodes-mirror',
    note: 'int/float/slider 全是这一型（2026-10-16 统一令）；边界只在 min+max 都声明时才夹，不按字段名猜。',
  },
  slider: {
    id: 'slider',
    label: '实色块滑块（画布已并入数值步进器）',
    component: AnSlider,
    props: ['modelValue', 'min', 'max', 'step', 'label', 'disabled', 'nodeColor'],
    skin: ['.an-slider-block'],
    canvasWidget: [],
    lock: 'node-menu-unify',
    note: '2026-10-16 起画布与属性栏一律 number；这一型只保留给"拖动才是语义"的专门宿主（本仓当前零消费，皮肤留作备查）。',
  },
  toggle: {
    id: 'toggle',
    label: '开关',
    component: AnToggle,
    props: ['modelValue', 'disabled'],
    skin: ['.an-toggle'],
    canvasWidget: ['bool', 'boolean', 'toggle'],
    lock: 'widget-skin',
    note: "值是串 'true'/'false'（widgetValues 是一袋字符串），不是布尔。",
  },
  color: {
    id: 'color',
    label: '取色块',
    component: AnColor,
    props: ['modelValue', 'disabled', 'fallback'],
    skin: ['.alpha-widget--color'],
    canvasWidget: ['color'],
    lock: 'widget-skin',
    note: '值 = #RRGGBB 字符串；空值的显示色由宿主的 fallback 给（画布 #2D9089 / 属性栏 #000000）。',
  },
  file: {
    id: 'file',
    label: '文件选择',
    component: AnFile,
    props: ['modelValue', 'disabled'],
    skin: ['.alpha-widget--file', '.alpha-file-name'],
    canvasWidget: ['file'],
    lock: 'widget-skin',
    note: '写回的是**文件名**不是路径（widgetValues 是字符串袋，执行器按名字找文件）。',
  },
  'vault-select': {
    id: 'vault-select',
    label: '仓库选择（候选来自仓库清单，末项可浏览目录）',
    component: VaultSelect,
    props: ['modelValue', 'disabled', 'pickTitle', 'multiple'],
    skin: ['.vault-select', '.an-select', '.alpha-select-pop'],
    canvasWidget: [],
    lock: 'select-menu-comfy-form',
    note: '值是**路径串**（多仓换行分隔）。候选来自 GET /api/knowledge/vaults；末项「浏览文件夹」走系统框，'
      + '选完自动登记进同一份 kb-vaults.json —— 知识库那边同时多一条，不是两个通道各记一份。',
  },
  expression: {
    id: 'expression',
    label: '表达式',
    component: AnExpression,
    props: ['modelValue', 'disabled', 'placeholder', 'label'],
    skin: ['.alpha-widget--expression'],
    canvasWidget: ['expression', 'expr'],
    lock: 'param-types-c01',
    note: '值 = 表达式源串；求值走 core-expr-eval（受限词法+递归下降），禁访问 window/document/process。',
  },
  color4: {
    id: 'color4',
    label: '取色块（RGBA）',
    component: AnColor4,
    props: ['modelValue', 'disabled', 'fallback', 'label'],
    skin: ['.alpha-widget--color4', '.alpha-color4-rgb', '.alpha-color4-alpha'],
    canvasWidget: ['color4', 'rgba'],
    lock: 'param-types-c01',
    note: '值 = #RRGGBBAA 8 位十六进制；RGB 取色器 + 透明度 0..1 两件，空值显示 fallback。',
  },
  button: {
    id: 'button',
    label: '按钮动作',
    component: AnButton,
    props: ['label', 'disabled', 'action', 'modelValue'],
    skin: ['.alpha-widget--button'],
    canvasWidget: ['button'],
    lock: 'param-types-c01',
    note: '纯动作参数，不存值；点击发 click({action})，画布侧广播 aziya:node-widget-button。',
  },
  separator: {
    id: 'separator',
    label: '参数分组分隔线',
    component: AnSeparator,
    props: ['label', 'modelValue', 'disabled'],
    skin: ['.alpha-widget--separator'],
    canvasWidget: ['separator'],
    lock: 'param-types-c01',
    note: '纯排版，无值；meta.text 作分组名。',
  },
  directory: {
    id: 'directory',
    label: '目录选择',
    component: AnDirectory,
    props: ['modelValue', 'disabled', 'title'],
    skin: ['.alpha-widget--directory', '.alpha-directory-name'],
    canvasWidget: ['directory'],
    lock: 'param-types-c01',
    note: '值 = 目录绝对路径；系统框走 window.electron.pickDirectory，无桌面壳点了不写值。',
  },
  ramp: {
    id: 'ramp',
    label: '渐变（ramp 打点插值）',
    component: AnRamp,
    props: ['modelValue', 'disabled', 'label'],
    skin: ['.an-ramp'],
    canvasWidget: [],
    lock: 'ramp-widget',
    note: '票10E 能力补齐（仓内暂零消费方）。值 = Houdini RGB ramp 同款扁平浮点串 n,pos,r,g,b,...；'
      + '点条加点（线性插值色）/拖锚点移位/双击删锚点（≥2 守门）；alpha ramp 后补。',
  },
  search: {
    id: 'search',
    label: '搜索栏',
    component: AnSearch,
    props: ['modelValue', 'placeholder', 'disabled', 'clearable', 'ariaLabel'],
    skin: ['.alpha-select-pop__search', '.alpha-select-pop__search-input'],
    canvasWidget: [],
    lock: 'ui-search',
    note: '不是节点参数型，是**宿主屏上**那一枚搜索框的唯一实现（用户 2026-10-21：全仓搜索栏统一成"选模型"上面那一种）。'
      + '放大镜前缀 + 输入 + × 清除三件都只在这一处；宿主只许定宽，不许再各写一份 markup 或压高度。',
  },
}

/** 取件。板块写 `controlOf('select')`，永远不写具体组件名 —— 这是"只能从注册里引用"的那一句 */
export function controlOf(id: UiType): Component {
  const spec = UI_TYPES[id]
  if (!spec) throw new Error(`UI 类型 ${id} 没注册（可用的：${Object.keys(UI_TYPES).join(' / ')}）`)
  return spec.component
}

/** 画布渲染器用：某个 widgetType 该落哪一型。找不到交 null，由渲染器自己决定怎么降级 */
export function typeOfWidget(widgetType: string): UiTypeSpec | null {
  const id = uiTypeOf(widgetType)
  if (id) return UI_TYPES[id]
  // 词表兜底：只在 UI_TYPES 的 canvasWidget 里声明过、但词表漏登记的词（新加的型应立即补词表）
  for (const spec of Object.values(UI_TYPES)) {
    if (spec.canvasWidget?.includes(String(widgetType || '').trim())) return spec
  }
  return null
}

/** 三处渲染共用的分派结果：哪一型 + 那一型要吃的额外参数 */
export interface WidgetControlPlan {
  /** '__temp' = 包临时注册的第三方控件（本体在 component，官方词表未命中才走这） */
  type: UiType | '__temp'
  /** 临时控件本体（type==='__temp' 时必有）；官方型恒空 —— 本体归 controlOf */
  component?: Component
  /** true = 第三方临时注册件（升级候选，见 node-widget-temp.ts） */
  temp?: boolean
  /** 临时控件显式契约属性；官方型继续使用下方具名字段 */
  props?: Record<string, unknown>
  options?: unknown[]
  /** multi-select：恒真（多选是这一型的语义，不是调用方的一个开关） */
  multiple?: boolean
  /** struct-list：列结构 [{key,label,kind,options?}]，单格控件据此从注册表取 */
  fields?: unknown[]
  /** model-select：拉哪一档候选（model / provider / llm-model …） */
  mode?: string
  /** text：可自由输入时的候选提示 */
  datalist?: string[]
  min?: number
  max?: number
  step?: number
  /** 票10C：number 精度覆盖（小数位；缺省按 step 推位）与软范围（只约束拖拽，手输可超） */
  precision?: number
  softMin?: number
  softMax?: number
  rows?: number
  /** C01：控件自身携带的静态契约（来自 meta，不是 meta 本体） */
  placeholder?: string
  title?: string
  action?: string
  text?: string
  fallback?: string
}

export const TEMP_WIDGET_PROP_KEYS = [
  'options', 'min', 'max', 'step', 'rows', 'datalist', 'mode', 'placeholder',
  'searchPlaceholder', 'multiple', 'label', 'nodeColor', 'fallback',
] as const

function tempWidgetProps(meta: Record<string, any>): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const key of TEMP_WIDGET_PROP_KEYS) {
    if (meta[key] !== undefined) props[key] = meta[key]
  }
  for (const key of ['min', 'max', 'step', 'rows'] as const) {
    if (props[key] !== undefined && props[key] !== '') props[key] = Number(props[key])
  }
  if (Array.isArray(props.options)) props.options = [...props.options]
  if (Array.isArray(props.datalist)) props.datalist = props.datalist.map((item) => String(item))
  if (props.mode !== undefined) props.mode = String(props.mode)
  if (props.placeholder !== undefined) props.placeholder = String(props.placeholder)
  return props
}

function declaredTempProps(component: Component | undefined, props: Record<string, unknown>): Record<string, unknown> {
  const declared = (component as { props?: unknown } | undefined)?.props
  if (!declared) return props
  const keys = new Set(Array.isArray(declared) ? declared : Object.keys(declared as Record<string, unknown>))
  return Object.fromEntries(Object.entries(props).filter(([key]) => keys.has(key)))
}

/* 能力包/object_info 的 widget 声明 → 控件分派；`widget[0]` 是选项数组 → 下拉；`meta.widget_type` 说了算；`meta.multiline` 只把默认档改成多行；这一条同时供画布 `createWidget` 与属性栏两处使用 —— 分派只此一处 */
export function planWidgetControl(widget: unknown, meta: Record<string, any> = {}): WidgetControlPlan | null {
  if (Array.isArray(widget)) {
    if (meta.data_source === 'providers') return { type: 'model-select', mode: String(meta.data_source_mode || 'model') }
    // 候选来自应用自己的仓库清单（`GET /api/knowledge/vaults`），末项可浏览目录并登记；与 providers 同一处判定 —— 都是「名单不在 widgets 里，而在接口里」，区别只在拉谁的名单；`data_source_mode:'id'` 那一档交回清单 id 而不是路径（读数只认 id）；⚠ **没给 mode 时返回值必须逐字节是 `{ type: 'vault-select' }`**：`vault-select.test.ts` ①；按 toEqual 精确比这一枚，凭空多一个 `mode` 键会把那条既有断言打红（不是断言错，是我改形状）
    if (meta.data_source === 'kb-vaults') {
      return meta.data_source_mode
        ? { type: 'vault-select', mode: String(meta.data_source_mode) }
        : { type: 'vault-select' }
    }
    const options = widget.map((o) => String(o))
    if (meta.allow_custom) return { type: 'text', datalist: options }
    return { type: 'select', options }
  }
  if (widget === 'COMFY_AUTOGROW_V3') return null
  const kind = String(meta.widget_type || widget || '').trim()
  const plan = planForKind(kind, meta)
  // combo 但契约没给选项（widget[0] 是端口类型串）⇒ 降级单行框，与画布旧行为一致
  if (plan && plan.type === 'select' && !plan.options) plan.type = 'text'
  return plan
}

/* field.kind / widget_type 字符串 → 控件分派（属性栏两处与画布共用同一套边界规则）；2026-11-29 补第三层：官方词表未命中 → 查临时控件注册表（包经 ctx.registerWidget；登记的第三方样式）。临时件走 plan.component 渲染 —— **消费方不许对 plan.type 直接；controlOf**，一律 `plan.component || controlOf(plan.type)`（三处消费方已同批改） */
export function planForKind(kind: string, meta: Record<string, any> = {}): WidgetControlPlan | null {
  if (String(kind || '').trim() === 'none') return null  // 纯端口，不画控件
  const multiline = meta.multiline === true
  const official = uiTypeOf(kind)
  if (!official) {
    // 第三层：临时控件（第三方临时注册，仅供暂时使用；审核后并入官方目录）
    const temp = lookupTempWidget(String(kind || '').trim())
    if (temp) {
      return { type: '__temp', component: temp.component, temp: true, props: tempWidgetProps(meta) }
    }
    // 带包前缀的词一定来自临时控件契约；注册表已清理时降级为只读，不能伪装成官方输入框。
    if (String(kind || '').includes('.')) return null
  }
  const base0 = official || 'text'
  // `multiline` 是历史写法，只把**单行文本**升成多行；其它型（下拉/数值/开关）不受它影响
  const type = multiline && base0 === 'text' ? 'textarea' : base0
  if (!type) return null
  const plan: WidgetControlPlan = { type }
  if (type === 'number') {
    if (meta.min !== undefined && meta.max !== undefined) {
      plan.min = Number(meta.min)
      plan.max = Number(meta.max)
    }
    const k = String(kind).toLowerCase()
    plan.step = meta.step !== undefined ? Number(meta.step) : (k === 'int' || k === 'slider' ? 1 : 0.01)
    // 票10C：软范围必须两端都给（只给一端等于没给，与 min/max 同一判据）；precision 单键即收
    if (meta.softMin !== undefined && meta.softMax !== undefined) {
      plan.softMin = Number(meta.softMin)
      plan.softMax = Number(meta.softMax)
    }
    if (meta.precision !== undefined) plan.precision = Number(meta.precision)
  }
  if (type === 'textarea' && meta.rows !== undefined) plan.rows = Number(meta.rows) || 3
  // C01 五型：只把契约内字段收进 plan（meta 本体不进城）
  if (plan.type === 'expression' && typeof meta.placeholder === 'string') plan.placeholder = meta.placeholder
  if (plan.type === 'directory' && typeof meta.title === 'string') plan.title = meta.title
  if (plan.type === 'button' && typeof meta.action === 'string') plan.action = meta.action
  if (plan.type === 'separator' && typeof meta.text === 'string') plan.text = meta.text
  if (plan.type === 'color4' && typeof meta.fallback === 'string') plan.fallback = meta.fallback
  if (type === 'select' && Array.isArray(meta.options)) plan.options = [...meta.options]
  // 多选集合：候选必须给（不给就退化成空名单的勾选框，等于没配）；multiple 恒真由本型自身决定，不看包侧
  if (type === 'multi-select' && Array.isArray(meta.options)) plan.options = [...meta.options]
  if (type === 'multi-select') plan.multiple = true
  // 结构化列表：fields 是列结构契约，原样透传（宿主声明每列 key/label/kind）
  if (type === 'struct-list' && Array.isArray(meta.fields)) plan.fields = [...meta.fields]
  // 能力包 panel.fields 的 providers 那一档与画布 widget 同一判据：下拉候选来自 provider 清单
  if (plan.type === 'select' && meta.data_source === 'providers') plan.type = 'model-select'
  // 同一档的另一种来源（写的是字符串 widget 而不是候选数组时，也得落到仓库选择器上）
  if (plan.type === 'select' && meta.data_source === 'kb-vaults') plan.type = 'vault-select'
  if (plan.type === 'model-select') plan.mode = String(meta.data_source_mode || meta.mode || 'model')
  // 仓库那一档同样看 `data_source_mode`（缺省不写 = 路径，与 2026-11-01 那版逐字相同）
  if (plan.type === 'vault-select' && meta.data_source_mode) plan.mode = String(meta.data_source_mode)
  return plan
}

/** 控件值 / 禁用 / 标签这些**三处都有**的传参只在这里拼一次，宿主不再各写一份 */
export interface ControlContext {
  value: unknown
  disabled?: boolean
  label?: string
  nodeColor?: string
  placeholder?: string
  rows?: number
  /** color：空值时色块显示什么 */
  fallback?: string
}

export function controlProps(plan: WidgetControlPlan, ctx: ControlContext): Record<string, unknown> {
  if (plan.type === '__temp') {
    const base: Record<string, unknown> = {
      ...(plan.props || {}),
      modelValue: ctx.value == null ? '' : ctx.value,
      disabled: !!ctx.disabled,
    }
    const hostProps: Record<string, unknown> = {
      placeholder: ctx.placeholder,
      rows: ctx.rows,
      label: ctx.label,
      nodeColor: ctx.nodeColor,
      fallback: ctx.fallback,
    }
    for (const [key, value] of Object.entries(hostProps)) {
      if (base[key] === undefined && value !== undefined) base[key] = key === 'rows' ? Number(value) : String(value)
    }
    return declaredTempProps(plan.component, base)
  }
  const base: Record<string, unknown> = {
    modelValue: ctx.value == null ? '' : ctx.value,
    disabled: !!ctx.disabled,
  }
  if (plan.type === 'select') {
    base.options = plan.options || []
    base.placeholder = ctx.placeholder || ((plan.options && plan.options.length) ? '请选择' : '(空选项)')
  }
  if (plan.type === 'multi-select') {
    base.options = plan.options || []
    base.placeholder = ctx.placeholder || ((plan.options && plan.options.length) ? '请选择' : '(空选项)')
    base.multiple = true
    // 值是「一袋」：脏数据（''/字符串/null）归一成数组，绝不把裸串塞给多选件
    const v = ctx.value
    base.modelValue = Array.isArray(v) ? v : (v === undefined || v === null || v === '' ? [] : [v])
  }
  if (plan.type === 'struct-list') {
    base.fields = plan.fields || []
    base.modelValue = Array.isArray(ctx.value) ? ctx.value : []
  }
  if (plan.type === 'model-select') {
    base.mode = plan.mode || 'model'
    if (plan.options) base.options = plan.options
  }
  if (plan.type === 'vault-select' && plan.mode) {
    // 只在契约真写了 `data_source_mode` 时才把这一格传下去：不传 = 组件缺省那档（路径）；与加这一格之前的传参逐字一致（`vault_dir` 那类执行器吃的还是路径）
    base.mode = plan.mode
  }
  if (plan.type === 'number') {
    base.min = plan.min
    base.max = plan.max
    base.step = plan.step == null ? 1 : plan.step
    base.label = ctx.label || 'value'
    base.nodeColor = ctx.nodeColor || ''
    // 票10C：只在契约真写了这三键时才多传——不写就逐字维持旧形状（锁文件闸盯的就是形状）
    if (plan.precision !== undefined) base.precision = plan.precision
    if (plan.softMin !== undefined) base.softMin = plan.softMin
    if (plan.softMax !== undefined) base.softMax = plan.softMax
  }
  if (plan.type === 'textarea') base.rows = ctx.rows == null ? (plan.rows == null ? 3 : plan.rows) : ctx.rows
  if (plan.type === 'text') base.datalist = plan.datalist || []
  if (plan.type === 'text' && ctx.placeholder) base.placeholder = ctx.placeholder
  // C01 五型传参
  if (plan.type === 'expression') {
    base.placeholder = ctx.placeholder || plan.placeholder || '= 表达式'
    if (ctx.label) base.label = ctx.label
  }
  if (plan.type === 'color4') {
    base.fallback = ctx.fallback || plan.fallback || '#000000ff'
    if (ctx.label) base.label = ctx.label
  }
  // 票10E：ramp 无额外 meta 键，值/禁用走 base；标签同名同给（color4 同款）
  if (plan.type === 'ramp') {
    if (ctx.label) base.label = ctx.label
  }
  if (plan.type === 'button') {
    delete base.modelValue
    base.label = ctx.label || '按钮'
    if (plan.action) base.action = plan.action
  }
  if (plan.type === 'separator') {
    delete base.modelValue
    delete base.disabled
    base.label = plan.text || ctx.label || ''
  }
  if (plan.type === 'directory') {
    base.title = plan.title || ctx.placeholder || ''
  }
  if (plan.type === 'color' && ctx.fallback) base.fallback = ctx.fallback
  return base
}
