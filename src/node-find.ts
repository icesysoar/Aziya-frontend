// node-find.ts — Houdini 21 Find / Quick Navigate 的纯判据层（不碰 DOM / Vue）
// 依据：本机 Houdini 21.0.440 help/network.zip!find.txt（搜索语法 + 过滤条件）
// 与 shortcuts.txt:289-300（Ctrl+F / `/`、Ctrl+G / `>`、Ctrl+Shift+G / `<`）。
// 口径：只读节点壳数据（title / widgetValues / data 旗标与状态位），不依赖引擎 cook。

import { matchHoudiniPattern } from './houdini-pattern.ts'

export type FindCompareOp = '=' | '!=' | '~=' | '>' | '>=' | '<' | '<='

export type FindAtom =
  | { kind: 'name'; pattern: string; exact?: boolean }
  | { kind: 'type'; pattern: string }
  | { kind: 'flag'; state: string; on: boolean }
  | { kind: 'rawParam'; key: string; op: FindCompareOp; value: string }
  | { kind: 'evalParam'; key: string; op: FindCompareOp; value: string }

export type FindExpr =
  | { kind: 'atom'; atom: FindAtom }
  | { kind: 'not'; expr: FindExpr }
  | { kind: 'and'; items: FindExpr[] }
  | { kind: 'or'; items: FindExpr[] }

export type FindFilter =
  | { type: 'name'; pattern: string; exact?: boolean }
  | { type: 'type'; pattern: string }
  | { type: 'rawParameter'; key: string; op: FindCompareOp; value: string }
  | { type: 'evaluatedParameter'; key: string; op: FindCompareOp; value: string }
  | { type: 'parameterState'; state: 'hasExpression' | 'offDefault' | 'hasValue' }
  | { type: 'state'; state: string; on: boolean }

export interface FindQuery {
  text?: string
  ignoreCase?: boolean
  filters?: FindFilter[]
  join?: 'all' | 'any'
}

export interface FindMatch {
  id: string
  name: string
  type: string
  index: number
  node: any
}

export interface QuickNavigateCandidate {
  id: string
  name: string
  type: string
  container: boolean
  path: string
  score: number
}

interface Token {
  kind: 'atom' | 'lparen' | 'rparen' | 'and' | 'or' | 'not'
  raw?: string
  quoted?: boolean
}

function tokenize(input: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '(') { out.push({ kind: 'lparen' }); i++; continue }
    if (ch === ')') { out.push({ kind: 'rparen' }); i++; continue }
    if (ch === '&') { out.push({ kind: 'and' }); i++; continue }
    if (ch === '|') { out.push({ kind: 'or' }); i++; continue }
    let raw = ''
    let quote = ''
    let firstQuoted = false
    let quoted = false
    while (i < input.length) {
      const c = input[i]
      if (quote) {
        if (c === quote) { quote = ''; i++; continue }
        raw += c; i++; continue
      }
      if (c === '"') {
        if (raw === '' && !quoted) firstQuoted = true
        quoted = true
        quote = c
        i++
        continue
      }
      if (/\s/.test(c) || c === '(' || c === ')' || c === '&' || c === '|') break
      raw += c
      i++
    }
    if (raw) {
      if (raw === 'NOT' && !firstQuoted) out.push({ kind: 'not' })
      else out.push({ kind: 'atom', raw, quoted: quoted && firstQuoted })
    }
  }
  return out
}

function stripQuotes(v: string): string {
  const s = v.trim()
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) return s.slice(1, -1)
  return s
}

