/**
 * knowledge-store.ts — 知识库落盘存储层（mock/server.ts 接线，本层可单测）
 * 真相源是 Markdown 文档（frontmatter + 正文）而不是内存数组 —— 内存数组重启即丢全部增删改。
 *   data/knowledge/<filename>.md               全局库（owner: global）
 *   data/agents/<owner>/knowledge/<fn>.md      助手归属库
 * 开机语义与 channels-store 一致：盘上有任何文档 → 文档即真相源；目录全空 → 把代码 seed 首次写出。
 * promote/改 owner = 文档在两个根之间搬家。filename 来自客户端 → 必须过白名单（防 `..`/分隔符穿越）；
 * 拒写不炸进程。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import { createHash } from 'node:crypto'
import { extractWikiLinks, extractAttachmentRefs, buildKbIndex, rewriteWikiTargets } from './kb-links.ts'
import { safeFileSegment } from '../../../src/core-fs-segment.ts'
// frontmatter 的读与写只有那一片叶子（浏览器侧的阅读器也 import 它 ⇒ 屏上看到的 YAML 与盘上同一份判据）
import { splitFrontmatter, spliceFrontmatter, stringifyFrontmatter } from './kb-frontmatter.ts'
// 附件（非文档那批文件）的名单与类型判据一处住在 lib/kb-asset-kinds.ts —— 扫盘这一侧与
// 白板那一侧（canvas-core）与附件读口（mock/kb-assets）三份此前各写一遍，已经漂出过两处不一致。
import { KB_ASSET_EXTS, isKbAssetExt, kbAssetKindOf, kbListKindOf, type KbAssetKind, type KbOtherKind } from './kb-asset-kinds.ts'
// 「这篇档是谁的」的判据住在 lib/kb-owner.ts 一处（2026-10-05 用户裁定：统一库 + 标签区分归属）。
// 本层是它唯一的落盘消费者：读侧派生、写侧打标签、对账口报不一致 —— 都不在这里再写一遍规则。
import { ownerOfTags, setOwnerTag, isOwnerTag, GLOBAL_OWNER } from './kb-owner.ts'
export interface KbDocLike {
  filename: string
  owner?: string
  [k: string]: unknown
}

/**
 * **派生态，绝不写进盘上 frontmatter**（写了就是第二个真相源）：
 *  · `owner` —— 由 `tags` 里的 `agent:<id>` 派生的读数（下游列表/图谱/共享/机器面全按它过滤，
 *    所以它必须留在内存对象上；但盘上那份只该有标签）；
 *  · `source_agent` —— 同一条事实的旧写法（之前 promote/import 都在动它），一并停止落盘；
 *  · `owner_from` / `owner_conflict` —— 只给对账与界面用的诊断位（这篇的归属是从标签读到的、
 *    还是从旧目录兜底出来的、还是两枚归属标签打架）。
 * 旧档里这些键真存在盘上：读侧照样解析（不炸），写侧按这份名单剥掉 ⇒ 一次保存自然把它们带走。
 */
/** 导出是给对账口/迁移命令共用的：派生键名单必须只有一份（§0 硬规则 2），
 *  否则「比对时该不该忽略 owner」在两处各写一遍，早晚一边认它是一边认它是垃圾。 */
export const DERIVED_DOC_KEYS = ['owner', 'source_agent', 'owner_from', 'owner_conflict', 'folder', 'createdDay']

/**
 * 客户端给定文件名是否可作为落盘文档名（`.md` 结尾 + 穿越防护）。
 * 2026-10-05 放宽：**不再要求 ASCII** —— 旧形状把中文名全拒了，实测统一库迁移因此落下 7 篇
 * 人手写的中文档，而那类档盘上本来就存在（vault 导入 / 外部编辑器写进来的）。
 * 放宽的只有「允许非 ASCII」，穿越防护一条没松：路径分隔符（正反斜杠）、`..`、控制字符、
 * NUL、前导点（隐藏文件 / `.git/…`）、空干、超长一律拒，且必须 `.md` 结尾。
 * 真正挡住越权的是「不许有分隔符与 ..」而不是「只准写字母」（与 给技能名放宽同一条判断）。
 */
export function safeKbFilename(fn: unknown): string | null {
  return safeKbName(fn, '.md')
}

/**
 * 白名单本体（刻意带 ext 参数而不是再写一份 `.base` 版）：「这个客户端给的名字能不能当文件名」
 * 是一条判据，两处各写一份就会漂移 —— 一份收紧到只准 ASCII 就把中文名的 Base 全拒了，
 * 一份漏掉前导点就能写出 `.git/x`。统一库现在住两种文件（`*.md` 文档 + `*.base` 视图），
 * 挡的东西（分隔符 / `..` / 控制字符 / 隐藏文件 / 空干 / 超长）对两者一模一样。
 */
export function safeKbName(fn: unknown, ext: string): string | null {
  if (typeof fn !== 'string') return null
  const s = fn.trim()
  if (!s.endsWith(ext)) return null
  const stem = s.slice(0, -ext.length)
  if (!stem || stem.length > 120) return null
  if (s.includes('..')) return null
  if (/[\\/]/.test(s)) return null
  if (/[\u0000-\u001f\u007f]/.test(s)) return null
  if (stem.startsWith('.')) return null
  return s
}

/** 内存对象 → **该落盘的那份属性表**（正文不在表里；`filename` 写在最后一格 —— 它由路径给，
 *  不是文档自述的，所以一贯排在末尾）。
 *  整份重排（serializeKbDoc）与保形改写（kbDiskText 走 spliceFrontmatter 那一条）共读这一份：
 *  「哪些键不许落盘」有两处定义的话，早晚一边落 `owner` 一边不落 —— 那就是第二个真相源。 */
function metaForDisk(doc: KbDocLike, opts: { keepOwner?: boolean } = {}): Record<string, unknown> {
  const { body: _body, filename, ...rest } = doc
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rest)) {
    if (v === undefined) continue
    if (!opts.keepOwner && DERIVED_DOC_KEYS.includes(k)) continue
    out[k] = v
  }
  if (typeof filename === 'string' && filename) out.filename = filename
  return out
}

/** 文档 → Markdown（frontmatter = 标准 YAML；正文原样在末尾）
 *  2026-10-03 起写标准 YAML（Obsidian 的形状：标量不加引号、数组用缩进列表）。
 *  在此之前本函数写的是「每行值 JSON 编码」的方言 —— 那套**仍然是合法 YAML**（`["a","b"]` 是
 *  flow 序列、`"x"` 是双引号标量），所以下面那个解析器一份就读两种，历史档不必先迁完才能读。 */
export function serializeKbDoc(doc: KbDocLike, opts: { keepOwner?: boolean } = {}): string {
  const { body = '', filename } = doc
  // keepOwner = 任务书迁移器的渲染口（tasks-doc-migrate，master 带入）：任务书九字段里 owner 是
  // 落盘标准字段 —— 而 kb 域 2026-10-05 的口径是「归属从标签派生，不写 owner 进 frontmatter」。
  // 两域各自自洽、相撞即幂等破（渲染丢 owner → 第二遍 planFile 又要加回来）。故此处按调用域
  // 分叉：kb 域默认剥（不传 opts），任务书渲染显式 keepOwner —— 字段名单不动，两域语义都不破。
  const meta = metaForDisk(doc, opts)
  const block = stringifyFrontmatter(typeof filename === 'string' && filename ? { ...meta, filename } : meta)
  return ['---', ...(block ? [block] : []), '---', '', String(body ?? '')].join('\n')
}

/** 落盘的到底是哪一份文本，判据只在这里一处：
 *  · 有一份可信的原文当底（这次交回来的整篇，或盘上那一份）⇒ 只改写头部里**真的变了**的那几行，
 *    注释、空行、键序、没动的值全部逐字留着（正文也一样：没改就一个字都不动）；
 *  · 没有底（新建、内存种子、半截 YAML 那种读不出的头部）⇒ 按属性表整份重排，那就是一贯的形状。
 * 为什么必须有第一条：这些 `.md` 同时开在 Obsidian 里，而人手写的头部是带注释与分组的。
 * 一次「改了个标题」把排版全洗掉而界面说一句「已保存」，就是 §1.6 数过的那类假话。 */
function kbDiskText(doc: KbDocLike, baseRaw?: string | null): string {
  const base = typeof baseRaw === 'string' && baseRaw.trim() ? baseRaw : ''
  if (base) {
    const changes = metaForDisk(doc)
    const spliced = spliceFrontmatter(base, changes, {
      // 底里有、这次这张表里没有的键 = 被删掉的属性（头部归文件：删了就是删了，要摘干净）
      removals: Object.keys(splitFrontmatter(base).meta).filter((k) => !(k in changes)),
      body: String(doc.body ?? ''),
    })
    // 行尾跟着底走：全篇 CRLF 的文件（实测知识库里有这种，写入者是外部编辑器）不该因为
    // 改了个属性就被换成 LF —— 那是一次没人要求的整篇重写，而 Obsidian 那边会立刻看见差异
    if (spliced !== null) return /\r\n/.test(base) ? spliced.split('\n').join('\r\n') : spliced
  }
  return serializeKbDoc(doc)
}

/** Markdown → 文档（判据在 `lib/kb-frontmatter.ts` 那一处：YAML 子集 ∪ 本仓历史逐行 JSON 方言；
 *  坏行跳过；无 frontmatter = 全文当 body） */
/** Obsidian 允许这几格写成**标量**（`tags: 甲`、`aliases: 某一个名`），它自己按单元素列表读。
 *  我们下游一片 `(d.aliases || []).join(' ')` —— 字符串能过 `||` 却没有 `.join`，于是整块板崩在
 *  component update 上（2026-10-15 用户实拍：加了外部库之后「主视图渲染出错」）。
 *  归一只在这一个入口做：外部库里的写法五花八门，我们自己的写口产出的本来就是数组。 */
const LIST_DOC_KEYS = ['aliases', 'tags', 'related', 'cssclasses', 'sources']
function toStrList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter((x) => x !== '')
  if (v === null || v === undefined || typeof v === 'object') return []
  return [String(v).trim()].filter((x) => x !== '')
}

export function parseKbDoc(raw: string, filename: string): KbDocLike {
  const { meta, body, hadFrontmatter, rawText } = splitFrontmatter(raw)
  const doc: KbDocLike = { filename }
  if (!hadFrontmatter) {
    doc.body = rawText
    return doc
  }
  doc.body = body
  for (const [k, v] of Object.entries(meta)) {
    // filename 走参数不走文档（同一件事有两个来源时，永远认调用方那个 —— 文件名是路径给的）
    if (!k || k === 'filename') continue
    // 名单外的一律原样：只把"该是列表"的那几格收成数组，不替别人发明值
    // （`sources` 也在那张名单里：跨仓同名卡被合并时，一篇会记好几种来源路径。）
    doc[k] = LIST_DOC_KEYS.includes(k) ? toStrList(v) : v
  }
  return doc
}

/**
 * 旧落点（2026-10-05 起只作**读兼容与迁移**用）：`data/agents/<owner>/knowledge/`。
 * 新写一律落全局根 —— 用户裁定「助手的知识库不要放在他们自己的文件夹内，而是放到统一的知识库里，
 * 用标签来区分是谁的」。保留这个函数是因为：迁移没跑完之前盘上真有旧位置的档，
 * 而 `readKbDocRaw` / `removeKbDoc` 要能找得到它们（找不到就会退化成 reserialized / 静默不删，
 * 那是拿"没读到"演"原文如此"和留双份，两种都是本仓数过的病）。
 */
