/**
 * line-diff.ts — 一次写盘改了几行（`+N −M` 的那个 N/M）
 * ============================================================================
 * 为什么要有这一份：dsh 的工具行右边那对 `+12 −3` 是**测出来的**（call-time presenter 手里
 * 同时有 before-image 与 after-image）。本仓此前完全没有这个测量 —— `write`/`edit` 只回
 * 「N bytes」与「替换了 K 处」，于是用户看完一行「已写入 config.ts」仍然不知道这次动了多少东西，
 * 而「动了多少」恰恰是决定要不要展开看的那个数。
 *
 * 三条判据（都有反向例在锁里）：
 *  1. **行尾与末行换行不参与计数** —— CRLF 归一后再比，否则整份被换行风格重写会报出
 *     「全文件都改了」（本仓踩过：`* text=auto eol=lf` 与活盘 CRLF 的那次假 diff）。
 *  2. **新建文件（没有 before-image）只算增** —— 拿空串当旧内容会把「旧文件是空的」
 *     与「这文件本来不存在」混成同一句话（dsh 那边同理：`oldText: null` 表示新建与覆盖）。
 *  3. **规模封顶时宁可说不知道** —— 巨型文件上跑 LCS 会吃掉主线程；超限就退回
 *     「公共前后缀之外全算增删」这个**上界**并标记 `approx`，界面上那对数字要带上约等于，
 *     而不是安静地给一个看起来精确的错数。
 *
 * 纯 TS、零 I/O → 浏览器、后端与 vitest 三处共用。
 */

/**
 * 2026-10-15 对标补的第二格（取证 §2「我们有数字、没有正文」那一行）：对面那台
 * `createStaticFileMutationDiff` 是**一次算完**计数与 unified 正文的。计数与正文分两趟算，
 * 迟早一处说 `+12` 而另一处贴出一份 `-13` 的补丁 —— 所以这里只有一趟走位（`walkOps`），
 * `countLineChanges` 改成它的**去正文投影**，两个入口不可能各说一套。
 */

/** 行变更计数；`approx` = 这是规模封顶后的上界，不是逐行核对的结果 */
export interface LineChange {
  added: number
  removed: number
  approx?: boolean
}

/** 文本 Diff 拿不到的两种原因（字符串逐字照抄对面，界面按它各说一句人话） */
export type DiffUnavailableReason = 'input_too_large' | 'before_unavailable'

/** 计数 + 同一趟走出来的 unified 正文；`unavailableReason` 非空时 `patch` 恒为空串 */
export interface MeasuredLineChange extends LineChange {
  /** `@@` 块 + `+`/`-`/上下文行；没有正文就是空串（不写 null 让渲染侧猜两种「没有」） */
  patch: string
  unavailableReason: DiffUnavailableReason | null
}

/**
 * 内核从工具结果往记录上**搬运**的那一格：两格新信息都是可选的 ——
 * 工具没给（外层镜像、旧记录）就不写，写了就必须与那两个数同进退。
 */
export interface CarriedLineDiff extends LineChange {
  patch?: string
  unavailableReason?: DiffUnavailableReason | null
}

/** LCS 的预算上限（行数乘积）。超过就退化成前后缀法。 */
const LCS_BUDGET = 4_000_000

/** 对面的 `MAX_STATIC_DIFF_INPUT_CHARACTERS = 4 MiB`：改前+改后字符数超过就不做正文，并说原因 */
const MAX_DIFF_INPUT_CHARACTERS = 4 * 1024 * 1024

/** 对面的 `CONTEXT_LINES = 1`：compact 那一档上下文只带一行 */
const DIFF_CONTEXT_LINES = 1

/** 一趟走位出来的行级操作；`i`/`j` 是这一行在改前/改后文件里的 0 基行号（块头用它算起点） */
type LineOp = { kind: 'ctx' | 'del' | 'ins'; i: number; j: number; text: string }

/**
 * 归一 + 切行。
 * `\r\n` → `\n`；末尾那一个空行不算一行（`a\n` 是一行而不是两行）；
 * 空串与「只有一行空白」都不算行。
 */
