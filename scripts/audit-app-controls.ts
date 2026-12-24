/**
 * T0: 应用控件四类清点审计（只读，无第三方依赖）
 * ============================================================================
 * 对 node-packages 等目录做**应用态控件清点**，只读 .vue 源码，不改任何文件。
 * 四类控件（互斥优先序：dropdown > output > button > popover）：
 *   - dropdown  下拉菜单
 *   - output    输出窗口
 *   - button    点击按钮
 *   - popover   悬浮弹窗 / 浮层 / 菜单容器
 *
 * 壳控件（variant id = `shell`，不算绕过）：
 *   1) 元素带 data-shell-control="<category>"（或 :data-shell-control 字符串字面量）；
 *   2) 脚本调用 ctx.controls.select/button/output/menu/popover(...)（含 shellControls.*）；
 *   3) 壳基类：按钮 .azb__btn / .an-control-btn、菜单项 .azb__menu-item、
 *      下拉 .an-select / .alpha-select-pop / .azb__select、浮层 .an-menu-pop / .azb__menu、
 *      输出 .log-block-node；
 *   4) 壳组件：下拉 <AnSelect>（对应壳 .an-select）。
 *
 * 自绘绕过（bypass）：
 *   - dropdown：裸 <select>（及 <select class=...>）→ 变体 `native:select`；
 *   - output：<pre> 且 class 含 output/log/result，或任意元素 class 含 llm-board__output；
 *             变体 id = 命中的 class token（如 `llm-board__output`）；
 *   - button：未命中壳基类的 <button>，或任意元素带已知自绘按钮族 class；变体 id =
 *             命中的 class 族（canvas-card-menu-button / canvas-color-picker-item /
 *             cap-canvas__swatch / canvas-prompt__item / seed-board__btn），否则取首个
 *             class token 去 `--modifier`；无 class 的裸 <button> → `native:button`；
 *   - popover：class token 命中浮层族（精确 token 或 `族--modifier`；`canvas-menu-container`
 *             归入 `canvas-menu` 族；族名单：canvas-popover / cap-canvas__menu /
 *             canvas-card-menu / canvas-menu / canvas-menu-container / canvas-prompt /
 *             canvas-submenu / k2-zoom），子元素（`族__child`）不另算浮层容器。
 *
 * 注释（模板 HTML 注释、脚本 // 与 /* *\/、样式注释）不参与命中；行号按元素起始标签行记录。
 *
 * 用法：
 *   node scripts/audit-app-controls.ts --root node-packages [--json]
 *   node scripts/audit-app-controls.ts --root node-packages --before-json <before.json> [--json]
 *
 * T10 收敛验收：
 *   verifyConvergence(before, after) 校验两次扫描覆盖同一组 .vue 文件，且 after 的四类
 *   控件均收敛为「变体数 === 1、绕过自绘变体数 === 0」，同时 after.bypasses 为空。
 *   不改变 auditControls 的判定口径；before 各类真实值原样记录，不要求 before 变体数 > 1。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const CATEGORIES = ['dropdown', 'output', 'button', 'popover'] as const
export type ControlCategory = (typeof CATEGORIES)[number]

export interface AuditHit {
  file: string
  line: number
  category: ControlCategory
  variant: string
  bypass: boolean
  tag: string
  evidence: string
}

export interface CategoryAudit {
  /** 该类别视觉/实现变体数（含壳变体 `shell`） */
  variants: number
  /** 该类别全部变体 id（含 `shell`，壳排最前、其余字典序） */
  variantIds: string[]
  /** 绕过壳的自绘变体数 */
  bypassVariants: number
  /** 绕过壳的自绘变体 id 列表（字典序） */
  bypassVariantIds: string[]
  /** 绕过行号（file 排序后按行号，可与 bypassLinesByFile 对照） */
  lines: number[]
  bypassLinesByFile: Record<string, number[]>
  /** 壳控件命中行号 */
  shellLines: number[]
  hits: AuditHit[]
}

export interface AuditSummary {
  scannedFiles: number
  filesWithHits: number
  filesWithBypass: number
  totalVariants: number
  totalBypassVariants: number
  totalHits: number
  totalShellHits: number
  totalBypassHits: number
  byCategory: Record<ControlCategory, { variants: number; bypassVariants: number; bypassLines: number }>
}

export interface AuditResult {
  root: string
  rootAbs: string
  scanned: string[]
  categories: Record<ControlCategory, CategoryAudit>
  bypasses: AuditHit[]
  shellHits: AuditHit[]
  summary: AuditSummary
}

interface RawTag {
  name: string
  line: number
  attrs: Record<string, string>
  selfClosing: boolean
}

interface Classification {
  category: ControlCategory
  variant: string
  bypass: boolean
  evidence: string
}

const SHELL_CLASSES: Record<ControlCategory, string[]> = {
  dropdown: ['an-select', 'alpha-select-pop', 'azb__select'],
  output: ['log-block-node'],
  button: ['azb__btn', 'an-control-btn', 'azb__menu-item'],
  popover: ['an-menu-pop', 'azb__menu'],
}

/** 壳组件标签（下拉）：<AnSelect> 对应壳 `.an-select` 控件 */
const SHELL_COMPONENT_TAGS: Record<ControlCategory, string[]> = {
  dropdown: ['AnSelect', 'an-select'],
  output: [],
  button: [],
  popover: [],
}

const BYPASS_BUTTON_FAMILIES = [
  'canvas-card-menu-button',
  'canvas-color-picker-item',
  'canvas-prompt__item',
  'cap-canvas__swatch',
  'seed-board__btn',
]

const POPOVER_FAMILY_MAP: Record<string, string> = {
  'canvas-popover': 'canvas-popover',
  'cap-canvas__menu': 'cap-canvas__menu',
  'canvas-card-menu': 'canvas-card-menu',
  'canvas-menu': 'canvas-menu',
  'canvas-menu-container': 'canvas-menu',
  'canvas-prompt': 'canvas-prompt',
  'canvas-submenu': 'canvas-submenu',
  'k2-zoom': 'k2-zoom',
}

