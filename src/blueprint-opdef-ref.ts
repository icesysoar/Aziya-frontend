// blueprint-opdef-ref.ts — G7 / T6：资产定义的内嵌资源（图标/脚本/帮助）与 opdef: 引用解析
//
// Houdini 原版：资产包内可带内嵌文件，定义里用 `opdef:.?name`（相对当前资产）或
// `opdef:/Sop/myasset?file`（按资产路径）自引用（assets.zip!opdef.txt、ExtraFileOptions）。
// 本仓等价物：蓝图定义在 `params.__hda.opdef`（或顶层 `opdef`）挂资源段：
//   { embedded: { 'icon.svg': '<svg .../>', 'script.py': '...', 'help.txt': '...' },
//     icon: 'opdef:.?icon.svg', script: 'opdef:.?script.py', help: 'opdef:.?help.txt' }
// 资源槽（icon/script/help/source）与内嵌文件内容都可以写 opdef: 引用，解析时逐段跟随：
//   · 引用不存在 → 可读「缺失」结果（display/error 非空，界面显示提示而不是留白）
//   · 自引用 / 互相引用 → 终止并报「成环」，绝不无限递归
import { blueprintInternalNameOf, readBlueprintHdaMeta } from './blueprint-hda.ts'

export const OPDEF_SCHEME = 'opdef:'
export const OPDEF_MAX_DEPTH = 32
const SLOT_NAMES = ['icon', 'script', 'help', 'source'] as const
// Houdini 资产路径里的算子家族段（/Sop/myasset、/Object/geo…）：本仓不区分家族，匹配时跳过
const OPERATOR_FAMILIES = /^(sop|obj|object|dop|chop|cop|cop2|lop|shop|vop|rop)$/i

export type OpdefResourceKind = 'icon' | 'script' | 'help' | 'file'
export type OpdefRefStatus = 'ok' | 'missing' | 'cycle' | 'invalid'

export interface OpdefRefResult {
  ok: boolean
  status: OpdefRefStatus
  /** 原始引用串（如 opdef:.?icon.svg） */
  ref: string
  /** 命中的定义键（相对引用为所属定义的键）；未命中时为请求的定义段 */
  target: string
  /** 请求的内嵌资源名（问号后的部分） */
  file: string
  kind: OpdefResourceKind
  /** 解析到的资源内容；ok=false 时为 '' */
  content: string
  /** 可读错误；ok=true 时为 '' */
  error: string
  /** 界面展示文本：ok 时即 content；缺失/成环/非法时为可读提示（绝不空白） */
  display: string
  /** 命中位置（embedded:名字 / slot:槽名）；未命中为 '' */
  via: string
  /** 走过的引用链（环状时最后一项是重复出现的键） */
  chain: string[]
}

export interface OpdefResolveOpts {
  /** 当前定义（对象）或 defs 里的键；相对引用 opdef:.?file 以它为基准 */
  from?: unknown
  fromKey?: string
  /** 跟随层数上限（防病态长链） */
  maxDepth?: number
}