function parseAtom(raw: string, quoted: boolean): FindAtom {
  const text = raw.trim()
  if (text.startsWith("'")) {
    const pat = text.slice(1).trim()
    if (!pat) return { kind: 'type', pattern: '*' }
    return { kind: 'type', pattern: /[*?[\]]/.test(pat) ? pat : pat + '*' }
  }
  if (!quoted) {
    const flag = /^([+-])([A-Za-z_][\w-]*)$/.exec(text)
    if (flag) return { kind: 'flag', state: flag[2].toLowerCase(), on: flag[1] === '+' }
  }
  const m = /^([A-Za-z_][\w.]*)(:~=|~=|:=|==|!=|>=|<=|=|:|>|<)(.*)$/.exec(text)
  if (m) {
    const key = m[1]
    const opToken = m[2]
    let value = stripQuotes(m[3])
    if (opToken === ':') {
      const cmp = /^(~=|!=|>=|<=|=|>|<)(.*)$/.exec(value)
      if (cmp) return { kind: 'evalParam', key, op: cmp[1] as FindCompareOp, value: stripQuotes(cmp[2]) }
      return { kind: 'evalParam', key, op: '=', value }
    }
    if (opToken === ':~=') return { kind: 'evalParam', key, op: '~=', value }
    if (opToken === ':=' || opToken === '=' || opToken === '==' || opToken === '!=' || opToken === '~=') {
      const op: FindCompareOp = opToken === '==' ? '=' : (opToken === ':=' ? '=' : opToken as FindCompareOp)
      return { kind: 'rawParam', key, op, value }
    }
    return { kind: 'evalParam', key, op: opToken as FindCompareOp, value }
  }
  if (quoted) return { kind: 'name', pattern: text, exact: true }
  return { kind: 'name', pattern: '*' + text + '*' }
}

function parseFindExpr(input: string): FindExpr | null {
  const tokens = tokenize(input)
  if (!tokens.length) return null
  let pos = 0

  const isStart = (t: Token | undefined) => !!t && (t.kind === 'atom' || t.kind === 'lparen' || t.kind === 'not')

  function parseUnary(): FindExpr | null {
    const tok = tokens[pos]
    if (!tok) return null
    if (tok.kind === 'not') {
      pos++
      const expr = parseUnary()
      return expr ? { kind: 'not', expr } : null
    }
    if (tok.kind === 'lparen') {
      pos++
      const expr = parseOr()
      if (!expr) return null
      if (tokens[pos]?.kind === 'rparen') pos++
      else return null
      return expr
    }
    if (tok.kind === 'atom') {
      pos++
      return { kind: 'atom', atom: parseAtom(tok.raw || '', !!tok.quoted) }
    }
    return null
  }

  function parseAnd(): FindExpr | null {
    const items: FindExpr[] = []
    let first = true
    while (pos < tokens.length) {
      const tok = tokens[pos]
      if (tok.kind === 'or' || tok.kind === 'rparen') break
      if (tok.kind === 'and') {
        if (first) return null
        pos++
        const right = parseUnary()
        if (!right) return null
        items.push(right)
        continue
      }
      if (!isStart(tok)) break
      const expr = parseUnary()
      if (!expr) return null
      items.push(expr)
      first = false
    }
    if (!items.length) return null
    return items.length === 1 ? items[0] : { kind: 'and', items }
  }

  function parseOr(): FindExpr | null {
    const items: FindExpr[] = []
    let left = parseAnd()
    if (!left) return null
    items.push(left)
    while (tokens[pos]?.kind === 'or') {
      pos++
      left = parseAnd()
      if (!left) return null
      items.push(left)
    }
    return items.length === 1 ? items[0] : { kind: 'or', items }
  }

  const expr = parseOr()
  if (!expr || pos !== tokens.length) return null
  return expr
}

export function parseFindQuery(text: string): FindExpr | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  const parsed = parseFindExpr(raw)
  if (parsed) return parsed
  return { kind: 'atom', atom: { kind: 'name', pattern: '*' + raw + '*' } }
}

export function nodeDisplayName(node: any): string {
  const d = node?.data || {}
  return String(d.title ?? d.name ?? d.label ?? d.display_name ?? node?.type ?? node?.id ?? '')
}

export function nodeTypeOf(node: any): string {
  return String(node?.type ?? node?.data?.nodeType ?? node?.data?.type ?? '')
}

function rawValueString(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  try { return JSON.stringify(v) } catch { return String(v) }
}

