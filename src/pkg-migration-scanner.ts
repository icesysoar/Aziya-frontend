/**
 * pkg-migration-scanner.ts —— v2 包迁移清单的**只读**静态扫描器。
 *
 * 为什么独立：迁移前需要一张「每个 v2 包有哪些节点类型 / 端口 / 工作流 / 私有数据路径」的清单，
 * 但不能装载、求值或改动任何业务包（包求值期可能联网/写盘/起定时器，且安装目录不可写）。
 * 这里只读 `node-packages/<id>/package.json`、包内 .mjs/.js 源码文本与 workflows/*.json，
 * 静态推导上述四栏；不 import 任何包代码、不写盘、不联网、不依赖具体业务包。
 *
 * 契约口径：`node-packages/PACKAGE-CONTRACT.md` §2/§3/§6 + `src/shell-package-contract.ts`；
 * 私有数据落点 `<隐私根>/package-data/<id>/`、store 键 `<key>.json`（R3/R4）。
 */
import fs from 'node:fs'
import path from 'node:path'

/** 扫描期永不进入的目录名（范围外） */
const EXCLUDED_DIRS = new Set(['node_modules', '.scratch', '.tmp', 'out', 'dist'])
const MAX_SOURCE_FILES = 80
const MAX_SOURCE_BYTES = 4 * 1024 * 1024

export interface MigrationPort {
  direction: 'input' | 'output'
  name: string
  type: string
  required: boolean
}

export interface MigrationNodeType {
  type: string
  inputs: MigrationPort[]
  outputs: MigrationPort[]
}

export interface MigrationWorkflow {
  /** 相对包根的 posix 路径 */
  file: string
  page: string
  nodes: number
  edges: number
  types: string[]
}

export interface LegacyV2Package {
  /** 目录名 = 包唯一身份 */
  id: string
  dir: string
  manifestId: string
  name: string
  version: string
  specVersion: 2
  entry: string
  hasServer: boolean
  permissions: string[]
  nodeTypes: MigrationNodeType[]
  workflows: MigrationWorkflow[]
  /** 壳托管的私有数据路径（相对隐私根）：目录格 + 源码里显式读写的 store/storage 键文件 */
  privateDataPaths: string[]
  storeKeys: string[]
}

export interface LegacyV2ScanResult {
  root: string
  specVersion: 2
  packageCount: number
  packages: LegacyV2Package[]
}

interface Tok {
  k: 'str' | 'tpl' | 'word' | 'regex' | 'sym'
  v: string
}

const VALUE_START_WORDS = new Set(['return', 'typeof', 'case', 'yield', 'await', 'of', 'in', 'new', 'delete', 'void'])
const VALUE_START_SYMS = new Set(['(', '[', '{', ',', ':', '=', '!', '?', ';'])

/** 极简 JS 词法切片：字符串/模板/注释/正则整体成 token，避免括号匹配被字面量里的括号骗过 */
function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  const n = src.length
  let i = 0
  const prev = (): Tok | undefined => out[out.length - 1]
  const regexAllowed = (): boolean => {
    const p = prev()
    if (!p) return true
    if (p.k === 'word') return VALUE_START_WORDS.has(p.v)
    return p.k === 'sym' && VALUE_START_SYMS.has(p.v)
  }
  while (i < n) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (c === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      i = nl === -1 ? n : nl + 1
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
      continue
    }
    if (c === "'" || c === '"') {
      const quote = c
      let j = i + 1
      let val = ''
      while (j < n) {
        const ch = src[j]
        if (ch === '\\') {
          const next = src[j + 1] || ''
          val += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next
          j += 2
          continue
        }
        if (ch === quote) { j++; break }
        val += ch
        j++
      }
      out.push({ k: 'str', v: val })
      i = j
      continue
    }
    if (c === '`') {
      let j = i + 1
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === '`') { j++; break }
        j++
      }
      out.push({ k: 'tpl', v: '' })
      i = j
      continue
    }
    if (c === '/' && regexAllowed()) {
      let j = i + 1
      let inClass = false
      while (j < n) {
        const ch = src[j]
        if (ch === '\\') { j += 2; continue }
        if (ch === '[') inClass = true
        else if (ch === ']') inClass = false
        else if (ch === '/' && !inClass) { j++; break }
        else if (ch === '\n') break
        j++
      }
      while (j < n && /[a-z]/i.test(src[j])) j++
      out.push({ k: 'regex', v: '' })
      i = j
      continue
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1
      while (j < n && /[\w$]/.test(src[j])) j++
      out.push({ k: 'word', v: src.slice(i, j) })
      i = j
      continue
    }
    if (/[0-9]/.test(c)) {
      let j = i + 1
      while (j < n && /[\w.]/.test(src[j])) j++
      out.push({ k: 'word', v: src.slice(i, j) })
      i = j
      continue
    }
    out.push({ k: 'sym', v: c })
    i++
  }
  return out
}

