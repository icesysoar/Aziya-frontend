/**
 * skill-store.ts — 技能落盘存储层（数据本地化 Phase G；用户「数据都用本地，不要浏览器缓存」）。
 * 此前技能正文活在浏览器 localStorage（custom/enabled/removed 三键），清缓存/换浏览器即整批消失 ⇒ 升级为文档真相源：
 * `<私有根>/skills/<目录名>/SKILL.md`（YAML frontmatter name/description + 正文，与 lib/skill-import.ts 的 parseSkillDoc 同构，私有根实际是 `~/.aziya`）+ `settings/skills-state.json`（enabled/removed）。
 * 仓库里的 `data/skills` 只是可入库的编辑语料，运行时读的是上面这一格（/ 2026-11-06 裁定后的形状）。
 * 开机语义同 workflow/knowledge/channels：盘上有文档 → 文档即真相源；目录空 → 什么都不写（无 seed 概念，前端曾灌 5 条"内置预设"冒充用户资产，2026-09-27 已删）。
 * ⚠ 已知取舍：zip/文件夹上传只落 SKILL.md（包内 references/ 今天从不进浏览器之外任何地方），保留整包文件树属另一件事。
 * 目录名来自技能名（可中文）→ safeSegment + 占用改派 -N；越权读删一律 resolveUnder。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import { safeSegment, resolveUnder } from '../../../src/core-runtime-data.ts'
export interface SkillRecord {
  name: string
  description: string
  template: string
  /** 落盘目录名（相对技能根的路径，如 `soara-skillo` 或 `_external/wqb-alpha-vault`），非技能名（可被 -N 改派） */
  dir: string
}

export interface SkillState {
  enabled: Record<string, boolean>
  removed: string[]
  /** 技能分组（2026-10-24 吸收自 IcesyAgent Skill Bundle 的分组/成组启用）：组名 → 成员技能名 */
  groups: Record<string, string[]>
}

/** 单行化：frontmatter 一行一个键，换行必须压成空格（模板正文不受影响） */
function oneLine(v: unknown): string {
  return String(v == null ? '' : v).replace(/\s*\r?\n\s*/g, ' ').trim()
}

/** frontmatter 围栏（允许首行 BOM；闭合 --- 行的换行可缺 —— 与前端 parseSkillDoc 同宽容度） */
const FENCE_RE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/

/** 技能名 → 唯一目录名（同名且非同一技能时改派 -2/-3；name 非法返回 null） */
export function skillDirName(root: string, name: unknown): string | null {
  const wanted = oneLine(name)
  if (!wanted) return null
  const base = safeSegment(wanted)
  let dir = base
  for (let i = 2; fs.existsSync(pathMod.join(root, dir, 'SKILL.md')); i++) {
    const existing = parseSkillDoc(readDoc(pathMod.join(root, dir, 'SKILL.md')))
    if (existing && existing.name === wanted) return dir // 同名同技能 = 原地更新
    dir = `${base}-${i}`
  }
  return dir
}

/** 记录 → SKILL.md 文本（frontmatter 不写引号，与前端 parseSkillDoc 的行解析对称） */
function serializeSkillDoc(rec: { name?: unknown; description?: unknown; template?: unknown }): string {
  const head = ['---', `name: ${oneLine(rec.name)}`]
  const desc = oneLine(rec.description)
  if (desc) head.push(`description: ${desc}`)
  head.push('---', '')
  return head.join('\n') + String(rec.template == null ? '' : rec.template).replace(/\r\n/g, '\n') + '\n'
}

/** SKILL.md 文本 → 字段（无 frontmatter / 无 name → null；正文即提示词模板） */
export function parseSkillDoc(raw: string): { name: string; description: string; template: string } | null {
  if (typeof raw !== 'string' || !/^\uFEFF?---/.test(raw)) return null
  const m = raw.match(FENCE_RE)
  if (!m) return null
  const meta: Record<string, string> = {}
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
  }
  const name = (meta.name || '').trim()
  if (!name) return null
  return {
    name,
    description: (meta.description || '').trim(),
    template: raw.slice(m[0].length).replace(/^\r?\n/, '').replace(/\s+$/, ''),
  }
}

