// H6 规范节点内部子图与外壳外观（预设形状/标题归包定义，壳只做通用解析）
const atomNode = (id, type, label, widgetValues, x, y) => ({
  id,
  type,
  position: { x, y },
  data: { nodeType: type, label, widgetValues: { ...widgetValues } },
})

const atomLink = (id, source, target) => ({
  id,
  source,
  target,
  sourceHandle: 'type:OUT:STRING',
  targetHandle: 'type:INPUT:STRING',
})

/** 会话列表 HDA 子图：5 原子 4 边（输入收集 → 分支闸 → 控件解析 → 对象合并 → 输出发布） */
export const H6_SESSION_LIST_SUBGRAPH = {
  id: 'h6_session_list',
  name: '会话列表',
  version: 1,
  inputs: [],
  outputs: [
    { id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } },
  ],
  nodes: [
    atomNode('in', 'core.input.collect', '输入收集', {}, 0, 0),
    atomNode('search', 'core.branch.gate', '分支闸', { enabled: true }, 180, 0),
    atomNode('header', 'core.widget.resolve', '控件解析', { title: '会话列表', value: '会话列表' }, 360, 0),
    atomNode('items', 'core.object.merge', '对象合并', {}, 540, 0),
    atomNode('out', 'core.output.publish', '输出发布', {}, 720, 0),
  ],
  links: [
    atomLink('l1', 'in', 'search'),
    atomLink('l2', 'search', 'header'),
    atomLink('l3', 'header', 'items'),
    atomLink('l4', 'items', 'out'),
  ],
  paramInterface: [
    {
      key: 'search',
      label: '搜索',
      type: 'STRING',
      defaultValue: true,
      order: 0,
      importedFrom: { nodeId: 'search', widgetKey: 'enabled' },
    },
    {
      key: 'title',
      label: '标题',
      type: 'STRING',
      defaultValue: '会话列表',
      order: 1,
      importedFrom: { nodeId: 'header', widgetKey: 'title' },
    },
  ],
}

/** 会话列表外壳 5 套预设（第五套=本壳默认，晚于预设的存量 shape/title 优先保留） */
export const H6_SESSION_LIST_APPEARANCE = {
  default: {
    shape: 'tabbed_left',
    label: '会话列表',
    parmInterface: { order: ['search', 'title'] },
  },
  presets: {
    fifth: { shape: 'tabbed_left', label: '会话列表' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 会话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 会话' },
    trae: { shape: 'tabbed_left', label: 'Trae 任务' },
    evox: { shape: 'diamond', label: 'EvoX 会话' },
  },
}

export function h6SessionListSubgraph() {
  return JSON.parse(JSON.stringify(H6_SESSION_LIST_SUBGRAPH))
}

/** 主对话 HDA 子图：6 原子 5 边（输入收集 → 控件解析 → 对象合并 → JSON 序列化 → 输出发布 → 日志追加） */
export const H6_CONVERSATION_SUBGRAPH = {
  id: 'h6_conversation',
  name: '主对话',
  version: 1,
  inputs: [],
  outputs: [
    { id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } },
  ],
  nodes: [
    atomNode('in', 'core.input.collect', '输入收集', {}, 0, 0),
    atomNode('header', 'core.widget.resolve', '控件解析', { title: '主对话', value: '主对话', empty_text: '', render_mode: '' }, 180, 0),
    atomNode('messages', 'core.object.merge', '对象合并', {}, 360, 0),
    atomNode('markdown', 'core.json.stringify', 'JSON 序列化', {}, 540, 0),
    atomNode('inject', 'core.output.publish', '输出发布', {}, 720, 0),
    atomNode('out', 'core.log.append', '日志追加', { tag: 'conversation' }, 900, 0),
  ],
  links: [
    atomLink('l1', 'in', 'header'),
    atomLink('l2', 'header', 'messages'),
    atomLink('l3', 'messages', 'markdown'),
    atomLink('l4', 'markdown', 'inject'),
    atomLink('l5', 'inject', 'out'),
  ],
  paramInterface: [
    {
      key: 'title',
      label: '标题',
      type: 'STRING',
      defaultValue: '主对话',
      order: 0,
      importedFrom: { nodeId: 'header', widgetKey: 'title' },
    },
    {
      key: 'empty_text',
      label: '空态文案',
      type: 'STRING',
      defaultValue: '',
      order: 1,
      importedFrom: { nodeId: 'header', widgetKey: 'empty_text' },
    },
    {
      key: 'render_mode',
      label: '渲染模式',
      type: 'STRING',
      defaultValue: '',
      order: 2,
      importedFrom: { nodeId: 'header', widgetKey: 'render_mode' },
    },
  ],
}

