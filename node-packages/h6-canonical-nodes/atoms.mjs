// H6 规范节点内部原子：普通节点定义（控件、端口、execute）唯一真源，前端与包后端共用
// 界面声明（board）指向 atom-boards.mjs 的一型一板；注册时由 index.mjs 注入，壳包运行时自动接成 usage.block 渲染器
export const H6_ATOM_TYPES = [
  'core.input.collect',
  'core.branch.gate',
  'core.widget.resolve',
  'core.object.merge',
  'core.output.publish',
  'core.json.stringify',
  'core.log.append',
  'core.bypass.shortCircuit',
  'core.store.set',
]

const portValue = (inputs) => {
  const src = inputs && typeof inputs === 'object' ? inputs : {}
  for (const key of ['INPUT', 'IN', 'OUT', 'VALUE', 'DATA']) {
    if (src[key] !== undefined) return src[key]
  }
  return src
}

const mergeValues = (value) => {
  const out = {}
  const list = Array.isArray(value) ? value : [value]
  for (const item of list) {
    if (item && typeof item === 'object' && !Array.isArray(item)) Object.assign(out, item)
    else if (item !== undefined) out[`item${Object.keys(out).length}`] = item
  }
  return out
}

const truthy = (value) => value !== false && value !== 'false'

export const H6_ATOM_DEFS = {
  'core.input.collect': {
    type: 'core.input.collect',
    board: 'atom:input.collect',
    title: '输入收集',
    category: '原子',
    description: '收集进入子图的数据并原样向下游传递',
    widgets: {
      value: { type: 'text', default: '', label: '值' },
      send_label: { type: 'text', default: '', label: '发送文案' },
    },
    defaults: { value: '', send_label: '' },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    // 有入边 → 原样透传入边值（既有语义）；无入边且板上 value 非空 → 把 value 当 OUT 发出（B6 上游示例）。
    // 无入边且 value 留空 → 保持旧口径（portValue 返回输入对象本身），既有规范子图输出逐字节不变。
    execute: (inputs, widgets = {}) => {
      const src = inputs && typeof inputs === 'object' ? inputs : {}
      const hasIncoming = ['INPUT', 'IN', 'OUT', 'VALUE', 'DATA'].some((k) => src[k] !== undefined)
      if (hasIncoming) return { OUT: portValue(inputs) }
      const value = widgets ? widgets.value : undefined
      const text = value === undefined || value === null ? '' : String(value)
      return { OUT: text === '' ? portValue(inputs) : value }
    },
  },
  'core.branch.gate': {
    type: 'core.branch.gate',
    board: 'atom:branch.gate',
    title: '分支闸',
    category: '原子',
    description: '按开关与条件决定是否把输入向下游放行',
    widgets: { enabled: { type: 'toggle', default: true, label: '启用' } },
    defaults: { enabled: true },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets = {}) => {
      const on = truthy(widgets.enabled) && inputs?.COND !== false
      return { OUT: on ? portValue(inputs) : undefined }
    },
  },
  'core.widget.resolve': {
    type: 'core.widget.resolve',
    board: 'atom:widget.resolve',
    title: '控件解析',
    category: '原子',
    description: '解析一个可被外壳提升的参数控件值并输出',
    widgets: {
      title: { type: 'text', default: '', label: '标题' },
      value: { type: 'text', default: '', label: '值' },
      empty_text: { type: 'text', default: '', label: '空态文案' },
      render_mode: { type: 'text', default: '', label: '渲染模式' },
      channel: { type: 'text', default: '', label: '通道' },
    },
    defaults: { title: '', value: '', empty_text: '', render_mode: '', channel: '' },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets = {}) => {
      const title = widgets.title
      const value = widgets.value
      const picked = title !== undefined && title !== null && String(title) !== ''
        ? title
        : (value !== undefined && value !== null && String(value) !== '' ? value : portValue(inputs))
      return { OUT: picked }
    },
  },
  'core.object.merge': {
    type: 'core.object.merge',
    board: 'atom:object.merge',
    title: '对象合并',
    category: '原子',
    description: '把输入值合并成一个对象向下游输出',
    widgets: {},
    defaults: {},
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs) => ({ OUT: mergeValues(portValue(inputs)) }),
  },
  'core.output.publish': {
    type: 'core.output.publish',
    board: 'atom:output.publish',
    title: '输出发布',
    category: '原子',
    description: '把子图内的结果发布为节点出口值',
    widgets: {},
    defaults: {},
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets, ctx = {}) => {
      const value = portValue(inputs)
      ctx?.publishOutputs?.(ctx?.nodeId, { OUT: value })
      return { OUT: value }
    },
  },
  'core.json.stringify': {
    type: 'core.json.stringify',
    board: 'atom:json.stringify',
    title: 'JSON 序列化',
    category: '原子',
    description: '把输入值转成 JSON 文本（字符串原样透传）',
    widgets: { pretty: { type: 'toggle', default: false, label: '缩进排版' } },
    defaults: { pretty: false },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets = {}) => {
      const value = portValue(inputs)
      const pretty = widgets.pretty === true || widgets.pretty === 'true'
      return { OUT: typeof value === 'string' ? value : JSON.stringify(value ?? null, null, pretty ? 2 : undefined) }
    },
  },
  'core.log.append': {
    type: 'core.log.append',
    board: 'atom:log.append',
    title: '日志追加',
    category: '原子',
    description: '向执行日志追加一条带标签的记录并把输入原样传出',
    widgets: { tag: { type: 'text', default: '', label: '标签' } },
    defaults: { tag: '' },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets, ctx = {}) => {
      const value = portValue(inputs)
      ctx?.log?.(`[H6] ${String(widgets.tag ?? 'atom')}`)
      return { OUT: value }
    },
  },
  'core.bypass.shortCircuit': {
    type: 'core.bypass.shortCircuit',
    board: 'atom:bypass.shortCircuit',
    title: '条件旁路',
    category: '原子',
    description: '开关开启时输出自身载荷，被外壳忽略时由引擎把进线短路到出线',
    widgets: {
      enabled: { type: 'toggle', default: true, label: '启用' },
      payload: { type: 'text', default: '', label: '载荷' },
    },
    defaults: { enabled: true, payload: '' },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: (inputs, widgets = {}) => {
      if (widgets.payload !== undefined) return { OUT: widgets.payload }
      return { OUT: portValue(inputs) ?? null }
    },
  },
  'core.store.set': {
    type: 'core.store.set',
    board: 'atom:store.set',
    title: '存储写入',
    category: '原子',
    description: '把输入值写入壳提供的受控存储并原样输出',
    widgets: { key: { type: 'text', default: '', label: '键' } },
    defaults: { key: '' },
    inputs: { INPUT: { type: 'STRING', label: '输入', required: false } },
    outputs: { OUT: { type: 'STRING', label: '输出' } },
    execute: async (inputs, widgets = {}, ctx = {}) => {
      if (typeof ctx?.storage !== 'function') throw new Error('核心原子缺少壳受控接口: core.store.set → ctx.storage')
      return { OUT: await ctx.storage(String(widgets.key ?? 'default'), portValue(inputs)) }
    },
  },
}

