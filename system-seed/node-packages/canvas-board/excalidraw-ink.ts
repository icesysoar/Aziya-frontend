/**
 * node-packages/canvas-board/excalidraw-ink.ts —— 把 Excalidraw 那份画布数据解回"我们的笔迹"
 *
 * 为什么在这儿自己写一份解压：仓里没有 `lz-string` 这个依赖（`package.json` 与 `node_modules`
 * 两处都核过），而那份文件的画布块是 `compressed-json` = LZString 压过的 base64；
 * **只移植解压一侧**（我们只读不写，不做反向导出）。
 * 判据的来处是盘上那份真实现，不是记忆里的那份：obsidian-excalidraw-plugin/main.js 里
 * 按大括号配平取出的 `_decompress:function(t,i,n)` 与 `_compress:function(e,t,i)`，
 * 两者唯一的外部引用是 `String.fromCharCode`。取法与逐条实测读数写在 `.aziya/tasks/.md`。
 */

import { smoothStrokePath } from '../../src/node-canvas-core.ts'

const LZ_KEY_BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/='
/** base64 那一档每格 6 位 ⇒ 位读取器的初值；UTF16/URI 那些档我们不用，也就不搬 */
const LZ_RESET_BASE64 = 32

/**
 * LZString.decompressFromBase64 的等价实现（读的是真库产物，测试里那条已知答案夹具
 * 就是用真库的 compress 编出来的 —— 自己编再自己解是循环自证，量不出格式对不对）。
 * 解不出来回 null（空流是 `''`，与"根本没数据"分开）。
 */
export function lzDecompressFromBase64(b64: string): string | null {
  const input = String(b64 || '').replace(/\s+/g, '')
  if (!input) return null
  const at = (i: number): number => LZ_KEY_BASE64.indexOf(input.charAt(i))
  let val = at(0)
  let position = LZ_RESET_BASE64
  let index = 1
  const readBits = (count: number): number => {
    let bits = 0
    const maxPower = 2 ** count
    let power = 1
    while (power !== maxPower) {
      const bit = val & position
      position >>= 1
      if (position === 0) { position = LZ_RESET_BASE64; val = at(index++) }
      bits |= (bit > 0 ? 1 : 0) * power
      power <<= 1
    }
    return bits
  }
  // 0..2 三格是占位（真实现里 h[a]=a 存的是数字）：这三枚码在 switch 里全被当控制码吃掉，
  // 永远走不到 `dict[code]` 那一读 ⇒ 存空串与存数字等价，写空串更好读。
  const dict: string[] = ['', '', '']
  const first = readBits(2)
  let entry: string
  if (first === 0) entry = String.fromCharCode(readBits(8))
  else if (first === 1) entry = String.fromCharCode(readBits(16))
  else return ''
  dict[3] = entry
  const out: string[] = [entry]
  let dictSize = 4
  let numBits = 3
  let enlargeIn = 4
  for (;;) {
    if (index > input.length) return ''
    let code = readBits(numBits)
    let g: string
    if (code === 0) {
      dict[dictSize++] = String.fromCharCode(readBits(8))
      code = dictSize - 1
      enlargeIn--
    } else if (code === 1) {
      dict[dictSize++] = String.fromCharCode(readBits(16))
      code = dictSize - 1
      enlargeIn--
    } else if (code === 2) {
      return out.join('')
    }
    if (enlargeIn === 0) { enlargeIn = 2 ** numBits; numBits++ }
    g = dict[code] || ''
    if (!g) {
      if (code !== dictSize) return null
      g = entry + entry.charAt(0)
    }
    out.push(g)
    dict[dictSize++] = entry + g.charAt(0)
    entry = g
    enlargeIn--
    if (enlargeIn === 0) { enlargeIn = 2 ** numBits; numBits++ }
  }
}

/**
 * 颜色那一格只认 `#` 打头的十六进制（他那份也写 `rgb(...)`、也写 CSS 变量名）。
 * 认不出就交空串，**不猜一个色**：渲染层拿到空串退回 `currentColor`（跟着卡片前景走），
 * 这比把 `--excalidraw-color` 这类字样直接塞进 `stroke` 诚实 —— 那是个没人定义的变量，屏上会折成黑。
 * 判据不用正则写：`#` + 3..8 位十六进制，逐字核过就够，读的人也少一层翻译。
 */
function inkColor(v: unknown): string {
  const s = String(v ?? '')
  if (s[0] !== '#' || s.length < 4 || s.length > 9) return ''
  const hex = '0123456789abcdef'
  for (const ch of s.slice(1).toLowerCase()) if (!hex.includes(ch)) return ''
  return s
}

/** 一份 .excalidraw(.md) 里我们画得出的东西；skipped/problems 是"没画全"的说明，不是错误码 */
export type ExcalidrawInk = {
  strokes: Array<{ points: Array<[number, number]>, x: number, y: number, strokeWidth: number, strokeColor: string }>
  texts: Array<{ text: string, x: number, y: number }>
  skipped: string[]
  problems: string[]
}

const EMPTY_INK: ExcalidrawInk = { strokes: [], texts: [], skipped: [], problems: [] }
const BLOCK_RE = /```(compressed-json|json)\r?\n([\s\S]*?)```/i