const SCRIPT_CALL_MAP: Record<string, ControlCategory> = {
  select: 'dropdown',
  button: 'button',
  output: 'output',
  menu: 'popover',
  popover: 'popover',
}

// ---------------------------------------------------------------------------
// 源码分区与注释遮蔽（保持行号/字符位置不变）
// ---------------------------------------------------------------------------

function findLine(lines: string[], re: RegExp, from: number): number {
  for (let i = from; i < lines.length; i++) if (re.test(lines[i])) return i
  return -1
}

function maskHtmlComments(line: string, state: { inComment: boolean }): string {
  let res = ''
  let i = 0
  while (i < line.length) {
    if (state.inComment) {
      const end = line.indexOf('-->', i)
      if (end === -1) {
        res += ' '.repeat(line.length - i)
        i = line.length
      } else {
        res += ' '.repeat(end + 3 - i)
        i = end + 3
        state.inComment = false
      }
    } else {
      const start = line.indexOf('<!--', i)
      if (start === -1) {
        res += line.slice(i)
        i = line.length
      } else {
        res += line.slice(i, start) + '    '
        i = start + 4
        state.inComment = true
      }
    }
  }
  return res
}

interface JsMaskState {
  inBlock: boolean
  quote: string
}

/** 遮蔽 JS 注释（// 与 /* *\/），保留字符串内容与行号 */
function maskJsComments(line: string, state: JsMaskState): string {
  let res = ''
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (state.inBlock) {
      if (ch === '*' && line[i + 1] === '/') {
        res += '  '
        i += 2
        state.inBlock = false
      } else {
        res += ' '
        i += 1
      }
      continue
    }
    if (state.quote) {
      res += ch
      if (ch === '\\' && i + 1 < line.length) {
        res += line[i + 1]
        i += 2
        continue
      }
      if (ch === state.quote) state.quote = ''
      i += 1
      continue
    }
    if (ch === '/' && line[i + 1] === '/') {
      res += ' '.repeat(line.length - i)
      break
    }
    if (ch === '/' && line[i + 1] === '*') {
      res += '  '
      i += 2
      state.inBlock = true
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') state.quote = ch
    res += ch
    i += 1
  }
  return res
}

function maskCssComments(line: string, state: { inBlock: boolean }): string {
  let res = ''
  let i = 0
  while (i < line.length) {
    if (state.inBlock) {
      if (line[i] === '*' && line[i + 1] === '/') {
        res += '  '
        i += 2
        state.inBlock = false
      } else {
        res += ' '
        i += 1
      }
      continue
    }
    if (line[i] === '/' && line[i + 1] === '*') {
      res += '  '
      i += 2
      state.inBlock = true
      continue
    }
    res += line[i]
    i += 1
  }
  return res
}

/** 返回与 lines 等长的两份文本：模板区（HTML 注释已遮蔽）与脚本区（JS 注释已遮蔽），其余行置空，行号保持原值 */
function extractMaskedRegions(lines: string[]): { template: string; script: string } {
  const templateLines: string[] = new Array(lines.length).fill('')
  const scriptLines: string[] = new Array(lines.length).fill('')

  // 顶层 SFC 区块的起止标签都在行首（0 列）；模板内部嵌套的 <template v-if> 带缩进、不计
  const tOpen = findLine(lines, /^<template(\s[^>]*)?>\s*$/, 0)
  if (tOpen !== -1) {
    const tClose = findLine(lines, /^<\/template>\s*$/, tOpen + 1)
    if (tClose !== -1) {
      const state = { inComment: false }
      for (let i = tOpen + 1; i < tClose; i++) {
        templateLines[i] = maskHtmlComments(lines[i], state)
      }
    }
  }

  // 脚本区：<script ...> ... </script>（JS 注释遮蔽）
  const jsState: JsMaskState = { inBlock: false, quote: '' }
  let li = 0
  while (li < lines.length) {
    if (/^<script(\s[^>]*)?>\s*$/.test(lines[li])) {
      let end = findLine(lines, /^<\/script>\s*$/, li + 1)
      if (end === -1) end = lines.length
      for (let i = li + 1; i < end; i++) {
        scriptLines[i] = maskJsComments(lines[i], jsState)
      }
      li = end + 1
      continue
    }
    li += 1
  }

  // 样式块不参与命中（仅用于保持行数一致；不输出）
  const cssState = { inBlock: false }
  li = 0
  while (li < lines.length) {
    if (/^<style(\s[^>]*)?>\s*$/.test(lines[li])) {
      let end = findLine(lines, /^<\/style>\s*$/, li + 1)
      if (end === -1) end = lines.length
      for (let i = li + 1; i < end; i++) maskCssComments(lines[i], cssState)
      li = end + 1
      continue
    }
    li += 1
  }

  return { template: templateLines.join('\n'), script: scriptLines.join('\n') }
}

// ---------------------------------------------------------------------------
// 模板标签扫描
// ---------------------------------------------------------------------------

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    const name = m[1]
    const value = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : ''
    if (name) attrs[name] = value
  }
  return attrs
}

function scanTags(text: string): RawTag[] {
  const tags: RawTag[] = []
  const n = text.length
  const newlines: number[] = []
  for (let k = 0; k < n; k++) if (text[k] === '\n') newlines.push(k)

  const lineOf = (idx: number): number => {
    let lo = 0
    let hi = newlines.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (newlines[mid] < idx) lo = mid + 1
      else hi = mid
    }
    return lo + 1
  }

  let i = 0
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt === -1) break
    const next = text[lt + 1] || ''
    if (next === '!' || next === '?') {
      const gt = text.indexOf('>', lt)
      i = gt === -1 ? n : gt + 1
      continue
    }
    if (next === '/') {
      const gt = text.indexOf('>', lt)
      i = gt === -1 ? n : gt + 1
      continue
    }
    if (!/[A-Za-z]/.test(next)) {
      i = lt + 1
      continue
    }
    let j = lt + 1
    while (j < n && /[A-Za-z0-9_.:-]/.test(text[j])) j++
    const name = text.slice(lt + 1, j)
    let quote = ''
    let k = j
    while (k < n) {
      const ch = text[k]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      k++
    }
    if (k >= n) break
    const rawAttrs = text.slice(j, k)
    const selfClosing = /\/\s*$/.test(rawAttrs)
    const attrs = parseAttrs(selfClosing ? rawAttrs.replace(/\/\s*$/, '') : rawAttrs)
    tags.push({ name, line: lineOf(lt), attrs, selfClosing })
    i = k + 1
  }
  return tags
}

