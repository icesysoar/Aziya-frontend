/**
 * replica-submitters.ts — 「这一页的整图由谁来提交」的登记表。
 * 唯一 import 是 graph-scope.ts 的 ancestorClosure（零 I/O 叶子），本文件仍是叶子。
 * 为什么需要：四颗 SaveImage 来源里 krea2r 兼任整图提交触发件，qwen21r 只 echo，qwen21/output-image 不保存，
 * comp/output 写素材库；合成一颗后「触发整图提交」不能写死在节点里 ⇒ 角色由各页自己登记，通用件查表。
 * 三条判据：认不出这一页 ⇒ 只透传+预览不提交；同时认得出两页 ⇒ 拒并点名两个键（提交不可逆）；
 * 登记幂等覆盖式（包热装卸 apply 会再跑，不覆盖会留悬空引用）。
 */

import { ancestorClosure } from '../../src/node-graph-scope.ts'

/**
 * 产物引用：两个复刻包各自的 run*Graph 返回形状不同（krea2 交三元组、qwen21 只交文件名字符串），
 * 这里两种都收 —— 但**不折成字符串**：`type` 区分 output（成图）/ temp（PreviewImage 中途预览），
 * 折掉就没法按真实类型取回（那是上一轮 LoadImage/PreviewImage 那条链踩过的坑）。
 */
export type ReplicaImageLike = string | { filename: string; subfolder?: string; type?: string }

/**
 * 产物引用（两个复刻包的 history 解析共读这一份）：`type` 区分 output（成图）/ temp
 * （PreviewImage 的中途预览）—— /view 取回时必须带对，折成字符串就没法区分，
 * 而「把中途预览当成图」是 krea2 那侧 E2E 实测踩过的真坑（status=error 时 temp 图也在 outputs 里）。
 */
export interface ReplicaImageRef { filename: string; subfolder: string; type: string }

/** 一次整图提交的结果（形状与两个复刻包各自的 run*Graph 返回值对齐） */
export interface ReplicaSubmitResult {
  ok: boolean
  promptId: string
  error: string
  /** ComfyUI output 目录里的产物（SaveImage 的 images 出口） */
  images: ReplicaImageRef[]
}

/**
 * 提交口拿到的东西：整图的节点与边 + 一个说话位。刻意不给它 ctx —— 各家自己闭包里有啥是各家的事。
 *
 * 多了两个位（采样进度）：
 * · `selfNodeId` = 触发这一次提交的那颗画布节点（帧里没带 node 时的落点）；
 * · `reportProgress(nodeId, p)` = 把「第 value/max 步」挂到**那一颗**节点上；`p` 给 null 就是清掉。
 *   为什么编译图里的 id 能直接当画布节点 id 用：两个复刻序列化器交回的都是 `out[String(n.id)]` ——
 *   键就是我们自己的节点 id（不是 ComfyUI 那边另起的一套号），所以不需要第二份映射表；
 *   这件事由锁盯着（`run-comfy-progress` ②），因为它一旦变就是「进度挂在错的那颗上」。
 * 不提供这两个位 ⇒ 只是没有实时进度，出图不受影响（完成判定仍走 /history）。
 */
export type ReplicaSubmitter = (args: {
  nodes: unknown[]
  edges: unknown[]
  log: (m: string) => void
  selfNodeId?: string
  reportProgress?: (nodeId: string, p: { value: number; max: number; at?: string } | null) => void
  /**
   * 取消信号（2026-10-26）：界面上那颗「停止」原本只放开 UI（引擎 awaitWithAbort 赛跑），
   * 提交侧的等待循环不吃 signal ⇒ 一轮已取消的图仍会打到 900s，把出图通道和后端都占着。
   * 传下去之后：轮询立刻收手并尽力 /interrupt。缺省 undefined = 行为与旧版一字不差。
   */
  signal?: AbortSignal
}) => Promise<ReplicaSubmitResult>

/**
 * 「这一侧能不能起一个 python 子进程」—— 浏览器那一侧永远是**否**。
 * 判据必须落在这片浏览器安全的叶上，而不是写进 `comfy-engine.ts` 里：那一片叶 import
 * `node:fs` 与 `node:child_process`，在浏览器包里**求值期**就抛（那次整张界面白屏
 * 就是这个成因）⇒ 要在"要不要去引它"这一步就分流，等引到了再判已经晚了。
 */
