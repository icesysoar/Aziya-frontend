/**
 * lib/kb-asset-kinds.ts —— 库内**非文档那批文件**（图 / 视频 / 音频 / pdf）的名单与类型，一处定义
 * ============================================================================
 * 为什么要单独一片叶：同一件事实（哪个扩展名属于哪一型媒体）此前在盘上是**三份各写一遍** ——
 *  · `src/mock/knowledge-store.ts` 的 `KB_ASSET_EXT`（扫盘列附件用）
 *  · `src/mock/kb-assets.ts` 的 `IMAGE_EXT` + `DOC_EXT` + `TYPES`（附件读口与 Content-Type 用）
 *  · `src/lib/canvas-core.ts` 的 `CANVAS_FILE_EXT`（白板那张卡挂哪一枚元素用）
 * 三份都写了 ⇒ 已经漂出两处不一致（现读到的，不是猜的）：`svg` 在清单里被列成附件、
 * 却在读口被 deny（于是卡上是一枚永远 404 的 `<img>`）；`avif` 读口放行、清单却不列它
 * （于是库里有张 avif 而选件里选不到）。本仓那条"一能力一描述源"（§0 硬规则 2）就是为这个立的。
 *
 * 两条口径写死在这儿：
 * ① **svg 不在名单里** —— 它能带脚本，附件口那条 deny 的理由照搬过来：给白板摆一枚能执行脚本的
 *    内联图，不是"支持显示图片"，是给自己开一个洞。要支持就单独走一条带 sanitize 的口，别顺手放行。
 * ② **mkv 算视频但不保证能播** —— 浏览器普遍放不了 matroska；可它必须有个归属，
 *    否则落进 note 兜底 ⇒ 白板会去 fetch 它的正文并把二进制摊在卡上（那是 那笔防的那一类错）。
 */

/** 一型一格；白板那张卡挂哪一枚元素、读口给什么 Content-Type，都从这一档起 */
export type KbAssetKind = 'image' | 'video' | 'audio' | 'pdf'

export const KB_ASSET_EXT_BY_KIND: Record<KbAssetKind, readonly string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'],
  video: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'flac', 'aac'],
  pdf: ['pdf'],
}

/**
 * 展平的一份（扫盘与读口共用的准入名单）。
 * 写开四行而不是 `Object.values(...).flat()`：后者会让"加第五型"自动进这份名单，
 * 而每一型该不该走附件口是**要人看一眼的决定**（svg 就是被这样一眼挡掉的）。
 * 加一型没在这儿补，`kb-asset-kinds.test.ts` ① 组那条"表里就这四型"会当场红。
 */
export const KB_ASSET_EXTS: string[] = [
  ...KB_ASSET_EXT_BY_KIND.image,
  ...KB_ASSET_EXT_BY_KIND.video,
  ...KB_ASSET_EXT_BY_KIND.audio,
  ...KB_ASSET_EXT_BY_KIND.pdf,
]

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v',
  mkv: 'video/x-matroska', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac',
  pdf: 'application/pdf',
}

/**
 * 取一个小写扩展名（没有点）；名字里没有点回空串。
 * ⚠ **只有点号、没有名字主体的不算**（`.png` 是一枚隐藏文件，不是"名为空的 png"）——
 * 扫盘那一份从前写的就是 `dot <= 0 ⇒ false`，而附件读口那份用 `split('.').pop()` 会把 `.png` 认成图片。
 * 两份名单第三处不一致在这儿，叶子取**严的那一条**：隐藏文件不进清单也不给读（`listKbAssets`
 * 本来就跳点开头的目录，这一条把点开头的文件名一起管住）。
 */
export function kbAssetExtOf(name: unknown): string {
  const s = String(name || '').toLowerCase()
  const dot = s.lastIndexOf('.')
  return dot <= 0 ? '' : s.slice(dot + 1)
}

/** 这个扩展名属哪一型；认不出回 null（调用方**不许**拿 null 去兜一个"当成图片"） */
export function kbAssetKindOf(name: unknown): KbAssetKind | null {
  const ext = kbAssetExtOf(name)
  if (!ext) return null
  for (const kind of Object.keys(KB_ASSET_EXT_BY_KIND) as KbAssetKind[]) {
    if ((KB_ASSET_EXT_BY_KIND[kind] as readonly string[]).includes(ext)) return kind
  }
  return null
}

/** 走不走附件口（这一句就是那张清单的准入判据；svg 因此为 false，理由见文件头②） */
export function isKbAssetExt(name: unknown): boolean {
  return kbAssetKindOf(name) !== null
}