// ---------------------------------------------------------------------------
// 分类判定
// ---------------------------------------------------------------------------

function classTokens(attrs: Record<string, string>): string[] {
  const raw = attrs['class'] || ''
  return raw.split(/\s+/).filter(Boolean)
}

function stripStringLiteral(v: string | undefined): string {
  if (!v) return ''
  const t = v.trim()
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1)
  return t
}

function shellAttrCategory(attrs: Record<string, string>): ControlCategory | null {
  const raw = attrs['data-shell-control'] ?? attrs[':data-shell-control'] ?? attrs['v-bind:data-shell-control']
  const v = stripStringLiteral(raw)
  if ((CATEGORIES as readonly string[]).includes(v)) return v as ControlCategory
  return null
}

function tokenMatchesFamily(tokens: string[], family: string): boolean {
  return tokens.some((t) => t === family || t.startsWith(family + '--'))
}

function matchShellClass(tokens: string[], category: ControlCategory): string | null {
  for (const cls of SHELL_CLASSES[category]) {
    if (tokenMatchesFamily(tokens, cls)) return cls
  }
  return null
}

function findFamily(tokens: string[], families: string[]): string | null {
  for (const fam of families) {
    if (tokenMatchesFamily(tokens, fam)) return fam
  }
  return null
}

function stripModifier(token: string): string {
  return token.split('--')[0]
}

function classifyTag(tag: RawTag): Classification | null {
  const name = tag.name
  const lower = name.toLowerCase()
  const tokens = classTokens(tag.attrs)

  // 0) 显式壳标记：data-shell-control="<category>"
  const attrCat = shellAttrCategory(tag.attrs)
  if (attrCat) {
    return { category: attrCat, variant: 'shell', bypass: false, evidence: `data-shell-control="${attrCat}"` }
  }

  // 1) dropdown（最高优先）
  if (SHELL_COMPONENT_TAGS.dropdown.includes(name) || SHELL_COMPONENT_TAGS.dropdown.includes(lower)) {
    return { category: 'dropdown', variant: 'shell', bypass: false, evidence: `component:<${name}>` }
  }
  const ddShell = matchShellClass(tokens, 'dropdown')
  if (ddShell) return { category: 'dropdown', variant: 'shell', bypass: false, evidence: `shell-class:${ddShell}` }
  if (lower === 'select') {
    return { category: 'dropdown', variant: 'native:select', bypass: true, evidence: '<select>' }
  }

  // 2) output
  const outShell = matchShellClass(tokens, 'output')
  if (outShell) return { category: 'output', variant: 'shell', bypass: false, evidence: `shell-class:${outShell}` }
  if (lower === 'pre') {
    // class token 含 output / log / result（按 -/_ 词段切，避免 dialog 这类字中误命中）
    const tok = tokens.find((t) => /(?:^|[-_])(?:output|logs?|result)(?:$|[-_])/i.test(t))
    if (tok) return { category: 'output', variant: tok, bypass: true, evidence: `<pre class="${tok}">` }
  }
  const outTok = tokens.find((t) => t === 'llm-board__output')
  if (outTok) return { category: 'output', variant: outTok, bypass: true, evidence: `class:${outTok}` }

  // 3) button
  const btnShell = matchShellClass(tokens, 'button')
  if (btnShell) return { category: 'button', variant: 'shell', bypass: false, evidence: `shell-class:${btnShell}` }
  if (lower === 'button') {
    const fam = findFamily(tokens, BYPASS_BUTTON_FAMILIES)
    if (fam) return { category: 'button', variant: fam, bypass: true, evidence: `class:${fam}` }
    const first = tokens.find((t) => !/^(is-|mod-)/.test(t)) ?? tokens[0]
    const variant = first ? stripModifier(first) : 'native:button'
    return {
      category: 'button',
      variant,
      bypass: true,
      evidence: first ? `class:${first}` : 'native:<button>',
    }
  }
  const btnFam = findFamily(tokens, BYPASS_BUTTON_FAMILIES)
  if (btnFam) return { category: 'button', variant: btnFam, bypass: true, evidence: `class:${btnFam}` }

  // 4) popover（最低优先）
  const popShell = matchShellClass(tokens, 'popover')
  if (popShell) return { category: 'popover', variant: 'shell', bypass: false, evidence: `shell-class:${popShell}` }
  for (const tok of tokens) {
    if (POPOVER_FAMILY_MAP[tok]) {
      return { category: 'popover', variant: POPOVER_FAMILY_MAP[tok], bypass: true, evidence: `class:${tok}` }
    }
    if (tok.includes('--')) {
      const base = tok.split('--')[0]
      if (POPOVER_FAMILY_MAP[base]) {
        return { category: 'popover', variant: POPOVER_FAMILY_MAP[base], bypass: true, evidence: `class:${tok}` }
      }
    }
  }

  return null
}

// ---------------------------------------------------------------------------
// 脚本壳调用扫描
// ---------------------------------------------------------------------------

function scanScriptCalls(file: string, script: string): AuditHit[] {
  const hits: AuditHit[] = []
  const lines = script.split('\n')
  const re = /(?:\bctx\s*\.\s*controls|\bshellControls|(?<![\w$])controls)\s*\.\s*(select|button|output|menu|popover)\s*\(/g
  const seen = new Set<string>()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      const method = m[1]
      const category = SCRIPT_CALL_MAP[method]
      if (!category) continue
      const key = `${i + 1}:${method}`
      if (seen.has(key)) continue
      seen.add(key)
      hits.push({
        file,
        line: i + 1,
        category,
        variant: 'shell',
        bypass: false,
        tag: 'script',
        evidence: `shell-call:${m[0].replace(/\s+/g, '')}`,
      })
    }
  }
  return hits
}

