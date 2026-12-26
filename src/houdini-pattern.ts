// houdini-pattern.ts — Houdini 21 字符串模式匹配（help/patterns.txt + help/find.txt 语法）
// 规则（原版 patterns.txt:5-38）：`*` 匹配任意串、`?` 匹配单字符、`[chars]` 匹配字符集
// （不支持 [a-z] 连字符区间，连字符按字面）、`^pattern` 从前一匹配结果中剔除；
// 多个模式以空格分隔 = 并集（任一正模式命中且无排除模式命中）。
// 依据：本机 Houdini 21.0.440 houdini/help/network.zip!patterns.txt:5-38、find.txt 搜索语法。

export interface HoudiniPatternOptions {
  /** 默认大小写敏感（Houdini 原生）；Find 的 Ignore case 传 false */
  caseSensitive?: boolean
}

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g

function escapeChar(ch: string): string {
  return ch.replace(REGEX_SPECIAL, '\\$&')
}

function termSource(term: string): string {
  let out = ''
  for (let i = 0; i < term.length; i++) {
    const ch = term[i]
    if (ch === '*') { out += '.*'; continue }
    if (ch === '?') { out += '.'; continue }
    if (ch === '[') {
      const end = term.indexOf(']', i + 1)
      if (end <= i + 1) { out += '\\['; continue }
      const body = term.slice(i + 1, end)
      const cls = body.split('').map((c) => (/[\]\\^-]/.test(c) ? '\\' + c : c)).join('')
      out += '[' + cls + ']'
      i = end
      continue
    }
    out += escapeChar(ch)
  }
  return out
}

export function houdiniPatternToRegExp(pattern: string, opts: HoudiniPatternOptions = {}): RegExp {
  const p = String(pattern ?? '')
  if (!p) return /^/
  const { positive, negative } = splitPatternTerms(p)
  const posSrc = positive.length ? positive.map(termSource).join('|') : '.*'
  const negSrc = negative.length ? negative.map(termSource).join('|') : ''
  const source = '^' + (negSrc ? `(?!(?:${negSrc})$)` : '') + `(?:${posSrc})$`
  try {
    return new RegExp(source, opts.caseSensitive === false ? 'i' : '')
  } catch {
    return /(?!)/ 
  }
}

export function splitPatternTerms(pattern: string): { positive: string[]; negative: string[] } {
  const positive: string[] = []
  const negative: string[] = []
  for (const raw of String(pattern ?? '').split(/\s+/)) {
    if (!raw) continue
    if (raw.startsWith('^')) {
      const rest = raw.slice(1)
      if (rest) negative.push(rest)
    } else {
      positive.push(raw)
    }
  }
  return { positive, negative }
}

function singleTermMatches(text: string, term: string, caseSensitive: boolean): boolean {
  if (!term) return false
  try {
    return new RegExp('^' + termSource(term) + '$', caseSensitive ? '' : 'i').test(text)
  } catch {
    return false
  }
}

export function matchHoudiniPattern(text: unknown, pattern: unknown, opts: HoudiniPatternOptions = {}): boolean {
  const s = String(text ?? '')
  const raw = String(pattern ?? '').trim()
  if (!raw) return true
  const caseSensitive = opts.caseSensitive !== false
  const { positive, negative } = splitPatternTerms(raw)
  if (positive.length > 0 && !positive.some((t) => singleTermMatches(s, t, caseSensitive))) return false
  for (const neg of negative) if (singleTermMatches(s, neg, caseSensitive)) return false
  return true
}

export function matchPatternList(text: unknown, patterns: readonly unknown[], opts: HoudiniPatternOptions = {}): boolean {
  if (!patterns || patterns.length === 0) return true
  return patterns.some((p) => matchHoudiniPattern(text, p, opts))
}

export function hasHoudiniPatternSyntax(pattern: unknown): boolean {
  return /[*?[\]]|(?:^|\s)\^/.test(String(pattern ?? ''))
}