/** 主对话外壳 5 套预设（第五套=本壳默认，晚于预设的存量 shape/title 优先保留） */
export const H6_CONVERSATION_APPEARANCE = {
  default: {
    shape: 'squared',
    label: '主对话',
    parmInterface: { order: ['title', 'empty_text', 'render_mode'] },
  },
  presets: {
    fifth: { shape: 'squared', label: '主对话' },
    workbuddy: { shape: 'tilted', label: 'WorkBuddy 对话' },
    deepseek: { shape: 'circle', label: 'DeepSeek 对话' },
    trae: { shape: 'tabbed_left', label: 'Trae 对话' },
    evox: { shape: 'diamond', label: 'EvoX 对话' },
  },
}

export function h6ConversationSubgraph() {
  return JSON.parse(JSON.stringify(H6_CONVERSATION_SUBGRAPH))
}

/** 输入栏 HDA 子图：10 原子 11 边（输入收集 → 分支闸 → 三路条件旁路 → 对象合并 → 存储写入 → 输出发布 → 日志追加） */
export const H6_COMPOSER_SUBGRAPH = {
  id: 'h6_composer',
  name: '输入栏',
  version: 1,
  inputs: [],
  outputs: [
    { id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'pub', handle: 'type:OUT:STRING' } },
  ],
  nodes: [
    atomNode('in', 'core.input.collect', '输入收集', {}, 0, 0),
    atomNode('collect', 'core.input.collect', '输入收集', { value: '给 Agent 说点什么…', send_label: '发送' }, 180, 0),
    atomNode('gate', 'core.branch.gate', '分支闸', { enabled: true }, 360, 0),
    atomNode('attach', 'core.bypass.shortCircuit', '条件旁路', { enabled: true, payload: '附件' }, 540, -120),
    atomNode('skill', 'core.bypass.shortCircuit', '条件旁路', { enabled: true, payload: '技能' }, 540, 0),
    atomNode('command', 'core.bypass.shortCircuit', '条件旁路', { enabled: true, payload: '命令' }, 540, 120),
    atomNode('merge', 'core.object.merge', '对象合并', {}, 720, 0),
    atomNode('store', 'core.store.set', '存储写入', { key: 'composer.message' }, 900, 0),
    atomNode('pub', 'core.output.publish', '输出发布', {}, 1080, 0),
    atomNode('log', 'core.log.append', '日志追加', { tag: 'composer' }, 1260, 0),
  ],
  links: [
    atomLink('l1', 'in', 'collect'),
    atomLink('l2', 'collect', 'gate'),
    atomLink('l3', 'gate', 'attach'),
    atomLink('l4', 'gate', 'skill'),
    atomLink('l5', 'gate', 'command'),
    atomLink('l6', 'attach', 'merge'),
    atomLink('l7', 'skill', 'merge'),
    atomLink('l8', 'command', 'merge'),
    atomLink('l9', 'merge', 'store'),
    atomLink('l10', 'store', 'pub'),
    atomLink('l11', 'pub', 'log'),
  ],
  paramInterface: [
    {
      key: 'show_attach',
      label: '显示附件',
      type: 'BOOLEAN',
      defaultValue: true,
      order: 0,
      importedFrom: { nodeId: 'attach', widgetKey: 'enabled' },
      bypasses: true,
    },
    {
      key: 'show_skill',
      label: '显示技能',
      type: 'BOOLEAN',
      defaultValue: true,
      order: 1,
      importedFrom: { nodeId: 'skill', widgetKey: 'enabled' },
      bypasses: true,
    },
    {
      key: 'show_command',
      label: '显示命令',
      type: 'BOOLEAN',
      defaultValue: true,
      order: 2,
      importedFrom: { nodeId: 'command', widgetKey: 'enabled' },
      bypasses: true,
    },
    {
      key: 'placeholder',
      label: '占位文案',
      type: 'STRING',
      defaultValue: '给 Agent 说点什么…',
      order: 3,
      importedFrom: { nodeId: 'collect', widgetKey: 'value' },
    },
    {
      key: 'send_label',
      label: '发送文案',
      type: 'STRING',
      defaultValue: '发送',
      order: 4,
      importedFrom: { nodeId: 'collect', widgetKey: 'send_label' },
    },
  ],
}