// ---------------------------------------------------------------------------
// 文件收集与主审计
// ---------------------------------------------------------------------------

function collectVueFiles(rootAbs: string): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const ent of entries) {
      const abs = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(abs)
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.vue')) {
        out.push(abs)
      }
    }
  }
  walk(rootAbs)
  return out
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

function sortVariantIds(ids: string[]): string[] {
  const rest = uniqueSorted(ids).filter((v) => v !== 'shell')
  return ids.includes('shell') ? ['shell', ...rest] : rest
}

function emptyCategoryAudit(): CategoryAudit {
  return {
    variants: 0,
    variantIds: [],
    bypassVariants: 0,
    bypassVariantIds: [],
    lines: [],
    bypassLinesByFile: {},
    shellLines: [],
    hits: [],
  }
}

export function auditControls(root: string): AuditResult {
  if (typeof root !== 'string' || !root.trim()) throw new Error('root 参数为空')
  const rootAbs = path.resolve(root)
  let stat: fs.Stats
  try {
    stat = fs.statSync(rootAbs)
  } catch {
    throw new Error(`目录不存在: ${rootAbs}`)
  }
  if (!stat.isDirectory()) throw new Error(`不是目录: ${rootAbs}`)

  const filesAbs = collectVueFiles(rootAbs)
  if (filesAbs.length === 0) throw new Error(`目录下未找到任何 .vue 文件: ${rootAbs}`)

  const scanned: string[] = filesAbs.map((abs) => path.relative(rootAbs, abs).split(path.sep).join('/'))
  const allHits: AuditHit[] = []

  for (let idx = 0; idx < filesAbs.length; idx++) {
    const abs = filesAbs[idx]
    const rel = scanned[idx]
    let source: string
    try {
      source = fs.readFileSync(abs, 'utf8')
    } catch (err) {
      throw new Error(`读取文件失败: ${abs} (${(err as Error).message})`)
    }
    const lines = source.split(/\r?\n/)
    const { template, script } = extractMaskedRegions(lines)

    // 脚本壳调用
    for (const h of scanScriptCalls(rel, script)) allHits.push(h)

    // 模板标签
    for (const tag of scanTags(template)) {
      const cls = classifyTag(tag)
      if (!cls) continue
      allHits.push({
        file: rel,
        line: tag.line,
        category: cls.category,
        variant: cls.variant,
        bypass: cls.bypass,
        tag: tag.name,
        evidence: cls.evidence,
      })
    }
  }

  const catIndex: Record<ControlCategory, number> = { dropdown: 0, output: 1, button: 2, popover: 3 }
  const dedup = new Map<string, AuditHit>()
  for (const h of allHits) {
    const key = `${h.file}:${h.line}:${h.category}:${h.variant}:${h.evidence}`
    if (!dedup.has(key)) dedup.set(key, h)
  }
  const orderedHits = [...dedup.values()].sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1
    if (a.line !== b.line) return a.line - b.line
    return catIndex[a.category] - catIndex[b.category]
  })

  const categories = {} as Record<ControlCategory, CategoryAudit>
  for (const cat of CATEGORIES) {
    const hits = orderedHits.filter((h) => h.category === cat)
    const bypassHits = hits.filter((h) => h.bypass)
    const audit = emptyCategoryAudit()
    audit.hits = hits
    audit.variantIds = sortVariantIds(hits.map((h) => h.variant))
    audit.variants = audit.variantIds.length
    audit.bypassVariantIds = uniqueSorted(bypassHits.map((h) => h.variant))
    audit.bypassVariants = audit.bypassVariantIds.length
    audit.lines = bypassHits.map((h) => h.line)
    const byFile: Record<string, number[]> = {}
    for (const h of bypassHits) {
      if (!byFile[h.file]) byFile[h.file] = []
      if (!byFile[h.file].includes(h.line)) byFile[h.file].push(h.line)
    }
    audit.bypassLinesByFile = byFile
    audit.shellLines = hits.filter((h) => !h.bypass).map((h) => h.line)
    categories[cat] = audit
  }

  const bypasses = orderedHits.filter((h) => h.bypass)
  const shellHits = orderedHits.filter((h) => !h.bypass)

  const byCategory = {} as AuditSummary['byCategory']
  for (const cat of CATEGORIES) {
    byCategory[cat] = {
      variants: categories[cat].variants,
      bypassVariants: categories[cat].bypassVariants,
      bypassLines: categories[cat].lines.length,
    }
  }

  const summary: AuditSummary = {
    scannedFiles: scanned.length,
    filesWithHits: new Set(orderedHits.map((h) => h.file)).size,
    filesWithBypass: new Set(bypasses.map((h) => h.file)).size,
    totalVariants: CATEGORIES.reduce((n, c) => n + categories[c].variants, 0),
    totalBypassVariants: CATEGORIES.reduce((n, c) => n + categories[c].bypassVariants, 0),
    totalHits: orderedHits.length,
    totalShellHits: shellHits.length,
    totalBypassHits: bypasses.length,
    byCategory,
  }

  return {
    root,
    rootAbs,
    scanned,
    categories,
    bypasses,
    shellHits,
    summary,
  }
}

// ---------------------------------------------------------------------------
// T10：before/after 收敛校验
// ---------------------------------------------------------------------------

export interface ConvergenceCategory {
  beforeVariants: number
  afterVariants: number
  beforeBypassVariants: number
  afterBypassVariants: number
  beforeVariantIds: string[]
  afterVariantIds: string[]
  beforeBypassVariantIds: string[]
  afterBypassVariantIds: string[]
  /** 该类是否收敛：after.variants === 1 && after.bypassVariants === 0 */
  converged: boolean
}

export interface ConvergenceTotals {
  totalVariants: number
  totalBypassVariants: number
  totalHits: number
  totalShellHits: number
  totalBypassHits: number
}

export interface ConvergenceResult {
  ok: boolean
  issues: string[]
  scannedBefore: string[]
  scannedAfter: string[]
  sameScannedFiles: boolean
  categories: Record<ControlCategory, ConvergenceCategory>
  totals: { before: ConvergenceTotals; after: ConvergenceTotals }
  bypassesBefore: number
  bypassesAfter: number
}