export interface RawParamRecord { key: string; label: string; raw: string }

export function rawParamRecordsOf(node: any): RawParamRecord[] {
  const d = node?.data || {}
  const values: Record<string, unknown> = {
    ...(d.params && typeof d.params === 'object' ? d.params : {}),
    ...(d.widgetValues && typeof d.widgetValues === 'object' ? d.widgetValues : {}),
  }
  const labels: Record<string, unknown> = d.widgetLabels && typeof d.widgetLabels === 'object' ? d.widgetLabels : {}
  const out: RawParamRecord[] = []
  for (const key of Object.keys(values)) {
    if (!key || key.startsWith('__')) continue
    out.push({ key, label: String(labels[key] ?? d.labels?.[key] ?? key), raw: rawValueString(values[key]) })
  }
  return out
}

function numeric(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v ?? '').trim()
  if (!s) return null
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

function compareValue(raw: string, op: FindCompareOp, wanted: string, ignoreCase: boolean): boolean {
  if (op === '~=') return matchHoudiniPattern(raw, wanted, { caseSensitive: !ignoreCase })
  const a = numeric(raw)
  const b = numeric(wanted)
  const rawEq = (): boolean => {
    if (a !== null && b !== null) return a === b
    const same = ignoreCase ? raw.trim().toLowerCase() === wanted.trim().toLowerCase() : raw.trim() === wanted.trim()
    if (same) return true
    if (/[*?[\]]/.test(wanted)) return matchHoudiniPattern(raw, wanted, { caseSensitive: !ignoreCase })
    return false
  }
  if (op === '=') return rawEq()
  if (op === '!=') return !rawEq()
  if (a === null || b === null) return false
  if (op === '>') return a > b
  if (op === '>=') return a >= b
  if (op === '<') return a < b
  if (op === '<=') return a <= b
  return false
}

