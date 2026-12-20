/**
 * routes-shell-browser.ts — 壳内桥的三条口（主进程 ⇄ 后端）
 * ============================================================================
 * 谁在用：只有 **Electron 主进程**（`src/electron/main/shell-browser.ts` 那个领帧循环）。
 * 三条口全部只认全仓共用的那把 `Bearer mock`（鉴权在 server.ts 外层统一做，与
 * `/api/automation/execute` 同一种弱度 —— 那是 CLAUDE.md §2.12 与 记着的欠账，本笔不假装解决）。
 *
 * 为什么方向是"主进程来领"而不是"后端去推"：推就要在主进程开一个本机 HTTP 口，
 * 那与 docs/feasibility-browser-app-shell-20261004.md S1 反对的 `remote-debugging-port`
 * 是同一个形状的错误（本机任意进程即可驱动我们窗口里那块带应用身份的页面）。
 * 领的方向复用的是既有令牌与既有审计，**零新监听口**。
 *
 * ⚠ 这三条口**不是**给人或助手调的业务接口：它们搬运 CDP 帧，语义与闸都在别处
 *   （调用侧 `decideToolCall` 五维 + 宿主侧命令白名单）。别在界面上直接打它们。
 */
import {
  shellClaim, shellResolve, shellPushEvents, shellBridgeStats, shellAudit, shellAuditLog, SHELL_CLAIM_WAIT_MS,
} from '../../../src/sys-shell-browser-bridge.ts'
import { extractFaviconCandidates } from '../../../src/core-favicon.ts'
const FAVICON_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
const FAVICON_HTML_LIMIT = 600_000
const FAVICON_MAX_BYTES = 160_000
const FAVICON_CACHE_TTL = 60 * 60 * 1000
const FAVICON_MISS_TTL = 60 * 1000
const faviconCache = new Map<string, { icon: string; source: string; at: number }>()

function cacheFavicon(key: string, icon: string, source: string): void {
  if (faviconCache.size > 80) faviconCache.clear()
  faviconCache.set(key, { icon, source, at: Date.now() })
}

/** 只读前 600KB 的 HTML —— 图标声明都在 <head> 里，不为一张图标把整页下载完 */
async function readHtmlHead(url: string): Promise<string> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 9000)
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'user-agent': FAVICON_UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' },
    })
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
    const reader = r.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (total < FAVICON_HTML_LIMIT) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      total += value.length
    }
    void reader.cancel().catch(() => undefined)
    const buf = new Uint8Array(Math.min(total, FAVICON_HTML_LIMIT))
    let off = 0
    for (const c of chunks) {
      const take = Math.min(c.length, buf.length - off)
      buf.set(c.subarray(0, take), off)
      off += take
      if (off >= buf.length) break
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(buf)
  } finally {
    clearTimeout(timer)
  }
}

function sniffImageMime(buf: Uint8Array): string {
  if (buf.length < 4) return ''
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif'
  if (buf[0] === 0 && buf[1] === 0 && (buf[2] === 1 || buf[2] === 2) && buf[3] === 0) return 'image/x-icon'
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45) return 'image/webp'
  const head = new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, 512)).trimStart().toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml'
  return ''
}

/**
 * 取到图片本体并内联成 data URL —— 外链图标常被防盗链挡掉（Referer 不是它自己那站，
 * 实测 bilibili 的 512.png 在壳里 <img> 直接报错、curl 却 200），只存 URL 等于没取到；
 * data URL 还免掉主页每次开都去敲对方 CDN。取不到 / 太大回空串，交给下一个候选。
 */
