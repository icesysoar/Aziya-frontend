/**
 * node-packages/canvas-board/bridge.ts —— 白板与执行引擎之间的桥
 * ============================================================================
 * 白板这一颗板从「纯视图」长出了接口（）：进 = 上游送来的文本落成一张卡，
 * 出 = 板面上的文本喂给下游。执行器（`index.ts` 的 `capability.executor`）跑在引擎那一侧，
 * 而板的文档活在 Board.vue 组件实例里 —— 两侧要有一份约定的桥，这里就是那一份：
 *
 *  ① **活板优先**：挂着的 Board（按文件名登记）直接收卡、直接交文本。它手里的 doc 是
 *     会话内最新的那一份（可能还没存盘），读它 = 读用户眼前那一块板；
 *  ② **盘上兜底**：没有任何活板挂着（板被收起 / 没挂载 / 板是只读收不了卡）时，走
 *     `/api/knowledge/canvases` 的读改写 —— 与 Board.vue 的 `pull`/`saveToDisk` 是
 *     **同一个端点、同一份文件**，不另立第二条盘（§0 硬规则 2）。
 *
 * 本文件只服务本包（R8：包外消费者为 0 ⇒ 必须住在包内）。
 * `boardTextOf` 也住这里：活板读数与盘上读数必须按**同一条**拼接口径出文本，
 * 两处各写一遍迟早有一边把分隔符写漂。
 */
import {
  parseCanvas, serializeCanvas, makeNode, newCanvasId, freeSpotBelow, boardTextOf,
  type CanvasDoc,
} from '../../src/node-canvas-core.ts'
import { restFetch } from '../net/core/net-rest.ts'
import { buildConnectionConfig } from '../../src/core-connection-config.ts'

export { boardTextOf }

/** 一块挂着的白板视图能替引擎做的三件事 */
export interface BoardViewHooks {
  /**
   * 收一张文本卡（落点由板自己算：`freeSpotBelow`，外接框正下方）。
   * 返回 false = 这块板此刻收不了（只读 / 名字已换）—— 调用方走盘上兜底。
   */
  insertCard(text: string): boolean
  /**
   * 收一张媒体卡（：生成图片/视频产物落画布，file 卡按扩展名自动渲染 image/video）。
   * 返回 false = 这块板此刻收不了（只读 / 名字已换）—— 调用方走盘上兜底。
   */
  insertMedia(url: string): boolean
  /**
   * 板面当下的文本（文本卡按序拼接，`boardTextOf` 同一口径）。
   * 恒有值（空板 = 空串），所以返回 string 而不是 null —— 「板在但没字」与「没有板」是两回事。
   */
  readText(): string
}

const views = new Map<string, Set<BoardViewHooks>>()

/** Board.vue 挂载/换文件名时登记自己，返回解挂函数（onBeforeUnmount 与换名时各调一次） */
export function registerBoardView(name: string, hooks: BoardViewHooks): () => void {
  const key = String(name || '').trim()
  if (!key) return () => {}
  let set = views.get(key)
  if (!set) { set = new Set(); views.set(key, set) }
  set.add(hooks)
  return () => {
    const cur = views.get(key)
    if (!cur) return
    cur.delete(hooks)
    if (!cur.size) views.delete(key)
  }
}

/**
 * 把一张卡送进挂着的活板。同一份文件挂着几块板（罕见但可能）就都送一遍 ——
 * 它们本就是同一份文档的几个视图。全部拒收（含一个都没挂）= false。
 */
export function deliverCardToBoards(name: string, text: string): boolean {
  const set = views.get(String(name || '').trim())
  if (!set || !set.size) return false
  let delivered = false
  for (const h of set) { if (h.insertCard(text)) delivered = true }
  return delivered
}

/**
 * 把一张媒体卡送进挂着的活板（：生成图片/视频产物落画布）。
 * 形状与 deliverCardToBoards 严格同构 —— 全拒（含没挂）= false，调用方走盘上兜底。
 */
export function deliverMediaToBoards(name: string, url: string): boolean {
  const set = views.get(String(name || '').trim())
  if (!set || !set.size) return false
  let delivered = false
  for (const h of set) { if (h.insertMedia(url)) delivered = true }
  return delivered
}

/** 活板的板面文本；没有任何活板 = null（调用方读盘） */
export function readBoardText(name: string): string | null {
  const set = views.get(String(name || '').trim())
  if (!set || !set.size) return null
  for (const h of set) return h.readText()
  return null
}

/* ───────────────────────── 盘上兜底（与 Board.vue 同一端点） ───────────────────────── */

/** 列表端点同一份形状（Board.vue pull 里那条）；这里只取我们要的两格 */
type CanvasListReply = { canvases?: Array<{ name?: string, raw?: string, unreadable?: string }> }

async function fetchCanvasDoc(name: string): Promise<CanvasDoc | null> {
  const r = await restFetch(buildConnectionConfig(), '/api/knowledge/canvases') as CanvasListReply
  const hit = (r.canvases || []).find((c) => c.name === name)
  if (!hit) return null
  if (String(hit.unreadable || '')) throw new Error(`「${name}」读不出：${hit.unreadable}`)
  return parseCanvas(String(hit.raw || '{"nodes":[],"edges":[]}')).doc
}

/**
 * 没有活板可收时的落卡：读盘 → 外接框正下落卡 → 写回同一份。
 * 盘上还没有这份文件也照落（POST 会建出文件 —— 与 Board「按保存才建」的差别是：
 * 这一张卡是引擎送来的内容，卡不落等于那一次运行白跑，§1.6 不许假成功）。
 */
export async function appendCardViaDisk(name: string, text: string): Promise<void> {
  const doc = (await fetchCanvasDoc(name)) ?? { nodes: [], edges: [] }
  doc.nodes.push(makeNode('text', freeSpotBelow(doc), newCanvasId(), { text }))
  const w = await restFetch(buildConnectionConfig(), '/api/knowledge/canvases', {
    method: 'POST', body: { name, text: serializeCanvas(doc) },
  }) as { ok?: boolean, message?: string }
  if (w?.ok !== true) throw new Error(`白板落卡没写上「${name}」：${String(w?.message || '被拒（原因见后端）')}`)
}

/**
 * 没有活板可收时的**媒体**落卡（）：与 appendCardViaDisk 同构，落的是 file 卡。
 * file 引用就是上游给的那个地址（ComfyUI /view 或本地资产引用）—— file 卡按扩展名
 * 自动分派 image/video 渲染，这里不猜类型、不改写地址（改写 = 第二份地址真相）。
 */
export async function appendMediaViaDisk(name: string, url: string): Promise<void> {
  const doc = (await fetchCanvasDoc(name)) ?? { nodes: [], edges: [] }
  doc.nodes.push(makeNode('file', freeSpotBelow(doc), newCanvasId(), { file: url }))
  const w = await restFetch(buildConnectionConfig(), '/api/knowledge/canvases', {
    method: 'POST', body: { name, text: serializeCanvas(doc) },
  }) as { ok?: boolean, message?: string }
  if (w?.ok !== true) throw new Error(`白板落媒体卡没写上「${name}」：${String(w?.message || '被拒（原因见后端）')}`)
}

/** 盘上那份的板面文本；文件不存在 = 空串（没写过 ≠ 读不出，后者已在 fetch 里抛） */
export async function readTextViaDisk(name: string): Promise<string> {
  const doc = await fetchCanvasDoc(name)
  return doc ? boardTextOf(doc) : ''
}
