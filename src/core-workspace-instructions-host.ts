/**
 * workspace-instructions-host.ts — 工作区指令的 Node 侧宿主（读盘 + 缓存 + 会话基线）
 * 判据全在 runtime/agent/workspace-instructions.ts 那份纯函数里，这一支只做四件事：
 * 读盘、向上走到项目根（认 .git）、按会话记「哪几份已经给过」、往 cwd 以下补读被碰到的子目录。
 * 基线为什么记在服务端而不是循环里：循环有两个宿主，而「这一会话看过哪几份」是会话状态
 * （同 goal / plan 那一族的落点口径）。全程同步 fs —— 那条路由的处理器是 `(ctx) => boolean`。
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  discoverWorkspaceInstructions, renderInstructionsFrame,
  ROOT_MARKER, MAX_SOURCE_BYTES, type InstructionFileOutcome, type InstructionReadResult,
} from './core-workspace-instructions.ts'
import { PRIVATE_ROOT } from './core-runtime-data.ts'
/** 向上最多走这么多层（找不到 .git 也不追到盘根去读别人的家目录） */
const MAX_WALK_LEVELS = 12
/** 同一个目录 30 秒内不重读盘；改了文件最迟 30 秒后跟上（DSH 靠 FsVersion 令牌，我们没有那一格） */
const CACHE_MS = 30_000
/** 「人自己的全局规矩」那一格：他自己建了才读，不猜别处 */
const GLOBAL_INSTRUCTIONS_DIR = path.join(PRIVATE_ROOT, 'instructions')

interface CacheRow { at: number; files: InstructionFileOutcome[]; budgetNote: string | null }
interface SessionState { cwd: string; sent: Set<string>; scanned: Set<string>; budgetNote: string }

const cache = new Map<string, CacheRow>()
const sessions = new Map<string, SessionState>()

export function resetWorkspaceInstructionsCache(): void {
  cache.clear()
  sessions.clear()
}

function readOne(abs: string): InstructionReadResult {
  try {
    const st = fs.statSync(abs)
    if (!st.isFile()) return { reason: 'not-regular-file', bytes: 0 }
    if (st.size > MAX_SOURCE_BYTES) return { reason: 'too-large', bytes: st.size }
    const content = fs.readFileSync(abs, 'utf8')
    return { content, bytes: Buffer.byteLength(content, 'utf8') }
  } catch (e) {
    if ((e as { code?: string })?.code === 'ENOENT') return { missing: true }
    return { reason: 'unreadable', bytes: 0 }
  }
}

/** 由外向内的那一串目录：从项目根（带 .git 那一层）数到 cwd */
function projectChain(cwd: string): string[] {
  const dirs: string[] = []
  let dir = path.resolve(cwd)
  for (let i = 0; i < MAX_WALK_LEVELS; i++) {
    dirs.unshift(dir)
    let isRoot = false
    try {
      fs.statSync(path.join(dir, ROOT_MARKER))
      isRoot = true
    } catch { /* 这一层没有 .git，继续向上 */ }
    if (isRoot) break
    const up = path.dirname(dir)
    if (!up || up === dir) break
    dir = up
  }
  return dirs
}

function globalDirExists(): boolean {
  try {
    return fs.statSync(GLOBAL_INSTRUCTIONS_DIR).isDirectory()
  } catch {
    return false
  }
}

/** 整条链那一次扫描带全局那一格；补读子目录时不必反复带（两条链各有预算，DSH 同形） */
function discoverDirs(dirs: string[], withGlobal = false) {
  return discoverWorkspaceInstructions({
    globalDirs: withGlobal && globalDirExists() ? [GLOBAL_INSTRUCTIONS_DIR] : [],
    projectDirs: dirs,
    read: readOne,
    join: (d, n) => path.join(d, n),
  })
}

/**
 * 这一回合该灌的那一句。四条边界：
 * ① 没给工作目录 = 一个字都不灌（那等于为一次失败去遍历整块盘）；
 * ② 基线按**每一份**记：她这轮读了 `sub/` 里的文件，下一句只补 `sub/AGENTS.md`，
 *    把整帧再灌一遍等于让她重读同一批规矩（每轮多烧一份同样的钱）；
 * ③ 只往 cwd **以下**补读被碰到的子目录，工作目录之外的路径一律不算；
 * ④ 什么都没读到 / 都给过 = 空串 —— 上层连一行提醒都不写，不造「已读取工作区约定」那种假话。
 */
