/**
 * history-tools.ts — 助手自己检索过往会话的两件工具（2026-10-25 吸收 DSH 的 history 检索）
 * `history_search` 在自己的会话里找一句话出现在哪几次；`history_read` 把那一次的前后几条取回来。
 * 病：此前「我们以前聊过什么」只有人在侧栏里搜（客户端过滤当前列表），模型一侧**结构上够不着** ——
 * 于是她要么让人复述，要么把已经定过的事再问一遍。
 * 三条边界都是判据，不是礼貌：
 *  ① **只搜她自己的**（`meta.launchAgentId` 等于本轮身份）+ 本轮这一条；没身份就点名拒，不猜。
 *     别人的私聊不是"历史"，是别人的对话 —— 把它端出来就是造一句她没说过的"我们聊过"。
 *  ② 检索判据不住这里 —— 住 `src/lib/session-search.ts` 那一份（侧栏那屏共读同一份，排序才不会两边漂）。
 *  ③ 取回的每一条都裁过尾并标 `truncated`；全文的原处是那一条会话（界面里能翻），不在这儿。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { searchSessions, snippetAround } from '../../session/core/session-search.ts'
/** 一次搜索最多端几条（再多就是把模型的上下文当搜索结果显示页） */
const MAX_HITS = 8
/** history_read 一次最多取几条 */
const MAX_MESSAGES = 24
/** 每条取回的消息裁到这么多字符 —— 要全文就去那条会话里翻 */
const MESSAGE_CAP = 1_200

interface SessionDoc {
  id: string
  title?: string
  updatedAt?: number
  cwd?: string
  meta?: Record<string, unknown>
  messages?: Array<Record<string, unknown>>
}

/** 宿主有没有把会话根交进来（没有 = 这个宿主根本没有历史可查，别去猜一个路径） */
function rootOf(ctx?: ToolExecutionContext): string {
  return String((ctx as { sessionsRoot?: unknown } | undefined)?.sessionsRoot || '').trim()
}

function ownedBy(doc: SessionDoc, agentId: string, currentSessionId?: string): boolean {
  if (currentSessionId && doc.id === currentSessionId) return true
  const launch = String(doc.meta?.launchAgentId || '')
  return !!agentId && launch === agentId
}

async function loadOwned(ctx: ToolExecutionContext | undefined, agentId: string): Promise<SessionDoc[]> {
  const root = rootOf(ctx)
  const fsp = await import('node:fs/promises')
  const names = await fsp.readdir(root).catch(() => [] as string[])
  const out: SessionDoc[] = []
  for (const name of names.filter((n) => n.endsWith('.json') && !n.startsWith('_'))) {
    try {
      const doc = JSON.parse(await fsp.readFile(`${root}/${name}`, 'utf8')) as SessionDoc
      if (doc && typeof doc.id === 'string' && ownedBy(doc, agentId, ctx?.sessionId)) out.push(doc)
    } catch { /* 读不动的那一份就跳过：历史检索不该因为一个坏文件整件失败 */ }
  }
  return out
}

function err(msg: string) {
  return { ok: false, reason: msg }
}

