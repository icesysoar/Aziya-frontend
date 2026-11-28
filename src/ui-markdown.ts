/**
 * lib/markdown.ts — 全应用唯一 Markdown → HTML 渲染器（SSOT）：单聊 / 群聊 / 知识库阅读器一律经此
 * 出 HTML，配共享排版 src/styles/chat-markdown.css（契约类名 .cap-chat-dialog__md），禁在组件里造第二条管线。
 * 防注入两层、厚度按口径不同：① markdown-it 的 html 开关 —— escape 档（聊天三处 + 任务施工图，无 env.kb）
 * 转义原始 HTML，这一档不许被放宽；raw 档（知识库阅读态，env.kb 在）放行，因 vault 语料正文大量本就是 HTML。
 * ② DOMPurify 两档都过、不放宽：默认档案丢掉 script / style / iframe / object 与一切 on* 属性、javascript:
 * 协议，仍允许内联 style=。两档共用同一个 installKbRules 与同一个消毒口 ⇒ 只差 html 这一个开关。
 * 代码块 DOM 是 CSS 与复制钮的既有契约（.code-block-wrap > .code-lang-label + .code-copy-btn + pre > code），改动需同步 chat-markdown.css 与事件委托。
 * #标签 / [[双链]] 只在传 env.kb 时变可点锚（语法真相源 lib/kb-links.ts）；`==高亮==` 渲成 `<mark>`、
 * 任务清单渲成真控件，两样都已接。KaTeX 已接（2026-11-13，对齐 DSH 的 `$…$` / `$$…$$` / `\(…\)` / `\[…\]`
 * 四种写法），mermaid 未接（按原文显示并写明"这里没有引擎"）。
 */
import MarkdownIt from 'markdown-it'
// 数学公式（2026-11-13 用户目标：对话区输出直接复刻 DSH）：KaTeX 的 **MathML 输出** ——
// 浏览器原生渲染，不引 KaTeX 字体/样式（那会多出近 1MB 字体）；视觉与 DSH 的公式排版同一档。
import katex from 'katex'
// 代码块语法高亮（2026-11-12 用户裁定引入 highlight.js）：只注册常用语言，
// 主题配色早已住在 chat-markdown.css 的 `.hljs-*` 一节（那边一直等着这个渲染器）。
import hljs from 'highlight.js/lib/core'
import hljsJavascript from 'highlight.js/lib/languages/javascript'
import hljsTypescript from 'highlight.js/lib/languages/typescript'
import hljsJson from 'highlight.js/lib/languages/json'
import hljsBash from 'highlight.js/lib/languages/bash'
import hljsPython from 'highlight.js/lib/languages/python'
import hljsCss from 'highlight.js/lib/languages/css'
import hljsXml from 'highlight.js/lib/languages/xml'
import hljsMarkdown from 'highlight.js/lib/languages/markdown'
import { cellAddr } from '../node-packages/kb/core/kb-table.ts'
import DOMPurify from 'dompurify'
import { normalizeTag, WIKI_LINK_RE, parseWikiTarget } from '../node-packages/kb/core/kb-links.ts'
// M6 SSRF 媒体守卫：外部 http(s) 图走一把握决（https-only/无凭据/无端口/主机准入）；
// 本地 /media/（应用自源）与 data:image/（内嵌不发请求）豁免。
import { checkMediaUrl } from '../node-packages/net/core/net-mcp-ssrf-gate.ts'
import { calloutIconHtml } from '../node-packages/kb/core/kb-callout-icons.ts'
import { kbAssetKindOf } from '../node-packages/kb/core/kb-asset-kinds.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
/** 渲染口径：决定原始 HTML 走转义还是放行（见文件头注） */
type MdProfile = 'escape' | 'raw'

/** `MarkdownIt` 在这个包的 d.ts 里是**值**不是类型（TS2749：写成 `: MarkdownIt` 会连带
 *  把下面所有箭头实参打成隐式 any —— 一次报错 20 条，根因只有这一个字）。 */
type MdInstance = InstanceType<typeof MarkdownIt>

function createMd(html: boolean): MdInstance {
  return new MarkdownIt({
    html,
    breaks: true, // Obsidian 同语义：段内单换行即换行（聊天气泡也靠它）
    linkify: true,
    typographer: false,
  })
}

const mdEscape = createMd(false)
const mdRaw = createMd(true)

/* ──────────────────────────── 数学公式（KaTeX / MathML）────────────────────────────
 * 对齐 DSH 的四种写法：`$…$`（行内）、`$$…$$`（整行块）、`\(…\)`（行内）、`\[…\]`（整行块）。
 * 三条防误伤（写在这里是因为它们都是实测会咬人的形状）：
 *   ① `$$` 在块规则里先吃掉，行内规则不碰它（否则 `$$x$$` 会被拆成两个空行内公式）；
 *   ② 行内开 `$` 后不许紧跟空白、收 `$` 前不许是空白、收 `$` 后不许紧跟数字
 *      —— 否则「$5 and $10」这种句子会被当成一个公式；
 *   ③ 渲染失败（KaTeX 抛错）按原文显示，不把半截公式吞掉。
 * 输出走 KaTeX 的 MathML 档：不引字体/CSS（省近 1MB），浏览器原生排版。
 */
export function renderMathHtml(tex: string, display: boolean): string | null {
  const content = String(tex || '').trim()
  if (!content) return null
  try {
    return katex.renderToString(content, {
      displayMode: display,
      throwOnError: false,
      output: 'mathml',
      strict: 'ignore',
      trust: false,
    })
  } catch {
    return null
  }
}

/** 行内数学：`$…$` 与 `\(…\)` */
function mathInlineRule(state: any, silent: boolean): boolean {
  const src = String(state.src || '')
  const start = Number(state.pos) || 0
  const max = Number(state.posMax) || src.length
  const ch = src.charCodeAt(start)
  let content = ''
  let end = -1
  if (ch === 0x24 /* $ */) {
    if (src.charCodeAt(start + 1) === 0x24) return false
    // 「1$」这类尾数不当公式（旧 kb_math 规则的口径，保留）
    if (start > 0 && /[0-9]/.test(src[start - 1])) return false
    if (start + 1 >= max) return false
    if (/\s/.test(src[start + 1] || '')) return false
    let i = start + 1
    while (i < max) {
      const c = src[i]
      if (c === '\\') { i += 2; continue }
      if (c === '\n') return false
      if (c === '$') { end = i; break }
      i++
    }
    if (end < 0 || end === start + 1) return false
    if (/\s/.test(src[end - 1] || '')) return false
    if (/[0-9]/.test(src[end + 1] || '')) return false
    content = src.slice(start + 1, end)
  } else if (ch === 0x5c /* \ */ && src[start + 1] === '(') {
    const close = src.indexOf('\\)', start + 2)
    if (close < 0 || close >= max) return false
    content = src.slice(start + 2, close)
    if (content.includes('\n')) return false
    end = close + 1 // 指向 `)`，插入位置在后面 +1
  } else {
    return false
  }
  if (!content.trim()) return false
  if (silent) return true
  const token = state.push('kb_math', 'span', 0)
  token.content = content
  token.markup = ch === 0x24 ? '$' : '\\(...\\)'
  state.pos = end + 1
  return true
}