export function instructionsForSession(
  sessionId: string | undefined,
  cwd: string | undefined,
  touched?: readonly string[],
): string {
  const asked = String(cwd || '').trim()
  if (!asked) return ''
  const dir = path.resolve(asked)
  const key = String(sessionId || '') || `cwd:${dir}`
  let state = sessions.get(key)
  if (!state || state.cwd !== dir) {
    state = { cwd: dir, sent: new Set<string>(), scanned: new Set<string>(), budgetNote: '' }
    sessions.set(key, state)
  }
  const st = state
  const parts: string[] = []
  const take = (files: InstructionFileOutcome[], note?: string | null) => {
    for (const f of files) {
      if (!f.loaded || !f.rendered || !f.digest || st.sent.has(f.digest)) continue
      parts.push(f.rendered)
      st.sent.add(f.digest)
    }
    if (note && !st.budgetNote) st.budgetNote = note
  }

  // 1) 整条链（项目根 → cwd）+ 全局那一格
  const chainRow = cachedScan(`chain:${dir}`, () => discoverDirs(projectChain(dir), true))
  take(chainRow.files, chainRow.budgetNote)

  // 2) 本轮真被碰到的那些子目录（每个目录各扫一次，扫过就记住）
  for (const d of descendantDirs(dir, touched || [], st.scanned)) {
    st.scanned.add(d)
    take(cachedScan(`dir:${d}`, () => discoverDirs([d])).files)
  }

  if (!parts.length) return ''
  const note = st.budgetNote
  st.budgetNote = '' // 预算那句只跟第一帧说一次，之后每轮重说就是噪音
  return renderInstructionsFrame(parts.join('\n\n'), note || null)
}

function cachedScan(key: string, build: () => { files: InstructionFileOutcome[]; budgetNote: string | null }): CacheRow {
  const now = Date.now()
  const hit = cache.get(key)
  if (hit && now - hit.at < CACHE_MS) return hit
  const r = build()
  const row: CacheRow = { at: now, files: r.files, budgetNote: r.budgetNote }
  cache.set(key, row)
  return row
}

/** cwd 以下、这些文件所在目录之间的那几层（DSH 的 descendantDirsBetween 同一件事） */
function descendantDirs(cwd: string, touched: readonly string[], already: Set<string>): string[] {
  const base = path.resolve(cwd)
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of touched) {
    const p = String(raw || '').trim()
    if (!p) continue
    const abs = path.resolve(path.isAbsolute(p) ? p : path.join(base, p))
    if (!abs.startsWith(base + path.sep)) continue // 工作目录之外不算「碰到了下面的子目录」
    const chain: string[] = []
    let d = path.dirname(abs)
    while (d.startsWith(base + path.sep)) {
      chain.unshift(d)
      const up = path.dirname(d)
      if (!up || up === d) break
      d = up
    }
    for (const one of chain) {
      if (already.has(one) || seen.has(one)) continue
      seen.add(one)
      out.push(one)
    }
  }
  return out
}

/** 读数（界面与排查用：这份工作目录里读到了哪几份、谁被丢掉、谁被裁过） */
export function inspectWorkspaceInstructions(cwd: string | undefined) {
  const dir = String(cwd || '').trim()
  if (!dir) return { cwd: '', projectDirs: [] as string[], globalDir: null, files: [] as InstructionFileOutcome[], text: '', bytes: 0, loadedCount: 0, budgetNote: null }
  const r = discoverDirs(projectChain(dir), true)
  return {
    cwd: dir,
    projectDirs: projectChain(dir),
    globalDir: globalDirExists() ? GLOBAL_INSTRUCTIONS_DIR : null,
    files: r.files,
    text: r.text,
    bytes: r.bytes,
    loadedCount: r.loadedCount,
    budgetNote: r.budgetNote,
  }
}