export const historySearchTool: AgentTool = {
  name: 'history_search',
  description:
    '在**你自己**过往的会话里找一句话出现过哪几次（别人的会话搜不到，也不该搜）。'
    + '返回每条命中的会话：标题、什么时候、命中几条、一段上下文快照与 session_id。'
    + '想起"上次怎么定的"先用它，别凭印象猜；拿到 session_id 后用 history_read 取前后文。',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '要找的词或整句（大小写不敏感）' },
      limit: { type: 'integer', description: `最多端几条会话，缺省 5，上限 ${MAX_HITS}` },
    },
    required: ['query'],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const q = String(args?.query || '').trim()
    if (!q) return err('没带 query —— 要查哪件事总得给个词')
    const agentId = String(ctx?.agentId || '').trim()
    const root = rootOf(ctx)
    if (!agentId) return err('这一轮没带助手身份（agentId）⇒ 分不清哪些会话是她自己的，不猜')
    if (!root) return err('宿主没把会话根交进来（sessionsRoot）⇒ 这个宿主没有可查的历史')
    const list = await loadOwned(ctx, agentId)
    if (!list.length) return { ok: true, sessionsScanned: 0, hits: [], note: '她自己还没有可查的历史会话' }
    const hits = searchSessions(list, q).slice(0, Math.max(1, Math.min(MAX_HITS, Number(args?.limit) || 5)))
    return {
      ok: true,
      sessionsScanned: list.length,
      totalHits: hits.length,
      hits: hits.map((h) => ({
        session_id: h.session.id,
        title: String(h.session.title || '') || '(没标题)',
        updatedAt: Number(h.session.updatedAt) || 0,
        matchedMessages: h.messageHits,
        byTitle: h.titleHit,
        snippet: h.snippet,
      })),
      ...(hits.length ? { next: '要前后文用 history_read(session_id=…, query=…)' } : {}),
    }
  },
}

export const historyReadTool: AgentTool = {
  name: 'history_read',
  description:
    '读你自己某一次会话里的一段：给了 query 就从**第一条命中**那里往前后各展开几条，没给就读最近几条。'
    + '每条带角色、时刻与裁过尾的正文（要整篇就去那条会话）。只能读她自己的会话。',
  parameters: {
    type: 'object',
    properties: {
      session_id: { type: 'string', description: 'history_search 给的那个 session_id' },
      query: { type: 'string', description: '从命中这一条展开（可选）' },
      limit: { type: 'integer', description: `取几条，缺省 8，上限 ${MAX_MESSAGES}` },
    },
    required: ['session_id'],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const sid = String(args?.session_id || '').trim()
    if (!sid) return err('没带 session_id')
    const agentId = String(ctx?.agentId || '').trim()
    const root = rootOf(ctx)
    if (!agentId) return err('这一轮没带助手身份 ⇒ 只能确认是自己的会话才读')
    if (!root) return err('宿主没把会话根交进来（sessionsRoot）')
    // 走「列目录 + 按文档里的 id 认」而不是自己拼文件名：会话 id → 文件名那条白名单规则
    // 住在 mock/sessions-store，运行侧再写一遍就是第二个真相源（§0 硬规则 2 —— 那份会先漂）。
    const doc = (await loadOwned(ctx, agentId)).find((d) => d.id === sid) || null
    if (!doc) {
      return err(`读不到这一条，或它不是这位助手的会话：${sid}（只有 history_search 清单里出现过的才读得到）`)
    }
    const msgs = Array.isArray(doc.messages) ? doc.messages : []
    const q = String(args?.query || '').trim().toLowerCase()
    let from = Math.max(0, msgs.length - (Number(args?.limit) || 8))
    if (q) {
      const idx = msgs.findIndex((m) => String((m as { content?: unknown })?.content || '').toLowerCase().includes(q))
      if (idx >= 0) from = Math.max(0, idx - 3)
    }
    const count = Math.max(1, Math.min(MAX_MESSAGES, Number(args?.limit) || 8))
    const slice = msgs.slice(from, from + count)
    return {
      ok: true,
      session_id: sid,
      title: String(doc.title || '') || '(没标题)',
      totalMessages: msgs.length,
      from,
      messages: slice.map((m, i) => {
        const text = String((m as { content?: unknown })?.content ?? '')
        const long = text.length > MESSAGE_CAP
        return {
          index: from + i,
          role: String((m as { role?: unknown })?.role || ''),
          at: Number((m as { timestamp?: unknown })?.timestamp) || 0,
          text: long ? `${text.slice(0, MESSAGE_CAP)}…（这条共 ${text.length} 字，其余在这条会话原文里）` : text,
          truncated: long,
          ...(q && i === 0 ? { snippet: snippetAround(text, q) } : {}),
        }
      }),
    }
  },
}
