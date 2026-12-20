/**
 * lib/kb-merge.ts — 行级**三方合并**（Obsidian 撞见「盘上被人改了」时做的那件事）。
 *
 * 参照物现读（知识库 `22-编辑与阅读面.md` §5）：`loadFileInternal` 发现盘上不是我们上次存的那一份时，
 * 既不覆盖也不拒，而是 `data = merge(lastSavedData, getViewData(), disk)`（diff-match-patch 那一路），
 * 合并完 `new Notice(msgFileChanged)` 提醒一句「这篇被外部改过」—— 两条改动都留住。
 *
 * 本仓此前的形状：三处外部改动闸（`mock/routes-knowledge.ts`、`mock/kb-vault-write.ts`、
 * `mock/task-store.ts`）都是「挡下 + 说清」：比静默覆盖好得多，但两份文本得人自己对。
 *
 * 三条口径（判据只在这一处，上层不许各写一份）：
 *  ① **只认整行**，不做字内合并。粒度粗的后果一律偏保守 —— 判不准就算冲突，
 *     而冲突的去向是今天那条「挡下并说清」，不会把任何一边的字静默洗掉；
 *  ② 两边的改动区在 base 轴上**有任何重叠**就算冲突，唯一放过的是「两边把同一段 base 换成
 *     逐字相同的几行」（那是同一次改动被做了两遍，不是两处冲突）；
 *  ③ 任一份超过 MAX_LINES，或某段改动的 LCS 格子数超过 LCS_CELL_CAP ⇒ 不硬算：
 *     该段按「整段被替换」处理（重叠即冲突）。**算不准就说算不准**（宪法 §1.6）。
 *
 * ⚠ 改动区是**逐行 LCS 对齐**算出来的。试过锚点（patience）那一族：文档里空行与 `---` 出现多次，
 *   当不了锚 ⇒ 尾部那一大段被并成「一次改动」，于是「我改正文 + 外部改头部」两格重叠、
 *   本该合得出来的反而报冲突（锁 `kb-conflict-gate.test.ts` ⑥ 组当场抓到这一条）。
 *
 * 纯函数、零 I/O、同步、不引第三方 diff 库（本仓不为这一格再拖一枚依赖）。
 */

export type MergeConflict = { base: string[]; mine: string[]; theirs: string[] }
export type Merge3Result =
  | { ok: true; text: string; changed: number }
  | { ok: false; reason: 'conflict' | 'too_big'; conflicts: MergeConflict[] }

/** base 里被换掉的那一段 [bStart,bEnd) ⇒ other 里换上的那几行 */
type Hunk = { bStart: number; bEnd: number; lines: string[] }

const MAX_LINES = 20000
/** 一次 LCS 的 DP 格子预算（Uint32 ⇒ 约 8 MB）；超了走 ③ 那条保守退路 */
const LCS_CELL_CAP = 2_000_000

function toLines(text: string): { lines: string[]; trailingNewline: boolean } {
  const s = String(text ?? '')
  const trailingNewline = s.endsWith('\n')
  const body = trailingNewline ? s.slice(0, -1) : s
  return { lines: body === '' ? [] : body.split('\n'), trailingNewline }
}
const fromLines = (lines: string[], trailingNewline: boolean): string =>
  lines.join('\n') + (trailingNewline && lines.length ? '\n' : '')

/**
 * base ⇒ other 的极小改动块（base 坐标，按出现顺序、互不重叠）。
 * 公共前后缀先削掉，中段做 LCS DP + 回溯；中段格子数超预算就交回 `null`（调用方保守处理）。
 */
