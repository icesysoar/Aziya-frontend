/**
 * brain-node.ts — BRAIN 平台 Node 原生客户端（2026-10-05 立，P1-1 的真修法）：**python 那份的第二实现**，不是替代。
 * 现有真实通道 = 起 python 子进程跑 `brain/brain_client.py`（1258 行），而在 WorkBuddy 宿主里 `child_process.spawn` 对**任何**目标都返回
 * `EBUSY`（实测对照组：node 自身 / cmd / git 同样 EBUSY，非 python 专属）⇒ 后端报「未找到带 requests 的 python 解释器」、调用方回落确定性
 * mock（`digging` 的 engine 变 mock、`pyramid` 变 stale、`scope` 交不出字段清单）。**那 4 个解释器候选实测全部可用** ⇒ 问题不在候选链
 * （`brainPythonCandidates` 的设计是对的），而在「必须起子进程」这件事。本文件用 **Node 内置 fetch** 直连 BRAIN、实现同一份契约、不起任何子进程 ⇒ 在 WorkBuddy 里真实通道照样通；python 那条路**保留不动**（非沙箱宿主里它更完整：字段预检、年度校验的细节更多），两条实现对同一份契约负责。
 * 契约（与 python 侧 `--output` 同形，由 `routes-wq.ts` 的 `normalizeBrainBatch` 消费）：`{ ok, engine:'brain', region, universe, results:[…], quota_remaining,
 * evidence_log?, … }`，results 每条 = `{ alpha_id, expression, sharpe, fitness, turnover, returns, longCount, shortCount, self_corr, prod_corr, yearly_ok, status }`。
 * 诚实边界（本文件刻意不做的事）：证据取不到一律写 **-1**（未验证），绝不填 0 或编造 —— gate 的红线 8/9 只认真实值，0 会被读成「相关性最好」而放行（堵过的洞）；平台 4xx/5xx 一律把原文带出，不吞错。
 *   · 拿不到指标与「被限流」是��件事，rate_limited 位分开报。
 */
import fs from 'node:fs'
import path from 'node:path'
import { DATA_ROOT, WQ_BRAIN_CREDENTIALS_FILE } from '../../../src/core-runtime-data.ts'
// WQ 蓝图包已移除（用户裁定：只留两工作流）——判据本地桩，调用方走空集/404 语义
//
// ⚠️ 形状照原文（2026-11-23）：ZoneKey 是**结构体**（instrumentType/region/universe/delay 四元组），
//   parseAvailability 返回**数组**（ZoneKey[]）。桩成 `type ZoneKey = string` +
//   返回 `{ zones: [] }` ⇒ 调用点 `zones: parseAvailability(r.data)` 拿到对象而不是数组
//   ⇒ 跨区可用性读数整条是坏的（且 tsc 直接报 TS2322）。
const BRAIN_OPERATOR_NAMES = new Set<string>()

/** 一个可用设置（region × universe × delay 三元组 + 标的类型） */
interface ZoneKey {
  instrumentType: string
  region: string
  universe: string
  delay: number
}

/**
 * 从平台的 `data` 数组里抽出可用设置（原文 wq-blueprint/zone-availability.ts 的口径）。
 * ⚠️ **兜底只认一种已知形状，不猜**：没有 region/universe/delay 三者齐全的项直接丢 ——
 * 拿残缺的项去求交集，会得出一个「看起来有交集、实际投测必失败」的答案。
 */
const parseAvailability = (body: unknown): ZoneKey[] => {
  if (!body || typeof body !== 'object') return []
  const o = body as Record<string, unknown>
  // 平台实测在 `data`；官方代码在 7 个候选键里找（`data` 排最后）—— 收齐更抗改名。
  const cands = ['data', 'availability', 'availabilities', 'availableSettings', 'availabilityList', 'regionAvailability']
  let items: unknown[] = []
  for (const k of cands) {
    const v = o[k]
    if (Array.isArray(v)) { items = v; break }
    if (v && typeof v === 'object') {
      const nested = (v as Record<string, unknown>).availability ?? (v as Record<string, unknown>).items ?? (v as Record<string, unknown>).list
      if (Array.isArray(nested)) { items = nested; break }
    }
  }
  if (!Array.isArray(items)) return []
  const out: ZoneKey[] = []
  const seen = new Set<string>()
  for (const it of items) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue
    const x = it as Record<string, unknown>
    const region = String(x.region ?? x.regionCode ?? '')
    const universe = String(x.universe ?? x.universeName ?? '')
    const delay = Number(x.delay ?? x.lag)
    if (!region || !universe || !Number.isFinite(delay)) continue
    // ★ 平台 data 项里没有 instrumentType ⇒ 统一 EQUITY（这是平台自己隐含的口径）。
    const z: ZoneKey = { instrumentType: String(x.instrumentType ?? x.instrument_type ?? 'EQUITY'), region, universe, delay }
    const k = [z.instrumentType || 'EQUITY', z.region, z.universe, z.delay].join('|')
    if (seen.has(k)) continue
    seen.add(k)
    out.push(z)
  }
  return out
}
/** 算子预检（与 python brain_client.scan_operators 同源口径）：在烧仿真配额前剔出平台没有的算子。
 *  Node 通道此前没有这一道 ⇒ 坏算子（如把 `ts_returns` 写成 `returns`）直打 BRAIN，
 *  父模拟 ERROR + 配额照扣、alpha id 直接丢（2026-10-06 实战首跑即撞）。
 *  名单用核心 84 件（BRAIN_OPERATOR_NAMES）；WQ_SKIP_OP_PREFLIGHT=1 可绕过（与 python 同名）。 */
const OP_CALL_RE = /\b([a-z][a-z0-9_]*)\s*\(/g
function scanOperators(expr: string): string[] {
  const calls = expr.match(OP_CALL_RE) || []
  const names = calls.map((m) => m.replace(/\s*\($/, ''))
  const unknown = names.filter((n) => !BRAIN_OPERATOR_NAMES.has(n))
  return [...new Set(unknown)]
}
function opPreflightEnabled(): boolean {
  return !['1', 'true', 'yes'].includes((process.env.WQ_SKIP_OP_PREFLIGHT || '').toLowerCase())
}

export const BRAIN_API = 'https://api.worldquantbrain.com'

/** 找凭据：与 brain_client.find_credentials 同源口径（显式 env 优先，再盘上文件） */
export function findBrainCredentials(
  env: NodeJS.ProcessEnv = process.env,
): { email: string; password: string } {
  const envUser = String(env.WQ_USERNAME || '').trim()
  const envPass = String(env.WQ_PASSWORD || '').trim()
  if (envUser && envPass) return { email: envUser, password: envPass }
  // 落点改共读 runtime-data 那两个常量（2026-10-04 那一轮已经把凭据迁进隐私根，
  // 而这一处还按 `process.cwd()` 自己拼 —— runtime-data.ts 的分派铁律写的就是这一族：
  // 「隐私子树的落点一律走本文件常量」。两种锚法在壳里会分家（§4 例外 1 那条：cwd 不可靠），
  // 离盘实例（AZIYA_PRIVATE_ROOT/AZIYA_DATA_ROOT）更是直接读错地方。
  // 语义照旧两步：先隐私根新位，再共享根旧位（半迁移状态不断）。
  // 原来那个 `repoRoot = process.cwd()` 形参删掉了：6 处调用（本文件 5 + routes-wq 1，实测 grep）
  // **没有一处**传它，
  // 而留着它就要在候选里再拼一遍 `'data'`/`'.aziya'` 两条字面量 —— 等于把这条闸要防的
  // 第二注册处亲手留在原地。真要为测试注入路径，该传的是凭据本身（`deps.creds` 那一条口已经有了）。
  const candidates = [WQ_BRAIN_CREDENTIALS_FILE, path.join(DATA_ROOT, 'wq-brain', 'credentials.json')]
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue
      const data = JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, '')) as Record<string, unknown>
      const creds = (data.credentials && typeof data.credentials === 'object' ? data.credentials : data) as Record<string, unknown>
      const vals = Object.values(creds)
      const cred = (vals[0] && typeof vals[0] === 'object' ? vals[vals.length - 1] : creds) as Record<string, unknown>
      const email = String(cred?.email || '')
      const password = String(cred?.password || '')
      if (email && password) return { email, password }
    } catch { /* 换下一个路径 */ }
  }
  return { email: '', password: '' }
}

/** 会话 cookie 罐：Node fetch 不自动维护 cookie，手动收放 */
class Session {
  private cookies = new Map<string, string>()
  header(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
  }
  absorb(res: Response): void {
    const raw = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    for (const line of raw) {
      const [pair] = line.split(';')
      const idx = pair.indexOf('=')
      if (idx <= 0) continue
      const k = pair.slice(0, idx).trim()
      const v = pair.slice(idx + 1).trim()
      if (k) this.cookies.set(k, v)
    }
  }
  clear(): void { this.cookies.clear() }
}

export interface BrainSettings {
  instrumentType: string; region: string; universe: string; delay: number; decay: number
  neutralization: string; truncation: number; pasteurization: string; unitHandling: string
  nanHandling: string; maxTrade: string; maxPosition: string; language: string
  visualization: boolean; startDate: string; endDate: string
}

