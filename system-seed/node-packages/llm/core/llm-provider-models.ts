/**
 * provider-models.ts — 「一位提供方此刻有哪些可选模型」的**唯一实现**（，2026-09-30）。
 *
 * 为什么要有这个文件（三条实测不等价，而这三处此前**一把锁都没有**）：
 * ① 输入栏 pill 取 `custom_models` **否则** `models`（二选一，永不合并）；
 * ② 设置页那五行「角色模型」与助手档案卡只吃 `models`；
 * ③ 三处都不认「启用」开关与「永久隐藏」—— 因为 `GET /api/providers/summary` 此前
 *    **根本不输出这两个键**（`buildProviderSummary` 里没有，`PUT /api/config` 也把它丢弃），
 *    于是设置页那句「禁用的提供方不进入对话模型下拉」是三方都落不了地的假话。
 * 更坏的一层：发现成功时 summary 会拿远端整表覆盖 `models`，所以**在设置里删掉一条模型，
 * 下一拍它又被塞回来** —— 这就是用户报的「刷新后又出现」的模型级版本。
 *
 * 本文件是零依赖的叶子模块（不 import HTTP 客户端、不 import Vue）：后端 `mock/server.ts`、
 * 路由、画布 widget 与三处前端下拉都从这里取同一份判据，谁也不许再各写一遍。
 */

/**
 * 一条模型记录。`context` / `maxOutput` 在设置页是自由文本输入（占位原文就写着「如 1M / 128000」），
 * 而 Ollama 目录里带的是数字 ⇒ 类型必须两者都收。写成 number 会让每个消费者自己撞一次类型错，
 * 或者更糟：为了过编译悄悄把用户填的字符串丢掉。
 */
export type ModelEntry =
  | string
  | { id: string; name?: string; context?: number | string; maxOutput?: number | string; image?: boolean; audio?: boolean; reasoning?: boolean; [k: string]: unknown }

export type ProviderScope = 'online' | 'local'

export function normalizeModel(m: ModelEntry): { id: string; name: string } {
  return typeof m === 'string' ? { id: m, name: m } : { id: m.id, name: m.name || m.id }
}

/**
 * 一条 Base URL 里「不是基址」的尾段。用户粘的是 curl 示例里的整条地址（这已经发生三次：
 * SenseNova、基元律动、llama.cpp），而应用的 OpenAI 兼容口会自己再拼一次 `/chat/completions`
 * ⇒ 打在 `.../v1/chat/completions/chat/completions` = **HTTP 404 目录未发现**，
 * 界面只说「我配好了但它不认」。
 *
 * 这里只剥**路由尾段**，绝不碰 `/v1`、`/v1beta` 这类版本段 —— 那是基址的一部分。
 */
const ROUTE_SUFFIXES = ['/chat/completions', '/completions', '/responses', '/messages', '/embeddings', '/models']

/**
 * 归一化 Base URL 的单点实现（保存、发现、测活三处共读这一份；散在三处就是三份迟早漂移的判据）。
 * 拿不准就原样返回：交出一个空地址或被剥坏的地址，比留着一个可能错的地址更坏。
 */
export function normalizeProviderBaseUrl(raw: unknown): string {
  let base = typeof raw === 'string' ? raw.trim() : ''
  if (!base) return ''
  while (base.endsWith('/')) base = base.slice(0, -1)
  if (!base) return ''
  for (const suf of ROUTE_SUFFIXES) {
    if (!base.toLowerCase().endsWith(suf)) continue
    const cut = base.slice(0, base.length - suf.length).replace(/\/+$/, '')
    const scheme = cut.indexOf('://')
    // 剥完还得剩个「协议 + 主机」才叫地址；否则说明用户给的就是整条端点，不动它
    if (scheme > 0 && cut.slice(scheme + 3).length) return cut
    return base
  }
  return base
}

/**
 * 「这一位到底需不需要密钥」的唯一判据。本地服务（Ollama / llama.cpp / vLLM 默认档）走
 * `optional`/`none` —— 没有这条判据时，界面上那颗状态点只看密钥在不在，于是每一位不需要密钥的
 * 本地提供方都永远显示「未配置密钥」，看起来像坏了（而它本来就是好的）。
 */