export function kbDocDir(globalRoot: string, agentsRoot: string, owner: unknown): string {
  const o = typeof owner === 'string' && owner && owner !== 'global' ? owner : null
  if (!o) return globalRoot
  const safe = safeFileSegment(o)
  return pathMod.join(agentsRoot, safe, 'knowledge')
}

/** 统一库：所有档都住全局根，或根下的一个**真目录**（2026-10-09 起按文件夹分类）。
 *  目录认不出来 ⇒ 回到库根，不替人猜一个夹名；要"拒绝而不是搬家"的写口自己先过 `kbSafeFolder`。 */
export function kbWriteDir(globalRoot: string, folder?: unknown): string {
  const f = kbSafeFolder(folder)
  return f ? pathMod.join(globalRoot, f) : globalRoot
}

/** 这篇在库根内的相对目录（Obsidian 的 folder）；库根自己 = 空串。分隔符统一成 `/`。 */
export function kbRelFolder(root: string, dir: string): string {
  const rel = pathMod.relative(root, dir).split(pathMod.sep).join('/')
  return rel && rel !== '.' ? rel : ''
}

/** Windows 不允许出现在一段路径名里的字符（`/` `\` 已经当分隔符处理掉了） */
const FORBIDDEN_FOLDER_CHARS = '<>:"|?*'

/**
 * 一个目录名能不能用。**刻意只列"不该出现的"**：2026-10-05 那条教训是白名单（要求 ASCII）
 * 把中文档名全拒了，落下 7 篇人手写的档 —— 而中文夹名（`小说/第二部`）正是这次要用的东西。
 * 拒的只有：`.`/`..`、前导点、非法字符、控制字符、单段过长、层数过界。
 * 返回 null = 不能用；空串 = 就在库根。
 */
export function kbSafeFolder(raw: unknown): string | null {
  const s = String(raw ?? '').trim().split('\\').join('/')
  if (!s) return ''
  const segs = s.split('/').filter((x) => x !== '')
  // 层数上限只是防失控路径，不是"我们的库长这样"：参照物对目录层数没有任何限制，
  // 而真实 Obsidian 库实测已经用到 6 层（用户那台「小说创作」有 3 行正好在 6 层）——
  // 卡在 6 就等于"第 7 层从此读不到也写不进"，且屏上不会说为什么。
  if (!segs.length || segs.length > 12) return null
  for (const g of segs) {
    if (g === '.' || g === '..' || g.startsWith('.')) return null
    if (g.length > 64) return null
    for (const ch of g) {
      if (FORBIDDEN_FOLDER_CHARS.includes(ch)) return null
      if (ch.charCodeAt(0) < 32) return null
    }
  }
  return segs.join('/')
}

/**
 * 写一篇档：**只落全局根**，并把归属盖进标签（`tags: [agent:<id>]`）。三条口径各有原因：
 *  ① 归属从标签派生，不写 `owner:` 进 frontmatter（见 DERIVED_DOC_KEYS）—— 一份档的归属只许一处定义；
 *     实测过「frontmatter 与目录两边打架」，绕过读档口的工具（Obsidian、外部脚本）只看得见盘上那行。
 *  ② 打完标签再读一次派生（`doc.owner = ownerOfTags(doc.tags).owner`）：写侧与读侧共读同一判据，
 *     不在这里手写第二份"谁拥有它"。
 *  ③ 同名的旧位置副本**一并删掉**：留着就是同一篇档两份盘上真相，下一次开机扫描会两份互覆。
 * 第四个参数 `baseRaw` = 「这次是在哪份文字上改」（整篇原文，含头部）：给了就只改写头部里变了的那几行
 * （见 kbDiskText）；没给（新建、内存种子、外部工具写了半截头部）才整份重排。
 */
/**
 * 同一批「文件名相同」的候选里，按**目录**指认是哪一篇（跨目录同名是真实形状：现存 18 组）。
 * 单拎一个函数是因为这段判断要能被行为锁直接测 —— 长在 HTTP handler 里就只能靠源码锁，那等于没锁。
 * 三条口径（都是本仓点过名的形状）：
 *  · 给了目录 ⇒ 必须精确对上；对不上是 `folder_mismatch` 并交回实际目录，**绝不退回"猜一篇"**
 *    （"用户以为存进了小说夹、盘上却在根"那一族病就是这么来的）；
 *  · 没给目录而候选多于一篇 ⇒ `ambiguous`，由调用方决定拒什么（写与删必须拒；读可以先给首见）；
 *  · 候选只剩一篇 ⇒ 直接命中，`folders` 交回它的目录（界面上那句"在哪个夹"要用）。
 */
export function pickKbDocByFolder(
  candidates: KbDocLike[], folder: string | null | undefined,
): { doc: KbDocLike | null; error: '' | 'folder_mismatch' | 'ambiguous'; folders: string[] } {
  const list = candidates || []
  const folders = list.map((d) => String(d.folder || ''))
  if (!list.length) return { doc: null, error: '', folders }
  /* 「没给目录」与「目录就是库根」是两件事，必须分得开：`kbSafeFolder(null)` 交回**空串**，
   * 所以不能拿它来判"有没有给" —— 否则一篇住在 `brain-docs/` 的普通档会因为调用方没带目录
   * 而被判成「对不上」，把 18 组之外的日常读写路径全拒了（我的行为锁第一版就是这么红的）。
   * null/undefined = 没给；'' = 明确指库根。 */
  if (folder === null || folder === undefined) {
    if (list.length === 1) return { doc: list[0], error: '', folders }
    return { doc: null, error: 'ambiguous', folders }
  }
  const want = kbSafeFolder(folder)
  if (want === null) return { doc: null, error: 'folder_mismatch', folders }
  // ★ 比对必须**两侧同一份折法**（本仓数过那一族：只归一一侧，会把"逐字相等"那一档洗掉）。
  // 上一版是 `String(d.folder||'') === want` —— 左边是盘上原样、右边是 `kbSafeFolder` 折过的
  // （trim + 反斜杠换斜杠 + 去掉空段）。真实外部库里目录名带一个尾空格、或扫盘给出 `\` 分隔，
  // 两边**打印出来看着一模一样**却永远对不上 ⇒ 409 `folder_mismatch`，
  // 而屏上那句自相矛盾的话就是用户 2026-10-17 第 2 条报的「外部编辑会报错，我这边又编辑不了」。
  // 折法只用于**认人**；`kbSafeFolder` 那一层校验（非法字符/超长/点开头）照旧只挡进来的那一条，
  // 不去替盘上那些我们管不着的目录改名字。
  const fold = (x: unknown): string => String(x ?? '').trim().split('\\').join('/')
    .split('/').filter((s) => s !== '').join('/')
  const hit = list.find((d) => fold(d.folder) === fold(want))
  if (hit) return { doc: hit, error: '', folders }
  return { doc: null, error: 'folder_mismatch', folders }
}

export function writeKbDoc(globalRoot: string, agentsRoot: string, doc: KbDocLike, baseRaw?: string | null): boolean {
  const fn = safeKbFilename(doc.filename)
  if (!fn) return false
  const want = typeof doc.owner === 'string' && doc.owner ? doc.owner : GLOBAL_OWNER
  doc.tags = setOwnerTag(doc.tags, want)
  const derived = ownerOfTags(doc.tags)
  // 冲突（两枚归属标签）时 ownerOfTags 交回 global 并把名单带在 conflict 上 —— 写侧照它落，
  // 于是这篇以「全局 + 账上点名」的形态存在，而不是我们替用户挑一位助手当主人。
  doc.owner = derived.owner
  doc.owner_conflict = derived.conflict.length ? derived.conflict : undefined
  // 目录（2026-10-09 起按文件夹分类）：认不出来就**拒绝这一次写**，而不是悄悄搬到库根 ——
  // 「用户以为存进了小说夹、盘上却在根」正是本仓数过的"改了而界面看不出来"那一族。
  const folder = kbSafeFolder(doc.folder)
  if (folder === null) return false
  const dir = kbWriteDir(globalRoot, folder)
  fs.mkdirSync(dir, { recursive: true })
  const p = pathMod.join(dir, fn)
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, kbDiskText(doc, baseRaw))
  fs.renameSync(tmp, p)
  // 旧位置**不由这里清**（2026-10-15 摘掉那一支）：它按「新归属者目录 + 文件名」猜旧地址，而对住在子夹里的那一篇，
  // 那个地址是**另一篇同名档** —— 实测写 `卷二/一章.md` 会把库根的 `一章.md` 删掉（本库现有 18 组同名跨目录）。
  // 旧地址只有调用方知道：主库 PUT 那句 removeKbDoc(prev) 就是它，这里再猜一次就是拿别人的一篇当自己的草稿。
  return true
}

/**
 * 读一篇档的**盘上原文**（Obsidian 的「源码/原文」视图要看到的就是这个，不是我从内存对象
 * 重新格式化出来的那份）。为什么不在路由里自己拼路径读：目录归属的判据住 `kbDocDir` 一处，
 * 第二处拼路径就是 那类「换了数据根还在往生产盘写」的成因。
 * 三种结果分开给（§1.6：「没读到」与「读出来就是这样」的下一步动作相反）：
 *   · file —— 真从盘上读到的原文（含 BOM/行尾原样，交给前端判据去归一）；
 *   · reserialized —— 盘上没有/读不出（内存种子、刚 promote 还没落盘）时按文档对象重出一份，
 *     并**如实带这个标记**：界面据此说得出「这份头部是重排的，不是盘上那份」。
 * `sha` 是那份**盘上文字**的指纹（reserialized 时为 null —— 拿我重排出的文字当"盘上就是这版"就是造假）；
 * 它只为一件事存在：保存前问一句「盘上还是它吗」（同一篇同时开在 Obsidian 里，覆盖=洗掉别人的改动）。
 */
/**
 * 一篇在盘上的**候选位置**（2026-10-15 补上 folder 那一维）。
 * 病是实测的：统一库里的档现在多数住在根下的真目录（brain-docs 91 篇那批），而这一支此前只按
 * 「库根 + 文件名」拼 ⇒ 对它们交回的「原文」其实是**我按内存对象重排的那份头**（reserialized），
 * 连带 sha 为 null ⇒ 保存前那句「盘上这版还是我读到的那版吗」的闸对绝大多数档根本没关过，
 * 而界面仍然写着「这是盘上原文」。
 * 顺序 = 归属者自己那一层优先，再库根（旧形状），最后旧位置：不把「读不到」演成「读到另一篇」。
 */
function kbDocDiskDirs(globalRoot: string, agentsRoot: string, doc: { owner?: unknown; folder?: unknown }): string[] {
  const f = kbSafeFolder(doc?.folder)
  const ownerDir = kbDocDir(globalRoot, agentsRoot, doc?.owner)
  const out: string[] = []
  const push = (d: string): void => { if (!out.includes(d)) out.push(d) }
  if (ownerDir !== globalRoot) { push(f ? pathMod.join(ownerDir, f) : ownerDir); push(ownerDir) }
  push(kbWriteDir(globalRoot, f))
  push(globalRoot)
  return out
}

