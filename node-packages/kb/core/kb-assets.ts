/**
 * kb-assets.ts — 知识根里非文档文件（图片 / pdf 等）的只读取用口（）：白板 type:"file" 那颗卡要直接摆出图（Obsidian 卡片就是显示图，不是只写文件名）。
 * 不复用 /media/inputs|outputs（ComfyUI 两个目录），否则两个目录混成一个真相源。与 .md/.base/.canvas 同一条底线，但这一片**只读**：
 * ① 根 = kbWriteDir(globalRoot)，相对路径由调用方给（可带子目录）；② 穿越防线 = resolve(root, rel) 后必须 startsWith(root+sep)（Windows `\\`、%2e%2e 解码、大小写不敏感都挡）；
 * ③ 扩展名白名单，SVG 刻意不放（能在 <img> 之外当文档执行脚本）；④ 有字节上限，越界直接 too_large；⑤ 盘上没有/读不出/太大/类型不放行各说各的话（§1.6）。
 */
import { isInsideRoot } from '../../../src/core-path-guard.ts'
import fs from 'node:fs'
import pathMod from 'node:path'
import { kbWriteDir, safeKbName } from './kb-knowledge-store.ts'
// 附件的名单与 Content-Type 一处住在 lib/kb-asset-kinds.ts（扫盘那侧与白板那侧读同一份）
import { KB_ASSET_EXTS as LEAF_ASSET_EXTS, isKbAssetExt, kbAssetExtOf, kbAssetKindOf, kbAssetMime, kbListKindOf, kbTextMime } from './kb-asset-kinds.ts'
/**
 * 这一份从前是自己列的（IMAGE_EXT + DOC_EXT + TYPES 三张表），与扫盘那一份（knowledge-store 的
 * KB_ASSET_EXT）漂过两处，都是现读到的：`svg` 那边列成附件、这边拒 ⇒ 白板上一枚永远 404 的 `<img>`；
 * `avif` 这边放行、那边不列 ⇒ 库里有这张图而选件里选不到。合成一份之后两边判据必然同进同退。
 * ⚠ 名单因此**新增视频与音频**：这条口开始给 `.mp4` 之类回字节与正确的 mime
 * （20MB 那条上限照旧拦，`mkv` 归视频但不保证浏览器放得动 —— 都写在叶子里）。
 */
export const KB_ASSET_EXTS = LEAF_ASSET_EXTS
/** 单文件上限：20MB（白板上一张卡能摆的图远用不到这个数；这条挡的是"顺手拖进一个几百 MB 的东西"） */
export const KB_ASSET_MAX_BYTES = 20 * 1024 * 1024

export function isKbAssetName(name: unknown): boolean {
  return isKbAssetExt(name)
}

export type KbAssetRead =
  | { source: 'ok'; file: string; mime: string; bytes: Buffer }
  | { source: 'missing'; reason: string }
  | { source: 'unreadable'; reason: string }
  | { source: 'too_large'; reason: string; size: number }
  | { source: 'denied'; reason: string }

/**
 * 只给文件名时在整个知识根里按名字找（参照物 Obsidian 的 embed 解析律：`![[图.png]]` 不写目录也找得到，
 * 多个同名取**路径最短**的那一个，同长度取字典序小的 —— 稳定，不然每次渲染换一个）。
 * 三条边界：不进出知识根（从根往下走，天然在内）、跳过点开头的目录、最多走这么多条目就走不动
 * 就走不动（宁可说"没找到"，也不在一次图片请求里把几十万文件的库扫穿）。
 */
export function findKbAssetRel(root: string, baseName: string, budget = 30000): string | null {
  const want = String(baseName || '').toLowerCase()
  if (!want) return null
  let best: string | null = null
  let seen = 0
  const walk = (dir: string, rel: string): void => {
    if (seen > budget) return
    let ents: fs.Dirent[] = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      if (seen++ > budget) return
      if (e.name.startsWith('.')) continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) { walk(pathMod.join(dir, e.name), r); continue }
      if (e.name.toLowerCase() !== want) continue
      if (best === null || r.length < best.length || (r.length === best.length && r < best)) best = r
      if (best === r && r.split('/').length === 1) return
    }
  }
  walk(root, '')
  return best ? pathMod.resolve(root, best) : null
}