/** 块级数学：行首 `$$` / `\[`，闭合标记后本行只许空白 */
function mathBlockRule(state: any, startLine: number, endLine: number, silent: boolean): boolean {
  const src = String(state.src || '')
  const start = state.bMarks[startLine] + state.tShift[startLine]
  const open = src.startsWith('$$', start) ? '$$' : (src.startsWith('\\[', start) ? '\\[' : '')
  if (!open) return false
  const closeToken = open === '$$' ? '$$' : '\\]'
  const contentStart = start + open.length
  const blockEnd = state.eMarks[endLine - 1] ?? src.length
  const close = src.indexOf(closeToken, contentStart)
  if (close < 0 || close > blockEnd) return false
  const lineEnd = src.indexOf('\n', close)
  const afterClose = src.slice(close + closeToken.length, lineEnd < 0 ? src.length : lineEnd)
  if (afterClose.trim() !== '') return false
  if (silent) return true
  const closeLine = src.slice(0, close).split('\n').length - 1
  const token = state.push('kb_math_block', 'div', 0)
  token.block = true
  token.content = src.slice(contentStart, close).trim()
  token.map = [startLine, closeLine]
  token.markup = open
  state.line = closeLine + 1
  return true
}

/** 数学规则的安装入口在 `installKbRules`（两个实例各装一次；规则对象不共享）。 */

/**
 * 围栏语言 → highlight.js 已注册语言。只认常用几种（包体可控），
 * 别的一律回落原文转义 —— 认不出不是错误，猜错语言把代码染花才是。
 */
const HLJS_LANGUAGES: Record<string, string> = {
  javascript: 'javascript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  typescript: 'typescript', ts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json',
  bash: 'bash', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  python: 'python', py: 'python',
  css: 'css', scss: 'css', less: 'css',
  xml: 'xml', html: 'xml', svg: 'xml', vue: 'xml',
  markdown: 'markdown', md: 'markdown',
}
for (const [name, def] of Object.entries({
  javascript: hljsJavascript, typescript: hljsTypescript, json: hljsJson, bash: hljsBash,
  python: hljsPython, css: hljsCss, xml: hljsXml, markdown: hljsMarkdown,
})) {
  hljs.registerLanguage(name, def)
}

/** 把一段围栏正文染成带 `.hljs-*` class 的 HTML；语言不认识 / 高亮抛错 ⇒ null（调用方回落转义原文） */
export function highlightCodeHtml(raw: string, lang: string): string | null {
  const canonical = HLJS_LANGUAGES[String(lang || '').toLowerCase()]
  if (!canonical || !hljs.getLanguage(canonical)) return null
  try {
    return hljs.highlight(raw, { language: canonical, ignoreIllegals: true }).value
  } catch {
    return null
  }
}

/** markdown-it 的 utils 挂在实例上而**所有实例共享同一个对象**（本机实测 a.utils === b.utils，
 *  而静态 MarkdownIt.utils 是 undefined）⇒ 取哪个实例的 escapeHtml 都是同一个函数，
 *  不构成第二份转义源。 */
const esc = mdEscape.utils.escapeHtml

/** 渲染期可选环境（markdown-it v15 的 Env 同时要求 string/symbol 索引签名） */
export interface MarkdownEnv {
  [key: string]: unknown
  [key: symbol]: unknown
  kb?: {
    /** `[[目标]]` → 文档；返回 null = 断链（仍渲染成可辨的「未创建」样式，不伪装成真链接） */
    resolve: (target: string) => { name: string; title: string } | null
    /**
     * 图片右下角那枚**拖拽缩放角标**出不出（缺省 = 出，阅读器与所有旧调用点行为不变）。
     * 角标必须配一条委托才成立，而那条 `onDocMousedown` 住在 kb-reader 自己的容器上 ——
     * 借了阅读口径的渲染（要 `[[双链]]`）却没有委托的调用点（白板的卡）传 false，
     * 否则屏上是一枚看得见而拖不动的死控件（宪法 §1.6，聊天侧不包它是同一条理由）。
     * ⚠ 这一枚**不能靠 CSS 摘**：白板那份 style 段是 `scoped`，而 `v-html` 出来的元素没有 scope 属性，
     * 规则永远打不中 —— 实测读数 `display:block / opacity:0 / pointer-events:auto`（2026-10-11，离盘沙盒）。
     */
    imgResize?: boolean
    /**
     * 库内图片引用 → 一条**能取到字节**的 URL（参照物 Obsidian 直接在 `<img>` 里摆库内的图，
     * 我们此前只放行 http(s)/data ⇒ 用户从 Obsidian 带来的 `![[图.png]]` 全是一行占位字）。
     * 给不出这条口的调用点（聊天气泡、离线渲染）留空，图片就照旧走"未入库"那句实话，不摆裂图。
     */
    assetUrl?: (ref: string) => string
  }
  /**
   * 表格格子地址的计数器（渲染期内部用，调用方别填）。
   * 每次渲染换一份 ⇒ 它由 renderMarkdown 现造在**那份副本** env 上，绝不动调用方给的 env：
   * 调用方那份常常是一个缓存过的 computed（kb-store 的 mdEnv 就是），而在它身上写格子计数器
   * 等于让下一次渲染接着上一次的序号数 —— 界面上的表现是「点第一格改到第三张表上」。
   * （住 env 而不是模块级那条同样成立：模块级会让两篇文档的渲染互相接着数。）
   */
  __kbt?: { table: number; row: number; col: number; callout: number }
  fenceLayer?: (lang: string, code: string, streaming: boolean) => string | null
  dshStreaming?: boolean
}

/** 代码块 → 带语言标签与复制钮的包裹结构（DOM 契约见文件头注）
 *  转义走 esc（= markdown-it 的 utils.escapeHtml，实例共享同一份）。 */
function renderFence(tokens: ReturnType<typeof MarkdownIt.prototype.parse>, idx: number, _options: unknown, env?: MarkdownEnv): string {
  const token = tokens[idx]
  const lang = String(token.info || '').trim().split(/\s+/)[0] || 'text'
  const rawCode = token.content || ''
  const layered = env?.fenceLayer?.(lang, rawCode, env.dshStreaming === true)
  if (layered !== null && layered !== undefined) return layered
  // 认识的语言交给 highlight.js（输出只含 span.hljs-*，仍走同一条 DOMPurify）；
  // 不认识 / 抛错就照旧转义原文 —— 绝不因为高亮失败把代码块变空白。
  const code = highlightCodeHtml(rawCode, lang) ?? esc(rawCode)
  // 图表类围栏：这里没有 mermaid/graphviz 引擎。画不出来就明说并完整给出源码 ——
  // 静默出一块空白，用户读到的是「我的图坏了」。
  const note = needsEngine(lang)
    ? `<p class="code-engine-note">${esc(lang)} 图未渲染（本应用没有图表引擎），下面是源码。</p>`
    : ''
  return `<div class="code-block-wrap"><span class="code-lang-label">${esc(lang)}</span><button type="button" class="code-copy-btn" title="复制代码">复制</button>${note}<pre><code class="hljs language-${esc(lang)}">${code}</code></pre></div>\n`
}

/** 有界缓存：流式逐帧与长会话列表都反复渲染同一段文本；超界整表清空防无界增长 */
const CACHE_MAX = 400
const cache = new Map<string, string>()

// ── 知识库语义（按需开启：env.kb 存在才生效，聊天侧完全不受影响） ──────────────
/** 与 lib/kb-links.ts **同一份语法派生**（sticky 版）：上一版这里是手抄的第二串字面量，
 *  头注还写着「同语法」—— 抄一份就有一次只改一边，而这一轮正好要加 `#小节`。 */