export const CAN_SPAWN_ENGINE = typeof process !== 'undefined'
  && Boolean((process as unknown as { versions?: { node?: string } }).versions?.node)

/** 键 = 类型前缀（如 `krea2r/`）：一页属于一个族，前缀是图上唯一稳定可读的归属标记 */
const byPrefix = new Map<string, ReplicaSubmitter>()

/** 登记（覆盖）一页的提交口。返回注销函数，交给包自己的 scope.effect */
export function registerReplicaSubmitter(prefix: string, submit: ReplicaSubmitter): () => void {
  const key = String(prefix || '')
  if (!key || typeof submit !== 'function') return () => {}
  byPrefix.set(key, submit)
  // 只摘自己这一格，且只摘还是自己那一版的时候（别人后来覆盖了不该被旧包的卸载清掉）
  return () => { if (byPrefix.get(key) === submit) byPrefix.delete(key) }
}

/** 当前登记着的页前缀（给锁与调试用；顺序 = 登记序） */
export function replicaSubmitterKeys(): string[] {
  return [...byPrefix.keys()]
}

export type ReplicaSubmitterMatch =
  | { kind: 'none' }
  | { kind: 'one'; prefix: string; submit: ReplicaSubmitter }
  | { kind: 'ambiguous'; prefixes: string[] }

/**
 * 这一张图归谁提交。
 * 判定只看「图上有没有该族的节点」，不看节点数量比例 —— 混页这种形状本来就不该存在，
 * 存在了就要说出来（②），而不是挑一个看起来最多的。
 */
export function resolveReplicaSubmitter(nodes: unknown[] | undefined | null): ReplicaSubmitterMatch {
  const hits: string[] = []
  for (const n of nodes || []) {
    const type = String((n as { type?: unknown })?.type || (n as { data?: { nodeType?: unknown } })?.data?.nodeType || '')
    if (!type) continue
    for (const prefix of byPrefix.keys()) {
      if (type.startsWith(prefix) && !hits.includes(prefix)) hits.push(prefix)
    }
  }
  if (!hits.length) return { kind: 'none' }
  if (hits.length === 1) return { kind: 'one', prefix: hits[0]!, submit: byPrefix.get(hits[0]!)! }
  return { kind: 'ambiguous', prefixes: hits.sort() }
}

/**
 * 「**这一颗**的整图由谁提交」—— 只看喂进这一颗的那条上游链，不看整页的名单。
 * ============================================================================
 * 为什么要有这一支（2026-10-08 实拍）：页面上「有没有该族的节点」这一判据，在**借用了别的族
 * 节点**的页上是会误判的。「千问2.1 扩展流」那一页里摆着 6 颗 `krea2r/*` 的提示词件，
 * 按整页扫就把这一页判给了 Krea2 复刻页的提交器 ⇒ 一次点击要把整页 16 颗（含 3 颗蓝图容器）
 * 当一张复刻图去提交。而这一颗真正吃的链是 加载图片 → 姿态图 → 储存图片，里面没有任何复刻族。
 * 用户口径也是这一条：蓝图容器与借来的那几颗**不进提交集**。
 *
 * 与 `resolveReplicaSubmitter` 的分工：那条判「整页」，这一条判「这一颗」——
 * 执行器与板块必须共读这一条，否则板块说「两族混用、一条都不提交」而执行器照提交，
 * 就是界面与实现两种说法（§1.6）。
 * 拿不到 selfNodeId（调用方没带）时退回整页那条，不改旧语义。
 */
export function resolveReplicaSubmitterForNode(
  nodes: unknown[] | undefined | null,
  edges: unknown[] | undefined | null,
  selfNodeId?: string,
): ReplicaSubmitterMatch {
  const id = String(selfNodeId || '')
  if (!id) return resolveReplicaSubmitter(nodes)
  const keep = ancestorClosure((edges || []) as never[], [id])
  return resolveReplicaSubmitter(((nodes || []) as Array<{ id?: unknown }>).filter(
    (n) => keep.has(String((n as { id?: unknown })?.id ?? '')),
  ))
}