export function readKbDocRaw(
  globalRoot: string, agentsRoot: string, doc: KbDocLike,
): { raw: string; source: 'file' | 'reserialized'; sha: string | null } {
  const fn = safeKbFilename(doc?.filename)
  if (fn) {
    // 统一库在前、旧位置在后：迁移跑完就只有第一候选；没跑完时第二候选保证「原文」仍是盘上那份，
    // 而不是我按内存对象重排出来的那份（reserialized 那一档说法是给真读不到的人准备的）。
    // 「不在这个位置」用 existsSync 判，不靠 catch 吞 —— 否则权限/占用/盘没挂上这类**真读不出**
    // 会被演成"这里没有，看看下一处"，最后交回一份重排的头部却说是盘上原文。
    for (const dir of kbDocDiskDirs(globalRoot, agentsRoot, doc)) {
      const p = pathMod.join(dir, fn)
      if (!fs.existsSync(p)) continue
      try {
        const text = fs.readFileSync(p, 'utf-8')
        return { raw: text, source: 'file', sha: shaOfDoc(text) }
      } catch (e) {
        console.warn(`[knowledge] ${p} 在那里却读不出（${e instanceof Error ? e.message : String(e)}）—— 换下一处候选`)
      }
    }
    // 读不出必须出声：界面接下来显示的是**按内存属性重排**的那份头部，与盘上那份可能不同
    // （人手编辑过、外部编辑器写了半截、或这篇只在内存里）。不吭声就是把「没读到」演成「原文如此」。
    console.warn(`[knowledge] 读不到 ${fn} 的盘上原文（全局根与旧位置都没有）—— 回退为按内存属性重排的头部，界面会如实标 reserialized`)
  }
  return { raw: serializeKbDoc(doc), source: 'reserialized', sha: null }
}

/** 盘上文字的指纹（内容级，不看 mtime：外部编辑器保存一次未必推进时间戳，而秒级粒度又会漏掉
 *  同一秒内的改动）。sha1 在这里只当「同一份字节变没变」的等值判据，不是安全用途。 */
export function shaOfDoc(text: string): string {
  return createHash('sha1').update(text, 'utf-8').digest('hex')
}

/**
 * 保形改写的那份「底」：只有**真从盘上读到的**原文才有资格当底。
 * 读不到（内存种子、刚 promote 还没落盘）就交回 `text: undefined` ⇒ writeKbDoc 退回整份重排 ——
 * 拿一份我按内存对象重排出来的头部去「保留注释与空行」，注释早就没了，那只会把假话说得更圆。
 * `sha` 同时给出去：保存之前那一问（盘上这版还是我读到的那版吗）用的就是它。
 */
export function kbDiskBase(globalRoot: string, agentsRoot: string, doc: KbDocLike): {
  text: string | undefined; sha: string | null; source: 'file' | 'reserialized'
} {
  const r = readKbDocRaw(globalRoot, agentsRoot, doc)
  return { text: r.source === 'file' ? r.raw : undefined, sha: r.sha, source: r.source }
}

/**
 * 头部（frontmatter）归谁：raw 写入时**文件说了算**的那一批键，与只能由服务端改的那一批。
 * 分开是因为两件事都真实存在：`owner` 是目录归属的镜像（人手工改它会和盘上位置打架，
 * `scanKbOwnership` 就是为这类不一致而存在的对账口），`related` 由 `rebuildKbLinks` 从正文双链
 * 现算 —— 让一次「保存正文」顺手把 related 清成文件里那份旧值，等于把刚重建好的图边抹掉。
 * 其余键（title/domain/tags/aliases/status/score/needs_verification…）人在编辑器里删了就是删了：
 * 保留它们会让「我把这个属性删掉了，刷新又回来」成为界面在说假话。
 */
export const SERVER_OWNED_DOC_KEYS = ['filename', 'owner', 'source_agent', 'related']

export interface RawMergeResult { applied: string[]; dropped: string[] }

/** KbDocLike → buildKbIndex 的入参形状。aliases 在 KbDocLike 上是 unknown（盘上什么形状都可能），
 *  在这里归一：不是数组就当没有、元素一律 String —— 与两份旧索引原本那个
 *  `Array.isArray(d.aliases) ? d.aliases : []` 的循环逐字同语义。 */
function indexRows(docs: KbDocLike[]): Array<{ name: string; title: string; aliases: string[] }> {
  return (docs || []).map((d) => ({
    name: String(d.filename || ''),
    title: String(d.title || ''),
    aliases: Array.isArray(d.aliases) ? (d.aliases as unknown[]).map((x) => String(x)) : [],
  }))
}

/**
 * 把「整篇原文」并进内存文档对象（**原地改**，调用方随后照常 writeKbDoc）。
 * 有开头 `---` 而没闭合 ⇒ 抛错：半截 YAML 猜不得（猜了就等于把用户没写完的头部当成属性表）。
 * 没有任何头部 ⇒ 也按「文件拥有属性」处理（= 用户把整块删了），只保留上面那份服务端键。
 */
export function mergeRawIntoDoc(doc: KbDocLike, rawText: string): RawMergeResult {
  const { meta, body, unclosed } = splitFrontmatter(rawText)
  if (unclosed) throw new Error('frontmatter_unclosed')
  doc.body = body
  const applied: string[] = []
  const dropped: string[] = []
  for (const [k, v] of Object.entries(meta)) {
    if (!k || k === 'filename') continue // 文件名是路径给的，不是文档自己声明的（与 parseKbDoc 同口径）
    if (DERIVED_DOC_KEYS.includes(k)) {
      // 归属是**派生态**（由 tags 里的 agent:<id> 决定，判据在 lib/kb-owner.ts 一处），
      // 让人手写的 `owner:` 行生效就等于谁都能改一行 YAML 把别人的知识底座认领过去。
      // 摘掉它并**点名**（不静默丢 —— 静默丢会让用户以为"我写了而系统没看见"）：
      // 界面的「本次保存移除了 N 个属性」那一句因此天然包含这一格。
      dropped.push(k)
      continue
    }
    doc[k] = v
    applied.push(k)
  }
  for (const k of Object.keys(doc)) {
    if (k === 'body' || SERVER_OWNED_DOC_KEYS.includes(k) || DERIVED_DOC_KEYS.includes(k) || k in meta) continue
    delete doc[k]
    dropped.push(k)
  }
  // **归属由这次交回来的那份 tags 决定**（用户 2026-10-05 裁定：统一库里用标签区分是谁的）。
  // 不补这一步的话：她在属性表/原文里删掉 `agent:xxx` 那枚标签（或整格 tags），内存里的旧 owner 还在，
  // 下一次 writeKbDoc 又把标签盖回去 —— 界面表现为「我删了它又回来」，而那件事正是她要能做的
  // （把一篇从某位助手名下转回全局 = 摘掉那枚标签；promote 那颗钮只是同一件事的快捷键）。
  // 放在最后一步、无条件做：mergeRawIntoDoc 只在「整篇原文写回」这一条路上被调用，
  // 那条路上文件就是属性的权威（与上面「文件拥有属性」的既有口径同一条），不留"这次不算"的例外。
  doc.owner = ownerOfTags(doc.tags).owner
  return { applied, dropped }
}

export function removeKbDoc(globalRoot: string, agentsRoot: string, doc: { filename?: unknown; owner?: unknown; folder?: unknown }): void {
  const fn = safeKbFilename(doc?.filename)
  if (!fn) return
  /** 目录必须参与定位（2026-10-09 起档住真目录里）。上一版只按文件名去**库根**找 ⇒ 两种后果：
   *  ① 住在 `小说/` 里那篇删不掉（表现是"我删了而它下次开机又回来"，正是本函数注释要防的那件事）；
   *  ② 库根恰有一篇同名的（现库 18 组跨目录同名）⇒ 删掉的是**别人那一篇**。
   *  非法目录名 ⇒ 一个位置都不动：拿着猜出来的路径去 rm 就是删别人的档。 */
  const folder = kbSafeFolder(doc?.folder)
  if (folder === null) {
    console.warn(`[knowledge] 这一篇的目录名不合法（${String(doc?.folder)}），一个文件都没删：${fn}`)
    return
  }
  const owner = typeof doc?.owner === 'string' ? doc.owner : 'global'
  const dirs = [kbWriteDir(globalRoot, doc?.folder)]
  // 助手名下才有"旧位置"这一说（统一库之前每位助手一格）。owner=global 时 `kbDocDir` 交回的就是
  // **库根本身** —— 给了目录的那一篇绝不能再去动库根，那正是上面第 ② 条误删别人那一篇的路径。
  if (owner !== 'global') dirs.push(kbDocDir(globalRoot, agentsRoot, owner))
  for (const dir of dirs) {
    const p = pathMod.join(dir, fn)
    if (!fs.existsSync(p)) continue // 那个位置本来就没有这一篇：静默是如实，不是吞
    try {
      fs.rmSync(p)
    } catch (e) {
      // 删不掉要说出来 —— 内存里已经没有了而盘上还在，下一次开机它就复活（这条正是本函数要防的事）
      console.warn(`[knowledge] 删不掉 ${p}：${e instanceof Error ? e.message : String(e)} —— 内存已移除，下次扫描会把它读回来`)
    }
  }
}

/**
 * 一篇档在盘上的字节数与修改时刻（Obsidian Base 的 `file.size` / `file.mtime` 就取自这一对）。
 * 为什么要有这一处而不是让调用方自己 stat：盘的落点判据住 `kbWriteDir` + `kbDocDir` 两处
 * （统一库为常态、旧位置是迁移残留），调用方自己拼一次路径就是 那类「换了数据根还在往
 * 生产盘写」的成因起点。取不到一律交回 null 而不是 0 —— 表里一个假 0 会被读成「这篇真的是 0 字节」。
 */
export function statKbDoc(globalRoot: string, agentsRoot: string, doc: { filename?: unknown; owner?: unknown }): { bytes: number | null; mtimeMs: number | null } {
  const fn = safeKbFilename(doc?.filename)
  if (!fn) return { bytes: null, mtimeMs: null }
  for (const dir of [kbWriteDir(globalRoot), kbDocDir(globalRoot, agentsRoot, doc?.owner)]) {
    const p = pathMod.join(dir, fn)
    if (!fs.existsSync(p)) continue
    try {
      const st = fs.statSync(p)
      return { bytes: st.size, mtimeMs: st.mtimeMs }
    } catch {
      return { bytes: null, mtimeMs: null } // 读不出就是读不出，不拿上一个候选位置的数冒充这一篇
    }
  }
  return { bytes: null, mtimeMs: null }
}

/**
 * 归属对账：把「归属说不清」的档逐条点名。**只报数不修盘** —— 搬动某位助手的知识底座是人的决定
 * （同一条口径），迁移本身是显式命令 `npm run kb:unify`。判据（统一库 + 标签区分归属）找
 * 四种「仍然有两个来源」的残留：`unmoved`（还住 agents/<id>/knowledge/ 旧目录，迁移未跑）、
 * `conflict`（同一篇挂两枚归属标签 —— 绝不替用户挑一位当主人）、`illegal-tag`（agent: 前缀但
 * id 不合法，不该有归属含义却被读成有）、`stale-owner-key`（frontmatter 还写着 owner:/source_agent:
 * —— 第二个真相源，一次保存或迁移就带走）。全空 = 统一库达成。
 * 目前唯一的读者是 `npm run kb:unify`（复核段）与两条锁 —— 开机日志还没接它，这里只把「谁在读」
 * 写准，不留一句「开机日志会报」的假话。
 */