/** 设置构造：与 brain_client.build_settings 逐字段一致（不另立第二套口径） */
function buildBrainSettings(
  region: string, universe: string, delay: number, decay: number, neutralization: string,
): BrainSettings {
  const maxTrade = ['ASI', 'JPN', 'HKG', 'KOR', 'TWN'].includes(region.toUpperCase()) ? 'ON' : 'OFF'
  return {
    instrumentType: 'EQUITY', region, universe, delay, decay, neutralization,
    truncation: 0.08, pasteurization: 'ON', unitHandling: 'VERIFY', nanHandling: 'ON',
    maxTrade, maxPosition: 'OFF', language: 'FASTEXPR', visualization: false,
    startDate: '2019-01-01', endDate: '2023-12-31',
  }
}

/** 按条设置覆盖：只认 buildBrainSettings 已有的键（平台对整批 400，拼错的键会连坐） */
function mergeBrainSettings(base: BrainSettings, ov?: Record<string, unknown>): { settings: BrainSettings; skipped: string[] } {
  const out: Record<string, unknown> = { ...base }
  const skipped: string[] = []
  const keys = new Set(Object.keys(base))
  for (const [k, v] of Object.entries(ov || {})) {
    if (keys.has(k) && v !== null && v !== '') out[k] = v
    else skipped.push(k)
  }
  return { settings: out as unknown as BrainSettings, skipped }
}

export interface BrainResultRow {
  /** 表达式文本。键名是 `expr`（不是 expression）—— normalizeBrainBatch 按 `r.expr` 读，
   *  python 侧历史输出也是这个键；这里写 expression 会被归一化读成空表达式。 */
  expr: string
  alpha_id: string
  ok: boolean
  sharpe: number; fitness: number; turnover: number
  returns: number; longCount: number; shortCount: number
  self_corr: number; prod_corr: number; yearly_ok: number
  checks_count: number; checks_pending: boolean; checks_waited_s: number
  check_failed: string[]; check_warning: string[]
  two_year_sharpe: number; two_year_source?: string
  status: string; error?: string
  /**
   * `status` 是不是**平台亲口说的**（true = 来自 `GET /alphas/{id}` 顶层 status）。
   * false = 我们没问到，只是拿 'UNSUBMITTED' 顶着。
   *
   * 为什么必须有这一位：提交判断要的是「平台现在是什么态」，而 `status` 字段
   * 为了兼容老调用方不能改成 nullable（一改就是全链路类型级联）。于是用**一个额外位**
   * 把「值的来源」讲清楚——这与 gate 里 `ev()` 把 null 与 0 分开是同一条纪律：
   * 「没证据」和「证据是 X」必须是两个可区分的状态。
   */
  status_verified?: boolean
}

export interface BrainRunOpts {
  expressions: string[]
  region: string
  universe: string
  delay: number
  decay: number
  neutralization: string
  evidence_min_sharpe: number
  settings_overrides?: Record<string, Record<string, unknown>>
  /** 取证预算（秒）。与 python 侧 WQ_EVIDENCE_BUDGET_S 同义，独立于仿真耗时。 */
  evidence_budget_s?: number
  poll_timeout_s?: number
  /** 父批流水线并发（1..8，缺省 1=串行；env WQ_CHUNK_PARALLEL 兜底）。
   *  与 python 侧 brain_client 的 n_jobs 同名同义 —— 面板一个旋钮，两条通道同吃。 */
  n_jobs?: number
}

const UNVERIFIED = -1

async function loginBrain(
  creds: { email: string; password: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; session?: Session; error?: string }> {
  if (!creds.email || !creds.password) return { ok: false, error: '没有凭据（.aziya/wq-brain/credentials.json 或 WQ_USERNAME/WQ_PASSWORD）' }
  const s = new Session()
  try {
    const res = await fetchImpl(`${BRAIN_API}/authentication`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${creds.email}:${creds.password}`).toString('base64')}` },
    })
    s.absorb(res)
    if (res.status !== 201) return { ok: false, error: `登录失败 ${res.status}：${(await res.text()).slice(0, 200)}` }
    return { ok: true, session: s }
  } catch (e) {
    return { ok: false, error: `登录请求异常：${e instanceof Error ? e.message : String(e)}` }
  }
}

interface GetJson { status: number; data: unknown; limited: boolean }

async function getJson(s: Session, url: string, tries = 3, fetchImpl: typeof fetch = fetch): Promise<GetJson> {
  for (let i = 0; i < Math.max(1, tries); i++) {
    let limited = false
    try {
      const res = await fetchImpl(url, { headers: { Cookie: s.header() } })
      if (res.status === 429) { limited = true; await sleep(20 * (i + 1)); continue }
      const text = await res.text()
      let data: unknown = null
      try { data = text ? JSON.parse(text) : null } catch { data = null }
      return { status: res.status, data, limited }
    } catch (e) {
      if (i === tries - 1) return { status: 0, data: { error: e instanceof Error ? e.message : String(e) }, limited: false }
      await sleep(2_000)
    }
  }
  return { status: 0, data: null, limited: true }
}

function sleep(ms: number): Promise<void> { return new Promise((r) => setTimeout(r, ms)) }

/**
 * 把父模拟的失败原因说人话。
 *
 * 旧实现只读 `parent.error`（实测恒为空串），于是调用方看到的是
 * 「父模拟 ERROR：」——后面什么都没有，等于**平台已经把根因说给你了、你却读不到**。
 * 实战代价：整批 8 条全 ERROR 时无法区分是「字段在 delay=1 不存在」还是「表达式语法错」，
 * 于是只能一轮轮盲改表达式重烧配额。
 *
 * 平台把原因放在好几个地方（实测过 error / message / children[].message / message 里带
 * 字段名与 delay 信息），所以这里按**多个候选键**依次捞，并附一小段原始体供定位。
 */
function describeParentError(parent: Record<string, unknown>): string {
  const parts: string[] = []
  const push = (v: unknown): void => {
    if (v === undefined || v === null) return
    const t = typeof v === 'string' ? v : JSON.stringify(v)
    const s = String(t).trim()
    if (s && s !== '{}' && s !== 'null' && s !== '[]' && !parts.includes(s.slice(0, 300))) parts.push(s.slice(0, 300))
  }
  push(parent.error)
  push(parent.message)
  push(parent.messages)
  push(parent.reason)
  push(parent.detail)
  const kids = Array.isArray(parent.children) ? parent.children : []
  for (const c of kids.slice(0, 4)) {
    if (c && typeof c === 'object') {
      const o = c as Record<string, unknown>
      push(o.error); push(o.message); push(o.reason)
    } else if (typeof c === 'string' && c.length > 40) {
      push(c)
    }
  }
  if (!parts.length) {
    // 一个候选键都没命中 ⇒ 把父响应体原样带出去（去掉超长的进度字段），避免又变成空串。
    const brief: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(parent)) {
      if (k === 'children') continue
      const t = typeof v === 'string' ? v : JSON.stringify(v)
      brief[k] = String(t ?? '').slice(0, 120)
    }
    push(brief)
  }
  return parts.join(' ｜ ') || '(平台未给出失败原因)'
}

/** 父批装填上限（2026-11-14 实测：>4 的父批平台**静默截到 4、配额照扣**；旧值 10 已失效）。
 *  与 python 侧 brain_client.CHUNK_SIZE 是同一次实测 —— 两侧必须一起改，只改一侧就是
 *  「Node 通道白烧配额、python 通道省着」，账面上还看不出差在哪。 */
export const NODE_CHUNK_SIZE = 4
/** 单次调用最多拆多少个父批（fail-closed 防失控；20×4=80 条 = 旧口径一整轮的装填量）。 */
const NODE_MAX_PARENTS = 20

/** 轮询退避曲线（2026-11-17，与 python 侧 _poll_backoff 同一条曲线）：第 i 次等待的毫秒数。
 *  前几拍贴着 base（保住「先问再等」的时延语义），之后按 1.5× 指数爬到 cap 封顶 ——
 *  长模拟后段的 GET 量降一个量级（10 分钟父批 ~200→~30 个），完成感知最多晚 cap-base，
 *  对分钟级仿真不构成可感知差异。 */
function pollBackoff(i: number, baseMs: number, capMs: number): number {
  return Math.min(capMs, Math.max(500, baseMs) * Math.pow(1.5, i))
}

/** 有界并发池：一次最多 limit 个在飞，结果**按输入顺序**收账（out[i] 对应 items[i]）。
 *  与 executors.ts 的 runPool 同型 —— 那份在浏览器/节点执行器侧，这份在 mock 引擎侧，
 *  各自就地可用，不为共用一件去新建跨层 import（两个宿主的构建边界不同）。 */
async function runPoolBounded<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await fn(items[i], i)
    }
  })
  await Promise.all(workers)
  return out
}

/** 提交一批（1–4 条）。平台语义：1 条必须裸对象、≥2 条才用数组。
 *  装填上限随 2026-11-14 平台实测收紧（>4 静默截断照扣配额）——调用方先按
 *  NODE_CHUNK_SIZE 切片再进来，本函数不代切（切片点在 runBrainBatch 一处收口）。 */