export function providerNeedsApiKey(p: { auth_type?: string } | null | undefined): boolean {
  const a = String((p && p.auth_type) || 'api-key')
  return a !== 'optional' && a !== 'none'
}

/** 一位提供方「此刻算数」的模型清单所需的最小形状（ProviderSummary 的结构子集） */
export interface ProviderLike {
  models?: ModelEntry[] | null
  custom_models?: (string | ModelEntry)[] | null
  models_disabled?: string[] | null
}

export interface ModelGroup {
  providerId: string
  providerName: string
  scope: ProviderScope
  models: Array<{ id: string; name: string }>
}

/**
 * 合并 `models`（内置目录 / 实时发现的结果）与 `custom_models`（用户手加的）→ 按 id 去重（先到先得，
 * 所以 `models` 那份的名字赢）→ 扣掉 `models_disabled`。
 *
 * `models_disabled` 是**最后一道**过滤而不是第一道：它挡的正是「你在编辑态删掉的那条，
 * 下一拍又被远端目录塞回来」。它不参与别的判据，所以隐藏一条 ≠ 删掉那条的存储值 ——
 * 设置页仍要看得见存了什么（否则用户没法恢复），只有**选择面**不出现它。
 */
export function providerModelsOf(p: ProviderLike | null | undefined): Array<{ id: string; name: string }> {
  const hidden = new Set((Array.isArray(p?.models_disabled) ? p.models_disabled : []).map((s) => String(s)))
  const out: Array<{ id: string; name: string }> = []
  const seen = new Set<string>()
  for (const list of [p?.models || [], p?.custom_models || []]) {
    for (const raw of list || []) {
      if (!raw) continue
      const { id, name } = normalizeModel(raw as ModelEntry)
      if (!id || seen.has(id) || hidden.has(id)) continue
      seen.add(id)
      out.push({ id, name: name || id })
    }
  }
  return out
}

/** 只要 id 的那一面（画布 combo 候选、落库清单、图上的下拉都用这个口径） */
export function providerModelIdsOf(p: ProviderLike | null | undefined): string[] {
  return providerModelsOf(p).map((m) => m.id)
}

export type ModelRow = { id: string; name: string; [k: string]: unknown }

/**
 * 把摘要里的两份来源拆干净：**目录**（内置/端点发现）与**手加**（用户自己填的）。
 *
 * 为什么要在编辑态水合时拆（）：`GET /api/providers/summary` 在发现成功时会把 `custom_models`
 * 并进 `models` 一起回（那是给下拉用的合并口径，是对的），于是编辑框若照单全收进 `models`，
 * 下一次保存就把用户手加的那几条整体搬进 `models` —— 而那个位置正会被**下一次发现替换掉**。
 * 「我加的模型又没了」就是这么来的。减法只在这里做一次，两个消费方（编辑态与下拉）各读各的。
 *
 * 附加位（context / maxOutput）原样保留：那是用户填的值，归一化成 {id,name} 就是把它们丢掉。
 */
/** 「这一格填没填」的唯一判据：null/undefined/空串/纯空白都算没填。 */
function isBlankField(v: unknown): boolean {
  return v === undefined || v === null || String(v).trim() === ''
}