function readDoc(p: string): string {
  try {
    return fs.readFileSync(p, 'utf-8')
  } catch {
    return ''
  }
}

/** platform-29 同款 tmp+rename 原子写（崩在中间不留半截文件） */
function writeAtomic(p: string, data: string): void {
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  fs.mkdirSync(pathMod.dirname(p), { recursive: true })
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, p)
}

/** 写一个技能文档（dir 已定；返回落盘记录） */
export function writeSkillDoc(root: string, dir: string, rec: { name?: unknown; description?: unknown; template?: unknown }): SkillRecord {
  const p = resolveUnder(root, `${dir}/SKILL.md`)
  if (!p) throw new Error(`skill-store: 非法目录名 ${dir}`)
  writeAtomic(p, serializeSkillDoc(rec))
  return {
    name: oneLine(rec.name),
    description: oneLine(rec.description),
    template: String(rec.template == null ? '' : rec.template),
    dir,
  }
}

/** 新建技能（目录名自动取唯一名；名字非法返回 null） */
export function createSkillDoc(
  root: string,
  rec: { name?: unknown; description?: unknown; template?: unknown },
): SkillRecord | null {
  const name = oneLine(rec.name)
  const dir = skillDirName(root, name)
  if (!dir) return null
  return writeSkillDoc(root, dir, { ...rec, name })
}

/** 按目录删技能（越权一律拒；目录不存在视为已删） */
export function deleteSkillDoc(root: string, dir: string): boolean {
  const p = resolveUnder(root, dir)
  if (!p) return false
  try {
    fs.rmSync(p, { recursive: true, force: true })
    return true
  } catch {
    return false
  }
}

/** 扫描跳过原因 —— 每一类都必须能在启动日志里看见，不许静默消失。 */
export type SkillSkipReason =
  | 'no-skill-md'
  | 'bad-frontmatter'
  | 'empty-name'
  | 'duplicate'
  | 'junk'
  | 'unreadable'

export interface SkillScanSkip {
  /** 相对技能根的路径（POSIX 斜杠）；根目录本身读不了时写 `<root>` */
  path: string
  reason: SkillSkipReason
  /** duplicate 时被保留的那一份相对目录（浅层优先） */
  kept?: string
}

export interface SkillScanResult {
  skills: SkillRecord[]
  skipped: SkillScanSkip[]
}

/** 有界递归深度：根 = 0，顶层技能目录 = 1，`_external/<名>` = 2；够到 3 层仍未见 SKILL.md 就不再往下。 */
const SCAN_MAX_DEPTH = 3

/** 编译残渣 / 隐藏项 / 依赖目录：不进清单，但记一条 `junk` 而不是静默。 */
function isJunkDirName(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules' || name.includes('__pycache__') || name.includes('.tmp-')
}

function relJoin(a: string, b: string): string {
  return a ? `${a}/${b}` : b
}

interface SkillDocHit {
  /** 相对根的目录（顶层技能 = 目录名，嵌套 = `_external/<名>`） */
  dir: string
  file: string
  depth: number
}

/**
 * 递归收集 `<...>/SKILL.md`（不解析）；遇到 SKILL.md 即视为技能目录、不再深入。
 * 只认深度 ≤ SCAN_MAX_DEPTH 的候选，跳过隐藏项 / `__pycache__` / `.tmp-` / `node_modules` 并记 `junk`。
 */