function lines(text: string | null | undefined): string[] {
  if (text === null || text === undefined) return []
  const s = String(text).replace(/\r\n/g, '\n')
  if (s === '') return []
  const arr = s.split('\n')
  if (arr.length > 1 && arr[arr.length - 1] === '') arr.pop()
  return arr
}

/** 从头/从尾各削掉相同的那一段；剩下的才是真正需要逐行比对的中间区 */
function trimCommon(a: string[], b: string[]): { pre: number; aMid: string[]; bMid: string[] } {
  let pre = 0
  const n = Math.min(a.length, b.length)
  while (pre < n && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < n - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  return { pre, aMid: a.slice(pre, a.length - suf), bMid: b.slice(pre, b.length - suf) }
}

/**
 * 滚动数组 DP + 沿方向表走回 (0,0)：走位给出的**就是**那份 LCS，所以行级操作与增删行数
 * 是同一个结果的两种读法。方向表是 Uint8Array，最坏 LCS_BUDGET 格 = 4 MB，不是二维数字数组。
 */
function walkOps(a: string[], b: string[], offA: number, offB: number): LineOp[] {
  const cols = b.length + 1
  const dir = new Uint8Array((a.length + 1) * cols)
  const prev = new Array<number>(cols).fill(0)
  const cur = new Array<number>(cols).fill(0)
  for (let i = 1; i <= a.length; i++) {
    cur[0] = 0
    for (let j = 1; j <= b.length; j++) {
      // 平局时记「左」（= 前进序里先插后删 → 走回来就是先删后插），与 git 的 `-` 行在 `+` 行之上同序
      if (a[i - 1] === b[j - 1]) { cur[j] = prev[j - 1] + 1; dir[i * cols + j] = 0 }
      else if (prev[j] > cur[j - 1]) { cur[j] = prev[j]; dir[i * cols + j] = 1 }
      else { cur[j] = cur[j - 1]; dir[i * cols + j] = 2 }
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j]
  }
  const ops: LineOp[] = []
  let i = a.length
  let j = b.length
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) { ops.push({ kind: 'ctx', i: offA + i - 1, j: offB + j - 1, text: b[j - 1] }); i--; j-- }
    else if (j === 0 || (i > 0 && dir[i * cols + j] === 1)) { ops.push({ kind: 'del', i: offA + i - 1, j: offB + j, text: a[i - 1] }); i-- }
    else { ops.push({ kind: 'ins', i: offA + i, j: offB + j - 1, text: b[j - 1] }); j-- }
  }
  ops.reverse()
  return ops
}

/** 预算外那一档：中间区全算删、再全算增 —— 合法但**不最小**的补丁，跟着 `approx` 一起说实话 */
function coarseOps(a: string[], b: string[], off: number): LineOp[] {
  const dels = a.map((text, k): LineOp => ({ kind: 'del', i: off + k, j: off, text }))
  const ins = b.map((text, k): LineOp => ({ kind: 'ins', i: off + a.length, j: off + k, text }))
  return [...dels, ...ins]
}

/** 中间区两端各补一行真上下文（再远的上下文永远不会被保留，多摆只是白占一次分配） */
function wrapContext(mid: LineOp[], a: string[], pre: number, aMidLen: number, bMidLen: number): LineOp[] {
  const out: LineOp[] = []
  for (let k = Math.max(0, pre - DIFF_CONTEXT_LINES); k < pre; k++) out.push({ kind: 'ctx', i: k, j: k, text: a[k] })
  out.push(...mid)
  const sufLen = a.length - pre - aMidLen
  for (let k = 0; k < DIFF_CONTEXT_LINES && k < sufLen; k++) out.push({ kind: 'ctx', i: pre + aMidLen + k, j: pre + bMidLen + k, text: a[pre + aMidLen + k] })
  return out
}

/** 两侧都补上下文：一趟给改动行**上面**的那几行，一趟给**下面**的（只补一侧就不是 unified 了） */
function markContext(ops: LineOp[]): boolean[] {
  const keep = new Array<boolean>(ops.length).fill(false)
  let after = 0
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].kind === 'ctx') {
      if (after > 0) { keep[k] = true; after-- }
    } else {
      keep[k] = true
      after = DIFF_CONTEXT_LINES
    }
  }
  let before = 0
  for (let k = ops.length - 1; k >= 0; k--) {
    if (ops[k].kind === 'ctx') {
      if (before > 0) { keep[k] = true; before-- }
    } else {
      before = DIFF_CONTEXT_LINES
    }
  }
  return keep
}