async function submitChunk(
  s: Session, exprs: string[], base: BrainSettings, overrides: Record<string, Record<string, unknown>> | undefined,
  fetchImpl: typeof fetch,
): Promise<{ loc: string; error?: string; quota?: string }> {
  const payload = exprs.map((e) => {
    const { settings } = mergeBrainSettings(base, overrides?.[e])
    return { type: 'REGULAR', settings, regular: e }
  })
  const body = payload.length === 1 ? payload[0] : payload
  let res = await fetchImpl(`${BRAIN_API}/simulations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: s.header() },
    body: JSON.stringify(body),
  })
  let quota = res.headers.get('x-ratelimit-remaining') || undefined
  if (res.status === 429) {
    await sleep(20_000)
    res = await fetchImpl(`${BRAIN_API}/simulations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: s.header() },
      body: JSON.stringify(body),
    })
    quota = res.headers.get('x-ratelimit-remaining') || quota
  }
  if (res.status !== 201) return { loc: '', error: `提交 ${res.status}：${(await res.text()).slice(0, 200)}`, quota }
  return { loc: res.headers.get('Location') || '', quota }
}

/** 轮询父模拟到终态（先问再等，不做「进来就 sleep」） */
async function pollParent(s: Session, loc: string, maxWaitS: number, fetchImpl: typeof fetch): Promise<Record<string, unknown> | null> {
  const deadline = Date.now() + Math.max(1, maxWaitS) * 1000
  let i = 0
  for (;;) {
    const r = await getJson(s, loc, 1, fetchImpl)
    const jr = r.data as Record<string, unknown> | null
    if (jr && typeof jr === 'object') {
      const st = String(jr.status || '')
      if (['COMPLETE', 'ERROR', 'FAILED', 'WARNING', 'ABORTED'].includes(st)) return jr
    }
    if (Date.now() >= deadline) return null
    // 自适应间隔（2026-11-17）：前几拍贴 3s，1.5× 爬到 12s 封顶 ——
    // 长模拟后段少打 ~85% 的 GET，完成感知最多晚 9s。
    await sleep(pollBackoff(i++, 3_000, 12_000))
  }
}

/** 从父响应里取本批子模拟的 id 列表。返回的每一项都带 alpha_id（未出就是空串）。 */
function alphaIdsOf(parent: Record<string, unknown>, exprs: string[]): Array<{ alpha_id: string; expression: string }> {
  // ① 单条提交时父响应**直接含 `alpha` 字段**（平台裸对象语义），此时没有 children ——
  //    漏了这条分支，「本批只有一条」这个最常见的形状就会交回 0 条结果，
  //    而配额已经花掉了（实测：quota 4765→4743，results:[]）。
  // ② children 的元素**实测是字符串 id**（不是对象）：`"children": ["abc123", "def456"]`。
  //    原实现只读 `c.alpha || c.id`，字符串元素上这两个都是 undefined ⇒ 每条都 continue 掉
  //    ⇒ 又是「配额花了、结果空」。这一条是「成功 0/0 条」的真正根因（实测父响应 progress
  //    0.35 长时间不动，平台把子模拟放在 children 里；python 侧 poll_child 逐个续查，
  //    Node 侧首版没续查 + 没认字符串形态，于是两处叠加产出空结果）。
  const rawChildren = Array.isArray(parent.children) ? parent.children : []
  const ids: string[] = []
  if (rawChildren.length === 0 && parent.alpha) {
    ids.push(String(parent.id || ''))
  } else {
    for (const c of rawChildren) {
      if (typeof c === 'string' && c) ids.push(c)
      else if (c && typeof c === 'object') {
        const o = c as Record<string, unknown>
        const id = String(o.alpha || o.id || '')
        if (id) ids.push(id)
      }
    }
  }
  const out: Array<{ alpha_id: string; expression: string }> = ids.map((id, i) => ({
    alpha_id: id,
    expression: exprs[i] || '',
  }))
  // children 少于提交条数 = 平台没给这几条开子模拟。多出来的表达式**不许静默消失**：
  // 交回诚实失败行，否则调用方看到「回了 N 条」而它提交的是 M 条，配额已花。
  for (let i = out.length; i < exprs.length; i++) {
    out.push({ alpha_id: '', expression: exprs[i] })
  }
  return out
}

/**
 * 轮询**子**模拟直到拿到 alpha 或进入终态。
 * 必须有这一步：父模拟的 status 会**先于** children 全部完成就翻成 COMPLETE
 * （实测 progress 0.35 长时间不动随后 COMPLETE），只 GET 一次会把「还没跑完的子模拟」
 * 当成失败 ⇒ 实测投 3 条只回 0 条，配额白花。python 侧 poll_child 同此理由。
 * 先问再等（不预睡）：一批里的子是一起跑的，预睡纯排队，而那秒数从取证预算里扣。
 */
async function pollChild(s: Session, childId: string, maxWaitS: number, fetchImpl: typeof fetch): Promise<{ alpha_id: string; error: string }> {
  const deadline = Date.now() + Math.max(1, maxWaitS) * 1000
  let i = 0
  for (;;) {
    const r = await getJson(s, `${BRAIN_API}/simulations/${childId}`, 1, fetchImpl)
    const o = r.data as Record<string, unknown> | null
    if (o && typeof o === 'object') {
      if (o.alpha) return { alpha_id: String(o.alpha), error: '' }
      const st = String(o.status || '').toUpperCase()
      if (['ERROR', 'FAILED', 'CANCELLED'].includes(st)) {
        // 原因可能在这四个键的**任何一个**里（python 侧 2026-09-28 实测补的：
        // winsorize 第二参必须写具名 std=4，真相不在 `message` 而在别的键；
        // 只报「child ERROR」＝把唯一能自查的东西丢掉）。
        // Node 侧首版只读 `o.error` ⇒ 平台把原因写在 `message`/`result`/`reason` 时
        // 一律落进「平台未给原因」（实测 CANCELLED 三条里两条是这样）。
        // 口径与 python 侧 `poll_child` 同源：四键都扫、dict 也 JSON 化、取前 200 字。
        const reasons: string[] = []
        for (const k of ['message', 'error', 'result', 'reason']) {
          const val = o[k]
          if (typeof val === 'string' && val.trim()) reasons.push(val.trim())
          else if (val && typeof val === 'object') reasons.push(JSON.stringify(val).slice(0, 200))
        }
        const detail = [...new Set(reasons)].join('；') || '平台未给原因（响应里没有 message/error/result/reason）'
        return { alpha_id: '', error: `子模拟 ${childId} ${st}：${detail.slice(0, 300)}` }
      }
    }
    if (Date.now() >= deadline) return { alpha_id: '', error: '' } // 交回「未取到」，由调用方按未验证处理
    // 自适应间隔（2026-11-17）：子批随父批一起完成 ⇒ 首拍几乎总命中；
    // 后段的固定 6s 纯属对已终态的批反复敲门。爬到 12s 封顶，等待预算不变。
    await sleep(pollBackoff(i++, 6_000, 12_000))
  }
}

/**
 * 取 `/alphas/{id}` 的完整读数：IS 指标块 **+ 平台提交态**。
 * ★ 为什么必须连 status 一起取（2026-10-07 操作员 Round 17 反馈的 bug 修复点）：本地库 `alphas.status` 是**入库那一刻的快照** —— 平台之后把这条翻成
 * SUBMITTED / ACTIVE / FAIL_* 时，本地永远停在旧值。于是按 `status='UNSUBMITTED'` 拉出来的「可直接提交清单」里混着早已提交的（Round 17 实测：6 条拿去
 * verify，**全 ALREADY_SUBMITTED**），而「125 条可直接提交」这个数字就是这么虚高的。`status` 在平台响应的**顶层**、不在 `is` 块里 —— 旧实现只
 * `return data.is`，等于这个字段永远取不到，补数据通道也就不可能刷新它。
 * 取不到时是 `null`，**不是 `'UNSUBMITTED'`** —— 后者会被下游读成「平台说它还等着提交」，而真相是「我们没问到」（同 §1.6：把「没证据」读成「证据完美」）。
 */
async function fetchIs(s: Session, alphaId: string, fetchImpl: typeof fetch): Promise<{
  is: Record<string, number>
  status: string | null
  dateSubmitted: string | null
}> {
  const r = await getJson(s, `${BRAIN_API}/alphas/${alphaId}`, 3, fetchImpl)
  if (r.status !== 200 || !r.data || typeof r.data !== 'object') {
    return { is: {}, status: null, dateSubmitted: null }
  }
  const d = r.data as { is?: Record<string, number>; status?: unknown; dateSubmitted?: unknown }
  const is = d.is && typeof d.is === 'object' ? d.is : {}
  const str = (v: unknown): string | null =>
    typeof v === 'string' && v.trim() ? v.trim() : null
  const status = str(d.status)?.toUpperCase() ?? null
  return { is, status, dateSubmitted: str(d.dateSubmitted) }
}

/**
 * 平台检查表：self/prod 相关性只在这里（SELF_CORRELATION / PROD_CORRELATION）。
 * **先等再读**：新仿真后约 1~2 分钟检查表才生成，一次都不重试的话任何「刚挖出来的」
 * 候选永远 pending ⇒ 整条链上不可能出现可提交（与 python 侧 get_checks 同款理由）。
 * 等只是慢，不花配额。
 */
/**
 * 把 `/alphas/{id}/check` 的响应归一成检查项数组。
 *
 * 平台实测形状是 `{"is":{"checks":[...]}}`（外层包了一层 `is`），
 * 旧实现只认「顶层数组」⇒ 恒解析出 0 项 ⇒ 官方指标全部 UNVERIFIED(-1)，
 * 症状与「平台不给指标」一模一样（曾据此误判平台规则变了）。
 * 三种形状都收，并认`grade`（与checks 同构，是 check 未就绪时的可靠来源）。
 */