export interface KbOwnershipIssue {
  file: string
  dir: string
  kind: 'unmoved' | 'conflict' | 'illegal-tag' | 'stale-owner-key' | 'unreadable'
  detail: string
  owner: string
}

export function scanKbOwnership(globalRoot: string, agentsRoot: string): KbOwnershipIssue[] {
  const bad: KbOwnershipIssue[] = []
  const check = (dir: string, dirOwner: string) => {
    if (!fs.existsSync(dir)) return
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md')) continue
      let raw = ''
      let doc: KbDocLike
      try {
        raw = fs.readFileSync(pathMod.join(dir, f), 'utf-8')
        doc = parseKbDoc(raw, f)
      } catch {
        // 读不出/解析坏：这一格要出现在账上，不能被跳过当成一致
        bad.push({ file: f, dir, kind: 'unreadable', detail: '(读不出)', owner: '' })
        continue
      }
      // 头部没闭合：splitFrontmatter 把整篇当正文 ⇒ 标签读不出来，归属会**静默变成全局**。
      // 旧判据专门钉过「读不出的档不许被跳过当成一致」，换了权威来源这条也不能丢。
      if (splitFrontmatter(raw).unclosed) {
        bad.push({ file: f, dir, kind: 'unreadable', detail: '(头部没闭合，归属标签读不出来)', owner: '' })
      }
      const declared = String(doc.owner ?? '')
      const derived = ownerOfTags(doc.tags)
      const tagOwner = derived.owner !== GLOBAL_OWNER ? derived.owner : ''
      if (derived.conflict.length) bad.push({ file: f, dir, kind: 'conflict', detail: derived.conflict.join(' / '), owner: tagOwner })
      if (derived.illegal.length) bad.push({ file: f, dir, kind: 'illegal-tag', detail: derived.illegal.join(' / '), owner: '' })
      if (dirOwner) bad.push({ file: f, dir, kind: 'unmoved', detail: `仍在旧目录（标签归属=${tagOwner || '无'}）`, owner: tagOwner || dirOwner })
      if (declared || String(doc.source_agent ?? '')) {
        bad.push({ file: f, dir, kind: 'stale-owner-key', detail: `frontmatter 仍写着 owner=${declared || '(空)'} source_agent=${String(doc.source_agent ?? '')}`, owner: tagOwner })
      }
    }
  }
  check(globalRoot, '')
  if (fs.existsSync(agentsRoot)) {
    for (const a of fs.readdirSync(agentsRoot)) {
      const kbDir = pathMod.join(agentsRoot, a, 'knowledge')
      if (fs.existsSync(kbDir)) check(kbDir, a)
    }
  }
  return bad
}

/**
 * 读侧派生：标签是权威，旧目录只兜底（迁移没跑完时那篇档不能凭空换个主人、也不能从所有视图消失）。
 * 三种来源各留一个读数（`owner_from`），对账与界面据此说得出「这篇的归属是从标签读的还是从目录猜的」。
 */
function deriveDocOwner(doc: KbDocLike, dirOwner: string): KbDocLike {
  const derived = ownerOfTags(doc.tags)
  if (derived.conflict.length) {
    doc.owner = GLOBAL_OWNER
    doc.owner_conflict = derived.conflict
    doc.owner_from = 'conflict'
    return doc
  }
  if (derived.owner !== GLOBAL_OWNER) {
    doc.owner = derived.owner
    doc.owner_from = 'tag'
    return doc
  }
  doc.owner = dirOwner || GLOBAL_OWNER
  doc.owner_from = dirOwner ? 'dir' : 'global'
  return doc
}

function scanDir(dir: string, dirOwner?: string, root = dir, budget?: { left: number }): KbDocLike[] {
  const out: KbDocLike[] = []
  if (!fs.existsSync(dir)) return out
  if (budget && budget.left <= 0) return out
  const folder = kbRelFolder(root, dir)
  let entries: fs.Dirent[]
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    if (budget && budget.left <= 0) return out
    // 隐藏夹与隐藏档不进库（`.obsidian`、`.git`、`.tmp-*` 那一类都在这一句外面）
    if (e.name.startsWith('.')) continue
    const p = pathMod.join(dir, e.name)
    // 递归：用户 2026-10-09 要把分类改成「按文件夹」（Obsidian 的分类机制就是真 TFolder 树，
    // 标签在他那儿只承担检索/计数，不承担归属）。旧形状是平铺一层，所以这一句之前
    // 库根以下的子目录**根本不进内存** —— 加了也不出现在列表/图谱/Base 里。
    if (e.isDirectory()) { out.push(...scanDir(p, dirOwner, root, budget)); continue }
    if (!e.isFile() || !e.name.endsWith('.md')) continue
    // 单篇那一份解析（口径只有这一处，见 parseKbDocAt）：读不出来就跳过这一篇
    const doc = parseKbDocAt(p, e.name, folder, dirOwner)
    if (!doc) continue
    if (budget) budget.left--
    out.push(doc)
  }
  return out
}

/**
 * **单篇**定点解析：与 `scanDir` 里那一份**逐字同口径**（头部怎么切 / 目录怎么算 /
 * 创建日怎么取 / 归属怎么派生）—— 判据只有这一处，别在别处再切一次头部。
 * 为什么要有这一口（用户 2026-11-11「仓库打开都很卡」）：外部库「打开一篇」此前先扫整库，
 * 每篇都 `readFileSync` + 切一遍 YAML 头（实测主库单遍 14.8s），而这一条只要**一篇**。
 * 找路径是 `readdir` 的活（不碰正文），解析是 `readFile` 的活 —— 两件事分开做。
 * 读不出（坏文件 / 权限 / 占用）⇒ 交回 null：那一篇当"这一库里没有"，不许拿半截内容顶上。
 */
export function parseKbDocAt(file: string, filename: string, folder: string, dirOwner?: string): KbDocLike | null {
  try {
    const doc = parseKbDoc(fs.readFileSync(file, 'utf-8'), filename)
    doc.folder = folder
    doc.createdDay = kbCreatedDay(file)
    return deriveDocOwner(doc, dirOwner || '')
  } catch {
    return null
  }
}

/**
 * 这一篇的**创建日**（Obsidian 文件浏览器排序里那两档 `Created time` 用的就是 `stat.ctime`，
 * 而 ctime 在他那儿是"出生"不是"改状态"）。形状与 `modified` 一致：`YYYY-MM-DD`，天精度。
 * 三条不许含糊的：
 *  · `birthtime` 在不少平台上是 0 或 1970 ⇒ 回落 `ctime`，而不是当成"很久以前"（那是拿读不到冒充读数）；
 *  · 两个都拿不到 ⇒ **留 undefined**，由排序那一档把它们沉底并保留原序（见 `sortRows` 的同一条律）；
 *  · 读盘失败不 throw：一篇 stat 不出来的档不该把整次扫描带崩。
 */
function kbCreatedDay(p: string): string | undefined {
  try {
    const st = fs.statSync(p)
    const ms = st.birthtimeMs > 0 && st.birthtime.getFullYear() > 1971 ? st.birthtimeMs : st.ctimeMs
    if (!Number.isFinite(ms) || ms <= 0) return undefined
    return new Date(ms).toISOString().slice(0, 10)
  } catch {
    return undefined
  }
}

/**
 * 把一篇档**移到库根内的另一个真目录**（Obsidian 的 `fileManager.renameFile` 同型：内部就是
 * `vault.rename`，撞名不覆盖而是失败回话）。三条口径，各有实测理由：
 *  ① **只换目录、不换文件名** —— 我们这一库的文档身份就是文件名（`select(name)`、图谱节点 id、
 *    `[[双链]]` 全按名字/别名解析），所以移动不碰链接；这也意味着**同名必须拒绝**：
 *    覆盖 = 洗掉别人那一篇，静默并存 = 内存里按名字互相盖（本仓数过的双份真相）。
 *  ② 旧的助手私有目录（`owner_from === 'dir'`）里那篇**拒绝移动**：那一篇的真实落点不在库根下，
 *    按 `folder` 拼出来的路径是猜的，猜错了就演成"移动成功而盘上没动"。
 *  ③ 移动成功之后才更新内存那一份的 `folder`，并且**旧位置不留副本**（删不掉就点名，不演成功）。
 */
export interface KbMoveResult { ok: boolean; noop?: boolean; from?: string; to?: string; reason?: string }

export function moveKbDoc(globalRoot: string, docs: KbDocLike[], name: string, rawFolder: unknown, rawFrom?: unknown): KbMoveResult {
  const all = docs.filter((d) => String(d.filename) === String(name))
  if (!all.length) return { ok: false, reason: '库里没有这篇（文件名要对，含 .md）' }
  // 「同名几篇」是本库的真实形状（身份 = 文件名，而递归扫描之后不同目录里可以有同名档）：
  // 不带来源就静默挑第一篇 = 把另一篇搬走。Obsidian 那边寻址用的是完整 path，不会含糊；
  // 我们这一层寻址按名字，所以同名时**必须拒绝并要人来指认**，而不是猜。
  const from = rawFrom === undefined || rawFrom === null ? null : kbSafeFolder(rawFrom)
  if (from === null && rawFrom !== undefined && rawFrom !== null) return { ok: false, reason: '来源目录名不能用（穿越或非法字符）' }
  const cands = from === null ? all : all.filter((d) => String(d.folder ?? '') === from)
  if (!cands.length) return { ok: false, reason: from === null ? '库里没有这篇' : `「${name}」不在目录「${from || '(库根)'}」里` }
  if (cands.length > 1) {
    return { ok: false, reason: `库里有 ${cands.length} 篇同名档「${name}」（在：${cands.map((d) => String(d.folder || '(库根)')).join('、')}）—— 按文件名认不出是哪一篇，请带上所在目录` }
  }
  const doc = cands[0]
  if (String(doc.owner_from ?? '') === 'dir') return { ok: false, reason: '这篇还住在旧的助手目录里，先迁进统一库再移动' }
  const folder = kbSafeFolder(rawFolder)
  if (folder === null) return { ok: false, reason: '目录名不能用（穿越、非法字符、过深或过长）' }
  const cur = pathMod.join(globalRoot, String(doc.folder ?? ''), String(name))
  const dst = pathMod.join(kbWriteDir(globalRoot, folder), String(name))
  if (cur === dst) return { ok: true, noop: true, from: folder, to: folder }
  if (!fs.existsSync(cur)) return { ok: false, reason: '盘上找不到这一篇（内存说有、盘上没有 —— 先重新加载这一库）' }
  if (fs.existsSync(dst)) return { ok: false, reason: `目标目录里已经有同名的档：${folder || '(库根)'}/${name} —— 文件名是这篇的身份，不覆盖` }
  try {
    fs.mkdirSync(pathMod.dirname(dst), { recursive: true })
    fs.renameSync(cur, dst)
  } catch (e) {
    return { ok: false, reason: `移动失败：${(e as Error).message}` }
  }
  doc.folder = folder
  return { ok: true, from: String(cur.replace(globalRoot + pathMod.sep, '')).split(pathMod.sep).join('/'), to: folder ? `${folder}/${name}` : name }
}