export function splitModelSources(p: { models?: unknown; custom_models?: unknown } | null | undefined): { catalog: ModelRow[]; hand: ModelRow[] } {
  const toRow = (m: unknown): ModelRow => {
    if (typeof m === 'string') return { id: m.trim(), name: m.trim() }
    if (!m || typeof m !== 'object') return { id: '', name: '' }
    const o = m as Record<string, unknown>
    const id = String(o.id || '').trim()
    return { ...o, id, name: String(o.name || id) } as ModelRow
  }
  // 不是数组就当作没有：盘上那份是用户可编辑的文档，形状不对时这一格要退成空表而不是把整次读取炸掉
  const asArr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const hand = asArr(p?.custom_models).map(toRow).filter((r) => r.id)
  const catalogAll = asArr(p?.models).map(toRow).filter((r) => r.id)
  /**
   * 同一个 id 同时出现在两份里（历史数据，LocalEngine 的 custom-6 就是这样）：
   * 手加那份会被展示成唯一一行，而它可能是没有「上下文窗口/最大输出」的旧行。
   * 只按手加那份读 ⇒ 设置页明明填过也显示未知。这里把目录那份的非空附加位补进手加行，
   * **不新增行、不改 id/显示名**，只在空白格上补值（用户填过的那一份永远优先）。
   */
  const catalogById = new Map(catalogAll.map((r) => [r.id, r]))
  const mergedHand = hand.map((h) => {
    const c = catalogById.get(h.id)
    if (!c) return h
    const merged: ModelRow = { ...c, ...h }
    for (const k of ['context', 'maxOutput']) {
      if (isBlankField(h[k]) && !isBlankField(c[k])) merged[k] = c[k]
    }
    return merged
  })
  const handIds = new Set(hand.map((r) => r.id))
  const catalog = catalogAll.filter((r) => !handIds.has(r.id))
  return { catalog, hand: mergedHand }
}

/**
 * 设置页那两格（上下文窗口 / 最大输出）是**自由文本**，占位原文就写着「如 1M / 128000」「如 256K」。
 * 折成整数只在这一处：谁再去 `Number(那格)`，"256K" 就是 NaN，用户填了等于没填（假开关第二种死法）。
 * 进制按十位读（k=1000、m=1,000,000）—— 与界面 `fmtTokStat` 除以 1000 同一把尺，别一边二进制一边十进制。
 */
export function parseTokenField(v: unknown): number {
  const s = String(v ?? '').trim().toLowerCase().replace(/[,\s_]/g, '')
  if (!s) return 0
  const m = /^(\d+(?:\.\d+)?)([km])?$/.exec(s)
  if (!m) return 0
  const n = Number(m[1])
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.round(n * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1))
}

/**
 * 按 id 取某一枚模型的**整行**（含 `context` / `maxOutput` 这些附加位）。
 * 为什么单开一条：`providerModelsOf` 只回 `{id,name}`，拿它读「上下文窗口」那一格
 * 永远读到 undefined —— 设置页填了也没人认账（2026-10-23 离盘活后端实测抓出来的）。
 */
export function providerModelRowOf(p: { models?: unknown; custom_models?: unknown } | null | undefined, id: string): ModelRow | undefined {
  const want = String(id || '')
  if (!want) return undefined
  const { catalog, hand } = splitModelSources(p)
  return hand.find((r) => r.id === want) || catalog.find((r) => r.id === want)
}

/**
 * 展示分类的唯一实现（用户 2026-10-27 重划）：**本地 = 应用自己的运行时直接加载模型文件跑的那一种**，
 * 唯一判据是 base_url 走应用内代理口（内置 llama.cpp，见下面 isBuiltinLlamaProvider）。
 * 其余一律在线 —— **包括本机回环上的第三方引擎**（Ollama :11434 / LocalEngine :8091 / vLLM / LM Studio）：
 * 它们吃的是 OpenAI 协议端点、不依赖本仓运行时，所以不再算"本地"。
 * ⚠ 这一格**故意不读存量 `p.scope`**：那条值是旧划法写进 providers.json 的（ollama 当年被判成本地），
 * 继续读它就是让盘上的旧分类决定今天的界面。读时归一、不写盘迁移（与 comfy settings 同一条策略）。
 * 判据只住这一处：设置页页签、模型下拉档位、临时会话挑本地模型、后端 summary 全部共读它。
 */
export function providerScopeOf(p: { base_url?: unknown; scope?: ProviderScope } | null | undefined): ProviderScope {
  return isBuiltinLlamaProvider(p && p.base_url) ? 'local' : 'online'
}

