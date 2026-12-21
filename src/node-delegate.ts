/**
 * node-delegate.ts — 单节点执行委托（画布侧解析处包装层）
 * ============================================================================
 * 目标（第一条窄路径）：画布整张图照旧在浏览器跑；只有点名的那一颗节点（合并），
 * 经 IPC 交给主进程 fork 的受控进程执行，结果回传画布。
 *
 * 1) 委托点只在执行器解析处：核心执行引擎 resolveExecutor 先按原顺序解析
 *    （opts.executors || 节点包注册表 → 内置执行器表），再过 wrapExecutorWithDelegate：
 *    - 开关关闭 / 未命中点名节点 / 原名解析结果为空 ⇒ **原样返回同一个函数/空值**；
 *    - 命中才返回包装函数 → 生成唯一 runId → 走 IPC 通道 → 回放 logs / 还原错误。
 *    不新建第二套执行函数，不传单键执行器表（那会让其余节点全变透传）。
 * 2) 对照开关：executeGraph opts.nodeDelegate.enabled（同进程跑两次，一次委托一次不委托）；
 *    画布由 resolveCanvasNodeDelegate 从 Electron 桥 + localStorage 开关每次运行现读。
 * 3) 取消：执行器 ctx.signal abort 时向主进程发带同一 runId 的 cancel 消息，
 *    受控进程据此终止对应任务；包装函数自身以 AbortError 收尾。
 * ============================================================================
 */

/** 点名节点（纯函数、无 window/document 依赖、输入输出可 JSON 序列化、无副作用） */
export const NODE_DELEGATE_TARGET_TYPE = '合并'

/** 画布侧对照开关的 localStorage 键：'0'/'false'/'off' 关闭，其余（含未设置）开启 */
export const NODE_DELEGATE_TOGGLE_STORAGE_KEY = 'aziya.nodeDelegate.enabled'

/** 新增 IPC 通道命名（渲染层 ↔ 主进程）；主进程 ↔ 受控进程走 utilityProcess MessagePort */
export const NODE_DELEGATE_IPC = {
  run: 'node-delegate:run',
  cancel: 'node-delegate:cancel',
} as const

export interface NodeDelegateLogEntry {
  level: 'info' | 'warn'
  message: string
}

export interface NodeDelegateErrorPayload {
  name?: string
  message: string
  reason?: string
  port?: string
}

export interface NodeDelegateRequest {
  runId: string
  nodeType: string
  inputs: Record<string, unknown>
  widgetValues: Record<string, unknown>
}

export interface NodeDelegateResult {
  ok: boolean
  outputs?: Record<string, unknown> | null
  logs?: NodeDelegateLogEntry[]
  error?: NodeDelegateErrorPayload
}

/** 画布侧 IPC 桥（由 preload 的 window.electron.nodeDelegate 提供；单测可注入假桥） */
export interface NodeDelegateBridge {
  run: (request: NodeDelegateRequest) => Promise<NodeDelegateResult>
  cancel?: (runId: string) => void
}

/** 执行器解析处使用的委托选项；enabled 即对照开关 */
export interface NodeDelegateOptions extends NodeDelegateBridge {
  enabled: boolean
  nodeType?: string
  createRunId?: () => string
}

export interface NodeDelegateScope {
  electron?: { nodeDelegate?: NodeDelegateBridge }
  localStorage?: { getItem?: (key: string) => string | null }
  window?: {
    electron?: { nodeDelegate?: NodeDelegateBridge }
    localStorage?: { getItem?: (key: string) => string | null }
  }
}

let runIdSeq = 0