function scannedSet(result: AuditResult): string[] {
  if (!result || !Array.isArray(result.scanned)) return []
  return uniqueSorted(result.scanned)
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string')
}

function finiteNumberOr(value: unknown, fallback: () => number | null): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const derived = fallback()
  return derived === null ? null : derived
}

function totalsOf(result: AuditResult | null): ConvergenceTotals {
  const s = result && result.summary
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const cats = result && result.categories
  const sumVar = (key: 'variants' | 'bypassVariants'): number =>
    CATEGORIES.reduce((acc, c) => {
      const v = cats ? (cats as Partial<Record<ControlCategory, { variants?: number; bypassVariants?: number }>>)[c]?.[key] : undefined
      return acc + n(v)
    }, 0)
  return {
    totalVariants: typeof s?.totalVariants === 'number' ? s.totalVariants : sumVar('variants'),
    totalBypassVariants: typeof s?.totalBypassVariants === 'number' ? s.totalBypassVariants : sumVar('bypassVariants'),
    totalHits: n(s?.totalHits),
    totalShellHits: n(s?.totalShellHits),
    totalBypassHits: n(s?.totalBypassHits),
  }
}

/**
 * 校验 before → after 四类控件收敛。
 * 收敛条件（全部满足才 ok=true）：
 *   1) before/after 扫描的 .vue 文件集合一致（不要求顺序一致）；
 *   2) before/after 均含 dropdown/output/button/popover 四类数据；
 *   3) 对四类均满足 after.variants === 1 && after.bypassVariants === 0；
 *   4) after.bypasses 总数为 0。
 * before 的各类变体数按真实值记录，不要求 before 各类都 > 1（如 dropdown 迁移前已是 shell=1）。
 */
export function verifyConvergence(before: AuditResult, after: AuditResult): ConvergenceResult {
  const issues: string[] = []

  const validBefore = !!before && typeof before === 'object' && !!before.categories && typeof before.categories === 'object'
  const validAfter = !!after && typeof after === 'object' && !!after.categories && typeof after.categories === 'object'
  if (!validBefore) issues.push('before 缺少 categories，无法校验')
  if (!validAfter) issues.push('after 缺少 categories，无法校验')
  if (!before || !Array.isArray(before.scanned)) issues.push('before 缺少 scanned 文件列表')
  if (!after || !Array.isArray(after.scanned)) issues.push('after 缺少 scanned 文件列表')

  const scannedBefore = scannedSet(before)
  const scannedAfter = scannedSet(after)
  const onlyBefore = scannedBefore.filter((f) => !scannedAfter.includes(f))
  const onlyAfter = scannedAfter.filter((f) => !scannedBefore.includes(f))
  const sameScannedFiles = onlyBefore.length === 0 && onlyAfter.length === 0
  if (!sameScannedFiles) {
    issues.push(
      `before/after 扫描的 .vue 文件集合不一致: before=${scannedBefore.length} 个, after=${scannedAfter.length} 个` +
        (onlyBefore.length ? `; 仅 before 有: ${onlyBefore.join(', ')}` : '') +
        (onlyAfter.length ? `; 仅 after 有: ${onlyAfter.join(', ')}` : ''),
    )
  }

  const categories = {} as Record<ControlCategory, ConvergenceCategory>
  for (const cat of CATEGORIES) {
    const b = validBefore ? (before.categories as Partial<Record<ControlCategory, CategoryAudit>>)[cat] : undefined
    const a = validAfter ? (after.categories as Partial<Record<ControlCategory, CategoryAudit>>)[cat] : undefined

    if (!b || typeof b !== 'object') issues.push(`before 缺少类别 ${cat} 的审计数据`)
    if (!a || typeof a !== 'object') issues.push(`after 缺少类别 ${cat} 的审计数据`)

    const bVariants = b ? finiteNumberOr(b.variants, () => (Array.isArray(b.variantIds) ? b.variantIds.length : null)) : null
    const aVariants = a ? finiteNumberOr(a.variants, () => (Array.isArray(a.variantIds) ? a.variantIds.length : null)) : null
    const bBypassVariants = b
      ? finiteNumberOr(b.bypassVariants, () => (Array.isArray(b.bypassVariantIds) ? b.bypassVariantIds.length : null))
      : null
    const aBypassVariants = a
      ? finiteNumberOr(a.bypassVariants, () => (Array.isArray(a.bypassVariantIds) ? a.bypassVariantIds.length : null))
      : null

    if (b && bVariants === null) issues.push(`before 类别 ${cat} 缺少有效的 variants 数值`)
    if (a && aVariants === null) issues.push(`after 类别 ${cat} 缺少有效的 variants 数值`)
    if (b && bBypassVariants === null) issues.push(`before 类别 ${cat} 缺少有效的 bypassVariants 数值`)
    if (a && aBypassVariants === null) issues.push(`after 类别 ${cat} 缺少有效的 bypassVariants 数值`)

    const categoryConverged = aVariants === 1 && aBypassVariants === 0
    if (a && aVariants !== null && aBypassVariants !== null && !categoryConverged) {
      issues.push(`类别 ${cat} 未收敛: after.variants=${aVariants}（要求 1），after.bypassVariants=${aBypassVariants}（要求 0）`)
    }

    const beforeVariantIds = b ? stringList(b.variantIds) : []
    const afterVariantIds = a ? stringList(a.variantIds) : []
    const beforeBypassVariantIds = b ? stringList(b.bypassVariantIds) : []
    const afterBypassVariantIds = a ? stringList(a.bypassVariantIds) : []

    categories[cat] = {
      beforeVariants: bVariants ?? beforeVariantIds.length,
      afterVariants: aVariants ?? afterVariantIds.length,
      beforeBypassVariants: bBypassVariants ?? beforeBypassVariantIds.length,
      afterBypassVariants: aBypassVariants ?? afterBypassVariantIds.length,
      beforeVariantIds,
      afterVariantIds,
      beforeBypassVariantIds,
      afterBypassVariantIds,
      converged: categoryConverged,
    }
  }

  const bypassesBefore = before && Array.isArray(before.bypasses) ? before.bypasses.length : 0
  const bypassesAfter = after && Array.isArray(after.bypasses) ? after.bypasses.length : 0
  if (!after || !Array.isArray(after.bypasses)) {
    issues.push('after 缺少 bypasses 数组')
  } else if (bypassesAfter > 0) {
    issues.push(`after.bypasses 仍有 ${bypassesAfter} 条自绘绕过命中（要求 0）`)
  }

  return {
    ok: issues.length === 0,
    issues,
    scannedBefore,
    scannedAfter,
    sameScannedFiles,
    categories,
    totals: { before: totalsOf(validBefore ? before : null), after: totalsOf(validAfter ? after : null) },
    bypassesBefore,
    bypassesAfter,
  }
}

