/**
 * kb-table.ts — GFM 表格「第几张表第几行第几列」与「把那一格改成这个字」（P2）。
 * 阅读态点的是渲染后的 <td>，落笔要落回原文那一行那一格；让板块自己数「我这是第三张表」就是第二份定位判据，数错就改到别的表上。
 * 三条约定：① 只认「表头 + 分隔行(`|---|:-:|`) + 数据行」，代码围栏里不算（共用 kb-outline 的 isFenceLine，两套围栏判据早晚一边松一边紧）；
 * ② 写回只动那一格（分隔行 / 别的列 / 行首尾竖线原样，宽度尽量保住），表格散架比改不动坏得多；③ 越界与认不出一律拒并说原因，不就近夹格子。
 * 行内转义：写入把裸 `|` 转 `\|`，读出反过来；刻意不处理 HTML 实体与 `\n`（前者交渲染器，后者本就不是换行）。
 */
import { isFenceLine } from './kb-outline.ts'
/** 一格的位置：`table` 是第几张表（0 基，按 `findTables` 扫出来的顺序），`row` 0 = 表头行，`col` 0 基 */
export interface KbTableCell { table: number; row: number; col: number }

/** 一张表：原文里的行区间 + 每格的**原文**（未剥转义，写回时要用） */
export interface KbTable {
  /** 表头行在整篇里的行号（0 基，与 `splitFrontmatter().bodyStartLine` 同一坐标系） */
  line: number
  /** 最后一行的行号（含） */
  endLine: number
  /** 第 0 项是表头；分隔行不在里面（它不是数据，也不许被编辑） */
  rows: string[][]
  /** 每行自己的首尾竖线形状：数据行可以与表头行不同（GFM 允许），写回时按行原样回去 */
  shapes: Array<{ lead: boolean; trail: boolean }>
  /** 每列在原表里占的字符宽（含两侧空格），用于写回时保住对齐 */
  widths: number[]
}


export function normLines(text: string): string[] {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
}

/** 剥掉转义的竖线之后才分列（`\|` 是内容不是分隔符） */
export function splitCells(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let esc = false
  for (const ch of line) {
    if (esc) { cur += ch; esc = false; continue }
    if (ch === '\\') { cur += ch; esc = true; continue }
    if (ch === '|') { out.push(cur); cur = ''; continue }
    cur += ch
  }
  out.push(cur)
  return out
}

interface RowShape { cells: string[]; lead: boolean; trail: boolean }

/** 认一行是不是表格行：剥掉首尾可选竖线后至少有一格（GFM 的「一行一个字」的表也算表） */
function asRow(line: string): RowShape | null {
  const s = String(line ?? '')
  if (!s.trim()) return null
  // 缩进超过 3 格是代码块，不是表格（CommonMark 的 4 空格规则）
  if (/^ {4,}/.test(s)) return null
  let body = s
  const lead = body.startsWith('|') || body.startsWith(' |') || body.startsWith('\t|')
  if (lead) body = body.replace(/^[ \t]*\|/, '')
  const trail = /\|[ \t]*$/.test(body) && body.trim() !== '' && !/^\|[ \t]*$/.test(body)
  if (trail) body = body.replace(/\|[ \t]*$/, '')
  const cells = splitCells(body)
  if (!cells.length) return null
  if (!lead && !trail && cells.length === 1 && !cells[0].includes('|')) {
    // 一根竖线都没有的单格行不能独自成表（那只是一个普通段落行）
    return null
  }
  return { cells, lead, trail }
}

/** 分隔行：每格都是 `:?-{1,}:?`（允许空格与制表符填充） */
function isDelimiter(line: string, want: number): boolean {
  const r = asRow(line)
  if (!r) return false
  if (r.cells.length !== want) return false
  return r.cells.every((c) => /^ *:?-+:? *$/.test(c) && c.includes('-'))
}

/**
 * 扫出所有表（按出现顺序）。`fromLine` = 正文从整篇的第几行开始（取
 * `splitFrontmatter().bodyStartLine` 那一份，不在这里再数一遍闭合线）；传了它，头部那一截绝不参与
 * 识别 —— 否则头部里一行「长得像表格」会让下面所有表的序号整体后移，改第一格改到第二张表上
 * （序号错位是这一族最难查的错）。围栏状态仍从第 0 行起跟：只从 fromLine 才开始看围栏，
 * 会让「头部里开了个 ```」把整篇正文骗成"在围栏里"，一张真表格都不认。
 */
export function findTables(text: string, fromLine = 0): KbTable[] {
  const lines = normLines(text)
  const out: KbTable[] = []
  const start = Math.max(0, fromLine)
  let fence = false
  for (let i = 0; i < lines.length - 1; i++) {
    const raw = lines[i] ?? ''
    if (isFenceLine(raw)) { fence = !fence; continue }
    if (fence || i < start) continue
    const head = asRow(raw)
    if (!head) continue
    if (!isDelimiter(lines[i + 1] ?? '', head.cells.length)) continue
    const rows: string[][] = [head.cells]
    const shapes = [{ lead: head.lead, trail: head.trail }]
    let j = i + 2
    for (; j < lines.length; j++) {
      if (isFenceLine(lines[j] ?? '')) break
      const r = asRow(lines[j] ?? '')
      if (!r) break
      // 列数不同也收（GFM 会补空格），但宽度表以本表已有的列为准
      rows.push(r.cells)
      shapes.push({ lead: r.lead, trail: r.trail })
    }
    const cols = Math.max(...rows.map((r) => r.length))
    const widths: number[] = []
    for (let c = 0; c < cols; c++) {
      // 每列宽 = 分隔行里那一格的原文长度（它最接近"作者想让这列多宽"）
      const d = splitCells(stripOuterPipes(lines[i + 1] ?? ''))[c]
      widths.push((d ?? '').length)
    }
    out.push({
      line: i,
      endLine: Math.max(i, j - 1),
      rows,
      shapes,
      widths,
    })
    i = j - 1
  }
  return out
}

