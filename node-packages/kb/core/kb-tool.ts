/**
 * kb-tool.ts — 知识库检索/阅读的 Agent 工具族（kb_search / kb_read）。
 * 起因：知识库有 REST/UI/工作流节点，但助手在对话里够不到；用户裁定给两件只读工具按需自取（非自动 RAG）。
 * 命名：工具名过 `^[a-zA-Z0-9_-]{1,64}$`（provider 函数名口径），故用下划线；工作流节点类型仍是 kb.search。
 * 边界：两件只读；可见集 = 全局 ∪ 自己私有 ∪ 只读引用白名单；别人私有档标 shared/read_only；
 * needs_verification 的档照实带标记（不隐藏、不冒充已验证）。
 * 分工：取数与成形在 mock/knowledge-runtime.ts；本文件只放 schema 与宿主注册口（顶层零 node 依赖，
 * 否则会被打进浏览器包）；未注册宿主 = 诚实抛错，不返回空结果冒充「知识库里没有」。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
/** 后端登记的知识库取数实现（形状即 kb-tool-runtime 的两个函数） */
export interface KbToolHost {
  search(agentId: string, args: Record<string, unknown>): Promise<unknown> | unknown
  read(agentId: string, args: Record<string, unknown>): Promise<unknown> | unknown
}

let host: KbToolHost | null = null

/** 后端注册取数实现（传 null 可注销，测试/降级用） */
export function registerKbToolHost(h: KbToolHost | null): void {
  host = h
}

function needHost(): KbToolHost {
  if (!host) throw new Error('知识库工具未注册（本宿主没有后端知识库读盘实现）')
  return host
}

function needAgent(ctx?: { agentId?: string }): string {
  const id = String(ctx?.agentId || '').trim()
  if (!id) throw new Error('当前会话未绑定助手，无法确定知识库可见范围')
  return id
}

const kbSearchTool: AgentTool = {
  name: 'kb_search',
  description:
    '检索你自己的知识库，返回命中篇目（文件名、标题、相关度、摘要、归属）与可直接引用的正文摘要拼接。' +
    '可见范围 = 全局库 + 你自己的私有库 + 只读引用白名单里同事的私有库。' +
    '何时用：用户问到某个事实/约定/流程，而你不确定时先来这里查，别凭记忆答；也要在**写入新知识前先查重**。' +
    '返回项里 access 字段：global=全局库、own=你自己的档、shared=同事的档（只读引用，见下）；' +
    'needs_verification=true 表示这篇**尚未验证**，只能当线索，不得当作已证实结论引用。' +
    '只读工具，不产生任何写入。',
  parameters: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '检索词（可多词，按空白分词；命中的词越多排越前）' },
      mode: { type: 'string', description: 'literal=字面词袋（缺省，快且确定）；semantic=语义向量检索（会降级，降级时如实回报）', enum: ['literal', 'semantic'] },
      top_k: { type: 'number', description: '最多返回几条（缺省 5，上限 20）' },
    },
    required: ['q'],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: string }) {
    const q = String(args?.q ?? '').trim()
    if (!q) throw new Error('q 不能为空（要查什么就写什么）')
    const topK = Number(args?.top_k) > 0 ? Math.min(20, Math.floor(Number(args?.top_k))) : 5
    return needHost().search(needAgent(ctx), { ...args, q, topK })
  },
}

const kbReadTool: AgentTool = {
  name: 'kb_read',
  description:
    '按名字读一篇知识文档的完整正文。name 可给文件名（含或不含 .md）、标题或别名 —— ' +
    '准确名字从 kb_search 的 hits[].name 拿。返回含 frontmatter 派生字段（标题/域/标签/归属/验证态）。' +
    'access=shared 时 read_only=true：那是**同事的档，你只有读权**，不要承诺修改它；' +
    'needs_verification=true 表示这篇尚未验证，引用时要如实说明。' +
    '读不到时错误会分清「库里没有」与「有但不在你的只读引用白名单里」，别把后者当没有。只读工具。',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '文件名 / 标题 / 别名（用 kb_search 拿准确文件名最稳）' },
      max_chars: { type: 'number', description: '正文最多返回多少字符（缺省 8000，上限 40000；超出会截断并如实标记）' },
    },
    required: ['name'],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: string }) {
    const name = String(args?.name ?? '').trim()
    if (!name) throw new Error('name 不能为空（用 kb_search 拿文件名/标题）')
    return needHost().read(needAgent(ctx), { ...args, name })
  },
}

/**
 * 知识库工具族（顺序：先检索 → 再精读；模型对靠前的项更敏感）。
 * 两件都是只读（`readonly: true`）、`dangerous: false`、可并行 —— 与 catalog 里的
 * 「检索」组同档（glob/grep）。写侧进不来，这是刻意留的空缺。
 */
export const kbTools: AgentTool[] = [kbSearchTool, kbReadTool]