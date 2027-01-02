// core-diy-appearance.ts — 壳级通用 DIY 外观描述符与安全作用域编译器
// 定位：DIY 系统的外观造型内核（布局/圆角/间距/尺寸/排版/显隐/结构）。不绑 canonical 四槽，
// 不依赖 data-az-* 属性；任何带 data-diy-scope="<nodeId>" 的容器都能被塑形。
// 颜色铁律（硬约束）：
//   · 所有颜色只能来自壳标准 token：颜色属性值只接受单个 var(--an-*) 引用；
//   · tokens 局部映射仅允许 --an-* 变量重定向到 var(--an-*)（换层级 token，跟随当前壳明暗主题）；
//   · 非颜色属性的值里也禁止夹带 hex / rgb() / hsl() 颜色，裸 CSS 同样走本清洗，绝不由 DIY 自造颜色。

export interface DiyAppearanceSpec {
  version: 1
  tokens?: Record<string, string>
  root?: Record<string, string>
  rules?: Record<string, Record<string, string>>
  css?: string
}

export const DIY_SCOPE_ATTR = 'data-diy-scope'

const MAX_VALUE_LEN = 400
const MAX_CSS_LEN = 20000
const MAX_RULES = 200
const MAX_DECLS_PER_RULE = 80

const CSS_PROP_RE = /^-?[a-zA-Z][a-zA-Z0-9-]*$/
const SHELL_TOKEN_VAR_RE = /^var\(--an-[a-z0-9-]+\)$/
// 壳历史遗留别名：--an-bg 从未在壳 CSS 定义（引用它会解析成透明 rgba(0,0,0,0)），统一归并到真实基底 token
const LEGACY_TOKEN_REF_MAP: Record<string, string> = { 'var(--an-bg)': 'var(--an-background)' }
// 语义护栏：壳里 --an-muted / --an-foreground 等是文字墨色，不是表面层。
// 表面类变量名（--an-bg* / --an-surface / --an-card / --an-hover / --an-popover）不许被重定向成墨色 token（否则背景会变成实心灰字色）。
const SURFACE_TOKEN_KEY_RE = /^--an-(?:bg|background|surface|card|hover|popover)(?:-|$)/
const FOREGROUND_ONLY_TOKEN_REF_RE = /^var\(--an-(?:foreground|muted|muted-foreground|card-foreground|input-foreground|primary-foreground|text-soft|text-dim)\)$/
const SHELL_TOKEN_NAME_RE = /^--an-[a-z0-9-]+$/
const RAW_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\s*\(|\b(?:red|blue|green|white|black|yellow|purple|orange|gray|grey|pink|brown|cyan|magenta)\b/i

const COLOR_PROPS = new Set([
  'color', 'background', 'background-color', 'background-image',
  'border-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'outline-color', 'text-decoration-color', 'text-emphasis-color', 'caret-color', 'accent-color',
  'fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color', 'column-rule-color',
  '-webkit-text-fill-color',
])

// 禁 CSS 注入字符（{};@<）、逃逸到全局根（html/body）、越界改 scope 属性本身；
// 放行直接子代组合符 >（外层已拼 scope 前缀，A > B 仍严格限定在本模块内部）。
const FORBIDDEN_SELECTOR_PART = /[{};<]|@|\[data-diy-scope|(?:^|[\s>+~])(?:html|body)(?=$|[\s.#:[>+~])/i

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

export function isDiyColorProp(prop: string): boolean {
  return COLOR_PROPS.has(prop.toLowerCase())
}

/** 清洗单个 CSS 属性值：颜色属性只放行单个 var(--an-*)；非颜色属性禁夹带任何颜色值 */
export function sanitizeDiyCssValue(prop: string, raw: unknown): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const v = String(raw).trim()
  if (!v || v.length > MAX_VALUE_LEN) return null
  if (/[{};]|@import|expression\s*\(|javascript\s*:|<\/?/i.test(v)) return null
  if (isDiyColorProp(prop)) {
    if (!SHELL_TOKEN_VAR_RE.test(v)) return null
    return LEGACY_TOKEN_REF_MAP[v] ?? v
  }
  if (RAW_COLOR_RE.test(v)) return null
  return v
}

function sanitizeDecls(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isRecord(raw)) return out
  let n = 0
  for (const [k, v] of Object.entries(raw)) {
    if (n >= MAX_DECLS_PER_RULE) break
    if (!CSS_PROP_RE.test(k) || k.startsWith('--')) continue
    const val = sanitizeDiyCssValue(k, v)
    if (val === null) continue
    out[k.toLowerCase()] = val
    n++
  }
  return out
}

function sanitizeTokens(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isRecord(raw)) return out
  for (const [k, v] of Object.entries(raw)) {
    if (!SHELL_TOKEN_NAME_RE.test(k)) continue
    // 颜色与壳 token 映射一律只允许 var(--an-*) 值，保证只换壳内层级/角色，不引外部色值
    if (typeof v !== 'string' || !SHELL_TOKEN_VAR_RE.test(v.trim())) continue
    const tv = v.trim()
    if (SURFACE_TOKEN_KEY_RE.test(k) && FOREGROUND_ONLY_TOKEN_REF_RE.test(tv)) continue
    out[k] = LEGACY_TOKEN_REF_MAP[tv] ?? tv
  }
  return out
}

/** 逗号分割选择器列表：括号/方括号/引号内的逗号不拆 */
export function splitDiySelectorList(selector: string): string[] {
  const parts: string[] = []
  let buf = ''
  let paren = 0
  let bracket = 0
  let quote: string | null = null
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (quote) {
      buf += ch
      if (ch === quote && selector[i - 1] !== '\\') quote = null
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; buf += ch; continue }
    if (ch === '(') paren++
    else if (ch === ')' && paren > 0) paren--
    else if (ch === '[') bracket++
    else if (ch === ']' && bracket > 0) bracket--
    if (ch === ',' && paren === 0 && bracket === 0) {
      parts.push(buf)
      buf = ''
    } else {
      buf += ch
    }
  }
  if (buf.trim()) parts.push(buf)
  return parts
}

export function scopeValueSelector(scopeValue: string): string {
  const escaped = String(scopeValue).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `[${DIY_SCOPE_ATTR}="${escaped}"]`
}

/** 把相对选择器分支绑定到模块作用域；冒号开头作用于模块根自身；双写属性提权到 (0,2,0) 但不越界 */
export function scopeDiySelectorBranch(branch: string, scopeValue: string): string | null {
  const part = branch.trim().replace(/\s+/g, ' ')
  if (!part || part.length > 300 || FORBIDDEN_SELECTOR_PART.test(part)) return null
  const scope = scopeValueSelector(scopeValue)
  const strong = `${scope}${scope}`
  if (part.startsWith(':')) return `${strong}${part}`
  return `${strong} ${part}`
}

function declBlock(selector: string, decls: Record<string, string>): string {
  const body = Object.entries(decls).map(([k, v]) => `${k}:${v}`).join(';')
  return body ? `${selector}{${body}}` : ''
}

function compileRules(raw: Record<string, Record<string, string>>, scopeValue: string): string {
  const out: string[] = []
  for (const [sel, decls] of Object.entries(raw)) {
    if (!decls || typeof decls !== 'object') continue
    const body = Object.entries(decls).map(([k, v]) => `${k}:${v}`).join(';')
    if (!body) continue
    const fullSels = splitDiySelectorList(sel)
      .map((b) => scopeDiySelectorBranch(b, scopeValue))
      .filter((s): s is string => !!s)
    if (fullSels.length) out.push(`${fullSels.join(',')}{${body}}`)
  }
  return out.join('\n')
}

function parseCssBlock(text: string, scopeValue: string): string {
  const out: string[] = []
  let i = 0
  const n = text.length
  while (i < n) {
    while (i < n && /\s/.test(text[i])) i++
    if (i >= n) break
    let j = i
    let quote: string | null = null
    let paren = 0
    while (j < n) {
      const ch = text[j]
      if (quote) {
        if (ch === quote && text[j - 1] !== '\\') quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '(') paren++
      else if (ch === ')' && paren > 0) paren--
      else if (paren === 0 && (ch === '{' || ch === ';' || ch === '}')) break
      j++
    }
    if (j >= n) break
    const head = text.slice(i, j).trim()
    if (text[j] !== '{') { i = j + 1; continue }
    let depth = 1
    let k = j + 1
    let q2: string | null = null
    while (k < n && depth > 0) {
      const c = text[k]
      if (q2) {
        if (c === q2 && text[k - 1] !== '\\') q2 = null
      } else if (c === '"' || c === "'") q2 = c
      else if (c === '{') depth++
      else if (c === '}') depth--
      k++
    }
    if (depth !== 0) break
    const inner = text.slice(j + 1, k - 1)
    i = k
    if (!head) continue
    if (head.startsWith('@')) {
      if (/^@media\b/i.test(head)) {
        const sub = parseCssBlock(inner, scopeValue)
        if (sub) out.push(`${head}{${sub}}`)
      }
      continue
    }
    const decls: Record<string, string> = {}
    for (const piece of inner.split(';')) {
      const idx = piece.indexOf(':')
      if (idx <= 0) continue
      const prop = piece.slice(0, idx).trim().toLowerCase()
      if (!CSS_PROP_RE.test(prop) || prop.startsWith('--')) continue
      const val = sanitizeDiyCssValue(prop, piece.slice(idx + 1).trim())
      if (val !== null) decls[prop] = val
    }
    const fullSels = splitDiySelectorList(head)
      .map((b) => scopeDiySelectorBranch(b, scopeValue))
      .filter((s): s is string => !!s)
    if (fullSels.length && Object.keys(decls).length) {
      out.push(`${fullSels.join(',')}{${Object.entries(decls).map(([k, v]) => `${k}:${v}`).join(';')}}`)
    }
  }
  return out.join('\n')
}

/** 归一化用户/预设输入：清洗所有键值，全空返回 null */
export function normalizeDiyAppearance(raw: unknown): DiyAppearanceSpec | null {
  if (!isRecord(raw)) return null
  const spec: DiyAppearanceSpec = { version: 1 }
  const tokens = sanitizeTokens(raw.tokens)
  if (Object.keys(tokens).length) spec.tokens = tokens
  const root = sanitizeDecls(raw.root)
  if (Object.keys(root).length) spec.root = root

  const rules: Record<string, Record<string, string>> = {}
  if (isRecord(raw.rules)) {
    let count = 0
    for (const [sel, d] of Object.entries(raw.rules)) {
      if (count >= MAX_RULES) break
      const cleanDecls = sanitizeDecls(d)
      if (!Object.keys(cleanDecls).length) continue
      const safeSel = sel.trim()
      if (!safeSel || safeSel.length > 300) continue
      const okBranches = splitDiySelectorList(safeSel)
        .map((b) => scopeDiySelectorBranch(b, 'probe'))
        .filter(Boolean)
      if (!okBranches.length) continue
      rules[safeSel] = cleanDecls
      count++
    }
  }
  if (Object.keys(rules).length) spec.rules = rules
  if (typeof raw.css === 'string' && raw.css.trim()) {
    const css = raw.css.slice(0, MAX_CSS_LEN)
    if (parseCssBlock(css.replace(/\/\*[\s\S]*?\*\//g, ''), 'probe')) spec.css = css
  }
  if (!spec.tokens && !spec.root && !spec.rules && !spec.css) return null
  return spec
}

/** 编译某模块（nodeId）的完整作用域 CSS；无有效内容返回空串 */
export function compileDiyAppearanceCss(raw: unknown, scopeValue: string): string {
  if (!scopeValue || !String(scopeValue).trim()) return ''
  const spec = normalizeDiyAppearance(raw)
  if (!spec) return ''
  const scope = scopeValueSelector(scopeValue)
  const strong = `${scope}${scope}`
  const out: string[] = []
  if (spec.tokens && Object.keys(spec.tokens).length) out.push(declBlock(strong, spec.tokens))
  if (spec.root && Object.keys(spec.root).length) out.push(declBlock(strong, spec.root))
  if (spec.rules) out.push(compileRules(spec.rules, scopeValue))
  if (spec.css) {
    const compiled = parseCssBlock(spec.css.replace(/\/\*[\s\S]*?\*\//g, ''), scopeValue)
    if (compiled) out.push(compiled)
  }
  return out.filter(Boolean).join('\n')
}