/**
 * 把 `/alphas/{id}/check` 的响应归一成检查项数组。
 * 平台实测形状是 `{"is":{"checks":[...]}}`（外层包了一层 `is`，2026-10-06 真实 BRAIN 核对），例：
 * `{"is":{"checks":[{"name":"PROD_CORRELATION","result":"PASS","limit":0.7,"value":0.5159}, …]}}`。旧实现只认「顶层是数组」⇒ `Array.isArray` 恒 false
 * ⇒ **每轮都解析出 0 项** ⇒ self/prod/two_year 全落 UNVERIFIED(-1) ⇒ gate 判「证据缺」⇒ **一条都判不可提交**。这个坑的恶劣之处：症状与「平台不给指标」完全
 * 一样，于是被误判成平台规则变了，而真因是我们的实现与平台形状不符。四种形状都收（含 `grade`，与 checks 同构）。
 * ⚠️ 实测平台会**重复给同名项**（2026-10-06 某条 alpha 的 LOW_SHARPE/LOW_FITNESS/LOW_2Y_SHARPE 各重复 5 次，5 组共 15 项）。不去重的话失败名单会变成
 * `['LOW_SHARPE','LOW_SHARPE',… ×5]` 这样的噪音，落库后每张卡都背着重复项，而「有几个检查项没过」会得到一个虚高的答案 ⇒ 按 name 去重、**保序**。
 */
export function normalizeCheckList(data: unknown): Array<Record<string, unknown>> {
  const toArr = (v: unknown): Array<Record<string, unknown>> =>
    Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object') : []
  let raw: Array<Record<string, unknown>> = []
  if (Array.isArray(data)) {
    raw = toArr(data)
  } else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>
    const inner = o.is && typeof o.is === 'object' ? (o.is as Record<string, unknown>) : undefined
    for (const c of [o.checks, inner?.checks, o.grade, inner?.grade]) {
      const arr = toArr(c)
      if (arr.length > 0) { raw = arr; break }
    }
  }
  if (raw.length <= 1) return raw
  const seen = new Set<string>()
  const out: Array<Record<string, unknown>> = []
  for (const c of raw) {
    // 没有 name 的项不去重（无法判同），但仍保留 —— 丢掉就少了一次读数
    const n = String(c.name || '')
    if (!n) { out.push(c); continue }
    if (seen.has(n)) continue
    seen.add(n)
    out.push(c)
  }
  return out
}

async function fetchChecks(
  s: Session, alphaId: string, fetchImpl: typeof fetch, deadlineMs: number,
  opts: { waitForPending?: boolean } = {},
): Promise<{ count: number; failed: string[]; warning: string[]; self_corr: number; prod_corr: number; two_year: number; sub_universe: number; waitedS: number }> {
  const out = { count: 0, failed: [] as string[], warning: [] as string[], self_corr: UNVERIFIED, prod_corr: UNVERIFIED, two_year: UNVERIFIED, sub_universe: UNVERIFIED, waitedS: 0 }
  const from = Date.now()
  for (;;) {
    const r = await getJson(s, `${BRAIN_API}/alphas/${alphaId}/check`, 1, fetchImpl)
    // ⚠️ 平台真实形状是 **`{ is: { checks: [...] } }`（2026-10-06 实测：
    // `{"is":{"checks":[{"name":"PROD_CORRELATION","result":"PASS","limit":0.7,"value":0.5159}, …]}}`）**，
    // 而旧代码只认「顶层是数组」⇒ `Array.isArray` 恒 false ⇒ **每轮都解析出 0 项**
    // ⇒ self/prod/two_year 全落 UNVERIFIED(-1) ⇒ gate 判「证据缺」⇒ 一条都判不可提交。
    // 症状与「平台不给指标」完全一样，所以此前一直被误判成平台规则变了。
    const checks = normalizeCheckList(r.data)
    if (r.status === 200 && checks.length > 0) {
      out.count = checks.length
      let pendingCore = 0
      for (const c of checks) {
        const name = String(c.name || '')
        const result = String(c.result || '')
        if (result !== 'PASS' && result !== 'PENDING') {
          ;(result === 'WARNING' ? out.warning : out.failed).push(name)
        }
        // 官方三项硬指标还是 PENDING ⇒ 平台没算完，此刻 break 等于把「没算完」
        // 当成「算完且没超」⇒ 交出 -1。实测 check 一回来就有 6 项 PENDING。
        if (result === 'PENDING' && /^(SELF_CORRELATION|PROD_CORRELATION|LOW_2Y_SHARPE)$/.test(name)) pendingCore += 1
        const value = Number(c.value)
        if (!Number.isFinite(value)) continue
        if (name === 'SELF_CORRELATION') out.self_corr = value
        if (name === 'PROD_CORRELATION') out.prod_corr = value
        if (name === 'LOW_2Y_SHARPE' || name === 'IS_LADDER_SHARPE') out.two_year = value
        if (name.includes('SUB_UNIVERSE')) out.sub_universe = value
      }
      // 官方三项落定才算取证完成；还在算就续等（只等不烧配额），超预算由 deadline兜底
      if (pendingCore === 0) break
      // ★ 补数据通道传waitForPending:false ⇒ **问一次就交回**，PENDING 如实落null。
      // 为什么它不该等：补的是**历史行**（早就该算完了），不是刚提交的那一条；
      // 而 runBrainBatch 等是因为「刚算完 1~2 分钟后 check 才生成」。
      // 让补数据也等 ⇒ 100 行 × 8 秒 = 800 秒纯 sleep，而且等完大概率还是 PENDING
      // （平台对孤儿记录/失效 id 永远不会给出值）。等与不等的结果一样，代价差两个数量级。
      if (opts.waitForPending === false) break
      if (Date.now() >= deadlineMs) break
      await sleep(8_000)
      continue
    }
    if (Date.now() >= deadlineMs) break
    await sleep(15_000)
  }
  out.waitedS = Math.round((Date.now() - from) / 1000)
  return out
}

/** 年度数据期：任一年 margin=0 ⇒ 0（红线判死）；全非零 ⇒ 1；取不到 ⇒ -1（未验证） */
async function fetchYearlyOk(s: Session, alphaId: string, fetchImpl: typeof fetch): Promise<number> {
  const r = await getJson(s, `${BRAIN_API}/alphas/${alphaId}/recordsets/yearly-stats`, 3, fetchImpl)
  if (r.status !== 200 || !r.data || typeof r.data !== 'object') return UNVERIFIED
  const body = r.data as { records?: unknown; data?: unknown; schema?: { properties?: Array<{ name?: string }> } }
  const rows = (body.records || body.data || []) as unknown[]
  const props = body.schema?.properties || []
  const idx = props.findIndex((p) => String(p?.name || '').toLowerCase() === 'margin')
  const margins: number[] = []
  for (const row of rows) {
    let m: unknown = null
    if (row && typeof row === 'object' && !Array.isArray(row)) m = (row as Record<string, unknown>).margin
    else if (Array.isArray(row)) {
      // 没有 schema 时只认「正好 10 列」这一种已知形状，其余不猜 ——
      // 猜错会把 fitness 当 margin，那是一条假的判死依据。
      if (idx < 0) m = row.length === 10 ? row[9] : null
      else m = idx < row.length ? row[idx] : null
    }
    const n = Number(m)
    if (m !== null && m !== undefined && Number.isFinite(n)) margins.push(n)
  }
  if (margins.length === 0) return UNVERIFIED
  return margins.every((v) => v !== 0) ? 1 : 0
}

// ══════════════════════════════════════════════════════════════════════
// 本地自相关（SELF_CORRELATION）—— 补平台「未提交不算相关性」的那一格
// ══════════════════════════════════════════════════════════════════════
// 参考实现：`E:\WorkBuddy\Alpha节点化系统\Alpha Node\web\server\alpha_correlation.py`（F097，642 行，**只读借鉴不复制**，宪法 §1.3）。核心三步：拉 PnL 序列 → 按日期对齐 → Pearson。
// ★ 为什么值得做（2026-10-07 真机实测给出的硬依据）：实测 `PROD_CORRELATION` / `SELF_CORRELATION` 在 check 表里**恒为 PENDING 且无 value** —— 平台
//   只对**已提交**的行算它们（未提交还没进生产池，无从比对）⇒「官方 6 项全过」对未提交的行**恒为 0**，补数通道补不回。而 PnL 序列**平台是给了未提交
//   的 alpha 的**（实测 HTTP 200、2600+ 天日序列 4 列）⇒ **本地算得出来**。这是把「不可判」变成「可判」的唯一路径。
// 口径必须诚实（这三条是本实现存在的意义）：
//   ① 本地值是**估计**，不是平台裁决 —— 一律落 `self_corr_local`，**绝不写进 `self_corr`**（后者是平台列，被本地值污染就分不清谁判的）
//   ② 参考池是**已提交**的那批（与平台口径一致：跟「已进生产池的」比）
//   ③ 算不出来就是 null，不拿 0 顶替（0 会被读成「与自己的历史完全不相关」）

/** 一条 PnL 序列：日期 → 累计 pnl */
export type PnlSeries = Map<string, number>

