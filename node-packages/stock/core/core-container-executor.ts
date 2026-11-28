/**
 * container-executor.ts — 「容器」实例子图的画布侧执行代理（，2026-10-04）
 * ============================================================================
 * 立卡理由：股票图五阶段决策链收口成真画布子图容器（创作走 useInstanceContainer
 * 「转换为实例子图」，data.subgraph 存子图）后，画布「运行整链」要能跑进容器并落
 * sqlite。后端唯一实现住 src/mock/stock-pipeline-container.ts（run-surface.assembleRunners
 * 登记）；本模块是画布侧的薄代理 —— POST /api/run/node 带 data.subgraph，与机器面进
 * 同一后端实现同一落库（§1.6），source 标 'canvas-proxy' 分账。
 *
 * 为什么是代理而不是前端本地递归 executeGraph：sqlite 落库只可能发生在后端
 * （node:sqlite 是 Node 内建），两条路各跑各的就会出现「画布跑的不落库」的分叉。
 * gating（子图无 st.* 子节点 → 透传同形返回）判据在后端一处，前端不重复。
 *
 * 为什么模块级 setNodeExecutor 而不是住 node-packages 包：node-executors 内置表白名单
 * 锁「剩余键恰为 core-nodes 十件 + _passthrough」（宿主不再收编零散节点），运行时注入
 * 走 setNodeExecutor 是既定机制（automation-executors 同款先例）；一包一能力块的架构
 * 契约（node-package-single-root）也不接受纯代理包。
 * ============================================================================
 */
import { setNodeExecutor } from '../../../src/node-executors.ts'
import { CONTAINER_TYPE } from '../../../src/core-container-type.ts'
// : 该不该发这一跳，问的是前后端共读的那一份 gating
import { isStockPipelineSubgraph } from '../../../src/node-graph-contract.ts'
// : 不该发的那一类，就地交给引擎给的递归口（同一个进程、同一张执行器表、同一份 ctx）
import { runContainerSubgraph } from '../../../src/node-subgraph-run.ts'
// : 「这颗引用为什么现在没有内容」那句话与后端那一份共读同一个函数（两处各写一句
// 迟早一边说「没读到」一边说「没内容」）
import { unresolvedRefReason } from '../../../src/node-blueprint-ref.ts'
import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts'
import { fetchWithTimeout } from '../../../src/core-engine-network.ts'
import { TOOL_INFLIGHT_CEILING_MS } from '../../../src/core-stream-liveness-policy.ts'
/** 超时取 TOOL_INFLIGHT_CEILING_MS（与工具在飞上限同一把尺）：容器里五阶段含行情拉取/评分链，不被短超时误杀。 */
async function containerProxyExecutor(inputs: Record<string, unknown>, wv: unknown, ctx: unknown): Promise<Record<string, unknown>> {
  const node = (ctx as { __currentNode?: { data?: { subgraph?: unknown; widgetValues?: unknown } } } | undefined)?.__currentNode
  const subgraph = node?.data?.subgraph
  if (!subgraph) {
    // 带着 blueprintId 而现在没有内容 ⇒ 那份定义没解开。同形透传在这里 = 画布显示这颗
    // 「跑完了」而里面一个节点都没执行（本仓数过的那类假成功），必须点名。
    const why = unresolvedRefReason(node)
    if (why) throw new Error(`容器里那份蓝图没能解开：${why}`)
    const vals = Object.values(inputs || {})
    return { OUTPUT: vals[0], ALL: vals }
  }
  /**
   * （用户「放在蓝图里面好像运行不起来」）：**只有炒股那一型需要落进后端那一份实现**
   * （sqlite 三表只能在 Node 侧写）。其余容器一律就地递归 —— 因为这一跳 HTTP 是有代价的：
   * 请求体只带 `{type, data:{subgraph}, widgetValues, source}`，**不带 inputs**，
   * 而后端 `runNode` 造的是一张单节点图（外层边为空）⇒ `drivenInputIds` 恒空
   * ⇒ 「外部在供值」那一支永远不进，连进壳的线全被当成没连；globals / llmModel /
   * userMessage / 逐节点进度也一起丢。机器面实测三条：面板值进壳=生效、
   * 上游连线值进壳=丢（内部拿默认）、同一值直跑内节点=生效。
   * 参照物那条原理同向：外壳是 `isVirtualNode`，在 graphToPrompt 那一步摊平进**同一张图**
   * （`executionUtil.ts:61-90`），全程一个引擎一个进程 —— 我们不摊平，但必须在
   * 「正在跑这张图的那个进程」里跑，才拿得到外层那些值。
   */
  if (!isStockPipelineSubgraph(subgraph)) {
    return runContainerSubgraph(inputs, wv as Record<string, unknown>, ctx as never)
  }
  let resp: Response
  let json: { ok?: boolean; ports?: Record<string, unknown>; error?: string } | null = null
  try {
    resp = await fetchWithTimeout(
      `${getHttpBase()}/api/run/node`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        // widgetValues 一起带上：引用壳上填的那些参数值住在这颗壳自己的袋里（按壳端口 id 记）。
        // 不带上就会出现「画布跑一次覆盖生效、机器面跑一次没覆盖」—— 同一颗节点两种结果（§1.6）。
        // 后端那侧已经吃这一格（run-surface 把它塞进合成节点的 data.widgetValues），只缺发的这一头。
        body: JSON.stringify({ type: CONTAINER_TYPE, data: { subgraph }, widgetValues: wv || {}, source: 'canvas-proxy' }),
      },
      TOOL_INFLIGHT_CEILING_MS,
      undefined,
    )
  } catch (e) {
    throw new Error(`容器子图请求没发出去（${getHttpBase()} 不可达）：${(e as Error)?.message ?? e}`, { cause: e })
  }
  try {
    json = (await resp.json()) as { ok?: boolean; ports?: Record<string, unknown>; error?: string } | null
  } catch {
    /* 非 JSON 响应按空处理，下面统一如实报 */
  }
  if (!resp.ok || !json || json.ok === false) {
    throw new Error(`容器子图执行失败：${json?.error || `HTTP ${resp.status}`}`)
  }
  return json.ports ?? {}
}

// 画布运行入口（useWorkflowRunner）import 本模块即完成注册；重复 import 幂等（同键覆盖为同一函数）。
setNodeExecutor(CONTAINER_TYPE, containerProxyExecutor)
