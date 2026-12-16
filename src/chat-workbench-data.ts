/**
 * 聊天页样板 · 数据层（零依赖，测试与页面共读这一份）
 * ============================================================================
 * 这块样板回答用户那句「聊天页面长什么样」：
 *  · 页面由**四块官方积木**拼成（消息流 / 输入区 / 工具卡 / 上下文引用），
 *    包作者只声明「我要哪块、落哪个栏」，不自己画外壳、不自己定颜色；
 *  · 右侧参数面板由 **22 个语义槽位**驱动，控件从壳注册表取件，
 *    没有一行手写 `<input>` / `<select>`；
 *  · 所有示例数据是假的、只用来把形状撑开，接真数据时替换这一层即可。
 *
 * 槽位 ID 与 `.scratch/node-state/audit-agent-parms/通用Agent参数槽位表.md` 一一对应；
 * 改这张表必须先改那份工件（或同一轮一起改），不许两边各自漂。
 */
import { uiTypeOf, type UiType } from './ui-types.ts'

export interface ChatBlock {
  id: 'chat.messages' | 'chat.composer' | 'chat.toolcard' | 'chat.context'
  title: string
  /** 落栏意图：主列 / 侧栏 / 消息内嵌 —— 渲染层据此摆，包只声明不摆 */
  zone: 'main' | 'aside' | 'inline'
  note: string
}

export const CHAT_BLOCKS: readonly ChatBlock[] = [
  { id: 'chat.messages', title: '消息流', zone: 'main', note: '用户/助手气泡、角色头像、时间戳、流式游标' },
  { id: 'chat.composer', title: '输入区', zone: 'main', note: '多行文本 + 技能 chip + 发送/停止；文本控件走 textarea 角色' },
  { id: 'chat.toolcard', title: '工具调用卡', zone: 'inline', note: '折叠 / 状态 / 结果引用，嵌在消息流里' },
  { id: 'chat.context', title: '上下文引用', zone: 'aside', note: '引用块：来源、片段、引用标记' },
] as const

export type SlotGroup = 'A 身份' | 'B 模型' | 'C 工具与技能' | 'D 连接与凭据' | 'E 权限与模式' | 'F 预算与上下文'

export interface AgentSlot {
  /** 语义角色 ID（唯一，跨包复用） */
  slot: string
  label: string
  group: SlotGroup
  /** 官方控件词表型；页面只按这一格从注册表取件 */
  kind: UiType
  value: unknown
  options?: string[]
  /** struct-list 的列结构 [{key,label,kind,options?}] */
  fields?: { key: string; label: string; kind: string; options?: string[] }[]
  placeholder?: string
}