const WIKILINK_STICKY = new RegExp(WIKI_LINK_RE.source, 'y')
const TAG_STICKY = /#(\p{L}_?[\p{L}\p{N}_/-]*)/yu

/** 产出一个自绘的 <a>（**不走 link_open**，那条规则负责给外链加 target=_blank，
 *  而内部跳转必须由应用自己处理，绝不能开新窗顶掉主界面）。
 *  embed=true 时渲染成块级嵌入卡（Obsidian `![[文档]]` 语义），否则行内小锚。
 *  section = `[[文档#小节]]` 里那一节的名字：跳到哪篇由 target 定，跳到篇内哪一节由它定，
 *  交给阅读器的点击委托（拿不到小节就整格不写这个属性 —— 写空串会被读成「跳到开头」）。 */
function pushKbAnchor(state: any, label: string, kind: 'tag' | 'doc', target: string, missing: boolean, embed = false, section = ''): void {
  const token = state.push('kb_anchor', '', 0)
  token.attrs = []
  token.meta = { label, kind, target, missing, embed, section }
}
function renderKbAnchor(tokens: ReturnType<typeof MarkdownIt.prototype.parse>, idx: number): string {
  const m = (tokens[idx].meta || {}) as { label?: string; kind?: string; target?: string; missing?: boolean; embed?: boolean; section?: string }
  const box = m.embed ? 'kb-embed' : 'kb-inline'
  const cls = `class="${box} kb-inline--${m.kind === 'tag' ? 'tag' : 'doc'}${m.missing ? ' kb-inline--missing' : ''}"`
  // 断链给可操作提示（Obsidian 语义：点未创建链接 = 创建那篇；阅读器点击委托据此分支）
  const title = m.missing && m.kind === 'doc' ? ` title="「${esc(m.target || '')}」还未创建 · 点击创建"` : ''
  const sec = m.section ? ` data-kb-section="${esc(m.section)}"` : ''
  return `<a href="#" ${cls}${title} data-kb-kind="${esc(m.kind || '')}" data-kb-target="${esc(m.target || '')}"${sec}${m.missing ? ' data-kb-missing="1"' : ''}>${esc(m.label || '')}</a>`
}

// ── 图片渲染（Obsidian 风格）：外链/ data:image/ 应用媒体 出真图点开新窗，其余如实占位 ──
/** 图片 src 白名单：http(s) 外链、data:image、以及 **应用同源媒体 `/media/…`**（：生图/视频
 *  产出回聊天页就落在这里 —— 旧白名单只有外链与 data，`/media/k2/x.png` 全成"未入库"占位，
 *  用户在聊天里永远看不到助手生成的图）。 */
export const SAFE_IMG_SRC = /^(https?:\/\/|data:image\/|\/media\/)/i
/** `/media/…` 是设置里那个输出/媒体目录（应用自己服务的字节），渲染时补上后端源与 token ——
 *  气泡挂在渲染层源（开发态 vite）上时相对路径必裂图；补成绝对 + 带凭据就与来源无关
 *  （与 comfy-media-url 的 withToken 同一模式：媒体路由在鉴权门内，img 必须自带票）。 */