/** 输入栏外壳 5 套预设（第五套=本壳默认，晚于预设的存量 shape/title 优先保留） */
export const H6_COMPOSER_APPEARANCE = {
  default: {
    shape: 'tilted',
    label: '输入栏',
    parmInterface: { order: ['show_attach', 'show_skill', 'show_command', 'placeholder', 'send_label'] },
  },
  presets: {
    fifth: { shape: 'tilted', label: '输入栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 输入' },
    deepseek: { shape: 'circle', label: 'DeepSeek 输入' },
    trae: { shape: 'tabbed_left', label: 'Trae 输入' },
    evox: { shape: 'diamond', label: 'EvoX 输入' },
  },
}

export function h6ComposerSubgraph() {
  return JSON.parse(JSON.stringify(H6_COMPOSER_SUBGRAPH))
}

/** 上下文侧栏 HDA 子图：5 原子 4 边（输入收集 → 控件解析 → 控件解析 → 对象合并 → 输出发布） */
export const H6_CONTEXT_SUBGRAPH = {
  id: 'h6_context',
  name: '上下文侧栏',
  version: 1,
  inputs: [],
  outputs: [
    { id: 'OUT', name: 'OUT', label: '输出', type: 'STRING', from: { nodeId: 'out', handle: 'type:OUT:STRING' } },
  ],
  nodes: [
    atomNode('in', 'core.input.collect', '输入收集', {}, 0, 0),
    atomNode('header', 'core.widget.resolve', '控件解析', { title: '上下文侧栏', value: '上下文侧栏' }, 180, 0),
    atomNode('channel', 'core.widget.resolve', '控件解析', { channel: 'default' }, 360, 0),
    atomNode('form', 'core.object.merge', '对象合并', {}, 540, 0),
    atomNode('out', 'core.output.publish', '输出发布', {}, 720, 0),
  ],
  links: [
    atomLink('l1', 'in', 'header'),
    atomLink('l2', 'header', 'channel'),
    atomLink('l3', 'channel', 'form'),
    atomLink('l4', 'form', 'out'),
  ],
  paramInterface: [
    {
      key: 'title',
      label: '标题',
      type: 'STRING',
      defaultValue: '上下文侧栏',
      order: 0,
      importedFrom: { nodeId: 'header', widgetKey: 'title' },
    },
    {
      key: 'channel',
      label: '通道',
      type: 'STRING',
      defaultValue: 'default',
      order: 1,
      importedFrom: { nodeId: 'channel', widgetKey: 'channel' },
    },
  ],
}

/** 上下文侧栏外壳 5 套预设（第五套=本壳默认，晚于预设的存量 shape/title 优先保留） */
export const H6_CONTEXT_APPEARANCE = {
  default: {
    shape: 'circle',
    label: '上下文侧栏',
    parmInterface: { order: ['title', 'channel'] },
  },
  presets: {
    fifth: { shape: 'circle', label: '上下文侧栏' },
    workbuddy: { shape: 'squared', label: 'WorkBuddy 侧栏' },
    deepseek: { shape: 'circle', label: 'DeepSeek 侧栏' },
    trae: { shape: 'tabbed_left', label: 'Trae 上下文' },
    evox: { shape: 'diamond', label: 'EvoX 上下文' },
  },
}

export function h6ContextSubgraph() {
  return JSON.parse(JSON.stringify(H6_CONTEXT_SUBGRAPH))
}
