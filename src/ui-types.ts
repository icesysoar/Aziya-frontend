/**
 * ui/ui-types.ts — UI 控件类型的**词表**（零依赖叶子）
 * ============================================================================
 * 为什么不和 registry.ts 同住：门脚本 `ui:check` 要扫全仓 `widget_type` / panel `kind` 并查表，
 * 它不能为了查一个词就加载 Vue 与全部控件。加词时先问：是不是已有某一型的另一个叫法？
 * 是就登记 UI_ALIASES；不是才去 registry.ts 新建一型（并在 UI_TYPE_IDS 里登记）。
 */

export type UiType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'slider'
  | 'select'
  | 'model-select'
  | 'toggle'
  | 'color'
  | 'file'
  | 'search'
  | 'vault-select'
  | 'multi-select'
  | 'struct-list'
  | 'expression'
  | 'color4'
  | 'button'
  | 'separator'
  | 'directory'
  | 'ramp'

export const UI_TYPE_IDS: readonly UiType[] = [
  'text', 'textarea', 'number', 'slider', 'select', 'model-select', 'toggle', 'color', 'file', 'search', 'vault-select',
  'multi-select', 'struct-list', 'expression', 'color4', 'button', 'separator', 'directory', 'ramp',
]

/**
 * 历史别名 → 唯一一型（**只此一份**）。
 * 本仓的"多版本"就是从"只多一个名字"开始的：multiline / int / bool / combo 这些词
 * 都曾各自长出一份控件，现在一律折到同一型、同一件实现。
 */
export const UI_ALIASES: Record<string, UiType> = {
  string: 'text',
  auto: 'text',
  text: 'text',
  int: 'number',
  float: 'number',
  number: 'number',
  slider: 'number', // 2026-10-16 统一令：画布/属性栏的滑块一律让步进器
  multiline: 'textarea',
  textarea: 'textarea',
  area: 'textarea',
  code: 'textarea',
  bool: 'toggle',
  boolean: 'toggle',
  toggle: 'toggle',
  combo: 'select',
  select: 'select',
  // Agent 通用槽位的多值集合：工具白名单 / 技能引用 / 项目作用域都是 N 选多，
  // 逗号拼串会丢结构也没法校验，一律落这一型（AnSelect 本就支持 multiple，取它做唯一实现）
  multiselect: 'multi-select',
  multi_select: 'multi-select',
  tags: 'multi-select',
  'multi-select': 'multi-select',
  // 结构化列表：MCP 连接器 / 自定义模型通道这类「每行多字段」的数组
  structlist: 'struct-list',
  struct_list: 'struct-list',
  'struct-list': 'struct-list',
  color: 'color',
  file: 'file',
  // C01 参数补齐：Houdini 通用但此前缺的五型（expression/color4/button/separator/directory）
  expression: 'expression',
  expr: 'expression',
  color4: 'color4',
  rgba: 'color4',
  button: 'button',
  action: 'button',
  separator: 'separator',
  divider: 'separator',
  directory: 'directory',
  dir: 'directory',
  folder: 'directory',
  // 票10E：渐变（Houdini ramp 对齐；仓内暂零消费方，能力补齐）
  ramp: 'ramp',
  gradient: 'ramp',
}

/** 规范化一个 widget_type / field.kind → 唯一一型；`none`（纯端口）与认不出的词交 null */
export function uiTypeOf(widgetType: string): UiType | null {
  // 不区分大小写：object_info 原装形状写的是 'STRING' / 'INT' / 'BOOLEAN'（大写），
  // 能力包写小写 —— 两套方言都必须落到同一型，否则同一颗控件在两条装载链上长相不同。
  const raw = String(widgetType || '').trim().toLowerCase()
  if (!raw || raw === 'none') return null
  const id = UI_ALIASES[raw]
  if (id) return id
  return (UI_TYPE_IDS as readonly string[]).includes(raw) ? (raw as UiType) : null
}