export function appMediaUrl(src: string): string {
  if (!/^\/media\//i.test(src)) return src
  const cfg = buildConnectionConfig()
  const base = String(cfg.httpBase || '').replace(/\/+$/, '')
  const tok = String(cfg.token || '')
  if (!base) return src
  return `${base}${src}${tok ? `?token=${encodeURIComponent(tok)}` : ''}`
}
/** 库内文件名的图片扩展名（![[xxx.png]] 这类无 URL 的嵌入引用）。
 *  卡片墙封面（`kb-base-view/kb-card-cover.ts`）共读这两把尺 —— 同一件事在两处各写一遍，
 *  迟早一处认 svg 一处不认。 */
export const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i

/** markdown-it 会把 `![](路径)` 里的非 ASCII 先按 URL 编一遍；要拿它当**文件名**查库，先解回来
 *  （不解就是 `name=%25E5%259B%25BE.png` 这种二次编码，服务端按名字找不到 ⇒ 又回到碎图）。
 *  解不动的坏转义原样交回，不抛。 */
function refOf(tokenSrc: string): string {
  try { return decodeURIComponent(String(tokenSrc || '')) } catch { return String(tokenSrc || '') }
}

/** 这一档渲染出不出那枚拖拽缩放角标：kb 口径默认出，调用点按「这一屏有没有委托」关它
 *  （判据只住这一处，两条图片规则共读 —— §0 硬规则 2）。 */
function wantImgResize(env?: MarkdownEnv): boolean { return Boolean(env?.kb) && env!.kb!.imgResize !== false }

/** `![[图.png|300]]` / `![[图.png|300x200]]` 是参照物给图定显示宽高的写法，纯文字那一串才是别名。
 *  只认「整串是 数字 或 数字x数字」：同一个位置参照物还接受 `contain` / `cover` 这类修饰，
 *  那种形状不猜尺寸也不猜裁法，原样交回当别名（宁可口径窄一格，也不要把宽高判错）。 */
function embedAlias(alias: string): { alt: string; w: number; h: number } {
  const s = String(alias || '').trim()
  const m = /^(?:(\d+)x(\d+)|(\d+))$/.exec(s)
  if (!m) return { alt: s, w: 0, h: 0 }
  return m[3] ? { alt: '', w: Number(m[3]), h: 0 } : { alt: '', w: Number(m[1]), h: Number(m[2]) }
}

/** 文件名那一截当默认 alt：图没上来时屏上就是这几个字，写「嵌入图片」等于不告诉人是哪张 */
function baseName(ref: string): string {
  const s = String(ref || '').split(/[?#]/)[0]
  return s.slice(s.lastIndexOf('/') + 1) || s
}

function renderImageHtml(src: string, alt: string, resizable: boolean, assetUrl?: (ref: string) => string, size?: { w: number, h: number }): string {
  const altText = esc(alt || '图片')
  // 参照物把尺寸写成 img 的 width/height 属性（它的 CSS 就按 `img:not([width])` 分两档处理），
  // 这里照同一档落法；我们那枚拖拽角标存的是行内 style，量到的值照样盖过属性，两者不打架。
  const dim = size && size.w > 0 ? ` width="${Math.round(size.w)}"` + (size.h > 0 ? ` height="${Math.round(size.h)}"` : '') : ''
  // 库内的图（`![[图.png]]` / `![图.png](图.png)`）走附件口：参照物就是把库内那张直接摆出来，
  // 而我们以前只放行 http(s)/data，从 Obsidian 带过来的文档在这里全成占位字（用户 2026-10-15 报的那条）。
  // 本地 /media/（应用自源，带 token）与 data:image/（内嵌不发请求）豁免守卫；
  // 外部 http(s) 图先过 mcp-ssrf-gate（https-only、无凭据、无端口、主机准入），过不了 = 占位。
  // 从 Obsidian 带过来的文档在这里不再全成占位字（2026-10-15 用户报的那条）。
  const resolved = SAFE_IMG_SRC.test(src) ? appMediaUrl(src)
    : (assetUrl && IMG_EXT.test(src) ? assetUrl(refOf(src)) : '')
  if (resolved) {
    const img = `<a class="md-img-link" href="${esc(resolved)}" target="_blank" rel="noopener noreferrer nofollow" title="点击查看原图"><img src="${esc(resolved)}" alt="${altText}"${dim} loading="lazy"></a>`
    // Obsidian 式拖拽缩放：阅读口径（env.kb）才包一层 + 右下角拖拽角标（DOM/CSS 契约
    // 与拖拽委托见 chat-markdown.css 与 kb-reader/Board.vue）；聊天侧不包——气泡里
    // 没有缩放语义，多一个死控件反而误导。纯显示层，不回写原文。
    return resizable
      ? `<span class="md-img-wrap">${img}<span class="md-img-resize-corner" aria-hidden="true"></span></span>`
      : img
  }
  return `<span class="md-img-missing">🖼 ${altText} · 图片未入库：${esc(src)}（知识库只存 Markdown，图片请用外链）</span>`
}

/** 表格规则那几个替身参数要用到的两个形状（不新抄一份 d.ts 里的类型，都从实例上取） */
type MdToken = ReturnType<typeof MarkdownIt.prototype.parse>[number]
type MdSelf = MdInstance['renderer']
type MdRules = MdSelf['rules']

/** 没被接过的那一支默认规则 = markdown-it 自己的 renderToken（三处共用一份，不各写一遍）。 */
const renderDefault: NonNullable<MdRules['table_open']> = (tokens, idx, options, _env, self) =>
  self.renderToken(tokens, idx, options)

/** 表格里那一格地址的计数器形状（与 lib/kb-table.ts 的 KbTableCell 同一套 0 基序号） */
interface TableCounter { table: number; row: number; col: number; callout: number }

/**
 * 取**这一次渲染**的格子计数器 —— 只读，不在这里建。
 * 计数器由 renderMarkdown 在每次渲染前挂到它自己那份 env 副本上（那处的注释写了为什么）。
 * 在这里补一句 `env.__kbt ??= 新表` 就是回到「计数器住在调用方给的对象上」那一版缺陷：
 * kb-store 的 mdEnv 是一个缓存过的 computed，同一个对象被反复渲染复用 ⇒ 第二篇文档接着
 * 第一篇的序号数格子，界面上的表现是「点第一格改到第三张表上」。
 * 拿不到计数器就**不写地址**（格子点不动 = 这次功能之前的既有行为），也不写一个错的地址。
 */
function kbCounter(env: unknown): TableCounter | null {
  const e = env as MarkdownEnv | undefined
  return e?.kb ? (e.__kbt ?? null) : null
}

/**
 * 把「代码块契约 + 外链隔离 + 知识库语义」这套规则装进一个实例。
 * **两个实例共读这一个函数** ⇒ 两档只差构造时那一个 `html` 开关，不差两份规则表
 * （§0 硬规则 2；规则表抄两份的结局是某天自我安慰「聊天侧那条已经修过了」）。
 */
function installKbRules(md: MdInstance): void {
  md.renderer.rules.fence = renderFence
  md.renderer.rules.code_block = renderFence
  installCallout(md)
  installTaskList(md)
  md.renderer.rules.kb_task = (tokens, idx) => {
    const m = (tokens[idx].meta || {}) as { ordinal?: number; checked?: boolean }
    // 名字照 Obsidian 那份（`.task-list-item-checkbox` + 父级 `li.task-list-item[data-task]`），
    // 样式那几条的数也照它抄 —— 见 chat-markdown.css 那一节。
    // 这里**不发 `disabled`**：能不能点由 CSS 按宿主决定（气泡与悬停预览没有草稿可写 ⇒ 只画不点；
    // 阅读器那一屏有草稿 ⇒ 点得动）。发 disabled 会让两处都得重渲染一份才能换档位。
    return `<input type="checkbox" class="task-list-item-checkbox" data-kb-task="${m.ordinal ?? 0}"${m.checked ? ' checked' : ''}>`
  }
  installMath(md)
  installHighlight(md)

  /**
   * 表格格子带上地址（P2「像 Obsidian 那样点格子改」）：`data-kbcell="表:行:列"`。
   * 只有 kb 档写（聊天侧不传 env.kb 就一个字都不变），序号按文档顺序数 —— 与
   * `lib/kb-table.ts` 的 findTables 同一个顺序，两边各数一遍迟早打脸。
   * 表 / 行 / 列都从 0 起：表头行是 row 0，分隔行 markdown-it 根本不产出 token，所以不占号
   * （它说的是对齐不是数据，也不该被点成可编辑）。
   */
  const defaultTableOpen = md.renderer.rules.table_open ?? renderDefault
  md.renderer.rules.table_open = (tokens, idx, options, env, self) => {
    const k = kbCounter(env)
    if (k) {
      k.table += 1; k.row = -1
      tokens[idx].attrSet('data-kbtab', String(k.table))
    }
    return defaultTableOpen(tokens, idx, options, env, self)
  }
  const defaultTrOpen = md.renderer.rules.tr_open ?? renderDefault
  md.renderer.rules.tr_open = (tokens, idx, options, env, self) => {
    const k = kbCounter(env)
    if (k) { k.row += 1; k.col = -1 }
    return defaultTrOpen(tokens, idx, options, env, self)
  }
  for (const kind of ['th_open', 'td_open'] as const) {
    const def = md.renderer.rules[kind] ?? renderDefault
    md.renderer.rules[kind] = (tokens, idx, options, env, self) => {
      const k = kbCounter(env)
      if (k) {
        k.col += 1
        // 地址的写法走 kb-table 那一个出口：这里自己拼一遍字符串，两边就会在某个改动后
        // 各说各的话（渲染吐 "0:1:2" 而定位解析要三段冒号 —— 那表现是"格子点不动"）
        tokens[idx].attrSet('data-kbcell', cellAddr({ table: k.table, row: k.row, col: k.col }))
      }
      // 委托给 markdown-it 的默认那一支：对齐（`:-:` 那一档）就是它写进 style 的，
      // 自己拼 <th> 会把表格居中悄悄弄丢
      return def(tokens, idx, options, env, self)
    }
  }

  // 外链一律新窗 + 反向隔离（渲染进 v-html 的链接不该顶掉应用本身这扇窗）
  const defaultLinkOpen = md.renderer.rules.link_open
    ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options))
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    tokens[idx].attrSet('target', '_blank')
    tokens[idx].attrSet('rel', 'noopener noreferrer nofollow')
    return defaultLinkOpen(tokens, idx, options, env, self)
  }

  md.renderer.rules.kb_anchor = renderKbAnchor

/** 这一份渲染有没有"取库内附件"那条口（没有就照旧只认外链，绝不摆一条注定 404 的 src） */
function assetOf(env: unknown): ((ref: string) => string) | undefined {
  const e = env as MarkdownEnv | undefined
  return e?.kb?.assetUrl
}

  /** 标准 `![alt](src)`：接管默认渲染（默认裸 img 点不开、相对路径出裂图） */
  md.renderer.rules.image = (tokens, idx, _options, env) => {
    const t = tokens[idx]
    const src = String(t.attrGet('src') || '')
    const alt = String(t.content || t.attrGet('alt') || '')
    // M6 SSRF 媒体守卫：外部 http(s) 图先过 mcp-ssrf-gate（https-only/无凭据/无端口/主机准入），
    // 过不了出如实占位；本地 /media/、data 等不发起外部请求的豁免（renderImageHtml 的白名单）。
    if (/^https?:\/\//i.test(src) && !checkMediaUrl(src).ok) {
      return `<span class="md-img-missing">🖼 ${alt || '图片'} · 外链未放行（SSRF 媒体守卫）</span>`
    }
    return renderImageHtml(src, alt, wantImgResize(env as MarkdownEnv), assetOf(env))
  }

  md.renderer.rules.kb_embed_image = (tokens, idx, _options, env) => {
    const m = (tokens[idx].meta || {}) as { src?: string, alt?: string, name?: string, w?: number, h?: number }
    return renderImageHtml(String(m?.src || ''), String(m?.alt || '') || baseName(String(m?.name || '')), wantImgResize(env as MarkdownEnv), undefined, { w: m?.w || 0, h: m?.h || 0 })
  }
  /**
   * 文档内嵌的**视频 / 音频 / PDF**（用户 2026-10-26：「这是一个各个类型的阅读器，图片、视频、音频
   * 还有其他的都可以阅读」）。从前 `![[短片.mp4]]` 掉进下面的「嵌入目标不存在」——文件明明在库里、
   * 清单里也列得出来，只是渲染器只认图片那一族扩展名。
   *  · 视频 / 音频出原生控件，src 仍是宿主的附件口（带 token、按库分路径）；
   *  · PDF **不出 iframe**：DOMPurify 默认就剥 iframe（raw 档正文能让任何一份 md 内嵌外链页面，
   *    放宽等于开一个洞），所以给它一张点开再看的卡。
   */
  md.renderer.rules.kb_embed_media = (tokens, idx) => {
    const m = (tokens[idx].meta || {}) as { kind?: string, src?: string, name?: string, w?: number }
    const name = esc(String(m?.name || ''))
    const src = esc(String(m?.src || ''))
    if (!src) return `<span class="md-img-missing">📄 嵌入目标「${name}」没有可读的地址</span>`
    const width = Number(m?.w) > 0 ? ` width="${Math.round(Number(m?.w))}"` : ''
    if (m?.kind === 'video') {
      return `<span class="md-media md-media--video"><video src="${src}" controls preload="metadata" playsinline${width}></video><span class="md-media__name">${name}</span></span>`
    }
    if (m?.kind === 'audio') {
      return `<span class="md-media md-media--audio"><audio src="${src}" controls preload="metadata"></audio><span class="md-media__name">${name}</span></span>`
    }
    return `<span class="md-media md-media--pdf"><a class="md-media__open" href="${src}" target="_blank" rel="noopener noreferrer nofollow">📄 打开 PDF：${name}</a></span>`
  }
  md.renderer.rules.kb_embed_missing = (tokens, idx) => {
    const m = (tokens[idx].meta || {}) as { name?: string; likelyImage?: boolean }
    const name = esc(m?.name || '')
    return m?.likelyImage
      ? `<span class="md-img-missing">🖼 ${name} 未入库（知识库只存 Markdown，图片请用外链或 ![[https://…]]）</span>`
      : `<span class="md-img-missing">📄 嵌入目标「${name}」不存在</span>`
  }
  /** Base 嵌入的占位：这一行字在**没挂上表的档位**（源码 / 实时预览）就是实话 —— 那两个档位确实
   *  只是把这一行显示出来；预览档由宿主把整块换成真表（挂载点在 kb-reader/base-embed:collectBaseEmbeds）。 */
  md.renderer.rules.kb_embed_base = (tokens, idx) => {
    const m = (tokens[idx].meta || {}) as { file?: string; view?: string }
    const file = esc(String(m?.file || ''))
    const view = esc(String(m?.view || ''))
    const attrs = `class="md-base-embed" data-base-file="${file}"${view ? ` data-base-view="${view}"` : ''}`
    return `<div ${attrs}>📊 嵌入这张表：<b>${file}${view ? ` · 视图 ${view}` : ''}</b> —— 切到「预览」就跑出这一张（源码与实时预览只显示这一行）</div>`
  }

  md.inline.ruler.before('link', 'kb_wikilink', (state: any, silent: boolean) => {
    if (!state.env?.kb) return false
    if (state.src[state.pos] !== '[' || state.src[state.pos + 1] !== '[') return false
    WIKILINK_STICKY.lastIndex = state.pos
    const m = WIKILINK_STICKY.exec(state.src)
    if (!m) return false
    if (silent) return true
    const { target, section, alias } = parseWikiTarget(m[0])
    const hit = state.env.kb.resolve(target)
    // 别名 `[[目标|显示]]` 优先；带小节而没写别名时把小节也显示出来 —— 只显文档名
    // 等于把「跳到哪一节」藏起来（上一版这里连 `#小节` 都没捕获，语法抄了一份就各自漂），
    // 而 Obsidian 的链接文字本身就是那一节；我们写成「目标 > 小节」是为了两件事都看得见。
    const label = alias || (section ? `${target} > ${section}` : target)
    pushKbAnchor(state, label, 'doc', hit?.name || target, !hit, false, section)
    state.pos += m[0].length
    return true
  })

  /** Obsidian 嵌入 `![[…]]`（env.kb 口径，锚在 kb_wikilink 之前把它从「!」+链接里救出来）：
   *  URL → 真图；已创建文档 → 嵌入跳转卡（点击跳文档）；图片文件名未入库 / 未知目标 → 如实占位。 */
  md.inline.ruler.before('kb_wikilink', 'kb_embed', (state: any, silent: boolean) => {
    if (!state.env?.kb) return false
    if (state.src[state.pos] !== '!' || state.src[state.pos + 1] !== '[' || state.src[state.pos + 2] !== '[') return false
    WIKILINK_STICKY.lastIndex = state.pos + 1
    const m = WIKILINK_STICKY.exec(state.src)
    if (!m) return false
    if (silent) return true
    const raw = String(m[1] || '').trim()
    const parsed = parseWikiTarget(m[0])
    // `![[图.png|300]]` 里那一竖线后面的是**尺寸或别名**，不是文件名的一部分：以前整串 raw 去测扩展名，
    // 带别名的图片嵌入就一路掉进「无法解析」占位（参照物那一档是真图）。
    const file = parsed.target || raw
    const as = embedAlias(parsed.alias)
    state.pos += 1 + m[0].length
    // M6 SSRF 媒体守卫：外部 http(s) 外链（![[https://…]]）先过 mcp-ssrf-gate，过不了
    // 直接落「未入库」占位，绝不让坏链接落到下方按文件名查库那一路。
    if (/^https?:\/\//i.test(file)) {
      if (checkMediaUrl(file).ok) {
        const token = state.push('kb_embed_image', '', 0)
        token.meta = { src: file, alt: as.alt, name: file, w: as.w, h: as.h }
        return true
      }
      const tok = state.push('kb_embed_missing', '', 0)
      tok.meta = { name: as.alt || '图片', likelyImage: true }
      return true
    }
    // Obsidian Bases 的嵌入语义：`![[某张.base]]` / `![[某张.base#某个视图]]`。
    // 渲染器只留一个**占位**（属性走 esc，正文里什么脏字符都塞不进 data-*），
    // 真跑那张表由宿主挂上去（挂载点选择器只有一处：kb-reader/base-embed.ts）—— 这里不解析 YAML 也不求值。
    if (/\.base$/i.test(parsed.target)) {
      const token = state.push('kb_embed_base', '', 0)
      token.meta = { file: parsed.target, view: parsed.section }
      return true
    }
    // 视频 / 音频 / PDF 的嵌入（`![[短片.mp4]]` / `![[旁白.mp3]]` / `![[分镜.pdf]]`）：
    // 判据吃附件名单那一片叶子（lib/kb-asset-kinds），不在渲染器里再列第二份扩展名。
    // 排在 `resolve` 之前：库里真有一份同名文档也不该把一段视频抢成"嵌入文档"。
    const asset = (state.env.kb as MarkdownEnv['kb'])?.assetUrl
    const mediaKind = kbAssetKindOf(file)
    if (asset && (mediaKind === 'video' || mediaKind === 'audio' || mediaKind === 'pdf')) {
      const token = state.push('kb_embed_media', '', 0)
      token.meta = { kind: mediaKind, src: asset(file), name: file, w: as.w }
      return true
    }
    const hit = state.env.kb.resolve(parsed.target)
    if (hit) {
      // Obsidian 语义是内嵌整篇；这里如实降级为可跳转的嵌入卡（不假装内嵌了正文）
      pushKbAnchor(state, `📄 嵌入：${hit.title}`, 'doc', hit.name, false, true)
      return true
    }
    // 图片文件名（`![[图.png]]`）：宿主给了附件口就当真图摆出来 —— 参照物就是直接显示库内的图，
    // 而"未入库"那行字只留给**真没给口**的调用点（聊天气泡那一类）。
    if (IMG_EXT.test(file) && asset) {
      const token = state.push('kb_embed_image', '', 0)
      token.meta = { src: asset(file), alt: as.alt, name: file, w: as.w, h: as.h }
      return true
    }
    const token = state.push('kb_embed_missing', '', 0)
    token.meta = { name: file, likelyImage: IMG_EXT.test(file) }
    return true
  })

  md.inline.ruler.before('link', 'kb_tag', (state: any, silent: boolean) => {
    if (!state.env?.kb) return false
    if (state.src[state.pos] !== '#') return false
    // `## 标题` / `C#` / `issue#12`：前一个字符是 # 或单词字符就不是标签开头
    const prev = state.pos > 0 ? state.src[state.pos - 1] : ''
    if (prev && (prev === '#' || /\w/.test(prev))) return false
    TAG_STICKY.lastIndex = state.pos
    const m = TAG_STICKY.exec(state.src)
    if (!m) return false
    const tag = normalizeTag(m[1])
    if (!tag) return false
    if (silent) return true
    pushKbAnchor(state, `#${tag}`, 'tag', tag, false)
    state.pos += 1 + m[1].length
    return true
  })
}
/** Obsidian 的标注块（callout）头部：`> [!note] 标题`，`+`/`-` 是默认展开/折叠标记。
 *  类型名收**任意非空白非 `]` 串**（Obsidian 允许自定义 callout 名，中文也当标题用）：
 *  只认 ASCII 时 `> [!情绪]` 会静默退回普通引用块，用户读到的是「我的标记没生效」，
 *  而真因是正则太窄 —— 这种落差最难查。 */