/**
 * 拉一条alpha 的 PnL 序列。
 *
 * ★ 平台实测形状（2026-10-07 真机，与参考实现一致）：
 *   `{"schema":{"properties":[{"name":"date"},{"name":"pnl"},{"name":"risk-neutralized-pnl"},
 *    {"name":"investability-constrained-pnl"}]},"records":[["2014-01-01",0.0,0.0,0.0], …]}`
 * ⇒ 数据在 **`records`**（不是 `data`），且**第一列是日期、第二列是累计 pnl**。
 * ⚠️ 我第一版探针读 `j.data` ⇒ 恒得 0 行，还一度以为「平台不给未提交的行 PnL」——
 *   **那是被自己的解析 bug 骗了**（症状=空数据，与真的没有完全同形）。
 *   取列**按 schema 定位**，不写死下标（平台加列时写死下标会静默取错列）。
 */
async function fetchPnlSeries(
  s: Session, alphaId: string, fetchImpl: typeof fetch, column = 'pnl',
): Promise<PnlSeries> {
  const out: PnlSeries = new Map()
  const r = await getJson(s, `${BRAIN_API}/alphas/${alphaId}/recordsets/pnl`, 2, fetchImpl)
  if (r.status !== 200 || !r.data || typeof r.data !== 'object') return out
  const body = r.data as {
    records?: unknown; data?: unknown
    schema?: { properties?: Array<{ name?: string }> }
  }
  const rows = (body.records || body.data || []) as unknown[]
  if (!Array.isArray(rows) || rows.length === 0) return out
  const props = body.schema?.properties || []
  const colIdx = props.findIndex((p) => String(p?.name || '').toLowerCase() === column)
  const dateIdx = props.findIndex((p) => ['date', 'datetime', 'as_of_date'].includes(String(p?.name || '').toLowerCase()))
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0) continue
    const d = row[dateIdx >= 0 ? dateIdx : 0]
    const v = row[colIdx >= 0 ? colIdx : 1]
    if (d === null || d === undefined) continue
    const n = Number(v)
    if (!Number.isFinite(n)) continue
    out.set(String(d), n)
  }
  return out
}

/** Pearson 相关系数；样本不足或零方差一律返回 null（不是 0 —— 见上方口径③） */
// ══════════════════════════════════════════════════════════════════════
// 单字段可用性（跨区投测前的零配额预检）—— 借鉴 Alpha Node 的 `alpha_yuanfen.py`（官方 `get_datafield_availability` 复刻版）
// ══════════════════════════════════════════════════════════════════════
// ★ 实测形状（2026-10-07 真机）：`GET /data-fields/{field}` → `{ id, dataset, …, data: [ {region, delay, universe, …} ] }`，**可用性在 `data` 键**；
//   字段不存在返 **404**（不是 200+空）。`data` 项里没有 `instrumentType` ⇒ 统一 EQUITY 归一（`parseAvailability` 里处理）。
// 为什么值得有：2026-10-06 因为「不知道字段在哪些区可用」白跑 4 轮（IND 的 `…_rank` 真名带 `_main`、USA 换区后字段不存在）。
// **零仿真配额** —— 只读这一个端点，不查就是烧配额买教训。
export async function fetchFieldAvailability(
  field: string,
  deps: { fetchImpl?: typeof fetch; creds?: { email: string; password: string } } = {},
): Promise<{ field: string; status: number; zones: ZoneKey[] }> {
  const fetchImpl = deps.fetchImpl || fetch
  const login = await loginBrain(deps.creds || findBrainCredentials(), fetchImpl)
  if (!login.ok || !login.session) return { field, status: 0, zones: [] }
  const r = await getJson(login.session, `${BRAIN_API}/data-fields/${encodeURIComponent(field)}`, 2, fetchImpl)
  return { field, status: r.status, zones: r.status === 200 ? parseAvailability(r.data) : [] }
}

export interface ZoneProbe {
  field: string
  status: number
  zoneCount: number
  /** 404 且长得像数据字段（含下划线）⇒ 很可能是拼错字段名，不是「该区没这个字段」 */
  suspectTypo: boolean
}

/**
 * 批量探一批字段的可用性（逐条串行 —— 只读端点也不并发压平台）。
 *
 * `suspectTypo` 这条提示是实测来的：我们 10-06 踩的两次都是**字段名拼错**
 * （`sector_relative_valuation_rank` 真名带 `_main`、`roe` 在 KOR 不存在），
 * 而症状都是「整批秒回 ERROR」—— 与「该区没这个字段」完全同形。
 * 分不清这两者，就会把「拼错了」误读成「这个区没戏」而放弃整条路。
 */

export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length)
  if (n < 20) return null            // 样本太少算出来的数没有意义（0.7 这个阈值不适用）
  let sa = 0, sb = 0
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i] }
  const ma = sa / n, mb = sb / n
  let cov = 0, va = 0, vb = 0
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma, db = b[i] - mb
    cov += da * db; va += da * da; vb += db * db
  }
  if (va <= 0 || vb <= 0) return null // 零方差 ⇒ 常数序列，相关性未定义
  return cov / Math.sqrt(va * vb)
}

export interface LocalCorrResult {
  alpha_id: string
  /** 与参考池的最大相关系数（null = 算不出） */
  max_corr: number | null
  /** 命中的那条参考 alpha（便于人去看为什么像） */
  closest: string | null
  compared: number
  /** 目标自身 PnL 的天数（0 = 平台没给） */
  days: number
  /** 参考池为空 / 拿不到 PnL 等原因，如实报出 */
  note: string
}

/**
 * 本地自相关：拿目标与「参考池」逐条比，取最大 Pearson。
 * `referenceIds` 应传**同区、已提交/ACTIVE** 的 alpha，两个限定各有实测依据：**已提交** —— 与平台口径一致（平台只跟已进生产池的比）；
 * **同区（region）** —— ★实测 IND 的目标 PnL 有 **2586 天**（2014 起），而 USA 的已提交只有 **1236 天**（近 5 年）⇒ 跨区两条序列**日期区间不重叠**，
 * 按日期对齐后公共区间可能只剩几百天甚至为空；而**恰好落进重叠区的那一条会算出一个看着很正常的数字**（实测 YPbW05EJ vs LLp2p9Ka = 0.9578，但
 * compared 只有 1）⇒ 「算得出一个数」不等于「算得对」。**跨区比相关性是无效的。**
 */
export async function computeLocalSelfCorr(
  alphaId: string,
  referenceIds: string[],
  deps: { fetchImpl?: typeof fetch; creds?: { email: string; password: string } } = {},
): Promise<LocalCorrResult> {
  const fetchImpl = deps.fetchImpl || fetch
  const out: LocalCorrResult = { alpha_id: alphaId, max_corr: null, closest: null, compared: 0, days: 0, note: '' }
  const refs = referenceIds.filter((x) => String(x || '').trim() && x !== alphaId)
  if (refs.length === 0) { out.note = '参考池为空（需要已提交/ACTIVE 的 alpha 作比对基准）'; return out }
  const login = await loginBrain(deps.creds || findBrainCredentials(), fetchImpl)
  if (!login.ok || !login.session) { out.note = `登录失败：${login.error || '未知'}`; return out }
  const s = login.session

  const mine = await fetchPnlSeries(s, alphaId, fetchImpl)
  out.days = mine.size
  if (mine.size === 0) { out.note = '平台没给这条的 PnL（未跑过仿真或已失效）'; return out }

  let best: number | null = null
  let bestId: string | null = null
  for (const ref of refs) {
    const other = await fetchPnlSeries(s, ref, fetchImpl)
    if (other.size === 0) continue
    // ★ 按日期对齐：两条 PnL 的起始日不一定相同，直接按下标配对会算出一个
    //   「看起来像但其实错位」的相关性（症状是本地值与平台值对不上，难查）。
    const dates: string[] = []
    const av: number[] = []
    const bv: number[] = []
    for (const [d, v] of mine) {
      const o = other.get(d)
      if (o === undefined) continue
      dates.push(d); av.push(v); bv.push(o)
    }
    const r = pearson(av, bv)
    // ★ 公共区间太短 ⇒ 这条**不计入**（而不是拿一个弱样本的数去污染最大值）。
    //   实测跨区时常见：IND 2586 天 vs USA 1236 天，重叠可能只剩几十天，
    //   算出来的高相关纯属噪声。这里按 pearson 自己的 20 天下限再加一道余量。
    if (r === null || dates.length < 60) continue
    out.compared += 1
    if (best === null || Math.abs(r) > Math.abs(best)) { best = r; bestId = ref }
  }
  out.max_corr = best
  out.closest = bestId
  if (out.compared === 0) {
    out.note = `参考池的 PnL 与目标**没有足够的公共日期区间**（同区才可比；`
      + `目标 ${out.days} 天，参考池不足 60 天重叠 ⇒ 不出数，不拿弱样本充数）`
  } else if (best === null) {
    out.note = '参考池各条样本不足/零方差，算不出相关性'
  } else if (out.compared < 3) {
    // 出了数但比对数很少 —— 如实标注，让人知道这个数有多可信
    out.note = `⚠只比上了 ${out.compared} 条参考（建议同区 ≥5 条）；这个数仅供参考`
  }
  return out
}

