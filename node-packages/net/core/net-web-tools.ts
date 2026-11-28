/**
 * web-tools.ts — 网络工具（platform-08-1 V8，对齐 dsh packages/web/tool-web）
 * ============================================================================
 * `web_fetch`  抓取 URL 并解码为纯文本（HTML 去标签，正文截断）—— 读文档/接口响应
 * `web_search` 联网搜索，返回标题+链接+摘要 —— 找资料入口
 *
 * web_search 数据源（诚实降级，不伪造结果）：
 *   1. 环境变量 TAVILY_API_KEY → Tavily API（推荐，为 LLM 设计）
 *   2. 环境变量 BRAVE_API_KEY  → Brave Search API
 *   3. Bing 的 RSS 出口（免 key，机器接口）
 *   4. DuckDuckGo HTML 端点（免 key；非官方，结构变更即失败）
 *
 * 每一源各有死线 `SOURCE_TIMEOUT_MS`。这条不是优化而是必需：2026-09-28 实测本机到 DDG
 * 是**连不上并挂住 21 秒**（curl 000 / Node UND_ERR_CONNECT_TIMEOUT），没有死线时一个
 * 不可达的源会把整次工具调用吊死，调用方看到的就是「工具没反应」。
 * 免 key 的两个源都是给浏览器/机器用的公开出口，本机网络与风控都可能掐断它们 —— 所以
 * 失败文案必须点名试过哪些源、并指路配 key，不能只回一句「搜索失败」。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
const FETCH_MAX_BYTES = 24_000
/** 单个搜索源的死线：超过就当这源不可用，落到下一源（整工具最坏 ≈ 源数 × 本值） */
const SOURCE_TIMEOUT_MS = 9000
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OpenAziya-Agent/1.0'

/** HTML → 可读文本（去 script/style/标签 + 常见实体解码 + 折叠空白） */
/** 把调用方的 signal 与「这一源自己的死线」并成一个信号（任一触发都中止该源） */
function sourceSignal(outer?: AbortSignal): AbortSignal {
  const inner = AbortSignal.timeout(SOURCE_TIMEOUT_MS)
  return outer && typeof (AbortSignal as unknown as { any?: unknown }).any === 'function'
    ? AbortSignal.any([outer, inner])
    : inner
}

function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\s+|\s+$/g, '')
}

/**
 * 引用要求。**跟着结果**而不是只写在自述里：自述离那次调用太远（模型读完十条就开始复述），
 * 这一句紧挨着 URL 才带得进出处。形状读实自 Trae CN 引擎里的 `web_citation_guideline`
 * （装机取证 `ai_agent.dll` 偏移 165534826：一句 "you MUST follow the citation format guideline
 * defined in the 'web_citation_guideline' tag"）—— 对面把"用了检索结果就必须按格式给出处"写成了一条要求。
 */
export const SEARCH_CITATION_NOTE =
  '\n\n引用要求：用到上面任何一条结论时，请在答复里把对应的 URL 一起给出（形如 [标题](URL)），'
  + '不要只转述内容 —— 没有出处的内容无法复核。'

/** 抓取那一条的引用要求：把**这次抓的 URL** 原样写进要求里，省得模型去别处找出处 */
export function fetchCitationNote(url: string): string {
  return `\n\n引用要求：以上正文来自 ${url}，答复里用到它时请把该 URL 作为出处给出。`
}

/** web_fetch — 抓取 URL 转文本 */
export const webFetchTool: AgentTool = {
  name: 'web_fetch',
  description:
    'Fetch an HTTP(S) URL and return its content decoded as plain text (HTML is stripped to readable text, truncated). ' +
    'Use it to read documentation pages, articles, or API responses. ' +
    'Anything you take from it must be cited by this URL in your reply.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '完整 URL（须 http/https）' },
      max_chars: { type: 'number', description: '返回正文最大字符数（默认 8000，上限 24000）' },
    },
    required: ['url'],
  },
  dangerous: true,
  // 2026-09-27：界面上那个「允许联网」勾选项此前全仓零消费者（关掉照样发请求）。
  // 现在它是一件注册表事实，判定与危险闸合流在同一处（runtime/agent/tool-perms.ts）。
  requiresNetwork: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const url = String(args.url || '').trim()
    if (!/^https?:\/\//i.test(url)) throw new Error('url 必须以 http/https 开头')
    const maxChars = Math.min(FETCH_MAX_BYTES, Math.max(200, Number(args.max_chars) || 8000))
    const resp = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5' },
      signal: ctx?.signal,
      redirect: 'follow',
    })
    const ctype = resp.headers.get('content-type') || ''
    const raw = await resp.text()
    const isHtml = /text\/html/i.test(ctype) || /^\s*<(!doctype|html)/i.test(raw)
    const body = isHtml ? htmlToText(raw) : raw
    const truncated = body.length > maxChars
    return {
      __text:
        `[${resp.status}] ${url}\n` +
        `content-type: ${ctype || 'unknown'}\n\n` +
        body.slice(0, maxChars) +
        (truncated ? `\n\n[truncated at ${maxChars} chars — re-fetch with larger max_chars if needed]` : '') +
        fetchCitationNote(url),
    }
  },
}

interface SearchHit {
  title: string
  url: string
  snippet: string
}

/** Tavily API（环境变量 TAVILY_API_KEY） */
async function searchTavily(query: string, apiKey: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const resp = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, query, max_results: 8, search_depth: 'basic' }),
    signal,
  })
  if (!resp.ok) throw new Error(`Tavily HTTP ${resp.status}`)
  const data = (await resp.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> }
  return (data.results || [])
    .filter((r) => r.url)
    .map((r) => ({ title: String(r.title || ''), url: String(r.url), snippet: String(r.content || '').slice(0, 300) }))
}

