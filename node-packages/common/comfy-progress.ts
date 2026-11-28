/**
 * comfy-progress.ts — ComfyUI 采样进度的一条订阅口与一套读数判据（）：minimax 早有进度，复刻族两条此前「提交 → 每 2s 轮询」中间几十秒界面一个字不动（用户要 ComfyUI 那样的进度条）。
 * 两处各写一份迟早一份认 prompt_id 一份不认 ⇒ 收成这片叶子，minimax 适配器改为委托本文件（行为不变，由 minimax-video-ux 锁盯着）。
 * 对应关系：帧 = `progress {value,max,prompt_id,node}`（对方 apiSchema.ts:57-62）；我们的编译复刻图拿画布节点 id 当键 ⇒ node 直接读出「哪一颗在算」；上游 /ws 由 comfy-ws-proxy 桥接，渲染进程零直连 :8188。
 * 失败面全是「没有实时进度」而非「出图失败」：无 WS/连不上/中途断/帧不是 JSON/不是 progress/max<=0 一律静默降级（完成判定仍由 /history 轮询负责），但降级要出声一次，不留空 catch（repo-hygiene ⑧）。
 */
import { buildConnectionConfig } from '../../src/core-connection-config.ts'

export interface ComfyProgressFrame {
  value: number
  max: number
  /** 编译图里正在执行的那一颗的 id（复刻族 = 画布节点 id） */
  node?: string
  promptId?: string
}

/** clientId 生成：`crypto.randomUUID` 优先，回退时间戳+随机（浏览器与 Node 都可用；ComfyUI 只要求唯一字符串）。 */
export function genComfyClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `aziya-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 认一条 /ws 帧。返回 null 表示「这一帧不是进度读数」—— 不是错误，是不该上屏。
 * 判据刻意做成纯函数：它是「什么算一条进度」的唯一表达处，测试直接喂形状而不必开 socket。
 */
export function parseProgressFrame(raw: unknown, wantPromptId?: string): ComfyProgressFrame | null {
  let frame: unknown = raw
  if (typeof raw === 'string') {
    try { frame = JSON.parse(raw) } catch { return null }
  }
  const f = frame as { type?: unknown; data?: Record<string, unknown> } | null
  if (!f || typeof f !== 'object' || f.type !== 'progress') return null
  const d = (f.data || {}) as Record<string, unknown>
  const promptId = d.prompt_id ? String(d.prompt_id) : ''
  // 同一条 clientId 连接可能先后跑多个流程：给了要过滤，没给就都收（与 minimax 既有语义一致）。
  if (wantPromptId && promptId && promptId !== wantPromptId) return null
  const max = Number(d.max) || 0
  // max<=0 就是没有分母 —— 画一条 0/N 的条是把「不知道」说成「一步都没走」（本仓那条「拿不到别说 0」）。
  if (!(max > 0)) return null
  const value = Number(d.value) || 0
  return { value: Math.max(0, value), max, ...(d.node ? { node: String(d.node) } : {}), ...(promptId ? { promptId } : {}) }
}

export interface OpenProgressOpts {
  clientId: string
  /** 只收这一轮的帧（不给就都收） */
  promptId?: string
  onFrame: (p: ComfyProgressFrame) => void
  /** 注入便于单测（缺省读本应用的连接配置，与 REST/HTTP 代理同一真相源，不抄第二份 :8188） */
  wsBase?: string
  token?: string
}

/**
 * 开一条进度流，返回 disposer（调用方在流程结束时关它，成功或抛错都要关 —— 留一条半路的假进度
 * 比不留更坏：那条会一直挂着说「第 12/30 步」，而这一轮早就结束了）。
 */
export function openComfyProgressStream(opts: OpenProgressOpts): () => void {
  const WS = (globalThis as { WebSocket?: typeof WebSocket }).WebSocket
  if (!WS || typeof opts.clientId !== 'string' || !opts.clientId) return () => {}
  const cfg = buildConnectionConfig()
  const base = String(opts.wsBase ?? cfg.wsUrl ?? '').replace(/\/+$/, '')
  if (!base) return () => {}
  const token = opts.token ?? cfg.token ?? ''
  const params = new URLSearchParams()
  if (token) params.set('token', token)
  params.set('clientId', opts.clientId)
  let ws: WebSocket | null = null
  try {
    ws = new WS(`${base}/api/comfy/ws?${params.toString()}`)
  } catch {
    console.warn('[comfy-progress] 进度流构造失败 —— 这一轮没有实时进度（出图不受影响）')
    return () => {}
  }
  let closed = false
  ws.onmessage = (ev: MessageEvent) => {
    const p = parseProgressFrame(ev && ev.data, opts.promptId)
    if (p) opts.onFrame(p)
  }
  // 连接错误/关闭 = 「没有实时进度」，是可接受的降级，不是出图失败；说一次，别静默。
  ws.onerror = () => { console.warn('[comfy-progress] 进度流断开 —— 这一轮改为只看完成状态，不显示第几步') }
  ws.onclose = () => { closed = true }
  return () => {
    if (closed) return
    closed = true
    try {
      if (ws && (ws.readyState === 0 || ws.readyState === 1)) ws.close()
    } catch { console.warn('[comfy-progress] 关闭进度流时被拒绝（连接已断，忽略）') }
    ws = null
  }
}
