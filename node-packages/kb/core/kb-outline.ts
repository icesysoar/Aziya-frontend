/**
 * lib/kb-outline.ts — 从 Markdown 正文取「大纲」（右侧栏那一格，Obsidian Outline 语义）
 * ============================================================================
 * 为什么单独一片叶子：大纲的判据同时被三处要 —— ① 右侧栏列标题；② 点一条要滚到正文里
 * 那一节；③ 将来「按小节跳转 / 引用某节」也用得上。写在 Board.vue 模板里就只有这一屏能用，
 * 而第二处（阅读器）与第三处（quick-open）迟早各写一份「怎么认标题」，那两份一定会漂。
 *
 * 三条判据边界（都是「猜错比不猜坏得多」那一类）：
 *  · **代码块里的 `#` 不是标题** —— 逐行扫时必须跟着 ``` / ~~~ 的开合走，否则一篇带脚本示例的
 *    档会在大纲里长出一排按不到的条目（点了滚不过去，因为渲染后的 DOM 里根本没有那些 h 标签）。
 *  · **`#标签` 不是标题** —— ATX 标题要求 `#` 串后面紧跟空白（CommonMark 同规则），所以
 *    `#foo` 这种行内标签行整行不收。收进来就是给反链/大纲两处制造同一个幻影。
 *  · **setext（下一行 `===` / `---`）认，但只认「上一行是一段正文」那种** —— 列表项、空行、
 *    已经是标题的行都不算段落，否则 `- 项目` + `---` 会被读成一节（markdown-it 也不那么读）。
 *
 * `seq` 是在正文里的**序号**，用来把大纲条目对回渲染后 DOM 里第几个 h1..h6。消费方别只信序号：
 * 解析器与 markdown-it 对某个边角形状不一致时，序号会指到别的标题上 —— 所以阅读器那边是
 * 「先按文字找，找不到才退回序号」，这条写在 Board 的注释里。
 */