export interface OpdefAssetResources {
  icon: OpdefRefResult | null
  script: OpdefRefResult | null
  help: OpdefRefResult | null
  source: OpdefRefResult | null
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const has = (o: Record<string, unknown>, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)

/** 是否 opdef: 引用串。 */
export function isOpdefRef(raw: unknown): boolean {
  return /^opdef:/i.test(str(raw))
}

/** 按资源名后缀猜资源角色（图标/脚本/帮助/其它内嵌文件）。 */
export function opdefResourceKindOf(file: unknown): OpdefResourceKind {
  const f = str(file).toLowerCase()
  if (!f) return 'file'
  if (/\.(svg|png|jpe?g|gif|webp|ico|bmp)$/.test(f) || /(^|\/)(icon|logo)(\.|$)/.test(f)) return 'icon'
  if (/\.(py|pyc|js|mjs|cjs|ts|sh|bat|cmd|vfl|vex|hs|hscript)$/.test(f)) return 'script'
  if (/\.(txt|md|markdown|html?|help|rst)$/.test(f)) return 'help'
  return 'file'
}

interface ParsedRef { ref: string; target: string; file: string }
type ParseOutcome = { ok: true; parts: ParsedRef } | { ok: false; ref: string; target: string; file: string; error: string }

function parseRef(raw: unknown): ParseOutcome {
  const s = str(raw)
  if (!s) return { ok: false, ref: '', target: '', file: '', error: '空引用：opdef: 引用形如 opdef:.?icon.svg 或 opdef:/user/名字?help.txt' }
  if (!/^opdef:/i.test(s)) return { ok: false, ref: s, target: '', file: '', error: `不是 opdef: 引用：${s}` }
  const body = s.slice(OPDEF_SCHEME.length).trim()
  const q = body.indexOf('?')
  if (q < 0) return { ok: false, ref: s, target: body, file: '', error: `opdef: 引用缺少 ?资源名：${s}` }
  let target = body.slice(0, q).trim()
  if (target === './') target = '.'
  const file = body.slice(q + 1).trim().replace(/^\.\//, '')
  if (!target) return { ok: false, ref: s, target: '', file, error: `opdef: 引用缺少定义段（. 或 /归属/名字）：${s}` }
  if (!file) return { ok: false, ref: s, target, file: '', error: `opdef: 引用缺少资源名（? 后面不能为空）：${s}` }
  return { ok: true, parts: { ref: s, target, file } }
}

interface OpdefIndex {
  files: Map<string, string>
  slots: Map<string, string>
}

function absorbFileMap(out: OpdefIndex, v: unknown): void {
  for (const [k, raw] of Object.entries(obj(v))) {
    const name = k.trim()
    if (!name) continue
    if (typeof raw === 'string') {
      if (!out.files.has(name)) out.files.set(name, raw)
    } else if (raw && typeof raw === 'object' && typeof obj(raw).content === 'string') {
      if (!out.files.has(name)) out.files.set(name, String(obj(raw).content))
    }
  }
}

/** 资源段：{ embedded/files/resources, icon, script, help, source }；也兼容直接平表写文件名→内容。 */
function absorbSection(out: OpdefIndex, sec: unknown): void {
  const s = obj(sec)
  if (!Object.keys(s).length) return
  const structured = ['embedded', 'files', 'resources'].some((k) => s[k] != null && typeof s[k] === 'object')
  for (const k of ['embedded', 'files', 'resources']) absorbFileMap(out, s[k])
  for (const k of SLOT_NAMES) {
    const v = str(s[k])
    if (v && !out.slots.has(k)) out.slots.set(k, v)
  }
  if (!structured) {
    for (const [k, raw] of Object.entries(s)) {
      const name = k.trim()
      if (!name || (SLOT_NAMES as readonly string[]).includes(name)) continue
      if (typeof raw === 'string' && !out.files.has(name)) out.files.set(name, raw)
    }
  }
}

/** 汇总一份定义里的内嵌文件与资源槽（先读 params.__hda.opdef，再读顶层 opdef / embedded）。 */
function opdefIndexOf(def: unknown): OpdefIndex {
  const out: OpdefIndex = { files: new Map(), slots: new Map() }
  const src = obj(def)
  const hda = obj(obj(src.params).__hda)
  absorbSection(out, hda.opdef)
  for (const k of ['embedded', 'files', 'resources']) absorbFileMap(out, hda[k])
  absorbSection(out, src.opdef)
  for (const k of ['embedded', 'files', 'resources']) absorbFileMap(out, src[k])
  // 图标槽：params.__hda.icon / def.icon 本身写成 opdef: 引用时也当资源槽
  if (!out.slots.has('icon')) {
    for (const cand of [hda.icon, src.icon]) {
      if (isOpdefRef(cand)) { out.slots.set('icon', str(cand)); break }
    }
  }
  return out
}

/** 在定义的内嵌文件里找资源：先按文件名（含路径/去 ./ /大小写），再退回同名资源槽。 */
function lookupEmbedded(idx: OpdefIndex, file: string): { content: string; via: string } | null {
  const base = file.split('/').pop() || file
  const stem = base.replace(/\.[^.]+$/, '')
  const tries = [file, file.replace(/^\.\//, ''), base].filter(Boolean)
  for (const name of tries) {
    if (idx.files.has(name)) return { content: idx.files.get(name)!, via: `embedded:${name}` }
    for (const [k, v] of idx.files) {
      if (k.toLowerCase() === name.toLowerCase()) return { content: v, via: `embedded:${k}` }
    }
  }
  for (const name of [file, base, stem]) {
    if (name && idx.slots.has(name)) return { content: idx.slots.get(name)!, via: `slot:${name}` }
  }
  return null
}

interface TargetHit { key: string; def: unknown }

function identityKeysOf(key: string, def: unknown): string[] {
  const src = obj(def)
  const stem = str(src.name) || str(src.display_name) || str(src.id)
  const meta = readBlueprintHdaMeta(src)
  const keys = [key, str(src.id)]
  if (stem) keys.push(meta.namespace + '/' + stem, meta.namespace + '::' + stem, blueprintInternalNameOf(meta, stem), stem)
  return keys.filter(Boolean)
}

/** 绝对引用定位：直接键 / 归属/名字 / 归属::名字 / 内部名 / id；跳过 Houdini 算子家族段（/Sop）。 */
function findDefByTarget(target: string, defs: Record<string, unknown>): TargetHit | null {
  const t = target.trim()
  if (!t || t === '.' || t === './') return null
  if (has(defs, t)) return { key: t, def: defs[t] }
  const segs = t.replace(/^\/+/, '').split('/').filter(Boolean)
  if (segs.length >= 2 && OPERATOR_FAMILIES.test(segs[0])) segs.shift()
  const stripped = t.replace(/^\/+/, '')
  const wanted = new Set([stripped, segs.join('/'), segs.join('::'), segs[segs.length - 1] || ''].filter(Boolean))
  for (const [k, def] of Object.entries(defs)) {
    if (wanted.has(k)) return { key: k, def }
    if (identityKeysOf(k, def).some((x) => wanted.has(x))) return { key: k, def }
  }
  return null
}

/** 相对引用（opdef:.?file）的基准定义：from → fromKey → defs 里的 '.'/'@self'/'self' → 仅一份定义时的那一份。 */
function relativeBase(defs: Record<string, unknown>, opts: OpdefResolveOpts): TargetHit | null {
  const from = opts.from
  if (typeof from === 'string' && from.trim()) {
    const k = from.trim()
    if (has(defs, k)) return { key: k, def: defs[k] }
    return findDefByTarget(k, defs)
  }
  if (from && typeof from === 'object') {
    const hitKey = Object.keys(defs).find((k) => defs[k] === from) || str(opts.fromKey) || str(obj(from).id)
    return { key: hitKey || 'self', def: from }
  }
  if (opts.fromKey && has(defs, opts.fromKey)) return { key: opts.fromKey, def: defs[opts.fromKey] }
  for (const alias of ['.', '@self', 'self']) if (has(defs, alias)) return { key: alias, def: defs[alias] }
  const keys = Object.keys(defs)
  if (keys.length === 1) return { key: keys[0], def: defs[keys[0]] }
  return null
}

function failResult(p: {
  ref: string; target: string; file: string; kind: OpdefResourceKind
  status: OpdefRefStatus; error: string; chain: string[]
}): OpdefRefResult {
  return {
    ok: false, status: p.status, ref: p.ref, target: p.target, file: p.file, kind: p.kind,
    content: '', error: p.error, display: p.error, via: '', chain: p.chain,
  }
}

/**
 * 解析一条 `opdef:` 引用，返回当前可用资源。
 * @param raw 引用串（`opdef:.?icon.svg` / `opdef:/user/名字?help.txt`），或 `{ ref, from }` 上下文对象
 * @param defs 全部定义表（键 → 定义）；相对引用按 opts.from 或表内唯一一份定义定位
 */
export function resolveOpdefRef(
  raw: unknown,
  defs?: Record<string, unknown> | null,
  opts: OpdefResolveOpts = {},
): OpdefRefResult {
  const table = obj(defs)
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null
  const refInput = input && input.ref !== undefined ? input.ref : input && input.value !== undefined ? input.value : raw
  const effOpts: OpdefResolveOpts = input
    ? { ...opts, from: input.from !== undefined ? input.from : input.def !== undefined ? input.def : opts.from, fromKey: str(input.defId) || str(input.fromKey) || opts.fromKey }
    : opts
  const maxDepth = Math.max(1, Math.floor(Number(effOpts.maxDepth) || OPDEF_MAX_DEPTH))
  const first = parseRef(refInput)
  const kind = first.ok ? opdefResourceKindOf(first.parts.file) : opdefResourceKindOf(first.file)
  if (!first.ok) {
    return failResult({ ref: first.ref, target: first.target, file: first.file, kind, status: 'invalid', error: first.error, chain: [] })
  }
  const chain: string[] = []
  const seen = new Set<string>()
  let current: ParsedRef = first.parts
  let rel: TargetHit | null = null
  let relResolved = false
  for (let depth = 0; depth < maxDepth; depth++) {
    let hit: TargetHit | null
    if (current.target === '.') {
      if (!relResolved) { rel = relativeBase(table, effOpts); relResolved = true }
      hit = rel
    } else {
      hit = findDefByTarget(current.target, table)
    }
    if (!hit) {
      if (current.target === '.') {
        return failResult({
          ref: first.parts.ref, target: current.target, file: first.parts.file, kind, status: 'invalid', chain,
          error: `相对引用 opdef:.?${current.file} 找不到所属定义（需传 from/fromKey，或 defs 里只有一份定义）（引用 ${current.ref}）`,
        })
      }
      return failResult({
        ref: first.parts.ref, target: current.target, file: first.parts.file, kind, status: 'missing', chain,
        error: `opdef: 引用的定义不存在：${current.target}（引用 ${current.ref}）`,
      })
    }
    const key = `${hit.key}?${current.file}`
    if (seen.has(key)) {
      chain.push(key)
      return failResult({
        ref: first.parts.ref, target: hit.key, file: first.parts.file, kind, status: 'cycle', chain,
        error: `opdef: 引用成环（自引用或互相引用）：${chain.join(' → ')}`,
      })
    }
    seen.add(key)
    chain.push(key)
    const found = lookupEmbedded(opdefIndexOf(hit.def), current.file)
    if (!found) {
      return failResult({
        ref: first.parts.ref, target: hit.key, file: first.parts.file, kind, status: 'missing', chain,
        error: `定义 ${hit.key} 没有内嵌资源「${current.file}」（引用 ${current.ref}）`,
      })
    }
    if (isOpdefRef(found.content)) {
      const next = parseRef(found.content)
      if (!next.ok) {
        return failResult({
          ref: first.parts.ref, target: hit.key, file: first.parts.file, kind, status: 'invalid', chain,
          error: `内嵌资源「${current.file}」里的引用非法：${next.error}`,
        })
      }
      current = next.parts
      continue
    }
    return {
      ok: true, status: 'ok', ref: first.parts.ref, target: hit.key, file: first.parts.file, kind,
      content: found.content, error: '', display: found.content, via: found.via, chain,
    }
  }
  return failResult({
    ref: first.parts.ref, target: chain.length ? chain[chain.length - 1].split('?')[0] : first.parts.target,
    file: first.parts.file, kind, status: 'cycle', chain,
    error: `opdef: 引用层数超过 ${maxDepth} 层，疑为环状引用：${chain.join(' → ')}`,
  })
}

/** 打开资产时把定义里 icon/script/help/source 四个资源槽解析成当前可用资源（槽不是 opdef: 引用时返回 null）。 */
export function resolveOpdefAssetResources(
  def: unknown,
  defs?: Record<string, unknown> | null,
  fromKey?: string,
): OpdefAssetResources {
  const idx = opdefIndexOf(def)
  const table = defs && Object.keys(defs).length ? defs : { self: def }
  const slot = (name: string): OpdefRefResult | null => {
    const raw = idx.slots.get(name)
    if (!raw || !isOpdefRef(raw)) return null
    return resolveOpdefRef(raw, table, { from: def, fromKey })
  }
  return { icon: slot('icon'), script: slot('script'), help: slot('help'), source: slot('source') }
}

/** 定义里全部内嵌资源文件（按声明顺序；供信息窗/面板列出未被资源槽引用的 file）。 */
export function opdefEmbeddedFilesOf(def: unknown): Array<{ name: string; content: string }> {
  const idx = opdefIndexOf(def)
  return [...idx.files.entries()].map(([name, content]) => ({ name, content }))
}

/** opdef 图标资源 → 可直接给 <img src> 的 data URL（仅 SVG 文本；脚本不进 data URL，非 SVG 返回空串）。 */
export function opdefIconDataUrl(res: OpdefRefResult | null | undefined): string {
  if (!res || !res.ok) return ''
  const c = String(res.content || '').trim()
  if (!/^<svg[\s>]/i.test(c) && !/^<\?xml[\s>]/i.test(c)) return ''
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(c)
}
