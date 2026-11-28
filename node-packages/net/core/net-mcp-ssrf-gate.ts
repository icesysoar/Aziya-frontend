/**
 * mcp-ssrf-gate.ts — MCP 工具里的媒体 URL 守卫（吸收 EvoX M6 · ）
 * ============================================================================
 * EvoX 的 SSRF 媒体守卫当前代码零实现。本支落判据一处在 `checkMediaUrl`
 * （纯函数、零 fs、零网络），把"媒体 URL 能不能交给 fetch"这件事变成可重放的
 * 单测：每条规则一个反例（§2.18 式验收）。
 *
 * 守卫五条（EvoX 25 §7）：
 *   1) 只认 https（http/文件协议/本地路径一律拒）
 *   2) 无凭据（URL 不得带 user:pass@，否则可能把别处凭证发出去）
 *   3) 无端口（只认 https 默认 443；:8080/:80 等显式端点全拒）
 *   4) 主机准入（黑名单拒；有白名单则必须白名单内；内网/本地网段默认拒）
 *   5) 禁重定向（fetch 侧 redirect:'error' + 落盘前二次校验，见 belowFetchMediaUrl）
 *
 * 安全边界（如实写清楚，别当铁壁）：
 *   · 这是"能不能用"的判据，不是沙箱 —— 真拦截要靠调用方真用 redirect:'error'。
 *   · 主机白名单是调用方责任：不传白名单时本函数只禁黑名单 + 内网段，
 *     具体放谁管哪批域，落调用方（对齐 EvoX 的 allowlist 是外部配置）。
 *
 * 住 src/lib/：MCP executor、comfy-media-url 两条消费线共读同一把尺，
 * 不各写一份（§2.10 一能力一真相源）。
 */

export interface SsrFGuardOptions {
  /** 主机黑名单（子串或精确 host）；命中即拒 */
  blockHosts?: string[]
  /** 主机白名单（有则必须命中，精确 host 或 *. 前缀）；无则只按黑名单 + 内网段 */
  allowHosts?: string[]
}

export interface SsrFVerdict {
  ok: boolean
  /** 被拒时给哪条规则；过则 undefined */
  reason?: string
  /** 解析出的 host（归一化小写） */
  host?: string
  /** 解析失败的原文原因 */
  parseError?: string
}

/** 内网/本地/回环/特殊网段（默认拒，防 SSRF 打内网） */
const isPrivateHost = (host: string): boolean => {
  if (!host) return false
  const h = host.toLowerCase().replace(/\./g, '.')
  if (host === 'localhost' || host.endsWith('.local')) return true
  if (/^127\./.test(h) || /^10\./.test(h) || /^172\.(16|17|18|19|2[0-9]|3[0-1])\./.test(h)
    || /^192\.168\./.test(h) || /^192\.168\.1\.169$/.test(h) || h === '::1' || h === '[::1]') {
    return true
  }
  return false
}

/** 精确或通配（*.a.com）命中判据 */
const hostIn = (list: string[], host: string): boolean =>
  list.some((e) => {
    const t = e.toLowerCase()
    if (!t) return false
    if (t.startsWith('*.')) return host.endsWith(t.slice(1))
    return host === t
  })

export function checkMediaUrl(url: string, opts: SsrFGuardOptions = {}): SsrFVerdict {
  if (typeof url !== 'string' || !url.trim()) {
    return { ok: false, reason: 'empty', parseError: '不是有效 URL 字符串' }
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch (e) {
    return { ok: false, reason: 'unparseable', parseError: e instanceof Error ? e.message : 'bad url' }
  }
  const host = parsed.hostname?.toLowerCase() || ''

  // 1) 只认 https
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'not-https', host }
  }
  // 2) 无凭据（无 user:pass@）
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'has-credentials', host }
  }
  // 3) 无端口（只认默认 443）
  if (parsed.port) {
    return { ok: false, reason: 'has-port', host }
  }
  // 4) 主机准入
  if (isPrivateHost(host)) {
    return { ok: false, reason: 'private-host', host }
  }
  if (opts.blockHosts && hostIn(opts.blockHosts, host)) {
    return { ok: false, reason: 'blocked-host', host }
  }
  if (opts.allowHosts) {
    if (!hostIn(opts.allowHosts, host)) {
      return { ok: false, reason: 'not-allowed-host', host }
    }
  }

  return { ok: true, host }
}

/**
 * 给 fetch 用：先守卫，再 redirect:'error' + 二次校验最终 URL。
 * 返回 { ok, reason?, url? }；ok 时 url 是"真的能去"的那个。
 * 调用方拿 url 再发自己的 fetch（本函数只判，不代发，留给各自端点自己的 base）。
 */
export function belowFetchMediaUrl(
  url: string,
  opts: SsrFGuardOptions = {},
  fetchImpl?: (u: string, init?: RequestInit) => Promise<Response>,
): Promise<{ ok: boolean; reason?: string; url?: string }> {
  const v0 = checkMediaUrl(url, opts)
  if (!v0.ok) return Promise.resolve({ ok: false, reason: v0.reason })
  const fetchFn = fetchImpl || globalThis.fetch
  return fetchFn(url, { redirect: 'error', method: 'HEAD' }).then((res) => {
    if (!res.ok) return { ok: false, reason: `redirect-or-error ${res.status}` }
    const finalUrl = res.url ? new URL(res.url).href : url
    // 重定向落到的最终 URL 再过一遍（防"先合法后跳内网"）
    const v1 = checkMediaUrl(finalUrl, opts)
    return v1.ok ? { ok: true, url: finalUrl } : { ok: false, reason: v1.reason }
  }).catch((e) => ({ ok: false, reason: 'network', parseError: String(e) }))
}
