/**
 * net-request-guard.ts — 请求侧三条**纯判据**（2026-11-21 从 sys-server.ts 的 411 行请求回调里切出来）。
 * 为什么值得单独一块：这三格以前和 HTTP 传输（写响应头、res.end）住在一行里 ⇒ 想验「Origin 该不该放行」
 * 必须起整个后端。现在判据不吃 res，能被单测直接喂样本。传输那一侧仍归 sys-server（它才是 HTTP）。
 * 口径逐字照搬，没放宽任何一条：空 Origin 仍拒、`null`/`file://` 仍放行（桌面壳的实测坑记在原注释里）、
 * IPv6 字面量仍先剥方括号、token 仍认 Bearer 头与 `?token=` 两条通道。
 */
import { URL } from 'node:url'

export function originAllowed(origin: unknown): boolean {
  if (!origin) return false
  // 桌面启动器（生产档）经 loadFile 加载 dist ⇒ 渲染层是 file:// 页。Chromium 对这类页面的 fetch 送的
  // 是字面量 `null`（少数路径送 `file://`）—— 这不是跨站来源，是壳自己的页面。代价说清：同机任何 file://
  // 页面都能过这层；端口只绑 127.0.0.1 且写端点要 Bearer，单机单用户的桌面壳可接受。要收紧得给壳页配
  // 自定义协议（main.ts 层的事），不在这一格做。
  if (origin === 'null' || origin === 'file://') return true
  try {
    const o = new URL(String(origin))
    // WHATWG URL 的 hostname 对 IPv6 字面量带方括号（`http://[::1]:23333` → hostname 是 `[::1]`）。
    // 直接等值比较永远 false ⇒ 该来源会拿到 `Access-Control-Allow-Origin: null` 而被浏览器拒掉。先剥括号。
    const host = o.hostname.replace(/^\[/, '').replace(/\]$/, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return false
  }
}

/** token 两条通道：Bearer 头，或 `?token=`（webview 导航带不了 Authorization 头）。 */
export function tokenFromRequest(req: { headers?: Record<string, unknown>; url?: string }): string | null {
  const auth = req.headers?.['authorization']
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.slice(7).trim()
  try {
    const u = new URL(String(req.url), 'http://localhost')
    const q = u.searchParams.get('token')
    if (q) return q
  } catch { /* 读不出 url：按无 token 处理，不猜 */ }
  return null
}

export function tokenMatches(t: string | null, expected: string): boolean {
  return typeof t === 'string' && t.length > 0 && t === expected
}