function hasExpressionValue(raw: string): boolean {
  const s = String(raw ?? '')
  if (/[$`]|ch\s*\(|hou\.|expr\s*:|clamp\s*\(|fit\s*\(|sin\s*\(|cos\s*\(/i.test(s)) return true
  return /^[A-Za-z_]\w*\s*\(/.test(s)
}

function hasTimeDependence(node: any): boolean {
  const d = node?.data || {}
  if (d.timeDependent === true || d.animated === true) return true
  return rawParamRecordsOf(node).some((r) => /\$F\b|\$T\b|\$FF\b|\$N\b|frame|time/i.test(r.raw))
}

const STATE_ALIASES: Record<string, string> = {
  b: 'bypass', bypass: 'bypass',
  t: 'template', template: 'template',
  d: 'display', display: 'display',
  r: 'render', render: 'render',
  l: 'lock', lock: 'lock', locked: 'lock',
  k: 'frozen', frozen: 'frozen', softlock: 'frozen',
  f: 'selectabletemplate', selectabletemplate: 'selectabletemplate', selectable: 'selectabletemplate',
  assetlock: 'assetlock',
  comment: 'comment',
  warning: 'warning', warn: 'warning',
  error: 'error',
  message: 'message', msg: 'message',
  unload: 'unload', unloadflag: 'unload',
  time: 'time', timedependent: 'time',
  debug: 'debug',
}

function stateValue(node: any, state: string): boolean {
  const d = node?.data || {}
  switch (state) {
    case 'bypass': return !!d.bypass
    case 'template': return !!(d.muted || d.template || d.selectableTemplate)
    case 'display': return !!d.display
    case 'render': return !!d.render
    case 'lock': return !!d.locked
    case 'frozen': return !!d.frozen
    case 'selectabletemplate': return !!d.selectableTemplate
    case 'unload': return !!(d.unloaded || d.unload)
    case 'assetlock': return !!(d.assetLocked || d.bpLocked || (d.locked && (d.blueprintId || d.assetVersion)))
    case 'comment': return typeof d.comment === 'string' && d.comment.trim().length > 0
    case 'warning': return !!d.warning || d.status === 'warning' || (Array.isArray(d.warnings) && d.warnings.length > 0)
    case 'error': return !!d.error || !!d.errorText || d.status === 'error' || (Array.isArray(d.errors) && d.errors.length > 0)
    case 'message': return !!d.message || d.status === 'message'
    case 'time': return hasTimeDependence(node)
    case 'debug': return !!d.debug
    default: return false
  }
}

function resolveState(prefix: string): string[] {
  const p = prefix.trim().toLowerCase()
  if (!p) return []
  if (STATE_ALIASES[p]) return [STATE_ALIASES[p]]
  const hits = new Set<string>()
  for (const [alias, canonical] of Object.entries(STATE_ALIASES)) {
    if (alias.startsWith(p)) hits.add(canonical)
  }
  return [...hits]
}

export function matchesState(node: any, state: string, on = true, ignoreCase = false): boolean {
  const resolved = resolveState(state)
  if (!resolved.length) return false
  const anyOn = resolved.some((s) => stateValue(node, s))
  const anyOff = resolved.some((s) => !stateValue(node, s))
  return on ? anyOn : anyOff
}

function evalAtom(node: any, atom: FindAtom, ignoreCase: boolean): boolean {
  const name = nodeDisplayName(node)
  switch (atom.kind) {
    case 'name': {
      if (atom.exact) {
        return ignoreCase ? name.toLowerCase() === atom.pattern.toLowerCase() : name === atom.pattern
      }
      if (matchHoudiniPattern(name, atom.pattern, { caseSensitive: !ignoreCase })) return true
      return name !== '' && matchHoudiniPattern(nodeTypeOf(node), atom.pattern, { caseSensitive: !ignoreCase })
    }
    case 'type': return matchHoudiniPattern(nodeTypeOf(node), atom.pattern, { caseSensitive: !ignoreCase })
    case 'flag': return matchesState(node, atom.state, atom.on, ignoreCase)
    case 'rawParam': {
      const recs = rawParamRecordsOf(node)
      return recs.some((r) =>
        (matchHoudiniPattern(r.key, atom.key, { caseSensitive: !ignoreCase })
          || matchHoudiniPattern(r.label, atom.key, { caseSensitive: !ignoreCase }))
        && compareValue(r.raw, atom.op, atom.value, ignoreCase))
    }
    case 'evalParam': {
      const recs = rawParamRecordsOf(node)
      return recs.some((r) => {
        if (!(matchHoudiniPattern(r.key, atom.key, { caseSensitive: !ignoreCase })
          || matchHoudiniPattern(r.label, atom.key, { caseSensitive: !ignoreCase }))) return false
        return compareValue(r.raw, atom.op, atom.value, ignoreCase)
      })
    }
    default: return false
  }
}

function evalExpr(node: any, expr: FindExpr, ignoreCase: boolean): boolean {
  switch (expr.kind) {
    case 'atom': return evalAtom(node, expr.atom, ignoreCase)
    case 'not': return !evalExpr(node, expr.expr, ignoreCase)
    case 'and': return expr.items.every((e) => evalExpr(node, e, ignoreCase))
    case 'or': return expr.items.some((e) => evalExpr(node, e, ignoreCase))
    default: return false
  }
}

function evalFilter(node: any, f: FindFilter, ignoreCase: boolean): boolean {
  switch (f.type) {
    case 'name':
      return evalAtom(node, f.exact
        ? { kind: 'name', pattern: f.pattern, exact: true }
        : { kind: 'name', pattern: f.pattern }, ignoreCase)
    case 'type':
      return evalAtom(node, { kind: 'type', pattern: f.pattern }, ignoreCase)
    case 'rawParameter':
      return evalAtom(node, { kind: 'rawParam', key: f.key, op: f.op, value: f.value }, ignoreCase)
    case 'evaluatedParameter':
      return evalAtom(node, { kind: 'evalParam', key: f.key, op: f.op, value: f.value }, ignoreCase)
    case 'parameterState': {
      const recs = rawParamRecordsOf(node)
      if (f.state === 'hasExpression') return recs.some((r) => hasExpressionValue(r.raw))
      if (f.state === 'offDefault') return recs.length === 0 || recs.some((r) => r.raw === '' || r.raw === 'undefined' || r.raw === 'null')
      if (f.state === 'hasValue') return recs.some((r) => r.raw !== '')
      return false
    }
    case 'state':
      return matchesState(node, f.state, f.on, ignoreCase)
    default:
      return false
  }
}

export function runFindQuery(nodes: unknown, query: FindQuery = {}): FindMatch[] {
  const list = Array.isArray(nodes) ? nodes : []
  const ignoreCase = query.ignoreCase === true
  const text = String(query.text ?? '').trim()
  const expr = text ? parseFindQuery(text) : null
  const filters = Array.isArray(query.filters) ? query.filters : []
  const join = query.join === 'any' ? 'any' : 'all'
  const out: FindMatch[] = []
  for (let i = 0; i < list.length; i++) {
    const node: any = list[i]
    if (!node || typeof node !== 'object') continue
    const id = String(node.id ?? '')
    if (!id) continue
    if (expr && !evalExpr(node, expr, ignoreCase)) continue
    if (filters.length) {
      const ok = join === 'any'
        ? filters.some((f) => evalFilter(node, f, ignoreCase))
        : filters.every((f) => evalFilter(node, f, ignoreCase))
      if (!ok) continue
    }
    out.push({ id, name: nodeDisplayName(node), type: nodeTypeOf(node), index: i, node })
  }
  return out
}

export function nextMatchIndex(count: number, current: number, direction = 1): number {
  const n = Number(count)
  if (!Number.isFinite(n) || n <= 0) return -1
  const total = Math.trunc(n)
  const step = direction < 0 ? -1 : 1
  if (!Number.isFinite(current) || current < 0 || current >= total) return step > 0 ? 0 : total - 1
  return (Math.trunc(current) + step + total) % total
}

export function isSubgraphContainer(node: any): boolean {
  return !!(node?.data && (node.data.subgraph || node.data.blueprintId))
}

export function quickNavigateCandidates(
  nodes: unknown,
  typed: unknown,
  opts: { ignoreCase?: boolean; limit?: number } = {},
): QuickNavigateCandidate[] {
  const list = Array.isArray(nodes) ? nodes : []
  let q = String(typed ?? '').trim()
  if (q.startsWith('/')) {
    const segs = q.split('/')
    q = segs[segs.length - 1] || ''
  }
  const ignoreCase = opts.ignoreCase !== false
  const needle = ignoreCase ? q.toLowerCase() : q
  const found: Array<QuickNavigateCandidate & { order: number }> = []
  for (let i = 0; i < list.length; i++) {
    const node: any = list[i]
    if (!node || typeof node !== 'object') continue
    const id = String(node.id ?? '')
    if (!id) continue
    const d = node.data || {}
    if (d.interface === true || id.startsWith('subgraph_io') || id.startsWith('__')) continue
    const name = nodeDisplayName(node)
    const type = nodeTypeOf(node)
    const hay = ignoreCase ? name.toLowerCase() : name
    const hayType = ignoreCase ? type.toLowerCase() : type
    let score = 99
    if (!needle) score = 10
    else if (hay === needle) score = 0
    else if (hay.startsWith(needle)) score = 1
    else if (hay.includes(needle)) score = 2
    else if (hayType.startsWith(needle)) score = 3
    else if (hayType.includes(needle)) score = 4
    if (score === 99) continue
    found.push({
      id,
      name,
      type,
      container: isSubgraphContainer(node),
      path: '/' + name,
      score,
      order: i,
    })
  }
  found.sort((a, b) => a.score - b.score || a.order - b.order)
  const limit = Number.isFinite(opts.limit) && Number(opts.limit) > 0 ? Math.trunc(Number(opts.limit)) : 20
  return found.slice(0, limit).map(({ order, ...rest }) => rest)
}