const OPEN = new Set(['{', '[', '('])
const CLOSE = new Set(['}', ']', ')'])

/** 找到与 toks[open] 配对的右括号下标；失败返回 -1 */
function matchPair(toks: Tok[], open: number): number {
  const first = toks[open]?.v
  if (!OPEN.has(first)) return -1
  const stack = [first]
  for (let i = open + 1; i < toks.length; i++) {
    const v = toks[i].v
    if (OPEN.has(v)) stack.push(v)
    else if (CLOSE.has(v)) {
      const want = stack.pop()
      if (want === undefined) return -1
      const expect = want === '{' ? '}' : want === '[' ? ']' : ')'
      if (v !== expect) return -1
      if (!stack.length) return i
    }
  }
  return -1
}

/** 把对象/数组字面量的直接子片段切成 token 区间 [start, end) */
function topLevelRanges(toks: Tok[], open: number): Array<[number, number]> {
  const close = matchPair(toks, open)
  if (close === -1) return []
  const ranges: Array<[number, number]> = []
  let depth = 0
  let start = open + 1
  for (let i = open + 1; i < close; i++) {
    const v = toks[i].v
    if (OPEN.has(v)) depth++
    else if (CLOSE.has(v)) depth--
    else if (v === ',' && depth === 0) {
      if (i > start) ranges.push([start, i])
      start = i + 1
    }
  }
  if (close > start) ranges.push([start, close])
  return ranges
}

interface ObjFields {
  /** key → 值 token 区间 */
  fields: Map<string, [number, number]>
  /** spread 出来的标识符名 */
  spreads: string[]
}

function objectFields(toks: Tok[], open: number): ObjFields {
  const fields = new Map<string, [number, number]>()
  const spreads: string[] = []
  if (toks[open]?.v !== '{') return { fields, spreads }
  for (const [s, e] of topLevelRanges(toks, open)) {
    if (toks[s].v === '...' && toks[s + 1]?.k === 'word') {
      spreads.push(toks[s + 1].v)
      continue
    }
    const keyTok = toks[s]
    if ((keyTok.k === 'word' || keyTok.k === 'str') && toks[s + 1]?.v === ':') {
      fields.set(keyTok.v, [s + 2, e])
    }
  }
  return { fields, spreads }
}

function literalString(toks: Tok[], range?: [number, number]): string | null {
  if (!range || range[1] - range[0] !== 1) return null
  return toks[range[0]].k === 'str' ? toks[range[0]].v : null
}

function literalBool(toks: Tok[], range?: [number, number]): boolean | null {
  if (!range || range[1] - range[0] !== 1) return null
  const v = toks[range[0]]
  if (v.k === 'word' && v.v === 'true') return true
  if (v.k === 'word' && v.v === 'false') return false
  return null
}

function isLiteralOf(toks: Tok[], range: [number, number] | undefined, openChar: string): boolean {
  if (!range || toks[range[0]]?.v !== openChar) return false
  return matchPair(toks, range[0]) === range[1] - 1
}

function parsePorts(toks: Tok[], range: [number, number] | undefined, direction: 'input' | 'output'): MigrationPort[] | null {
  if (!range) return null
  if (isLiteralOf(toks, range, '{')) {
    const { fields } = objectFields(toks, range[0])
    const out: MigrationPort[] = []
    for (const [name, val] of fields) {
      const inner = isLiteralOf(toks, val, '{') ? objectFields(toks, val[0]).fields : new Map<string, [number, number]>()
      const type = literalString(toks, inner.get('type')) ?? literalString(toks, val) ?? ''
      out.push({ direction, name, type, required: literalBool(toks, inner.get('required')) ?? false })
    }
    return out
  }
  if (isLiteralOf(toks, range, '[')) {
    const out: MigrationPort[] = []
    for (const [s, e] of topLevelRanges(toks, range[0])) {
      if (isLiteralOf(toks, [s, e], '{')) {
        const f = objectFields(toks, s).fields
        const name = literalString(toks, f.get('name')) ?? literalString(toks, f.get('id')) ?? ''
        if (!name) continue
        out.push({
          direction, name,
          type: literalString(toks, f.get('type')) ?? '',
          required: literalBool(toks, f.get('required')) ?? false,
        })
      } else {
        const name = literalString(toks, [s, e])
        if (name) out.push({ direction, name, type: '', required: false })
      }
    }
    return out
  }
  return null
}