/** 只给宽度表用：分隔行的首尾竖线不是信息，列宽才是 */
export function stripOuterPipes(line: string): string {
  return String(line ?? '').replace(/^[ \t]*\|/, '').replace(/\|[ \t]*$/, '')
}

/** 一格的原文 → 给人编辑的字（剥掉 `\|` 的转义、去掉首尾空白） */
export function cellText(raw: string): string {
  return String(raw ?? '').replace(/\\\|/g, '|').trim()
}

/** 读一格（越界回 null，调用方负责说一句人话；不"就近取最近的一格"） */
export function readCell(text: string, at: KbTableCell, fromLine = 0): string | null {
  const t = findTables(text, fromLine)[at.table]
  if (!t) return null
  const row = t.rows[at.row]
  if (!row) return null
  const cell = row[at.col]
  return cell === undefined ? null : cellText(cell)
}

/**
 * 给人看的字 → 原文那一格：裸竖线转义、换行折成空格、宽度不低于原列宽，且左右各至少一格空格。
 * 那两格空格不是美观洁癖：写成 `|窗口=10|` 语法照样对，但下一次人读原文、看 diff 都要多认一眼
 * 哪里是内容哪里是分隔符（GFM 对格内空格不敏感，所以这纯粹是可读性，不改语义）。
 * 刻意**不**顺手转义反斜杠：原文里 `C:\path` 本来就是字面量，转一遍就变成 `C:\\path`，
 * 屏幕上的字与文件里的字从此分家（那才是真的对不上）。
 */
function encodeCell(value: string, want: number): string {
  const safe = String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim()
  const target = Math.max(want, safe.length + 2)
  const pad = target - safe.length
  const left = Math.floor(pad / 2)
  return ' '.repeat(left) + safe + ' '.repeat(pad - left)
}

/** 某一行的行号：表头在 line，之后每行往后两格起算（中间那一行是分隔行，不是数据） */
function rowLine(t: KbTable, row: number): number {
  return row === 0 ? t.line : t.line + row + 1
}

/**
 * 写一格，返回**新的整篇文本**（越界 / 认不出 → null，调用方说一句人话，不改原文）。
 * 分隔行不参与编辑（它说的是对齐不是数据）；表头行可以改（Obsidian 也允许）。
 * 比表头短的那一行先补空格格再写：渲染时 markdown-it 本来就把它补成一样宽，不补的话
 * 「屏幕上看得见的那一格」在原文里没有位置，点它就得到"改不动" —— 那又是一次界面撒谎。
 */
export function writeCell(text: string, at: KbTableCell, value: string, fromLine = 0): string | null {
  const t = findTables(text, fromLine)[at.table]
  if (!t) return null
  const header = t.rows[0] ?? []
  const row = t.rows[at.row]
  if (!row || at.col < 0 || at.col >= header.length) return null
  const cells = row.slice()
  while (cells.length < header.length) cells.push(' ')
  const old = cells[at.col] ?? ''
  // 一个字没改就原样交回：补空格的位置会随原格宽度重排，"点开又按 Enter"因此会产出一份
  // 只差空白的改写 —— 界面上那就是一句假的「有未保存的修改」。
  if (cellText(old) === cellText(value)) return text
  cells[at.col] = encodeCell(value, Math.max(old.length, t.widths[at.col] ?? 0))
  const shape = t.shapes[at.row] ?? { lead: true, trail: true }
  let line = cells.join('|')
  if (shape.lead) line = `| ${line}`
  if (shape.trail) line = `${line} |`
  // 原行没有首尾竖线时补上：这一行本来就在表里，不补的话下一轮它不再被认成表格行 = 表格"凭空散架"
  if (!shape.lead && !shape.trail) line = `| ${line} |`
  const out = normLines(text)
  out[rowLine(t, at.row)] = line
  return out.join(/\r\n/.test(String(text ?? '')) ? '\r\n' : '\n')
}

/** 渲染层与这里共用的那一格地址（写在 td 的 data 上，见 lib/markdown.ts 的表格渲染） */
export function cellAddr(at: KbTableCell): string {
  return `${at.table}:${at.row}:${at.col}`
}

/** 解析 data 上的地址；坏值一律回 null（坏值 = 不接这一格，而不是猜一个格子） */
export function parseCellAddr(s: string): KbTableCell | null {
  const m = /^(\d+):(\d+):(\d+)$/.exec(String(s ?? ''))
  if (!m) return null
  return { table: Number(m[1]), row: Number(m[2]), col: Number(m[3]) }
}