async function verifyFavicon(url: string): Promise<string> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 6000)
  try {
    const r = await fetch(url, {
      signal: ctl.signal,
      redirect: 'follow',
      headers: { 'user-agent': FAVICON_UA, accept: 'image/*,*/*;q=0.8' },
    })
    if (!r.ok) {
      void r.body?.cancel().catch(() => undefined)
      return ''
    }
    const declared = String(r.headers.get('content-type') || '').toLowerCase().split(';')[0].trim()
    if (Number(r.headers.get('content-length') || 0) > FAVICON_MAX_BYTES) {
      void r.body?.cancel().catch(() => undefined)
      return ''
    }
    const buf = new Uint8Array(await r.arrayBuffer())
    if (!buf.length || buf.length > FAVICON_MAX_BYTES) return ''
    const mime = sniffImageMime(buf) || (declared.startsWith('image/') ? declared : '')
    if (!mime) return ''
    return `data:${mime};base64,${Buffer.from(buf).toString('base64')}`
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

async function handleFaviconRequest(q: URLSearchParams | undefined, res: any, send: any): Promise<void> {
  const raw = String(q?.get('url') || '')
  let page: URL
  try {
    page = new URL(raw)
  } catch {
    send(res, 400, { ok: false, error: 'bad_url' })
    return
  }
  if (!/^https?:$/.test(page.protocol)) {
    send(res, 400, { ok: false, error: 'bad_scheme' })
    return
  }
  const key = page.href
  const hit = faviconCache.get(key)
  if (hit && Date.now() - hit.at < (hit.source === 'none' ? FAVICON_MISS_TTL : FAVICON_CACHE_TTL)) {
    send(res, 200, { ok: true, icon: hit.icon, source: hit.source })
    return
  }

  let candidates: string[] = []
  let source = 'fallback'
  try {
    candidates = extractFaviconCandidates(await readHtmlHead(page.href), page.href)
    source = 'page'
  } catch {
    candidates = extractFaviconCandidates('', page.href)
  }
  for (const cand of candidates.slice(0, 6)) {
    const icon = await verifyFavicon(cand)
    if (!icon) continue
    cacheFavicon(key, icon, source)
    send(res, 200, { ok: true, icon, source })
    return
  }
  const fallback = `${page.origin}/favicon.ico`
  cacheFavicon(key, fallback, 'none')
  send(res, 200, { ok: true, icon: fallback, source: 'none' })
}

export function handleShellBrowserRoutes(ctx: any): boolean {
  const { method, path, json, res, send, q } = ctx
  const rsend = (code: number, obj: unknown) => { send(res, code, obj); return true }

  // 领一帧：队里没帧就挂住到 waitMs（长轮询）。异步自发响应 ⇒ 立刻 return true。
  if (method === 'POST' && path === '/api/shell-browser/claim') {
    const waitMs = Math.max(0, Math.min(Number(json?.waitMs) || SHELL_CLAIM_WAIT_MS, SHELL_CLAIM_WAIT_MS))
    shellClaim(waitMs)
      .then((got) => send(res, 200, { ok: true, ...got }))
      .catch((e) => send(res, 200, { ok: false, idle: true, error: String((e && e.message) || e) }))
    return true
  }

  // 回一帧的结果或错误（按 id 配对；对不上就如实回 accepted:false，不假装送达）
  if (method === 'POST' && path === '/api/shell-browser/result') {
    const accepted = shellResolve({ id: Number(json?.id), result: json?.result, error: json?.error })
    return rsend(200, { ok: true, accepted })
  }

  // 主进程把攒到的 CDP 事件批量送回来（console / network / dialog / loadEventFired 全靠这条）
  if (method === 'POST' && path === '/api/shell-browser/events') {
    const list = Array.isArray(json?.events) ? json.events : []
    const n = shellPushEvents(list)
    return rsend(200, { ok: true, count: n })
  }

  // 宿主留痕上报：认领了哪一页 / 拒了哪条命令 / 截图被可见性闸门挡下（只有宿主知道这几件事）
  if (method === 'POST' && path === '/api/shell-browser/audit') {
    shellAudit(String(json?.kind || ''), String(json?.detail || ''))
    return rsend(200, { ok: true })
  }

  // 读数：分得清「没人领」与「领了不回」—— 界面上那句提示要靠这个而不是靠猜；audit 给最近 50 条留痕
  if (method === 'GET' && path === '/api/shell-browser/stats') {
    return rsend(200, { ok: true, ...shellBridgeStats(), audit: shellAuditLog() })
  }

  // 主页取站点图标：读页面 <head> 的图标声明 → 逐个取到真图片（内联成 data URL）→ 回给界面。
  // 异步自发响应（要出网），所以先 return true 再把结果送回去。
  if (method === 'GET' && path === '/api/shell-browser/favicon') {
    void handleFaviconRequest(q, res, send).catch((e) => {
      try { send(res, 200, { ok: false, error: String((e && e.message) || e) }) } catch { /* 已断开的响应 */ }
    })
    return true
  }

  return false
}
