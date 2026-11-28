/**
 * lib/kb-links.ts — 知识库「内联标签 / 双链」语法唯一真相源
 * ============================================================================
 * 为什么单独立一个纯模块：同一套语法要被**三方**消费，各写一份必然漂移 ——
 *   ① 浏览器渲染（lib/markdown.ts 的 inline 规则，决定正文里哪些字变成可点的东西）；
 *   ② 服务端索引（mock 列表接口派生 inlineTags / links，决定标签面板计数与反链）；
 *   ③ 前端 store（标签索引、反链、点链接后跳到哪篇）。
 * 服务端那条 `[[双链]]` 正则原本只活在 mock/knowledge-store.ts 里，这里与它**逐字同语法**
 * （含 `[[目标|别名]]` 与 `[[目标#小节]]`），改语法必须同步改 rebuildKbLinks 的常量。
 * 零依赖、纯函数：node（mock 直跑 src 导入链）与 vitest 都能直接加载。
 * （唯一的 import 是同层的叶子 kb-outline 的 `isFenceLine` —— 「什么算代码围栏」也只许有一份判据。）
 * ⚠ 「谁是那篇文档」的反查口径（标题 > 文件名含/不含 .md > 别名，首见优先）也住本文件
 * （buildKbIndex）—— 服务端两处索引（rebuildKbLinks 写 related、buildKbGraph 连边）
 * 与浏览器一处（点链接跳哪篇）过去各写一份，实测形状是 **`[[文件名.md]]` 这种写法
 * 浏览器能跳、服务端报假断链**（服务端那份少了「含 .md」这一个键），所以三处现在共读同一个函数。
 * ============================================================================
 */
import { isFenceLine } from './kb-outline.ts'
/**
 * `[[目标]]` / `[[目标|显示别名]]` / `[[目标#小节]]`（三种写法都能认）。
 * 捕获组固定三位：1=目标、2=小节、3=别名 —— **这份语法只有这里一份**：
 * 服务端索引、渲染器（lib/markdown.ts 拿 `new RegExp(WIKI_LINK_RE.source, 'y')` 做 sticky
 * 扫描）、前端 store 全部由它派生。上一版 markdown.ts 自己抄了一遍同样的字面量，
 * 头注还写着「与 lib/kb-links.ts 同语法」—— 抄一份就有一次只改一边的机会，
 * 而这次要加 `#小节` 正好会撞上（改一边 = 渲染能带小节而索引把整串当目标，或反过来）。
 */