/**
 * 复制那一条口 = 参照物的 `adapter.copy` + `fileManager.getAvailablePath`（两处都是现读的）：
 *  ① **字节照搬，不重新渲染**。重新写一遍会把人手写的 frontmatter 重排 —— 那是内容改写不是复制。
 *     唯一跟着改的一格是 `filename:`：本仓的铁律是「文件名那一格只从路径补」，复制体留着旧名
 *     就是让路径与那一格互相矛盾（本仓在双份真相上数过不止一次）。
 *  ② 撞名**不覆盖而是换名**，换名律逐字抄他那句
 *     `for(var n=1,i=insertExtension(e,t); this.getAbstractFileByPathInsensitive(i);) i = insertExtension(e+" "+n,t),n++`
 *     ⇒ `笔记.md` → `笔记 1.md` → `笔记 2.md`（他不清掉已有的尾巴数字，照抄就不自作主张），
 *     且存在性判据**不分大小写**（Windows 上大小写同名本来就是同一个文件）。
 *  ③ 与移动同一批前置拒绝：库里没有 / 同名指认不清 / 还住在旧助手目录 / 目录名非法 —— 都是"没做就是没做"。
 */
export interface KbCopyResult { ok: boolean; name?: string; folder?: string; reason?: string }

/** 目标目录里那个名字被占了就往后加数字（参照物 getAvailablePath 那一支，扩展名留在最后） */
export function availableKbName(dir: string, name: string): string {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  const taken = (n: string): boolean => {
    let ents: string[] = []
    try { ents = fs.readdirSync(dir) } catch { return false }
    const want = n.toLowerCase()
    return ents.some((e) => e.toLowerCase() === want)
  }
  if (!taken(`${base}${ext}`)) return `${base}${ext}`
  for (let n = 1; ; n++) {
    const cand = `${base} ${n}${ext}`
    if (!taken(cand)) return cand
  }
}

export function copyKbDoc(globalRoot: string, docs: KbDocLike[], name: string, rawFolder: unknown, rawFrom?: unknown): KbCopyResult {
  const all = docs.filter((d) => String(d.filename) === String(name))
  if (!all.length) return { ok: false, reason: '库里没有这篇（文件名要对，含 .md）' }
  const from = rawFrom === undefined || rawFrom === null ? null : kbSafeFolder(rawFrom)
  if (from === null && rawFrom !== undefined && rawFrom !== null) return { ok: false, reason: '来源目录名不能用（穿越或非法字符）' }
  const cands = from === null ? all : all.filter((d) => String(d.folder ?? '') === from)
  if (!cands.length) return { ok: false, reason: from === null ? '库里没有这篇' : `「${name}」不在目录「${from || '(库根)'}」里` }
  if (cands.length > 1) {
    return { ok: false, reason: `库里有 ${cands.length} 篇同名档「${name}」（在：${cands.map((d) => String(d.folder || '(库根)')).join('、')}）—— 按文件名认不出要复制哪一篇，请带上所在目录` }
  }
  const doc = cands[0]
  if (String(doc.owner_from ?? '') === 'dir') return { ok: false, reason: '这篇还住在旧的助手目录里，先迁进统一库再复制' }
  const folder = kbSafeFolder(rawFolder)
  if (folder === null) return { ok: false, reason: '目录名不能用（穿越、非法字符、过深或过长）' }
  const cur = pathMod.join(globalRoot, String(doc.folder ?? ''), String(name))
  if (!fs.existsSync(cur)) return { ok: false, reason: '盘上找不到这一篇（内存说有、盘上没有 —— 先重新加载这一库）' }
  const dir = kbWriteDir(globalRoot, folder)
  let next = ''
  try {
    fs.mkdirSync(dir, { recursive: true })
    next = availableKbName(dir, String(name))
    fs.copyFileSync(cur, pathMod.join(dir, next))
  } catch (e) {
    return { ok: false, reason: `复制失败：${(e as Error).message}` }
  }
  // 只有 filename 那一行跟着新名字走：整份重写就是第二次真相源（见上面口径 ①）
  const dstAbs = pathMod.join(dir, next)
  try {
    const raw = fs.readFileSync(dstAbs, 'utf8')
    const fixed = raw.replace(/^filename:[ \t]*.*$/m, `filename: ${next}`)
    if (fixed !== raw) fs.writeFileSync(dstAbs, fixed, 'utf8')
  } catch { /* 这一格补不上不影响复制成了：内容在、名字对，读数里也不报成功盖住它 */ }
  docs.push({ ...doc, filename: next, folder })
  return { ok: true, name: next, folder }
}

/**
 * 建一个库根内的真目录。**显式名**的口径：已存在 ⇒ 幂等回同一个夹（不覆盖内容、也不改人名）；
 * 不存在 ⇒ 连父夹一起建。Obsidian 那条 `getAvailablePath` 去重是给"未命名文件夹"那个**默认名**用的
 * （`createFolder(prefix + labelUntitledFolder())`），我们没有那个入口 ⇒ 不去重，
 * 免得把用户写的名字悄悄换成另一个（那是要骗人的：他以为建的是「小说」）。
 */
export function ensureKbFolder(globalRoot: string, rawName: unknown): { ok: boolean; folder?: string; reason?: string } {
  const wanted = kbSafeFolder(rawName)
  if (wanted === null || wanted === '') return { ok: false, reason: '夹名不能用（空、穿越、非法字符、过深或过长）' }
  const dir = pathMod.join(globalRoot, wanted)
  if (fs.existsSync(dir)) return { ok: true, folder: wanted }
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    return { ok: false, reason: `建夹失败：${(e as Error).message}` }
  }
  return { ok: true, folder: wanted }
}

/**
 * 库根内的**整棵子树改名**（Obsidian 文件浏览器那一档：改一层 = 那一层里所有文件跟着走）。
 * 五条闸，每一条都把为什么交回界面（这一层动的是别人的内容，静默失败比拒绝更坏）：
 *  ① 新旧名都要是合法的库根内路径（穿越、非法字符、过深过长一律拒，与建夹同一条 `kbSafeFolder`）；
 *  ② 源不在盘上 ⇒ 拒（不"顺手建一个空的"）；
 *  ③ 目标已存在 ⇒ 拒。参照物会 `getAvailablePath` 换个名，但那是给"未命名文件夹"那种**默认名**用的；
 *     这里的名字是人手打的，悄悄换成另一个就是替他改了个他没写的名字；
 *  ④ 不许把自己套进自己（`a` → `a/b`，或 `a/b` → `a` 那种反向嵌套）；
 *  ⑤ 库根本身不给改（那是用户的盘，不是我们的一层目录）。
 */
export function renameKbFolder(globalRoot: string, rawFrom: unknown, rawTo: unknown): { ok: boolean; folder?: string; reason?: string } {
  const from = kbSafeFolder(rawFrom)
  const to = kbSafeFolder(rawTo)
  if (from === null || from === '') return { ok: false, reason: '原目录那一格读不出合法路径' }
  if (to === null || to === '') return { ok: false, reason: '新夹名不能用（空、穿越、非法字符、过深或过长）' }
  if (from === to) return { ok: true, folder: to }
  const src = pathMod.join(globalRoot, from)
  const dst = pathMod.join(globalRoot, to)
  if (!fs.existsSync(src)) return { ok: false, reason: `库里没有「${from}」这一层` }
  if (fs.existsSync(dst)) return { ok: false, reason: `「${to}」已经在那儿了 —— 不覆盖，也不替你换一个名字` }
  if (to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) return { ok: false, reason: '不能把一层目录移进它自己的子里' }
  try {
    const parent = pathMod.dirname(dst)
    if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true })
    fs.renameSync(src, dst)
  } catch (e) {
    return { ok: false, reason: `改名失败：${(e as Error).message}` }
  }
  return { ok: true, folder: to }
}

/**
 * 删一层目录 = **整棵搬进库外的回收档**，不是就地 unlink。参照物默认丢系统回收站；
 * 这一版落在 `<回收根>/<夹名>@<日期时间>`，两个理由：报"删了"就得说得出去哪恢复（§1.6），
 * 而放在库根里就会被自己的扫描认成一层新目录（树当场多出一夹"已删除"）。
 */
export function trashKbFolder(globalRoot: string, trashRoot: string, rawFolder: unknown): { ok: boolean; movedTo?: string; reason?: string } {
  const from = kbSafeFolder(rawFolder)
  if (from === null || from === '') return { ok: false, reason: '原目录那一格读不出合法路径' }
  const src = pathMod.join(globalRoot, from)
  if (!fs.existsSync(src)) return { ok: false, reason: `库里没有「${from}」这一层` }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const leaf = from.split('/').pop() || from
  const dst = pathMod.join(trashRoot, `${leaf.replace(/[\\/:*?"<>|]/g, '_')}@${stamp}`)
  try {
    fs.mkdirSync(trashRoot, { recursive: true })
    fs.renameSync(src, dst)
  } catch (e) {
    return { ok: false, reason: `移进回收档失败：${(e as Error).message}` }
  }
  return { ok: true, movedTo: dst }
}
/**
 * 把"库内那一格"解成一个**盘上位置**（Obsidian 的 `adapter.getFullPath` 那一条：
 * 右键里的「复制绝对路径」与「在系统资源管理器中显示」都吃它）。
 * 判据放在这一层而不是路由里，为的是"越界"这件事只有一处说法：
 *  ① 档名与夹名各走自己那一份既有校验（`safeKbFilename` / `kbSafeFolder`），不在这里另造一份；
 *  ② 解出来的绝对路径必须还在库根内 —— **大小写归一后**再比，
 *     Windows 上 `realpath` 回小写盘符而 dataRoot 是大写，原样字符串比会恒不等（穿越闸形同虚设，
 *     这条教训在 vault-import 那一处已经写过一次）；
 *  ③ 文件不存在也照样回路径（「复制路径」在"刚改名还没落盘"那一档仍有意义），
 *     但把 `exists` 原样交回，由调用方决定要不要提这一句 —— 不假装它一定在盘上。
 */
export function kbLocatePath(
  globalRoot: string,
  rawName: unknown,
  rawFolder: unknown,
  opts: { anyName?: boolean } = {},
): { ok: boolean; vaultRel?: string; abs?: string; exists?: boolean; isDir?: boolean; reason?: string } {
  const folder = kbSafeFolder(rawFolder ?? '')
  if (folder === null) return { ok: false, reason: '目录那一格读不出合法路径' }
  const name = String(rawName ?? '')
  if (name) {
    // `anyName` = 附件 / 其它文件那一档（png / mp4 / zip …）：禁止项与文档那一条一样
    // （分隔符 / `..` / 控制字符 / 前导点 / 超长），只是不钉 `.md`。
    // 少了这一档，「在资源管理器里显示 / 复制绝对路径」对任何非文档文件都恒回 bad_target ——
    // 阅读器"其它类型"唯一的出口、清单右键那两条在图片/视频上一起失效。
    const fn = opts.anyName ? safeKbAnyFilename(name) : safeKbFilename(name)
    if (!fn) return { ok: false, reason: opts.anyName ? '文件名不能用（穿越、非法字符或隐藏文件）' : '文件名不能用（穿越、非法字符或不是 .md）' }
    const vaultRel = folder ? `${folder}/${fn}` : fn
    const abs = pathMod.resolve(globalRoot, vaultRel)
    if (!insideKbRoot(globalRoot, abs)) return { ok: false, reason: '解出来的位置不在库根内，不动' }
    let exists = false
    let isDir = false
    try { const st = fs.statSync(abs); exists = true; isDir = st.isDirectory() } catch { exists = false }
    return { ok: true, vaultRel, abs, exists, isDir }
  }
  if (!folder) return { ok: false, reason: '没有要定位的那一格（档名与目录都是空的）' }
  const abs = pathMod.resolve(globalRoot, folder)
  if (!insideKbRoot(globalRoot, abs)) return { ok: false, reason: '解出来的位置不在库根内，不动' }
  const exists = fs.existsSync(abs)
  return { ok: true, vaultRel: folder, abs, exists, isDir: true }
}