export function formatConvergence(result: ConvergenceResult): string {
  const out: string[] = []
  out.push('应用控件四类收敛验收（T10 before → after）')
  out.push(`结论: ${result.ok ? 'PASS（四类均收敛）' : 'FAIL（未收敛）'}`)
  out.push(`扫描文件: before ${result.scannedBefore.length} 个 / after ${result.scannedAfter.length} 个，集合一致=${result.sameScannedFiles ? '是' : '否'}`)
  out.push('')
  out.push('类别            | before变体 | after变体 | before绕过 | after绕过 | 收敛')
  for (const cat of CATEGORIES) {
    const c = result.categories[cat]
    out.push(
      `${cat.padEnd(15)} | ${String(c.beforeVariants).padStart(10)} | ${String(c.afterVariants).padStart(9)} | ${String(c.beforeBypassVariants).padStart(10)} | ${String(c.afterBypassVariants).padStart(9)} | ${c.converged ? '是' : '否'}`,
    )
  }
  out.push('')
  out.push(`合计变体: before ${result.totals.before.totalVariants} → after ${result.totals.after.totalVariants}`)
  out.push(`合计绕过变体: before ${result.totals.before.totalBypassVariants} → after ${result.totals.after.totalBypassVariants}`)
  out.push(`bypasses 命中: before ${result.bypassesBefore} → after ${result.bypassesAfter}`)
  if (result.issues.length) {
    out.push('')
    out.push('问题:')
    for (const issue of result.issues) out.push(`  - ${issue}`)
  }
  return out.join('\n')
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const CATEGORY_LABEL: Record<ControlCategory, string> = {
  dropdown: '下拉菜单',
  output: '输出窗口',
  button: '点击按钮',
  popover: '悬浮弹窗/浮层/菜单容器',
}

export function formatReport(result: AuditResult): string {
  const out: string[] = []
  out.push('应用控件四类清点审计（T0）')
  out.push(`root: ${result.root}`)
  out.push(`扫描 .vue 文件: ${result.scanned.length} 个`)
  for (const f of result.scanned) out.push(`  - ${f}`)
  out.push('')
  for (const cat of CATEGORIES) {
    const c = result.categories[cat]
    out.push(`[${cat} ${CATEGORY_LABEL[cat]}]`)
    out.push(`  变体数: ${c.variants}（其中绕过自绘变体 ${c.bypassVariants}）`)
    out.push(`  变体 id: ${c.variantIds.length ? c.variantIds.join(', ') : '（无）'}`)
    out.push(`  绕过自绘变体 id: ${c.bypassVariantIds.length ? c.bypassVariantIds.join(', ') : '（无）'}`)
    out.push(`  绕过壳控件自绘行号: ${c.lines.length} 行`)
    for (const f of Object.keys(c.bypassLinesByFile)) {
      for (const line of c.bypassLinesByFile[f]) {
        const hit = c.hits.find((h) => h.file === f && h.line === line && h.bypass)
        out.push(`    ${f}:${line}  [${hit ? hit.variant : '?'}]  ${hit ? hit.evidence : ''}`)
      }
    }
    out.push(`  壳控件命中行号: ${c.shellLines.length} 行`)
    out.push('')
  }
  const s = result.summary
  out.push('汇总:')
  out.push(`  扫描文件 ${s.scannedFiles}，有命中 ${s.filesWithHits}，有绕过 ${s.filesWithBypass}`)
  out.push(`  四类变体合计 ${s.totalVariants}（绕过自绘 ${s.totalBypassVariants}）`)
  out.push(`  命中合计 ${s.totalHits}（壳 ${s.totalShellHits} / 绕过 ${s.totalBypassHits}）`)
  return out.join('\n')
}

// ─── T04 欠债棘轮闸：六包样式欠债冻结基线，每包每类只许减不许增 ──────────────
export const DEBT_PACKAGES = ['tool', 'chat', 'comfy', 'wq-blueprint', 'canvas-board', 'common'] as const
export const DEBT_METRICS = ['cssFiles', 'cssLines', 'fontSizePx', 'radiusPx', 'bareHex', 'anyPx'] as const
export type DebtMetric = (typeof DEBT_METRICS)[number]

export interface DebtHit {
  package: string
  metric: DebtMetric
  file: string
  line: number
  text: string
  fingerprint: string
}

export interface DebtMetricEntry {
  count: number
  hits: string[]
}

export type DebtSnapshot = Record<string, Record<DebtMetric, DebtMetricEntry>>

export interface DebtBaselineFile {
  version: number
  frozenAt: string
  packages: string[]
  metrics: string[]
  baseline: DebtSnapshot
}

export interface DebtGateViolation {
  package: string
  metric: DebtMetric
  baseline: number
  current: number
  added: Array<{ file: string; line: number; text: string }>
}

export interface DebtGateResult {
  ok: boolean
  violations: DebtGateViolation[]
  decreased: Array<{ package: string; metric: DebtMetric; baseline: number; current: number }>
  checkedPackages: string[]
  totals: { baseline: number; current: number }
}

const DEBT_EXTS = new Set(['.vue', '.ts', '.mjs', '.js', '.css'])
const DEBT_PATTERNS: Record<Exclude<DebtMetric, 'cssFiles' | 'cssLines'>, RegExp> = {
  fontSizePx: /font-size[^;,"'`]*[0-9]px/g,
  radiusPx: /border-radius[^;,"'`]*[0-9]px/g,
  bareHex: /(^|[^a-zA-Z0-9/])#[0-9a-fA-F]{3,8}\b/g,
  anyPx: /[0-9]px/g,
}

function collectDebtFiles(dir: string, base: string, out: string[]): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name.startsWith('.')) continue
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) collectDebtFiles(full, base, out)
    else if (ent.isFile()) {
      if (!DEBT_EXTS.has(path.extname(ent.name).toLowerCase())) continue
      if (/\.(test|spec)\.[cm]?[jt]s$/.test(ent.name)) continue
      out.push(path.relative(base, full).replace(/\\/g, '/'))
    }
  }
  return out
}