/** Brave Search API（环境变量 BRAVE_API_KEY） */
async function searchBrave(query: string, apiKey: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const resp = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=8`, {
    headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey },
    signal,
  })
  if (!resp.ok) throw new Error(`Brave HTTP ${resp.status}`)
  const data = (await resp.json()) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } }
  return (data.web?.results || [])
    .filter((r) => r.url)
    .map((r) => ({ title: String(r.title || ''), url: String(r.url), snippet: String(r.description || '').replace(/<[^>]+>/g, '').slice(0, 300) }))
}

/** DuckDuckGo HTML 端点（免 key 兜底；非官方接口，结构变更即失败 → 如实报错） */
async function searchDuckDuckGo(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const resp = await fetch('https://html.duckduckgo.com/html/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA },
    body: new URLSearchParams({ q: query }).toString(),
    signal: sourceSignal(signal),
  })
  if (!resp.ok) throw new Error(`DuckDuckGo HTTP ${resp.status}`)
  const html = await resp.text()
  const hits: SearchHit[] = []
  const re = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>)?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && hits.length < 8) {
    let url = m[1]
    const um = /uddg=([^&]+)/.exec(url)
    if (um) url = decodeURIComponent(um[1])
    if (!/^https?:\/\//i.test(url)) continue
    hits.push({
      title: htmlToText(m[2]).slice(0, 160),
      url,
      snippet: m[3] ? htmlToText(m[3]).slice(0, 300) : '',
    })
  }
  if (!hits.length) throw new Error('DuckDuckGo 解析到 0 条结果（页面结构可能已变更）')
  return hits
}

/**
 * Bing 的 RSS 出口（免 key）。刻意不抓搜索结果页：那是给浏览器渲染的，结构随时改；
 * `format=rss` 是它自己给机器的出口，字段稳定（title/link/description）。
 */
async function searchBing(query: string, signal?: AbortSignal): Promise<SearchHit[]> {
  const resp = await fetch(`https://www.bing.com/search?format=rss&ensearch=1&q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': UA },
    signal: sourceSignal(signal),
  })
  if (!resp.ok) throw new Error(`Bing HTTP ${resp.status}`)
  const xml = await resp.text()
  const hits: SearchHit[] = []
  const tag = (block: string, name: string): string => {
    const x = new RegExp('<' + name + '[^>]*>([\s\S]*?)</' + name + '>', 'i').exec(block)
    return x ? htmlToText(x[1]) : ''
  }
  const re = /<item>([\s\S]*?)<\/item>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) && hits.length < 8) {
    const url = tag(m[1], 'link') || tag(m[1], 'url')
    if (!/^https?:\/\//i.test(url)) continue
    hits.push({ title: tag(m[1], 'title').slice(0, 160), url, snippet: tag(m[1], 'description').slice(0, 300) })
  }
  if (!hits.length) throw new Error('Bing RSS 解析到 0 条（该出口变更，或这个词真没结果）')
  return hits
}

/** web_search — 联网搜索 */
export const webSearchTool: AgentTool = {
  name: 'web_search',
  description:
    'Web search. Returns a list of results (title / url / snippet). ' +
    'Backend picks the first available provider: TAVILY_API_KEY → Brave (BRAVE_API_KEY) → DuckDuckGo (keyless fallback). ' +
    'Cite the URL of every result you rely on.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: '搜索关键词（可用任意语言）' },
    },
    required: ['query'],
  },
  dangerous: true,
  requiresNetwork: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const query = String(args.query || '').trim()
    if (!query) throw new Error('query 不能为空')
    const attempts: Array<{ name: string; run: () => Promise<SearchHit[]> }> = []
    const tavily = process.env.TAVILY_API_KEY
    const brave = process.env.BRAVE_API_KEY
    if (tavily) attempts.push({ name: 'tavily', run: () => searchTavily(query, tavily, ctx?.signal) })
    if (brave) attempts.push({ name: 'brave', run: () => searchBrave(query, brave, ctx?.signal) })
    attempts.push({ name: 'bing', run: () => searchBing(query, ctx?.signal) })
    attempts.push({ name: 'duckduckgo', run: () => searchDuckDuckGo(query, ctx?.signal) })
    const errors: string[] = []
    for (const a of attempts) {
      try {
        const hits = await a.run()
        const lines = hits.map((h, i) => `${i + 1}. ${h.title || '(无标题)'}\n   ${h.url}${h.snippet ? `\n   ${h.snippet}` : ''}`)
        return { __text: `搜索「${query}」（via ${a.name}）— ${hits.length} 条结果：\n\n${lines.join('\n')}${SEARCH_CITATION_NOTE}` }
      } catch (e) {
        errors.push(`${a.name}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    throw new Error(
      `所有搜索源均失败（已按顺序试过：${attempts.map((x) => x.name).join(' → ')}；每源上限 ${SOURCE_TIMEOUT_MS / 1000}s）：\n${errors.join('\n')}\n`
      + '—— 免 key 的源是给浏览器/机器用的公开出口，本机网络或风控都可能掐断它们；'
      + '要稳定结果请在 .env 配一个 API key（一行即可）：TAVILY_API_KEY=sk-tavily-xxx（推荐）或 BRAVE_API_KEY=brave-xxx；配了即生效无需重启，API 源排最前，免 key 源兜底。'
    )
  },
}
