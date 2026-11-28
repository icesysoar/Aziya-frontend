/**
 * comfy-proxy.ts — ComfyUI 跨域代理转发（platform-04-1 V2）
 * ============================================================================
 * renderer 禁直连外部 ComfyUI（CORS + 桌面端口暴露面），mock 后端以本模块
 * 逐请求转发 /api/comfy/proxy/* → COMFY_UPSTREAM（缺省见下方 comfyUpstreamBase：
 * 我们自己的 8190，不是 ComfyUI-Desktop 的 8188）。
 * 逻辑从 server.ts 分流出来独立成模块 = 可单测（上游用 in-process stub server）。
 * 二进制（/view 图字节）原样透传，绝不过 JSON 通道（有损教训同源）。
 */

export interface ProxyRequest {
  method: string
  /** 代理前缀之后的路径 + 查询串，如 /history/abc?x=1 */
  subPathQuery: string
  headers: Record<string, string | string[] | undefined>
  body?: Buffer
}

export interface ProxyResponse {
  status: number
  contentType: string
  body: Buffer
}

/**
 * 我们这一侧的运行时上游（缺省 **8190，不是 ComfyUI-Desktop 的 8188**）。
 * 下令（用户 2026-10-08）：要自己开端口，不跟 comfy UI 混。混的代价两件都实测过：
 * 附身 —— 8188 上有用户自己的 ComfyUI 在跑时 `probeComfyAlive` 判 `already_running`，
 * 直接把你那份当我们的后端（任务队列算谁的说不清）；误杀 —— 启动超时路上 `stopComfy()`
 * 按 pid taskkill，端口撞车会关掉别人开的 ComfyUI。
 * ⇒ 各占一个端口：我们起自己的（8190），你的 8188 不碰也不关；要指回去照旧有两条口：
 * 环境变量 `COMFY_UPSTREAM`，或 设置 → 本地 的端口/安装目录。
 */
export function comfyUpstreamBase(env: Record<string, string | undefined> = process.env): string {
  return String(env.COMFY_UPSTREAM || 'http://127.0.0.1:8190').replace(/\/+$/, '')
}

import { LLAMA_DEFAULT_PORT } from '../../llm/core/llm-llama-runtime.ts'
/**
 * 8190 这一个缺省**同时是两个角色的缺省**，这一句不是推测而是两个文件各写一遍读出来的：
 *   · `comfyUpstreamBase()` —— 整图提交要打的「Comfy 兼容 /prompt」；
 *   · `llama-runtime.ts` 的 `LLAMA_DEFAULT_PORT` —— 我们自己那颗 llama-server（GGUF 文本/视觉那一路）。
 * 而 llama-server **没有 /prompt**：它会把这一句回成一个 4xx。4xx 本身不说话，于是下一个读到
 * 「提交失败 404」的人会去查复刻页的接线、查序列化器 —— 而真正的原因只是**两个运行时抢了同一个缺省端口**。
 * 宪法 §1.6：报错不许把人支向相反的动作。本函数只做一件事——把已经发生的那一句说清是谁在应答。
 *
 * ⚠ 这里刻意**不**改端口、不改缺省、不动 `COMFY_UPSTREAM` 的语义：那属结构改动（设置「本地」那一屏
 *   与 `comfy-runtime.ts` 那一串探针都跟着漂），挂在 上等一句口径。这里只补读数。
 */
export function upstreamRoleNote(upstreamBase: string): string {
  // 端口号的真相源只有 `llama-runtime.ts` 那一个常量 —— 在这里再写一遍 8190 就是第二份口径
  if (upstreamBase !== `http://127.0.0.1:${LLAMA_DEFAULT_PORT}`) return ''
  return (
    `（端口撞车提示：提交上游用的是缺省 ${upstreamBase}，而这一号同时是我们自己 llama-server 的缺省端口` +
    `（判据在 mock/llama-runtime.ts 的 LLAMA_DEFAULT_PORT）。llama-server 不提供 /prompt，` +
    `所以这一句 4xx 不代表复刻页的接线坏了。要分开请显式设 COMFY_UPSTREAM 或 设置 → 本地 指一个不同端口。）`
  )
}

/** Comfy 才有、llama-server 没有的那几张口（只有这些口上的失败值得附那句提示） */
const COMFY_ONLY_PATH = /^\/(prompt|history|queue|view|system_stats|upload_image|upload\/model)([/?]|$)/
/** llama-server 4xx 的指纹：它独有的错误类型键。这句提示的本意就是「你打到了 llama-server」——
 *  2026-10-26 起以此为门：ComfyUI 本尊自己的 4xx（`prompt_no_outputs` 这类，还带 node_errors）
 *  不再被误贴——8190 上合法住着 ComfyUI 时，那句「llama-server 不提供 /prompt」就是把人支向
 *  相反方向的假话（实测：空图校验 400 也曾被贴上这句）。 */