function collectSkillDocs(root: string): { docs: SkillDocHit[]; skipped: SkillScanSkip[]; topDirs: string[] } {
  const docs: SkillDocHit[] = []
  const skipped: SkillScanSkip[] = []
  const topDirs: string[] = []
  if (!fs.existsSync(root)) return { docs, skipped, topDirs }
  const queue: Array<{ abs: string; rel: string; depth: number }> = [{ abs: root, rel: '', depth: 0 }]
  while (queue.length) {
    const cur = queue.shift()!
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(cur.abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    } catch {
      skipped.push({ path: cur.rel || '<root>', reason: 'unreadable' })
      continue
    }
    // 根目录自身的 SKILL.md 不算一支技能（旧口径只扫子目录）；但仍可当容器往下找。
    const doc = cur.depth > 0 ? entries.find((e) => e.name === 'SKILL.md') : undefined
    if (doc) {
      // SKILL.md 是目录 / 不可读也先进候选，读失败时再报 unreadable（不在这里静默丢）
      docs.push({ dir: cur.rel, file: pathMod.join(cur.abs, 'SKILL.md'), depth: cur.depth })
      continue
    }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const rel = relJoin(cur.rel, e.name)
      if (isJunkDirName(e.name)) {
        skipped.push({ path: rel, reason: 'junk' })
        continue
      }
      if (cur.depth + 1 > SCAN_MAX_DEPTH) continue
      if (cur.depth + 1 === 1) topDirs.push(rel)
      queue.push({ abs: pathMod.join(cur.abs, e.name), rel, depth: cur.depth + 1 })
    }
  }
  return { docs, skipped, topDirs }
}