/** 把合并后的后端参数袋拆成端口与控件两份，按原子定义调用同一份 execute */
export function h6AtomExecutorOf(type) {
  const def = H6_ATOM_DEFS[type]
  if (!def) throw new Error(`未登记的 H6 原子：${String(type)}`)
  const widgetKeys = Object.keys(def.widgets || {})
  return (inputs, context) => {
    const merged = inputs && typeof inputs === 'object' ? inputs : {}
    const widgets = {}
    const ports = {}
    for (const [key, value] of Object.entries(merged)) {
      if (widgetKeys.includes(key)) widgets[key] = value
      else if (key !== 'widgetValues') ports[key] = value
    }
    return def.execute(ports, widgets, context || {})
  }
}

// 9 个原子的外观声明（NodeAppearanceSpec：default + 5 套预设，含 shape/label）
// 经 shell-package-runtime registerNode → registerNodeAppearance 进 REGISTERED_APPEARANCE；不改应用态宿主槽位模型
const ATOM_PRESET_SHAPES = {
  'core.input.collect': ['clipped_right', 'tabbed_left', 'circle', 'task', 'diamond'],
  'core.branch.gate': ['chevron_down', 'squared', 'diamond', 'tabbed_right', 'burst'],
  'core.widget.resolve': ['oval', 'rect', 'circle', 'tabbed_left', 'star'],
  'core.object.merge': ['bulge', 'peanut', 'cloud', 'task', 'wave'],
  'core.output.publish': ['clipped_left', 'tabbed_right', 'circle', 'squared', 'ensign'],
  'core.json.stringify': ['slash', 'cigar', 'diamond', 'chevron_down', 'pointy'],
  'core.log.append': ['wave', 'bone', 'oval', 'tabbed_left', 'burst'],
  'core.bypass.shortCircuit': ['trapezoid_up', 'chevron_up', 'circle', 'tabbed_right', 'star'],
  'core.store.set': ['shop', 'squared', 'bulge', 'task', 'light'],
}
const APPEARANCE_PRESET_IDS = ['fifth', 'workbuddy', 'deepseek', 'trae', 'evox']
for (const [type, def] of Object.entries(H6_ATOM_DEFS)) {
  const shapes = ATOM_PRESET_SHAPES[type] || ['tilted', 'squared', 'circle', 'tabbed_left', 'diamond']
  const presets = {}
  APPEARANCE_PRESET_IDS.forEach((id, i) => {
    presets[id] = { shape: shapes[i], label: `${def.title} · ${id}` }
  })
  def.appearance = {
    default: { shape: shapes[0], label: def.title },
    presets,
  }
}

export function registerH6Atoms(ctx, boards = null) {
  const registered = []
  for (const def of Object.values(H6_ATOM_DEFS)) {
    const renderBoard = boards && boards[def.type]
      ? (props) => ctx.h(boards[def.type], props)
      : undefined
    ctx.registerNode({ ...def, ...(renderBoard ? { renderBoard } : {}) })
    registered.push(def.type)
  }
  ctx.log?.info?.(`h6-canonical-nodes: 已登记 ${registered.length} 个内部原子（定义随包）`)
  return registered
}