/** 对一个**已经解出来的绝对路径**给判语：四道判据的顺序就是四句话的优先级（⑤ 那条口径）。 */
function verdictFor(root: string, abs: string): KbAssetRead {
  if (!isInsideRoot(root, abs)) {
    return { source: 'denied', reason: '解出来的路径在知识根之外（穿越写法一律拒绝）' }
  }
  const ext = abs.toLowerCase().split('.').pop() || ''
  if (!(KB_ASSET_EXTS as readonly string[]).includes(ext)) {
    return { source: 'denied', reason: `这一类扩展名不走附件口（只放行 ${KB_ASSET_EXTS.join(', ')}；svg 刻意不在名单里 —— 它能带脚本）` }
  }
  let st: fs.Stats
  try {
    if (!fs.existsSync(abs)) return { source: 'missing', reason: '知识根里没有这个文件' }
    st = fs.statSync(abs)
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    return { source: 'unreadable', reason: `${String(err?.code || 'ERR')}：${err?.message ? String(err.message) : String(e)}` }
  }
  if (!st.isFile()) return { source: 'unreadable', reason: '这不是一个文件（是个目录）' }
  if (st.size > KB_ASSET_MAX_BYTES) {
    return { source: 'too_large', reason: `这个文件 ${(st.size / 1024 / 1024).toFixed(1)}MB，超过附件口的 ${KB_ASSET_MAX_BYTES / 1024 / 1024}MB 上限`, size: st.size }
  }
  try {
    return { source: 'ok', file: abs, mime: kbAssetMime(abs), bytes: fs.readFileSync(abs) }
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    return { source: 'unreadable', reason: `${String(err?.code || 'ERR')}：${err?.message ? String(err.message) : String(e)}` }
  }
}

/**
 * 取一个知识根内的附件。**不写任何东西**，也不建目录（目录不存在 = 这个库还没有附件）。
 * `fromFolder` = 引用这一句的**那篇文档所在的那一层**（参照物的相对路径是按这一篇算的）。
 * 三条路按参照物的解析律排：这一篇那一层 ⇒ 库根 ⇒ 整个库按文件名（最短路径赢）。
 * ⚠ **只有 `missing` 才往下走**：`denied` / `unreadable` / `too_large` 一出现就当场收口 ——
 *   把穿越判成"没有这个文件"就是一条假话（§1.6），而 ⑤ 那四种话各说各的正是这一格的牙。
 */
export function readKbAsset(globalRoot: string, rel: unknown, fromFolder = ''): KbAssetRead {
  const raw = String(rel ?? '').trim()
  if (!raw) return { source: 'missing', reason: '没给文件名' }
  const root = pathMod.resolve(kbWriteDir(globalRoot))
  // 反斜杠、双重斜杠、`..`、绝对路径、盘符、URL 编码后的 `%2e%2e`（调用方 decode 完才到这里）
  // 一律先解一遍再看**解完的位置**，不靠字符串匹配挡（那条在 Windows 上会漏）
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '')
  if (/^[a-zA-Z]:/.test(cleaned)) return { source: 'denied', reason: '路径带了盘符，知识根外的东西不走这一条口' }
  const from = String(fromFolder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const tries = from ? [`${from}/${cleaned}`, cleaned] : [cleaned]
  let last: KbAssetRead = { source: 'missing', reason: '知识根里没有这个文件' }
  for (const t of tries) {
    const v = verdictFor(root, pathMod.resolve(root, t))
    if (v.source !== 'missing') return v
    last = v
  }
  if (!cleaned.includes('/')) {
    const found = findKbAssetRel(root, cleaned)
    if (found) return verdictFor(root, found)
  }
  return { ...last, reason: from ? '知识根里没有这个文件（按这一篇那一层、按库根、按文件名各找了一遍）' : last.reason }
}