/**
 * Content-Type。认不出的回 `application/octet-stream` 而**不回 null** ——
 * 这一格的调用方（附件口）已经先按名单拦过一道，走到这儿还不认得的是漂移，
 * 给它一个明确的二进制类型比给它一个空串（浏览器会猜成 text/plain 把二进制吐到屏上）诚实。
 */
export function kbAssetMime(name: unknown): string {
  return MIME[kbAssetExtOf(name)] || 'application/octet-stream'
}

/* ─── 第二档：**非文档、也不是那四型媒体**的文件（用户 2026-10-25）──────────────
 * 原话：「文件列表的节点看不了 MP4 格式以及其他类型的格式，让他能看到视频类型的格式吧」。
 * 读下来是两个缺口，各写一条：
 *  ① **视频/音频/pdf 能列出来、点开却打不开** —— 这一条不在名单里，是「文档阅读」那一屏
 *     只会摆 `<img>`（`kb-reader` 的 asset 那一段），于是一个 mp4 被塞进 img 的 src ⇒ 碎图。
 *     ⇒ 名单不动（四型仍然只放行四型），改的是渲染分派与读口（Range / text 放行）。
 *  ② **srt / json / py / zip 这些根本不在清单里** —— 扫盘那两处都按四型过滤，它们连
 *     一行都长不出来。这里补「文件列表可见」的判据，与「附件口放行」**故意分成两份**：
 *     能列出来 ≠ 能走附件口拿到字节（放行二进制要人看一眼，svg 就是这么被挡掉的）。
 *
 * 两条口径：
 * · `md` / `base` / `canvas` 不算 —— 它们各有归属（文档 / 视图 / 白板），列进来就是同一份
 *   数据在树上长两次；
 * · `other` 只是**列得出来**：读口不放行（除文本类），点开时给一句"这一类不在预览范围"
 *   并给「在系统资源管理器中显示」那一条，不假装能播。
 */

/** 文档本体的扩展名：它们各有归属，不进"非文档文件"清单 */
const KB_DOC_EXTS: readonly string[] = ['md', 'base', 'canvas']

/**
 * 文本类：能在阅读器里当纯文本摆出来的。
 * 为什么按**名单**而不是"试读一段看是不是 UTF-8"：猜出来的档会把一个恰好前 1KB 是
 * 可打印字节的二进制摊在屏上（那是 那笔防的"把二进制当正文"）。
 * `html` / `css` / `js` 进来只因为**用户会往里看源码**；读口一律按 `text/plain` 交 ——
 * 按真类型交就等于让库里的 html 在白板/阅读器里执行脚本（与 svg 那条 deny 同一个理由）。
 */
export const KB_TEXT_EXTS: readonly string[] = [
  'txt', 'srt', 'vtt', 'ass', 'csv', 'tsv', 'log', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env',
  'py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue', 'css', 'scss', 'less', 'html', 'htm', 'xml',
  'sh', 'bat', 'ps1', 'sql', 'ajson',
]

export type KbOtherKind = 'text' | 'other'
/** 文件列表那一行的类型（四型媒体 + 文本 + 其它）；与「附件口放行」不是同一件事 */
export type KbListKind = KbAssetKind | KbOtherKind

/**
 * 文件列表里这一行属于哪一型；`null` = 不进列表（文档本体、隐藏文件、没有扩展名）。
 * 顺序要紧：先认四型媒体（那份名单是权威的放行名单），再认文本，最后才是 other ——
 * 反过来写会让 mp4 因为"有扩展名且不在文本名单"而落到 other，读口那一侧就再也拿不到字节。
 */
export function kbListKindOf(name: unknown): KbListKind | null {
  const asset = kbAssetKindOf(name)
  if (asset) return asset
  const ext = kbAssetExtOf(name)
  if (!ext) return null
  if (KB_DOC_EXTS.includes(ext)) return null
  return KB_TEXT_EXTS.includes(ext) ? 'text' : 'other'
}

/** 文件列表可见（比 `isKbAssetExt` 宽一档：多出 text / other，文档本体仍然不算） */

/**
 * 文本类交什么 Content-Type。**永远 `text/plain`**：库里的 `.html` 若按 `text/html` 交，
 * 阅读器/白板那一侧就是一条能执行脚本的通道（与 svg 被挡在四型之外同一条理由）。
 * 非文本类照旧走 `kbAssetMime`。
 */
export function kbTextMime(): string {
  return 'text/plain; charset=utf-8'
}