/**
 * 一行 alpha 的「官方读数补丁」（补数据通道的唯一实现，2026-10-07）。
 * 为什么不复用 `pull`（账号同步）：那条链的字段映射自述就写着「self_corr/prod_corr 平台列表接口不带 ⇒ 不发明（留缺）」，而
 * `PROD_CORRELATION` 正是 `quality='selected'` 7080 条**全缺**的那一项 ⇒ 接 pull 补不上用户真正缺的那一列；这里的 `/alphas/{id}/check` 才是它的唯一来源。
 * 与 `runBrainBatch` 的关系：**字段映射共用同一份判据**（下面的 ch/yr 都直接调 `fetchChecks`/`fetchYearlyOk`），不另抄一套 ⇒ 不会出现
 * 「挖掘时算得出、补数时算不出」这类两边口径分叉（分叉了没人知道该信谁）。
 * 诚实边界（不可省，省了就成了编造）：· 取不到一律留 `null`，**不拿 0 顶替**（0 会被读成「相关性为零」这个虚构事实）；· `checks_pending` 表示
 * 「问了但平台还没算完」，与「没问」不是一回事；· 不碰 `status`/`dateSubmitted` —— 那是提交态，补数无权改写。
 */
export interface OfficialPatch {
  alpha_id: string
  /**
   * 平台提交态（`GET /alphas/{id}` 顶层 status）—— **唯一权威源**。
   * 本地库 `alphas.status` 只是入库快照，不能拿来判「还能不能提交」。
   * 取不到是 `null`，不是 `'UNSUBMITTED'`（后者会被读成「平台说它等着提交」）。
   */
  status: string | null
  /** 平台给的提交日期（顶层 dateSubmitted）；取不到 null */
  date_submitted: string | null
  sharpe: number | null
  fitness: number | null
  turnover: number | null
  returns: number | null
  long_count: number | null
  short_count: number | null
  self_corr: number | null
  prod_corr: number | null
  two_year_sharpe: number | null
  sub_universe_sharpe: number | null
  yearly_ok: number | null
  checks_count: number
  checks_pending: boolean
  checks_fail: string[]
  checks_warn: string[]
  /** 平台真给了几个值（区分「平台给 0」与「平台没给」） */
  got: string[]
}

/** 把 `-1`（运行时未验证哨兵）折成 `null`（落库口径：缺就是缺，不写 -1） */
function patchable(v: number): number | null {
  return Number.isFinite(v) && v !== UNVERIFIED ? v : null
}

/**
 * 按 ID 取一行的官方读数。**不烧仿真配额**（只读 check/yearly-stats 两个端点）。
 *
 * `budgetMs` 语义与 `runBrainBatch` 的 `evidence_budget_s` 一致：懒落，
 * 第一次真正取数才起算；给 0/负数会被兜成默认 240s（既有约定，不在这里另立口径）。
 *
 * `waitForPending` 默认 **false**（问一次就交回，PENDING 如实落 null）——
 * 理由见 `fetchChecks` 里那条注释：补的是历史行不是刚算完的，等没有产出只有 sleep。
 * 若哪个调用场景确实需要等，**显式传 true**，不靠调大budget 隐式获得等待。
 */
export async function fetchOfficialPatch(
  alphaId: string,
  deps: {
    fetchImpl?: typeof fetch
    creds?: { email: string; password: string }
    budgetMs?: number
    waitForPending?: boolean
  } = {},
): Promise<OfficialPatch> {
  const fetchImpl = deps.fetchImpl || fetch
  const budgetMs = deps.budgetMs && deps.budgetMs > 0 ? deps.budgetMs : 240_000
  const login = await loginBrain(deps.creds || findBrainCredentials(), fetchImpl)
  if (!login.ok || !login.session) {
    return blankPatch(alphaId, `登录失败：${login.error || '未知'}`)
  }
  const s = login.session
  const deadline = Date.now() + budgetMs

  const { is, status, dateSubmitted } = await fetchIs(s, alphaId, fetchImpl)
  // ★ 只有**显式 true** 才等：`undefined` 必须落在「不等」那一边。
  // 若写 `deps.waitForPending === false` 才不等，则「调用方忘了传」会落进
  // 「等 8 秒×N 轮」—— 而忘传是默认行为，不是意图。
  const ch = await fetchChecks(s, alphaId, fetchImpl, deadline, { waitForPending: deps.waitForPending === true })
  const yr = await fetchYearlyOk(s, alphaId, fetchImpl)

  const got: string[] = []
  const put = (name: string, v: number | null): number | null => {
    if (v !== null) got.push(name)
    return v
  }
  // 平台提交态也计进 got：它是**唯一**能让本地 status 变权威的东西。
  // 不计的话「平台只给了 status、指标全没给」会被算成 pending（白跑一趟），
  // 而恰恰是这种行（指标没变、只是已提交）最需要落库——不然下次还会被当候选拉出来。
  if (status) got.push('status')
  return {
    alpha_id: alphaId,
    status,
    date_submitted: dateSubmitted,
    sharpe: put('sharpe', Number.isFinite(Number(is.sharpe)) ? Number(is.sharpe) : null),
    fitness: put('fitness', Number.isFinite(Number(is.fitness)) ? Number(is.fitness) : null),
    turnover: put('turnover', Number.isFinite(Number(is.turnover)) ? Number(is.turnover) : null),
    returns: put('returns', Number.isFinite(Number(is.returns)) ? Number(is.returns) : null),
    long_count: put('long_count', Number.isFinite(Number(is.longCount)) ? Number(is.longCount) : null),
    short_count: put('short_count', Number.isFinite(Number(is.shortCount)) ? Number(is.shortCount) : null),
    self_corr: put('self_corr', patchable(ch.self_corr)),
    prod_corr: put('prod_corr', patchable(ch.prod_corr)),
    two_year_sharpe: put('two_year_sharpe', patchable(ch.two_year)),
    sub_universe_sharpe: put('sub_universe_sharpe', patchable(ch.sub_universe)),
    yearly_ok: put('yearly_ok', patchable(yr)),
    checks_count: ch.count,
    checks_pending: ch.count === 0,
    checks_fail: ch.failed,
    checks_warn: ch.warning,
    got,
  }
}

/** 登录失败时的诚实返回：全null + got 为空（调用方据此知道「一条都没补上」） */
function blankPatch(alphaId: string, _why: string): OfficialPatch {
  return {
    alpha_id: alphaId,
    // 失败态里 status 必须是 null（=没问到），不能填 'UNSUBMITTED' 兜底 ——
    // 那会把一次登录失败包装成「平台说它还没提交」，而下游正是拿它判「能不能交」。
    status: null, date_submitted: null,
    sharpe: null, fitness: null, turnover: null, returns: null,
    long_count: null, short_count: null,
    self_corr: null, prod_corr: null, two_year_sharpe: null, sub_universe_sharpe: null,
    yearly_ok: null, checks_count: 0, checks_pending: true, checks_fail: [], checks_warn: [], got: [],
  }
}

/**
 * 字段目录发现（`GET /data-fields`）—— 一条仿真都不提交，只读目录。
 * 为什么必须有它（2026-10-05 补记）：`wq/scope` 的 PATH_B 要靠它产出字段清单，而**整链实测里它是空的** ⇒ fields=[] ⇒ hypothesis 只能回落内置占位
 * close/volume/returns/high ⇒ 那些字段在目标区根本不存在 ⇒ 投测 0 条。一开始接线时我用 `!isDiscover` 把 discover 模式排除了，于是这条能力在 Node
 * 通道里根本不存在 —— **能力缺口的症状与「通道不通」完全同形**（都是 fields:[]）。
 * 平台语义两条实测得来，不可含糊：① 过滤参数是 **`dataset.id`** —— `dataset=` 与 `datasets=` 都回 200 但**把条件当没看见**（同一条
 * euro_equity_imbalance：前者回来的是多数据集混列），`dataset_id=` 直接 400。假生效的过滤器等于替平台开一条免检路（下游会据此宣称「只用一个数据集 ⇒ ATOM」）。
 *   ��� `results[].id` 与 `results[].dataset` 都可能是**对象**（形如 {id:'pv1'}），两边都认。
 *   ③ 默认序实测是字母序 ⇒ 「取前 N 条」拿到的是字母头，不代表这个数据集；
 *      所以 offset 是真参数，调用方要自己决定翻页。
 */