const CALLOUT_RE = /^\[!([^ \t\]][^\]]*)\]([+-]?)[ \t]*(.*)$/
/** 类型别名 → 规范名（Obsidian 那套同义词；抄两份别名表迟早一边少一个） */
/**
 * 家族折并表 = 安装包 app.css 里那 13 条 `.callout[data-callout="…"]` 规则块现抄的
 * （同一块里的写法互为别名，不同块是**不同族**：`tip/hint/important/summary` 一系是青、
 * `success/check/done` 才是绿、`bug` 是红而 `example` 是紫 —— 我此前把 tip 折进 success、
 * 把 bug 折进 example，等于把参照物的两族颜色并成一族）。未知类型不折，原样落回默认那一支。
 */
const CALLOUT_ALIAS: Record<string, string> = {
  note: 'note',
  info: 'info', todo: 'todo',
  abstract: 'summary', summary: 'summary', tldr: 'summary',
  important: 'important', tip: 'tip', hint: 'tip',
  success: 'success', check: 'success', done: 'success',
  question: 'question', help: 'question', faq: 'question',
  warning: 'warning', caution: 'warning', attention: 'warning',
  failure: 'failure', fail: 'failure', missing: 'failure',
  danger: 'danger', error: 'danger',
  bug: 'bug', example: 'example',
  quote: 'quote', cite: 'quote',
}
function calloutType(raw: string): string {
  const k = String(raw || '').toLowerCase()
  return CALLOUT_ALIAS[k] || k || 'note'
}

