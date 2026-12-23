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

interface CliArgs {
  root: string
  json: boolean
  help: boolean
}

function parseArgs(argv: string[]): CliArgs {
  let root = 'node-packages'
  let json = false
  let help = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--json') {
      json = true
    } else if (a === '--help' || a === '-h') {
      help = true
    } else if (a === '--root') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) throw new Error('--root 缺少目录参数')
      root = v
      i++
    } else if (a.startsWith('--root=')) {
      const v = a.slice('--root='.length)
      if (!v) throw new Error('--root 缺少目录参数')
      root = v
    } else {
      throw new Error(`未知参数: ${a}（用法: node scripts/audit-app-controls.ts --root <dir> [--json]）`)
    }
  }
  return { root, json, help }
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
    console.log('用法: node scripts/audit-app-controls.ts --root <dir> [--json]')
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
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else console.log(formatReport(result))
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) main()