export async function discoverBrainFields(
  args: { dataset_id?: string; region: string; universe: string; delay: number; limit?: number; offset?: number },
  deps: { fetchImpl?: typeof fetch; creds?: { email: string; password: string } } = {},
): Promise<Record<string, unknown>> {
  const fetchImpl = deps.fetchImpl || fetch
  const creds = deps.creds || findBrainCredentials()
  const login = await loginBrain(creds, fetchImpl)
  if (!login.ok || !login.session) return { ok: false, error: login.error || '登录失败' }
  const s = login.session
  const params = new URLSearchParams({
    region: args.region,
    universe: args.universe,
    delay: String(args.delay || 1),
    instrumentType: 'EQUITY',
    limit: String(Math.min(50, Math.max(1, Number(args.limit) || 50))),
    offset: String(Math.max(0, Number(args.offset) || 0)),
  })
  if (args.dataset_id) params.set('dataset.id', args.dataset_id)
  const r = await getJson(s, `${BRAIN_API}/data-fields?${params.toString()}`, 3, fetchImpl)
  s.clear()
  if (r.status !== 200 || !r.data || typeof r.data !== 'object') {
    return { ok: false, error: `字段目录取不到（HTTP ${r.status}）` }
  }
  const body = r.data as { results?: unknown[] }
  const rows: Array<{ id: string; name: string; dataset: string; type: string }> = []
  let dropped = 0
  for (const it of (Array.isArray(body.results) ? body.results : [])) {
    if (!it || typeof it !== 'object') continue
    const o = it as Record<string, unknown>
    const idRaw = o.id
    const id = typeof idRaw === 'object' && idRaw ? String((idRaw as { id?: string }).id || '') : String(idRaw || '')
    if (!id) continue
    const dsRaw = o.dataset
    const ds = typeof dsRaw === 'object' && dsRaw ? String((dsRaw as { id?: string }).id || '') : String(dsRaw || '')
    // 拿返回值自己再核对一遍：万一参数名又改了，宁可少给几条，也不把跨数据集的清单
    // 当成单数据集交下去（宁可漏报，不可假报）
    if (args.dataset_id && ds !== args.dataset_id) { dropped += 1; continue }
    rows.push({ id, name: String(o.name || ''), dataset: ds, type: String(o.type || '') })
  }
  return {
    ok: true, engine: 'brain', mode: 'discover', catalog_ok: true,
    fields: rows, count: rows.length,
    ...(dropped ? { note: `目录里 ${dropped} 条不属于 ${args.dataset_id}，已丢掉（过滤器可疑）` } : {}),
  }
}

/**
 * 跑一批：登录 → 提交 → 轮询 → 取指标 → 取证（checks + 年度）。
 * 证据三位（self/prod/yearly）取不到一律 UNVERIFIED(-1)，绝不填 0。
 */