/** 22 槽位的顺序与分组按槽位表原样排，便于对照审阅 */
export const AGENT_SLOTS: readonly AgentSlot[] = [
  // A 身份
  { slot: 'agent.name', label: '名称', group: 'A 身份', kind: 'text', value: '资料员', placeholder: '给这位助手起个名字' },
  { slot: 'agent.description', label: '描述', group: 'A 身份', kind: 'textarea', value: '负责资料检索与整理', placeholder: '一句话说明她做什么' },
  { slot: 'agent.avatar', label: '头像', group: 'A 身份', kind: 'file', value: '' },
  { slot: 'agent.instructions', label: '系统提示词', group: 'A 身份', kind: 'textarea', value: '你是资料员。回答先给结论，再给来源。', placeholder: '告诉她怎么工作' },
  // B 模型
  { slot: 'model.primary', label: '主模型', group: 'B 模型', kind: 'model-select', value: 'gpt-4o-mini', options: ['gpt-4o-mini', 'qwen3-8b', 'deepseek-chat'] },
  { slot: 'model.tier', label: '模型档位', group: 'B 模型', kind: 'select', value: 'Auto', options: ['Auto', 'Lite', 'Performance', 'Efficient', 'Ultimate'] },
  { slot: 'model.provider', label: '自定义模型通道', group: 'B 模型', kind: 'struct-list', value: [], fields: [
    { key: 'providerId', label: '通道', kind: 'text' },
    { key: 'baseUrl', label: 'Base URL', kind: 'text' },
    { key: 'model', label: '模型', kind: 'text' },
  ] },
  { slot: 'model.reasoning', label: '思考档位', group: 'B 模型', kind: 'select', value: 'medium', options: ['off', 'low', 'medium', 'high'] },
  { slot: 'model.compact', label: '压缩用模型', group: 'B 模型', kind: 'model-select', value: 'qwen3-8b', options: ['gpt-4o-mini', 'qwen3-8b'] },
  // C 工具与技能
  { slot: 'tools.allowed', label: '允许工具', group: 'C 工具与技能', kind: 'multi-select', value: ['read', 'search'], options: ['read', 'write', 'search', 'bash', 'web'] },
  { slot: 'tools.denied', label: '禁用工具', group: 'C 工具与技能', kind: 'multi-select', value: ['bash'], options: ['read', 'write', 'search', 'bash', 'web'] },
  { slot: 'skills.refs', label: '技能引用', group: 'C 工具与技能', kind: 'multi-select', value: ['pdf', 'web-search'], options: ['pdf', 'web-search', 'code-review', 'image'] },
  // D 连接与凭据
  { slot: 'mcp.servers', label: 'MCP 连接器', group: 'D 连接与凭据', kind: 'struct-list', value: [
    { name: 'filesystem', command: 'npx', timeout: '30' },
  ], fields: [
    { key: 'name', label: '名称', kind: 'text' },
    { key: 'command', label: '命令', kind: 'text' },
    { key: 'timeout', label: '超时(秒)', kind: 'number' },
  ] },
  { slot: 'credentials.api_key', label: 'API 凭据', group: 'D 连接与凭据', kind: 'text', value: '', placeholder: '留空则走已配置的服务' },
  // E 权限与模式
  { slot: 'permission.mode', label: '权限档', group: 'E 权限与模式', kind: 'select', value: 'ask', options: ['auto', 'ask', 'plan', 'readonly'] },
  { slot: 'agent.mode', label: '运行模式', group: 'E 权限与模式', kind: 'select', value: 'craft', options: ['craft', 'ask', 'plan', 'debug'] },
  { slot: 'scope.projects', label: '项目作用域', group: 'E 权限与模式', kind: 'multi-select', value: ['Aziya_frontend'], options: ['Aziya_frontend', 'LocalEngine', '知识库'] },
  // F 预算与上下文
  { slot: 'limits.max_turns', label: '最大轮数', group: 'F 预算与上下文', kind: 'number', value: 12 },
  { slot: 'context.window', label: '上下文窗口', group: 'F 预算与上下文', kind: 'number', value: 128000 },
  { slot: 'context.reserve', label: '预留 token', group: 'F 预算与上下文', kind: 'number', value: 16384 },
  { slot: 'context.keep_recent', label: '保留最近', group: 'F 预算与上下文', kind: 'number', value: 20000 },
  { slot: 'context.pin_after_plan', label: '计划后钉模型', group: 'F 预算与上下文', kind: 'toggle', value: 'true' },
] as const

/** 启动自检：数据与官方词表不一致时在加载这一屏就炸，不留到界面上慢慢漂 */
for (const s of AGENT_SLOTS) {
  if (!uiTypeOf(s.kind)) throw new Error(`聊天页槽位 ${s.slot} 的控件型 ${s.kind} 未在官方词表登记`)
}

// ── 以下只是把四块积木撑开的假数据 ─────────────────────────────────────────
export interface SampleMessage {
  id: string
  role: 'user' | 'assistant'
  author: string
  time: string
  text: string
  tool?: { name: string; status: 'done' | 'running'; detail: string }
}

export const SAMPLE_MESSAGES: readonly SampleMessage[] = [
  { id: 'm1', role: 'user', author: '我', time: '10:24', text: '把这三份资料里的共同结论整理一下，标出来源。' },
  { id: 'm2', role: 'assistant', author: '资料员', time: '10:24', text: '共同结论有三条。先说结论：三份资料都指向「先定口径，再 migrate」。', tool: { name: 'search', status: 'done', detail: '检索 3 份文档 · 命中 7 处' } },
  { id: 'm3', role: 'assistant', author: '资料员', time: '10:25', text: '正在核对第二段的出处……' },
]

export const SAMPLE_CONTEXT = [
  { source: '盘点报告.md', quote: '差距不在控件本身，在「控件之上的组装层」。' },
  { source: '通用Agent参数槽位表.md', quote: '页面/积木（列表、表格、聊天窗）标准化是下一张工件。' },
] as const