/* ─── 流式 / 分段那一档（用户 2026-10-25：「MP4 看不了」）─────────────────────────
 * 上面那条 `readKbAsset` 把整个文件读进一个 Buffer，还配了 20MB 上限 —— 对图合适，
 * 对视频是**结构性**的不合适：
 *  ① 一个 200MB 的 mp4 光读进内存就够呛，而 `<video>` 还要按需 seek（浏览器发 `Range:`）；
 *  ② 20MB 上限让"库里有这个视频"与"屏上放得动"变成两件事，而用户看到的只有碎图。
 * 所以另开一条只交**位置与字节区间**的口：路由用 createReadStream 分段吐，
 * 判据（根内 / 名单 / 上限 / Range 合法性）仍然全在这一片，路由只负责写头与 pipe。
 *
 * 名单分两档（与 `kbListKindOf` 同一份叶）：
 *  · 四型媒体：`kbAssetMime` 交**真类型**（video/mp4 之类，浏览器据此选解码器）；
 *  · 文本类：一律 `text/plain` —— 库里的 `.html` 按 `text/html` 交就是一条执行通道。
 *  · 其它（zip / psd / prproj…）：**不放行**。它们列得出来，但字节那条口不开；
 *    点开时界面上给「在系统资源管理器中显示」，不拿"能列"冒充"能读"。
 * 上限按型给：图沿用 20MB（白板一张卡用不到更多）、音视频 512MB（本库现有最大 12MB，
 * 留足余量但不无限）、文本 2MB（够一份字幕/脚本，挡住"把 300MB 日志摊在屏上"）。
 */
export const KB_TEXT_MAX_BYTES = 2 * 1024 * 1024
export const KB_MEDIA_MAX_BYTES = 512 * 1024 * 1024

export type KbOpenedAsset =
  | { source: 'ok'; file: string; mime: string; size: number; start: number; end: number; partial: boolean }
  | { source: 'missing' | 'unreadable' | 'too_large' | 'denied' | 'bad_range'; reason: string; size?: number }

/**
 * 解析 `Range: bytes=…`。三种合法形态各认一条（RFC 9110 里浏览器常用的那三种）：
 * `bytes=0-1023` / `bytes=1024-` / `bytes=-2048`（末 N 字节）。
 * 返回 `null` = 没给或不认（按整段交），`'bad'` = 给了但不在文件里（路由回 416）。
 * **多段 Range（逗号分隔）按不认处理** —— 我们每次都只交一段，回 206 单段是合法的；
 *  pretending 多段支持才是错（那要 multipart/byteranges，Chromium 的视频播放器不用它）。
 */