/** 附件 / 其它文件的合法名（与 `safeKbName` 同一组禁令，不钉扩展名；不导出 —— 唯一入口是 kbLocatePath） */
function safeKbAnyFilename(fn: unknown): string | null {
  if (typeof fn !== 'string') return null
  const s = fn.trim()
  if (!s || s.length > 160) return null
  if (s.includes('..')) return null
  if (/[\\/]/.test(s)) return null
  if (/[\u0000-\u001f\u007f]/.test(s)) return null
  if (s.startsWith('.')) return null
  return s
}

/** 归一后仍在库根内吗（含库根本身）。大小写与分隔符都先折平 —— Windows 盘符大小写不一致是实测坑 */
function insideKbRoot(globalRoot: string, abs: string): boolean {
  const norm = (s: string): string => pathMod.resolve(s).replace(/[\\/]+/g, '/').toLowerCase()
  const root = norm(globalRoot)
  const p = norm(abs)
  return p === root || p.startsWith(root.endsWith('/') ? root : `${root}/`)
}

/**
 * 库里**真实存在**的目录（含空夹），递归，返回库根内相对路径。 * 为什么要单独一份读数而不是从档的 `folder` 反推：反推出来的永远不含空夹，
 * 于是"新建了一个夹"在界面上看不见，也没有能拖进去的目标 —— 那颗建夹钮就成假控件。
 * 隐藏夹一律不列（`.obsidian`、`.git`、崩溃留下的 `.tmp-*` 都不该出现在用户的树里）。
 */
export function listKbFolders(globalRoot: string): string[] {
  const out: string[] = []
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue
      const childRel = rel ? `${rel}/${e.name}` : e.name
      out.push(childRel)
      walk(pathMod.join(dir, e.name), childRel)
    }
  }
  if (fs.existsSync(globalRoot)) walk(globalRoot, '')
  return out.sort()
}

/**
 * 开机加载：全局根 + 各助手 knowledge 子目录。
 * 返回内存 kbDocs 数组（路由照旧操作数组 + 逐次持久化）。
 * 盘上完全无文档 → 写出 seed（首启）；否则文档即真相源。
 */
export function loadKbDocs(globalRoot: string, agentsRoot: string, seed: KbDocLike[]): KbDocLike[] {
  const out = scanDir(globalRoot)
  if (fs.existsSync(agentsRoot)) {
    for (const a of fs.readdirSync(agentsRoot)) {
      if (!fs.existsSync(pathMod.join(agentsRoot, a, 'knowledge'))) continue
      out.push(...scanDir(pathMod.join(agentsRoot, a, 'knowledge'), a))
    }
  }
  if (!out.length && seed.length) {
    for (const d of seed) writeKbDoc(globalRoot, agentsRoot, d)
    return seed.map((d) => ({ ...d }))
  }
  return out
}

/**
 * 外部仓库的现读盘 = 只读那一档口的唯一扫描口。**复用开机那一份 `scanDir`**：不在别处再写一遍
 * 「头部怎么切 / 目录怎么算 / 隐藏件怎么跳过」，两份解析器迟早一边认得一边认不得（§0 硬规则 2）。
 * 带上限：外部库可能有几万篇（实测主库单遍 14.8s），扫到上限就停并如实报 truncated ——
 * 数不完与"库里就这些"是两句话，界面必须分得出来。
 */
export function scanKbVaultDir(dir: string, cap = 3000): { docs: KbDocLike[]; truncated: boolean } {
  const budget = { left: cap }
  const docs = scanDir(dir, undefined, dir, budget)
  return { docs, truncated: budget.left <= 0 }
}

/**
 * 附件（图片）那一类 —— 用户 2026-10-17 第 6 条：「目前文件列表无法看到图片格式，
 * 需要像 Obsidian 那样，支持显示图片格式（如 PNG、JPG 等）」。
 * 实测根因：扫盘那两处都有「不是 .md 就 continue」，所以图片**从来没进过清单**，
 * 不是显示层把它藏了（这一句要写清，否则下一个人会去翻前端）。
 *
 * 为什么是**另一份名单**而不是塞进 docs：图谱、双链索引、属性表、正文检索全都吃 `docs`，
 * 把一张 png 当文档解析就是往真数据里灌脏东西（`parseKbDoc` 读二进制只会读出乱码头部）。
 * 为什么单独走一次 readdir 而不是搭 docs 那趟车：docs 那份在主库是**开机就解析好放内存**的，
 * 外部库那份带解析（每篇一次 readFileSync），两趟的成本与失效时机都不一样；
 * 这一趟只数目录项、自己一份 5 秒缓存，与 `dropVaultScanCache` 一起清 —— 改完立刻看得见。
 * 名单**不猜任何内容**：只有名字与所在目录，尺寸/像素这些要 stat 或解码，等真要在屏上摆缩略图时再加。
 */
/**
 * 附件名单与类型判据**一处**住在 `src/lib/kb-asset-kinds.ts`（这一片只读它，不再列第二份）。
 * 换过来时修掉一处既存漂移（两条都是现读的，不是猜的）：`svg` 从前被这份清单列成附件、
 * 却在附件读口 `mock/kb-assets.ts` 被 deny ⇒ 白板上是一枚永远 404 的 `<img>`；
 * `avif` 读口放行、清单却不列它 ⇒ 库里有这张图而选件里选不到。一份名单之后这两种不一致都没有了。
 */
export const KB_ASSET_EXT = KB_ASSET_EXTS
export interface KbAssetRow { name: string; folder: string; kind: KbAssetKind }
export function isKbAssetName(name: unknown): boolean {
  return isKbAssetExt(name)
}
/** 扫一棵树里的图片附件（隐藏夹与隐藏档不进，与文档那一份同一口径） */
export function listKbAssets(dir: string, cap = 5000): KbAssetRow[] {
  const out: KbAssetRow[] = []
  const walk = (d: string) => {
    if (out.length >= cap) return
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (out.length >= cap) return
      if (e.name.startsWith('.')) continue
      const p = pathMod.join(d, e.name)
      if (e.isDirectory()) { walk(p); continue }
      const kind = isKbAssetName(e.name) ? kbAssetKindOf(e.name) : null
      if (e.isFile() && kind) out.push({ name: e.name, folder: kbRelFolder(dir, d), kind })
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}
const assetCache = new Map<string, { at: number; rows: KbAssetRow[] }>()
const ASSET_TTL_MS = 5000
/** 带缓存的那一份（清单一次请求一次；写路径叫 `dropKbAssetCache` 立刻作废） */
export function listKbAssetsCached(dir: string, fresh = false): KbAssetRow[] {
  const hit = assetCache.get(dir)
  if (!fresh && hit && Date.now() - hit.at < ASSET_TTL_MS) return hit.rows
  const rows = listKbAssets(dir)
  assetCache.set(dir, { at: Date.now(), rows })
  return rows
}

/**
 * 「其它文件」那一档（用户 2026-10-25：「以及其他类型的格式」）——
 * 四型媒体之外、又不是文档本体的那些：`srt` / `json` / `py` / `zip` / `prproj` …
 * 为什么要单独一份而不是把 `listKbAssets` 放宽：那一份的读者是**白板的新建媒体选件**
 * 与附件读口，放宽会让一颗 zip 出现在"新建图片/视频"的选件里，或让读口去放行任意二进制
 * （svg 被挡的那条理由对 zip 同样成立）。这里只解决"看得见"，字节那一侧仍旧只看四型 + 文本。
 * 判据（哪一型、什么算文档本体）全在 `lib/kb-asset-kinds.ts` 一处，这一片只扫盘。
 */
export interface KbOtherRow { name: string; folder: string; kind: KbOtherKind }
export function listKbOthers(dir: string, cap = 5000): KbOtherRow[] {
  const out: KbOtherRow[] = []
  const walk = (d: string) => {
    if (out.length >= cap) return
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (out.length >= cap) return
      if (e.name.startsWith('.')) continue
      const p = pathMod.join(d, e.name)
      if (e.isDirectory()) { walk(p); continue }
      if (!e.isFile()) continue
      const kind = kbListKindOf(e.name)
      // 四型媒体已经由 listKbAssets 那一趟列过 ⇒ 这里只交**它没管的那两档**，不重复出行
      if (kind !== 'text' && kind !== 'other') continue
      out.push({ name: e.name, folder: kbRelFolder(dir, d), kind })
    }
  }
  if (fs.existsSync(dir)) walk(dir)
  return out
}
const otherCache = new Map<string, { at: number; rows: KbOtherRow[] }>()
export function listKbOthersCached(dir: string, fresh = false): KbOtherRow[] {
  const hit = otherCache.get(dir)
  if (!fresh && hit && Date.now() - hit.at < ASSET_TTL_MS) return hit.rows
  const rows = listKbOthers(dir)
  otherCache.set(dir, { at: Date.now(), rows })
  return rows
}
export function dropKbAssetCache(dir?: string): void {
  if (dir) { assetCache.delete(dir); otherCache.delete(dir); return }
  assetCache.clear(); otherCache.clear()
}

// ─── rebuild-links 维护操作转正 (MS-10 nodes-71 卡② A4) ───
// 旧态：server.ts /api/knowledge/maintain 的 rebuild-links 是假桩（硬编码「已重建 2 处双链」）。
// 现在：扫描各篇正文 [[双链]] → 目标按 标题/别名/去后缀文件名 解析（大小写不敏感）→
// related 以解析结果整体重建（断链不回填并如实上报）→ 仅 related 有变化的篇走 writeKbDoc
// 原子重写（tmp+rename 已是本层既有语义）。

/** [[双链]] 语法唯一真相源在 lib/kb-links.ts（服务端索引与浏览器渲染共用一份，防漂移） */
export interface RebuildLinksResult {

  scanned: number
  updated: number
  broken: string[]
}

export function rebuildKbLinks(
  globalRoot: string,
  agentsRoot: string,
  docs: KbDocLike[],
  opts: { persist?: boolean } = {},
): RebuildLinksResult {
  // persist 缺省 true（保存/维护那两条路照旧落盘）。开机走的是 **false**：
  // 内存里的 related 一算出来图谱就连上了，而启动去重写用户的 .md 是另一回事 ——
  // 那些文件可能正开在 Obsidian 里，一次开机不该把它们的 mtime 与内容都动一遍。
  const persist = opts.persist !== false
  // 反查索引：**与浏览器侧共读 lib/kb-links 那一份**（标题 > 文件名**含/不含** .md > 别名，首见优先）。
  // 这里过去自己写过一遍，而且少 put 了「带 .md 的原样文件名」这一个键 —— 实测后果是
  // `[[b.md]]` 这种写法浏览器点得过去（那边认），服务端判它断链（broken 里多一条假的）
  // 且**不写进 related**，于是关系图少一条边、维护接口回一句假断链。三份索引一份口径。
  const index = buildKbIndex(indexRows(docs))
  const broken: string[] = []
  const canonOf = (d: KbDocLike) => String(d.title || d.filename || '')
  let updated = 0
  for (const d of docs) {
    const seen: string[] = []
    for (const raw of extractWikiLinks(String(d.body ?? ''))) {
      const hit = index.get(raw.toLowerCase())
      if (!hit) {
        if (!broken.includes(raw)) broken.push(raw)
        continue
      }
      // related 存的是**权威标题**（buildKbGraph 再按同一份索引反查回文件名），
      // 自链判据照旧按那串权威标题比 —— 两篇同名是另一回事（首见优先那条已经管着它），
      // 本轮改的是「键的集合」，不是「值存什么」。
      if (hit.title === canonOf(d)) continue // 自链忽略
      if (!seen.includes(hit.title)) seen.push(hit.title)
    }
    const prev = Array.isArray(d.related) ? d.related.map(String) : []
    if (JSON.stringify(prev) !== JSON.stringify(seen)) {
      d.related = seen
      // 带盘上那份当底：related 是一格现算的读数，改它不该把这一篇头部的注释与空行一起重排掉
      // （PUT 保存随后就会调用这里，那篇正是用户刚在编辑器里写过的那篇）。
      if (persist) writeKbDoc(globalRoot, agentsRoot, d, kbDiskBase(globalRoot, agentsRoot, d).text)
      updated++
    }
  }
  return { scanned: docs.length, updated, broken }
}