/** 每次委托唯一生成 runId（优先 crypto.randomUUID；退回时间戳+计数+随机串，仍保证进程内唯一） */
export function createDelegateRunId(): string {
  try {
    const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
    if (c && typeof c.randomUUID === 'function') return `nd-${c.randomUUID()}`
  } catch { /* 退回下面的兜底生成 */ }
  runIdSeq = (runIdSeq + 1) % 1_000_000
  return `nd-${Date.now().toString(36)}-${runIdSeq.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function createAbortError(message = '已取消节点委托'): Error {
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

export function errorFromDelegatePayload(payload: NodeDelegateErrorPayload | undefined): Error {
  const err = new Error(String(payload?.message || '节点委托执行失败'))
  const name = typeof payload?.name === 'string' && payload.name ? payload.name : ''
  if (name && name !== 'Error') {
    try { err.name = name } catch { /* name 只读时保持默认 */ }
  }
  if (payload?.reason) (err as Error & { reason?: string }).reason = payload.reason
  if (payload?.port) (err as Error & { port?: string }).port = payload.port
  return err
}

/**
 * 把待委托的输入转成可结构化克隆的纯数据：画布上游输出可能是 Vue 响应式 Proxy，
 * 直接经 ipcRenderer.invoke 传会抛 "An object could not be cloned."（真机画布实测）。
 * 只展开数组与普通对象（读穿 Proxy 生成新的普通对象/数组），保留 undefined 值键；
 * Date/RegExp/Map/Set/TypedArray/ArrayBuffer 等 structured clone 原生支持的值原样带回。
 */
export function toDelegatePlain(value: unknown, seen: WeakMap<object, unknown> = new WeakMap()): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') return undefined
    return value
  }
  const v = value as object
  if (seen.has(v)) return seen.get(v)
  if (Array.isArray(v)) {
    const out: unknown[] = []
    seen.set(v, out)
    for (let i = 0; i < v.length; i++) {
      const item = v[i]
      if (typeof item === 'function' || typeof item === 'symbol') out.push(undefined)
      else out.push(toDelegatePlain(item, seen))
    }
    return out
  }
  if (v instanceof Date || v instanceof RegExp || v instanceof Map || v instanceof Set || v instanceof ArrayBuffer || ArrayBuffer.isView(v)) {
    return v
  }
  const out: Record<string, unknown> = {}
  seen.set(v, out)
  for (const key of Object.keys(v)) {
    const item = (v as Record<string, unknown>)[key]
    if (typeof item === 'function' || typeof item === 'symbol') continue
    out[key] = toDelegatePlain(item, seen)
  }
  return out
}

function replayDelegateLogs(logs: NodeDelegateLogEntry[] | undefined, ctx: unknown): void {  if (!Array.isArray(logs)) return
  const c = ctx as { log?: (m: string) => void; warn?: (m: string) => void } | null | undefined
  if (!c) return
  for (const entry of logs) {
    const message = typeof entry === 'string' ? entry : String((entry as NodeDelegateLogEntry)?.message ?? '')
    if (entry && typeof entry === 'object' && entry.level === 'warn') c.warn?.(message)
    else c.log?.(message)
  }
}

/**
 * 解析处包装：只有「开关开 + 命中点名节点 + 原名解析得到执行器」才走委托；
 * 其余情况一律原样返回 base（引用相等）⇒ 未命中节点行为逐例不变。
 */
export function wrapExecutorWithDelegate(
  nodeType: string,
  base: unknown,
  delegate: NodeDelegateOptions | undefined | null,
): unknown {
  if (!delegate || delegate.enabled !== true) return base
  const target = delegate.nodeType || NODE_DELEGATE_TARGET_TYPE
  if (nodeType !== target) return base
  if (typeof base !== 'function') return base
  return async function delegatedExecutor(
    inputs: Record<string, unknown>,
    widgetValues: Record<string, unknown>,
    ctx?: { log?: (m: string) => void; warn?: (m: string) => void; signal?: AbortSignal },
  ): Promise<Record<string, unknown>> {
    const signal = ctx?.signal
    if (signal?.aborted) throw createAbortError()
    const runId = (typeof delegate.createRunId === 'function' ? delegate.createRunId : createDelegateRunId)()
    const plainInputs = toDelegatePlain(inputs ?? {})
    const plainWidgets = toDelegatePlain(widgetValues ?? {})
    const request: NodeDelegateRequest = {
      runId,
      nodeType,
      inputs: plainInputs && typeof plainInputs === 'object' && !Array.isArray(plainInputs) ? (plainInputs as Record<string, unknown>) : {},
      widgetValues: plainWidgets && typeof plainWidgets === 'object' && !Array.isArray(plainWidgets) ? (plainWidgets as Record<string, unknown>) : {},
    }
    const cancelOnce = () => {
      try { delegate.cancel?.(runId) } catch { /* 取消通知失败不掩盖 AbortError */ }
    }
    let runPromise: Promise<NodeDelegateResult>
    try {
      runPromise = Promise.resolve(delegate.run(request))
    } catch (err) {
      throw err
    }
    let result: NodeDelegateResult
    if (!signal) {
      result = await runPromise
    } else {
      let onAbort: (() => void) | null = null
      const abortPromise = new Promise<never>((_, reject) => {
        onAbort = () => { cancelOnce(); reject(createAbortError()) }
        signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        result = await Promise.race([runPromise, abortPromise])
      } finally {
        if (onAbort) signal.removeEventListener('abort', onAbort)
      }
    }
    if (signal?.aborted) throw createAbortError()
    replayDelegateLogs(result?.logs, ctx)
    if (!result || result.ok !== true) throw errorFromDelegatePayload(result?.error)
    return result.outputs || {}
  }
}

/**
 * 画布运行入口每次 onRun 现读：Electron 桥存在才启用委托；localStorage 开关可对照关闭。
 * 浏览器（无 Electron 桥）返回 undefined ⇒ 引擎不传 nodeDelegate ⇒ 原路径逐例不变。
 */
export function resolveCanvasNodeDelegate(scope?: NodeDelegateScope): NodeDelegateOptions | undefined {
  const root = (scope || (typeof globalThis !== 'undefined' ? (globalThis as unknown as NodeDelegateScope) : undefined)) as NodeDelegateScope | undefined
  if (!root) return undefined
  const bridge = root.electron?.nodeDelegate || root.window?.electron?.nodeDelegate
  if (!bridge || typeof bridge.run !== 'function') return undefined
  let enabled = true
  try {
    const storage = root.localStorage || root.window?.localStorage
    const raw = storage?.getItem?.(NODE_DELEGATE_TOGGLE_STORAGE_KEY)
    if (raw === '0' || raw === 'false' || raw === 'off') enabled = false
  } catch { /* 读不到开关按默认开启 */ }
  return {
    enabled,
    nodeType: NODE_DELEGATE_TARGET_TYPE,
    run: (request) => bridge.run(request),
    cancel: (runId) => { try { bridge.cancel?.(runId) } catch { /* 桥断开时忽略 */ } },
  }
}