/**
 * callout：把 `> [!type] 标题` 那个引用块改成带类型的标注块。
 * 做法是**改既有的 token 流**（markdown-it 已经把 `>` 解析成 blockquote），不另起一套语法：
 * 第一段的 `[!type] 前缀` 摘掉、那段变成标题行、块上加类与 data-callout，
 * 其余段落原样留在块内当正文。
 * 未知类型不丢也不报错：照样是标注块，只是走默认配色 —— 用户写的是他的标题，不是我们的枚举值。
 */
function installCallout(md: MdInstance): void {
  md.core.ruler.after('inline', 'kb_callout', (state: any) => {
    const toks: any[] = state.tokens
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type !== 'blockquote_open') continue
      // 块内第一个 inline 才是候选标题（嵌套引用先看外面这一层）
      let k = i + 1
      while (k < toks.length && toks[k].type !== 'blockquote_close') {
        if (toks[k].type === 'blockquote_open') break // 嵌套 callout：外层这一轮不当标题
        if (toks[k].type === 'inline') break
        k += 1
      }
      if (k >= toks.length || toks[k].type !== 'inline') continue
      const text0 = toks[k].children?.[0]
      if (!text0 || text0.type !== 'text') continue
      const m = CALLOUT_RE.exec(text0.content)
      if (!m) continue
      const family = calloutType(m[1])
      // 作者写的那个名字进 `data-callout`（参照物就是这个值，别的皮肤/工具按它找），
      // 别名只决定我们 CSS 里那一族配色 —— 把名字改掉是替他重写他的标记（`> [!tip]` 曾悄悄变 `success`）。
      const own = String(m[1]).toLowerCase()
      const cnt = kbCounter(state.env)
      toks[i].attrJoin('class', 'kb-callout')
      toks[i].attrJoin('class', `kb-callout--${own}`)
      if (family !== own) toks[i].attrJoin('class', `kb-callout--${family}`)
      toks[i].attrSet('data-callout', own)
      // 序号与 `findCallouts` 同一份文档顺序：右键落在哪一块要能回到原文那一行（地址缺了就不摆那三项）
      if (cnt) { cnt.callout += 1; toks[i].attrSet('data-kbcallout', String(cnt.callout)) }
      if (m[2]) {
        // `+` / `-` 这一位 Obsidian 说的是「这一条**可以**折叠」（默认收起还是默认展开看符号）。
        // 以前只把 `data-callout-fold` 挂上去而没人消费 ⇒ 那个符号在屏上凭空消失，
        // 用户写下的"收起"这件事既没兑现也没读数（假开关那一族，宪法 §1.6）。
        toks[i].attrJoin('class', 'is-collapsible')
        toks[i].attrSet('data-callout-fold', m[2])
        if (m[2] === '-') toks[i].attrJoin('class', 'is-collapsed')
      }
      const title = m[3].trim()
      // 标题为空时 Obsidian 用类型名当标题（留空就成了一个没头的块）
      text0.content = title || family.charAt(0).toUpperCase() + family.slice(1)
      // 每一族那枚图标（参照物 `.callout-icon > svg.svg-icon`，本体见 kb-callout-icons.ts）。
      // 只在这一次用的是**放行原始 HTML** 那一档才注入：转义档那一份会把标记当字面文字吐到屏上。
      if (md.options.html && toks[k].children) {
        const icon = new state.Token('html_inline', '', 0)
        icon.content = calloutIconHtml(family)
        toks[k].children.unshift(icon)
      }
      const pOpen = toks[k - 1]
      if (pOpen && pOpen.type === 'paragraph_open') {
        pOpen.attrJoin('class', 'kb-callout-title')
        const pClose = toks[k + 1]
        if (pClose && pClose.type === 'paragraph_close') pClose.attrJoin('class', 'kb-callout-title')
      }
      // 标题只吃**第一行**：`> [!tip] 标题` 换行接 `> 正文` 时，`breaks:true` 把这两行并成同一个段落，
      // 于是正文会跟着标题一起变粗上色，而「收起」那条规则藏的是标题以外的段落 —— 正文在标题段里就等于收不起来。
      // 参照物的形状是 `.callout-title` 与 `.callout-content` 两段（app.css @431096），这里把第一段之后切开。
      const kids = toks[k].children
      const br = kids ? kids.findIndex((c: any) => c.type === 'softbreak') : -1
      if (kids && br >= 0) {
        const tail = kids.slice(br + 1)
        kids.length = br
        if (tail.some((c: any) => c.content)) {
          const body = new state.Token('inline', '', 0)
          body.children = tail
          const open = new state.Token('paragraph_open', 'p', 1)
          const close = new state.Token('paragraph_close', 'p', -1)
          toks.splice(k + 2, 0, open, body, close)
        }
      }
      // 只剩标题的这一段不必再当正文段：标出来让样式知道它是头
      toks[i].attrSet('data-callout-title', text0.content)
    }
  })
}

