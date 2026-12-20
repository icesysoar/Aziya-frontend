/**
 * preview-image.ts — `PreviewImage` 那一颗的**透传**规则（两族共读一份）
 * ============================================================================
 * 原版 `PreviewImage` 不产生任何新东西：它把连进来的那张图**就地显示**。所以这一型
 * 在我们引擎里"真算"的全部含义就是**把上游交回的那个图片引用原样交回**，
 * 没有上游可给的时候交回**空袋** —— 不是片段，也不是编一个文件名出来。
 *
 * 为什么值得单独一片叶：两族各自的前后文不同（`qwen21r` 第二袋只有边产物、出口名 `images`，
 * `krea2r` 那边 merged 袋 + 出口名 `images_out`，两份参照物本来就不是一份）。
 * 在两个执行器里各写一遍"从哪儿取值、往哪个口交回"就是两份口径 —— 一处改了另一处不会跟，
 * 而这类东西错了没人报错，只会有一块板显示不出图（本仓那句「界面上存在 ≠ 行为还在」）。
 *
 * ⚠ 这一片刻意**不**做两件事：
 * ① 不把上游的片段袋当成图（那是 `text-display.ts` 同一条纪律：把 JSON 当正文会显示一坨垃圾）；
 * ② 不读盘、不拼 `/view` 地址 —— 取图字节是板块与 `/api/comfy/proxy/view` 那条口的事，
 *    在这里读盘等于把执行器变成第二个文件访问者。
 */

const FRAG_MARKER_RE = /^[a-z0-9]+Replica$/i

/** 这个值是不是「参数回显」那份片段（与 `workflow-engine/replica-fragment.ts` 同一条形状判据；
 *  这里不 import 它，因为那片叶住在引擎层、执行器层反过来 import 它会把包依赖接反）。
 *  起对外导出：「储存图片」要按**祖先链有没有片段**决定这轮还提不提交整图，
 *  那条判据不许在 media-ports 里再抄一份形状正则。 */
export function isFragment(v: unknown): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  return Object.keys(o).some((k) => FRAG_MARKER_RE.test(k) && o[k] === true)
}

/** 一个值"像不像"一张图的引用：字符串文件名 / `{filename,…}` / 上面两者的数组 */
function imageRefOf(v: unknown): unknown {
  if (typeof v === 'string') return v.trim() ? v : null
  if (Array.isArray(v)) {
    const kept = v.map(imageRefOf).filter((x) => x !== null)
    return kept.length ? kept : null
  }
  if (v && typeof v === 'object' && !isFragment(v)) {
    const f = (v as { filename?: unknown }).filename
    if (typeof f === 'string' && f.trim()) return v
  }
  return null
}

/** 进口端口名按原版那两份参照物各自怎么写：`images`（qwen21 那张）/ `image`（AIO 那一路的口径）*/
const IN_KEYS = ['images', 'image', 'IMAGE'] as const

/**
 * @param bags 依次试过的值袋（qwen21r 交 `[边产物袋]`；krea2r 交 `[merged 袋]`，
 *             两侧再各自补一份自己那套位置，规则只在这里有一份）
 * @param outPort 本族契约里那颗出口的端口名（`images` 或 `images_out`）—— 交回键必须等于它，
 *                否则下游连上了拿到的还是空（那条「出口键对齐」同一个病）
 */
export function callPreviewImageExecutor(bags: unknown[], outPort: string): Record<string, unknown> {
  for (const bag of bags) {
    if (!bag || typeof bag !== 'object') continue
    for (const k of IN_KEYS) {
      const ref = imageRefOf((bag as Record<string, unknown>)[k])
      if (ref !== null) return { [outPort]: ref }
    }
  }
  return {}
}
