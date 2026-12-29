// 中性底子：五套预设的取值已拍平进一份默认数据（文案 / 动作 / 空态 / 快捷动作），面板骨架、配色与令牌归壳，本包只给数据
// 选完即脱钩：不再以五套预设作模式；历史上五套名字仅作为 PRESET_LAYOUTS 的兼容槽位布局键保留
export const NEUTRAL_PRESET_ID = 'neutral'
export const ACTIVE_PRESET_IDS = Object.freeze([NEUTRAL_PRESET_ID])
export const PRESET_IDS = [NEUTRAL_PRESET_ID]

const NEUTRAL_BASE = {
  skin: 'standard',
  badge: '本壳',
  sessionList: { newLabel: '新建对话', searchPlaceholder: '搜索会话', emptyText: '暂无会话', projectName: '会话' },
  conversation: {
    emptyText: '开始与 Agent 对话',
    welcome: {
      eyebrow: '本壳 · 主对话',
      title: '开始和 Agent 聊聊',
      description: '把目标说清楚，Agent 会在工作流里拆步骤、调工具、出结果。',
      suggestions: [
        { id: 'fifth-map', title: '梳理当前工作流', detail: '读一遍节点图，指出可合并或该补齐的地方' },
        { id: 'fifth-run', title: '跑一遍并说明结果', detail: '执行当前图并解释每一步输出' },
        { id: 'fifth-pkg', title: '新建一个节点包', detail: '生成参数面板、Board 与内部图骨架' },
      ],
    },
  },
  composer: {
    placeholder: '给 Agent 说点什么…',
    sendLabel: '发送',
    approvalLabel: '自动',
    agentLabel: 'Agent',
    modelLabel: 'Hy4.1 flash',
    autoMenu: [
      { id: 'auto', label: '自动审批', description: '按权限规则自动放行' },
      { id: 'manual', label: '每次询问' },
      { id: 'full', label: '完全放行' },
    ],
    agentMenu: [
      { id: 'default', label: '默认 Agent', description: '通用对话与执行' },
      { id: 'plan', label: '规划 Agent', description: '拆解目标与步骤' },
      { id: 'code', label: '编码 Agent', description: '读写文件与运行命令' },
    ],
    modelMenu: [
      { id: 'auto', label: '自动', variant: 'auto' },
      { id: 'hy4.1-flash', label: 'Hy4.1 flash', group: '腾讯混元', provider: 'hunyuan', context: 256000 },
      { id: 'claude-sonnet', label: 'Claude Sonnet', group: 'Anthropic', provider: 'anthropic', context: 200000 },
      { id: '__manage_models__', label: '管理模型', variant: 'manage' },
    ],
    tools: [
      { id: 'attach', label: '附件' },
      { id: 'skill', label: '技能' },
      { id: 'command', label: '命令' },
      { id: 'permission', label: '权限' },
    ],
  },
  context: {
    empty: { title: '暂无上下文', detail: '工具调用与文件变更会出现在这里' },
    quickActions: [
      { id: 'new_chat', label: '新建临时对话', icon: 'commentAdd' },
      { id: 'view_changes', label: '查看变更', icon: 'diff' },
      { id: 'open_terminal', label: '打开终端', icon: 'terminal' },
    ],
  },
}

export const PRESET_STYLES = {
  [NEUTRAL_PRESET_ID]: NEUTRAL_BASE,
}

/**
 * 每套历史布局标识的默认输入栏槽位布局（固定 6 槽 col1..col6，控件取自 COMPOSER_CONTROL_IDS）。
 * 纯数据、与元素/皮肤段完全隔离：可直接交给 normalizeComposerLayout 归一化且结果与自身相等。
 * 未分配的槽位只保留 { id }。
 */
export const PRESET_LAYOUTS = {
  fifth: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'agent' },
      { id: 'col4', control: 'model' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  workbuddy: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'agent' },
      { id: 'col3', control: 'model' },
      { id: 'col4', control: 'autoApprove' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  deepseek: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'model' },
      { id: 'col4' },
      { id: 'col5', control: 'microphone' },
      { id: 'col6', control: 'send' },
    ],
  },
  trae: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'agent' },
      { id: 'col3', control: 'autoApprove' },
      { id: 'col4', control: 'model' },
      { id: 'col5' },
      { id: 'col6', control: 'send' },
    ],
  },
  evox: {
    slots: [
      { id: 'col1', control: 'plus' },
      { id: 'col2', control: 'autoApprove' },
      { id: 'col3', control: 'model' },
      { id: 'col4' },
      { id: 'col5' },
      { id: 'col6', control: 'send' },
    ],
  },
}

export function presetStyleOf(presetId) {
  return PRESET_STYLES[NEUTRAL_PRESET_ID]
}

/**
 * 中性元素的默认签名表：收敛后每个元素自带取值，不再跨平台/预设指来源。
 * resolveElementAppearance(descriptor, ELEMENT_STYLES) 以它为默认底，用户显式取值一律优先。
 */
const NEUTRAL_ELEMENTS = {
  elements: {
    'composer.btn.auto': { shape: 'ghost' },
    'composer.frame': { shape: 'card', geometry: { radius: 'lg' }, vars: { '--az-el-accent': 'var(--an-el-neutral-accent)' } },
    'composer.input': { shape: 'soft' },
    'composer.row': { shape: 'row' },
    'composer.btn.attach': { shape: 'ghost' },
    'composer.btn.tools': { shape: 'ghost' },
    'composer.btn.model': { shape: 'ghost' },
    'composer.btn.agent': { shape: 'ghost' },
    'composer.btn.send': { shape: 'circle', vars: { '--az-el-btn-bg': 'var(--an-el-neutral-accent)' } },
    'composer.btn.mic': { shape: 'ghost' },
    'menu.tools': { shape: 'panel' },
    'menu.model': { shape: 'panel' },
    'menu.agent': { shape: 'panel' },
    'menu.auto': { shape: 'panel' },
    'menu.tools.item': { shape: 'row' },
    'menu.model.item': { shape: 'row' },
    'menu.agent.item': { shape: 'row' },
    'menu.auto.item': { shape: 'row' },
  },
}

export const ELEMENT_STYLES = {
  [NEUTRAL_PRESET_ID]: NEUTRAL_ELEMENTS,
}