/** 从那份文件里取 `## Drawing` 之后那个围栏块并解成 elements（两型：压过的与不压的） */
export function excalidrawInk(raw: string): ExcalidrawInk {
  const s = String(raw || '')
  const m = BLOCK_RE.exec(s)
  if (!m) return { ...EMPTY_INK, problems: ['这份文件里没有 Drawing 那一块'] }
  const body = String(m[2] || '').trim()
  let json = ''
  if (m[1].toLowerCase() === 'compressed-json') {
    const decoded = lzDecompressFromBase64(body)
    if (decoded === null) return { ...EMPTY_INK, problems: ['那段压缩数据解不开'] }
    json = decoded
  } else {
    json = body
  }
  let doc: unknown
  try { doc = JSON.parse(json) } catch (e) {
    return { ...EMPTY_INK, problems: [`画布数据不是合法 JSON：${String((e as Error)?.message || e).slice(0, 80)}`] }
  }
  const elements = (doc as { elements?: unknown })?.elements
  if (!Array.isArray(elements)) return { ...EMPTY_INK, problems: ['这份文件里没有 elements 数组'] }
  const ink: ExcalidrawInk = { strokes: [], texts: [], skipped: [], problems: [] }
  const counts = new Map<string, number>()
  for (const item of elements) {
    const el = item as Record<string, unknown>
    const type = String(el.type || '')
    const num = (v: unknown, d = 0): number => (Number.isFinite(Number(v)) ? Number(v) : d)
    if (type === 'freedraw') {
      const pts = Array.isArray(el.points) ? el.points : []
      const points = pts
        .filter((p) => Array.isArray(p) && p.length >= 2)
        .map((p) => [num((p as unknown[])[0]), num((p as unknown[])[1])] as [number, number])
      // 少于两点不成一笔（与白板自己那条 `makeStrokeNode` 同口径：单点不画）
      if (points.length < 2) { counts.set('freedraw（不足两点）', (counts.get('freedraw（不足两点）') || 0) + 1); continue }
      ink.strokes.push({
        points,
        x: num(el.x),
        y: num(el.y),
        strokeWidth: Math.max(1, num(el.strokeWidth, 2)),
        strokeColor: inkColor(el.strokeColor),
      })
    } else if (type === 'text') {
      const text = String(el.text ?? '').trim()
      if (!text) { counts.set('text（空）', (counts.get('text（空）') || 0) + 1); continue }
      ink.texts.push({ text, x: num(el.x), y: num(el.y) })
    } else {
      counts.set(type || '（没写 type）', (counts.get(type || '（没写 type）') || 0) + 1)
    }
  }
  // 认不出的那些**如实报数**，不装作画全了（宪法 §1.6）
  ink.skipped = [...counts.entries()].map(([k, v]) => `${k} ×${v}`)
  return ink
}

/**
 * 那份画板折成卡上那张 SVG 预览（只画**笔迹**）。
 *
 * 文字元素为什么不进这张图：一枚 `<text>` 要摆对位置就得知道它的宽与高，而那一格在他文件里是
 * Excalidraw 用字体**量**出来的 —— 我们没有那把尺，拿"字数 × 字号"估一个框就是把猜的东西画成读数（§1.6）。
 * 那几行字照旧列在图下面（`excalidrawTextLines`：DOM 自己换行、跟着皮肤走），一件内容都不少。
 *
 * `viewBox` = 所有笔迹点的世界坐标（每点 + 所属那颗的 x/y）外接框，四周留最粗那一笔的一半 + 4，
 * 免得边缘被裁；`paths` 里的 `d` 已经是世界坐标 ⇒ 渲染层只挂 `viewBox`，不再逐条 translate。
 * 一条都画不出 ⇒ `drawn: false` 并把 problems/skipped 原样交出去（不许一片空白冒充"这份没画东西"）。
 */
export type ExcalidrawInkPreview = {
  viewBox: string
  paths: Array<{ d: string, stroke: string, width: number }>
  skipped: string[]
  problems: string[]
  drawn: boolean
}

export function excalidrawInkPreview(raw: string | undefined | null): ExcalidrawInkPreview {
  const ink = excalidrawInk(String(raw ?? ''))
  const paths = ink.strokes
    .map((st) => ({
      d: smoothStrokePath(st.points.map((p) => [st.x + p[0], st.y + p[1]])),
      stroke: st.strokeColor,
      width: st.strokeWidth,
    }))
    .filter((p) => p.d !== '')
  if (!paths.length) return { viewBox: '0 0 1 1', paths: [], skipped: ink.skipped, problems: ink.problems, drawn: false }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const st of ink.strokes) {
    for (const p of st.points) {
      const x = st.x + p[0]
      const y = st.y + p[1]
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  }
  const pad = Math.max(...ink.strokes.map((s) => s.strokeWidth)) / 2 + 4
  // 一条直线上的笔迹（宽或高为 0）也有可数的框：pad ≥ 4.5 保证了这一格 ≥ 9，不必再夹一次
  const w = maxX - minX + pad * 2
  const h = maxY - minY + pad * 2
  return { viewBox: `${minX - pad} ${minY - pad} ${w} ${h}`, paths, skipped: ink.skipped, problems: ink.problems, drawn: true }
}