export const WIKI_LINK_RE = /\[\[([^\]|#]+)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g

/**
 * 一条 `[[…]]` 拆成三件事：去哪篇（target）、去哪节（section）、写什么字（alias）。
 * 认不出形状（不是 `[[…]]`）就整串当 target —— 调用方传进来的常常已经是剥掉括号的目标名。
 */
export function parseWikiTarget(raw: unknown): { target: string; section: string; alias: string } {
  const s = String(raw ?? '').trim()
  if (!s) return { target: '', section: '', alias: '' }
  const m = new RegExp(WIKI_LINK_RE.source, 'g').exec(s)
  if (m) {
    return {
      target: String(m[1] ?? '').trim(),
      section: String(m[2] ?? '').trim(),
      alias: String(m[3] ?? '').trim(),
    }
  }
  const body = s.replace(/^\[\[/, '').replace(/\]\]$/, '')
  const bar = body.indexOf('|')
  const head = bar < 0 ? body : body.slice(0, bar)
  const alias = bar < 0 ? '' : body.slice(bar + 1)
  const hash = head.indexOf('#')
  return {
    target: String(hash < 0 ? head : head.slice(0, hash)).trim(),
    section: hash < 0 ? '' : head.slice(hash + 1).trim(),
    alias: alias.trim(),
  }
}

/**
 * 正文里指向**非 markdown 文件**的引用 —— Obsidian 图上的 attachment 那一类。
 * 两种写法都吃：`![[图片.png]]`（含 `[[图片.png]]`）与 `![alt](路径)` / `[文字](路径)`。
 * 三条排除，每条都是"照他"而不是"图省事"：
 *  · **远端 URL 不算**：Obsidian 的图只连库内文件，`![pic](https://…)` 在他那边不出点。
 *    （实测我们库里恰恰全是这一类 —— 31 篇里 119 处外链图、0 处本地附件引用，
 *     所以今天这根开关打开是"0 个附件"，而不是凭空造一批点。）
 *  · 没有扩展名的不算：`[[某篇]]` 是笔记（或断链），不是附件。
 *  · `.md` / `.markdown` 结尾的不算。
 * 归一：剥 `./` 与前导 `/`、剥 `#小节`/`?查询`，按**文件名**并成一个点（同一张图被两篇引 = 一个附件点两根边）。
 */
export function extractAttachmentRefs(body: string): string[] {
  const text = String(body ?? '')
  const out: string[] = []
  const push = (raw: string) => {
    const t = String(raw || '').trim().replace(/[#?].*$/, '')
    // 协议先判**再**剥前导斜杠 —— 反过来的话 `//cdn.example.com/a.png` 会被剥成 `cdn.../a.png`
    // 而看起来像个库内相对路径（实测就是这么漏进来一个假附件）
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(t)) return
    const rel = t.replace(/^\.\//, '').replace(/^\/+/, '')
    if (!rel) return
    if (/\.(md|markdown)$/i.test(rel)) return
    if (!/\.[\w-]+$/.test(rel)) return
    const base = (rel.split('/').pop() || rel).trim()
    if (base && !out.includes(base)) out.push(base)
  }
  for (const m of text.matchAll(/!?\[\[([^\]|#]+)/g)) push(m[1])
  for (const m of text.matchAll(/!?\[[^\]]*\]\(\s*([^)\s]+)/g)) push(m[1])
  return out
}

/**
 * 内联 `#标签`，支持嵌套 `#领域/子域`。三道门槛（都是实测踩出来的）：
 *   · 前一个字符不能是 `#` 或单词字符 ⇒ `## 标题`、`C#`、`issue#12` 不算标签；
 *   · `#` 后必须紧跟字母/下划线 ⇒ `#123`（纯数字）不是标签（Obsidian 同规则）；
 *   · 尾部的 `/` `-` 去掉 ⇒ `#a/` 归一成 `a`。
 */
const INLINE_TAG_RE = /(^|[^\w#])#(\p{L}_?[\p{L}\p{N}_/-]*)/gu

/** 正文里的 [[双链]] 目标（去重、保序、剥别名与小节） */
export function extractWikiLinks(body: string): string[] {
  // 去重发生在**剥掉小节之后**：[[甲#一节]] 与 [[甲#二节]] 是两条引用（改名时要重写两处），
  // 但在「这篇指向哪些篇」这一问下只算一条边 —— 直接 map 不去重就会给同一篇画出两条重边。
  const out: string[] = []
  for (const r of extractWikiRefs(body)) if (!out.includes(r.target)) out.push(r.target)
  return out
}

/**
 * 正文里的 [[双链]] 引用，**带小节**：`[[向量库#选型]]` → { target:'向量库', section:'选型' }。
 * 去重键是 target+section 这一对 —— 同一篇的两个不同小节是两条引用（改名时要重写两处，
 * 按 target 去重就会漏掉一处而把 `[[旧名#第二节的]]` 留在正文里）。
 */
export function extractWikiRefs(body: string): Array<{ target: string; section: string }> {
  const out: Array<{ target: string; section: string }> = []
  const re = new RegExp(WIKI_LINK_RE.source, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(String(body ?? '')))) {
    const target = String(m[1] || '').trim()
    const section = String(m[2] || '').trim()
    if (!target) continue
    if (out.some((r) => r.target === target && r.section === section)) continue
    out.push({ target, section })
  }
  return out
}

/**
 * 正文里的内联标签（不含 frontmatter 的 tags，那是属性不是内联）。
 * ⚠️ 先把 [[…]] 整段挖掉再扫 —— 否则 `[[某页#小节]]` 里的 `#小节` 会被当成标签。
 * 与渲染侧的已知差异：本函数是**粗粒度文本扫描**，认不出代码块里的 `#注释`；
 * 渲染侧走 markdown-it 的 inline 流，代码块里不会变链接。索引宁多勿漏，
 * 点进去是「筛选」而不是「跳转」，多一个候选不会误导阅读。
 */
export function extractInlineTags(body: string): string[] {
  const src = String(body ?? '').replace(new RegExp(WIKI_LINK_RE.source, 'g'), ' ')
  const out: string[] = []
  const re = new RegExp(INLINE_TAG_RE.source, 'gu')
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    const t = normalizeTag(m[2])
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

/** 标签归一：去前导 #、去尾部分隔符、压掉空格；**显示用原样，键用 lowercase** */
export function normalizeTag(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[/\-\s]+$/, '')
}
export const tagKeyOf = (tag: string): string => normalizeTag(tag).toLowerCase()

/** 反查键：标题 > 文件名(含/不含 .md) > 别名，**首见优先**（与服务端 buildKbGraph 同口径） */
export interface KbIndexEntry { name: string; title: string }

export function buildKbIndex(rows: Array<{ name?: string; title?: string; aliases?: string[] }>): Map<string, KbIndexEntry> {
  const index = new Map<string, KbIndexEntry>()
  const put = (key: unknown, e: KbIndexEntry) => {
    const k = String(key ?? '').trim().toLowerCase()
    if (k && !index.has(k)) index.set(k, e)
  }
  for (const r of rows || []) {
    const name = String(r?.name || '')
    if (!name) continue
    const e: KbIndexEntry = { name, title: String(r?.title || name) }
    put(e.title, e)
    put(name, e)
    put(name.replace(/\.md$/, ''), e)
    for (const a of Array.isArray(r?.aliases) ? r.aliases : []) put(a, e)
  }
  return index
}

/**
 * `[[目标]]` → 文档；解析不到 = 断链（渲染侧据此标记，不静默当真链接）。
 * 目标名先过 parseWikiTarget 剥掉 `#小节` 与 `|别名` —— 与小节无关：跳到哪篇看目标，
 * 跳到哪一节是调用方的第二步。
 */
export function resolveKbTarget(raw: unknown, index: Map<string, KbIndexEntry>): KbIndexEntry | null {
  const k = parseWikiTarget(raw).target.toLowerCase()
  return k ? index.get(k) || null : null
}

/**
 * 把正文里指向旧目标的 `[[…]]` 换成新目标，**#小节 与 |别名 原样保留**
 * （改名要动的是「去哪篇」，不是「这一节叫什么」也不是「人给它起的显示名」）。
 *
 * 命中口径与 buildKbIndex 同源：大小写不敏感、含/不含 .md 都算同一个旧名 —— 少一种写法，
 * 改完就会留下一条「看着改过了其实还指着旧名」的引用，而 rebuildKbLinks 会把它记成断链。
 * 不命中就一字不改（改名不许顺手改掉别人的文字）。返回 count = 真改了几处。
 */
export function rewriteWikiTargets(
  body: string,
  renames: Map<string, string>,
): { text: string; count: number; left: string[] } {
  const src = String(body ?? '')
  let count = 0
  const left: string[] = []
  if (!src || !renames.size) return { text: src, count: 0, left }
  const re = new RegExp(WIKI_LINK_RE.source, 'g')
  // **代码块里的 [[旧名]] 不是链接**：它可能是「双链语法」这篇文档自己的示例文字，
  // 改它就是改掉用户写的字。判 fence 的那条正则与大纲解析共用一处（kb-outline 的
  // isFenceLine）—— 两份「什么算围栏」迟早一边认 ``` 一边不认 ~~~。
  const lines = src.split('\n')
  let inFence = false
  let changed = false
  const mapped = lines.map((line) => {
    if (isFenceLine(line)) {
      inFence = !inFence
      return line
    }
    if (inFence) return line
    const next = line.replace(re, (whole, target: string, section: string, alias: string) => {
      const key = String(target ?? '').trim().toLowerCase()
      const to = renames.get(key)
      if (!to || key === String(to).toLowerCase()) return whole
      count++
      let out = `[[${to}`
      const sec = String(section ?? '').trim()
      const al = String(alias ?? '').trim()
      if (sec) out += `#${sec}`
      if (al) out += `|${al}`
      return `${out}]]`
    })
    if (next !== line) changed = true
    return next
  })
  const text = changed ? mapped.join('\n') : src
  // 复扫一遍：还留着旧名的就是「改了但没改完」（例如出现在代码块里的 [[旧名]]，
  // 语法层不认它，但人看得见 —— 说出来比默默少改一处好）
  for (const m of text.matchAll(new RegExp(WIKI_LINK_RE.source, 'g'))) {
    const k = String(m[1] ?? '').trim().toLowerCase()
    if (renames.has(k) && !left.includes(String(m[1]).trim())) left.push(String(m[1]).trim())
  }
  return { text, count, left }
}

/**
 * 反链索引：一篇 → **谁在正文里引用了它**（Obsidian 的 Backlinks 那一栏，Base 的 `file.backlinks` 同一个口）。
 *
 * 为什么要有这一份而不是各调用方自己 filter 一遍清单：「谁指着我」这件事此前只有浏览器侧
 * `kb-store` 那一条 computed（拿 `f.links` 逐篇 resolveKbTarget），而服务端要一份同样的数时
 * 只能照抄一遍循环 —— 两份实现早晚一份认别名一份不认（本仓为「同一判据两处各写」付过多次学费，
 * 见 rebuildKbLinks 与 buildKbGraph 上方那段）。现在浏览器与服务端都调这一个函数，输入形状两种都收：
 * `links`（清单里那份从正文现抽的原始 `[[目标]]`）与 `related`（盘上那篇存下来的 related）
 * 是同一件事的两种住处，`??` 取先在场的那个而不是合并 —— 合并会让「正文里删掉的引用」
 * 仍被盘上那份旧 related 撑着，而 Obsidian 的反链说的是**现在**谁指着我。
 *
 * 口径与 backlinkContextOf / buildKbGraph 同源（buildKbIndex + resolveKbTarget：标题 > 文件名
 * 含/不含 .md > 别名，大小写不敏感）；自链不算反链，同一篇引用两次只记一次，返回按传入行序。
 */
export interface BacklinkRow {
  name?: unknown
  title?: unknown
  aliases?: unknown
  links?: unknown
  related?: unknown
}

export function buildBacklinkIndex(rows: BacklinkRow[]): Map<string, string[]> {
  const list = Array.isArray(rows) ? rows : []
  const index = buildKbIndex(list.map((r) => ({
    name: String(r?.name ?? ''),
    title: String(r?.title ?? ''),
    aliases: (Array.isArray(r?.aliases) ? r!.aliases : []).map(String),
  })))
  const out = new Map<string, string[]>()
  for (const r of list) {
    const src = String(r?.name ?? '')
    if (!src) continue
    const raw = Array.isArray(r?.links) ? r!.links : Array.isArray(r?.related) ? r!.related : []
    for (const target of raw) {
      const hit = resolveKbTarget(target, index)
      if (!hit || hit.name === src) continue
      const at = out.get(hit.name)
      if (!at) out.set(hit.name, [src])
      else if (!at.includes(src)) at.push(src)
    }
  }
  return out
}

/**
 * 反链的引用上下文（Obsidian Backlinks 面板语义：不只给文件名，还给引用它的那一行）。
 * 逐行扫描 `[[…]]`，第一处「解析后指向 self」的行即引用行，整行原样返回（去首尾空白、
 * 压掉前导列表/标题记号留给展示层截断）；没有则返回 null（调用方如实退化为只显文件名）。
 * 纯函数零 I/O：正文由调用方供给（store 里懒加载 + 缓存），index 复用 buildKbIndex。
 */
export function backlinkContextOf(body: string, selfName: string, index: Map<string, KbIndexEntry>): string | null {
  const text = String(body ?? '')
  if (!text.trim() || !selfName) return null
  const re = new RegExp(WIKI_LINK_RE.source, 'g')
  for (const line of text.split(/\r?\n/)) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(line))) {
      const hit = resolveKbTarget(m[1], index)
      if (hit && hit.name === selfName) {
        return line.trim() || null
      }
    }
  }
  return null
}

/**
 * 「复制双链」该写什么字（Obsidian 的 Copy link 语义）。
 *
 * 按**文件名**（去 .md）而不是标题 —— 改名由 renameKbDoc 跟着重写所有引用，而**改标题不会**：
 * 拿 `[[标题]]` 复制出去的链接，在那篇档下次只改标题时就当场断，而且没人会知道是谁断的。
 * 文件名也读不到（清单里那行的 name 空了）才回落标题，两种都没有就交回空串
 * —— 「没有可复制的链接」与「复制了一个空链接」的下一步动作相反。
 */
export function wikiLinkTextOf(row: { name?: string; title?: string } | null | undefined): string {
  const base = String(row?.name ?? '').trim().replace(/\.md$/i, '')
  if (base) return `[[${base}]]`
  const t = String(row?.title ?? '').trim()
  return t ? `[[${t}]]` : ''
}