/** 任务清单（Obsidian 的 `- [ ]`）：行首那对方括号换成**真控件**，并把这一格按文档序编号交回界面。
 *  改的是既有 token 流（markdown-it 已经把 `- [ ]` 解析成 list_item > [paragraph] > inline），
 *  不另起一套语法：在那一段 inline **之前**插一个块级 `kb_task` token，渲染规则只画那一个 input。
 *  两条纪律：
 *   ① 只认「这个列表项的第一段」的行首括号 —— `正文里 [ ] 这几个字`、表格格子里的、代码围栏里的
 *      都不是任务（认了就是把用户写的字变成控件，而控件点了是要改文件的）；
 *   ② ordinal 由**本规则自己数**（文档序），界面拿它去问 `kb-reader/kb-tasks.ts` 那一处翻转 ——
 *      数法两边对齐由锁钉着（`kb-markdown-tasklist` ③ 那组：渲染画了几格、翻转就能翻第几格）。
 *  勾上的那一项交回 `data-task="x"`，Obsidian 用它划掉整行（`--checklist-done-decoration`）。 */
const TASK_PREFIX_RE = /^\[( |x|X)\][ \t]/
function installTaskList(md: MdInstance): void {
  md.core.ruler.after('inline', 'kb_tasklist', (state: any) => {
    const toks: any[] = state.tokens
    let n = 0
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type !== 'list_item_open') continue
      let k = i + 1
      // 子项（嵌套 list_item_open）与这一项的收尾都不算"第一段"：停在它们之前
      while (k < toks.length && toks[k].type !== 'list_item_close' && toks[k].type !== 'list_item_open') {
        if (toks[k].type === 'inline') break
        k += 1
      }
      if (k >= toks.length || toks[k].type !== 'inline') continue
      const first = toks[k].children?.[0]
      if (!first || first.type !== 'text') continue
      const m = TASK_PREFIX_RE.exec(first.content)
      if (!m) continue
      first.content = first.content.slice(m[0].length)
      const checked = m[1] !== ' '
      toks[i].attrJoin('class', 'task-list-item')
      toks[i].attrSet('data-task', checked ? m[1] : ' ')
      const box = new state.Token('kb_task', 'input', 0)
      box.meta = { ordinal: n, checked }
      toks.splice(k, 0, box)
      n += 1
      i = k // 这一项已经处理过，往后走（插入的那格不必再扫）
    }
  })
}

/** 数学：KaTeX（MathML 输出）—— 2026-11-13 起不再是「按原文显示」的降级档。
 *  四种写法（`$…$` / `$$…$$` / `\(…\)` / `\[…\]`）与三条防误伤都写在上面 `mathInlineRule` /
 *  `mathBlockRule` 里；KaTeX 自己抛错时才回落成原文 code，并**明说**这是渲染失败。 */
function installMath(md: MdInstance): void {
  md.inline.ruler.after('text', 'kb_math', mathInlineRule as never)
  md.block.ruler.before('fence', 'kb_math_block', mathBlockRule as never, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  })
  md.renderer.rules.kb_math = (tokens: any[], idx: number): string => {
    const raw = String(tokens[idx]?.content || '')
    const html = renderMathHtml(raw, false)
    return html
      ? `<span class="az-math-inline">${html}</span>`
      : `<code class="kb-math" title="公式渲染失败，按原文显示">${esc(raw)}</code>`
  }
  md.renderer.rules.kb_math_block = (tokens: any[], idx: number): string => {
    const raw = String(tokens[idx]?.content || '')
    const html = renderMathHtml(raw, true)
    return html
      ? `<div class="az-math-block">${html}</div>`
      : `<pre class="az-math-raw">${esc(raw)}</pre>`
  }
}

/** Obsidian 的高亮 `==文字==`（参照物那张标记表里 `highlight:{surroundingChars:"=="}`，
 *  渲染产物是 `<mark>`：包内 `.print .markdown-preview-view mark` 那条就是它的样式落点）。
 *  三条判据照它抄：里面不能是空白、贴边不能是空白或 `=`、**不跨行**（Obsidian 里换行不截断高亮，
 *  但我们的行内解析器本来就以块为单位，跨块不成对就当没写过）。
 *  配对靠"开记号先算出闭记号的绝对位置"，所以 `==a ==b== c==` 这种套娃不会互相吃掉。 */
function installHighlight(md: MdInstance): void {
  md.inline.ruler.before('text', 'kb_mark', (state: any, silent: boolean) => {
    const src = String(state.src ?? '')
    const pos: number = state.pos
    if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d) return false
    const stack: number[] = state.__kbMark ??= []
    if (stack.length && stack[stack.length - 1] === pos) {
      if (silent) return true
      state.push('mark_close', 'mark', -1).markup = '=='
      stack.pop()
      state.pos += 2
      return true
    }
    const lineEnd = src.indexOf('\n', pos)
    const seg = src.slice(pos + 2, lineEnd < 0 ? src.length : lineEnd)
    if (!seg || /^[\s=]/.test(seg)) return false
    let k = seg.indexOf('==')
    while (k > 0 && /\s/.test(seg[k - 1])) k = seg.indexOf('==', k + 1)
    if (k < 0) return false
    if (!seg.slice(0, k).trim()) return false
    if (silent) return true
    state.push('mark_open', 'mark', 1).markup = '=='
    stack.push(pos + 2 + k)
    state.pos += 2
    return true
  })
}

/** 需要外部引擎的围栏（mermaid 一类图表）：画不出来就把源码完整给出并说清楚，
 *  而不是吞成空白（用户会以为自己的图坏了）。 */
const ENGINE_FENCES = new Set(['mermaid', 'plantuml', 'uml', 'dot', 'graphviz'])
function needsEngine(lang: string): boolean {
  return ENGINE_FENCES.has(String(lang || '').toLowerCase())
}