const LLAMA_404_FINGERPRINT = '"404_not_found"'

/**
 * 给一次「Comfy 专属口上的失败应答」附那句提示。**纯函数、只碰 JSON、失败即原样返回**：
 * 状态码、`error` 键、二进制字节一概不改（`/view` 那条透传纪律是 的有损教训，不许被这次顺带洗掉）。
 */
export function annotateComfyFailure(res: ProxyResponse, subPathQuery: string, upstreamBase: string): ProxyResponse {
  // 吃**这一次真的在用**的那个 base，不吃缺省值：调用方可能从设置里指了别的端口，
  // 拿缺省去判撞车就会在别人已经分开的端口上多说一句假话。
  const note = upstreamRoleNote(upstreamBase)
  if (!note) return res
  if (res.status < 400 || !COMFY_ONLY_PATH.test(subPathQuery)) return res
  if (!res.contentType.includes('json')) return res
  // 不是 llama 的 4xx 不贴（见 LLAMA_404_FINGERPRINT 上那条注释）：提示范围收窄到「真的撞车」
  if (!res.body.toString('utf-8').includes(LLAMA_404_FINGERPRINT)) return res
  try {
    const o = JSON.parse(res.body.toString('utf-8')) as Record<string, unknown>
    if (!o || typeof o !== 'object' || Array.isArray(o)) return res
    if (typeof o.message === 'string') o.message = `${o.message} ${note}`
    else o.message = note
    return { ...res, body: Buffer.from(JSON.stringify(o)) }
  } catch {
    return res // 解析不动就原样交回 —— 宁可不说话，不许改坏别人的字节
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 上游是怎么挑出来的（2026-10-26：K2 出不了图的真因就长在这一段）
// ─────────────────────────────────────────────────────────────────────────────
/**
 * 病：`comfyUpstreamBase()` 的缺省 **8190** 与 `llama-runtime.ts` 的 `LLAMA_DEFAULT_PORT`
 * 是同一个号。用户那台机器上 8190 常驻的是**我们自己的 llama-server**（实测 argv：
 * `--port 8190 --model Qwen3.8-27B…`），于是「提交整图」打到的不是 ComfyUI：
 *   · `POST /prompt` → llama-server 没这张口，回 4xx ⇒ 界面「提交被拒」；
 *   · 代理层判「端口开着但不是 ComfyUI」⇒ `comfy_port_occupied`，可它点名的是"关掉占用进程"，
 *     而占用者是**我们自己的**进程 —— 报错把人支向相反的动作（宪法 §1.6）。
 * 而用户真正在跑的那台 ComfyUI（Comfy-Desktop）在 **8188**，我们一次都没问过它。
 *
 * 修法（不改任何一端的缺省端口，不动 那条待裁口径）：
 *   ① env `COMFY_UPSTREAM`（运维/冒烟操作杆，最高）；
 *   ② 设置 `comfy-settings.json` 的 `upstream`（用户显式指的那台，写到盘上就生效）；
 *   ③ 探一探本机候选：`[8190, 8188]` —— **按"应答得像 ComfyUI"判**，不是"端口开着就算"；
 *   ④ 都不像 ⇒ 回 `comfyUpstreamBase()`，让自动拉起那段原样工作（行为一字未变）。
 * 「像 ComfyUI」的唯一判据 = `/system_stats` 200 且 body 里有 `system` 键（ComfyUI 真形状；
 * llama-server 这张口没有，404 或它自己的 JSON 都对不上）。
 */
/**
 * 探测候选 = 【我们自己的运行时（端口真相源只有 `comfyUpstreamBase` 一处）】+【Comfy-Desktop】。
 * 刻意不在这里再写一遍 8190：那会让"端口口径只有一处"当场破功（锁
 * `comfy-proxy-port-collision.test.ts` ③ 数就是这个字面量出现的次数）。
 */
const COMFY_DESKTOP_URL = 'http://127.0.0.1:8188'
function comfyUpstreamCandidates(env: Record<string, string | undefined> = process.env): string[] {
  return [comfyUpstreamBase(env), COMFY_DESKTOP_URL]
}

/** 探活判据：只有真 ComfyUI 才算数（端口开着不等于它在应答 ComfyUI 的口） */
export async function looksLikeComfy(
  base: string,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response> = (u, i) => globalThis.fetch(u, i),
  timeoutMs = 1500,
): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${base.replace(/\/+$/, '')}/system_stats`, { signal: ctrl.signal })
    if (!res.ok) return false
    const j = (await res.json()) as Record<string, unknown>
    return !!j && typeof j === 'object' && j.system !== undefined
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

export interface ResolveUpstreamOpts {
  env?: Record<string, string | undefined>
  /** comfy-settings.json 里那一格（空/缺 = 没显式指） */
  configured?: string
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>
  /** 候选表（单测注入；缺省 COMFY_UPSTREAM_CANDIDATES） */
  candidates?: readonly string[]
  /** 2026-10-26：**排最前**的额外候选 —— 调用方把我们自己拉起那台的记录 upstream 递进来
   * （启动时换过口的新实例就靠它被找到；记录住哪是 comfy-runtime 的事，本模块不反向 import 它） */
  extraCandidates?: readonly string[]
  /** 探测结果缓存（ms）：0 = 每次都探（单测用） */
  cacheMs?: number
}

export interface ResolvedUpstream {
  base: string
  /** 这个 base 是怎么来的 —— 报错与日志要说得出口 */
  source: 'env' | 'settings' | 'probe' | 'default'
}

let probeCache: { at: number; value: ResolvedUpstream } | null = null

function normalizeBase(v: string): string {
  const s = String(v || '').trim()
  if (!s) return ''
  const withScheme = /^https?:\/\//i.test(s) ? s : `http://${s}`
  return withScheme.replace(/\/+$/, '')
}

/**
 * 定「这一轮到底打哪台上游」。顺序见上方长注；任何一步失败都往下走，绝不抛。
 */
export async function resolveComfyUpstream(opts: ResolveUpstreamOpts = {}): Promise<ResolvedUpstream> {
  const env = opts.env || process.env
  const explicitEnv = normalizeBase(String(env.COMFY_UPSTREAM || ''))
  if (explicitEnv) return { base: explicitEnv, source: 'env' }
  const configured = normalizeBase(String(opts.configured || ''))
  if (configured) return { base: configured, source: 'settings' }

  const cacheMs = opts.cacheMs ?? 30_000
  if (probeCache && Date.now() - probeCache.at < cacheMs) return probeCache.value

  const candidates = opts.candidates || comfyUpstreamCandidates(env)
  // 额外候选（我们自己那台的记录 upstream）排最前：它是我方的、确定性的，先探它
  const ordered = [...(opts.extraCandidates || []).map(normalizeBase).filter(Boolean), ...candidates.map(normalizeBase)]
  const seenCand = new Set<string>()
  for (const c of ordered) {
    const base = c
    if (!base || seenCand.has(base)) continue
    seenCand.add(base)
    if (await looksLikeComfy(base, opts.fetchImpl)) {
      // 探到的结果不稳定就别缓存（缓存多久由调用方给）；探到就记住，省掉每次请求 1.5s
      const value: ResolvedUpstream = { base, source: 'probe' }
      if (cacheMs > 0) probeCache = { at: Date.now(), value }
      return value
    }
  }
  // 都不像 ComfyUI ⇒ 交回缺省，让「自动拉起」那段照旧工作（它自己会点名端口被谁占）
  return { base: comfyUpstreamBase(env), source: 'default' }
}

/** 单测/设置变更后清缓存（设置一改就该重探，不许拿旧结论说新话） */
export function clearComfyUpstreamCache(): void {
  probeCache = null
}

export async function forwardComfyProxy(upstreamBase: string, req: ProxyRequest): Promise<ProxyResponse> {
  const headers: Record<string, string> = {}
  if (req.headers['content-type']) headers['Content-Type'] = String(req.headers['content-type'])
  try {
    const res = await fetch(`${upstreamBase}${req.subPathQuery}`, {
      method: req.method,
      headers,
      // @types/node 22 的 Buffer 与 DOM 的 BodyInit 类型不互认（运行时 undici 接受 Buffer，
      // 代理链路实测正常）—— 显式 cast 保持类型面干净（2026-09-25 typecheck 门禁修复）。
      body: (['GET', 'HEAD'].includes(req.method) || !req.body?.length
        ? undefined
        : req.body) as unknown as RequestInit['body'],
    })
    const buf = Buffer.from(await res.arrayBuffer())
    const ct = res.headers.get('content-type') || 'application/octet-stream'
    return annotateComfyFailure({ status: res.status, contentType: ct, body: buf }, req.subPathQuery, upstreamBase)
  } catch (e) {
    return {
      status: 502,
      contentType: 'application/json; charset=utf-8',
      body: Buffer.from(JSON.stringify({ ok: false, error: 'comfy_unreachable', message: String((e as Error)?.message || e) })),
    }
  }
}