function lcsHunks(base: string[], other: string[]): Hunk[] | null {
  let lo = 0
  while (lo < base.length && lo < other.length && base[lo] === other[lo]) lo++
  let hiB = base.length, hiO = other.length
  while (hiB > lo && hiO > lo && base[hiB - 1] === other[hiO - 1]) { hiB--; hiO-- }
  const a = base.slice(lo, hiB)
  const b = other.slice(lo, hiO)
  const n = a.length, m = b.length
  if (n === 0 && m === 0) return []
  if (n === 0) return [{ bStart: lo, bEnd: lo, lines: b }]
  if (m === 0) return [{ bStart: lo, bEnd: hiB, lines: [] }]
  if (n * m > LCS_CELL_CAP) return null

  const stride = m + 1
  const dp = new Uint32Array((n + 1) * stride)
  for (let i = n - 1; i >= 0; i--) {
    const row = i * stride, next = row + stride
    for (let j = m - 1; j >= 0; j--) {
      dp[row + j] = a[i] === b[j] ? dp[next + j + 1] + 1 : Math.max(dp[next + j], dp[row + j + 1])
    }
  }
  const out: Hunk[] = []
  let i = 0, j = 0
  let curB = -1
  let curLines: string[] = []
  const flush = (bEndAbs: number): void => {
    if (curB < 0) return
    out.push({ bStart: curB, bEnd: bEndAbs, lines: curLines })
    curB = -1
    curLines = []
  }
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(lo + i); i++; j++; continue }
    if (curB < 0) curB = lo + i
    const goDown = i < n && (j >= m || dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)])
    if (goDown) i++
    else { curLines.push(b[j]); j++ }
  }
  flush(lo + n)
  return out
}

/** 拿不到极小改动块（那段太大）⇒ 整段算一次改动：宁可多判冲突，也不猜哪一行是谁的 */
function hunksOf(base: string[], other: string[]): Hunk[] {
  const h = lcsHunks(base, other)
  if (h) return h
  return base.length === 0 && other.length === 0 ? [] : [{ bStart: 0, bEnd: base.length, lines: other }]
}

const sameHunk = (a: Hunk, b: Hunk): boolean =>
  a.bStart === b.bStart && a.bEnd === b.bEnd && a.lines.join('\n') === b.lines.join('\n')
const overlaps = (a: Hunk, b: Hunk): boolean => a.bStart < b.bEnd && b.bStart < a.bEnd

/**
 * 三方合并。`base` = 我们上次存的那一份，`mine` = 屏上这一份，`theirs` = 盘上此刻那一份。
 * 干净 ⇒ 交回合并后的整篇与「合了几处」；有真重叠 ⇒ 交回冲突清单（`ok:false`），
 * 上层保持「挡下并说清」，**不许静默选一边**。
 */
export function merge3(base: string, mine: string, theirs: string): Merge3Result {
  const B = toLines(base), M = toLines(mine), T = toLines(theirs)
  if (B.lines.length > MAX_LINES || M.lines.length > MAX_LINES || T.lines.length > MAX_LINES) {
    return { ok: false, reason: 'too_big', conflicts: [] }
  }
  // 参照物那三条先短路：屏上与盘上相同 ⇒ 收；盘上等于上次存的 ⇒ 也收；屏上没动 ⇒ 收盘上那份
  if (mine === theirs) return { ok: true, text: mine, changed: 0 }
  if (theirs === base) return { ok: true, text: mine, changed: 0 }
  if (mine === base) return { ok: true, text: theirs, changed: 0 }

  const hm = hunksOf(B.lines, M.lines)
  const ht = hunksOf(B.lines, T.lines)

  // 重叠检测：逐字相同的那一等价于"同一次改动做了两遍"，其余都是真冲突
  const conflicts: MergeConflict[] = []
  const dedupe = new Set<number>()
  for (const x of hm) {
    for (let j = 0; j < ht.length; j++) {
      const y = ht[j]
      if (!overlaps(x, y)) continue
      if (sameHunk(x, y)) { dedupe.add(j); continue }
      conflicts.push({ base: B.lines.slice(x.bStart, x.bEnd), mine: x.lines, theirs: y.lines })
    }
  }
  if (conflicts.length) return { ok: false, reason: 'conflict', conflicts }

  const apply = [...hm, ...ht.filter((_, j) => !dedupe.has(j))].sort((p, q) => p.bStart - q.bStart)
  const out: string[] = []
  let cursor = 0
  for (const h of apply) {
    if (h.bStart < cursor) continue // 同一处已被前一格覆盖（纯防御：两侧清单本就不重叠）
    for (; cursor < h.bStart; cursor++) out.push(B.lines[cursor])
    out.push(...h.lines)
    cursor = Math.max(cursor, h.bEnd)
  }
  for (; cursor < B.lines.length; cursor++) out.push(B.lines[cursor])
  return { ok: true, text: fromLines(out, M.trailingNewline || T.trailingNewline), changed: apply.length }
}