/**
 * 这一位是不是「应用自己拉起并持有的内置 llama.cpp 运行时」—— base_url 走应用后端的
 * 代理口 `/api/llama/p/<内部端口>/v1`（端口是分配出来的，所以只认路径段不认端口号）。
 * 与「本机外接 API」（用户自己另跑的引擎，base_url 直指它）是**两类来源**：
 * 前者的模型清单=盘上名册、上下文窗口=槽上实际载了多少，都由运行时说了算；
 * 后者是普通 OpenAI 兼容位，清单靠端点发现。判据只在这里写一遍，选择器分组与后端共读。
 */
export function isBuiltinLlamaProvider(baseUrl: unknown): boolean {
  return String(baseUrl || '').includes('/api/llama/p/')
}

/**
 * 内置 llama.cpp 的窗口缺省值（用户 2026-11-07 裁定：窗口以模型设置为唯一来源，
 * 设置那一格没填时按 256K，而不是退回引擎驻留的 8K）。
 * 这个字面量只在这里写一遍；`serve` / 自愈 / 显示的取值顺序统一由
 * `lib/context-window.ts` 裁定（本文件只提供数值，不再各自拼一套优先级）。
 * 数值口径对齐 DeepSeek harness（用户 2026-11-07 裁定「它里面是什么，我们就对应着什么」）：
 * DSH `ui-settings-models/src/client/DeepSeekModelsEditor.tsx` 的 `parseCapacity` 明确
 * `CAPACITY_SCALE = { k: 1_000, m: 1_000_000 }`，测试原话「1M is 1000K, not 1024K:
 * capacities are quoted in decimal」⇒ **256K = 256000**，不是 262144。
 * 缺省值必须和 `parseTokenField('256K')` 同一把尺，否则「留空」和手填 256K 差 144 个 token。
 */
export const DEFAULT_LOCAL_CONTEXT_TOKENS = 256000

/**
 * 设置里**用户真填了**的窗口值（0 = 留空）。
 * 「填了」与「留空」必须分得开：装不下时自动降到这颗跑得动的上限**只允许发生在留空**——
 * 填了就一个字都不许改。缺省档的补位归 `lib/context-window.ts` 的 `localContextTarget`，
 * 本函数只回答「用户填了没有」。
 */
export function explicitContextOf(
  providers: Record<string, { base_url?: unknown; enabled?: boolean; models?: unknown; custom_models?: unknown } | null | undefined> | null | undefined,
  model: string,
): number {
  const want = String(model || '').trim()
  if (!want) return 0
  const list = Object.values(providers || {}).filter((p) => p && p.enabled !== false)
  const ordered = [...list.filter((p) => isBuiltinLlamaProvider(p!.base_url)), ...list.filter((p) => !isBuiltinLlamaProvider(p!.base_url))]
  for (const p of ordered) {
    const n = parseTokenField(providerModelRowOf(p, want)?.context)
    if (n > 0) return n
  }
  return 0
}

/** summary 里每一位提供方所需的最小形状（`ProviderSummary` 的结构子集，叶子模块不反向依赖 HTTP 层） */
export interface ProviderViewLike extends ProviderLike {
  display_name?: string
  enabled?: boolean
  scope?: ProviderScope
  base_url?: string
}

/**
 * `GET /api/providers/summary` 的 `providers` → 按提供方分组的可选项（三处下拉共读这一处）。
 *
 * `enabled === false` 的那位**整组**不出现 —— 这条判据在 pill 里早就写了，但此前 summary 不输出
 * 这个键，于是它恒假（禁用毫无作用）。本轮后端补上键，判据从此是真的。
 * 空清单的提供方不占一格（画出一个点不动的空分组，与 那条「不留点不动的死条目」同一条理由）。
 */
