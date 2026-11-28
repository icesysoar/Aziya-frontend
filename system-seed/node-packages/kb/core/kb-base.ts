/**
 * lib/kb-base.ts — Obsidian **Bases**（`.base`）的读法与查询引擎（用户 2026-10-05：「知识库里也要有 Base 表视图」）。
 * 规格读自 obsidian-bases 参考页（不是我猜的形状）：顶层 `filters`（全局）/ `formulas` / `properties` / `summaries` / `views`（type/name/limit/groupBy/sortBy/filters/order/summaries）；
 * 属性三源 = 笔记属性（`status` 或 `note.status`）/ `file.*` / `formula.<名>`；过滤器为串或 `and:`/`or:`/`not:` 递归对象，支持 `== != > < >= <=` 与
 * `file.hasTag()` / `inFolder()` / `hasLink()`；日期相减得 **Duration**（取 `.days`/`.hours` 才是数），`now()` / `today()` / `date()` 可带偏移。
 * 规格外形状一律**不猜**：认不出记进 problems 并点名哪一格（不是静默 false —— §1.6「没生效」与「判过了」是两句话）。
 * 纯函数、零 I/O、浏览器与后端共读一份；`file.etags`/`cssClasses` 等无对应数据的键照常解析、取到 null，列上如实显示「没有数据来源」。
 */

import { kindOfProp, type PropKind } from './kb-props.ts'
/* ─────────────────────────── 1. 文档模型 ─────────────────────────── */

export interface BaseProblem { where: string; message: string }

export interface BaseView {
  type: string
  name: string
  limit?: number
  /** 分组属性（规格里是对象 {property, direction}，也收裸串） */
  groupBy?: string
  direction?: 'ASC' | 'DESC'
  /**
   * 排序：属性名串，`-名` 表降序 —— **这是本仓内部那一份形状**。
   * 对外读的时候它来自原版的 `sort: [{property, direction: 'ASC'|'DESC'}]`（现读 v1.12.7：
   * 每视图的键是 `type/name/filters/groupBy/order/sort/limit/summaries`，**没有** sortBy/orderBy），
   * `sortBy` 与 `orderBy` 只是存量文件里我们的旧写法，仍然接受（读得到才谈得上同一份文件）。
   * 写侧仍走 sortBy：改成写 `sort` 会动到盘上那些既有 `.base`，属格式裁定，另卡跟。
   */
  sortBy?: string[]
  /** 显示哪些列（含 formula.* 与 file.*）；缺省 = 全部属性 + file.name */
  order?: string[]
  /**
   * 卡片墙（type: cards）的**样式旋钮**（Obsidian Bases 规格里的那几格，2026-11-18 补齐）：
   * `image` = 用哪一列当封面（`note.封面` 与裸 `封面` 同义，参照物里裸属性名就是 `note.` 那一支）、
   * `imageFit` = `contain`（缺省 = 裁切铺满）、`imageAspectRatio` = 封面宽高比、`cardSize` = 卡宽（px）。
   * 缺省 = 不摆封面、卡宽走板内的默认档。**写下去不生效才是真坑**：用户在 .base 里写了
   * 一格样式、屏上不动 ⇒ 用户以为是自己写错了列名。
   */
  image?: string
  imageFit?: 'contain'
  imageAspectRatio?: number
  cardSize?: number
  filters?: unknown
  /** 列 → 汇总名（Sum / Average / Count / ...） */
  summaries?: Record<string, string>
  /** 公式 → 汇总（规格里 summaries 也可直接给表达式串） */
  summaryFormulas?: Record<string, string>
  /**
   * 只有 `type: rollup`（本仓自加的第五种画法，用户 2026-10-09 第 5、6 条：
   * 「里程碑可以在现在这 4 个样式看看怎么接近，如果没办法就原创一个」）用：
   * **拿哪一列做值分布**（例如 `status` ⇒ 这一组里 active 3 / compiled 12）。
   * 没写就只报条数 —— 分布与完成率都是"declared 了才算得出"的东西，不猜。
   */
  rollup?: string
  /** rollup 那一档里，`rollup` 那一列取哪些值算"已完成"（逗号串，如 `done,absorbed`）。空 = 不算完成率 */
  done?: string[]
  /** 完成率按哪一列判（缺省 = 用 `rollup` 那一列）；只有与 `done` 同时给出才算得出完成率 */
  doneProp?: string
}

export interface KbBase {
  filters?: unknown
  formulas: Record<string, string>
  properties: Record<string, BaseProperty>
  /** 关系列：`relation.<名>` 读哪一格 frontmatter（通常是 `children` / `parent`），
   *  值里的 `[[双链]]` 解析成同库的文档名。缺省 = 没有关系列。 */
  relations?: Record<string, BaseRelation>
  /** 汇总列：按关系找到子文档，读它的某一格（如 Status）算 done/total 与百分比。
   *  缺省 = 没有汇总列；分页/排序/搜索都把它当普通一格字符串。 */
  rollups?: Record<string, BaseRollup>
  views: BaseView[]
}
export interface BaseProperty { displayName?: string; type?: string; width?: number; numbers?: string }
export interface BaseRelation { displayName?: string; from: string }
export interface BaseRollup { displayName?: string; relation: string; prop: string; done: string[] }

/** `.base` 的读法。文件整体就是 YAML（没有 frontmatter 那两道 `---`），所以这里**不**复用
 *  lib/kb-frontmatter 那份「键值一行一 JSON」读法 —— 它只保证一层标量映射，而 Base 要
 *  list-of-maps（views 一项里再嵌 order/summaries）。两套各读各的形状，比一份读法硬撑两种文件安全的
 *  多：那 197 篇文档的头部不能因为我要支持 Base 就被换一台解析器。 */
export function parseBase(text: string): { base: KbBase | null; problems: BaseProblem[] } {
  const problems: BaseProblem[] = []
  const root = readBlock(String(text ?? ''), problems)
  if (root === null || typeof root !== 'object' || Array.isArray(root)) {
    if (!problems.some((p) => p.where === '(整份文件)')) {
      problems.push({ where: '(整份文件)', message: '一份 .base 顶层必须是属性表（filters / formulas / properties / views）' })
    }
    return { base: null, problems }
  }
  const map = root as Record<string, unknown>
  const unknownKeys = Object.keys(map).filter((k) => !TOP_KEYS.includes(k))
  for (const k of unknownKeys) problems.push({ where: k, message: '不认识的顶层键，本次读不到它的含义（不猜、也不当没有）' })
  const viewsRaw = map.views
  const views: BaseView[] = []
  if (viewsRaw === undefined || viewsRaw === null) {
    problems.push({ where: 'views', message: '这份 Base 没有定义任何视图 —— 界面上会是空的' })
  } else if (!Array.isArray(viewsRaw)) {
    problems.push({ where: 'views', message: 'views 必须是一串视图对象' })
  } else {
    viewsRaw.forEach((v, i) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) {
        problems.push({ where: `views[${i}]`, message: '这一项不是视图对象，跳过' })
        return
      }
      const o = v as Record<string, unknown>
      const name = String(o.name ?? `视图 ${i + 1}`)
      const type = String(o.type ?? 'table')
      if (!VIEW_TYPES.includes(type)) problems.push({ where: `views[${i}] (${name})`, message: `视图类型「${type}」我还没实现，这一视图会报空而不是画错（已支持：${VIEW_TYPES.join('/')}）` })
      const limit = o.limit === undefined ? undefined : Number(o.limit)
      if (limit !== undefined && !Number.isFinite(limit)) problems.push({ where: `views[${i}] (${name})`, message: `limit「${String(o.limit)}」不是数字，按不设限处理` })
      views.push({
        type,
        name,
        limit: limit !== undefined && Number.isFinite(limit) ? limit : undefined,
        groupBy: groupByOf(o.groupBy, `views[${i}] (${name})`, problems),
        direction: String(o.groupBy && typeof o.groupBy === 'object' ? (o.groupBy as Record<string, unknown>).direction ?? '' : '').toUpperCase() === 'DESC' ? 'DESC' : 'ASC',
        sortBy: baseSortOf(o, `views[${i}] (${name})`, problems),
        order: strList(o.order, `views[${i}] (${name}).order`, problems),
        filters: o.filters,
        // 卡片墙的四格样式旋钮（image / imageFit / imageAspectRatio / cardSize）：写了就得算数。
        // 档位照抄参照物（现读 obsidian.asar 的 cards view：`getViewOptions` 里 cardSize 是
        // min 50 / max 800 / default 200，imageFit 只认 contain，imageAspectRatio 缺省 1）——
        // 自己另定一档范围，同一份 .base 在两个应用里会长出两种样子。
        image: typeof o.image === 'string' && o.image.trim() ? o.image.trim() : undefined,
        imageFit: String(o.imageFit ?? '').trim().toLowerCase() === 'contain' ? 'contain' : undefined,
        imageAspectRatio: numKnob(o.imageAspectRatio, 0.05, 20, `views[${i}] (${name}).imageAspectRatio`, problems),
        cardSize: numKnob(o.cardSize, 50, 800, `views[${i}] (${name}).cardSize`, problems),
        // 第五种画法 rollup 的三格（只有 type 是 rollup 时界面上才用得到；别的类型带着这两格也不报错 ——
        // 它们是"这一组怎么算"的说明，不是画法本身）
        rollup: typeof o.rollup === 'string' ? o.rollup.trim() : undefined,
        done: strList(o.done, `views[${i}] (${name}).done`, problems),
        doneProp: typeof o.doneProp === 'string' ? o.doneProp.trim() : undefined,
        summaries: summaryMap(o.summaries, `views[${i}] (${name}).summaries`, problems),
        summaryFormulas: summaryMap(map.summaries, 'summaries', problems),
      })
    })
  }
  const formulas: Record<string, string> = {}
  if (map.formulas !== undefined && map.formulas !== null) {
    if (typeof map.formulas !== 'object' || Array.isArray(map.formulas)) problems.push({ where: 'formulas', message: 'formulas 必须是「名字: 表达式」的属性表' })
    else for (const [k, v] of Object.entries(map.formulas as Record<string, unknown>)) {
      if (v === null || v === undefined) { problems.push({ where: `formulas.${k}`, message: '这一条公式没有表达式' }); continue }
      formulas[k] = String(v)
    }
  }
  const properties: Record<string, BaseProperty> = {}
  if (map.properties !== undefined && map.properties !== null) {
    if (typeof map.properties !== 'object' || Array.isArray(map.properties)) problems.push({ where: 'properties', message: 'properties 必须是属性表' })
    else for (const [k, v] of Object.entries(map.properties as Record<string, unknown>)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) properties[k] = v as BaseProperty
      else properties[k] = { displayName: String(v ?? '') }
    }
  }
  // ── relations / rollups（2026-11-17 人生规划重构）：两种写法都收 ──
  //   relation: { 月度: { displayName, from: children } }  或  月度: children
  //   rollup:   { 完成进度: { displayName, relation: children, prop: Status, done: [完成, 已吸收] } }
  // 关系/汇总都不是"第二份数据"：它们只是把同一库里的 frontmatter 双链读出来、把子页的 status 数一遍。
  const relations: Record<string, BaseRelation> = {}
  if (map.relations !== undefined && map.relations !== null) {
    if (typeof map.relations !== 'object' || Array.isArray(map.relations)) problems.push({ where: 'relations', message: 'relations 必须是「名字: { from: 属性名 }」的属性表' })
    else for (const [k, v] of Object.entries(map.relations as Record<string, unknown>)) {
      const o = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { from: v }
      const from = String(o.from ?? '').trim()
      if (!from) { problems.push({ where: `relations.${k}`, message: '这一条关系没写 from（读哪一格 frontmatter）' }); continue }
      relations[k] = { from, ...(o.displayName !== undefined ? { displayName: String(o.displayName) } : {}) }
    }
  }
  const rollups: Record<string, BaseRollup> = {}
  if (map.rollups !== undefined && map.rollups !== null) {
    if (typeof map.rollups !== 'object' || Array.isArray(map.rollups)) problems.push({ where: 'rollups', message: 'rollups 必须是「名字: { relation, prop, done }」的属性表' })
    else for (const [k, v] of Object.entries(map.rollups as Record<string, unknown>)) {
      const o = v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { relation: v }
      const relation = String(o.relation ?? o.from ?? '').trim()
      const prop = String(o.prop ?? o.property ?? 'Status').trim() || 'Status'
      const doneRaw = o.done
      const done = Array.isArray(doneRaw)
        ? doneRaw.map((x) => String(x).trim()).filter(Boolean)
        : String(doneRaw ?? '').split(/[,，;；]/).map((x) => x.trim()).filter(Boolean)
      if (!relation) { problems.push({ where: `rollups.${k}`, message: '这一条汇总没写 relation（按哪一格关系找子页）' }); continue }
      rollups[k] = { relation, prop, done, ...(o.displayName !== undefined ? { displayName: String(o.displayName) } : {}) }
    }
  }
  return { base: { filters: map.filters, formulas, properties, relations, rollups, views }, problems }
}

const TOP_KEYS = ['filters', 'formulas', 'properties', 'relations', 'rollups', 'summaries', 'views']
// kanban（看板）2026-10-09 收编：列 = 分组值，卡片拖着换列 = 改那一篇的分组属性。
// 本机 Obsidian（resources/obsidian.asar）的 Bases 内核只注册 table/cards/list 三种，
// 拖拽那一段没有可抄的判据（全 asar 零个 bases-*drag* 类）—— 这一型是我们自己的延伸，
// 分组/渲染口径仍与 cards/list 共用同一份 groups（§0 硬规则 2：一份分组不各算两遍）。
const VIEW_TYPES = ['table', 'cards', 'list', 'kanban', 'rollup', 'calendar']

function strList(v: unknown, where: string, problems: BaseProblem[]): string[] | undefined {
  if (v === undefined || v === null) return undefined
  if (Array.isArray(v)) return v.map((x) => String(x))
  if (typeof v === 'string') return [v]
  problems.push({ where, message: '这一格要的是名字列表，读到的不是（已忽略这一格，不影响别的列）' })
  return undefined
}

/** 视图级数值旋钮（cardSize / imageAspectRatio）：没写 ⇒ undefined（界面走默认档），
 *  写了而读不出或在档外 ⇒ **点名**并回默认档。静默吞掉那一格，人只会以为自己列名写错了。 */
function numKnob(v: unknown, min: number, max: number, where: string, problems: BaseProblem[]): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  if (!Number.isFinite(n)) {
    problems.push({ where, message: `「${String(v)}」不是数字，这一格按默认档处理` })
    return undefined
  }
  if (n < min || n > max) {
    problems.push({ where, message: `「${n}」不在 ${min}–${max} 这一档（照参照物 Obsidian 的取值范围），按默认档处理` })
    return undefined
  }
  return n
}

function summaryMap(v: unknown, where: string, problems: BaseProblem[]): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'object' || Array.isArray(v)) {
    problems.push({ where, message: 'summaries 必须是「列名: 汇总名」的属性表' })
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = String(val ?? '')
  return out
}

function groupByOf(v: unknown, where: string, problems: BaseProblem[]): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v === 'string') return v
  if (typeof v === 'object' && !Array.isArray(v)) {
    const p = (v as Record<string, unknown>).property
    if (typeof p === 'string' && p) return p
    problems.push({ where, message: 'groupBy 对象里要有 property 这一格才知道按什么分组' })
    return undefined
  }
  problems.push({ where, message: 'groupBy 读不出形状（串或 {property, direction}）' })
  return undefined
}

/* ───────────── 2. Base 专用 YAML 读法（缩进式，list-of-maps） ───────────── */

interface L { indent: number; text: string }

function readBlock(src: string, problems: BaseProblem[]): unknown {
  const lines: L[] = []
  src.split(/\r?\n/).forEach((raw) => {
    const t = stripComment(raw)
    if (!t.trim()) return
    lines.push({ indent: /^[ ]*/.exec(t)![0].length, text: t.trim() })
  })
  if (!lines.length) return null
  const [value] = readNode(lines, 0, lines[0].indent, problems)
  return value
}

/** 行尾 `#` 只在**引号外**且前面有空白时才是注释（YAML 规则）；值里的 `#` 要留着。
 *  双引号串里的 `\"` 是转义不是封口 —— 不认这一层，`k: "if(a == \"x # y\", 1, 0)"` 会从 `#` 处
 *  被当注释截掉（我们自己的公式写回就会撞上这一条：值里带 `#` 时必须加引号，加了引号又读不回来）。 */
function stripComment(line: string): string {
  let q = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (q) {
      if (q === '"' && ch === '\\') { i++; continue }
      if (ch === q) q = ''
      continue
    }
    if (ch === '"' || ch === "'") { q = ch; continue }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i)
  }
  return line
}

function readNode(lines: L[], start: number, indent: number, problems: BaseProblem[]): [unknown, number] {
  if (start >= lines.length) return [null, start]
  if (lines[start].text.startsWith('- ') || lines[start].text === '-') return readSeq(lines, start, indent, problems)
  return readMap(lines, start, indent, problems)
}

/**
 * 序列项的读法：`- k: v` 与它下面的同级键，YAML 对齐的是**短横线之后那一列**（indent + 2），
 * 不是短横线本身。所以先把首项归一化成同一列上的一行，再把「这一项的所有行」整体交给
 * readMap / readSeq 读 —— 不做这个归一化，第二行的同级键会被当成第一行键的跨行续值吃掉
 * （我第一版就是这样把 views 里的 `name:` 整格弄丢的，表现是"视图没有名字"而不是"读不出"）。
 */