/** 保留下来的行切成 `@@` 块；一块都不剩（没有改动）就返回空串而不是一个空块 */
function renderPatch(ops: LineOp[], endsWithNewline: boolean): string {
  const keep = markContext(ops)
  const out: string[] = []
  let k = 0
  while (k < ops.length) {
    if (!keep[k]) { k++; continue }
    let end = k
    while (end + 1 < ops.length && keep[end + 1]) end++
    let oldCount = 0
    let newCount = 0
    for (let x = k; x <= end; x++) {
      if (ops[x].kind !== 'ins') oldCount++
      if (ops[x].kind !== 'del') newCount++
    }
    out.push(`@@ -${ops[k].i + 1},${oldCount} +${ops[k].j + 1},${newCount} @@`)
    for (let x = k; x <= end; x++) out.push((ops[x].kind === 'ctx' ? ' ' : ops[x].kind === 'ins' ? '+' : '-') + ops[x].text)
    k = end + 1
  }
  if (!out.length) return ''
  return out.join('\n') + (endsWithNewline ? '\n' : '')
}

/**
 * 数一次写入改了几行，**并**给出同一趟算出来的 unified 正文。
 * @param before 改前的全文；`null` = 没有旧像（新建，或拿不到旧内容）→ 只有增，正文给不出
 * @param after  改后的全文
 */
export function measureLineChanges(before: string | null | undefined, after: string | null | undefined): MeasuredLineChange {
  const afterText = after === null || after === undefined ? '' : String(after)
  const b = lines(afterText)
  // 没有 before-image ⇒ 既说不出删了几行，也贴不出正文（这是**对面给 before_unavailable 的那一档**）
  if (before === null || before === undefined) return { added: b.length, removed: 0, patch: '', unavailableReason: 'before_unavailable' }
  const beforeText = String(before)
  const a = lines(beforeText)
  const { pre, aMid, bMid } = trimCommon(a, b)
  if (aMid.length === 0 && bMid.length === 0) return { added: 0, removed: 0, patch: '', unavailableReason: null }
  if (beforeText.length + afterText.length > MAX_DIFF_INPUT_CHARACTERS) {
    // 整趟都不做：计数退回「前后缀之外全算增删」的上界，正文宁可不给也要说出为什么
    return { added: bMid.length, removed: aMid.length, approx: true, patch: '', unavailableReason: 'input_too_large' }
  }
  const exact = aMid.length * bMid.length <= LCS_BUDGET
  const ops = wrapContext(exact ? walkOps(aMid, bMid, pre, pre) : coarseOps(aMid, bMid, pre), a, pre, aMid.length, bMid.length)
  let added = 0
  let removed = 0
  for (const op of ops) {
    if (op.kind === 'ins') added++
    else if (op.kind === 'del') removed++
  }
  return {
    added,
    removed,
    ...(exact ? {} : { approx: true }),
    patch: renderPatch(ops, afterText.endsWith('\n')),
    unavailableReason: null,
  }
}

/**
 * 数一次写入改了几行（`measureLineChanges` 的去正文投影 —— 算法只有一趟，这里只少拿一格）。
 * @param before 改前的全文；`null` = 没有旧像（新建，或拿不到旧内容）
 * @param after  改后的全文
 */
export function countLineChanges(before: string | null | undefined, after: string | null | undefined): LineChange {
  const m = measureLineChanges(before, after)
  const c: LineChange = { added: m.added, removed: m.removed }
  if (m.approx === true) c.approx = true
  return c
}

/**
 * 那一对的显示文本（dsh 的形状：`+12` 与 `−3` 各一个 span，零的那边不写）。
 * @returns 空串 = 这次写入一行都没改（不摆「+0 −0」冒充测过了）
 */
export function formatLineChange(c: LineChange | null | undefined): string {
  if (!c) return ''
  const bits: string[] = []
  if (c.added > 0) bits.push(`+${c.added}`)
  if (c.removed > 0) bits.push(`−${c.removed}`)
  if (!bits.length) return ''
  return bits.join(' ') + (c.approx ? '（上界）' : '')
}