export function modelGroupsFromSummary(
  providers: Record<string, ProviderViewLike> | null | undefined,
): ModelGroup[] {
  const groups: ModelGroup[] = []
  for (const [pid, p] of Object.entries(providers || {})) {
    if (!p || p.enabled === false) continue
    const models = providerModelsOf(p)
    if (!models.length) continue
    const scope = providerScopeOf(p)
    // 2026-10-20 用户裁定「本地在线统一一个下拉、里面有分类」：组名带档位前缀。
    // 2026-10-26 再拆一档「内置」（应用自带的那台 llama.cpp，用户的原话：「我用的是我们自己的模型，
    //   而不是 API 的，现在混在一起」）。
    // 2026-10-27 重划：档位收成两档 —— 「内置」= 我们自己的运行时；其余全「在线」。
    //   原来那一档「本地」（本机外接的 Ollama/LocalEngine/vLLM）没有判据支撑了：它们和在线走的是同一类
    //   协议端点，只是地址在回环上（判据单点在 providerScopeOf，这里不再自己判一遍）。
    const scopeLabel = scope === 'local' ? '内置' : '在线'
    groups.push({
      providerId: pid,
      providerName: `${scopeLabel} · ${String(p.display_name || pid)}`,
      scope,
      models,
    })
  }
  return groups
}

/**
 * 模型下拉头部那排档位 tab 的推导：候选 group 带哪种前缀，就给哪几枚。
 * 「全部」恒有；「内置」只在该组真的存在时出现（没有内置运行时的人不占一格空 tab）。
 * 单点在这里：AnSelect、ProviderModelSelect、chat-input 输入栏三处共读，不许各写一份。
 */
export function scopeTabsOf(items: Iterable<{ group?: unknown }>): Array<{ key: string; label: string }> {
  let hasBuiltin = false
  for (const it of items) {
    if (String((it as { group?: unknown })?.group || '').startsWith('内置')) { hasBuiltin = true; break }
  }
  const tabs: Array<{ key: string; label: string }> = [{ key: '', label: '全部' }]
  if (hasBuiltin) tabs.push({ key: '内置', label: '内置' })
  tabs.push({ key: '在线', label: '在线' })
  return tabs
}

/**
 * 把「用户自己填过的高级字段」带回发现回来的那一版清单（的根因半）。
 *
 * 为什么需要：`/api/providers/summary` 在**实时发现成功**时用发现回来的行整段替换存的那份，
 * 而发现回来的行只有 `{id,name}` —— 设置页那两格「上下文窗口 / 最大输出」于是永远回读为空，
 * 用户填过再打开就是空的，一次保存还会把盘上的值洗掉（2026-10-23 实拍：填 128000，
 * 屏上仍是「~3.0K / 8.2K」，而那一格显示空白）。
 * 这里只按 id 把这两格搬回去，不改任何别的字段 —— 发现到的新行仍然原样进来。
 */
export function carryAdvancedFields(
  rows: Array<ModelEntry> | null | undefined,
  stored: Array<ModelEntry> | null | undefined,
): Array<{ id: string; name: string; context?: unknown; maxOutput?: unknown }> {
  const byId = new Map<string, Record<string, unknown>>()
  for (const raw of stored || []) {
    const m = (typeof raw === 'string' ? { id: raw, name: raw } : raw || {}) as Record<string, unknown>
    const id = String(m.id || '')
    if (!id) continue
    const prev = byId.get(id)
    if (!prev) { byId.set(id, { ...m }); continue }
    // 同一 id 存了两份（models + custom_models）时**只补空白格**：后一份的空串不许把
    // 前一份已经填好的窗口/输出抹掉 —— 那正是「设置里填了、界面上又变未知」的来源。
    for (const k of ['context', 'maxOutput']) {
      if (isBlankField(prev[k]) && !isBlankField(m[k])) prev[k] = m[k]
    }
  }
  return (rows || []).map((raw) => {
    const m = (typeof raw === 'string' ? { id: raw, name: raw } : { ...raw }) as Record<string, unknown>
    const id = String(m.id || '')
    const s = byId.get(id)
    if (s) {
      // 用户在设置里填过的优先（他要的就是"我说了算"）；发现回来的同名值不覆盖它。
      // 只搬**非空**的存值：空串是「这一格没填」，不是「把它清空」。
      for (const k of ['context', 'maxOutput']) if (!isBlankField(s[k])) m[k] = s[k]
    }
    return m as { id: string; name: string; context?: unknown; maxOutput?: unknown }
  })
}