function readSeq(lines: L[], start: number, indent: number, problems: BaseProblem[]): [unknown[], number] {
  const out: unknown[] = []
  let i = start
  while (i < lines.length) {
    const ln = lines[i]
    if (ln.indent < indent) break
    if (ln.indent > indent) { problems.push({ where: `第 ${i + 1} 行`, message: '序列里出现比这一项更深、又不挂在任何键下面的行，读不出（已跳过这一行，不影响其它项）' }); i++; continue }
    if (!ln.text.startsWith('-')) break
    const itemCol = indent + 2
    const rest = ln.text.slice(1).trim()
    i++
    const body: L[] = []
    while (i < lines.length && lines[i].indent >= itemCol) { body.push(lines[i]); i++ }
    if (!rest) {
      if (!body.length) { out.push(null); continue }
      out.push(readNode(body, 0, body[0].indent, problems)[0])
      continue
    }
    if (KEY_LINE_S.test(rest) && !/^["'[{]/.test(rest)) {
      const joined: L[] = [{ indent: itemCol, text: rest }, ...body]
      out.push(readMap(joined, 0, itemCol, problems)[0])
      continue
    }
    if (rest.startsWith('- ')) {
      const joined: L[] = [{ indent: itemCol, text: rest }, ...body]
      out.push(readSeq(joined, 0, itemCol, problems)[0])
      continue
    }
    // 标量项；它下面若还有更深的行就是写坏了的 YAML，点名而不是丢掉
    if (body.length) problems.push({ where: `第 ${i + 1} 行前`, message: `标量项「${rest.slice(0, 24)}」下面跟着更深的内容，那些行读不出（已跳过）` })
    out.push(scalar(rest))
  }
  return [out, i]
}

const KEY_LINE_S = /^([^:#]+):(?:[ \t]+(.*))?$/

function readMap(lines: L[], start: number, indent: number, problems: BaseProblem[]): [Record<string, unknown>, number] {
  const out: Record<string, unknown> = {}
  let i = start
  while (i < lines.length) {
    const ln = lines[i]
    if (ln.indent < indent) break
    if (ln.indent > indent) { problems.push({ where: `第 ${i + 1} 行`, message: '这里的缩进比上一层还深而上面不是键，读不出（已跳过这一行）' }); i++; continue }
    if (ln.text.startsWith('- ')) break
    const m = KEY_LINE_S.exec(ln.text)
    if (!m) { problems.push({ where: `第 ${i + 1} 行`, message: `不是「键: 值」也不是序列项：${ln.text.slice(0, 40)}` }); i++; continue }
    const key = m[1].trim()
    const inline = (m[2] || '').trim()
    i++
    const block: L[] = []
    while (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && lines[i].text.startsWith('- ') && !inline))) { block.push(lines[i]); i++ }
    if (!block.length) { out[key] = inline ? scalar(inline) : null; continue }
    out[key] = resolveInline(inline, block, problems)
  }
  return [out, i]
}

function resolveInline(inline: string, block: L[], problems: BaseProblem[]): unknown {
  if (block.length && (block[0].text.startsWith('- ') || block[0].text === '-')) {
    const inner = block[0].indent
    const [v] = readSeq(block, 0, inner, problems)
    if (inline) { problems.push({ where: inline.slice(0, 24), message: '同一格既有行内值又有下面的序列，按序列读（行内那半截丢弃）' }); return v }
    return v
  }
  if (block.length && !inline) {
    const [v] = readMap(block, 0, block[0].indent, problems)
    return v
  }
  return scalar(inline)
}

/** 标量：引号串 / flow 序列 / flow 映射 / 数字 / 裸串。
 *  与 frontmatter 那份标量读法的规则一致（同一件事不两处规则），但这里不 import 它 ——
 *  那份要求「每行一个 JSON 值」的历史方言在本仓里是**文档头部**的形状，Base 文件不是文档头部。 */
function scalar(v: string): unknown {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (s === 'null' || s === '~') return null
  if (s === 'true' || s === 'false') return s === 'true'
  if (s.startsWith('"')) return dq(s)
  if (s.startsWith("'")) return sq(s)
  if (s.startsWith('[')) return flowSeq(s)
  if (s.startsWith('{')) return flowMap(s)
  if (/^-?(?:0|[1-9]\d*)$/.test(s)) return Number(s)
  if (/^-?(?:\d+\.\d*|\d+)(?:[eE][+-]?\d+)?$/.test(s)) return Number(s)
  return s
}
function dq(s: string): string {
  if (s.length >= 2 && s.endsWith('"')) { try { return JSON.parse(s) as string } catch { return s.slice(1, -1) } }
  return s.slice(1)
}
function sq(s: string): string {
  if (s.length >= 2 && s.endsWith("'") && !s.endsWith("''")) return s.slice(1, -1).replace(/''/g, "'")
  return s.slice(1).replace(/''/g, "'")
}
function flowSeq(s: string): unknown[] {
  const body = s.replace(/^\[/, '').replace(/\]\s*$/, '').trim()
  if (!body) return []   // `[]` 是空表，不是 [null]
  return splitTop(body).map((x) => scalar(x.trim()))
}
function flowMap(s: string): Record<string, unknown> {
  const body = s.replace(/^\{/, '').replace(/\}\s*$/, '')
  const out: Record<string, unknown> = {}
  for (const part of splitTop(body)) {
    const i = part.indexOf(':')
    if (i < 0) continue
    out[part.slice(0, i).trim().replace(/^["']|["']$/g, '')] = scalar(part.slice(i + 1))
  }
  return out
}
/** 按深度与引号切顶层逗号 —— 字符类正则糊不了：`["a,b", "c"]` 会断在引号里 */
function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0, q = '', cur = ''
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) { cur += ch; if (ch === q) q = ''; continue }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue }
    if (ch === '[' || ch === '{') depth++
    if (ch === ']' || ch === '}') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur.trim() || out.length) out.push(cur)
  return out
}

/* ───────────── 3. 行模型：一篇文档 → Base 眼里的一行 ───────────── */

export interface BaseRow {
  file: {
    name: string
    basename: string
    path: string
    folder: string
    ext: string
    size: number | null
    ctime: number | null
    mtime: number | null
    tags: string[]
    links: string[]
    backlinks: string[]
    embeds: string[]
    properties: Record<string, unknown>
    hasTag?: unknown
    hasLink?: unknown
    inFolder?: unknown
  }
  [k: string]: unknown
}

export interface BaseDocLike {
  filename?: unknown
  title?: unknown
  body?: unknown
  owner?: unknown
  tags?: unknown
  aliases?: unknown
  related?: unknown
  [k: string]: unknown
}

/**
 * 一篇档 → 一行。`file.*` 的每一格要么给**真值**，要么给 null —— 我们拿不到的（比如字节数、
 * 创建时刻）不猜一个数顶上：Base 表里一个假 0 会被读成「这篇真的是 0 字节」。
 * `folder` = 这篇在库根内的**真相对目录**（2026-10-09 起按文件夹分类；扫盘由 `mock/knowledge-store.ts`
 * 的递归扫描填，派生键、不落 frontmatter —— 盘上再写一行 `folder:` 就成了第二个真相，
 * 那次「frontmatter 说她是 astralon、目录说她是 wq-apprentice」的病就是这么来的）。
 * 旧形状是恒空串并写着"这是真相而不是缺数据"，那条裁定已被今天这条取代，但**归属仍走标签**，
 * 目录只回答"这一批文件属于哪一摊"。
 */
export function buildBaseRow(doc: BaseDocLike, extra?: { backlinks?: string[]; bytes?: number | null; mtimeMs?: number | null }): BaseRow {
  const filename = String(doc.filename ?? '')
  const props: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(doc)) {
    if (k === 'filename' || k === 'body' || k === 'owner_from' || k === 'owner_conflict') continue
    props[k] = v
  }
  const tags = Array.isArray(doc.tags) ? doc.tags.map((t) => String(t)) : []
  const links = Array.isArray(doc.related) ? doc.related.map((t) => String(t)) : []
  return {
    file: {
      name: filename,
      basename: filename.replace(/\.md$/i, ''),
      // 库内相对路径（Obsidian 的 `path`）：有目录就是 `小说/第一部.md`，没目录就还是文件名
      path: doc.folder ? `${String(doc.folder)}/${filename}` : filename,
      folder: String(doc.folder ?? ''),
      ext: filename.includes('.') ? filename.slice(filename.lastIndexOf('.') + 1) : '',
      size: extra && extra.bytes !== undefined ? (extra.bytes ?? null) : null,
      ctime: null,
      mtime: typeof extra?.mtimeMs === 'number' && Number.isFinite(extra.mtimeMs) ? extra.mtimeMs : null,
      tags,
      links,
      backlinks: extra?.backlinks ?? [],
      embeds: [],
      properties: props,
    },
    ...props,
  }
}

/* ───────────── 3b. 关系列 / 汇总列（Notion 那两样，2026-11-17 人生规划重构） ─────────────
 * Notion 的「年度目标 ↔ 12 个月页」靠关系属性，「完成进度」靠 rollup；Obsidian 只有双链。
 * 这里把同一库里的 `[[双链]]` 解析成文档名（relation.<名>），再按子页的某一格算 done/total
 * （rollup.<名>）。**不另存数据**：值全从 rows 上现算，runBase 拿到的就是普通格子。
 */
function linkNamesOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(linkNamesOf)
  const s = String(v ?? '').trim()
  if (!s) return []
  const out: string[] = []
  const re = /\[\[([^\]]+)\]\]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const name = String(m[1] || '').split('|')[0].split('#')[0].trim()
    if (name) out.push(name)
  }
  if (out.length) return out
  // 没有双链就按逗号/分号切；单值原样（名字里带空格是允许的）
  return s.split(/[,，;；]/).map((x) => x.trim()).filter(Boolean)
}
function docValueOf(doc: BaseDocLike | undefined, prop: string): unknown {
  if (!doc) return undefined
  if (prop in doc) return doc[prop]
  const lower = prop.toLowerCase()
  for (const [k, v] of Object.entries(doc)) if (k.toLowerCase() === lower) return v
  return undefined
}
/** 「算完成」的缺省词表：Base 汇总列与人生规划仪表盘共用这一份，别处不再抄 */
export const BASE_DONE_VALUES = ['完成', '已吸收', 'done', 'absorbed']
export function isDoneValue(v: unknown, done: string[]): boolean {
  const values = Array.isArray(v) ? v.map((x) => String(x)) : [String(v ?? '')]
  const wanted = (done.length ? done : BASE_DONE_VALUES).map((x) => String(x).toLowerCase())
  return values.some((raw) => {
    const s = raw.trim().toLowerCase()
    return !!s && wanted.some((w) => s === w || s.startsWith(w))
  })
}

/**
 * 给 rows 补上 `relation.<名>` / `rollup.<名>`。`docs` 必须是**同库全部文档**（不是筛完的行）：
 * 子页可能被这一视图的筛选挡在外面，但关系与进度仍要算得出来。
 * 行与 docs 不必同序 —— 关系按名字解析，不按下标。
 */
export function attachRelationsAndRollups(base: KbBase, rows: BaseRow[], docs: BaseDocLike[]): void {
  const byName = new Map<string, BaseDocLike>()
  const put = (k: unknown, d: BaseDocLike): void => {
    const key = String(k ?? '').trim()
    if (key && !byName.has(key)) byName.set(key, d)
  }
  for (const d of docs) {
    const fn = String(d.filename ?? '').trim()
    if (!fn) continue
    put(fn, d)
    put(fn.replace(/\.md$/i, ''), d)
    put(d.title, d)
    if (Array.isArray(d.aliases)) for (const a of d.aliases) put(a, d)
  }
  const relations = base.relations || {}
  const rollups = base.rollups || {}
  for (const row of rows) {
    const rawOf = (key: string): unknown => row[key] ?? row.file.properties?.[key]
    for (const [name, def] of Object.entries(relations)) {
      const names = linkNamesOf(rawOf(def.from))
      row[`relation.${name}`] = names.map((n) => String(byName.get(n)?.filename || n))
    }
    for (const [name, def] of Object.entries(rollups)) {
      const relKey = def.relation.startsWith('relation.') ? def.relation : `relation.${def.relation}`
      const raw = row[relKey] ?? rawOf(def.relation)
      const names = linkNamesOf(raw)
      const kids = names.map((n) => byName.get(n)).filter((d): d is BaseDocLike => !!d)
      const done = kids.filter((d) => isDoneValue(docValueOf(d, def.prop), def.done)).length
      const total = kids.length
      const pct = total ? Math.round((done / total) * 10000) / 100 : 0
      row[`rollup.${name}`] = total ? `${done}/${total} · ${pct}%` : '—'
      row[`rollup.${name}.percent`] = pct
    }
  }
}

/* ───────────── 4. 表达式与过滤器求值 ───────────── */

export interface EvalOutcome { value: unknown; problem?: string }

type Tok = { t: 'num' | 'str' | 'ident' | 'op' | 're'; v: string | number; raw?: string }

const WORD_OPS: Record<string, string> = { and: '&&', or: '||', not: '!' }

function tokenize(src: string): { toks: Tok[]; error?: string } {
  const toks: Tok[] = []
  let i = 0
  const s = String(src ?? '')
  const last = () => toks[toks.length - 1]
  const afterValue = (): boolean => {
    const l = last()
    return !!l && (l.t === 'num' || l.t === 'str' || l.t === 'ident' || l.t === 're' || (l.t === 'op' && (l.v === ')' || l.v === ']')))
  }
  while (i < s.length) {
    const ch = s[i]
    if (/\s/.test(ch)) { i++; continue }
    if (ch === '"' || ch === "'") {
      let j = i + 1, out = ''
      while (j < s.length && s[j] !== ch) { if (s[j] === '\\') { out += s[j]; if (s[j + 1] !== undefined) out += s[j + 1]; j += 2; continue } out += s[j]; j++ }
      if (j >= s.length) return { toks, error: '字符串引号没闭合' }
      toks.push({ t: 'str', v: JSON.parse('"' + out.replace(/"/g, '\\"').replace(/\\'/g, "'") + '"') as unknown as string }); i = j + 1; continue
    }
    if (ch === '/' && !afterValue()) {
      let j = i + 1
      while (j < s.length && s[j] !== '/') { if (s[j] === '\\') j++; j++ }
      if (j >= s.length) return { toks, error: '正则字面量没闭合' }
      toks.push({ t: 're', v: s.slice(i + 1, j), raw: s.slice(i, j + 1) }); i = j + 1; continue
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(s[i + 1] || ''))) {
      let j = i
      while (j < s.length && /[0-9._eE+-]/.test(s[j]) && !(s[j] === '+' || s[j] === '-') ) j++
      if (j < s.length && /[eE]/.test(s[j])) { j++; if (/[+-]/.test(s[j])) j++ ; while (j < s.length && /[0-9]/.test(s[j])) j++ }
      const num = Number(s.slice(i, j))
      if (!Number.isFinite(num)) return { toks, error: `读不出的数字：${s.slice(i, j)}` }
      toks.push({ t: 'num', v: num }); i = j; continue
    }
    if (/[A-Za-z_\u0080-\uFFFF]/.test(ch)) {
      let j = i
      while (j < s.length && /[A-Za-z0-9_\u0080-\uFFFF.]/.test(s[j])) j++
      const word = s.slice(i, j)
      if (word.endsWith('.matches') || word.endsWith('.contains')) { /* 保持整体，交给 parser 切方法 */ }
      toks.push({ t: 'ident', v: word }); i = j; continue
    }
    const two = s.slice(i, i + 2)
    if (two === '==' || two === '!=' || two === '>=' || two === '<=' || two === '&&' || two === '||') { toks.push({ t: 'op', v: two }); i += 2; continue }
    if ('()[]{},.<>=!+-*/%?:'.includes(ch)) {
      // 三元 `? :` 我们不支持（规格里条件一律走 if()），但分开 tokenize 才能报出「不认识的是哪个符号」
      toks.push({ t: 'op', v: ch }); i++; continue
    }
    return { toks, error: `不认识的符号：${ch}` }
  }
  return { toks }
}

type Node =
  | { k: 'lit'; v: unknown }
  | { k: 're'; src: string }
  | { k: 'path'; parts: string[] }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'method'; obj: Node; name: string; args: Node[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }

export function compileExpr(src: string): { node: Node | null; error?: string } {
  const { toks, error } = tokenize(src)
  if (error) return { node: null, error }
  let p = 0
  const peek = (): Tok | undefined => toks[p]
  const eat = (v: string): boolean => { const t = peek(); if (t && t.t === 'op' && t.v === v) { p++; return true } return false }
  const expect = (v: string): string | null => (eat(v) ? null : `这里要的是 ${v}`)
  function parsePrimary(): Node | string {
    const t = peek()
    if (!t) return '表达式到这儿就断了'
    if (t.t === 'num') { p++; return { k: 'lit', v: t.v } }
    if (t.t === 'str') { p++; return { k: 'lit', v: t.v } }
    if (t.t === 're') { p++; return { k: 're', src: String(t.v) } }
    if (eat('(')) {
      const inner = parseOr()
      if (typeof inner === 'string') return inner
      const e = expect(')')
      if (e) return e
      return inner
    }
    if (t.t !== 'ident') return `这里读不出内容：${String(t.v)}`
    p++
    const word = String(t.v)
    if (word === 'true' || word === 'false') return { k: 'lit', v: word === 'true' }
    if (word === 'null') return { k: 'lit', v: null }
    if (peek() && peek()!.t === 'op' && peek()!.v === '(') {
      // `file.hasTag("task")` 这种「带点的方法调用」：规格里的谓词全写成这个形状。
      // 当成普通函数名的话 callFn 一定认不出，表现就是「这条过滤器读不出」而真相是我把形状接错了。
      const dot = word.lastIndexOf('.')
      if (dot > 0) {
        p++
        const args: Node[] = []
        if (!eat(')')) {
          for (;;) {
            const a = parseOr()
            if (typeof a === 'string') return a
            args.push(a)
            if (eat(',')) continue
            const e = expect(')')
            if (e) return e
            break
          }
        }
        return { k: 'method', obj: { k: 'path', parts: word.slice(0, dot).split('.') }, name: word.slice(dot + 1), args }
      }
      p++
      const args: Node[] = []
      if (!eat(')')) {
        for (;;) {
          const a = parseOr()
          if (typeof a === 'string') return a
          args.push(a)
          if (eat(',')) continue
          const e = expect(')')
          if (e) return e
          break
        }
      }
      return { k: 'call', name: word, args }
    }
    return { k: 'path', parts: word.split('.') }
  }
  function parsePostfix(): Node | string {
    let base = parsePrimary()
    if (typeof base === 'string') return base
    for (;;) {
      if (eat('.')) {
        const t = peek()
        if (!t || t.t !== 'ident') return '点号后面要跟一个属性名或方法名'
        p++
        const name = String(t.v)
        if (peek() && peek()!.t === 'op' && peek()!.v === '(') {
          p++
          const args: Node[] = []
          if (!eat(')')) {
            for (;;) {
              const a = parseOr()
              if (typeof a === 'string') return a
              args.push(a)
              if (eat(',')) continue
              const e = expect(')')
              if (e) return e
              break
            }
          }
          base = { k: 'method', obj: base, name, args }
          continue
        }
        base = { k: 'method', obj: base, name, args: [] }
        continue
      }
      if (eat('[')) {
        const idx = parseOr()
        if (typeof idx === 'string') return idx
        const e = expect(']')
        if (e) return e
        base = { k: 'method', obj: base, name: 'index', args: [idx] }
        continue
      }
      return base
    }
  }
  function parseUnary(): Node | string {
    if (eat('!')) { const a = parseUnary(); return typeof a === 'string' ? a : { k: 'un', op: '!', a } }
    if (eat('-')) { const a = parseUnary(); return typeof a === 'string' ? a : { k: 'un', op: '-', a } }
    const t = peek()
    if (t && t.t === 'ident' && String(t.v).toLowerCase() === 'not') { p++; const a = parseUnary(); return typeof a === 'string' ? a : { k: 'un', op: '!', a } }
    return parsePostfix()
  }
  function binLevel(next: () => Node | string, ops: string[]): Node | string {
    let left = next()
    if (typeof left === 'string') return left
    for (;;) {
      const t = peek()
      if (!t) return left
      let op: string | null = null
      if (t.t === 'op' && ops.includes(String(t.v))) op = String(t.v)
      else if (t.t === 'ident' && WORD_OPS[String(t.v).toLowerCase()] && ops.includes(WORD_OPS[String(t.v).toLowerCase()])) op = WORD_OPS[String(t.v).toLowerCase()]
      if (!op) return left
      p++
      const r = next()
      if (typeof r === 'string') return r
      left = { k: 'bin', op, a: left, b: r }
    }
  }
  const parseMul = (): Node | string => binLevel(parseUnary, ['*', '/', '%'])
  const parseAdd = (): Node | string => binLevel(parseMul, ['+', '-'])
  const parseCmp = (): Node | string => binLevel(parseAdd, ['>', '<', '>=', '<='])
  const parseEq = (): Node | string => binLevel(parseCmp, ['==', '!='])
  const parseAnd = (): Node | string => binLevel(parseEq, ['&&'])
  const parseOr = (): Node | string => binLevel(parseAnd, ['||'])

  const top = parseOr()
  if (typeof top === 'string') return { node: null, error: top }
  if (p < toks.length) return { node: null, error: `这一格后面还有读不懂的内容：${String(toks[p].v)}` }
  return { node: top }
}