/** 单包欠债清点：返回每类指标的命中列表（命中数即指标计数，口径同 T01） */
export function scanPackageDebt(pkgName: string, pkgDir: string): DebtHit[] {
  const hits: DebtHit[] = []
  const files = collectDebtFiles(pkgDir, pkgDir, []).sort()
  for (const rel of files) {
    const content = fs.readFileSync(path.join(pkgDir, rel), 'utf8')
    const lines = content.split(/\r?\n/)
    const isCss = rel.toLowerCase().endsWith('.css')
    if (isCss) {
      let newlineCount = 0
      for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 10) newlineCount++
      hits.push({
        package: pkgName, metric: 'cssFiles', file: rel, line: 1,
        text: `${rel} (${newlineCount} 行)`,
        fingerprint: `${rel}|cssFiles`,
      })
      const seen = new Map<string, number>()
      for (let li = 0; li < lines.length; li++) {
        const text = lines[li].trim()
        const k = seen.get(text) ?? 0
        seen.set(text, k + 1)
        hits.push({
          package: pkgName, metric: 'cssLines', file: rel, line: li + 1, text,
          fingerprint: `${rel}|cssLine|${text}|${k}`,
        })
      }
    }
    for (const [metric, pattern] of Object.entries(DEBT_PATTERNS) as Array<[Exclude<DebtMetric, 'cssFiles' | 'cssLines'>, RegExp]>) {
      const seen = new Map<string, number>()
      for (let li = 0; li < lines.length; li++) {
        const line = lines[li]
        const re = new RegExp(pattern.source, 'g')
        for (const m of line.matchAll(re)) {
          const matched = m[0].trim()
          const k = seen.get(matched) ?? 0
          seen.set(matched, k + 1)
          hits.push({
            package: pkgName, metric, file: rel, line: li + 1, text: line.trim(),
            fingerprint: `${rel}|${metric}|${matched}|${k}`,
          })
        }
      }
    }
  }
  return hits
}

export interface DebtMeasurement {
  snapshot: DebtSnapshot
  hits: DebtHit[]
}

export function measurePackageDebt(pkgName: string, pkgDir: string): DebtMeasurement {
  const hits = scanPackageDebt(pkgName, pkgDir)
  const entry = (metric: DebtMetric): DebtMetricEntry => {
    const list = hits.filter((h) => h.metric === metric)
    return { count: list.length, hits: list.map((h) => h.fingerprint).sort() }
  }
  const perMetric = Object.fromEntries(DEBT_METRICS.map((m) => [m, entry(m)])) as Record<DebtMetric, DebtMetricEntry>
  return { snapshot: { [pkgName]: perMetric }, hits }
}

export function measureDebtPackages(packagesRoot: string, packages: readonly string[] = DEBT_PACKAGES): DebtMeasurement[] {
  return packages.map((pkg) => measurePackageDebt(pkg, path.join(packagesRoot, pkg)))
}

export function buildDebtBaseline(packagesRoot: string, packages: readonly string[] = DEBT_PACKAGES, now = new Date()): DebtBaselineFile {
  const measured = measureDebtPackages(packagesRoot, packages)
  const baseline: DebtSnapshot = {}
  for (const m of measured) Object.assign(baseline, m.snapshot)
  return {
    version: 1,
    frozenAt: now.toISOString(),
    packages: [...packages],
    metrics: [...DEBT_METRICS],
    baseline,
  }
}

export function loadDebtBaseline(file: string): DebtBaselineFile {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as DebtBaselineFile
  if (!raw || raw.version !== 1 || !raw.baseline) throw new Error(`欠债基线文件格式非法: ${file}`)
  return raw
}

/** 棘轮判红：当前每包每类命中数不得大于冻结基线；命中新增按指纹定位到文件行 */
export function evaluateDebtGate(baseline: DebtBaselineFile, measured: DebtMeasurement[]): DebtGateResult {
  const violations: DebtGateViolation[] = []
  const decreased: DebtGateResult['decreased'] = []
  let baseTotal = 0
  let curTotal = 0
  for (const pkg of baseline.packages) {
    const basePkg = baseline.baseline[pkg]
    const curMeas = measured.find((m) => m.snapshot[pkg])
    if (!basePkg) {
      violations.push({ package: pkg, metric: 'anyPx', baseline: 0, current: 0, added: [{ file: '(baseline)', line: 0, text: '冻结基线缺该包记录' }] })
      continue
    }
    if (!curMeas) {
      violations.push({ package: pkg, metric: 'anyPx', baseline: 0, current: 0, added: [{ file: '(package)', line: 0, text: '当前工作区缺该包目录' }] })
      continue
    }
    const curPkg = curMeas.snapshot[pkg]
    for (const metric of DEBT_METRICS) {
      const b = basePkg[metric]?.count ?? 0
      const c = curPkg?.[metric]?.count ?? 0
      baseTotal += b
      curTotal += c
      if (c > b) {
        const baseSet = new Set(basePkg[metric]?.hits ?? [])
        const added = curMeas.hits
          .filter((h) => h.metric === metric && !baseSet.has(h.fingerprint))
          .map((h) => ({ file: h.file, line: h.line, text: h.text }))
        violations.push({ package: pkg, metric, baseline: b, current: c, added })
      } else if (c < b) {
        decreased.push({ package: pkg, metric, baseline: b, current: c })
      }
    }
  }
  return { ok: violations.length === 0, violations, decreased, checkedPackages: measured.flatMap((m) => Object.keys(m.snapshot)), totals: { baseline: baseTotal, current: curTotal } }
}