/* ────────────────────────────────────────────────────────────────────────────
 * 起轮前的模型口径（P0-2，2026-11-08）
 *
 * 事故：派单给了助手「方小禾」，她会话的 meta.model 是 9 月残留的 `deepseek-v4-flash-0731`，
 * 名册 chatModel 是 `bonsai2-27b`，而 deepseek 提供方没配 key、清单里也没有那颗 id ⇒ 一轮 2.8 秒
 * 零工具零输出，却被当成完成。三件事必须各自钉死：
 *  ① 模型从哪来：名册 chatModel 是第一真相源，旧会话 meta.model 只在名册为空时兜底；
 *     用户今天**显式手选**的（`meta.modelSource === 'user'`）仍归用户，不可用时硬失败、绝不换回名册。
 *  ② 这颗模型此刻能不能跑：provider 有没有凭据、模型 id 在不在它的清单里。
 *  ③ 判据必须是纯函数：宿主（派单 / 起轮前）与测试共读同一份，不许各写一遍。
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * 模型 id 归一化 —— **只用于比对**，不改展示值、不写回任何存储。
 * 两种存量形态必须归一到同一条：路径型 id（`D:\models\Foo.gguf`）取末段；裸 `.gguf` 去后缀。
 * 清单侧与名册侧都走同一个函数，口径才不会一边折叠、一边不折叠（`siko` 那颗就是这种形状）。
 */
export function foldModelId(raw: unknown): string {
  let s = String(raw ?? '').trim()
  if (!s) return ''
  s = s.replace(/\\/g, '/')
  const cut = s.lastIndexOf('/')
  if (cut >= 0) s = s.slice(cut + 1)
  s = s.replace(/\.gguf$/i, '')
  return s.trim()
}

/** summary 里判定「可用」所需的最小形状（ProviderSummary 的结构子集） */
export interface ProviderHealthLike extends ProviderViewLike {
  api_key?: string
  auth_type?: string
  has_credentials?: boolean
  is_configured?: boolean
  config_status?: string
}

export interface ModelAvailabilityQuery {
  /** 要跑的那颗模型（名册/会话解析结果） */
  model: string
  /** 会话钉过的提供方（可空：空 = 由清单反查）；名册模型刻意不传，避免沿用旧会话钉的错位供方 */
  provider?: string
  /** `GET /api/providers/summary` 的 providers */
  providers: Record<string, ProviderHealthLike> | null | undefined
}

export interface ModelAvailability {
  ok: boolean
  /** 失败时是**原因**（不是「请重试」）；ok 时为空串 */
  reason: string
  /** ok 时 = 真会去用的那位；失败时为空串 */
  providerId: string
  providerName: string
  /**
   * ok 时 = 这一位的基址。P2（2026-11-08）证据链的最后一格：
   * 名册模型 → 反查出的 provider → 这一发真正要打的 base_url。
   * 三者同一处产出，才不用再靠「日志里有没有它」去猜请求打到了哪。
   */
  baseUrl: string
  /** 清单里供这颗模型的全部启用供方（>1 = 同一颗模型有多家可供） */
  candidates: string[]
}

/** 一位提供方此刻能不能真的发请求（凭据 + 配置状态；可选鉴权的本地服务不算缺 key） */
function providerUsable(p: ProviderHealthLike): { ok: boolean; reason: string } {
  if (p.is_configured === false || String(p.config_status || '') === 'needs_setup') {
    return { ok: false, reason: '配置未完成' }
  }
  if (providerNeedsApiKey(p) && p.has_credentials !== true && !String(p.api_key || '').trim()) {
    return { ok: false, reason: '缺少 API Key' }
  }
  return { ok: true, reason: '' }
}

function providerLabel(id: string, p: ProviderHealthLike | undefined): string {
  return String(p?.display_name || id || '')
}