const evalCache = new WeakMap<object, Record<string, unknown>>()

export interface EvalEnv { row: BaseRow; formulas: Record<string, string>; now: () => number }

export function evalNode(node: Node, env: EvalEnv): EvalOutcome {
  switch (node.k) {
    case 'lit': return { value: node.v }
    case 're': return { value: { __re: node.src } }
    case 'un': {
      const a = evalNode(node.a, env)
      if (a.problem) return a
      if (node.op === '!') return { value: !truthy(a.value) }
      const n = asNumber(a.value)
      if (n === null) return { value: null, problem: '一元负号要的是数字' }
      return { value: -n }
    }
    case 'bin': {
      if (node.op === '&&') {
        const a = evalNode(node.a, env)
        if (a.problem) return a
        if (!truthy(a.value)) return { value: false }
        return evalNode(node.b, env)
      }
      if (node.op === '||') {
        const a = evalNode(node.a, env)
        if (a.problem) return a
        if (truthy(a.value)) return { value: true }
        return evalNode(node.b, env)
      }
      const a = evalNode(node.a, env)
      if (a.problem) return a
      const b = evalNode(node.b, env)
      if (b.problem) return b
      return compare(node.op, a.value, b.value)
    }
    case 'path': return resolvePath(node.parts, env)
    case 'method': {
      const o = evalNode(node.obj, env)
      if (o.problem) return o
      const args: EvalOutcome[] = node.args.map((x) => evalNode(x, env))
      const bad = args.find((x) => x.problem)
      if (bad) return bad
      return callMethod(o.value, node.name, args.map((x) => x.value), env)
    }
    case 'call': {
      // if() 必须先判条件再算被选中的那一支：两边都算 = 一条永远不被走的分支能把整条过滤器判成读不出，
      // 而那正是「if(due, ..., 未定义函数)」这类写法该有的反面
      if (node.name === 'if') {
        if (node.args.length < 2) return { value: null, problem: 'if(条件, 真值, 假值?) 至少要两个参数' }
        const c = evalNode(node.args[0], env)
        if (c.problem) return c
        return evalNode(truthy(c.value) ? node.args[1] : (node.args[2] ?? { k: 'lit', v: null }), env)
      }
      const args: EvalOutcome[] = node.args.map((x) => evalNode(x, env))
      const bad = args.find((x) => x.problem)
      if (bad) return bad
      return callFn(node.name, args.map((x) => x.value), env)
    }
  }
}

/** 惰性求值只在 if() 那一处需要，已在 evalNode 的 'call' 分支里做完；这里只剩纯函数表。 */
function callFn(name: string, args: unknown[], env: EvalEnv): EvalOutcome {
  switch (name) {
    case 'now': return { value: env.now() }
    case 'today': {
      const d = new Date(env.now())
      return { value: Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) }
    }
    case 'date': {
      if (args.length < 1) return { value: null, problem: 'date() 要一个日期串' }
      const t = parseDateLoose(String(args[0] ?? ''))
      if (t === null) return { value: null, problem: `这个日期我读不出来：${String(args[0])}` }
      return { value: t }
    }
    case 'length': return { value: sizeOf(args[0]) }
    case 'str': return { value: display(args[0]) }
    case 'number': {
      const n = asNumber(args[0])
      return n === null ? { value: null, problem: `${display(args[0])} 不是数字` } : { value: n }
    }
    case 'link': return { value: { __link: args[0] } }
    case 'regex': return { value: { __re: String(args[0] ?? '') } }
    default: return { value: null, problem: `没有「${name}()」这个函数（我不猜它是干什么的）` }
  }
}

function callMethod(target: unknown, name: string, args: unknown[], env: EvalEnv): EvalOutcome {
  const t = target
  switch (name) {
    case 'hasTag': {
      const tags = listTags(t)
      if (args.length !== 1) return { value: null, problem: 'hasTag() 要一枚标签名' }
      const want = String(args[0] ?? '').replace(/^#/, '')
      return { value: tags.some((x) => x.replace(/^#/, '') === want) }
    }
    case 'hasLink': {
      // 与 inFolder 同一件事：`file.hasLink(…)` 时目标就是 file 那一格，链接串挂在 `t.links` 上
      const links = Array.isArray((t as BaseRow)?.file?.links)
        ? (t as BaseRow).file.links
        : Array.isArray((t as { links?: unknown[] })?.links) ? (t as { links: unknown[] }).links : asList(t)
      return { value: links.some((l) => String(l) === String(args[0] ?? '') || String(l).startsWith(String(args[0] ?? ''))) }
    }
    case 'inFolder': {
      // 目标既可能是整行（`t.file.folder`）也可能是 `file` 那一格本身（`t.folder`）——
      // 参照物那一枚挂在 file 命名空间下，只认前一种就会永远 false
      const folder = String((t as BaseRow)?.file?.folder ?? (t as { folder?: string })?.folder ?? '')
      const want = String(args[0] ?? '').replace(/\/+$/, '')
      return { value: want === '' ? false : folder === want || folder.startsWith(want + '/') }
    }
    case 'matches': {
      // 两种方向都出现过，都必须能用：`/re/.matches(file.basename)`（正则在前，规格原文就是这一种）
      // 与 `file.basename.matches("re")`（值在前）。第一版我只写了后者，正则字面量在前那条
      // 直接被拿去当"模式"用了值的字符串 —— 判据看着跑通其实永远 false。
      const reSide = isRe(t) ? t.__re : args[0]
      const haySide = isRe(t) ? display(args[0] ?? '') : display(t)
      const pat = isRe(args[0]) ? args[0].__re : reSide
      if (pat === null || pat === undefined || pat === '') {
        return { value: false, problem: 'matches() 两侧都没给出正则（我不猜一个匹配式）' }
      }
      try { return { value: new RegExp(String(pat)).test(haySide) } } catch (e) {
        return { value: false, problem: `正则读不出：${String(pat)} —— ${e instanceof Error ? e.message : String(e)}` }
      }
    }
    case 'contains': {
      if (Array.isArray(t) || isListLike(t)) return { value: asList(t).some((x) => looseEq(x, args[0])) }
      return { value: display(t).includes(display(args[0] ?? '')) }
    }
    /* 参照物 `registerOperatorFuncConfigs("bases", …)` 那张表里剩下的几枚（2026-11-03 现读，
       逐字见知识库 23 章 §5.2）：containsAny / containsAll / isEmpty / hasProperty。
       界面菜单要摆它们，引擎就必须真算得出 —— 摆一条算不出来的运算符是界面在说假话（§1.6）。 */
    case 'containsAny': {
      // 候选值两种写法都接：一枚列表（`containsAny(["a","b"])`）或散着写几枚（`containsAny("a","b")`）——
      // 表达式那一层不认 `[...]` 字面量，界面拼的是散参那一种
      const want = args.length === 1 ? asList(args[0]) : args
      if (!want.length) return { value: false, problem: 'containsAny() 要给一串候选值（空串那一条筛不出任何东西）' }
      return { value: want.some((w) => (Array.isArray(t) || isListLike(t) ? asList(t).some((x) => looseEq(x, w)) : display(t).includes(display(w)))) }
    }
    case 'containsAll': {
      const want = args.length === 1 ? asList(args[0]) : args
      if (!want.length) return { value: false, problem: 'containsAll() 要给一串候选值（空串那一条筛不出任何东西）' }
      return { value: want.every((w) => (Array.isArray(t) || isListLike(t) ? asList(t).some((x) => looseEq(x, w)) : display(t).includes(display(w)))) }
    }
    case 'isEmpty': {
      // 零参一枚：没值、空串、空列表都算空 —— 0 与 false **不算**空（参照物那侧 0 是有的）
      if (t === null || t === undefined) return { value: true }
      if (Array.isArray(t) || isListLike(t)) return { value: asList(t).length === 0 }
      return { value: display(t) === '' }
    }
    case 'hasProperty': {
      const name = String(args[0] ?? '')
      if (!name) return { value: false, problem: 'hasProperty() 要给一个属性名（不给就永远筛不出）' }
      const declared = (t as BaseRow)?.file?.properties ?? (t as { properties?: Record<string, unknown> })?.properties
      const own = typeof t === 'object' && t !== null ? Object.prototype.hasOwnProperty.call(t, name) : false
      return { value: (declared !== undefined && Object.prototype.hasOwnProperty.call(declared, name)) || own }
    }
    case 'startsWith': return { value: display(t).startsWith(display(args[0] ?? '')) }
    case 'endsWith': return { value: display(t).endsWith(display(args[0] ?? '')) }
    case 'toLower': return { value: display(t).toLowerCase() }
    case 'toUpper': return { value: display(t).toUpperCase() }
    case 'trim': return { value: display(t).trim() }
    case 'split': return { value: display(t).split(display(args[0] ?? '')) }
    case 'join': return { value: asList(t).map((x) => display(x)).join(display(args[0] ?? ', ')) }
    case 'slice': {
      const list = asList(t)
      const from = Number(args[0] ?? 0), to = args[1] === undefined ? undefined : Number(args[1])
      return { value: list.slice(from, to) }
    }
    case 'map': case 'filter': {
      // 规格里 map/filter 收的是 lambda；本求值器不接 lambda（没有第二份语言要维护），点名而不是当它成立
      return { value: null, problem: `${name}() 里的匿名函数我这版还没实现（要的是逐行求值，写成公式列更合适）` }
    }
    case 'index': {
      if (Array.isArray(t)) return { value: (t as unknown[])[Number(args[0])] ?? null }
      if (t && typeof t === 'object') return { value: (t as Record<string, unknown>)[String(args[0])] ?? null }
      return { value: null, problem: '只有列表或对象能按下标取' }
    }
    case 'length': case 'size': return { value: sizeOf(t) }
    case 'round': {
      const n = asNumber(t)
      if (n === null) return { value: null, problem: `round() 要数字，这里拿到的是 ${display(t) || '(空)'}` }
      const d = Number(args[0] ?? 0)
      const f = Number.isFinite(d) ? Math.pow(10, d) : 1
      return { value: Math.round(n * f) / f }
    }
    case 'floor': case 'ceil': {
      const n = asNumber(t)
      if (n === null) return { value: null, problem: `${name}() 要数字` }
      return { value: name === 'floor' ? Math.floor(n) : Math.ceil(n) }
    }
    case 'toFixed': {
      const n = asNumber(t)
      if (n === null) return { value: null, problem: 'toFixed() 要数字' }
      return { value: n.toFixed(Math.max(0, Math.min(20, Number(args[0] ?? 0) || 0))) }
    }
    case 'toString': return { value: display(t) }
    case 'format': return { value: formatDate(asNumber(t) ?? t, String(args[0] ?? 'YYYY-MM-DD')) }
    case 'days': return dur(t, 'days', 86400000)
    case 'hours': return dur(t, 'hours', 3600000)
    case 'minutes': return dur(t, 'minutes', 60000)
    case 'seconds': return dur(t, 'seconds', 1000)
    case 'milliseconds': return dur(t, 'milliseconds', 1)
    case 'year': case 'month': case 'day': case 'weekday': {
      const ms = asNumber(t)
      if (ms === null) return { value: null, problem: `日期取 ${name} 要一个日期值` }
      const d = new Date(ms)
      return { value: name === 'year' ? d.getUTCFullYear() : name === 'month' ? d.getUTCMonth() + 1 : name === 'day' ? d.getUTCDate() : d.getUTCDay() }
    }
    case 'mean': case 'avg': {
      const list = asList(t).map((x) => asNumber(x)).filter((x): x is number => x !== null)
      if (!list.length) return { value: null, problem: `${name}() 里没有可算的数字` }
      return { value: list.reduce((a, b) => a + b, 0) / list.length }
    }
    case 'sum': return { value: asList(t).reduce((a: number, x) => a + (asNumber(x) ?? 0), 0) }
    case 'min': return { value: minmax(asList(t), 'min') }
    case 'max': return { value: minmax(asList(t), 'max') }
    case 'count': return { value: asList(t).length }
    case 'unique': return { value: Array.from(new Set(asList(t).map((x) => display(x)))).length }
    default: return { value: null, problem: `没有「.${name}()」这个方法（我不猜它的含义）` }
  }
}

function dur(v: unknown, label: string, ms: number): EvalOutcome {
  const n = asNumber(v)
  if (n === null) {
    if (v && typeof v === 'object' && '__duration' in (v as Record<string, unknown>)) return { value: (v as { __duration: number }).__duration / ms }
    return { value: null, problem: `${label} 要的是两个日期相减得到的 Duration` }
  }
  if (v && typeof v === 'object' && '__duration' in (v as Record<string, unknown>)) return { value: (v as { __duration: number }).__duration / ms }
  return { value: n / ms }
}

function minmax(list: unknown[], kind: 'min' | 'max'): number | null {
  const ns = list.map((x) => asNumber(x)).filter((x): x is number => x !== null)
  if (!ns.length) return null
  return kind === 'min' ? Math.min(...ns) : Math.max(...ns)
}

function listTags(t: unknown): string[] {
  // `file.hasTag("x")` 的方法对象是 row.file 本身（tags 就在它身上），而 `tags.hasTag(...)`
  // 这种写法拿到的是标签数组本身 —— 两种都得读得出，且**元素一律 String**：
  // 第一版直接 x.replace(...)，撞上 file 对象里的 size（数字）就抛 TypeError，
  // 一条表达式写错把整次查询炸成异常，比"这一格判不过"糟得多。
  const o = t as { tags?: unknown; file?: { tags?: unknown } } | null
  const raw = Array.isArray((o as { tags?: unknown })?.tags) ? (o as { tags: unknown[] }).tags
    : Array.isArray((o as { file?: { tags?: unknown } })?.file?.tags) ? (o as { file: { tags: unknown[] } }).file.tags : null
  if (raw) return raw.map((x) => String(x))
  return asList(t).map((x) => String(x))
}
const isRe = (v: unknown): v is { __re: string } => !!v && typeof v === 'object' && '__re' in (v as object)
const isListLike = (v: unknown): boolean => Array.isArray(v)

function resolvePath(parts: string[], env: EvalEnv): EvalOutcome {
  const [head, ...rest] = parts
  let cur: unknown
  if (head === 'file') cur = env.row.file
  else if (head === 'note') cur = env.row
  else if (head === 'formula') {
    const key = rest[0]
    if (!key) return { value: null, problem: 'formula. 后面要跟公式名' }
    const src = env.formulas[key]
    if (src === undefined) return { value: null, problem: `没有名为 ${key} 的公式（formulas 那一节里没写）` }
    // 同一行同一格会被排序、分组、汇总、搜索各读一遍 —— 每次都重编重跑表达式的话，一次 runBase
    // 就付 行数 × 列数 × 用武次数 的求值钱。按行缓存结果（同一跑内 now 不变，缓存是安全的）。
    const memo = evalCache.get(env.row) ?? {}
    if (key in memo) return { value: memo[key] }
    const compiled = compileExpr(src)
    if (!compiled.node) return { value: null, problem: `公式 ${key} 读不出：${compiled.error}` }
    const r = evalNode(compiled.node, env)
    if (!r.problem) { memo[key] = r.value; evalCache.set(env.row, memo) }
    return r
  } else cur = env.row[head]
  for (const p of rest) {
    if (cur === null || cur === undefined) return { value: null }
    if (typeof cur !== 'object') return { value: null, problem: `${parts.join('.')} 中途不是一个对象，取不到 ${p}` }
    cur = (cur as Record<string, unknown>)[p]
  }
  return { value: cur === undefined ? null : cur }
}

function compare(op: string, a: unknown, b: unknown): EvalOutcome {
  // 日期减日期 = Duration（规格里明写它不是数字），先在这里造出来，`.days` 才有东西可取
  if (op === '-' && isDateLike(a) && isDateLike(b)) return { value: { __duration: asNumber(a)! - asNumber(b)! } }
  if (op === '+' && (isDateLike(a) || isDateLike(b))) {
    const off = durationMs(b)
    if (off !== null) return { value: asNumber(a)! + off }
    const off2 = durationMs(a)
    if (off2 !== null) return { value: asNumber(b)! + off2 }
    return { value: null, problem: '日期只能加时长（"7d" / "1 day"）' }
  }
  // ★ 两边都是日期 ⇒ 先按**自然日**截断再比（23 章 §5.2：`==` 在日期上读作 "on that day"）。
  //   放在 switch 之前而不是各档里重复一遍：判据只在一处，六枚比较符共用同一条口径。
  if (isDateLike(a) && isDateLike(b) && (op === '==' || op === '!=' || op === '>' || op === '<' || op === '>=' || op === '<=')) {
    const dx = dayFloor(asNumber(a) ?? 0), dy = dayFloor(asNumber(b) ?? 0)
    if (op === '==') return { value: dx === dy }
    if (op === '!=') return { value: dx !== dy }
    return { value: op === '>' ? dx > dy : op === '<' ? dx < dy : op === '>=' ? dx >= dy : dx <= dy }
  }
  switch (op) {
    case '==': return { value: looseEq(a, b) }
    case '!=': return { value: !looseEq(a, b) }
    case '>': case '<': case '>=': case '<=': {
      const x = asNumber(a), y = asNumber(b)
      if (x !== null && y !== null) return { value: op === '>' ? x > y : op === '<' ? x < y : op === '>=' ? x >= y : x <= y }
      const sx = display(a), sy = display(b)
      if (sx === null || sy === null) return { value: false, problem: `${op} 两边比不动（一边取不到可比的值）` }
      return { value: op === '>' ? sx > sy : op === '<' ? sx < sy : op === '>=' ? sx >= sy : sx <= sy }
    }
    case '+': case '-': case '*': case '/': case '%': {
      const x = asNumber(a), y = asNumber(b)
      if (x === null || y === null) return { value: null, problem: `算术 ${op} 要数字，拿到 ${display(a) || '(空)'} 与 ${display(b) || '(空)'}` }
      if (op === '+') return { value: x + y }
      if (op === '-') return { value: x - y }
      if (op === '*') return { value: x * y }
      if (op === '/') return y === 0 ? { value: null, problem: '除以 0' } : { value: x / y }
      return y === 0 ? { value: null, problem: '模 0' } : { value: x % y }
    }
  }
  return { value: null, problem: `不支持的运算符 ${op}` }
}

function looseEq(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return a.some((x) => looseEq(x, b))
  if (Array.isArray(b)) return b.some((x) => looseEq(a, x))
  if (a === null || a === undefined) return b === null || b === undefined
  if (b === null || b === undefined) return false
  const an = asNumber(a), bn = asNumber(b)
  if (an !== null && bn !== null) return an === bn
  return display(a) === display(b)
}

function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v !== ''
  if (Array.isArray(v)) return v.length > 0
  if (typeof v === 'object' && '__duration' in (v as object)) return true
  return true
}

function asList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v
  if (v === null || v === undefined || v === '') return []
  if (typeof v === 'string') return v.split(/[;,]/).map((x) => x.trim()).filter(Boolean)
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('__re' in o) return [o.__re]
    if (o.file && typeof o.file === 'object') return []
    return Object.values(o)
  }
  return [v]
}
function sizeOf(v: unknown): number {
  if (Array.isArray(v)) return v.length
  if (typeof v === 'string') return v.length
  if (v && typeof v === 'object') return Object.keys(v).length
  if (v === null || v === undefined) return 0
  return asNumber(v) ?? 0
}
function asNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof Date) { const t = v.getTime(); return Number.isFinite(t) ? t : null }
  if (typeof v === 'string') {
    const s = v.trim()
    if (!s) return null
    if (/^-?(?:\d+)(?:\.\d+)?$/.test(s)) return Number(s)
    const t = parseDateLoose(s)
    return t ?? null
  }
  if (v && typeof v === 'object' && '__duration' in (v as Record<string, unknown>)) return null
  return null
}
function isDateLike(v: unknown): boolean {
  if (v instanceof Date) return true
  if (typeof v === 'number') return v > 0 && v < 4e12 && Math.abs(v) > 1e9
  if (typeof v === 'string') { const t = parseDateLoose(v); return t !== null && /[-/:T]/.test(v) }
  return false
}
/** 自然日那一格（UTC 日历日）。参照物 23 章 §5.2：`==` 在日期上读作 "on that day"，
 *  `<` / `>` 读作 before / after 那一天 —— 不截断的话同一天 09:00 与 21:00 会被判成"早于"，
 *  而筛选那一格给人看的措辞写的正是「是哪天 / 早于」：措辞与求值必须说同一件事。 */