// 两档各自装一次：新增一条规则只要改这一个函数，两档同时生效（这是把它抽出来的全部意义）
installKbRules(mdEscape)
installKbRules(mdRaw)

/** 消毒显式放行的属性：外链属性 + 知识库锚的派发依据（data-kb-* 是点击委托读的，不是装饰）。
 *  ⚠ 上一版这条注释写的是「DOMPurify 默认档案会剥 data-*」—— 本机实测是**假话**：
 *  不在清单里的 `data-new-thing` 也照样活下来（默认 ALLOW_DATA_ATTR 为真），
 *  所以我先把自己那条 data-kb-section 的缺失当成"抓到的真 bug"，单变量复测后否证了
 *  （真因是新测试文件忘了 `// @vitest-environment jsdom`，无 DOM 时 sanitize 原样返回输入）。
 *  这份清单因此是**显式承诺**而不是必需：哪天有人把 ALLOW_DATA_ATTR 关掉，
 *  没有它就是「链接点了没反应」而全仓没有一行代码说得出为什么。
 *  **全仓只这一处**消毒口与这一份参数 —— 两处参数早晚一边松一边紧，而 raw 档放行原始
 *  HTML 之后，这一道就是唯一那道墙（它的实际边界由 markdown-html-profile.test.ts ③ 组钉住）。 */
const SANITIZE_OPT = {
  ADD_ATTR: ['target', 'rel', 'data-kb-kind', 'data-kb-target', 'data-kb-section', 'data-kb-missing'],
}

/** 这一份文本走哪档：知识库口径（传了 env.kb）才放行原始 HTML；聊天与施工图照旧转义。 */
function profileOf(env?: MarkdownEnv): MdProfile {
  return env?.kb ? 'raw' : 'escape'
}

/**
 * @param env 传 env（知识库口径）时**不查缓存**：渲染结果取决于当次的解析器状态，
 *            文档增删改名后旧 HTML 里的跳转就成了过期事实。文档体量小、重绘不频繁，
 *            这一路不优化；聊天侧（无 env）继续走缓存。
 */
export function renderMarkdown(text: string, env?: MarkdownEnv): string {
  const src = typeof text === 'string' ? text : String(text ?? '')
  if (!src) return ''
  const profile = profileOf(env)
  const renderer = profile === 'raw' ? mdRaw : mdEscape
  // 键带档名：两档对同一段文本出的 HTML 本来就不是一回事，共键就是互相污染
  const key = `${profile}\u0000${src}`
  const cached = !env
  if (cached) {
    const hit = cache.get(key)
    if (hit !== undefined) return hit
  }
  let html = ''
  try {
    // 每次渲染一份自己的 env：格子计数器必须是这一次渲染的，而调用方那份可能是缓存过的对象
    const renderEnv: MarkdownEnv = env ? { ...env, __kbt: { table: -1, row: -1, col: -1, callout: -1 } } : {}
    html = DOMPurify.sanitize(renderer.render(src, renderEnv), SANITIZE_OPT)
  } catch {
    // 渲染器任何异常都不该把整块消息吞掉：退回转义纯文本 + 换行
    html = src.replace(/</g, '&lt;').replace(/\n/g, '<br/>')
  }
  if (cached) {
    if (cache.size > CACHE_MAX) cache.clear()
    cache.set(key, html)
  }
  return html
}

/** 测试/热重载用：清空渲染缓存 */
export function __clearMarkdownCache(): void {
  cache.clear()
}

/**
 * 代码块「复制」钮的事件委托处理器 —— 挂在各消费容器的 @click 上。
 * 渲染器只产出 DOM、不写内联事件（v-html 内容里的内联事件既难测也容易被消毒剥掉），
 * 但没有这个委托，「复制」就是个死按钮。单聊/群聊/输出板/知识库四处同一份。
 */
/**
 * 渲染出来的 markdown 里那两件事的**共一处点击委托**（四个消费方都调它：聊天窗、输出板、
 * 群消息、知识库阅读器）—— 名字里带 CodeCopy 是历史，今天它还管标注块的折叠：
 *  · 代码块右上角那颗「复制」；
 *  · `> [!note]-` 那一类**可折叠标注块**：点标题 = 收起/展开。
 * 折叠刻意**只改视图，不写文件**：Obsidian 的折叠也是视图态（它不会把你源码里的 `-` 改成 `+`），
 * 而这一屏的"改文件"必须经过草稿与保存那两下 —— 点一下就落盘是另一类事故。
 */
/**
 * 一次点击命中的**渲染产物里那一格锚**（`[[双链]]` / `#标签` / 表格格子），只负责"认出点了什么"，
 * 不负责"于是做什么" —— 做什么留给各块板自己决定（阅读器开格子编辑器、白板那三颗圆点要跳转、
 * 别处可能只读不给动作）。
 * 为什么要抽这一处：选择器与那几个 `data-kb-*` 属性名是渲染器定的形状，
 * 两处各写一遍就是"一边改了锚的类名、另一边点了没反应"那一族分裂（本仓在 pick-an-select 那条上
 * 为同一件事收过一次）。返回 `null` = 这一次点击不落在我管的东西上，调用方爱怎么处理都行。
 */
interface KbAnchorHit {
  el: HTMLElement
  /** `'doc'` = `[[双链]]`，`'tag'` = `#内联标签`，`'cell'` = 表格格子 */
  kind: 'doc' | 'tag' | 'cell'
  target: string
  /** `[[文档#小节]]` 的那一节；没有 = 空串 */
  section: string
  /** 断链（目标那篇还不存在）：Obsidian 语义是"点了就创建并打开" */
  missing: boolean
}

const KB_ANCHOR_SELECTOR = 'a.kb-inline, a.kb-embed, td[data-kbcell], th[data-kbcell]'

export function kbAnchorHit(ev: MouseEvent): KbAnchorHit | null {
  const t = ev.target as HTMLElement | null
  const hit = t?.closest?.(KB_ANCHOR_SELECTOR) as HTMLElement | null
  if (!hit) return null
  if (hit.tagName === 'TD' || hit.tagName === 'TH') {
    return { el: hit, kind: 'cell', target: hit.getAttribute('data-kbcell') || '', section: '', missing: false }
  }
  const a = hit as HTMLAnchorElement
  return {
    el: a,
    kind: a.getAttribute('data-kb-kind') === 'tag' ? 'tag' : 'doc',
    target: a.getAttribute('data-kb-target') || '',
    section: a.getAttribute('data-kb-section') || '',
    missing: !!a.getAttribute('data-kb-missing'),
  }
}

export function handleMarkdownClick(ev: MouseEvent): void {
  const target = ev.target as HTMLElement | null
  const title = target?.closest?.('.kb-callout.is-collapsible > .kb-callout-title, .kb-callout.is-collapsible .kb-callout-title') as HTMLElement | null
  if (title) {
    const box = title.closest('.kb-callout')
    if (box) {
      ev.preventDefault()
      box.classList.toggle('is-collapsed')
    }
    return
  }
  const btn = target?.closest?.('.code-copy-btn') as HTMLElement | null
  if (!btn) return
  const code = btn.closest('.code-block-wrap')?.querySelector('code')?.textContent ?? ''
  if (!code) return
  const written = navigator.clipboard?.writeText(code)
  if (!written) return
  void written.then(() => {
    const prev = btn.textContent || '复制'
    btn.textContent = '已复制'
    setTimeout(() => { btn.textContent = prev }, 1400)
  }).catch(() => { /* 剪贴板不可用：保持原文案 */ })
}