export function formatDebtGate(result: DebtGateResult): string {
  const out: string[] = []
  out.push(`[gate:ui-debt] 六包样式欠债棘轮：${result.ok ? 'PASS（无新增）' : 'FAIL（有新增欠债）'}`)
  out.push(`  基线命中合计 ${result.totals.baseline} → 当前 ${result.totals.current}（${result.totals.current - result.totals.baseline >= 0 ? '+' : ''}${result.totals.current - result.totals.baseline}）`)
  for (const v of result.violations) {
    out.push(`  ✗ ${v.package} / ${v.metric}：基线 ${v.baseline} → 当前 ${v.current}（新增 ${v.current - v.baseline}）`)
    for (const a of v.added.slice(0, 10)) out.push(`      + ${a.file}:${a.line}  ${a.text.slice(0, 140)}`)
    if (v.added.length > 10) out.push(`      … 其余 ${v.added.length - 10} 处省略`)
  }
  for (const d of result.decreased) out.push(`  ↓ ${d.package} / ${d.metric}：${d.baseline} → ${d.current}（已减少，放行）`)
  return out.join('\n')
}

export const DEFAULT_DEBT_BASELINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ui-debt-baseline.json')

interface CliArgs {
  root: string
  json: boolean
  help: boolean
  beforeJson: string | null
  gate: boolean
  baseline: string
  freezeBaseline: string | null
}

const USAGE =
  '用法: node scripts/audit-app-controls.ts --root <dir> [--json] [--before-json <before.json>] [--gate] [--baseline <file>] [--freeze-baseline <file>]（--before-json 亦可用 --verify-before）'

function parseArgs(argv: string[]): CliArgs {
  let root = 'node-packages'
  let json = false
  let help = false
  let beforeJson: string | null = null
  let gate = false
  let baseline = DEFAULT_DEBT_BASELINE
  let freezeBaseline: string | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') {
      json = true
    } else if (a === '--help' || a === '-h') {
      help = true
    } else if (a === '--gate') {
      gate = true
    } else if (a === '--baseline') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) throw new Error('--baseline 缺少文件路径参数')
      baseline = path.resolve(v)
      i++
    } else if (a.startsWith('--baseline=')) {
      const v = a.slice('--baseline='.length)
      if (!v) throw new Error('--baseline 缺少文件路径参数')
      baseline = path.resolve(v)
    } else if (a === '--freeze-baseline') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) throw new Error('--freeze-baseline 缺少输出文件路径参数')
      freezeBaseline = path.resolve(v)
      i++
    } else if (a.startsWith('--freeze-baseline=')) {
      const v = a.slice('--freeze-baseline='.length)
      if (!v) throw new Error('--freeze-baseline 缺少输出文件路径参数')
      freezeBaseline = path.resolve(v)
    } else if (a === '--root') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) throw new Error('--root 缺少目录参数')
      root = v
      i++
    } else if (a.startsWith('--root=')) {
      const v = a.slice('--root='.length)
      if (!v) throw new Error('--root 缺少目录参数')
      root = v
    } else if (a === '--before-json' || a === '--verify-before') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) throw new Error(`${a} 缺少 before JSON 文件路径参数`)
      beforeJson = v
      i++
    } else if (a.startsWith('--before-json=') || a.startsWith('--verify-before=')) {
      const v = a.slice(a.indexOf('=') + 1)
      if (!v) throw new Error(`${a.split('=')[0]} 缺少 before JSON 文件路径参数`)
      beforeJson = v
    } else {
      throw new Error(`未知参数: ${a}（${USAGE}）`)
    }
  }
  return { root, json, help, beforeJson, gate, baseline, freezeBaseline }
}

function main(): void {
  let args: CliArgs
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`错误: ${(err as Error).message}`)
    process.exitCode = 2
    return
  }
  if (args.help) {
    console.log(USAGE)
    return
  }
  if (args.freezeBaseline) {
    try {
      const baseline = buildDebtBaseline(args.root)
      fs.mkdirSync(path.dirname(args.freezeBaseline), { recursive: true })
      fs.writeFileSync(args.freezeBaseline, JSON.stringify(baseline, null, 2) + '\n', 'utf8')
      const total = Object.values(baseline.baseline).reduce((n, m) => n + DEBT_METRICS.reduce((k, x) => k + (m[x]?.count ?? 0), 0), 0)
      console.log(`[ui-debt] 冻结基线已写入 ${args.freezeBaseline}（${baseline.packages.length} 包 / 命中合计 ${total}）`)
    } catch (err) {
      console.error(`错误: 冻结基线失败: ${(err as Error).message}`)
      process.exitCode = 2
    }
    return
  }
  if (args.gate) {
    try {
      const baseline = loadDebtBaseline(args.baseline)
      const measured = measureDebtPackages(args.root, baseline.packages)
      const verdict = evaluateDebtGate(baseline, measured)
      if (args.json) console.log(JSON.stringify(verdict, null, 2))
      else console.log(formatDebtGate(verdict))
      process.exitCode = verdict.ok ? 0 : 1
    } catch (err) {
      console.error(`错误: 欠债棘轮闸失败: ${(err as Error).message}`)
      process.exitCode = 2
    }
    return
  }
  let result: AuditResult
  try {
    result = auditControls(args.root)
  } catch (err) {
    console.error(`错误: ${(err as Error).message}`)
    process.exitCode = 2
    return
  }

  if (args.beforeJson) {
    let before: AuditResult
    try {
      const raw = fs.readFileSync(path.resolve(args.beforeJson), 'utf8')
      before = JSON.parse(raw) as AuditResult
    } catch (err) {
      console.error(`错误: 读取 before JSON 失败: ${args.beforeJson} (${(err as Error).message})`)
      process.exitCode = 2
      return
    }
    const convergence = verifyConvergence(before, result)
    if (args.json) console.log(JSON.stringify(convergence, null, 2))
    else console.log(formatConvergence(convergence))
    process.exitCode = convergence.ok ? 0 : 1
    return
  }

  if (args.json) console.log(JSON.stringify(result, null, 2))
  else console.log(formatReport(result))
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) main()