function dayFloor(ms: number): number { return Math.floor(ms / 86400000) }
const DUR_RE = /^(\d+(?:\.\d+)?)\s*(y|years?|M|months?|w|weeks?|d|days?|h|hours?|m|minutes?|s|seconds?)$/
function durationMs(v: unknown): number | null {
  if (typeof v !== 'string') return null
  const m = DUR_RE.exec(v.trim())
  if (!m) return null
  const n = Number(m[1])
  const u = m[2]
  const unit: Record<string, number> = { y: 365, years: 365, year: 365, M: 30, months: 30, month: 30, w: 7, weeks: 7, week: 7, d: 1, days: 1, day: 1, h: 24 / 86400 * 3600, hours: 24 / 86400 * 3600, hour: 24 / 86400 * 3600, m: 60000, minutes: 60000, minute: 60000, s: 1000, seconds: 1000, second: 1000 }
  const per = unit[u]
  if (!per) return null
  return per >= 1 ? n * per * 86400000 : n * per
}
function parseDateLoose(s: string): number | null {
  const str = String(s ?? '').trim()
  if (!str) return null
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/.exec(str)
  if (m) {
    const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0))
    return Number.isFinite(t) ? t : null
  }
  const t = Date.parse(str)
  return Number.isFinite(t) ? t : null
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
function formatDate(v: unknown, pattern: string): string {
  const ms = asNumber(v)
  if (ms === null) return ''
  const d = new Date(ms)
  const p2 = (n: number): string => String(n).padStart(2, '0')
  return String(pattern ?? 'YYYY-MM-DD')
    .replace(/YYYY/g, String(d.getUTCFullYear()))
    .replace(/MM/g, p2(d.getUTCMonth() + 1))
    .replace(/DD/g, p2(d.getUTCDate()))
    .replace(/HH/g, p2(d.getUTCHours()))
    .replace(/mm/g, p2(d.getUTCMinutes()))
    .replace(/ss/g, p2(d.getUTCSeconds()))
    .replace(/dddd/g, WEEKDAYS[d.getUTCDay()])
    .replace(/ddd/g, WEEKDAYS[d.getUTCDay()].slice(0, 3))
    .replace(/MMMM/g, MONTHS[d.getUTCMonth()])
}
/** 上屏的一句话。Date 一律按时日格式化（不是 epoch 毫秒），数组 join —— 那两件事屏上都读得出来。 */
export function display(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (v instanceof Date) return formatDate(v.getTime(), 'YYYY-MM-DD')
  if (Array.isArray(v)) return v.map((x) => display(x)).join(', ')
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if ('__re' in o) return String(o.__re)
    if ('__link' in o) return String(o.__link)
    if ('__duration' in o) return `${Math.round((o.__duration as number) / 86400000)}d`
    return JSON.stringify(v)
  }
  return String(v)
}

/* ───────────── 5. 视图执行：筛 → 搜 → 排 → 分组 → 限量 → 汇总 ───────────── */

export interface BaseColumn { key: string; label: string }
/** `.base` 写了 `image` 时，封面那一格挂在行对象上的键名（只有这一枚键是本函数**加**的，
 *  不是 `.base` 里的列 —— 界面对它只读、也不许把它当一列摆进表头）。
 *  不导出：板块那一侧按 `__file` 的同例写死字面量（分层锁不许 node-packages import lib/kb-base，
 *  见 `kb-base-view/Board.vue` 的 rowName），导出去只会多一枚没有消费者的名字。 */
const BASE_COVER_KEY = '__cover'
/** 卡片墙的外观旋钮（视图级）。`image` 是**列键**（已摘掉 `note.` 那一层）—— 界面拿它去行里取值。 */
export interface BaseCardStyle {
  image?: string
  imageFit?: 'contain'
  imageAspectRatio?: number
  cardSize?: number
}
export interface BaseRunResult {
  view: string
  /** 这一轮跑的是哪种视图（Obsidian 的 table / cards / list + 本仓延伸的 kanban）。缺省 'table'。
   *  界面必须按它分派 —— parser 早就认这几种，而 Board 只画 <table>，
   *  于是人写 `type: cards` 得到的还是一张表（说了不做的形状）。 */
  viewType: string
  /** 这一视图的卡片墙外观（`.base` 里的 image / imageFit / imageAspectRatio / cardSize）。
   *  一格都没写 ⇒ 整个键缺席（**不是**给一堆 0 冒充"写了但没生效"），界面走板内默认档。
   *  它是**视图级**的通用能力：任何一份 `.base` 的 cards 视图都能写，与"哪个域的库"无关。 */
  cardStyle?: BaseCardStyle
  columns: BaseColumn[]
  rows: Array<Record<string, string>>
  groups: Array<{ key: string; /** 按哪一列分的组（视图没分组时为空串）—— 界面上「(空)」旁边要能说出这是按什么分的 */ by: string; /** 列头给人看的那一格（任务档位那一路由给中文+记号）；缺省 = 用 key。key 仍是写回用的机器值 */ label?: string; /** 组级读数（进度/出处）：只有那一档路由给（任务的里程碑分组），没有 = 这一维不存在，界面不许补一个 0 上去 */ read?: { name: string; done: number; total: number; open: number; percent: number; from: string }; count: number; rows: Array<Record<string, string>> }>
  total: number
  scanned: number
  /** 被全局 filters 与视图 filters 排除掉的数量 —— 报告里"598 个结果"要能说清它是筛后还是全库 */
  filteredOut: number
  summaries: Record<string, string>
  /** 每一个属性键的**档位**（`text | list | number | checkbox | date | datetime | tags`）。
   *  只由值推、判据一处 = `kb-props.ts` 的 `kindOfProp`（与文档阅读那块板的属性行共读同一份），
   *  界面上「＋ 条件」那一行的右输入按它给件、操作符按它收窄 —— 参照物的类型来自
   *  `metadataTypeManager…inferred.type`，也是"从值推断"，不是从 `.base` 里再声明一遍。 */
  propKinds: Record<string, PropKind>
  problems: BaseProblem[]
}

export interface RunOptions {
  view?: string
  /** 工具条上现填的排序（属性名，前缀 `-` 表降序）；不给就用视图的 sortBy */
  sort?: string[]
  /** 工具条上现选的分组列（覆盖视图定义里的 groupBy；空 = 用视图自己的）。
   *  Obsidian 的工具条上「Group by」是一颗下拉，不是只能改定义 —— 找东西时先看一眼，不该惊动盘。 */
  groupBy?: string
  /** 工具条上的搜索框：跨所有显示列子串匹配（大小写不敏感） */
  query?: string
  /** 视图之外再叠一层筛选表达式 */
  extraFilter?: string
  now?: () => number
}

/**
 * 跑一个视图。rows 是**已经建好的行**（buildBaseRow），本函数不读盘也不读文档数组，
 * 所以后端路由与浏览器板块拿同一份判据算同一个数（列名、分组、汇总、上限全在这一处）。
 */
export function runBase(base: KbBase, rows: BaseRow[], opts: RunOptions = {}): BaseRunResult {
  const problems: BaseProblem[] = []
  const env0: EvalEnv = { row: rows[0] ?? ({} as BaseRow), formulas: base.formulas, now: opts.now ?? (() => Date.now()) }
  const view = pickView(base, opts.view, problems)
  const columns = columnsOf(base, view, problems)
  const envFor = (row: BaseRow): EvalEnv => ({ row, formulas: base.formulas, now: env0.now })
  const kept: BaseRow[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const ok = runFilter(base.filters, envFor(row), problems, 'filters', seen)
      && runFilter(view?.filters, envFor(row), problems, `views[${view?.name ?? '?'}].filters`, seen)
      && runFilter(opts.extraFilter, envFor(row), problems, '(本次额外筛选)', seen)
    if (ok) kept.push(row)
  }
  let out = kept
  const q = String(opts.query ?? '').trim().toLowerCase()
  if (q) out = out.filter((row) => columns.some((c) => display(readCell(row, c.key, base, envFor(row))).toLowerCase().includes(q)))
  const sort = normalizeSort(opts.sort ?? view?.sortBy, problems)
  if (sort.length) out = sortRows(out, sort, base, envFor)
  const total = out.length
  const limit = view?.limit && view.limit > 0 ? view.limit : undefined
  const shown = limit ? out.slice(0, limit) : out
  // 工具条上那颗「分组」是**这一次查看**的覆盖（与 extraFilter/排序同一口径）：不给才用视图定义里的
  const groupKey = String(opts.groupBy ?? '').trim() || view?.groupBy
  const groups: BaseRunResult['groups'] = []
  // 封面：`.base` 写了 `image: <列>` 才把那一格的值搭在行上（键 = BASE_COVER_KEY）。
  // 为什么搭在行上而不另发一条对齐数组：界面拿的是 groups[].rows，虚拟窗与折叠都只搬
  // 那些对象引用 —— 位置一错，封面就贴到别的卡上（那种错在屏上最难看出来）。
  const coverKey = view?.image ? noteNsStrip(view.image) : ''
  const rendered = shown.map((row) => {
    const cell = cellsOf(row, columns, base, envFor(row))
    if (coverKey) cell[BASE_COVER_KEY] = display(readCell(row, coverKey, base, envFor(row)))
    return cell
  })
  if (coverKey && shown.length && rendered.every((c) => !String(c[BASE_COVER_KEY] ?? '').trim())) {
    problems.push({ where: `views[${view?.name ?? ''}].image`, message: `这一视图把「${view?.image}」当封面，可在筛出来的 ${shown.length} 篇里那一格全是空 —— 屏上不会有封面条。要么列名写错了，要么这些笔记还没写这一格` })
  }
  if (groupKey) {
    // 分组值从**行**上读，不从已渲染的格子里找：`order` 只决定表上摆哪几列，而
    // 「按 domain 分组」里的那个 domain 常常并不在列里（实测上一版就是从 rendered 里找，
    // 于是一个 3 组的分组全落进「(空)」—— 分组看着生效了而一张表说的是假话）。
    const bucket = new Map<string, Array<Record<string, string>>>()
    shown.forEach((row, i) => {
      const v = readCell(row, groupKey, base, envFor(row))
      const k = (Array.isArray(v) ? v.map((x) => display(x)).join(', ') : display(v)) || '(空)'
      const at = bucket.get(k)
      if (at) at.push(rendered[i])
      else bucket.set(k, [rendered[i]])
    })
    for (const [key, list] of bucket) groups.push({ key, by: groupKey, count: list.length, rows: list })
    if (view?.direction === 'DESC') groups.reverse()
  } else groups.push({ key: '', by: '', count: rendered.length, rows: rendered })
  return {
    view: view?.name ?? opts.view ?? '(没有视图)',
    // 视图类型**原样穿出去**（table/cards/list，或人写的别的词）。
    // 「这个类型我还没实现」那句话归 parseBase 说（kb-base.ts:84，已支持清单也在那儿），
    // 这里再推一条就是同一事实的第二份说法 —— 界面上会同时出现两条近似不同的解释。
    viewType: String(view?.type ?? 'table').trim().toLowerCase() || 'table',
    cardStyle: view?.image || view?.imageFit || view?.imageAspectRatio || view?.cardSize
      ? { image: view.image ? noteNsStrip(view.image) : undefined, imageFit: view.imageFit, imageAspectRatio: view.imageAspectRatio, cardSize: view.cardSize }
      : undefined,
    columns,
    rows: rendered,
    groups,
    total,
    scanned: rows.length,
    filteredOut: rows.length - kept.length,
    summaries: summariesOf(base, view, columns, kept, envFor),
    propKinds: inferPropKinds(base, rows, columns, envFor),
    problems,
  }
}

function pickView(base: KbBase, want: string | undefined, problems: BaseProblem[]): BaseView | null {
  if (!base.views.length) return null
  if (!want) return base.views[0]
  const hit = base.views.find((v) => v.name === want) || base.views.find((v) => v.name.toLowerCase() === String(want).toLowerCase())
    || (/^\d+$/.test(want) ? base.views[Number(want)] : undefined)
  if (!hit) problems.push({ where: 'views', message: `这份 Base 没有叫「${want}」的视图，用了第一个（${base.views[0].name}）` })
  return hit ?? base.views[0]
}

function columnsOf(base: KbBase, view: BaseView | null, problems: BaseProblem[]): BaseColumn[] {
  const keys = view?.order?.length ? view.order : defaultColumns(base)
  const seen = new Set<string>()
  const out: BaseColumn[] = []
  for (const raw of keys) {
    // `note.x` 在列名这一层就折成 `x`：写回那一格用的是 c.key，留着前缀就会往 frontmatter
    // 里写一枚字面量叫 `note.x` 的键（Obsidian 那边它指的是**同一个**属性）。
    const key = noteNsStrip(String(raw).trim())
    if (!key) continue
    if (seen.has(key)) { problems.push({ where: `views[${view?.name ?? ''}].order`, message: `列 ${key} 重复出现，只显示一次` }); continue }
    if (key.startsWith('formula.') && base.formulas[key.slice(8)] === undefined) {
      problems.push({ where: `views[${view?.name ?? ''}].order`, message: `列 ${key} 指向一个没定义的公式 —— 这一列会是空的，而空不是「库里都没有」` })
    }
    if (key.startsWith('relation.') && base.relations?.[key.slice(9)] === undefined) {
      problems.push({ where: `views[${view?.name ?? ''}].order`, message: `列 ${key} 指向一条没定义的关系 —— 这一列会是空的` })
    }
    if (key.startsWith('rollup.') && base.rollups?.[key.slice(7)] === undefined) {
      problems.push({ where: `views[${view?.name ?? ''}].order`, message: `列 ${key} 指向一条没定义的汇总 —— 这一列会是空的` })
    }
    seen.add(key)
    out.push({ key, label: labelOf(base, key) })
  }
  return out
}
function defaultColumns(base: KbBase): string[] {
  const props = new Set<string>()
  for (const k of Object.keys(base.properties)) if (!k.startsWith('file.') && !k.startsWith('formula.')) props.add(k)
  return ['file.name', ...Array.from(props)]
}
function labelOf(base: KbBase, key: string): string {
  const p = base.properties[key]
  if (p?.displayName) return p.displayName
  if (key.startsWith('relation.')) {
    const name = key.slice(9)
    return base.relations?.[name]?.displayName || name
  }
  if (key.startsWith('rollup.')) {
    const name = key.slice(7)
    return base.rollups?.[name]?.displayName || name
  }
  if (key === 'file.name') return '文件名'
  if (key === 'file.backlinks') return '文件反向链接'
  if (key === 'file.mtime') return '修改时间'
  if (key === 'file.ctime') return '创建时间'
  if (key === 'file.tags') return '标签'
  if (key === 'file.size') return '大小'
  if (key.startsWith('formula.')) return key.slice(8)
  if (key.startsWith('file.')) return key.slice(5)
  return key
}

/** `note.封面` 与裸 `封面` 是同一格（参照物现读 obsidian.asar：`lQ` 把裸属性名补成 `note.`
 *  前缀存、`sQ` 再摘掉，只有下一段是 file/formula/note 时才保留）。本仓的行是**扁平**属性表，
 *  所以取格与列名都要摘掉那一层 —— 否则 Obsidian 自己生成的 `.base`
 *  （`image: note.cover`、`order: [note.进度]`、`columnSize: note.进度: 77`）搬过来全是空格。 */
export function noteNsStrip(key: string): string {
  if (!key.startsWith('note.')) return key
  const rest = key.slice(5)
  const head = rest.split('.')[0]
  return head === 'file' || head === 'formula' || head === 'note' ? key : rest
}

/** 取一格：`file.*` / `formula.*` / 裸属性名（`note.x` 与 `x` 同义）。取不到一律 null（空不是"这篇真有值"，界面据此不摆假数）。
 *  公式格走 evalNode 的 path 分支 —— 那条才有按行缓存与注入时钟；自己在这再 compile 一遍的话，
 *  一次 runBase 会把同一格算四遍（排序/分组/汇总/搜索），而 `now()` 也会各自拿到不同的时刻。 */
function readCell(row: BaseRow, key: string, base: KbBase, env: EvalEnv): unknown {
  if (key.startsWith('file.')) {
    const seg = key.slice(5)
    const v = (row.file as unknown as Record<string, unknown>)[seg]
    if (v === undefined) return null
    return v
  }
  if (key.startsWith('formula.')) {
    const name = key.slice(8)
    if (base.formulas[name] === undefined) return null
    // 公式跑炸不许把整张表带崩：这一格交回 null，问题由 runBase 的那一遍公式预检统一点名一次
    try { return evalNode({ k: 'path', parts: ['formula', name] }, env).value } catch { return null }
  }
  return row[noteNsStrip(key)] ?? null
}