// ─── 改名牵动全库（Obsidian rename 的等价物）───────────────────────────────
// 为什么这是一等操作而不是「删了重建」：删了重建会把指向旧名的每一处链接变成断链，
// 而 related 是正文现算的 —— 于是图谱安静地少掉一片边，界面上没有任何一处说「是你这次改名弄断的」。
// 缺省 **dry-run**（persist 不为 true 就一个字都不写）：这是一次跨全库的不可逆批量写，
// 与经验沉淀口的 dry_run 缺省同一条口径（）；调用方要落盘必须显式给。
export interface KbRenameInput {
  from?: unknown
  to?: unknown
  title?: unknown
  owner?: unknown
  /** 同名跨目录并存时用来点名是哪一篇。`undefined` = 没给（多篇就拒）；`''` = 明确指库根 */
  folder?: unknown
}
export interface KbRenameResult {
  ok: boolean
  error?: string
  message: string
  from?: string
  to?: string
  owner?: string
  titleChanged?: boolean
  scanned?: number
  rewritten?: Array<{ file: string; count: number }>
  /** 复扫仍在的旧名（例如出现在代码块里的 `[[旧名]]`：语法层不产链接，但人看得见） */
  left?: string[]
  dryRun?: boolean
}

export function renameKbDoc(
  globalRoot: string,
  agentsRoot: string,
  docs: KbDocLike[],
  input: KbRenameInput,
  opts: { persist?: boolean; rebuildLinks?: boolean } = {},
): KbRenameResult {
  const persist = opts.persist === true
  const from = typeof input.from === 'string' ? input.from.trim() : ''
  const to = safeKbFilename(typeof input.to === 'string' ? input.to.trim() : '')
  if (!from) return { ok: false, error: 'missing_from', message: '没给要改的是哪一篇（from）' }
  if (!to) {
    return {
      ok: false,
      error: 'invalid_filename',
      message: `新文件名不合规矩：「${String(input.to ?? '')}」—— 要 ASCII 开头、只含字母数字 _ . -、以 .md 结尾（与新建/保存同一道白名单）`,
    }
  }
  const wantOwner = typeof input.owner === 'string' ? input.owner.trim() : ''
  const byName = (docs || []).filter((d) => String(d.filename || '') === from)
  // 给了 owner 就按 owner 收窄（同名跨库可以并存）；没给而命中多篇 ⇒ 拒并点名，不猜
  const hits = wantOwner ? byName.filter((d) => String(d.owner || 'global') === wantOwner) : byName
  if (!byName.length) return { ok: false, error: 'not_found', message: `库里没有「${from}」这篇（文件名要对，含 .md）` }
  if (!hits.length) {
    return { ok: false, error: 'not_found', message: `「${from}」不在「${wantOwner}」这个库里（它在：${byName.map((d) => String(d.owner || 'global')).join('、')}）` }
  }
  /** 同名有两个来源维度：**归属**（全局 vs 某位助手）与**目录**（现库里有 18 组跨目录同名）。
   *  顺序必须是"先按调用方给的目录认档，认不出才说该带哪一格"——上一版把 owner 那一问排在前面，
   *  于是 `小说/章.md` 与 `文集/章.md`（同一位主人、两个格子）当场被判成「请带上 owner」，
   *  而带了也没用：那一句把人指到一条走不通的口上，这一组档因此在界面上根本改不了名。
   *  所以 owner 只在**它真能分开这几篇**时才开口。收窄判据仍复用 `pickKbDocByFolder` 那一份，
   *  不在这里再写一遍「怎么按目录认档」（§0 硬规则 2）。 */
  const folderGiven = input.folder === undefined || input.folder === null ? null : String(input.folder)
  const picked = pickKbDocByFolder(hits, folderGiven)
  if (picked.error === 'folder_mismatch') {
    return {
      ok: false,
      error: 'folder_mismatch',
      message: `「${from}」没有住在「${String(input.folder)}」这一格里（实际在：${picked.folders.map((f) => f || '(库根)').join('、')}）—— 目录对不上就不改，免得动的是另一篇`,
    }
  }
  if (picked.error === 'ambiguous' || !picked.doc) {
    const owners = [...new Set(hits.map((d) => String(d.owner || 'global')))]
    if (!wantOwner && owners.length > 1) {
      return {
        ok: false,
        error: 'ambiguous',
        message: `「${from}」在 ${owners.length} 个库里都有（${owners.join('、')}）—— 请带上 owner`,
      }
    }
    return {
      ok: false,
      error: 'ambiguous_folder',
      message: `「${from}」在同一个库里有 ${hits.length} 篇同名档（在：${picked.folders.map((f) => f || '(库根)').join('、')}）—— 请带上所在目录，改名动的是文件本体与全库引用，猜不得`,
    }
  }
  const doc = picked.doc
  const owner = String(doc.owner || 'global')
  if (docs.some((d) => d !== doc && String(d.filename || '') === to && String(d.owner || 'global') === owner)) {
    return { ok: false, error: 'exists', message: `「${to}」在这一库里已经有了 —— 改名会覆盖它，请先合并或删除那一篇` }
  }
  const titleRaw = typeof input.title === 'string' ? input.title.trim() : ''
  const titleBefore = String(doc.title || '')
  const titleChanged = !!titleRaw && titleRaw !== titleBefore
  const baseTo = to.replace(/\.md$/, '')

  // 要重写的旧键：含/不含 .md 的文件名两种写法都算（少一种 = 改完还剩一批旧引用，
  // 而 rebuildKbLinks 会把它们记成断链）；标题键**只在标题真改时**才重写 ——
  // 别名跟着这篇走、没被动过，所以 `[[别名]]` 照旧解析得到，不该被顺手改掉。
  const renames = new Map<string, string>()
  const fromBase = from.replace(/\.md$/, '')
  renames.set(fromBase.toLowerCase(), baseTo)
  if (fromBase !== from) renames.set(from.toLowerCase(), to)
  if (titleChanged && titleBefore) renames.set(titleBefore.toLowerCase(), titleRaw)

  const rewritten: Array<{ file: string; count: number }> = []
  const left = new Set<string>()
  for (const d of docs || []) {
    const r = rewriteWikiTargets(String(d.body ?? ''), renames)
    for (const k of r.left) left.add(k)
    if (!r.count) continue
    rewritten.push({ file: String(d.filename || '?'), count: r.count })
    if (persist) {
      d.body = r.text
      // 改名重写的是正文里那几处链接：头部（注释、空行、键序）一个字都不该跟着动
      writeKbDoc(globalRoot, agentsRoot, d, kbDiskBase(globalRoot, agentsRoot, d).text)
    }
  }
  if (persist) {
    const prev = { filename: from, owner, folder: String(doc.folder ?? '') }
    // 底要在改 filename 之前取：搬家的同时保形，靠的是搬家前那份文字
    const base = kbDiskBase(globalRoot, agentsRoot, doc).text
    doc.filename = to
    if (titleChanged) doc.title = titleRaw
    writeKbDoc(globalRoot, agentsRoot, doc, base)
    removeKbDoc(globalRoot, agentsRoot, prev)
    // related 是正文现算的：重写完了必须重建，否则图谱上那一轮改完还是旧边。
    // `rebuildLinks:false` 是给**外部仓库**那一档的：`related:` 是我们自己写的派生格，别人库里的
    // Obsidian 文档根本没有它 —— 替他们补一行就是改了用户没让你改的内容。参照物那边改名只重写
    // [[链接]]，反链是它自己现算的，不落盘。
    if (opts.rebuildLinks !== false) rebuildKbLinks(globalRoot, agentsRoot, docs)
  }
  const done = `改名${persist ? '已落盘' : '（试运行，未写盘）'}：${from} → ${to}`
    + (titleChanged ? `，标题「${titleBefore || '（无）'}」→「${titleRaw}」` : '')
    + `；引用重写 ${rewritten.length} 篇 / ${rewritten.reduce((n, r) => n + r.count, 0)} 处`
    + (left.size ? `；**还有 ${left.size} 种旧写法留在正文里**：${[...left].slice(0, 6).join('、')}` : '')
  return {
    ok: true,
    from,
    to,
    owner,
    titleChanged,
    scanned: (docs || []).length,
    rewritten,
    left: [...left],
    dryRun: !persist,
    message: done,
  }
}


// ─── nodes-74 (MS-10 B2): 关系子图数据装配（纯函数, 端点零 IO 可单测）────────
// 旧管道 exp_19 口径: 节点=文档, 边=related 解析 (title/alias/文件名 三态反查,
// 与 rebuildKbLinks 同一索引语义), 断链如实上报不静默吞。
// score 截断/着色在消费端 (前端 graph-core), 本层只给全量真相。