interface DefFields {
  type: string | null
  inputs: MigrationPort[] | null
  outputs: MigrationPort[] | null
}

/** 从 registerNode({...}) / const XXX = {...} 里静态提取节点定义 */
function collectDefs(toks: Tok[]): Map<string, DefFields> {
  const namedObjects = new Map<string, number>()
  const defOpens: number[] = []
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.k !== 'word') continue
    if (t.v === 'const' && toks[i + 1]?.k === 'word' && toks[i + 2]?.v === '=' && toks[i + 3]?.v === '{') {
      namedObjects.set(toks[i + 1].v, i + 3)
      defOpens.push(i + 3)
    } else if (t.v === 'registerNode' && toks[i + 1]?.v === '(' && toks[i + 2]?.v === '{') {
      defOpens.push(i + 2)
    }
  }
  const resolve = (open: number, seen: Set<number>): DefFields => {
    const acc: DefFields = { type: null, inputs: null, outputs: null }
    if (seen.has(open)) return acc
    seen.add(open)
    const { fields, spreads } = objectFields(toks, open)
    for (const spread of spreads) {
      const target = namedObjects.get(spread)
      if (target === undefined) continue
      const inherited = resolve(target, seen)
      if (!acc.type && inherited.type) acc.type = inherited.type
      if (!acc.inputs && inherited.inputs) acc.inputs = inherited.inputs
      if (!acc.outputs && inherited.outputs) acc.outputs = inherited.outputs
    }
    acc.type = literalString(toks, fields.get('type')) ?? acc.type
    const inPorts = parsePorts(toks, fields.get('inputs'), 'input')
    const outPorts = parsePorts(toks, fields.get('outputs'), 'output')
    if (inPorts) acc.inputs = inPorts
    if (outPorts) acc.outputs = outPorts
    if (!acc.inputs || !acc.outputs) {
      const ports = fields.get('ports')
      if (ports && isLiteralOf(toks, ports, '{')) {
        const pf = objectFields(toks, ports[0]).fields
        if (!acc.inputs) acc.inputs = parsePorts(toks, pf.get('input'), 'input')
        if (!acc.outputs) acc.outputs = parsePorts(toks, pf.get('output'), 'output')
      }
    }
    return acc
  }
  const byType = new Map<string, DefFields>()
  for (const open of defOpens) {
    const def = resolve(open, new Set())
    if (!def.type) continue
    const prev = byType.get(def.type)
    byType.set(def.type, {
      type: def.type,
      inputs: def.inputs ?? prev?.inputs ?? null,
      outputs: def.outputs ?? prev?.outputs ?? null,
    })
  }
  return byType
}

function isUnder(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function safeRelative(root: string, rel: string): string | null {
  if (!rel || path.isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) return null
  const full = path.resolve(root, ...rel.split('/'))
  if (!isUnder(root, full)) return null
  return full
}

function listSources(dir: string, entry: string): string[] {
  const preferred = safeRelative(dir, entry)
  const out: string[] = preferred && fs.existsSync(preferred) ? [preferred] : []
  const seen = new Set(out)
  let bytes = 0
  const walk = (cur: string): void => {
    if (out.length >= MAX_SOURCE_FILES || bytes >= MAX_SOURCE_BYTES) return
    for (const e of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_SOURCE_FILES || bytes >= MAX_SOURCE_BYTES) return
      const full = path.join(cur, e.name)
      if (e.isDirectory()) {
        if (EXCLUDED_DIRS.has(e.name) || e.name.startsWith('.') || e.name === 'workflows' || e.name === 'assets') continue
        walk(full)
      } else if (e.isFile() && /\.(mjs|js)$/.test(e.name) && !seen.has(full)) {
        try {
          const size = fs.statSync(full).size
          if (bytes + size > MAX_SOURCE_BYTES) continue
          bytes += size
          seen.add(full)
          out.push(full)
        } catch { /* 读不到的文件跳过 */ }
      }
    }
  }
  walk(dir)
  return out
}