/**
 * 属性键 ⇒ 档位（界面上「＋ 条件」那一行按它给件与操作符）。三条口径：
 * ① **只从值推**，判据是 `kb-props.ts` 的 `kindOfProp` 一份 —— 再造第二张「类型 → 件」的表
 *    就是同一事实两处定义；
 * ② 一条键取**第一个拿得到的非空值**（与 Obsidian metadata 类型管理器同口径：看库里这一键
 *    实际长什么样，不按 `.base` 里声明过什么）；
 * ③ 全库这一键都没有值 ⇒ 交回 `text` 而**不猜**（值仍是文本框、操作符仍是整套）—— 认不出类型
 *    就把界面改窄，等于把人本来筛得动的筛不动了。
 * 键的集合 = 摆出来的列 ∪ `.base` 的 properties ∪ 各篇真写过的属性键 ∪ file.tags —— 界面上
 * 能选到「没摆出来的属性」，档位就得先算到，否则那一行永远是 text（白算）。
 */
function inferPropKinds(base: KbBase, rows: BaseRow[], columns: BaseColumn[], envFor: (row: BaseRow) => EvalEnv): Record<string, PropKind> {
  const keys = new Set<string>(columns.map((c) => c.key))
  for (const k of Object.keys(base.properties)) keys.add(k)
  for (const r of rows) for (const k of Object.keys(r.file.properties ?? {})) keys.add(k)
  keys.add('file.tags')
  const out: Record<string, PropKind> = {}
  for (const k of keys) {
    let kind: PropKind | null = null
    for (const r of rows) {
      const v = readCell(r, k, base, envFor(r))
      if (v === null || v === undefined || v === '') continue
      kind = kindOfProp(k.replace(/^(?:file|formula)\./, ''), v)
      break
    }
    out[k] = kind ?? 'text'
  }
  return out
}

function cellsOf(row: BaseRow, columns: BaseColumn[], base: KbBase, env: EvalEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const c of columns) {
    const v = readCell(row, c.key, base, env)
    out[c.key] = Array.isArray(v) ? v.map((x) => display(x)).join(', ') : display(v)
  }
  // 每一行都带上「这是哪一篇」，**与摆不摆「名称」那一列无关**：属性开关可以把那列关掉，
  // 而界面在那时仍要知道点一格该写回哪篇文章（`kb-store.writeDocProperty` 的落点）。
  // 放在循环之后 = 这一格永远是文件名；真有人把自己的属性叫做 `__file`，界面上那一格不给改
  // （`kb-base-view/Board.vue:cellProblem` 那条），不拿文件名的显示冒充他的属性值。
  out.__file = row.file.name
  // 服务端允许往一行上挂**不占列**的回读键（`__` 前缀，与上面那格同一族）：
  // 任务那一档的「撤销这一次挪动」要带的 moveId 就是这么带回界面的 —— 它不是内容、不该出现在任何一列，
  // 但行对象必须认得它（属性开关把列关掉也不影响）。
  for (const k of Object.keys(row)) {
    if (k.startsWith('__') && k !== '__file') out[k] = display((row as unknown as Record<string, unknown>)[k])
  }
  return out
}

/* ───────────── 4b. 「在这张表上新建一条」：从 filters 推新档该带的属性 ───────────── */

/** 这几格不许由 filters 推出来：文件名由路径给、归属与 related 由服务端算 —— 推出来会被立刻覆盖，
 *  那就是界面上说了不兑现的承诺（§1.6）。 */
const NEW_FORBIDDEN = ['filename', 'owner', 'source_agent', 'related', 'body']

export interface NewRecordGuess {
  props: Record<string, unknown>
  tags: string[]
  /** 推不出默认值的条件（or / not / 复杂表达式 / file.* / formula.*）逐条交回去 ——
   *  界面要能说出「这几条我没照做」，而不是悄悄建出一篇和这张表对不上的档 */
  skipped: string[]
}

const FILTER_EQ_RE = /^([A-Za-z_][\w.-]*)\s*==\s*(.+)$/
const FILTER_TAG_RE = /^(?:file\.)?hasTag\(\s*(.+?)\s*\)$/

/** 表达式里的字面量 → 值。只认带引号串 / 数 / true|false，别的形态一律不猜（拿近似值冒充用户写的是本仓反复数过的病） */
function filterLiteral(text: string): { ok: boolean; value?: unknown } {
  const s = String(text ?? '').trim()
  const q = /^(["'])(.*)\1$/.exec(s)
  if (q) return { ok: true, value: q[2] }
  if (s === 'true' || s === 'false') return { ok: true, value: s === 'true' }
  if (s !== '' && Number.isFinite(Number(s))) return { ok: true, value: Number(s) }
  return { ok: false }
}

function describeSpec(spec: unknown): string {
  if (typeof spec === 'string') return spec
  try { return JSON.stringify(spec) ?? String(spec) } catch { return String(spec) }
}

/**
 * filters（全局那一条 + 视图那一条）⇒ 新建一篇时该带的属性。
 *
 * 为什么这个判据必须在求值同一处：这张表「筛出哪些」和「新建时预填什么」得来自同一棵树。
 * 写两遍的结果是界面上看见「点新建建出来一篇，而它当场就被这张表筛掉」—— 那是这张表在说谎。
 * 只认 `属性 == 字面量` 与 `file.hasTag("x")` 两种最直的形状；其余进 `skipped` 交回界面点名。
 */
export function inferNewRecord(
  spec: unknown,
  into: NewRecordGuess = { props: {}, tags: [], skipped: [] },
  where = 'filters',
): NewRecordGuess {
  if (spec === undefined || spec === null || spec === '') return into
  if (Array.isArray(spec)) {
    for (const s of spec) inferNewRecord(s, into, `${where}[]`)
    return into
  }
  if (typeof spec === 'string') {
    const one = spec.trim()
    const tag = FILTER_TAG_RE.exec(one)
    if (tag) {
      const lit = filterLiteral(tag[1] || '')
      if (lit.ok && typeof lit.value === 'string') {
        if (!into.tags.includes(lit.value)) into.tags.push(lit.value)
      } else into.skipped.push(`${where}: ${one}`)
      return into
    }
    const eq = FILTER_EQ_RE.exec(one)
    if (eq) {
      const key = eq[1]
      const lit = filterLiteral(eq[2])
      if (!lit.ok || NEW_FORBIDDEN.includes(key) || key.startsWith('file.') || key.startsWith('formula.')) {
        into.skipped.push(`${where}: ${one}`)
        return into
      }
      if (key === 'tags' && typeof lit.value === 'string') {
        if (!into.tags.includes(lit.value)) into.tags.push(lit.value)
        return into
      }
      into.props[key] = lit.value
      return into
    }
    into.skipped.push(`${where}: ${one}`)
    return into
  }
  if (typeof spec === 'object') {
    for (const [k, v] of Object.entries(spec as Record<string, unknown>)) {
      if (k === 'type') continue
      if (k.toLowerCase() === 'and') {
        for (const s of Array.isArray(v) ? v : [v]) inferNewRecord(s, into, `${where}.and`)
        continue
      }
      // or / not 推不出「这一格一定成立」⇒ 不猜一个值顶上，交回界面说
      into.skipped.push(`${where}.${k}: ${describeSpec(v)}`)
    }
    return into
  }
  into.skipped.push(`${where}: ${describeSpec(spec)}`)
  return into
}

function normalizeSort(list: string[] | undefined, problems: BaseProblem[]): Array<{ key: string; dir: 1 | -1 }> {
  if (!list?.length) return []
  const out: Array<{ key: string; dir: 1 | -1 }> = []
  for (const raw of list) {
    const s = String(raw).trim()
    if (!s) continue
    if (s.startsWith('-')) out.push({ key: s.slice(1).trim(), dir: -1 })
    else if (s.startsWith('+')) out.push({ key: s.slice(1).trim(), dir: 1 })
    else out.push({ key: s, dir: 1 })
  }
  void problems
  return out
}

/**
 * 「这一视图按什么排」的**唯一**读法（现读本机 v1.12.7 的每视图键表）：
 *  ① 原版的 `sort: [{property, direction}]` —— direction 认 'DESC'（大小写与裸串都收），
 *     降序折成内部那一枚 `-属性名` 前缀；
 *  ② 宽容 `sort: ["名", "-名"]`（串表）—— 已经带前缀的照原样收；
 *  ③ 存量 ours：`sortBy` / `orderBy`（我们的旧写法，别的软件不写这两格）。
 * 三条都不认的东西只点名不猜（不替用户的文件编一套排序出来）。
 */
function baseSortOf(view: Record<string, unknown>, where: string, problems: BaseProblem[]): string[] | undefined {
  const raw = view.sort
  if (Array.isArray(raw) && raw.length) {
    const out: string[] = []
    for (const item of raw) {
      if (typeof item === 'string') { if (item.trim()) out.push(item.trim()); continue }
      if (item && typeof item === 'object') {
        const p = (item as Record<string, unknown>).property
        if (typeof p !== 'string' || !p.trim()) { problems.push({ where: `${where}.sort`, message: '排序项没有 property，这一条跳过' }); continue }
        const dir = String((item as Record<string, unknown>).direction ?? '').toUpperCase()
        out.push(dir === 'DESC' ? `-${p.trim()}` : p.trim())
        continue
      }
      problems.push({ where: `${where}.sort`, message: `排序项形状认不出（${JSON.stringify(item)}），这一条跳过` })
    }
    if (out.length) return out
  }
  return strList(view.sortBy ?? view.orderBy, `${where}.sortBy`, problems)
}

function sortRows(rows: BaseRow[], sort: Array<{ key: string; dir: 1 | -1 }>, base: KbBase, envOf: (r: BaseRow) => EvalEnv): BaseRow[] {
  return rows.slice().sort((a, b) => {
    for (const s of sort) {
      const x = readCell(a, s.key, base, envOf(a))
      const y = readCell(b, s.key, base, envOf(b))
      const ex = isEmptyCell(x), ey = isEmptyCell(y)
      // 空值先判、且**不乘方向**：它是「这一篇没这个值」而不是「它的值最小」。
      // 跟着方向翻的话，降序排就把没有的排到最前，用户读到的是"这些都没填"占满第一屏。
      if (ex && ey) continue
      if (ex) return 1
      if (ey) return -1
      const c = cmpCell(x, y)
      if (c !== 0) return c * s.dir
    }
    return 0
  })
}
function isEmptyCell(v: unknown): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)
}
function cmpCell(x: unknown, y: unknown): number {
  const nx = asNumber(x), ny = asNumber(y)
  if (nx !== null && ny !== null) return nx < ny ? -1 : nx > ny ? 1 : 0
  const sx = display(Array.isArray(x) ? x[0] : x), sy = display(Array.isArray(y) ? y[0] : y)
  return sx < sy ? -1 : sx > sy ? 1 : 0
}

function summariesOf(base: KbBase, view: BaseView | null, columns: BaseColumn[], rows: BaseRow[], envFor: (row: BaseRow) => EvalEnv): Record<string, string> {
  const want: Record<string, string> = { ...(view?.summaries ?? {}) }
  const out: Record<string, string> = {}
  for (const [key, kind] of Object.entries(want)) {
    // 汇总格要过 readCell：`formula.x` 与 `file.*` 都能汇总（列名在 order 里没有也不要紧 ——
    // 汇总说的是这一格的值，不是它显不显示）
    const list = rows.map((r) => readCell(r, key, base, envFor(r)))
    out[key] = summarize(String(kind || 'Count'), list)
  }
  return out
}

/** 规格里那批内置汇总名。认不出来不猜一个数，而是回一句「不认识这个汇总名」。 */
export function summarize(kind: string, values: unknown[]): string {
  const nums = values.map((v) => asNumber(v)).filter((v): v is number => v !== null)
  const filled = values.filter((v) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)))
  switch (kind) {
    case 'Count': return String(values.length)
    case 'Sum': return String(round3(nums.reduce((a, b) => a + b, 0)))
    case 'Average': case 'Mean': return nums.length ? String(round3(nums.reduce((a, b) => a + b, 0) / nums.length)) : '—'
    case 'Min': return nums.length ? String(Math.min(...nums)) : '—'
    case 'Max': return nums.length ? String(Math.max(...nums)) : '—'
    case 'Median': return nums.length ? String(median(nums)) : '—'
    case 'Range': return nums.length >= 2 ? String(round3(Math.max(...nums) - Math.min(...nums))) : '—'
    case 'Stddev': {
      if (nums.length < 2) return '—'
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length
      return String(round3(Math.sqrt(nums.reduce((s, x) => s + (x - mean) * (x - mean), 0) / nums.length)))
    }
    case 'Unique': return String(new Set(filled.map((v) => display(v))).size)
    case 'Empty': return String(values.length - filled.length)
    case 'Filled': return String(filled.length)
    case 'Checked': return String(values.filter((v) => v === true || v === 'true').length)
    case 'Unchecked': return String(values.filter((v) => v === false || v === 'false').length)
    case 'Earliest': return dates(nums).length ? formatDate(Math.min(...dates(nums)), 'YYYY-MM-DD') : '—'
    case 'Latest': return dates(nums).length ? formatDate(Math.max(...dates(nums)), 'YYYY-MM-DD') : '—'
    default: return `（不认识汇总名 ${kind}）`
  }
}
const dates = (nums: number[]): number[] => nums.filter((n) => n > 1e9 && n < 4e12)
const round3 = (n: number): number => Math.round(n * 1000) / 1000
function median(nums: number[]): number {
  const s = nums.slice().sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/**
 * 一条 filter：可以是串，也可以是 {and|or|not} 的递归对象。
 * `seen` 是**这一次跑**的去重表：同一条拒因每行都会撞一次（行数 × 列数），不收敛会把 problems
 * 撑成几千条重复；但它绝不能是模块级全局 —— 那样上一次查询报过的拒因会把下一次查询的同一句
 * 吞掉，表现成「过滤器坏了而界面一片空白没人说」（本仓反复点的"读不出必须点名"）。
 */
function runFilter(spec: unknown, env: EvalEnv, problems: BaseProblem[], where: string, seen: Set<string> = new Set()): boolean {
  if (spec === undefined || spec === null || spec === '') return true
  if (typeof spec === 'string') return evalFilterString(spec, env, problems, where, seen)
  if (Array.isArray(spec)) return spec.every((s) => runFilter(s, env, problems, where, seen))
  if (typeof spec === 'object') {
    const o = spec as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => k !== 'type')
    if (!keys.length) return true
    if (keys.length > 1) problems.push({ where, message: `一个过滤器对象里同时写了 ${keys.join('/')} —— 按 and 处理` })
    for (const k of keys) {
      const lower = k.toLowerCase()
      if (lower === 'and' || lower === 'or' || lower === 'not') {
        const list = Array.isArray(o[k]) ? o[k] as unknown[] : [o[k]]
        const r = lower === 'not'
          ? list.every((s) => !runFilter(s, env, problems, `${where}.not`, seen))
          : lower === 'or'
            ? list.some((s) => runFilter(s, env, problems, `${where}.or`, seen))
            : list.every((s) => runFilter(s, env, problems, `${where}.and`, seen))
        if (keys.length === 1) return r
        if (!r) return false
        continue
      }
      problems.push({ where, message: `过滤器里出现不认识的组合键「${k}」（只认 and/or/not），这一格按不成立处理而不是猜` })
      return false
    }
    return true
  }
  problems.push({ where, message: '过滤器形状读不出（要串或 and/or/not 对象）' })
  return false
}

function evalFilterString(src: string, env: EvalEnv, problems: BaseProblem[], where: string, seen: Set<string>): boolean {
  // 一条来自 .base 文件的表达式**不许把整次查询炸掉**：求值内部任何抛错都收成一句点名拒因，
  // 这一行按不成立处理。不包这一层的后果是「Base 里一个错字 ⇒ 知识库页面白屏」，
  // 而那份文件还是别人手写的（Obsidian 里改的），我们连说"哪一格坏了"的机会都没有。
  const compiled = compileExpr(src)
  if (!compiled.node) {
    const key = `${where}|${src}`
    if (!seen.has(key)) { seen.add(key); problems.push({ where, message: `这一条过滤器读不出：${compiled.error}（「${src.slice(0, 60)}」）—— 按不成立处理，不猜` }) }
    return false
  }
  let r: EvalOutcome = { value: false }
  try {
    r = evalNode(compiled.node, env)
  } catch (e) {
    const key = `${where}|throw|${String((e as Error)?.message || e)}`
    if (!seen.has(key)) { seen.add(key); problems.push({ where, message: `这条过滤器跑出了异常：${String((e as Error)?.message || e)}（「${src.slice(0, 60)}」）—— 按不成立处理，不猜` }) }
    return false
  }
  if (r.problem) {
    const key = `${where}|${r.problem}`
    if (!seen.has(key)) { seen.add(key); problems.push({ where, message: `${r.problem}（来自「${src.slice(0, 60)}」）` }) }
    return false
  }
  return truthy(r.value)
}

/* ───────────── 6. 视图写回：把界面上的排序 / 筛选 / 上限存进视图定义 ─────────────
 * Obsidian 的 Base 里「视图」是**存盘的**：排一次序、加一条筛选，下次打开还是那样。
 * 我们此前只有工具条上的一次性状态（提示语也那么写着，让人去「源码」里手抄），
 * 于是这份定义永远长不出用户真正在用的那些条件。
 *
 * 这里**不重序列化整份文件**：那是拿「我的写法」覆盖「他的写法」—— 注释、顺序、
 * 他自己排的缩进全会被洗掉，而这份 .base 是与 Obsidian 同看一个文件的人家。
 * 做法是行级 splice：只在目标视图那一段里替换/新增/删除那几行，其余每一字节原样。
 */
export interface BaseViewPatch {
  /** 排序属性名串（`-名` 表降序）；null = 从定义里删掉这一格 */
  sortBy?: string[] | null
  /** 视图级筛选：一条表达式串，或**一组行**（Obsidian 的 Add filter 那一行行）；
   *  null 或空数组 = 从定义里删掉这一格。原定义是这一组行摊不开的形状（not / 套了一层）时整次拒绝。 */
  filters?: string | string[] | null
  /** 那一组行怎么接：全部满足（默认）还是任一满足 —— 界面上那颗「匹配全部 / 匹配任一」的开关。
   *  只给了这一格而没给 filters ⇒ 按盘上现有那几行改接法（开关不该把人家的行清空）。 */
  filtersJoin?: FilterJoin
  /** 显示上限；null = 删掉（= 不设限） */
  limit?: number | null
  /** 分组列（裸属性名 / `formula.X` 都行）；null = 从定义里删掉这一格 */
  groupBy?: string | null
  /** 显示哪些列、按什么顺序（`views[].order`）。
   *  ⚠ 这一格是**选择 + 顺序**两件事：`columnsOf` 只要见到非空的 order 就不再走 defaultColumns，
   *  所以没写进去的列会**从表上消失**（不是排在后面）。换顺序的那一趟必须交回**完整一份**键，
   *  含此刻被"只改这一次查看"藏起来的几列 —— 少一条就等于替用户把那一列从定义里删了。
   *  null / 空数组 = 删掉这一格（回到默认列）。 */
  order?: string[] | null
  /** 样式四键（2026-11-18 对齐 Obsidian「视图设置是存盘的」）：卡宽/封面/宽高比/适配，
   *  parseBase 本来就读（BaseView 上有），补进 patch 类型 = 界面的「样式」菜单能写盘。
   *  null = 从定义里删掉那一格（留空提交 ≠ 写 0 糊弄人）。 */
  cardSize?: number | null
  image?: string | null
  imageFit?: 'contain' | null
  imageAspectRatio?: number | null
}
export interface BaseViewPatchResult {
  ok: boolean
  text?: string
  /** 实际写进盘上的那几格（界面上要说清改了哪几样，不许「保存成功」三个字糊过去） */
  wrote?: string[]
  error?: string
}