export async function runBrainBatch(
  opts: BrainRunOpts,
  deps: { fetchImpl?: typeof fetch; creds?: { email: string; password: string } } = {},
): Promise<Record<string, unknown>> {
  const fetchImpl = deps.fetchImpl || fetch
  const creds = deps.creds || findBrainCredentials()
  const login = await loginBrain(creds, fetchImpl)
  if (!login.ok || !login.session) return { ok: false, error: login.error || '登录失败' }
  const s = login.session

  const exprs = opts.expressions.map((e) => String(e).trim()).filter(Boolean)
  if (exprs.length === 0) return { ok: false, error: '批次里没有可用表达式' }
  // 上限 = NODE_MAX_PARENTS × NODE_CHUNK_SIZE（20×4=80 条 = 旧口径一整轮的装填量）：
  // 一次调用灌几百条没人看得住，宁可如实拒绝让调用方分轮（fail-closed，不是限流）。
  if (exprs.length > NODE_MAX_PARENTS * NODE_CHUNK_SIZE) {
    return { ok: false, error: `单次调用上限 ${NODE_MAX_PARENTS * NODE_CHUNK_SIZE} 条（收到 ${exprs.length} 条）：分轮投测，别一次灌进来` }
  }

  // 算子预检：在烧配额前剔出平台没有的算子（坏算子直打 BRAIN ⇒ 父模拟 ERROR + 配额照扣）
  if (opPreflightEnabled()) {
    for (const e of exprs) {
      const unknown = scanOperators(e)
      if (unknown.length) {
        return { ok: false, error: `算子预检拦截：${unknown.join(', ')} 不在 BRAIN 核心算子名单（${BRAIN_OPERATOR_NAMES.size} 件）内｜${e.slice(0, 60)}` }
      }
    }
  }

  const base = buildBrainSettings(opts.region, opts.universe, opts.delay, opts.decay, opts.neutralization)

  // ── 分批流水线（2026-11-17）────────────────────────────────────────────
  // 平台 2026-11-14 实测：父批 >4 条**静默截到 4、配额照扣** —— 旧口径「≤10 一父批」
  // 在 5-10 条时白烧 6 条的配额（配额是 4000 条/天，烧的是真钱）。这里按 4 条一父批
  // 切片（与 python 侧 brain_client.CHUNK_SIZE 同一次实测，两侧必须一起改，只改一侧
  // 就是「Node 通道白烧、python 通道省着」，账面上还看不出差在哪）；父批之间按 n_jobs
  // 流水线并发（平台 multi-sim 并发上限 8 批，超发由 submitChunk 的 429 退避自适应兜住）。
  // n_jobs 缺省 1 = 串行（行为零变）：执行器层（diggingExec 攒批分支）本来就按 n_jobs
  // 并发发 HTTP —— 两层并发相乘 = 平台同时跑的父批数，本层缺省收 1，别默认就顶爆。
  const parentExprs: string[][] = []
  for (let i = 0; i < exprs.length; i += NODE_CHUNK_SIZE) parentExprs.push(exprs.slice(i, i + NODE_CHUNK_SIZE))
  const njRaw = opts.n_jobs !== undefined ? Number(opts.n_jobs) : Number(process.env.WQ_CHUNK_PARALLEL || 0)
  const parallel = Math.max(1, Math.min(8, Number.isFinite(njRaw) && njRaw > 0 ? Math.round(njRaw) : 1))

  // 取证预算**从第一次真要取证那一刻起算**，不是在跑批入口起算（2026-10-06 修，实测「好几天没提交」的真因）。
  //
  // 旧形状：`const evidenceDeadline = Date.now() + (opts.evidence_budget_s ?? 240) * 1000`
  // 写在**提交模拟之前**。而这一行之前还有：提交父模拟 → 等父返回 → 轮询子模拟
  // → 逐条 fetchIs（取 IS 读数）。实测整链 48 秒、而单批子模拟轮询常常就吃掉几十秒
  // ⇒ 预算在第一条候选轮到取证时**早就烧完了** ⇒ 走 else 分支 ⇒
  // `self_corr/prod_corr/yearly_ok` 全落 `UNVERIFIED` ⇒ gate 判「证据缺」⇒
  // **一条都不判可提交**。库里 141404 条 alpha 里近 6 天的 tier 全是 PROMISING
  // （本该有 PLATFORM 可提交项），`self_corr/prod_corr/yearly_ok` 列全是 null ——
  // 那不是「没挖到好 alpha」，是**挖到了却取不到证据**。
  // 两侧口径对齐：python 侧 `_evidence_deadline()` 也是**首次调用时落截止**。
  // 分批流水线下它是**整次调用共享**的一个截止（不是每批各自一份）：预算的本意是
  // 「这次调用总共花多少秒取证」，每批各起一份会把预算放大 parentExprs.length 倍。
  let evidenceDeadline = 0
  // 环境变量旋钮（与 python 侧 WQ_EVIDENCE_BUDGET_S 同名同义，2026-10-06）：
  // 两侧各有一个预算旋钮却不同名 ⇒ 调了 python 那侧对 Node 通道毫无影响，
  // 读数上完全看不出是哪一边生效了。名字对齐成同一个。
  // ⚠️ `?? 240` 不能接在 `Number(...)` 后面 —— `Number('未设')` 是 **NaN**，
  // 而 NaN 既不是 null 也不是 undefined ⇒ `??` **不触发** ⇒ 预算恒为 NaN
  // ⇒ `Date.now() >= NaN` 恒 false ⇒ 反而变成「永远不耗尽」。
  // 这就是「`||` 与 `??` 不能随手换」的活标本：它们对 NaN 的语义完全不同。
  const envBudget = Number(process.env.WQ_EVIDENCE_BUDGET_S || 0)
  const evidenceBudgetS = opts.evidence_budget_s && opts.evidence_budget_s > 0
    ? opts.evidence_budget_s
    : (envBudget > 0 ? envBudget : 240)
  let evidenceExhausted = 0
  let unverified = 0
  let lastQuota: string | undefined

  /** 诚实失败行：配额已花/没花都要有一条带原因的账，不许静默消失（python 侧同款纪律）。 */
  const failRow = (expr: string, error: string): BrainResultRow => ({
    expr, alpha_id: '', ok: false,
    sharpe: NaN, fitness: NaN, turnover: NaN, returns: NaN, longCount: NaN, shortCount: NaN,
    self_corr: UNVERIFIED, prod_corr: UNVERIFIED, yearly_ok: UNVERIFIED,
    checks_count: 0, checks_pending: false, checks_waited_s: 0, check_failed: [], check_warning: [],
    two_year_sharpe: UNVERIFIED,
    status: 'UNSUBMITTED', error,
  })

  /**
   * 一条候选的完整取证：IS 读数 + 平台提交态 + 够线才取的三件证据。
   * 从旧的串行 for 循环里**原样搬出**（语义零变），只把「push 进 results」换成返回值 ——
   * Promise.all 保序，输出顺序仍与提交顺序一致。evidenceDeadline/unverified 是闭包共享
   * 状态：JS 单线程，await 间隙的读写不会交错，并行只是把等待重叠。
   */
  const pairRow = async (p: { alpha_id: string; expression: string; child_error?: string }, why: string): Promise<BrainResultRow> => {
    if (!p.alpha_id) {
      // 子模拟没交回 alpha（平台没开 / 报错 / 超时）：交回诚实失败行，不计入结果也不假装跑过
      unverified += 1
      return failRow(p.expression, why)
    }
    // 解构时把平台提交态一起带走（同一个端点，不多打一次）：
    // 这里原来是硬编码 `status: 'UNSUBMITTED'`，于是**回测通道写回库的 status 永远是
    // 这一个字面量**——哪怕平台那条早就 SUBMITTED/ACTIVE。round17 的「6 条全已提交」
    // 假象就是这么来的：库里 14 万条 UNSUBMITTED 里混着多少真已提交，没人知道。
    const { is, status: platStatus } = await fetchIs(s, p.alpha_id, fetchImpl)
    const sharpe = Number(is.sharpe ?? NaN)
    const rowBase: Omit<BrainResultRow, 'self_corr' | 'prod_corr' | 'yearly_ok' | 'checks_count' | 'checks_pending' | 'checks_waited_s' | 'check_failed' | 'check_warning' | 'two_year_sharpe' | 'two_year_source' | 'ok'> = {
      expr: p.expression, alpha_id: p.alpha_id,
      sharpe, fitness: Number(is.fitness ?? NaN), turnover: Number(is.turnover ?? NaN),
      returns: Number(is.returns ?? NaN), longCount: Number(is.longCount ?? NaN), shortCount: Number(is.shortCount ?? NaN),
      // 平台没给 status 时才回落 UNSUBMITTED，且**必须如实**：回落值不能冒充平台读数，
      // 所以调用方要判「这是不是平台说的」请看 `status_verified`（只在平台真给了时才 true）。
      status: platStatus || 'UNSUBMITTED',
      status_verified: platStatus !== null,
    }
    // 证据只对够线的候选取：低于门线的本来也过不了 gate，取证是白花时间。
    // 取证线是**懒落**的（第一次真的要取证才起算）—— 理由见上面 evidenceDeadline 那段。
    if (Number.isFinite(sharpe) && sharpe >= (opts.evidence_min_sharpe || 1.25)) {
      if (evidenceDeadline === 0) evidenceDeadline = Date.now() + evidenceBudgetS * 1000
      if (Date.now() >= evidenceDeadline) {
        // 预算耗尽**单独计数**：下面那条汇总话术要能说清「是没问」还是「问了没齐」——
        // 这两种的下一步动作相反（前者该加预算，后者该改表达式/换族）。
        evidenceExhausted += 1
        unverified += 1
        return {
          ...rowBase, ok: true,
          self_corr: UNVERIFIED, prod_corr: UNVERIFIED, yearly_ok: UNVERIFIED,
          checks_count: 0, checks_pending: true, checks_waited_s: 0, check_failed: [], check_warning: [],
          two_year_sharpe: UNVERIFIED,
        }
      }
      const ch = await fetchChecks(s, p.alpha_id, fetchImpl, evidenceDeadline)
      const yr = await fetchYearlyOk(s, p.alpha_id, fetchImpl)
      if (ch.self_corr === UNVERIFIED || ch.prod_corr === UNVERIFIED || yr === UNVERIFIED) unverified += 1
      return {
        ...rowBase, ok: true,
        self_corr: ch.self_corr, prod_corr: ch.prod_corr, yearly_ok: yr,
        checks_count: ch.count, checks_pending: ch.count === 0, checks_waited_s: ch.waitedS,
        check_failed: ch.failed, check_warning: ch.warning,
        two_year_sharpe: ch.two_year, two_year_source: ch.two_year === UNVERIFIED ? undefined : 'check-table',
      }
    }
    unverified += 1
    return {
      ...rowBase, ok: true,
      self_corr: UNVERIFIED, prod_corr: UNVERIFIED, yearly_ok: UNVERIFIED,
      checks_count: 0, checks_pending: true, checks_waited_s: 0, check_failed: [], check_warning: [],
      two_year_sharpe: UNVERIFIED,
    }
  }

  // 父模拟 COMPLETE **早于** children 全部完成（实测 progress 0.35 长时间不动后才 COMPLETE），
  // 所以每个子模拟 id 还要各自续查到拿到 alpha 为止 —— 只 GET 一次会把「还没跑完」记成失败，
  // 于是投 N 条回 0 条、配额白花（这正是「成功 0/0 条」的第二个根因）。
  const childWaitS = Math.max(30, Math.round((opts.poll_timeout_s ?? 600) / 2))

  type ParentOutcome = { rows: BrainResultRow[]; structuralFail?: string }
  /**
   * 一个父批的完整生命周期：提交 → 轮询 → 子模拟续查（并行）→ 逐条取证（并行）。
   * 失败不静默：父批级失败把本批每条都落成带原因的失败行（父 location 留在错误文案里，
   * 拿它走 python 侧 resume_parent 能把已烧配额的结果捞回来）；structuralFail 单独记账，
   * 驱动「全部父批结构化失败 ⇒ 整次调用 ok:false」的回退语义（见收尾处）。
   */
  const runParent = async (chunk: string[]): Promise<ParentOutcome> => {
    const submitted = await submitChunk(s, chunk, base, opts.settings_overrides, fetchImpl)
    if (submitted.quota !== undefined) lastQuota = submitted.quota
    if (submitted.error) {
      // 提交失败不扣回测额度（平台只对跑成功的计费，python 侧同口径）⇒ 这里如实落失败行
      return { rows: chunk.map((e) => failRow(e, submitted.error as string)), structuralFail: submitted.error }
    }
    const parent = await pollParent(s, submitted.loc, opts.poll_timeout_s ?? 600, fetchImpl)
    if (!parent) {
      const err = `父模拟轮询超时｜parent=${submitted.loc}`
      return { rows: chunk.map((e) => failRow(e, err)), structuralFail: err }
    }
    const pStatus = String(parent.status || '')
    if (pStatus !== 'COMPLETE' && pStatus !== 'WARNING') {
      const err = `父模拟 ${pStatus}：${describeParentError(parent)}｜parent=${submitted.loc}`
      return { rows: chunk.map((e) => failRow(e, err)), structuralFail: err }
    }
    const rawPairs = alphaIdsOf(parent, chunk)
    // 子模拟续查并行化（2026-11-17）：子批是一起跑的，串行逐条续查等于把 N 条等待
    // 首尾相接 —— 父翻 COMPLETE 时子多半已落定 ⇒ 首拍命中，并行省的是纯排队。
    const pairs = await Promise.all(rawPairs.map(async (p): Promise<{ alpha_id: string; expression: string; child_error?: string }> => {
      if (!p.alpha_id) return p
      const c = await pollChild(s, p.alpha_id, childWaitS, fetchImpl)
      return { ...p, alpha_id: c.alpha_id, child_error: c.error }
    }))
    // alphaIdsOf 的补位行（平台没给子模拟的那几条）要带清点：缺几条、提交几条。
    const padded = pairs.filter((x) => !x.alpha_id && !x.child_error).length
    const padWhy = `父 ${pStatus} 未返回该表达式的子模拟（children=${pairs.length - padded} < 提交 ${chunk.length}）`
    // 取证并行化：每条候选的 IS + checks + yearly 互相独立；取证预算是共享截止（闭包），
    // 并行只是把等待重叠，不放大预算。父批内并行度 ≤4，不需要再设池子 —— Promise.all 直上。
    const rows = await Promise.all(pairs.map((p) => pairRow(p, p.child_error || padWhy)))
    return { rows }
  }

  const results: BrainResultRow[] = []
  let firstStructural = ''
  if (parallel > 1 && parentExprs.length > 1) {
    // 流水线：父批同时进池，每批独立提交→轮询→取证；收账保序（runPoolBounded），
    // 记账顺序与串行版一致。共享状态只有取证预算与计数（闭包变量，单线程安全）。
    process.stderr.write(`[brain-node] 分批流水线：${parentExprs.length} 父批 × ≤${NODE_CHUNK_SIZE} 条，并发 ${parallel}\n`)
    const per = await runPoolBounded(parentExprs, parallel, runParent)
    for (const out of per) {
      results.push(...out.rows)
      if (out.structuralFail && !firstStructural) firstStructural = out.structuralFail
    }
  } else {
    for (const chunk of parentExprs) {
      const out = await runParent(chunk)
      results.push(...out.rows)
      if (out.structuralFail && !firstStructural) firstStructural = out.structuralFail
    }
  }

  // 收尾语义（与旧单批版对齐）：提交失败 / 父超时 / 父结构化 ERROR 属**结构性失败**，
  // 且没有任何一个父批产出过结果 ⇒ 整次调用 ok:false，调用方据此走 python 回退
  // （那边的字段/算子预检更全，能把坏条剔出来救回好条）。部分父批有产出时 ok:true，
  // 失败行如实随行 —— 已提交父批的配额已经花掉，整体回退只会再烧一遍。
  if (firstStructural && !results.some((r) => r.ok)) {
    return { ok: false, error: firstStructural, ...(lastQuota ? { quota_remaining: lastQuota } : {}) }
  }

  const evidenceLog: string[] = []
  if (unverified > 0) {
    evidenceLog.push(
      `${unverified} 条证据未齐（未验证＝不判可提交）` +
      // 预算耗尽要单独点名：它是**我们的**问题（模拟慢过取证预算），不是候选的问题。
      // 不分开说的话，下一次看到「证据缺」只会去怀疑表达式或换族 —— 方向完全错。
      (evidenceExhausted > 0
        ? `｜其中 ${evidenceExhausted} 条是取证预算 ${evidenceBudgetS}s 已耗尽（**没问**，不是平台没给）—— 调大 evidence_budget_s 或减批条数`
        : ''),
    )
  }
  s.clear()

  return {
    ok: true, engine: 'brain', region: opts.region, universe: opts.universe,
    results, evidence_log: evidenceLog,
    ...(lastQuota ? { quota_remaining: lastQuota } : {}),
  }
}