export function parseByteRange(header: unknown, size: number): { start: number; end: number } | null | 'bad' {
  const raw = String(header ?? '').trim()
  if (!raw) return null
  const m = /^bytes=(\d*)-(\d*)$/i.exec(raw)
  if (!m) return null
  const hasStart = m[1] !== ''
  const hasEnd = m[2] !== ''
  if (!hasStart && !hasEnd) return 'bad'
  if (!hasStart) {
    const n = Number(m[2])
    if (!Number.isFinite(n) || n <= 0) return 'bad'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(m[1])
  const end = hasEnd ? Number(m[2]) : size - 1
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'bad'
  if (start > end || start >= size) return 'bad'
  return { start, end: Math.min(end, size - 1) }
}

/** 这一型走不走流式那一档（其它类型一律拒：列得出来 ≠ 读得到字节） */
function streamSpecOf(abs: string): { mime: string; max: number } | { denied: string } {
  const kind = kbListKindOf(abs)
  if (kind === 'text') return { mime: kbTextMime(), max: KB_TEXT_MAX_BYTES }
  if (kind === 'other' || kind === null) {
    return { denied: `这一类不走附件口（列得出来，但字节那条口只放行图 / 视频 / 音频 / pdf 与文本；其它类型请在系统资源管理器里打开）` }
  }
  const max = kind === 'image' ? KB_ASSET_MAX_BYTES : KB_MEDIA_MAX_BYTES
  return { mime: kbAssetMime(abs), max }
}

/**
 * 取一个知识根内文件的**字节区间**（不读内容，路由拿路径去 createReadStream）。
 * 解析律与 `readKbAsset` 逐条一致（这一篇那一层 ⇒ 库根 ⇒ 按文件名），
 * 差别只在最后一步：这里交 `file/size/mime/start/end`，不交 Buffer。
 */
export function openKbAsset(globalRoot: string, rel: unknown, fromFolder = '', rangeHeader?: unknown): KbOpenedAsset {
  const raw = String(rel ?? '').trim()
  if (!raw) return { source: 'missing', reason: '没给文件名' }
  const root = pathMod.resolve(kbWriteDir(globalRoot))
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+/, '')
  if (/^[a-zA-Z]:/.test(cleaned)) return { source: 'denied', reason: '路径带了盘符，知识根外的东西不走这一条口' }
  const from = String(fromFolder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  const admit = (abs: string): KbOpenedAsset => {
    if (!isInsideRoot(root, abs)) {
      return { source: 'denied', reason: '解出来的路径在知识根之外（穿越写法一律拒绝）' }
    }
    const spec = streamSpecOf(abs)
    if ('denied' in spec) return { source: 'denied', reason: spec.denied }
    let st: fs.Stats
    try {
      if (!fs.existsSync(abs)) return { source: 'missing', reason: '知识根里没有这个文件' }
      st = fs.statSync(abs)
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      return { source: 'unreadable', reason: `${String(err?.code || 'ERR')}：${err?.message ? String(err.message) : String(e)}` }
    }
    if (!st.isFile()) return { source: 'unreadable', reason: '这不是一个文件（是个目录）' }
    if (st.size > spec.max) {
      return {
        source: 'too_large',
        reason: `这个文件 ${(st.size / 1024 / 1024).toFixed(1)}MB，超过这一型的 ${(spec.max / 1024 / 1024).toFixed(0)}MB 上限`,
        size: st.size,
      }
    }
    const want = parseByteRange(rangeHeader, st.size)
    if (want === 'bad') return { source: 'bad_range', reason: `Range「${String(rangeHeader)}」不在文件里（共 ${st.size} 字节）`, size: st.size }
    const start = want ? want.start : 0
    const end = want ? want.end : st.size - 1
    return { source: 'ok', file: abs, mime: spec.mime, size: st.size, start, end, partial: !!want }
  }
  const tries = from ? [`${from}/${cleaned}`, cleaned] : [cleaned]
  let last: KbOpenedAsset = { source: 'missing', reason: '知识根里没有这个文件' }
  for (const t of tries) {
    const v = admit(pathMod.resolve(root, t))
    if (v.source !== 'missing') return v
    last = v
  }
  if (!cleaned.includes('/')) {
    const found = findKbAssetRel(root, cleaned)
    if (found) return admit(found)
  }
  return { ...last, reason: from ? '知识根里没有这个文件（按这一篇那一层、按库根、按文件名各找了一遍）' : last.reason }
}

/* ─── 写的那半条（，用户原话「就是添加图片、添加视频」）─────────────────────
 * 上面的读口立过一条边界：「不写任何东西，也不建目录」—— 因为当时**没有**要写附件的路。
 * 白板现在有了：底部菜单选一张本地图/视频、拖线落媒体卡，都要先把文件收进知识根
 * （Board.vue 的 onDrop 注释里那句「参照物有，我们没有」说的就是这一格）。
 * 判据全部住在这里，路由只负责收 base64 与说结果：
 *  ① 穿越防线与文档那侧同一条判据源：`safeKbName(fn, '.' + ext)` 参数化形态 ——
 *     分隔符 / `..` / 控制字符 / 前导点 / 空干 / 超长一律拒（判据只住 knowledge-store 一处）；
 *  ② 名单就是读口那份 `KB_ASSET_EXTS`：写不进的类型也读不出来，两侓名单**必然同进同退**
 *     （svg 刻意拒的理由照搬 —— 能带脚本的东西不从这条口进库）；
 *  ③ 上限按型给，与读口（streamSpecOf）同档：图 20MB、音视频 512MB —— 写读两侧各写一份
 *     上限就是第二个真相源，这边直接引用同一对常量；
 *  ④ 落点固定 `附件/`（不收目录：目录即路径，路径即穿越的入口）；撞名**自动递增**
 *     `a.png` → `a 1.png` → `a 2.png`（参照物 Obsidian 粘贴图同款），不覆盖 ——
 *     覆盖别人的图 = 他在 Obsidian 那边引用的同名附件被偷换，这种事必须人工；
 *     「不覆盖」由 `flag:'wx'` 原子保证，不是先 existsSync 再写（那条路有并发窗口）。
 *  ⑤ 返回 `path` 用正斜杠相对路径（`附件/a.png`）—— 与白板 file 卡、读口解析律同一形状。
 */

export type KbAssetWrite =
  | { ok: true; path: string; file: string; name: string; bytes: number }
  | { ok: false; error: 'bad_name' | 'denied' | 'too_large' | 'empty' | 'io'; message: string }

/**
 * 这一型允许多大：图 KB_ASSET_MAX_BYTES（一张卡用不到更多）/ 其余 KB_MEDIA_MAX_BYTES。
 * **写口与收流口共读这一条** —— 从前 `server.ts` 的上行分支把同一个三目又抄了一遍，
 * 那种抄法的问题不是难看，是「改了一处、另一处先拒/后拒不对称」：屏上会变成
 * 「传了一半才说太大」或者「收流前放进来、落盘时才拒」。
 */
export function kbAssetCapOf(name: unknown): number {
  return kbAssetKindOf(name) === 'image' ? KB_ASSET_MAX_BYTES : KB_MEDIA_MAX_BYTES
}

/**
 * content-length 头 → 声明的字节数。读不出（缺失 / 不是数字 / 负数 / 数组形态）一律回 **0 = 没声明**。
 *
 * 这一档只用来「收流之前先拒」，而两个方向的代价不对称：把「读不懂」当成大数会**误拒合法上传**，
 * 当成 0 只是退回边收边判 —— 而那条兜底（`makeUploadCollector`）一定在。所以宁可少拒。
 */
export function declaredContentLength(raw: unknown): number {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : 0
  if (typeof raw !== 'string') return 0
  const n = Number(raw.trim())
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 上行的**收流状态机**：边收边判，超一格就封顶。
 *
 * 为什么要有它：没有 content-length 的 chunked 请求（浏览器与 curl 都可能这么发）收流之前
 * 没有数可判，只能边收边看。从前那版超限之后只是丢掉引用、**继续把剩余字节读完**，
 * 512MB 的流照样走完整条链路才回 413 —— 带宽与连接白占。
 *
 * 三条不由调用方兜底的保证（都靠这里的状态而不是靠调用方记得）：
 * ① 封顶那一刻只回一次 `'overflowed'`，此后每格都是 `'discarded'` —— 调用方不必自己记
 *    「413 回过没有」，回两次的下场是往已发送的响应上再 writeHead（抛异常）；
 * ② 封顶即释放已收的半截（留着没有意义，早放早回收）；
 * ③ `take()` 在封顶时交**空** Buffer —— 绝不把半截当文件交出去（落盘一个被截断的 mp4
 *    比明确失败坏得多：它会成功、会占住名字、会在卡上永远放不出来）。
 */
export interface KbUploadCollector {
  /** 已收下的字节数（封顶后停住） */
  readonly size: number
  /** 是否已经封顶 */
  readonly overflowed: boolean
  /** 收一格：'taken' 收下 / 'overflowed' 这一格导致封顶（**只在那一刻回一次**）/ 'discarded' 已封顶后丢弃 */
  push(chunk: Buffer): 'taken' | 'overflowed' | 'discarded'
  /** 交字节（封顶时空 Buffer） */
  take(): Buffer
}

export function makeUploadCollector(cap: number): KbUploadCollector {
  // 上限读不出就按 0（一个字节都不收）而不是按 Infinity：这一档本不该发生，
  // 真发生了宁可拒也不无界吃字节 —— 无界那一边是主进程 OOM，整个应用一起死。
  const limit = Number.isFinite(cap) && cap > 0 ? cap : 0
  const chunks: Buffer[] = []
  let size = 0
  let overflowed = false
  return {
    get size() { return size },
    get overflowed() { return overflowed },
    push(chunk) {
      if (overflowed) return 'discarded'
      const n = chunk?.length || 0
      if (size + n > limit) {
        overflowed = true
        chunks.length = 0
        return 'overflowed'
      }
      size += n
      chunks.push(chunk)
      return 'taken'
    },
    take() { return overflowed ? Buffer.alloc(0) : Buffer.concat(chunks, size) },
  }
}

/** 附件夹名：写读两侧的落点/找点都指这一格（读口不建目录，第一个附件由这条口建出夹来） */
export const KB_ASSET_DIR = '附件'

export function writeKbAsset(globalRoot: string, name: unknown, bytes: Buffer, folder: unknown = ''): KbAssetWrite {
  if (typeof name !== 'string' || !name.trim()) {
    return { ok: false, error: 'bad_name', message: '没给文件名' }
  }
  // 0 字节不落盘：它会一路成功并**占住这个名字**（之后真文件只能叫 `x 1.png`），
  // 而且屏上是一张永远裂开的图 —— 失败要说失败，不能让一次空请求把名字偷走。
  if (!Buffer.isBuffer(bytes) || !bytes.length) {
    return { ok: false, error: 'empty', message: '空文件：0 字节的附件不落盘（否则它会占住这个名字）' }
  }
  const ext = kbAssetExtOf(name)
  if (!ext) {
    return { ok: false, error: 'bad_name', message: '文件名没有扩展名（附件必须是带扩展名的具体文件）' }
  }
  if (!isKbAssetExt(name)) {
    return { ok: false, error: 'denied', message: `这一类扩展名不走附件口（只放行 ${KB_ASSET_EXTS.join(', ')}；svg 刻意不在名单里 —— 它能带脚本）` }
  }
  const safe = safeKbName(name.trim(), `.${ext}`)
  if (!safe) {
    return { ok: false, error: 'bad_name', message: '文件名不能用（路径分隔符、..、控制字符、隐藏文件、空干或超长）' }
  }
  // 上限与读口同档、与收流口同一条判据（图 20MB / 其余 512MB）：常量与三目只住在 kbAssetCapOf
  const max = kbAssetCapOf(safe)
  if (bytes.length > max) {
    return { ok: false, error: 'too_large', message: `这个文件 ${(bytes.length / 1024 / 1024).toFixed(1)}MB，超过这一型的 ${(max / 1024 / 1024).toFixed(0)}MB 上限` }
  }
  const root = pathMod.resolve(kbWriteDir(globalRoot))
  // 目录那一格（取证 #13②：从前这一口没有目录形参 ⇒ 拖进哪个夹都落附件根，回执只说"收了 1 枚"）。
  // 清洗与穿越防线**同读口那一条**（`readKbAsset` 的 `verdictFor`）：逐段剥掉 `..`、控制字符、盘符、
  // 隐藏文件与空段，落点必须仍在附件夹里面 —— 借这一格跳出附件根就是拿功能当门缝。
  const assetBase = pathMod.join(root, KB_ASSET_DIR)
  const relSegs = String(folder ?? '').trim().replace(/\\/g, '/').split('/')
    .map((x) => x.trim())
    .filter((x) => x && x !== '.' && x !== '..' && !x.startsWith('.') && !/[\u0000-\u001f:*?"<>]/.test(x) && x.length <= 80)
  const dirAbs = relSegs.length ? pathMod.resolve(assetBase, ...relSegs) : assetBase
  if (dirAbs !== assetBase && !dirAbs.startsWith(assetBase + pathMod.sep)) {
    return { ok: false, error: 'bad_name', message: '那个目录借这一格跳出了附件夹 —— 不收（附件只准落在附件根里面）' }
  }
  try {
    fs.mkdirSync(dirAbs, { recursive: true })
  } catch (e) {
    const err = e as NodeJS.ErrnoException
    return { ok: false, error: 'io', message: `建「${KB_ASSET_DIR}」夹失败：${err?.message || String(e)}` }
  }
  const stem = safe.slice(0, safe.length - ext.length - 1)
  const tail = safe.slice(safe.length - ext.length - 1)
  // 「检查 + 写」必须是一个原子步：从前 `existsSync` 之后才 `writeFileSync`，两个请求同秒
  // 上传同名文件时都看到「不存在」，后到的那个把先落的覆盖掉 —— 注释承诺「不覆盖」，
  // 代码做不到（§1.6）。`flag:'wx'` 把判定交给内核：已存在即 EEXIST，只多一次错误的成本。
  for (let n = 0; n <= 1000; n++) {
    const final = n === 0 ? safe : `${stem} ${n}${tail}`
    const abs = pathMod.join(dirAbs, final)
    try {
      fs.writeFileSync(abs, bytes, { flag: 'wx' })
      return { ok: true, path: relSegs.length ? `${KB_ASSET_DIR}/${relSegs.join('/')}/${final}` : `${KB_ASSET_DIR}/${final}`, file: abs, name: final, bytes: bytes.length }
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      if (err?.code === 'EEXIST') continue // 撞名：下一个序号再试（Obsidian 同款递增）
      return { ok: false, error: 'io', message: `写不进「${KB_ASSET_DIR}/${final}」：${err?.message || String(e)}` }
    }
  }
  return { ok: false, error: 'io', message: `「${stem}${tail}」在附件夹里已有上千个同名兄弟，不自动再递增了（请换个别名）` }
}