const STORE_KEY_RE = /(?:context\.store|ctx\.storage)\s*\.\s*(?:read|write|get|set)\s*\(\s*(['"])([^'"]+)\1/g
const STORE_KEY_VALID = /^[A-Za-z0-9._-]{1,64}$/

function scanPackage(dir: string, name: string): LegacyV2Package | null {
  const manifestFile = path.join(dir, 'package.json')
  let manifest: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    manifest = parsed as Record<string, unknown>
  } catch { return null }
  if (manifest.specVersion !== 2) return null

  const id = name
  const entry = typeof manifest.entry === 'string' && manifest.entry ? manifest.entry : 'index.mjs'
  const rawTypes = Array.isArray(manifest.types) ? manifest.types.map(String).filter(Boolean) : []
  const declaredWorkflows = Array.isArray(manifest.workflows) ? manifest.workflows.map(String) : []
  const permissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []

  const sources = listSources(dir, entry)
  const portsByType = new Map<string, DefFields>()
  const storeKeys = new Set<string>()
  for (const file of sources) {
    let text: string
    try { text = fs.readFileSync(file, 'utf8') } catch { continue }
    const defs = collectDefs(tokenize(text))
    for (const [type, def] of defs) {
      const prev = portsByType.get(type)
      portsByType.set(type, {
        type,
        inputs: def.inputs ?? prev?.inputs ?? null,
        outputs: def.outputs ?? prev?.outputs ?? null,
      })
    }
    for (const m of text.matchAll(STORE_KEY_RE)) {
      const key = m[2]
      if (STORE_KEY_VALID.test(key)) storeKeys.add(key)
    }
  }

  const nodeTypes: MigrationNodeType[] = [...new Set(rawTypes)].sort().map((type) => {
    const def = portsByType.get(type)
    return { type, inputs: def?.inputs ?? [], outputs: def?.outputs ?? [] }
  })

  // 工作流：manifest 声明 + 磁盘 workflows/*.json 并集，逐个静态读图
  const wfFiles = new Set<string>()
  for (const rel of declaredWorkflows) {
    const clean = rel.replace(/\\/g, '/')
    if (safeRelative(dir, clean)) wfFiles.add(clean)
  }
  const wfDir = path.join(dir, 'workflows')
  if (fs.existsSync(wfDir)) {
    for (const e of fs.readdirSync(wfDir, { withFileTypes: true })) {
      if (e.isFile() && /\.json$/i.test(e.name)) wfFiles.add(`workflows/${e.name}`)
    }
  }
  const workflows: MigrationWorkflow[] = []
  for (const rel of [...wfFiles].sort()) {
    const full = safeRelative(dir, rel)
    if (!full || !fs.existsSync(full)) continue
    let doc: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(full, 'utf8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
      doc = parsed as Record<string, unknown>
    } catch { continue }
    const nodes = Array.isArray(doc.nodes) ? doc.nodes as Array<Record<string, unknown>> : []
    const edges = Array.isArray(doc.edges) ? doc.edges : []
    const types = [...new Set(nodes.map((n) => (n && typeof n.type === 'string' ? n.type : '')).filter(Boolean))].sort()
    workflows.push({
      file: rel,
      page: typeof doc.page === 'string' && doc.page ? doc.page : path.basename(rel, '.json'),
      nodes: nodes.length,
      edges: edges.length,
      types,
    })
  }

  const sortedKeys = [...storeKeys].sort()
  const privateDataPaths = [
    `package-data/${id}/`,
    ...sortedKeys.map((key) => `package-data/${id}/${key}.json`),
  ]

  return {
    id,
    dir: name,
    manifestId: typeof manifest.id === 'string' ? manifest.id : '',
    name: typeof manifest.name === 'string' ? manifest.name : '',
    version: typeof manifest.version === 'string' ? manifest.version : '',
    specVersion: 2,
    entry,
    hasServer: !!manifest.server && fs.existsSync(path.join(dir, 'server.mjs')),
    permissions,
    nodeTypes,
    workflows,
    privateDataPaths,
    storeKeys: sortedKeys,
  }
}

/** 只读扫描一个 node-packages 根，返回全部 `specVersion: 2` 包清单；默认取 cwd 下的 node-packages。 */
export function scanLegacyV2Packages(root: string = path.resolve(process.cwd(), 'node-packages')): LegacyV2ScanResult {
  const packages: LegacyV2Package[] = []
  if (root && fs.existsSync(root)) {
    for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue
      if (EXCLUDED_DIRS.has(entry.name) || entry.name.startsWith('.') || entry.name.startsWith('_')) continue
      const dir = path.join(root, entry.name)
      if (!fs.existsSync(path.join(dir, 'package.json'))) continue
      const pkg = scanPackage(dir, entry.name)
      if (pkg) packages.push(pkg)
    }
  }
  return { root, specVersion: 2, packageCount: packages.length, packages }
}
