/**
 * routes-comfy-engine.ts — `POST /api/comfy/engine/prompt`：把一张编译好的 ComfyUI 图
 * 交给**我们移植的引擎**算（只读口之外的唯一"跑"口；判据与边界都在这份文件里）。
 */
import type { ServerResponse } from 'node:http'
/**
 * 为什么要有这一口（2026-10-13 实测出来的缺口）：界面上顶栏那颗 ▶ 走的是浏览器内的
 * `useWorkflowRunner → executeGraph`，末端「储存图片」在**浏览器进程**里调提交口；
 * 而引擎那片叶碰 `node:child_process`，浏览器侧只能分流去提交（`CAN_SPAWN_ENGINE` 那一档）。
 * ⇒ 后端/机器面已经跑在自己移植的引擎上，**界面上按 ▶ 却还去找一台 ComfyUI**。这一口补的就是那一半。
 */
type ApiGraph = Record<string, { class_type?: string, inputs?: Record<string, unknown> }>

export interface ComfyEngineRunResult {
  ok: boolean
  promptId: string
  error: string
  images: Array<{ filename: string, subfolder: string, type: string }>
  ran: number
  via: string
}

/** 一张图能不能收：非空对象、每颗都有 class_type 与 inputs 袋。形状不对就点名是哪一颗 */
export function validateApiGraph(body: unknown): { graph: ApiGraph | null, error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { graph: null, error: 'body 要是一张编译图（对象），不是数组也不是标量' }
  const g = body as ApiGraph
  const ids = Object.keys(g)
  if (!ids.length) return { graph: null, error: '编译图是空的（画布上没有可提交的节点？）' }
  for (const id of ids) {
    const n = g[id]
    if (!n || typeof n !== 'object' || typeof n.class_type !== 'string' || !n.class_type) {
      return { graph: null, error: `第 ${id} 颗缺 class_type —— 编译图必须由序列化器交，我们不接受手拼` }
    }
    if (!n.inputs || typeof n.inputs !== 'object' || Array.isArray(n.inputs)) {
      return { graph: null, error: `第 ${id} 颗（${n.class_type}）缺 inputs 袋` }
    }
  }
  return { graph: g, error: '' }
}

/**
 * 这一口的响应码怎么给（判据是纯函数，锁钉的就是这三格）：
 *  · 形状不对 ⇒ `bad_request`（调用方要改请求）；
 *  · 图能收而引擎没出图 ⇒ `engine_failed`（**仍是 200**：那是合法的一次执行结果，
 *    把它报成 4xx 会把人支向"我请求写错了"这个相反的动作 —— 宪法 §1.6）；
 *  · 引擎根本起不来 ⇒ `unavailable`（503：这一档不是"跑失败"，是"这台机器量不了"）。
 */
export function engineRunVerdict(r: ComfyEngineRunResult, unavailable: boolean): { status: number, kind: 'ok' | 'engine_failed' | 'bad_request' | 'unavailable' } {
  if (unavailable) return { status: 503, kind: 'unavailable' }
  if (!r.ok && r.ran === 0 && /编译图|缺 class_type|要是一张编译图/.test(r.error)) return { status: 400, kind: 'bad_request' }
  return { status: 200, kind: r.ok ? 'ok' : 'engine_failed' }
}

export interface ComfyEngineRouteDeps {
  /**
   * 跑一张图（注入位：锁里给假的，不真起 python）。
   * 第三个参数是**逐颗回调**（2026-10-26 新增）：移植引擎是一颗一颗算的，而此前这一位
   * 只在后端 `console.log` 里 —— 界面上按 ▶ 之后到出图为止屏幕上**一行读数都没有**，
   * 用户的原话是「卡住不输出、也没有 ComfyUI 那样的当前节点进度条」。
   * 不传 = 行为与旧版一字不差（机器面与既有锁都不受影响）。
   */
  run: (
    graph: ApiGraph,
    log: (m: string) => void,
    onNode?: (id: string, info: { index: number, total: number, classType: string, ms: number }) => void,
    onBegin?: (id: string, info: { index: number, total: number, classType: string }) => void,
    onStep?: (id: string, info: { value: number, max: number }) => void,
  ) => Promise<ComfyEngineRunResult>
  /** 引擎起不起得来 —— 起不来时这一格就是给人看的那句原因 */
  resolve: () => { missing: string }
}