// 视图定义里能被行级 splice 写回的键。2026-11-18 补样式四键（Obsidian 的视图设置是存盘的，
// 卡宽/封面/宽高比/适配都在那一项视图的定义里）—— parseBase 本来就读这四格（BaseView 上有），
// 补进名单 = 界面的「样式」菜单能写盘；scalar 分支走 yamlScalar（数字/裸词不加引号）。
const VIEWS_KEYS = ['sortBy', 'filters', 'limit', 'groupBy', 'order', 'image', 'imageFit', 'imageAspectRatio', 'cardSize'] as const
const indentOf = (line: string): number => /^[ ]*/.exec(line)![0].length
/**
 * 键所在的**列**。序列项那一行 `- name: 全部` 的前导空格只有项缩进那么深，而它的键
 * 实际在短横线之后（项缩进 + 2）—— 不折这一层，「这行算不算那一项的键」永远判错，
 * findViewBlock 会直接找不到 name（我第一次跑就是这样，表现是「没有这个视图」而不是「定位歪了」）。
 */
const colOf = (line: string): number => indentOf(line) + (/^\s*-\s/.test(line) ? 2 : 0)
/** 值里带「: 」或以流程记号开头时加引号，否则读回来会变成映射而不是字符串 */
function yamlScalar(v: string): string {
  return /(^[[{&*|>])|: |:\s*$|^#|^\s/.test(v) ? JSON.stringify(v) : v
}

/** 在 lines 里定位「名字 = viewName」那一项视图的行范围与它的键列 */
function findViewBlock(lines: string[], viewName: string): { start: number; end: number; keyIndent: number } | null {
  const viewsAt = lines.findIndex((l) => /^[ ]*views:[ ]*(#.*)?$/.test(l))
  if (viewsAt < 0) return null
  const viewsIndent = indentOf(lines[viewsAt])
  let itemIndent = -1
  const starts: number[] = []
  let end = lines.length
  for (let i = viewsAt + 1; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim() || /^\s*#/.test(line)) continue
    const ind = indentOf(line)
    if (ind <= viewsIndent) { end = i; break }
    if (/^\s*-\s/.test(line)) {
      if (itemIndent < 0) itemIndent = ind
      if (ind === itemIndent) starts.push(i)
    }
  }
  if (!starts.length) return null
  for (let k = 0; k < starts.length; k++) {
    const from = starts[k]
    const to = k + 1 < starts.length ? starts[k + 1] : end
    for (let i = from; i < to; i++) {
      if (colOf(lines[i]) !== itemIndent + 2) continue
      // 项首行 trim 之后还带着 `- `，不剥掉就永远匹配不上 `name:`（我第一次就卡在这儿：
      // 表现是「这份 Base 里没有这个视图」，而真相是定位器漏看了第一项）
      const m = /^name:\s*(.*)$/.exec(lines[i].trim().replace(/^-\s+/, ''))
      if (!m) continue
      if (m[1].trim().replace(/^["']|["']$/g, '') !== viewName) continue
      return { start: from, end: to, keyIndent: itemIndent + 2 }
    }
  }
  return null
}

/** 删掉某一项视图里的某个键（连它下面的嵌套行一起），返回删了几行 */
/** `filters:` 那一格的行发射：平铺数组 = 全部满足，`{ or: [串…] }` = 任一满足；缩进跟着这一视图的 keyIndent */
function filtersYamlLines(pad: string, value: unknown): string[] {
  if (Array.isArray(value)) {
    return [`${pad}filters:`, ...value.map((s) => `${pad}  - ${yamlScalar(String(s))}`)]
  }
  const o = (value || {}) as Record<string, unknown>
  const key = Object.keys(o)[0] || 'or'
  return [`${pad}filters:`, `${pad}  ${key}:`, ...(((o[key] as unknown[]) || []) as unknown[]).map((s) => `${pad}    - ${yamlScalar(String(s))}`)]
}
function dropKey(lines: string[], blk: { start: number; end: number; keyIndent: number }, key: string): number {
  for (let i = blk.start; i < blk.end; i++) {
    if (colOf(lines[i]) !== blk.keyIndent) continue
    if (!new RegExp(`^${key}:`).test(lines[i].trim())) continue
    let j = i + 1
    while (j < blk.end && (colOf(lines[j]) > blk.keyIndent || !lines[j].trim())) j++
    // 尾部空行不吃掉：那是人留的排版，不是这个键的一部分
    while (j > i + 1 && !lines[j - 1].trim()) j--
    lines.splice(i, j - i)
    return j - i
  }
  return 0
}

/** 在某一项视图里写一个键（有则替换，无则加在该段末尾） */
function putKey(lines: string[], blk: { start: number; end: number; keyIndent: number }, key: string, body: string[]): void {
  for (let i = blk.start; i < blk.end; i++) {
    if (colOf(lines[i]) !== blk.keyIndent) continue
    if (!new RegExp(`^${key}:`).test(lines[i].trim())) continue
    let j = i + 1
    while (j < blk.end && (colOf(lines[j]) > blk.keyIndent || !lines[j].trim())) j++
    // 尾部空行不吃掉（与 dropKey 同一条）：那些是人留给下一项视图的排版。
    // 早先这里没剥回去，于是每把同一个键重写一次就吃掉一道空行 —— 改几次这份文件就自己挤成一坨，
    // 而"同样的行写回去要逐字节一样"正是这条口唯一该保证的事。
    while (j > i + 1 && !lines[j - 1].trim()) j--
    lines.splice(i, j - i, ...body)
    return
  }
  let insertAt = blk.end
  while (insertAt > blk.start && !lines[insertAt - 1].trim()) insertAt--
  lines.splice(insertAt, 0, ...body)
}

export function patchBaseViewYaml(raw: string, viewName: string, patch: BaseViewPatch): BaseViewPatchResult {
  const src = String(raw ?? '')
  if (!viewName) return { ok: false, error: '没点名要写回哪一个视图 —— 不知道往哪一段里写' }
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const lines = src.split(/\r?\n/)
  if (!findViewBlock(lines, viewName)) {
    return { ok: false, error: `这份 Base 里没有叫「${viewName}」的视图，什么也没写（视图名以文件里的 name 为准）` }
  }
  // 行编辑器交回的是**数组**，"整格删掉"是 null，"只拨那颗开关"要拿盘上那几行改接法 —— 三种到这一视图
  // 里都是同一件事：原定义若是这一组行摊不开的形状（not / 套了一层），压平是改坏、删掉是抹掉，都不代劳。
  // （路由早先把空数组折成 null，于是「删掉这一格」绕过了这道闸 —— 冒烟实测到的就是这一条。）
  const joinOnly = patch.filters === undefined && patch.filtersJoin !== undefined
  const cur = (Array.isArray(patch.filters) || patch.filters === null || joinOnly)
    ? parseBase(src).base?.views.find((x) => x.name === viewName)
    : null
  if (cur && filterRowsOf(cur.filters).opaque) {
    return {
      ok: false,
      error: `视图「${viewName}」的 filters 是行编辑器摊不开的形状（not，或 and/or 里再套一层）—— 用行写回等于把你写的逻辑压平，删掉这一格等于把它抹掉，哪一种都不代劳；这一次一个字节都没动。要改那一条请在「源码」那一格里改`,
    }
  }
  const join: FilterJoin = patch.filtersJoin === 'or' ? 'or' : 'and'
  // 只拨了那颗开关、没重交行 ⇒ 拿盘上现有那几行改接法。（这一格早先是"没传就当没发生"，
  // 于是界面上点了开关、回话说写了，盘上却还是旧接法 —— 宪法 §1.6 的那个形状。）
  // 行必须从 filterRowsOf 那一头拿：盘上此刻可能是 `{ or: [ … ] }` 那种对象形状，当成值递下去就写出
  // `filters: "[object Object]"`，等于把整格洗成一坨垃圾（离盘冒烟实测到的第 2 条）。
  const filtersVal = joinOnly ? (cur ? filterRowsOf(cur.filters).rows : []) : patch.filters
  const p: Record<string, unknown> = { ...(patch as Record<string, unknown>), filters: filtersVal }
  const wrote: string[] = []
  for (const key of VIEWS_KEYS) {
    const raw0 = p[key]
    if (raw0 === undefined) continue
    const val = key === 'filters' && Array.isArray(raw0) ? (raw0 as unknown[]).map(String) : raw0
    const blk = findViewBlock(lines, viewName)
    if (!blk) return { ok: false, error: `写到「${key}」时找不到那一项视图了（前面的改动把 name 那一行弄丢了？）` }
    if (val === null || (Array.isArray(val) && !val.length)) {
      dropKey(lines, blk, key)
      wrote.push(`${key} 已删除`)
      continue
    }
    const pad = ' '.repeat(blk.keyIndent)
    // 「列顺序」那一格的形状闸：`order: [a, b]` 那种一行流式写法，行级重写会把那一行洗坏
    // （与 addFormulaToOrder 同一道闸：宁可拒并说清去哪儿改，不动别人的写法）。
    if (key === 'order') {
      const at = keyLineInBlock(lines, blk, 'order')
      if (at >= 0 && !orderItemLines(lines, at)) {
        return { ok: false, error: `视图「${viewName}」的 order 是一行流式写法（order: [a, b]）—— 换列顺序会先把那一行的形状洗坏，这一次一个字节都没动。要改请在「⋯」→「源码」里自己排那一行` }
      }
    }
    let body: string[]
    if (key === 'filters' && Array.isArray(val)) {
      body = filtersYamlLines(pad, filtersValueOf(val as string[], join) ?? val)
    } else if (key === 'filters' && typeof val === 'object') {
      // 硬墙：这一格认得出的是"一条串"或"一组行"，别的一律拒。走到这里说明上面某一头把对象
      // 当值递下来了 —— 让它落到最后那个 String() 分支就是往盘上写 `[object Object]`。
      return { ok: false, error: `filters 这一格只认一条表达式串或一组行，收到的是「${JSON.stringify(val)}」—— 这一次一个字节都没动` }
    } else if (Array.isArray(val)) {
      body = [`${pad}${key}:`, ...val.map((s) => `${pad}  - ${yamlScalar(String(s))}`)]
    } else if (key === 'limit') {
      const n = Number(val)
      if (!Number.isFinite(n) || n < 0) return { ok: false, error: `limit 要的是非负整数，收到的是「${String(val)}」` }
      body = [`${pad}${key}: ${n}`]
    } else {
      body = [`${pad}${key}: ${yamlScalar(String(val))}`]
    }
    putKey(lines, blk, key, body)
    const orJoin = key === 'filters' && join === 'or' && Array.isArray(val) && val.length > 1
    const label = key === 'sortBy' ? '排序' : key === 'order' ? '列顺序' : `筛选${orJoin ? '（任一满足）' : ''}`
    wrote.push(Array.isArray(val)
      ? `${label} = ${(val as unknown[]).map(String).join(orJoin ? ' 或 ' : key === 'sortBy' ? ' , ' : ' ， ')}`
      : `${key} = ${String(val)}`)
  }
  if (!wrote.length) return { ok: false, error: '没有任何要写的格（排序 / 筛选 / 上限 / 列顺序都是空操作）—— 什么都没动' }
  return { ok: true, text: lines.join(nl), wrote }
}

/* ───────────── 7. 公式：新增 / 改表达式 / 删（把 `formula.*` 那一列从"只能改源码"变成一颗控件） ─────────────
 * Obsidian 的 Base 里公式是一等的：表上点那一列就能改它的表达式，加一条当场多出一列。
 * 我们此前只有源码那一格 —— 于是 `formula.*` 那一列在表格里被标成不可编辑。那是实话，
 * 但实话的本该是「这一档还没做控件」，而不是「你得自己手抄 YAML」。
 *
 * 三条口径（每条都有反向例在锁里）：
 *  ① 行级 splice，不重序列化整份（与 §6 同一条理由：这份 .base 是和 Obsidian 同看的一个文件，
 *     重序列化会把人家写的注释、顺序、别的视图一起洗掉）；
 *  ② 表达式先过**求值器自己**（compileExpr），读不出就在这一处拒掉并把解析器的原话交回界面；
 *     写完还要拿 parseBase 读回来核一遍「还是不是同一句」—— 引号形状猜错时宁可拒，不要写完再让
 *     表上方挂一条我们自己写的红字；
 *  ③ 删一条公式必须把它在别处的引用一起摘干净（视图的 order / 属性表里 `formula.X` 那一格）。
 *     形状不是这三种能干净摘掉的（流式列表 `[a, b]`、别的表达式里用着它）⇒ **不写**，并列出行号。
 *     留一条悬空引用 = 表上凭空多一个空列，而那一列的空会被读成「库里都是空」。
 */
export type BaseFormulaEdit =
  | { op: 'add'; name: string; expr: string; intoView?: string }
  | { op: 'set'; name: string; expr: string }
  | { op: 'delete'; name: string }

export interface BaseFormulaEditResult {
  ok: boolean
  text?: string
  /** 实际写进盘上的那几处（界面上要说清动了什么，不许「保存成功」三个字糊过去） */
  wrote?: string[]
  /** 一个字节都不必写（表达式本来就是这个）—— 路由据此不落盘，免得白刷一次 mtime */
  noop?: boolean
  /** 拒绝时的类别：界面用它决定这句话挂在哪一格里 */
  code?: string
  error?: string
}

/** 公式名会同时当 YAML 键与 `formula.<名字>` 的路径段用，这两处认不了的字符都别放进名字 */
function formulaNameProblem(name: string): string {
  const n = String(name ?? '')
  if (!n) return '公式要有名字 —— 表上那一列的列头就是它（引用它时写 formula.<名字>）'
  if (/\s/.test(n)) return `公式名「${n}」里有空格：空格会让表达式认错边界。名字用一段连续的字符（中文可以，如「距上次改动」）`
  if (n.includes('.')) return `公式名「${n}」里不能有点：列键是 formula.<名字>，点会被当成路径分隔截断（求值器只取 formula. 之后第一段）`
  if (/^[-?:,|>&*!%@`]/.test(n) || /[:#"{}[\]']/.test(n)) {
    return `公式名「${n}」里有 YAML 或表达式认得的记号（- : # " ' { } [ ] 等），写进去会把这份定义弄读不通`
  }
  return ''
}

/** 一行的键名（剥掉前导 `- ` 与包裹的引号）；不是「键: …」形状返回 null */
function keyOfLine(line: string): string | null {
  const t = line.trim().replace(/^-\s+/, '')
  const m = /^([^:]+):(?=\s|$)/.exec(t)
  return m ? unquoteYaml(m[1].trim()) : null
}
/** 冒号后那个标量的值；没有值（键后空着 / 注释 / 多行块）返回 null */
function valueOfLine(line: string): string | null {
  const t = line.trim().replace(/^-\s+/, '')
  const i = t.indexOf(':')
  if (i < 0) return null
  const v = t.slice(i + 1).trim()
  if (!v || v.startsWith('#')) return null
  return unquoteYaml(v)
}
/** 序列项（`- formula.X`）那一项的值 */
function itemValueOf(line: string): string | null {
  const m = /^\s*-\s+(.*)$/.exec(line)
  if (!m) return null
  const v = m[1].trim()
  return v && !v.startsWith('#') ? unquoteYaml(v) : null
}
function unquoteYaml(s: string): string {
  if (s.length > 1 && /^["'].*["']$/.test(s)) { try { return JSON.parse(s) } catch { /* 单引号或写歪的就原样 */ } }
  return s.replace(/^(['"])(.*)\1$/, '$2')
}

/** 顶层某个键那一段（end = 下一个顶层键那一行或文件尾） */
function findTopBlock(lines: string[], key: string): { start: number; end: number } | null {
  const start = lines.findIndex((l) => indentOf(l) === 0 && keyOfLine(l) === key)
  if (start < 0) return null
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim() || /^[ ]*#/.test(l)) continue
    if (indentOf(l) === 0) { end = i; break }
  }
  return { start, end }
}

/** formulas 段里那条公式所在的行（-1 = 没有） */
function formulaEntryAt(lines: string[], fb: { start: number; end: number }, name: string): number {
  for (let i = fb.start + 1; i < fb.end; i++) {
    const l = lines[i]
    if (!l.trim() || /^[ ]*#/.test(l)) continue
    if (indentOf(l) > 0 && keyOfLine(l) === name) return i
  }
  return -1
}

/** formulas 段里现有条目的缩进（一段都没有就按 2 个空格 —— 与 STARTER_BASE 写的那份一致） */
function formulaEntryIndent(lines: string[], fb: { start: number; end: number }): number {
  for (let i = fb.start + 1; i < fb.end; i++) {
    const l = lines[i]
    if (!l.trim() || /^[ ]*#/.test(l)) continue
    return indentOf(l)
  }
  return 2
}

/** 往一个段里追加：跳过段尾的空行与注释（那是人留给下一节的，插进中间就毁了他的排版） */
function blockInsertAt(lines: string[], start: number, end: number): number {
  let at = end
  while (at > start && (!lines[at - 1].trim() || /^[ ]*#/.test(lines[at - 1]))) at--
  return at
}

/** 表达式比排序名更容易撞上 YAML 的注释记号：值里出现「 #」必须加引号，否则读回来那一截就没了。
 *  撞不上时仍走 yamlScalar（与视图写回同一份引号判据，不另立一条）。 */
function yamlExpr(v: string): string {
  return / #|^#/.test(v) ? JSON.stringify(v) : yamlScalar(v)
}

export function editBaseFormula(raw: string, ed: BaseFormulaEdit): BaseFormulaEditResult {
  const src = String(raw ?? '')
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const name = String(ed?.name ?? '').trim()
  if (!ed || (ed.op !== 'add' && ed.op !== 'set' && ed.op !== 'delete')) {
    return { ok: false, code: 'bad_op', error: '只认三种动作：新增 / 改表达式 / 删（收到的是别的，什么都没动）' }
  }
  const fb = findTopBlock(src.split(/\r?\n/), 'formulas')
  // 删是"摘引用"，名字可能来自 Obsidian 那边手写的，所以这一档不拿新增那套字符规则去卡它
  if (ed.op !== 'delete') {
    const np = formulaNameProblem(name)
    if (np) return { ok: false, code: 'bad_name', error: np }
  }
  if (ed.op === 'delete') return deleteBaseFormula(src, nl, name, fb)

  const expr = String(ed.expr ?? '').trim()
  if (!expr) return { ok: false, code: 'empty_expr', error: '表达式是空的 —— 空着的那一条在表上就是一列空值，而"这一列全是空"和"这一条还没写完"是两句话' }
  let compiled: { node: unknown; error?: string }
  try { compiled = compileExpr(expr) } catch (e) {
    return { ok: false, code: 'bad_expr', error: `这一条表达式把解析器弄抛了：${String((e as Error)?.message || e)} —— 没写盘` }
  }
  if (!compiled.node) {
    return { ok: false, code: 'bad_expr', error: `这一条表达式读不出：${compiled.error || '未知原因'}（「${expr.slice(0, 60)}」）—— 没写盘` }
  }

  const lines = src.split(/\r?\n/)
  if (ed.op === 'set') {
    if (!fb) return { ok: false, code: 'no_formula', error: '这份 Base 里没有 formulas 那一节 —— 没有可改的公式（要新加按「＋ 公式」）' }
    const at = formulaEntryAt(lines, fb, name)
    if (at < 0) return { ok: false, code: 'no_formula', error: `formulas 里没有「${name}」这一条（什么也没改）` }
    const val = valueOfLine(lines[at])
    // 多行形状的三种样子都要认出来：值写着块标记（`>``|``&``*`）、值空着、或下一行比这一行更深（续行）。
    // 漏掉第三种（我第一版就漏了）会把替换写成「新表达式 + 一截没人认领的深缩进残行」，
    // 而那截残行读回来是被解析器丢掉的 —— 盘上留着一行永远不生效的字，比拒写更坏。
    const deeper = at + 1 < lines.length && !!lines[at + 1].trim() && indentOf(lines[at + 1]) > indentOf(lines[at])
    if (val === null || deeper || /^[&*|]/.test(val)) {
      return { ok: false, code: 'multiline', error: `「${name}」这一条现在不是「名字: 一行表达式」的形状（折行 / 多行块），行级替换会把它写的形状弄坏 —— 请在源码那一格里改` }
    }
    if (val === expr) return { ok: true, text: src, wrote: [], noop: true }
    lines[at] = ' '.repeat(indentOf(lines[at])) + `${name}: ${yamlExpr(expr)}`
    return finishBaseFormula(src, nl, lines, name, expr, [`公式「${name}」的表达式已换成：${expr}（只动了这一行）`])
  }

  // add
  if (fb && formulaEntryAt(lines, fb, name) >= 0) {
    return { ok: false, code: 'exists', error: `已经有一条叫「${name}」的公式 —— 要改它的表达式请点表上那一列的表头。同名两行写进 YAML 只有一行作数，加了就是悄悄盖掉另一条` }
  }
  const pre = parseBase(src)
  if (!pre.base) {
    return { ok: false, code: 'unreadable', error: `这份 Base 现在就读不通（${pre.problems[0]?.message || '整份文件'}）—— 先修好它再加公式，不然加完谁也说不清表上那一列的错是哪一格的` }
  }
  const entry = `${name}: ${yamlExpr(expr)}`
  if (fb) lines.splice(blockInsertAt(lines, fb.start, fb.end), 0, ' '.repeat(formulaEntryIndent(lines, fb)) + entry)
  else insertFormulasBlock(lines, entry)
  const wrote = [`已新增公式「${name}」= ${expr}`]
  const token = `formula.${name}`
  wrote.push(addFormulaToOrder(lines, pre.base, token, ed.intoView).note)
  return finishBaseFormula(src, nl, lines, name, expr, wrote)
}

/** 一份 `.base` 里 `formulas:` 那一节的落点：没有就在 properties / views 之前插一节，再没有就接在文件尾 */
function insertFormulasBlock(lines: string[], entry: string): void {
  if (!lines.some((l) => l.trim())) { lines.length = 0; lines.push('formulas:', `  ${entry}`, ''); return }
  const before = lines.findIndex((l) => indentOf(l) === 0 && ['properties', 'views'].includes(String(keyOfLine(l))))
  if (before >= 0) { lines.splice(before, 0, 'formulas:', `  ${entry}`, ''); return }
  let at = lines.length
  while (at > 0 && !lines[at - 1].trim()) at--
  lines.splice(at, 0, '', 'formulas:', `  ${entry}`)
}

/** 新增的公式要**当场看得见**：把 `formula.X` 加进那一视图的 order。order 形状不合适就不动它并说清 */
function addFormulaToOrder(lines: string[], base: KbBase, token: string, intoView: string | undefined): { note: string } {
  const views = base.views
  if (!views.length) return { note: '这份 Base 一个视图都没写，没有列可加 —— 公式本身写进去了，但没有地方摆它（先加一个视图）' }
  const want = String(intoView ?? '').trim()
  const view = want ? views.find((v) => v.name === want) : views[0]
  if (!view) return { note: `这份 Base 里没有视图「${want}」，所以没往任何列清单里加这一条（公式本身已经写进去了）` }
  const blk = findViewBlock(lines, view.name)
  if (!blk) return { note: `定位不到视图「${view.name}」的那一段，没动它的列（公式本身已经写进去了）` }
  const at = keyLineInBlock(lines, blk, 'order')
  if (at < 0) {
    // 没写 order 的视图显示的是 defaultColumns（那里不含 formula.*），所以按"此刻显示的列"补一份再把新列加在末尾
    putKey(lines, blk, 'order', [
      ' '.repeat(blk.keyIndent) + 'order:',
      ...defaultColumns(base).concat([token]).map((k) => `${' '.repeat(blk.keyIndent + 2)}- ${yamlScalar(k)}`),
    ])
    return { note: `视图「${view.name}」原来没写 order（默认列里不含公式列），已按它此刻显示的列补了一份并把「${token}」加在末尾` }
  }
  const items = orderItemLines(lines, at)
  if (!items) return { note: `视图「${view.name}」的 order 是一行流式写法（[a, b]），行级往里塞会把那一行的形状洗坏 —— 公式本身写进去了，表上要看见它请在源码里把 ${token} 加进 order` }
  if (items.tokens.includes(token)) return { note: `视图「${view.name}」的列里本来就写着 ${token}（这一列当场就会出来）` }
  lines.splice(items.last + 1, 0, ' '.repeat(items.indent) + `- ${yamlScalar(token)}`)
  return { note: `已把「${token}」加进视图「${view.name}」的列清单末尾 —— 表上立刻多这一列` }
}

/** 某一项视图里某个键所在的那一行（-1 = 没有） */
function keyLineInBlock(lines: string[], blk: { start: number; end: number; keyIndent: number }, key: string): number {
  for (let i = blk.start; i < blk.end; i++) {
    if (colOf(lines[i]) !== blk.keyIndent) continue
    if (keyOfLine(lines[i]) === key) return i
  }
  return -1
}

/** order 那段是不是「一行一项」的块列表：是就交回最后一项的行号、项缩进与现有各项的值。
 *  `order: [a, b]` 那种一行流式写法交回 null —— 行级往里塞会把那一行洗坏（宁可不动它并把原因说清）。 */
function orderItemLines(lines: string[], at: number): { last: number; indent: number; tokens: string[] } | null {
  if (valueOfLine(lines[at]) !== null) return null
  const base = indentOf(lines[at])
  let last = -1
  const tokens: string[] = []
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i]
    if (!l.trim()) continue
    if (indentOf(l) <= base) break
    const v = itemValueOf(l)
    if (v === null) continue
    last = i
    tokens.push(v)
  }
  // 空的块列表（`order:` 后面一项没有）也走这一条：项缩进取键缩进 + 2
  if (last < 0) return { last: at, indent: base + 2, tokens }
  return { last, indent: indentOf(lines[last]), tokens }
}

/** 写完的验收：读回来必须还是同一句表达式（引号 / 转义猜错时宁可拒，不把红字留给表上方） */
function finishBaseFormula(src: string, nl: string, lines: string[], name: string, expr: string, wrote: string[]): BaseFormulaEditResult {
  const text = lines.join(nl)
  const back = parseBase(text)
  if (!back.base) {
    return { ok: false, code: 'unreadable', error: `写完再读，这份 Base 读不通了（${back.problems[0]?.message || '整份文件'}）—— 没有落盘，盘上还是原来那一份` }
  }
  const got = back.base.formulas[name]
  if (got !== expr) {
    return { ok: false, code: 'roundtrip', error: `写完再读回来不是同一句表达式（读到的是「${String(got)}」）—— 没有落盘；这一条的形状请改到源码那一格里写` }
  }
  const ps = back.problems.filter((p) => p.where === 'formulas' || p.where.startsWith(`formulas.${name}`))
  if (ps.length) return { ok: false, code: 'unreadable', error: `这一条写完读不通：${ps[0].message} —— 没有落盘` }
  return { ok: true, text, wrote }
}

/** 可干净摘掉引用的那几行形状：`order: formula.X` 这种单值串（去掉这一行 = 回到默认列，不是坏事） */
const SCALAR_ORDER_KEYS = ['order', 'sortBy', 'orderBy']

function deleteBaseFormula(src: string, nl: string, name: string, fb: { start: number; end: number } | null): BaseFormulaEditResult {
  if (!fb) return { ok: false, code: 'no_formula', error: '这份 Base 里没有 formulas 那一节 —— 没有可删的公式' }
  const lines = src.split(/\r?\n/)
  const at = formulaEntryAt(lines, fb, name)
  if (at < 0) return { ok: false, code: 'no_formula', error: `formulas 里没有「${name}」这一条（什么也没删）` }
  const token = `formula.${name}`
  // 行号一律按**盘上那一份**报（这一次不写盘，用户要打开的正是那一份，不是删完之后的形状）
  const drop = new Set<number>([at])
  for (let i = 0; i < lines.length; i++) {
    if (drop.has(i)) continue
    const l = lines[i]
    const trimmed = l.trim().replace(/^-\s+/, '')
    if (keyOfLine(l) === token && trimmed.startsWith(token + ':')) {
      let j = i + 1
      while (j < lines.length && (colOf(lines[j]) > indentOf(l) || !lines[j].trim())) j++
      while (j > i + 1 && !lines[j - 1].trim()) j--
      for (let k = i; k < j; k++) drop.add(k)
      continue
    }
    if (itemValueOf(l) === token || (SCALAR_ORDER_KEYS.includes(String(keyOfLine(l))) && valueOfLine(l) === token)) drop.add(i)
  }
  const dangling = lines.map((l, i) => ({ l, n: i + 1 })).filter((x) => !drop.has(x.n - 1) && x.l.includes(token))
  if (dangling.length) {
    return {
      ok: false, code: 'dangling',
      error: `删掉「${name}」之后这几行还在引用它，而那种写法行级摘不干净（不想把人家那一行洗坏）：第 ${dangling.map((x) => x.n).join('、')} 行。`
        + `要么先在源码那一格里改掉它们，要么留着这条公式`,
    }
  }
  const keep = lines.filter((_, i) => !drop.has(i))
  const text = keep.join(nl)
  // 引用处数按**连成一片的行算一处**（属性表那一格是「键 + displayName」两行，说成两处就是虚报）
  const sites = [...drop].filter((i) => i !== at && !drop.has(i - 1)).length
  const back = parseBase(text)
  if (back.base && back.base.formulas[name] !== undefined) {
    return { ok: false, code: 'roundtrip', error: `删了再读回来它还在（formulas 里仍认得出「${name}」）—— 没有落盘` }
  }
  if (back.base === null) {
    return { ok: false, code: 'unreadable', error: `删完再读，这份 Base 读不通了（${back.problems[0]?.message || '整份文件'}）—— 没有落盘，盘上还是原来那一份` }
  }
  return {
    ok: true, text,
    wrote: [sites
      ? `已删掉公式「${name}」，并把它在视图列 / 属性表里的 ${sites} 处引用一起摘掉（不留悬空列）`
      : `已删掉公式「${name}」（它没有被任何视图的列或属性表引用，别处的字一个没动）`],
  }
}

/* ───────────── 8. 加一项视图：把工具条上现成的这套条件存成一个新的画法 ─────────────
 * Obsidian 的 Base 里视图是一等的：页签后面那颗「+ Add view」当场把当前的排序 / 分组 / 筛选
 * 落成一项新视图。我们此前能切视图、能把条件写回**已有**那一项，但要加一项只能去源码格里手抄
 * 整段 YAML —— 而 views 是 list-of-maps（缩进一项套一层），手抄最容易出错的地方恰恰是缩进。
 *
 * 两条口径与 §6/§7 同一条血统：
 *  ① 只在 views 那一段的尾部**追加一项**，别处的行逐字节不动（不重序列化整份）；
 *  ② 写完拿 parseBase 读回来核三件事：多了这一项、别的一项没少、这一项自己读得通 ——
 *     核不过就不落盘。表现上这就是「按了加了而清单里看不见」那一族的根治。
 */
export interface NewViewSpec {
  name: string
  /** table / cards / list / kanban；不给是 table */
  type?: string
  /** 显示哪些列；空或省略 = 不写这一格（= 用默认列） */
  order?: string[]
  /** 排序（`-名` 表降序） */
  sortBy?: string[]
  /** 分组列 */
  groupBy?: string
  /** 一条筛选表达式 */
  filters?: string
  /** 显示上限 */
  limit?: number
}
export interface NewViewResult {
  ok: boolean
  text?: string
  wrote?: string[]
  code?: string
  error?: string
}

export function addBaseView(raw: string, spec: NewViewSpec): NewViewResult {
  const src = String(raw ?? '')
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const name = String(spec?.name ?? '').trim()
  if (!name || /[\r\n]/.test(name)) {
    return { ok: false, code: 'bad_name', error: '视图要有名字（页签上当然是它，写回视图定义时也按它认）—— 空着或带换行都不行' }
  }
  const before = parseBase(src)
  if (!before.base) {
    return { ok: false, code: 'unreadable', error: `这份 Base 现在就读不通（${before.problems[0]?.message || '整份文件'}）—— 先修好它再加视图，不然加完说不清是哪一格的错` }
  }
  if (before.base.views.some((v) => v.name === name)) {
    return { ok: false, code: 'exists', error: `这份 Base 里已经有一项视图叫「${name}」—— 两页签同名时点哪一个都说不清，请把名字换一个` }
  }
  const type = String(spec.type ?? '').trim().toLowerCase() || 'table'
  if (!VIEW_TYPES.includes(type)) {
    return { ok: false, code: 'bad_type', error: `视图类型「${type}」我还没实现（会画的是 ${VIEW_TYPES.join(' / ')}）—— 写进去就是一项打开只会报空的视图` }
  }
  const filters = String(spec.filters ?? '').trim()
  if (filters) {
    let compiled: { node: unknown; error?: string }
    try { compiled = compileExpr(filters) } catch (e) {
      return { ok: false, code: 'bad_filter', error: `这条筛选把解析器弄抛了：${String((e as Error)?.message || e)} —— 没加视图` }
    }
    if (!compiled.node) return { ok: false, code: 'bad_filter', error: `这条筛选读不出：${compiled.error || '未知原因'}（「${filters.slice(0, 60)}」）—— 没加视图` }
  }
  const order = (spec.order || []).map((s) => String(s).trim()).filter(Boolean)
  const sortBy = (spec.sortBy || []).map((s) => String(s).trim()).filter(Boolean)
  const groupBy = String(spec.groupBy ?? '').trim()
  const limit = spec.limit === undefined || !Number.isFinite(Number(spec.limit)) ? undefined : Math.max(0, Math.floor(Number(spec.limit)))

  const itemIndent = existingItemIndent(src.split(/\r?\n/))
  const keyIndent = itemIndent + 2
  const pad = ' '.repeat(itemIndent)
  const kp = ' '.repeat(keyIndent)
  const ip = ' '.repeat(keyIndent + 2)
  const lines: string[] = [`${pad}- type: ${type}`, `${kp}name: ${yamlScalar(name)}`]
  if (order.length) lines.push(`${kp}order:`, ...order.map((k) => `${ip}- ${yamlScalar(k)}`))
  if (sortBy.length) lines.push(`${kp}sortBy:`, ...sortBy.map((k) => `${ip}- ${yamlScalar(k)}`))
  if (groupBy) lines.push(`${kp}groupBy: ${yamlScalar(groupBy)}`)
  if (filters) lines.push(`${kp}filters: ${yamlScalar(filters)}`)
  if (limit !== undefined) lines.push(`${kp}limit: ${limit}`)

  const file = src.split(/\r?\n/)
  const vb = findTopBlock(file, 'views')
  if (!vb) {
    // 整份里没有 views 这一节（上面已经确认这份读得通且一个视图都没有）：把节连着第一项一起建起来
    let at = file.length
    while (at > 0 && !file[at - 1].trim()) at--
    file.splice(at, 0, 'views:', ...lines)
  } else {
    file.splice(blockInsertAt(file, vb.start, vb.end), 0, ...lines)
  }
  const text = file.join(nl)
  const wrote = [`已加视图「${name}」（类型 ${type}）`]
  wrote.push(order.length ? `列 = ${order.join(' / ')}` : '列 = 默认（这一视图没写 order）')
  if (sortBy.length) wrote.push(`排序 = ${sortBy.join(' / ')}`)
  if (groupBy) wrote.push(`分组 = ${groupBy}`)
  if (filters) wrote.push(`筛选 = ${filters}`)
  if (limit !== undefined) wrote.push(`上限 = ${limit}`)

  const after = parseBase(text)
  if (!after.base) {
    return { ok: false, code: 'unreadable', error: `加完再读，这份 Base 读不通了（${after.problems[0]?.message || '整份文件'}）—— 没有落盘，盘上还是原来那一份` }
  }
  const added = after.base.views.find((v) => v.name === name)
  if (!added) return { ok: false, code: 'roundtrip', error: '加完再读不到这一项视图（名字那格读歪了？）—— 没有落盘' }
  if (added.type !== type) {
    return { ok: false, code: 'roundtrip', error: `这一项读回来的类型是「${added.type}」而不是「${type}」—— 没有落盘` }
  }
  if (after.base.views.length !== before.base.views.length + 1) {
    return { ok: false, code: 'roundtrip', error: `视图数从 ${before.base.views.length} 变成了 ${after.base.views.length}（应该只多这一项）—— 没有落盘` }
  }
  const mine = after.problems.filter((p) => String(p.where).includes(name))
  if (mine.length) return { ok: false, code: 'roundtrip', error: `这一项自己读不通：${mine[0].message} —— 没有落盘` }
  return { ok: true, text, wrote }
}

/** views 那一段里现有项的缩进（第一项的短横线所在列）。一段都没有就是刚建的节 —— 按 2 个空格 */
function existingItemIndent(lines: string[]): number {
  const vb = findTopBlock(lines, 'views')
  if (!vb) return 2
  for (let i = vb.start + 1; i < vb.end; i++) {
    const m = /^(\s*)-\s/.exec(lines[i])
    if (m) return m[1].length
  }
  return 2
}

/* ───────────── 9. 视图改名 / 删除：把视图的生命周期凑齐（Obsidian 右键页签那两项） ─────────────
 * 加了「＋ 视图」之后，缺的就是这两项：写歪的名字只能整段重抄，多的那一页签只能删掉整份文件。
 * 口径与 §6/§7/§8 一条血统：① 行级 splice，别处逐字节不动；② 写完 parseBase 读回来核数
 * （改名 ⇒ 数量不变、旧名没了、新名有了；删除 ⇒ 只少这一项、其余一项没被顺带动到）；
 * ③ 删到只剩最后一项时**不删** —— 一项视图都没有的 Base 打不开任何东西，那等于把整份定义废掉，
 *    而界面上「删除」那颗是删整份文件的，两件事不该混在同一个动作里。
 */
export interface ManageViewResult {
  ok: boolean
  text?: string
  wrote?: string[]
  code?: string
  error?: string
}

export function manageBaseView(raw: string, op: 'rename' | 'delete', view: string, to?: string): ManageViewResult {
  const src = String(raw ?? '')
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const lines = src.split(/\r?\n/)
  const want = String(view ?? '').trim()
  const before = parseBase(src)
  if (!before.base) {
    return { ok: false, code: 'unreadable', error: `这份 Base 现在就读不通（${before.problems[0]?.message || '整份文件'}）—— 先修好它再动视图` }
  }
  const names = before.base.views.map((v) => v.name)
  if (!names.length) return { ok: false, code: 'no_views', error: '这份 Base 里一项视图都没有，改不了也删不了（要开始请用「＋ 视图」）' }
  const blk = findViewBlock(lines, want)
  if (!blk) {
    return { ok: false, code: 'no_view', error: `这份 Base 里没有一项视图叫「${want}」（有的：${names.join(' / ')}；名字以文件里的 name 为准）` }
  }
  if (op === 'delete') {
    if (names.length <= 1) {
      return {
        ok: false, code: 'last_view',
        error: `「${want}」是这份 Base 里唯一的一项视图 —— 删掉它就一份都打不开了。要删整份定义请用板子右上角那颗「删除」（那件事是删这份 *.base，不碰库里那些档）`,
      }
    }
    let end = blk.end
    while (end > blk.start && !lines[end - 1].trim()) end--
    lines.splice(blk.start, end - blk.start)
    // 删掉之后别留两道空行：那会把这一屏排版越推越松（而 Obsidian 里这份文件还是同一份）
    if (blk.start > 0 && !lines[blk.start - 1].trim() && lines[blk.start] !== undefined && !lines[blk.start].trim()) {
      lines.splice(blk.start, 1)
    }
    const text = lines.join(nl)
    const after = parseBase(text)
    if (!after.base) {
      return { ok: false, code: 'unreadable', error: `删完再读，这份 Base 读不通了（${after.problems[0]?.message || '整份文件'}）—— 没有落盘，盘上还是原来那一份` }
    }
    const left = after.base.views.map((v) => v.name)
    if (left.length !== names.length - 1 || left.includes(want)) {
      return { ok: false, code: 'roundtrip', error: `删完读回来是 ${left.length} 项（应当只少「${want}」这一项）—— 没有落盘，盘上还是原来那一份` }
    }
    if (left.some((n, i) => i < names.length - 1 && n !== names.filter((x) => x !== want)[i])) {
      return { ok: false, code: 'roundtrip', error: '删完其余视图的顺序或名字变了 —— 没有落盘' }
    }
    return { ok: true, text, wrote: [`已删掉视图「${want}」的定义（还剩 ${left.length} 项：${left.join(' / ')}）；库里那些档不受影响`] }
  }

  const next = String(to ?? '').trim()
  if (!next || /[\r\n]/.test(next)) {
    return { ok: false, code: 'bad_name', error: '新名字是空的或带着换行 —— 页签上显示的就是这一格，写坏了这一项就认不出了' }
  }
  if (next === want) return { ok: false, code: 'noop', error: `这一项本来就叫「${want}」，一个字都没改` }
  if (names.includes(next)) return { ok: false, code: 'exists', error: `这份 Base 里已经有一项视图叫「${next}」—— 两个同名页签点了说不清是哪一个` }
  putKey(lines, blk, 'name', [`${' '.repeat(blk.keyIndent)}name: ${yamlScalar(next)}`])
  const text = lines.join(nl)
  const after = parseBase(text)
  if (!after.base) {
    return { ok: false, code: 'unreadable', error: `改完再读，这份 Base 读不通了（${after.problems[0]?.message || '整份文件'}）—— 没有落盘` }
  }
  const left = after.base.views.map((v) => v.name)
  if (left.length !== names.length || left.includes(want) || !left.includes(next)) {
    return { ok: false, code: 'roundtrip', error: `改完读回来的清单是 ${left.join(' / ')}（应当是旧名没了、新名在场）—— 没有落盘` }
  }
  const renamed = after.base.views[left.indexOf(next)]
  const original = before.base.views[names.indexOf(want)]
  const sameExceptName = JSON.stringify({ ...renamed, name: '' }) === JSON.stringify({ ...original, name: '' })
  if (!sameExceptName) {
    return { ok: false, code: 'roundtrip', error: '改名这一趟把这一项的其他格一起动了（类型 / 列 / 排序读回来不一样）—— 没有落盘' }
  }
  return { ok: true, text, wrote: [`视图已改名「${want}」→「${next}」（只动了 name 那一行，这一项的条件与列都没动）`] }
}

/* ───────────── 10. 筛选条件那一行行（Obsidian 的 Add filter：属性 + 操作符 + 值） ─────────────
 * 工具条上那一格一直是"一条表达式串"，写 `status == "done"` 要人记得引号与操作符的写法；
 * Obsidian 给的是行：选一个属性、选一个操作符、填一个值，多条之间是"并且"。
 * 这一节只管三件判据，界面一律不自己拼串（拼第二份写法迟早和求值器对不上）：
 *  ① buildFilterExpr：把三格拼成**求值器真认得的一条**（数与布尔裸写、串加引号，
 *     属性/值里有空格或引号就拒 —— 不猜用户是不是想打 "a b"）；
 *  ② filterRowsOf：把定义里那份 filters 摊回成行。**摊不成行的（or/not 或再套一层）如实报
 *     opaque**，让上层拒绝覆盖 —— 行编辑器把嵌套结构压平就是删掉人家写的逻辑；
 *  ③ 写回：数组 ⇒ `filters:` 下面一行一条；空数组 ⇒ 删掉这一格（"一条筛选都没有"和
 *     "留着一条空的"是两句话）。
 */
export const FILTER_OPS = ['==', '!=', '>=', '<=', '>', '<', '标签是', '标签不是'] as const

/**
 * 档位 ⇒ 这一型**用得出**哪几个操作符。两张表都只从 `FILTER_OPS` 里**挑**（操作符的字面只在那一处真相），
 * 这里只回答「这一型点了会不会必然筛错」：
 * 现读参照物 `kX = ["==","!=","<",">","<=",">="]` 是可比的那一整套、`CX = ["<",">","<=",">="]`
 * 是「比大小才有意义」的一半（app.js@2289315），而 `hasTag` 那一族只对**多值**成立 ——
 * 让布尔属性能选 `<`、让文本属性能选「标签是」，就是摆一条按下去必然筛错的选项。
 * 认不出档位的（`undefined`：这一键根本没进过 `propKinds`）**不窄化**，仍给整套。
 */
export function filterOpsForKind(kind?: PropKind | null): string[] {
  const only = (...want: string[]): string[] => want.filter((o) => (FILTER_OPS as readonly string[]).includes(o))
  switch (kind) {
    case 'checkbox': return only('==', '!=')
    case 'list':
    case 'tags': return only('标签是', '标签不是', '==', '!=')
    case 'number':
    case 'date':
    case 'datetime':
    case 'text': return only('==', '!=', '>=', '<=', '>', '<')
    default: return [...FILTER_OPS]
  }
}

/**
 * 参照物 `registerOperatorFuncConfigs("bases", […])` 那张函数式运算符表在界面侧的一份真相
 * （逐字表见知识库 23 章 §5.2，2026-11-03 现读 v1.12.7）。
 * ⚠ 铁律：菜单上摆得出的每一枚，引擎都必须真算得出（§1.6 —— 摆一条算不出来的运算符
 * 就是界面在说假话）。这里的 `func` 与 `callMethod` 里的那些 `case` 一一对应，
 * 由 `kb-base-filter-funcs.test.ts` ① 组逐个反证。
 */
export interface FilterFuncChoice {
  func: string
  display: string
  inverseDisplay: string
  /** 要不要值那一格（参照物的 `isEmpty` 那一枚就是零参） */
  needsValue: boolean
  /** 只对哪几型成立；不给就是全型。与「比大小只对数值/日期成立」同一条理由。 */
  kinds?: readonly PropKind[]
  /** 只在 `file.*` 那一族上成立（参照物的这几枚就挂在 file 命名空间下）：
   *  给一个普通文本属性摆「在这个文件夹」，它永远筛不出 —— 那正是"按下去必然筛错"的那一种。 */
  fileOnly?: boolean
  /** 菜单里先不提这一枚：`hasTag` 已由「标签是 / 标签不是」那一对中文档占着（同一件事摆两遍就是让人猜哪个不一样） */
  inMenu?: boolean
}

export const FILTER_FUNCS: readonly FilterFuncChoice[] = [
  { func: 'contains', display: '包含', inverseDisplay: '不包含', needsValue: true },
  { func: 'startsWith', display: '开头是', inverseDisplay: '开头不是', needsValue: true },
  { func: 'endsWith', display: '结尾是', inverseDisplay: '结尾不是', needsValue: true },
  { func: 'matches', display: '匹配正则', inverseDisplay: '不匹配正则', needsValue: true },
  { func: 'containsAny', display: '含其中任一', inverseDisplay: '不含任何', needsValue: true, kinds: ['list', 'tags'] },
  { func: 'containsAll', display: '全部含', inverseDisplay: '不全部含', needsValue: true, kinds: ['list', 'tags'] },
  { func: 'isEmpty', display: '是空的', inverseDisplay: '不是空的', needsValue: false },
  { func: 'hasTag', display: '标签是', inverseDisplay: '标签不是', needsValue: true, kinds: ['tags', 'list'], inMenu: false },
  { func: 'hasLink', display: '链接到', inverseDisplay: '不链接到', needsValue: true, fileOnly: true },
  { func: 'inFolder', display: '在这个文件夹', inverseDisplay: '不在这个文件夹', needsValue: true, fileOnly: true },
  { func: 'hasProperty', display: '有这个属性', inverseDisplay: '没有这个属性', needsValue: true, fileOnly: true },
]

/** 一格里选中的运算符：比较那一族是字面本身；函数那一族是 `func` 或 `!func`（参照物就是同一枚摆正、反两格） */
export interface FilterOpChoice { value: string; label: string }

export function filterFuncOf(value: string): { choice: FilterFuncChoice; inverse: boolean } | null {
  const inverse = value.startsWith('!')
  const name = inverse ? value.slice(1) : value
  const choice = FILTER_FUNCS.find((f) => f.func === name)
  return choice ? { choice, inverse } : null
}

/**
 * 比较那一族的措辞按属性的类型换 —— 参照物逐字是：`==` 在数值上写 `=`、日期上写 `is on`、
 * 列表上写 `is exactly`；`<` 在日期上写 `before`。字面不照搬英文（那是它的语言），
 * 照搬的是**档位划分**：同一枚运算符在不同型上要换成那一型读得通的说法。
 */
export function filterLabelOf(op: string, kind?: PropKind | null): string {
  const k = kind ?? null
  if (k === 'number') {
    if (op === '==') return '='
    if (op === '!=') return '≠'
  }
  if (k === 'date' || k === 'datetime') {
    const map: Record<string, string> = { '==': '是哪天', '!=': '不是哪天', '<': '早于', '<=': '不晚于', '>': '晚于', '>=': '不早于' }
    if (map[op]) return map[op]
  }
  if (k === 'list' || k === 'tags') {
    if (op === '==') return '就是'
    if (op === '!=') return '就不是'
  }
  return op
}

/** 那一颗操作符下拉的全部档位（比较那一族按类型挑 + 函数那一族的正反两格）。
 *  `propKey` 决定 `file.*` 那一族（hasLink / inFolder / hasProperty）出不出得来 ——
 *  它们挂在 file 命名空间上，给普通属性摆一颗就是摆一条永远筛不出的选项。 */
export function filterMenuForKind(kind?: PropKind | null, propKey?: string): FilterOpChoice[] {
  const items: FilterOpChoice[] = filterOpsForKind(kind).map((o) => ({ value: o, label: filterLabelOf(o, kind) }))
  const onFile = /^file(\.|$)/.test(String(propKey ?? '').trim())
  for (const f of FILTER_FUNCS) {
    if (f.inMenu === false) continue
    if (f.fileOnly && !onFile) continue
    if (f.kinds && (!kind || !f.kinds.includes(kind))) continue
    items.push({ value: f.func, label: f.display })
    items.push({ value: `!${f.func}`, label: f.inverseDisplay })
  }
  return items
}

/** 三格 ⇒ 一条表达式。值那一格允许直接写表达式（如 "done" 或 0.7 或 now()），不猜类型 */
export function buildFilterExpr(prop: unknown, op: unknown, value: unknown): { ok: boolean; expr?: string; error?: string } {
  const p = String(prop ?? '').trim()
  const o = String(op ?? '').trim()
  const v = String(value ?? '').trim()
  if (!p) return { ok: false, error: '没点名字：这一条不知道要筛哪一格（选一个属性或写 file.name / formula.X）' }
  if (!/^[A-Za-z0-9_\-\u4e00-\u9fff.:]+$/.test(p)) {
    return { ok: false, error: `属性名「${p}」里有空格或引号这类记号 —— 表达式会认错边界，请从下拉里选，或直接在那一格写完整表达式` }
  }
  if (o === '标签是' || o === '标签不是') {
    const tag = v.replace(/^#/, '')
    if (!tag) return { ok: false, error: '标签那一格去掉 # 之后是空的' }
    return { ok: true, expr: `${o === '标签不是' ? '!file.hasTag(' : 'file.hasTag('}${JSON.stringify(tag)})` }
  }
  if (!(FILTER_OPS as readonly string[]).includes(o)) {
    // 函数那一族（参照物的 `registerOperatorFuncConfigs`）：拼成 `键.函数(值)`，反着在整条前加 `!`。
    // 值那一格不许空着 —— 「包含空串」永远为真，摆出去就是一条看着能用其实筛不掉任何东西的选项。
    const fn = filterFuncOf(o)
    if (!fn) {
      return {
        ok: false,
        error: `操作符「${o}」不在这套里（比较那一族：${FILTER_OPS.join(' / ')}；函数那一族：${FILTER_FUNCS.map((f) => f.func).join(' / ')}，反着在名字前加 !）`,
      }
    }
    const neg = fn.inverse ? '!' : ''
    if (!fn.choice.needsValue) return { ok: true, expr: `${neg}${p}.${fn.choice.func}()` }
    const arg = fn.choice.func === 'hasTag' ? v.replace(/^#/, '') : v
    if (!arg) return { ok: false, error: `「${fn.inverse ? fn.choice.inverseDisplay : fn.choice.display}」这一格没写值 —— 空着它筛不出任何东西` }
    // 「含其中任一 / 全部含」收复数：界面上那一格写 `项目, 紧急` 或 `["项目","紧急"]` 都行，
    // 拼出去是**散着的几枚参数** —— 表达式那层不认 `[...]` 字面量，硬发过去就是"读不出这一条"。
    if (fn.choice.func === 'containsAny' || fn.choice.func === 'containsAll') {
      const parts = arg.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean)
        .map((x) => /^["'].*["']$/.test(x) ? x : JSON.stringify(x))
      if (!parts.length) return { ok: false, error: `「${fn.inverse ? fn.choice.inverseDisplay : fn.choice.display}」那一格里一个候选值都没有` }
      return { ok: true, expr: `${neg}${p}.${fn.choice.func}(${parts.join(', ')})` }
    }
    const lit = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(arg) || /^\[.*\]$/.test(arg) ? arg : JSON.stringify(arg)
    return { ok: true, expr: `${neg}${p}.${fn.choice.func}(${lit})` }
  }
  if (!v) return { ok: false, error: `「${p} ${o}」后面没有值 —— 空着这一条谁都筛不掉（或谁都筛不掉），这不是"没写"` }
  const literal = /^(true|false|null)$/.test(v) || /^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)
  // 只有三种值可以裸写：数/布尔/null、本来就带引号的串、函数调用（now() / date("…") 这种）。
  // 裸词一律加成引号的串 —— 早先这里放过 /^[a-zA-Z_]\w*$/ 那种"看着像标识符"的形，
  // 于是 done 被拼成 `status == done`，而右边那一截在求值器里是"另一个属性"，不是字符串。
  const right = literal || /^["'].*["']$/.test(v) || /^\[.*\]$/.test(v) || /^[a-zA-Z_][\w.]*\(/.test(v) ? v : JSON.stringify(v)
  return { ok: true, expr: `${p} ${o} ${right}` }
}

/** 一组筛选行怎么接起来 —— 就是 Obsidian 那一栏的「Match all / Match any」：整组一个值，不是逐行。 */
export type FilterJoin = 'and' | 'or'

/**
 * 定义里那份 filters ⇒ 一组行 + 一个接法。摊不成这一组的如实说 opaque —— 不许把人家写的逻辑压平。
 *
 * 认得的形状（= 界面上那一组行加那颗开关能表达的）：一条串 / 串的数组 / `{ and: [串…] }` ⇒ 全部满足；
 * `{ or: [串…] }` ⇒ 任一满足。仍交回 opaque 的：not，以及**套了一层**的那些（`{ and: [串, { or: [串…] }] }`）。
 * 为什么嵌套要拒（2026-10-06 一次自己写的幂等测试抓到的）：早先给每一行配一个「和上一行怎么接」，
 * 于是 `A and (B or C)` 摊回来是三行、写回去变成 `(A or B or C)` —— 读起来"同样那几行"，逻辑却换了一个，
 * 那是压平的另一种写法。一组平行行 + 一个接法表示不了嵌套，就如实说表示不了。
 */
export function filterRowsOf(spec: unknown): { rows: string[]; join: FilterJoin; opaque: boolean } {
  const nope = { rows: [] as string[], join: 'and' as FilterJoin, opaque: true }
  if (spec === undefined || spec === null || spec === '') return { rows: [], join: 'and', opaque: false }
  if (typeof spec === 'string') return { rows: [spec], join: 'and', opaque: false }
  const list = (v: unknown): string[] | null => {
    if (!Array.isArray(v)) return null
    const out: string[] = []
    for (const s of v) {
      if (typeof s !== 'string') return null
      out.push(s)
    }
    return out
  }
  if (Array.isArray(spec)) {
    const rows = list(spec)
    return rows ? { rows, join: 'and', opaque: false } : nope
  }
  if (typeof spec === 'object') {
    const o = spec as Record<string, unknown>
    const keys = Object.keys(o).filter((k) => k !== 'type')
    if (keys.length === 1) {
      const j = keys[0].toLowerCase()
      if (j === 'and' || j === 'or') {
        const rows = list(o[j])
        if (rows) return { rows, join: j as FilterJoin, opaque: false }
      }
    }
  }
  return nope
}

/**
 * 行 + 接法 ⇒ 写回这一格的值（filterRowsOf 的反方向，判据只在这一处）：
 * 全部满足 ⇒ 那条平铺数组（老实写法不因支持了"或"而改掉）；任一满足 ⇒ `{ or: [串…] }`。
 * 只有一行时接法无从体现（一行的"任一"就是那一行），照旧写平铺。
 */
function filtersValueOf(rows: string[], join: FilterJoin): unknown[] | Record<string, unknown> | null {
  if (!rows.length) return null
  if (join !== 'or' || rows.length < 2) return rows
  return { or: rows }
}
