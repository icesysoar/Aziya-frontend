/**
 * md-lite.ts — 说明文案用的 Markdown 子集解析器（零依赖、不产 HTML）。
 * 用户 2026-10-01：统一顶部问号 + 里面可用 Markdown（标题/列表/粗体），否则整合后是更长的流水账。
 * 不用 markdown-it+DOMPurify：本件在 mock 后端静态 import 可达图上，拖浏览器向包会重开「后端开机即崩」；
 * 且输出直接进 VNode 树，全程无 innerHTML/v-html，没有 XSS 面要消毒。
 * 子集：##/### 标题 · -/* 无序 · 1. 有序 · **粗体** · 行内代码 · 空行分段；不认的语法原样当文本。
 * ⚠ 零依赖（锁 help-tip ②-b）；块→VNode 映射住 components/md-blocks.ts。
 */

/**
 * 一个行内片段。**刻意把「片段」和「片段序列」分成两个名字**：
 * 只写一个 `MdInline = Array<…>` 的话，签名里 `MdInline` 与 `MdInline[]` 谁是谁
 * 全靠读实现，我这次就是按「一个片段」去写消费侧而被类型闸点出来的。
 */
export type MdSpan = { text: string; strong?: boolean; code?: boolean }
export type MdInline = MdSpan[]

export type MdBlock =
  | { type: 'h'; level: number; inline: MdInline }
  | { type: 'p'; inline: MdInline }
  | { type: 'ul'; items: MdInline[] }
  | { type: 'ol'; items: MdInline[] }

const HEADING_RE = /^(#{1,6})\s+(.*)$/
const UL_RE = /^[-*]\s+(.*)$/
const OL_RE = /^\d+[.)]\s+(.*)$/

/** 行内：`**粗体**` 与 `代码`；不认的原样留作文本（宁可少格式化，也不许吃掉用户的字） */
function parseInline(src: string): MdInline {
  const out: MdInline = []
  let rest = String(src ?? '')
  const push = (text: string, mark?: 'strong' | 'code') => {
    if (!text) return
    const last = out[out.length - 1]
    if (!mark && last && !last.strong && !last.code) last.text += text
    else out.push(mark === 'strong' ? { text, strong: true } : mark === 'code' ? { text, code: true } : { text })
  }
  while (rest.length) {
    const code = rest.match(/^`([^`\n]+)`/)
    if (code) { push(code[1], 'code'); rest = rest.slice(code[0].length); continue }
    const strong = rest.match(/^\*\*([^*\n]+)\*\*/)
    if (strong) { push(strong[1], 'strong'); rest = rest.slice(strong[0].length); continue }
    const next = rest.slice(1)
    const last = out[out.length - 1]
    if (last && !last.strong && !last.code) last.text += rest[0]
    else out.push({ text: rest[0] })
    rest = next
  }
  return out
}

/** 解析成块结构（空行分段；连续同类行并成一个列表块） */
export function parseMd(src: string): MdBlock[] {
  const lines = String(src ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks: MdBlock[] = []
  let para: string[] = []
  let ul: string[] = []
  let ol: string[] = []

  const flushPara = () => {
    if (!para.length) return
    blocks.push({ type: 'p', inline: parseInline(para.join(' ')) })
    para = []
  }
  const flushLists = () => {
    if (ul.length) { blocks.push({ type: 'ul', items: ul.map(parseInline) }); ul = [] }
    if (ol.length) { blocks.push({ type: 'ol', items: ol.map(parseInline) }); ol = [] }
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) { flushPara(); flushLists(); continue }
    const h = HEADING_RE.exec(line)
    if (h) { flushPara(); flushLists(); blocks.push({ type: 'h', level: h[1].length, inline: parseInline(h[2]) }); continue }
    const u = UL_RE.exec(line)
    if (u) { flushPara(); ol.length && (blocks.push({ type: 'ol', items: ol.map(parseInline) }), ol = []); ul.push(u[1]); continue }
    const o = OL_RE.exec(line)
    if (o) { flushPara(); ul.length && (blocks.push({ type: 'ul', items: ul.map(parseInline) }), ul = []); ol.push(o[1]); continue }
    flushLists()
    para.push(line)
  }
  flushPara()
  flushLists()
  return blocks
}

/**
 * 同一份文案的**纯文本**形态 —— 挂在触发件的 aria-label 上。
 * 读屏的人不该听到星号和反引号；而「文案只有一份」这条约定（§0 硬规则 2）要求它
 * 与浮层同源，所以这里从同一份输入派生，而不是再手写一句。
 */
export function mdToPlain(src: string): string {
  return String(src ?? '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^[-*]\s+/gm, '')
    .replace(/^\d+[.)]\s+/gm, '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}