export interface KbGraphNode {
  name: string
  /** 这一篇住在库内哪一层（'' = 库根）。**标签顶点与附件点没有这一格**，所以是可选的。
   *  发出去是有原因的：全仓身份律是「名字 + 目录」，图谱这一层还没把点击与筛选都换过去，
   *  但读数至少可以先说得清"这两颗同名的是哪两夹的"（从前这一格在服务端就断了）。 */
  folder?: string
  title: string
  domain: string
  score: number
  tags: string[]
  /**
   * 篇的日期（frontmatter 的 `modified`，天精度）。图谱的「播放动画」按它排揭示顺序 ——
   * Obsidian 那边是 `min(ctime, mtime)`，我们没有 ctime，所以这一格只有天那么细。
   * 读不到就**留空**，由判据那边排到最后（不拿"今天"冒充一篇没有日期的档案）。
   */
  modified?: string
  /**
   * 头部出现了哪些属性名（与清单行的 `propKeys` 同一份算法，见 kb-vault-read.kbListRow）。
   * 图谱的颜色组查询框那句 `[property]` 要能给出**属性候选**，而图载荷从前只带
   * tags/domain —— 没有这一格时第二级下拉只能是空的（Obsidian 那边列的是全库属性键）。
   * 只给键名、不给值：颜色组按"有没有这个属性"筛得动，按值比的是图节点已有的那几格。
   */
  propKeys?: string[]
  /** 这是一颗**附件**点（库里的非 markdown 文件，被某篇引到）。默认不出图，见筛选面板那根开关 */
  attachment?: boolean
}
export interface KbGraphLink {
  source: string
  target: string
}
export interface KbGraphResult {
  nodes: KbGraphNode[]
  links: KbGraphLink[]
  unresolved: string[]
  /** 同名跨目录被按文件名折掉的那些组（每一组 = 一个档名 + 它出现在哪几层）。
   *  从前这件事只有一声 `console.warn`：图谱少画一颗而屏上没有任何一行说得出为什么 ——
   *  与清单那侧「只列了一部分必须说」是同一条法律，图谱是最后没跟上的一块（用户 2026-10-17 第 2 条(a)）。 */
  shadowed?: Array<{ name: string; folders: string[] }>
  /**
   * 标签顶点（Obsidian 的 Show tags 那一档）。**单独一格而不是混进 nodes**：
   * Obsidian 的「标签」是筛选面板里的一根开关，默认关着 —— 混进 nodes 就等于
   * 让所有消费者（以及所有在数 nodes 长度的判据）都被一根关着的开关改了读数。
   * 边是「这一篇 → 这个标签」，方向与 Obsidian 一致（标签自己不再往外发边）。
   */
  tagNodes?: KbGraphNode[]
  tagLinks?: KbGraphLink[]
  /**
   * 附件顶点与「篇 → 附件」的边（Obsidian 的 Attachments 开关，默认关着）。
   * 同 tagNodes 的理由：**单独两格**。今天实测用户库里 0 处本地附件引用（119 处全是远端图，
   * 而远端 URL 在 Obsidian 那边也不出点），所以这一格今天就是空的 —— 空是读数，不是没做。
   */
  attachmentNodes?: KbGraphNode[]
  attachmentLinks?: KbGraphLink[]
}

/** related 条目可能写成 [[X]] / X / 文件名 —— 统一剥壳后查反查索引 */
function linkKeyOf(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^\[\[/, '')
    .replace(/\]\]$/, '')
    .split(/[|#]/)[0]
    .trim()
    .toLowerCase()
}

/**
 * 全库关系图：节点 = 文档（name 唯一键），边 = **头部 `related` 与正文 `[[双链]]` 两份合起来**
 * 解析成功且非自链的**有序对**（同向去重）。正文那一份必须有（2026-10-17 用户报「图谱里没有双链」）：
 * `related` 是我们**维护得起**的那格（主库保存时现算写回），外部库不写它、我们也不往别人文件里
 * 写一个字 —— 只读 related 的图谱挂到外部库就是一堆孤点；参照物的边从来从内容算，这里同理。
 * 反查走 lib/kb-links 的 buildKbIndex（与 rebuildKbLinks、浏览器侧三处同一口径 —— 过去这里
 * 自写一份多一个键，同一条 `[[b.md]]` 一边连得出边、一边记不上 related）。
 * 按有序对去重而不是「A 与 B 连过就没有」：`related` 本来**有方向**，折成无序对等于在这里就把
 * 方向丢了 —— 前端那两条「箭头」与 from:/to: 成假控件（图上永远一根没头的线）；Obsidian 的
 * resolvedLinks 同样按方向存，互指就是两根。同向重复仍只留一根。
 */
/** 同名档已经出过声的那一份名单（进程内）：图谱每次变更都重建，逐次刷同一句等于噪音 */
const SHADOW_WARNED = new Set<string>()

export function buildKbGraph(docs: KbDocLike[]): KbGraphResult {
  const byName = new Map<string, KbDocLike>()
  /* 同名档在这一层是**静默丢一篇**的（`byName.has(name) ⇒ continue`，身份 = 文件名那条口径的代价）。
   * 判据本身不改（改成什么得用户先定：按路径寻址会牵动列表、阅读、双链、移动四条口），
   * 但"丢了"必须出声 —— 本仓在 `readKbDocRaw` 那条上已经把同一件事写死过：
   * 读不到要说，不然「没读到」会被演成「原文如此」。这里同理：不吭声就是
   * 「图谱里少了一个点」而没有任何一行读数说得出为什么少。
   * 每个进程同名只提一次（图谱每次变更都重建，逐次刷同一句话等于噪音）。 */
  const shadows = new Map<string, string[]>()
  for (const d of docs || []) {
    const name = String(d.filename || '')
    if (!name) continue
    if (byName.has(name)) {
      const list = shadows.get(name) || [String(byName.get(name)?.folder || '')]
      list.push(String(d.folder || ''))
      shadows.set(name, list)
      continue
    }
    byName.set(name, d)
  }
  for (const [name, folders] of shadows) {
    if (SHADOW_WARNED.has(name)) continue
    SHADOW_WARNED.add(name)
    console.warn(`[knowledge] 库里有 ${folders.length} 篇同名档「${name}」（在：${folders.map((f) => f || '(库根)').join('、')}）—— 图谱/反链按文件名只认第一篇，后 ${folders.length - 1} 篇在图上不存在`)
  }
  const shadowedList = [...shadows.entries()].map(([name, folders]) => ({ name, folders }))
  const index = buildKbIndex(indexRows([...byName.values()]))

  const nodes: KbGraphNode[] = []
  for (const d of byName.values()) {
    const rawScore = Number(d.score)
    nodes.push({
      name: String(d.filename),
      folder: String(d.folder || ''),
      title: String(d.title || d.filename),
      domain: String(d.domain || ''),
      score: Number.isFinite(rawScore) ? rawScore : 0,
      tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
      modified: d.modified === undefined || d.modified === null ? undefined : String(d.modified),
      // 与清单行**同一份算法**（kb-vault-read.kbListRow:72）：派生键不是属性，混进去等于给每篇
      // 凭空造一枚"全库都有"的假属性；`body`/`filename` 也不是头部写的键。
      propKeys: Object.keys(d).filter((k) => k !== 'body' && k !== 'filename' && !DERIVED_DOC_KEYS.includes(k)),
    })
  }

  const links: KbGraphLink[] = []
  const seenPair = new Set<string>()
  const unresolved: string[] = []
  // 名单要出声、又不许重复 ⇒ 另配一份"见过没有"的集合。`includes` 在数组上是**每加一条扫一遍全表**，
  // 外部库里断链成百时那就是 O(k²)（见 那把尺子：与附件那一格同一个形状）。
  const unresolvedSeen = new Set<string>()
  for (const d of byName.values()) {
    const src = String(d.filename)
    // 边的来源有**两份**，缺一不可：
    //  · 头部那一格 `related` —— 我们主库维护得起（保存/维护时由 `rebuildKbLinks` 现算并写回）；
    //  · 正文里的 `[[双链]]` **当场解析** —— 这一份才是外部库的全部：Obsidian 不往文件里写 `related:`
    //    （实测用户那台 `F:\Obsidian\小说知识库`：1562 处双链，只有 78 篇带 related 那一格），
    //    而"别人库里的文件"我们一个字节都不写（改名那条口都不替外人补 related，同一条律）。
    //    只读 related 的后果就是用户 2026-10-17 报的那一句：「图谱里面没有双链」—— 一堆孤点、一根线都没有。
    // 参照物的边本来就是从内容算的（它的缓存是索引，不是文件里的一格），所以"从正文现算"才是对齐的那一版。
    // 断链那一格仍只报头部的 misses（旧行为与旧锁都在这上面；正文里没建的目标成百上千，
    // 一次性灌进 `unresolved` 会把"断链读数"变成噪音，那是另一次改动要定的口径）。
    const refs: string[] = []
    for (const raw of [...(Array.isArray(d.related) ? d.related.map(String) : []), ...extractWikiLinks(String(d.body ?? ''))]) {
      if (!refs.includes(raw)) refs.push(raw)
    }
    for (const raw of refs) {
      const key = linkKeyOf(raw)
      const persisted = Array.isArray(d.related) && d.related.map(String).includes(raw)
      if (!key) continue
      const dst = index.get(key)?.name
      if (!dst) {
        const shown = String(raw ?? '').trim()
        if (persisted && shown && !unresolvedSeen.has(shown)) {
          unresolvedSeen.add(shown)
          unresolved.push(shown)
        }
        continue
      }
      if (dst === src) continue // 自链忽略 (同 rebuildKbLinks)
      // 有序对：A→B 与 B→A 各留一根（见上面那段为什么不在这里就把方向折掉）
      const pair = `${src}|${dst}`
      if (seenPair.has(pair)) continue
      seenPair.add(pair)
      links.push({ source: src, target: dst })
    }
  }
  // 标签顶点：Obsidian 的 Show tags 就是这一族（顶点 id 带 #，边是 篇 → 标签，标签自己不发边）。
  // 同一个标签的大小写以**第一次见到的那种**为准 —— 与 Obsidian 的 canonical 映射同型
  // （它也是 `u[p.toLowerCase()] = p` 一张表，查的时候先按小写归一）。
  const tagNodes: KbGraphNode[] = []
  const tagLinks: KbGraphLink[] = []
  const tagCanon = new Map<string, string>()
  const tagPair = new Set<string>()
  for (const d of byName.values()) {
    const src = String(d.filename)
    for (const raw of Array.isArray(d.tags) ? d.tags : []) {
      const shown = String(raw ?? '').trim()
      if (!shown) continue
      const withHash = shown.startsWith('#') ? shown : `#${shown}`
      const key = withHash.toLowerCase()
      let canon = tagCanon.get(key)
      if (!canon) {
        canon = withHash
        tagCanon.set(key, canon)
        tagNodes.push({ name: canon, title: canon, domain: '', score: 0, tags: [] })
      }
      const pair = `${src}|${canon}`
      if (src === canon || tagPair.has(pair)) continue
      tagPair.add(pair)
      tagLinks.push({ source: src, target: canon })
    }
  }
  // 附件顶点（Obsidian 的 Attachments 那一根开关）：正文里指向**库内非 md 文件**的引用。
  // 与标签同一形状（单独两格，不混进 nodes/links）—— 开关默认关着，混进去就等于
  // 让所有数 nodes 长度的消费者被一根没人碰过的开关改了读数。判据在 lib/kb-links 那一份。
  const attachmentNodes: KbGraphNode[] = []
  const attachmentLinks: KbGraphLink[] = []
  const attPair = new Set<string>()
  // 同一份"这个附件顶点建过了吗"从前是**逐条扫 attachmentNodes 全表**去判重：
  // 库里 4000 张图、每篇引两张 ⇒ 一万六千次引用 × 平均扫两千 = 实测把 buildKbGraph 从
  // 线性推到平方（16000 篇那一档 4.1 秒，见 那把尺子）。名单顺序仍按首见，读数一字不变。
  const attachmentSeen = new Set<string>()
  for (const d of byName.values()) {
    const src = String(d.filename)
    const body = typeof d.body === 'string' ? d.body : ''
    if (!body) continue
    for (const name of extractAttachmentRefs(body)) {
      const pair = `${src}|${name}`
      if (src === name || attPair.has(pair)) continue
      attPair.add(pair)
      if (!attachmentSeen.has(name)) {
        attachmentSeen.add(name)
        attachmentNodes.push({ name, title: name, domain: '', score: 0, tags: [], attachment: true })
      }
      attachmentLinks.push({ source: src, target: name })
    }
  }
  return {
    nodes, links, unresolved, tagNodes, tagLinks, attachmentNodes, attachmentLinks,
    // 空数组不如没有： consumers 那一侧「有这一格 = 少画了东西」这句话才有意义
    shadowed: shadowedList.length ? shadowedList : undefined,
  }
}