/**
 * 这颗模型**此刻**能不能跑。三条判据按顺序：
 *  ① 模型为空 → 不可用（不许把空模型交给后端去「默认兜底」）；
 *  ② 会话钉了 provider → 只认那一位：它得存在、启用、配置可用、清单里有这颗 id；
 *  ③ 没钉 → 在全部启用供方里找；多家可供时按 id 排序取第一位**可用**的（稳定，不吃对象插入序）。
 * 清单读不回来（providers 为空）也算不可用 —— 那正是「拿读失败冒充读数」的反面。
 */
export function checkModelAvailability(q: ModelAvailabilityQuery): ModelAvailability {
  const model = String(q.model || '').trim()
  const fail = (reason: string, candidates: string[] = []): ModelAvailability =>
    ({ ok: false, reason, providerId: '', providerName: '', baseUrl: '', candidates })
  if (!model) return fail('没有指定模型（名册 chatModel 为空，会话也没有选中的模型）')
  if (!q.providers || !Object.keys(q.providers).length) return fail('读不到提供方清单，无法确认这颗模型可用')

  const key = foldModelId(model)
  const enabled = Object.entries(q.providers).filter(([, p]) => p && p.enabled !== false)
  const lists = enabled.map(([pid, p]) => ({
    pid,
    p,
    hit: providerModelsOf(p).some((m) => foldModelId(m.id) === key),
  }))
  const candidates = lists.filter((x) => x.hit).map((x) => x.pid)

  const pinned = String(q.provider || '').trim()
  if (pinned) {
    const p = q.providers[pinned]
    if (!p) return fail(`会话钉的提供方不存在：${pinned}`)
    if (p.enabled === false) return fail(`会话钉的提供方已停用：${pinned}`)
    const usable = providerUsable(p)
    if (!usable.ok) return fail(`提供方 ${providerLabel(pinned, p)} 不可用：${usable.reason}`, [pinned])
    const hit = providerModelsOf(p).some((m) => foldModelId(m.id) === key)
    if (!hit) return fail(`提供方 ${providerLabel(pinned, p)} 的清单里没有模型 ${model}`, [pinned])
    return { ok: true, reason: '', providerId: pinned, providerName: providerLabel(pinned, p), baseUrl: String(p.base_url || ''), candidates: [pinned] }
  }

  if (!candidates.length) return fail(`没有任何启用中的提供方供这颗模型：${model}`)
  for (const pid of [...candidates].sort()) {
    const p = q.providers[pid]!
    if (providerUsable(p).ok) {
      return { ok: true, reason: '', providerId: pid, providerName: providerLabel(pid, p), baseUrl: String(p.base_url || ''), candidates }
    }
  }
  const firstId = [...candidates].sort()[0]!
  const first = q.providers[firstId]!
  return fail(`供这颗模型的提供方都不可用：${providerLabel(firstId, first)}（${providerUsable(first).reason}）`, candidates)
}

export interface ChatModelPick {
  model: string
  /** roster = 名册；session-user = 用户显式手选；session-legacy = 名册为空时的旧会话兜底；none = 都没定 */
  source: 'roster' | 'session-user' | 'session-legacy' | 'none'
}

/**
 * 本轮该跑哪颗模型（用户 2026-11-08 拍板①/②）：
 *  · 用户显式手选（`modelSource === 'user'`）优先 —— 那代表"我现在就要这颗"，不可用要硬失败；
 *  · 否则名册 chatModel 是第一真相源（9 月残留的 `meta.model` 没有资格决定今天跑什么）；
 *  · 名册为空才回落到会话里的旧值（此时它是唯一线索，但也只是兜底）。
 */
export function resolveChatModel(input: {
  rosterModel?: unknown
  sessionMeta?: { model?: unknown; modelSource?: unknown } | null | undefined
}): ChatModelPick {
  const roster = typeof input.rosterModel === 'string' ? input.rosterModel.trim() : ''
  const meta = input.sessionMeta || {}
  const sessionModel = typeof meta.model === 'string' ? meta.model.trim() : ''
  if (sessionModel && String(meta.modelSource || '') === 'user') return { model: sessionModel, source: 'session-user' }
  if (roster) return { model: roster, source: 'roster' }
  if (sessionModel) return { model: sessionModel, source: 'session-legacy' }
  return { model: '', source: 'none' }
}