/** SSE 帧（`?stream=1` 时逐条写出去；每条前面由调用方补 `data: ` 与空行） */
export type ComfyEngineFrame =
  | { type: 'start' }
  | { type: 'node', id: string, index: number, total: number, classType: string, ms: number }
  /** 这一颗**开始**算（画布据此把它涂成运行中；与 node 帧一对，一开一合） */
  | { type: 'begin', id: string, index: number, total: number, classType: string }
  /**
   * 采样步（一颗节点**算到一半**的读数）。界面上那条"跟 ComfyUI 一样会走"的条就是它：
   * 只报 node 帧的话，KSampler 跑 30 秒到几分钟之间条是死的（用户读成卡住）。
   */
  | { type: 'step', id: string, value: number, max: number }
  /** 心跳：一颗大模型加载能占几分钟，中间必须有字，否则"在算"与"死了"在屏幕上一个样 */
  | { type: 'beat', elapsedMs: number }
  | { type: 'done', status: number, result: ComfyEngineRunResult }
  | { type: 'error', status: number, result: ComfyEngineRunResult }

/** 处理 `/api/comfy/engine/*`；返回 true = 这条路由归我 */
export async function handleComfyEngineRoutes(
  deps: ComfyEngineRouteDeps,
  args: {
    method: string, path: string, body: Buffer, res: ServerResponse,
    send: (res: ServerResponse, code: number, data: unknown) => void,
    log: (m: string) => void,
    /**
     * 给了这一位 = 走 SSE（调用方已经把响应头写好并保持连接）：
     * 所有结果（成功/形状不对/引擎起不来）都变成帧，**不再**调 `args.send` ——
     * 两条路都写会撞 "headers already sent"（那正是把人引向"我请求写错了"的假故障）。
     */
    streamFrame?: (f: ComfyEngineFrame) => void,
  },
): Promise<boolean> {
  if (args.path !== '/api/comfy/engine/prompt' || args.method !== 'POST') return false
  // 排障：把前端真正提交的那张图落盘（env 给了路径才写；失败不影响主流程）
  { const _d = process.env.AZIYA_DUMP_ENGINE_GRAPH; if (_d) { try { (await import('node:fs')).writeFileSync(_d, args.body) } catch { /* 排障口 */ } } }
  const emit = args.streamFrame
  /** 这一口所有"不跑图"的结局都从这里出：一次判定，两条通道 */
  const settle = (code: number, data: ComfyEngineRunResult): true => {
    if (emit) emit(code === 200 ? { type: 'done', status: code, result: data } : { type: 'error', status: code, result: data })
    else args.send(args.res, code, data)
    return true
  }
  let body: unknown = null
  try {
    body = JSON.parse(args.body.toString('utf8') || 'null')
  } catch (e) {
    return settle(400, { ok: false, error: `body 不是 JSON：${String((e as Error).message || e)}`, images: [], ran: 0, promptId: '', via: '' })
  }
  const v = validateApiGraph(body)
  if (!v.graph) {
    return settle(400, { ok: false, error: v.error, images: [], ran: 0, promptId: '', via: '' })
  }
  const missing = deps.resolve().missing
  if (missing) {
    return settle(503, { ok: false, error: missing, images: [], ran: 0, promptId: '', via: 'unavailable' })
  }
  emit?.({ type: 'start' })
  const r = await deps.run(
    v.graph,
    args.log,
    emit ? (id, info) => emit({ type: 'node', id, ...info }) : undefined,
    emit ? (id, info) => emit({ type: 'begin', id, ...info }) : undefined,
    emit ? (id, info) => emit({ type: 'step', id, value: info.value, max: info.max }) : undefined,
  )
  const verdict = engineRunVerdict(r, false)
  return settle(verdict.status, r)
}