export interface KbOutlineItem {
  /** 1..6 */
  level: number
  /** 剥掉行内记号（[[链接]] / **粗体** / `代码`）之后的标题文字 */
  text: string
  /** 在传入文本里的行号（0 基）：给「编辑态跳到那一行」用 */
  line: number
  /** 本文档内第几个标题（0 基）：给「阅读态滚到那一节」当兜底索引 */
  seq: number
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
/** 「什么算代码围栏的开关行」唯一一份：大纲解析自己用，双链改名重写也用（两份判据迟早
 *  一边认 ``` 一边不认 ~~~，那次的表现是「代码块里的示例文字被改名顺手改掉了」）。 */
export function isFenceLine(line: string): boolean {
  return FENCE.test(String(line ?? ''))
}
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/
const SETEXT_H1 = /^ {0,3}=+[ \t]*$/
const SETEXT_H2 = /^ {0,3}-+[ \t]*$/
/** 分隔线（--- / *** / ___）：它长得像 setext 的 H2 下划线，但上面没有段落时它只是条线 */
const THEMATIC = /^ {0,3}([-*_])[ \t]*(\1[ \t]*){2,}$/
/** 段落行的反面：这些都不是「能被 setext 抬起的那一段正文」 */
const NOT_PARAGRAPH = /^(\s*$| {0,3}(#{1,6}([ \t]|$)|>|[-*+][ \t]|\d+[.][ \t]))/

/** 剥行内记号，只留给人读的那串字（大纲条目标题不该是一串星号与方括号） */
export function stripInlineMarks(raw: string): string {
  let s = String(raw ?? '')
  // 图片/嵌入 ![[x]] 与 ![a](u)：标题里出现时留个名字就够（大纲是导航不是预览）
  s = s.replace(/!?\[\[([^\]|#]+)(?:[#|]([^\]]*))?\]\]/g, (_m, target: string, alias?: string) => (alias || target || '').trim())
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt: string) => (alt || '').trim())
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, (_m, text: string) => text)
  s = s.replace(/`([^`]*)`/g, (_m, code: string) => code)
  s = s.replace(/(\*\*|__)(.+?)\1/g, '$2')
  s = s.replace(/(\*|_)(.+?)\1/g, '$2')
  s = s.replace(/==(.+?)==/g, '$1')
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')
  return s.replace(/\s+/g, ' ').trim()
}

/** 代码围栏的开合（**唯一一份**判据）：给 `outlineOf` 与 `blocksOf` 共用。
 *  两处各写一遍的话，一边认 `~~~` 一边不认，同一篇的大纲与就地编辑就会互相指错行。
 *  返回值 = 新的开合状态（空串 = 不在围栏里）；闭合只认与开启同种且不短于开启长度的记号。 */
export function fenceState(line: string, open: string): string {
  const f = FENCE.exec(String(line ?? ''))
  if (!f) return open
  if (!open) return f[1][0].repeat(Math.min(3, f[1].length))
  return String(line).trim().startsWith(open) ? '' : open
}

/**
 * 正文 → 大纲。传 **body**（不含 `---` 头部）：头部里那两条 `---` 会被 setext 判据
 * 当成一个 H2，而「---」显然不是一节的名字。调用方若只有整篇原文，先过 splitFrontmatter。
 */
export function outlineOf(body: string): KbOutlineItem[] {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const out: KbOutlineItem[] = []
  let fence = ''
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const was = fence
    fence = fenceState(line, fence)
    // 开启行、闭合行、围栏内部 —— 三种都不是标题（这条 `continue` 是大纲不被脚本示例污染的那一维）
    if (fence || was) continue

    const atx = ATX.exec(line)
    if (atx && atx[2] !== undefined) {
      const text = stripInlineMarks(atx[2].replace(/[ \t]+#+[ \t]*$/, ''))
      // 收「# 」（空白后没内容）那种空标题：Obsidian 的大纲也列它，跳过反而让人以为漏认了。
      // 而 `#标签` 那种 `#` 后无空白的**不收** —— 上面的空白要求已经把行内标签挡在外面，
      // 收进来会让同一串字在大纲与标签两处各出现一次（本仓 §0 硬规则 2 的反面）。
      out.push({ level: atx[1].length, text, line: i, seq: out.length })
      continue
    }

    const isH1 = SETEXT_H1.test(line)
    const isH2 = !isH1 && SETEXT_H2.test(line)
    if (isH1 || isH2) {
      // 一条 `---` 既是 setext 的 H2 下划线也是分隔线，**分辨它的只有「上面那段是不是正文」**：
      // 上面是空行/列表/标题 ⇒ 它是条线（NOT_PARAGRAPH 挡住）。所以这里不再另开一条
      // 「像分隔线就跳过」的判据 —— 那条会把每一个 setext H2 一起杀掉（我第一版就是这么错的）。
      const prev = i > 0 ? lines[i - 1] : ''
      if (!prev || NOT_PARAGRAPH.test(prev) || THEMATIC.test(prev)) continue // 上面不是段落 ⇒ 这是条分隔线，不是标题
      const text = stripInlineMarks(prev.replace(/^ {0,3}/, ''))
      if (!text) continue
      // 上一条若是标题行（已被 ATX 分支收过），这里不能再收一次，否则一条标题在大纲里出现两遍
      if (out.length && out[out.length - 1].line === i - 1) continue
      out.push({ level: isH1 ? 1 : 2, text, line: i - 1, seq: out.length })
    }
  }
  return out
}

/**
 * 正文 → **块**（实时预览那一档切「一块一块」的单位）。
 * 为什么不是「节」：参照物露语法的范围是光标所在那**一个块**，按节切会把整节的标题、列表、
 * 表格、代码全拉回裸 Markdown 并用同一副正文字号重排 —— 那正是「编辑的时候排版变了」。
 * 按块切之后标题行自己一块（保住那一阶字号）、围栏自己一块（等宽盒不换）。
 * 边界判据只有两条，与 markdown-it 的块语义对齐：
 *  · **空行断开**（列表项、表格行、blockquote 行、setext 下划线在空行之前 ⇒ 天然并成一块）；
 *  · **ATX 标题行单独成块**（`# 标题` 与紧跟的正文之间通常没有空行，参照物里它们是两块）。
 * 围栏内部一律不断开，开合走 `fenceState` 那一份（不另写判据，§0 硬规则 2）。
 */
export interface KbBlock {
  /** 起始行（0 基，含） */
  startLine: number
  /** 结束行（0 基，含） */
  endLine: number
  /** 这一块长什么样 —— 就地编辑那一档要让编辑器**接着这一块的字面**（标题阶 / 等宽 / 缩进）。
   *  判据放在这里而不是板块里：认标题与认围栏的尺子已经住在这个文件，板块再写一份迟早漂。 */
  kind: 'text' | 'code' | 'quote' | 'list' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
}

/** 这一块的首行说什么，整块就是什么 —— 「一块 = 一个整体」这件事由 blocksOf 保证，
 *  所以按首行定字面对**整块**成立（按节切时不成立：一节里的标题行与正文共用一副字面，
 *  抬到 h1 就把正文一起放大，那正是「编辑时排版变了」）。 */
function blockKind(line: string): KbBlock['kind'] {
  const atx = ATX.exec(line)
  if (atx && atx[2] !== undefined) return `h${atx[1].length}` as KbBlock['kind']
  if (FENCE.test(line)) return 'code'
  if (/^\s{0,3}>/.test(line)) return 'quote'
  if (/^\s*(?:[-*+]|\d{1,9}[.])[ \t]/.test(line)) return 'list'
  return 'text'
}

export function blocksOf(body: string): KbBlock[] {
  const lines = String(body ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n')
  const out: KbBlock[] = []
  let fence = ''
  let start = -1
  let kind: KbBlock['kind'] = 'text'
  const close = (end: number): void => {
    if (start >= 0 && end >= start) out.push({ startLine: start, endLine: end, kind })
    start = -1
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const was = fence
    fence = fenceState(line, fence)
    if (fence) { if (start < 0) { start = i; kind = 'code' } continue }        // 开启行与围栏内部：并入当前块
    if (was) { if (start < 0) { start = i; kind = 'code' } close(i); continue } // 闭合行：并进来，这一块到此为止
    if (!line.trim()) { close(i - 1); continue }
    const atx = ATX.exec(line)
    if (atx && atx[2] !== undefined) { close(i - 1); out.push({ startLine: i, endLine: i, kind: blockKind(line) }); continue }
    const k = blockKind(line)
    // 列表与引用**可以**紧跟在段落后面并各自成块（CommonMark / markdown-it 就这么解析，
    // 所以渲染出来是 <p> 后面一个 <ul>）；反过来段落跟在列表后面是列表项的续行，同一块。
    // 不补这一刀的话：一块里两副字面（正文 16px 的编辑器 vs 渲染出的列表），点开就换排版。
    if (start >= 0 && (k === 'list' || k === 'quote') && kind === 'text') close(i - 1)
    if (start < 0) { start = i; kind = k }
  }
  close(lines.length - 1)
  // 一行都没有时仍给一块：空文档也要能被点着编辑，而不是一个「没有内容」的死屏
  return out.length ? out : [{ startLine: 0, endLine: Math.max(0, lines.length - 1), kind: 'text' }]
}