/** 解析失败时区分「没有 frontmatter」与「有 frontmatter 但 name 空」——两类都要能在日志里说出来。 */
function diagnoseDoc(raw: string): 'bad-frontmatter' | 'empty-name' {
  if (!/^\uFEFF?---/.test(raw)) return 'bad-frontmatter'
  const m = raw.match(FENCE_RE)
  if (!m) return 'bad-frontmatter'
  const line = m[1].split(/\r?\n/).find((l) => l.slice(0, l.indexOf(':')).trim() === 'name')
  const name = line ? line.slice(line.indexOf(':') + 1).trim().replace(/^["']|["']$/g, '') : ''
  return name ? 'bad-frontmatter' : 'empty-name'
}

/**
 * 扫描技能根下的 `<目录>/SKILL.md` → 记录 + 跳过明细（有界递归、中文名可读）。
 * 去重按 frontmatter `name`：浅层优先（顶层压 `_external`），同名只留第一份并记 `duplicate`。
 * 顶层目录若自己没 SKILL.md、下面也没扫出任何技能，记 `no-skill-md`（不是技能目录，但曾经长得像）。
 */
export function scanSkills(root: string): SkillScanResult {
  const { docs, skipped, topDirs } = collectSkillDocs(root)
  const skills: SkillRecord[] = []
  const byName = new Map<string, SkillRecord>()
  // 浅层优先：depth 小的先解析；同层按路径字典序（readdir 已排序，这里再锁一次确定性）。
  docs.sort((a, b) => a.depth - b.depth || a.dir.localeCompare(b.dir))
  for (const hit of docs) {
    const relDoc = relJoin(hit.dir, 'SKILL.md')
    let raw = ''
    try {
      raw = fs.readFileSync(hit.file, 'utf-8')
    } catch (e) {
      skipped.push({ path: relDoc, reason: (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? 'no-skill-md' : 'unreadable' })
      continue
    }
    const head = parseSkillDoc(raw)
    if (!head) {
      skipped.push({ path: relDoc, reason: diagnoseDoc(raw) })
      continue
    }
    const prev = byName.get(head.name)
    if (prev) {
      skipped.push({ path: relDoc, reason: 'duplicate', kept: prev.dir })
      continue
    }
    const rec: SkillRecord = { ...head, dir: hit.dir }
    byName.set(head.name, rec)
    skills.push(rec)
  }
  for (const top of topDirs) {
    const hasDoc = docs.some((d) => d.dir === top || d.dir.startsWith(`${top}/`))
    if (!hasDoc) skipped.push({ path: top, reason: 'no-skill-md' })
  }
  return {
    skills: skills.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')),
    skipped: skipped.sort((a, b) => a.path.localeCompare(b.path)),
  }
}

/**
 * 按目录名直找 `SKILL.md`：复用 `collectSkillDocs` 的 BFS 顺序/深度/垃圾目录/命中即停口径，
 * 但在目录名这一档**早停且不读任何 SKILL.md 正文**（原先先全量收集再全量读 frontmatter，
 * 300 个技能目录实测 58.97ms → <1ms）。两轮优先级与历史行为逐字一致：
 * 先相对路径精确 `dir === wanted`，再目录末段大小写不敏感。
 */
function findSkillDocByDirName(root: string, wanted: string, low: string): string | null {
  if (!fs.existsSync(root)) return null
  const base = (dir: string) => dir.split('/').pop() || dir
  // BFS 与 collectSkillDocs 同层序：本层全部节点先于下一层被访问，
  // 所以先按层判名字命中（只对该节点 existsSync('SKILL.md')），本层无命中才展开下一层。
  const topOnly = !wanted.includes('/')
  for (const exact of [true, false]) {
    let level: Array<{ abs: string; rel: string; depth: number }> = [{ abs: root, rel: '', depth: 0 }]
    while (level.length) {
      for (const cur of level) {
        if (cur.depth === 0) continue
        if (exact ? cur.rel === wanted : base(cur.rel).toLowerCase() === low) {
          const file = pathMod.join(cur.abs, 'SKILL.md')
          if (fs.existsSync(file)) return file
        }
      }
      if (exact && topOnly) break // rel 无 '/' 只可能是顶层目录名
      const next: typeof level = []
      for (const cur of level) {
        let entries: fs.Dirent[]
        try {
          entries = fs.readdirSync(cur.abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
        } catch { continue }
        if (cur.depth > 0 && entries.some((e) => e.name === 'SKILL.md')) continue
        for (const e of entries) {
          if (!e.isDirectory() || isJunkDirName(e.name) || cur.depth + 1 > SCAN_MAX_DEPTH) continue
          next.push({ abs: pathMod.join(cur.abs, e.name), rel: relJoin(cur.rel, e.name), depth: cur.depth + 1 })
        }
      }
      level = next
    }
  }
  return null
}

/**
 * 在一个技能根里按名字找 `SKILL.md`（递归，深度/垃圾目录口径与 scanSkills 同一份）。
 * 先认目录名（历史行为：无 frontmatter 的目录也能按目录名加载），再认 frontmatter `name`
 * （嵌套来源的目录名未必等于技能名）；两者都大小写不敏感。
 */
export function findSkillDocInRoot(root: string, name: unknown): string | null {
  const wanted = String(name == null ? '' : name).trim()
  if (!wanted) return null
  const low = wanted.toLowerCase()
  const byDir = findSkillDocByDirName(root, wanted, low)
  if (byDir) return byDir
  const { docs } = collectSkillDocs(root)
  for (const d of docs) {
    let raw = ''
    try {
      raw = fs.readFileSync(d.file, 'utf-8')
    } catch {
      continue
    }
    const head = parseSkillDoc(raw)
    if (head && (head.name === wanted || head.name.toLowerCase() === low)) return d.file
  }
  return null
}

/** 名字 → 记录（先精确名，其次相对目录/目录末段，容忍手改目录名与技能名不一致及嵌套来源） */
export function findSkill(skills: SkillRecord[], name: string): SkillRecord | undefined {
  const wanted = String(name == null ? '' : name).trim()
  if (!wanted) return undefined
  const base = (dir: string) => dir.split('/').pop() || dir
  const low = wanted.toLowerCase()
  return (
    skills.find((s) => s.name === wanted) ||
    skills.find((s) => s.dir === wanted) ||
    skills.find((s) => base(s.dir) === wanted) ||
    skills.find((s) => s.name.toLowerCase() === low) ||
    skills.find((s) => base(s.dir).toLowerCase() === low)
  )
}

export interface SkillTreeNode {
  name: string
  path: string
  type: 'file' | 'dir'
  children?: SkillTreeNode[]
}

/** 递归列目录（rel 恒相对 absDir；隐藏项与原子写中间件不进树） */
function walkTree(absDir: string, rel: string): SkillTreeNode[] {
  const out: SkillTreeNode[] = []
  for (const e of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.indexOf('.tmp-') >= 0) continue
    const child = rel ? rel + '/' + e.name : e.name
    if (e.isDirectory()) out.push({ name: e.name, path: child, type: 'dir', children: walkTree(absDir + '/' + e.name, child) })
    else out.push({ name: e.name, path: child, type: 'file' })
  }
  return out
}

/** 技能目录树（技能查看浮层用；越权目录名直接空树） */
export function listSkillTree(root: string, dir: string): SkillTreeNode[] {
  const base = resolveUnder(root, dir)
  if (!base || !fs.existsSync(base)) return []
  return walkTree(base, '')
}

/** 读技能目录内单个文件（越权 / 不存在 → null） */
export function readSkillFile(root: string, dir: string, rel: string): string | null {
  const p = resolveUnder(root, dir + '/' + String(rel || ''))
  if (!p) return null
  try {
    return fs.readFileSync(p, 'utf-8')
  } catch {
    return null
  }
}

/**
 * 包内相对路径的越权闸 —— 「把整包补进运行时那一格」这条路上唯一一处判据。
 * 只认斜杠分隔的相对路径：绝对路径、带盘符、空段、`.` 与 `..` 段、隐藏件一律拒
 * （隐藏件不进包与上面 `walkTree` 那侧同一口径）。
 */
export function safeSkillRel(rel: unknown): string | null {
  const s = String(rel || '').trim().replace(/\\/g, '/')
  if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null
  const segs = s.split('/')
  if (segs.some((x) => !x || x === '.' || x === '..')) return null
  if (segs.some((x) => x.startsWith('.'))) return null
  return segs.join('/')
}

/**
 * 一次性探针与编译残渣**不该跟着技能包走**。这一条不是预防性修辞：来源那一格
 * （`~/.workbuddy/skills/…`）里就混着 `__pycache__`、逐次落盘的 `fields_…` 输出与下划线开头的探针脚本，
 * 而本仓 2026-11-05 刚从仓库那一份里收掉 112 个同类。补包时把它们一起抄进来 = 把刚清掉的债装回去，
 * 所以形状判据必须住在这一处、被两侧共读（抄包这一侧与审计那一侧）。
 */
export function isSkillJunk(rel: unknown): boolean {
  const s = String(rel || '')
  const base = s.split('/').pop() || s
  if (s.includes('__pycache__')) return true
  if (/\.(pyc|pyo|log)$/i.test(base)) return true
  // `__init__.py` / `__main__.py` 长得像"下划线开头"，其实是 **Python 包标记**：
  // 是我自己刚写下的这一档判据本身（dry-run 先跑一次的价值就在这）。
  if (/^__[^_].*__\.py$/.test(base)) return false
  if (base.startsWith('_')) return true
  if (/^fields[_0-9A-Za-z]*\.(json|txt)$/i.test(base)) return true
  if (base === '.DS_Store' || base === 'Thumbs.db') return true
  return false
}

export interface SkillBundleFile { rel: string; bytes: number }

/**
 * 包内容的范围 = 白名单目录 + 根上那一份 `SKILL.md`。**不是**「源目录里除了 junk 的都算」。
 * 实测形状（2026-11-05）：`soara-paritymind` 那一格里躺着 `data-root-analyses.json`、
 * `screenplay-round1.json` 这类**它自己跑出来的状态文件** —— 照"非 junk 即包内容"抄，
 * 就等于把别人的运行态洗进应用自己的技能目录，症状与 `kb-doc-list` 那族"落点混了"同形。
 * 所以根上除 `SKILL.md` 之外的东西一律不算包内容；要加一档就在这里加，别在调用方各写一份。
 */
const BUNDLE_DIRS = ['references', 'scripts', 'assets', 'templates', 'examples']
export function inBundleScope(rel: unknown): boolean {
  const s = String(rel || '').replace(/\\/g, '/')
  if (s === 'SKILL.md') return true
  const [head, ...rest] = s.split('/')
  if (!rest.length) return false          // 根上的别的东西 = 状态或散文，不是包
  return BUNDLE_DIRS.includes(head)
}

/** 来源那一格里「该跟着包走」的文件清单（junk、范围外、超单件上限的都不列） */
export function listSkillBundle(srcDir: string, cap = 512 * 1024): SkillBundleFile[] {
  const out: SkillBundleFile[] = []
  const walk = (d: string, rel: string): void => {
    let names: string[] = []
    try { names = fs.readdirSync(d) } catch { return }
    for (const n of names) {
      const childRel = rel ? rel + '/' + n : n
      if (isSkillJunk(childRel)) continue
      const p = pathMod.join(d, n)
      let st: fs.Stats | null = null
      try { st = fs.lstatSync(p) } catch { continue }
      if (st.isDirectory()) {
        // 白名单目录之外不再往下走：范围外的子树里没有该进包的东西
        if (BUNDLE_DIRS.includes(n)) walk(p, childRel)
      }
      else if (st.isFile() && inBundleScope(childRel) && st.size <= cap) out.push({ rel: childRel, bytes: st.size })
    }
  }
  walk(srcDir, '')
  return out
}

export interface BundleCopyResult { pending: string[]; copied: string[]; skippedExisting: string[]; refused: string[]; bytes: number }

/**
 * 把来源那一格的整包补进目标那一格。两条硬规矩就钉在这一个函数里：
 *  · **已有同名一律跳过，绝不覆盖** —— 与 `kb:bases-ensure` 同形：别人手改过的那一份不是我的草稿；
 *  · **默认 dry-run**（`write=false` 时一个字节都不写，只回名单）—— 运行时那一格在用户隐私根里，
 *    先看「缺什么 / 多大 / 从哪到哪」的表，动它要是人下的令。
 */
export function copySkillBundle(srcDir: string, dstDir: string, files: SkillBundleFile[], write = false): BundleCopyResult {
  const r: BundleCopyResult = { pending: [], copied: [], skippedExisting: [], refused: [], bytes: 0 }
  for (const f of files) {
    const rel = safeSkillRel(f.rel)
    if (!rel) { r.refused.push(String(f.rel)); continue }
    const dst = resolveUnder(dstDir, rel)
    if (!dst) { r.refused.push(String(f.rel)); continue }
    if (fs.existsSync(dst)) { r.skippedExisting.push(rel); continue }
    if (!write) { r.pending.push(rel); r.bytes += f.bytes; continue }
    try {
      fs.mkdirSync(pathMod.dirname(dst), { recursive: true })
      fs.copyFileSync(resolveUnder(srcDir, rel) || pathMod.join(srcDir, rel), dst)
      r.copied.push(rel)
      r.bytes += f.bytes
    } catch {
      r.refused.push(rel)
    }
  }
  return r
}


export function readSkillState(file: string): SkillState {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    const enabled = raw && typeof raw.enabled === 'object' && raw.enabled ? raw.enabled : {}
    const removed = Array.isArray(raw?.removed) ? raw.removed.filter((x: unknown) => typeof x === 'string' && x) : []
    // 分组归一：组名非空串；成员去重保序、只留非空串；空组保留（用户刚建还没装人的组不是脏数据）
    const groups: Record<string, string[]> = {}
    const rawGroups = raw && typeof raw.groups === 'object' && raw.groups ? (raw.groups as Record<string, unknown>) : {}
    for (const [g, members] of Object.entries(rawGroups)) {
      const name = String(g).trim()
      if (!name || !Array.isArray(members)) continue
      const list: string[] = []
      for (const m of members) {
        const s = typeof m === 'string' ? m.trim() : ''
        if (s && !list.includes(s)) list.push(s)
      }
      groups[name] = list
    }
    return { enabled, removed, groups }
  } catch {
    return { enabled: {}, removed: [], groups: {} }
  }
}

export function writeSkillState(file: string, state: SkillState): void {
  writeAtomic(file, JSON.stringify({ enabled: state.enabled || {}, removed: state.removed || [], groups: state.groups || {} }, null, 2))
}

/**
 * 开机加载：盘上有文档 → 文档即真相源；无文档 → 空名单（前端不再灌常量预设，
 * 服务端不 seed 假数据 —— 旧的 skillsByAgent 硬编码名单从此消失）。
 */
export function loadSkillsFrom(
  root: string,
  stateFile: string,
): { skills: SkillRecord[]; state: SkillState; skipped: SkillScanSkip[] } {
  const scan = scanSkills(root)
  return { skills: scan.skills, state: readSkillState(stateFile), skipped: scan.skipped }
}
