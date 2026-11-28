/**
 * favicon.ts — 从页面 HTML 里挑出站点图标候选（纯函数，无网络）
 * 谁在用：`src/mock/routes-shell-browser.ts` 的 GET /api/shell-browser/favicon。
 * 优先级：apple-touch-icon → rel=icon（尺寸大者、svg 优先）→ mask-icon →
 * 站点根下 /favicon.ico、/favicon.png、/apple-touch-icon.png；非 http(s) 一律跳过。
 */

interface FaviconLink {
  url: string
  rel: string
  sizes: string
  score: number
}

const ENTITY_RE = /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(raw: string): string {
  return raw.replace(ENTITY_RE, (m, code: string) => {
    const c = code.toLowerCase()
    if (NAMED[c]) return NAMED[c]
    try {
      const n = c.startsWith('#x') ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    } catch {
      return m
    }
  })
}

function attrOf(tag: string, name: string): string {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim() : ''
}

function largestSize(sizes: string): number {
  let best = 0
  for (const part of sizes.toLowerCase().split(/\s+/)) {
    if (part === 'any') best = Math.max(best, 1)
    const m = /^(\d+)x(\d+)$/.exec(part)
    if (m) best = Math.max(best, Number(m[1]), Number(m[2]))
  }
  return best
}

function relScore(rel: string): number {
  const tokens = rel.split(/\s+/)
  if (tokens.includes('apple-touch-icon')) return 120
  if (tokens.includes('apple-touch-icon-precomposed')) return 110
  if (tokens.includes('icon')) return 70
  if (tokens.includes('mask-icon')) return 20
  return 0
}

function sizeBonus(url: string, sizes: string, type: string): number {
  if (/\.svg(?:[?#]|$)/i.test(url) || /image\/svg\+xml/i.test(type)) return 25
  const n = largestSize(sizes)
  if (n >= 512) return 45
  if (n >= 180) return 40
  if (n >= 128) return 30
  if (n >= 96) return 25
  if (n >= 64) return 18
  if (n >= 32) return 8
  if (n >= 1) return 5
  return 0
}

/** 页面声明的图标候选（按优先顺序）；html 为空则只给根目录兜底 */
export function extractFaviconCandidates(html: string, pageUrl: string): string[] {
  let base = pageUrl
  let origin = ''
  try {
    const page = new URL(pageUrl)
    origin = page.origin
    const baseTag = /<base\b[^>]*>/i.exec(html)?.[0]
    const href = baseTag ? attrOf(baseTag, 'href') : ''
    if (href) base = new URL(href, page).href
  } catch {
    return []
  }

  const found: Array<FaviconLink & { index: number }> = []
  const seen = new Set<string>()
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0]
    const rel = attrOf(tag, 'rel').toLowerCase().replace(/\s+/g, ' ').trim()
    const base0 = relScore(rel)
    if (!base0) continue
    const href = attrOf(tag, 'href')
    if (!href) continue
    let abs: URL
    try {
      abs = new URL(href, base)
    } catch {
      continue
    }
    if (!/^https?:$/.test(abs.protocol)) continue
    if (seen.has(abs.href)) continue
    seen.add(abs.href)
    const sizes = attrOf(tag, 'sizes')
    found.push({
      url: abs.href,
      rel,
      sizes,
      score: base0 + sizeBonus(abs.href, sizes, attrOf(tag, 'type')),
      index: found.length,
    })
  }
  found.sort((a, b) => (b.score - a.score) || (a.index - b.index))

  const out = found.map((f) => f.url)
  if (origin && /^https?:/.test(origin)) {
    for (const p of ['/favicon.ico', '/favicon.png', '/apple-touch-icon.png']) {
      const u = origin + p
      if (!seen.has(u)) {
        seen.add(u)
        out.push(u)
      }
    }
  }
  return out
}
