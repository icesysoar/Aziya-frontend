/**
 * 单节点执行委托 · 解析处包装层 + 引擎对照试验
 * 点名节点 = 合并（纯函数、无 window/document 依赖、输入输出可 JSON 序列化、无副作用）。
 *
 * 验收口径：
 * - 开关放在执行器解析处，不新建第二套执行函数；
 * - 未命中/关闭时返回**同一个**原解析结果（引用相等），其余节点逐例不变；
 * - 命中时只走委托通道，logs 文本按原序回放，errors 口径（kind + message）一致；
 * - 取消：signal abort 时发一条带同一 runId 的 cancel，并以 AbortError 收尾。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: true, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
  fetchWithTimeout: vi.fn(),
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: (err: unknown) => ({
    errorKind: err && (err as Error).name === 'AbortError' ? 'aborted' : 'unknown',
    errorCode: undefined,
  }),
}))

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { executeGraph } from './core-execution-engine.ts'
import {
  NODE_DELEGATE_IPC,
  NODE_DELEGATE_TARGET_TYPE,
  NODE_DELEGATE_TOGGLE_STORAGE_KEY,
  createDelegateRunId,
  resolveCanvasNodeDelegate,
  wrapExecutorWithDelegate,
  type NodeDelegateOptions,
  type NodeDelegateRequest,
  type NodeDelegateResult,
} from './node-delegate.ts'

const MERGE = nodeDefs['合并'] as Record<string, unknown>

function rnode(id: string, nodeType: string, data: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues: {}, ...data } }
}
function redge(source: string, target: string, sh = 'OUT', th = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle: sh, targetHandle: th }
}

beforeEach(() => {
  mocks.defs = { 合并: MERGE }
  mocks.packageExecutors = {}
})

/** 用浏览器本地执行器模拟「受控进程里的同一个执行器」，返回同形信封 */
function makeLocalTransport() {
  const calls: NodeDelegateRequest[] = []
  const run = vi.fn(async (req: NodeDelegateRequest): Promise<NodeDelegateResult> => {
    calls.push(req)
    const fn = (NODE_EXECUTORS as unknown as Record<string, (i: unknown, w: unknown, c: unknown) => unknown>)[req.nodeType]
    const logs: Array<{ level: 'info' | 'warn'; message: string }> = []
    const ctx = {
      log: (m: string) => logs.push({ level: 'info', message: String(m) }),
      warn: (m: string) => logs.push({ level: 'warn', message: String(m) }),
      signal: new AbortController().signal,
    }
    try {
      const outputs = await fn(req.inputs, req.widgetValues, ctx)
      return { ok: true, outputs: outputs as Record<string, unknown>, logs }
    } catch (e: unknown) {
      const err = e as { name?: string; message?: string; reason?: string; port?: string } | null
      return {
        ok: false,
        logs,
        error: {
          name: String(err?.name || 'Error'),
          message: String(err?.message ?? e),
          ...(err?.reason ? { reason: err.reason } : {}),
          ...(err?.port ? { port: err.port } : {}),
        },
      }
    }
  })
  const cancel = vi.fn()
  return { run, cancel, calls }
}

function delegateOf(transport: ReturnType<typeof makeLocalTransport>, enabled = true, nodeType = NODE_DELEGATE_TARGET_TYPE): NodeDelegateOptions {
  return { enabled, nodeType, run: transport.run, cancel: transport.cancel }
}

const normalizeLogs = (logs: string[]) => logs.map((l) => l.replace(/耗时\s*\d+(?:\.\d+)?ms/g, '耗时 <ms>'))

describe('单节点执行委托 · 解析处包装', () => {
  it('关闭开关 / 未命中节点 / 原名无执行器时返回同一个原解析结果（引用相等）', () => {
    const transport = makeLocalTransport()
    const base = () => ({ MERGED: 1 })
    expect(wrapExecutorWithDelegate('合并', base, undefined)).toBe(base)
    expect(wrapExecutorWithDelegate('合并', base, delegateOf(transport, false))).toBe(base)
    expect(wrapExecutorWithDelegate('分裂', base, delegateOf(transport, true))).toBe(base)
    expect(wrapExecutorWithDelegate('合并', null, delegateOf(transport, true))).toBeNull()
    expect(transport.run).not.toHaveBeenCalled()
  })

  it('命中点名节点：只走委托通道、runId 唯一、logs 文本按原序转录到 ctx', async () => {
    const run = vi.fn(async (_req: NodeDelegateRequest): Promise<NodeDelegateResult> => ({
      ok: true,
      outputs: { MERGED: [1, 2, 3] },
      logs: [
        { level: 'info', message: '[合并] 开始' },
        { level: 'warn', message: '[合并] 注意' },
      ],
    }))
    const cancel = vi.fn()
    const wrapped = wrapExecutorWithDelegate('合并', () => ({ MERGED: 'never-local' }), {
      enabled: true,
      nodeType: '合并',
      run,
      cancel,
      createRunId: () => 'nd-test-1',
    }) as (i: any, w: any, c?: any) => Promise<any>
    const seen: string[] = []
    const ctx = {
      log: (m: string) => seen.push('info:' + m),
      warn: (m: string) => seen.push('warn:' + m),
      signal: new AbortController().signal,
    }
    const out = await wrapped({ IN: [[1, 2], [3]] }, { w: 1 }, ctx)
    expect(out).toEqual({ MERGED: [1, 2, 3] })
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({
      runId: 'nd-test-1',
      nodeType: '合并',
      inputs: { IN: [[1, 2], [3]] },
      widgetValues: { w: 1 },
    })
    expect(seen).toEqual(['info:[合并] 开始', 'warn:[合并] 注意'])
    expect(cancel).not.toHaveBeenCalled()
  })

  it('输入含 Vue 响应式代理时先转成纯数据再走 IPC（结构化克隆可过，undefined 键保留）', async () => {
    const { reactive } = await import('vue')
    const proxyInputs = reactive({ IN: [[1, 2], [3]], keepUndef: undefined as unknown })
    let cloned: any = null
    const run = vi.fn(async (req: NodeDelegateRequest): Promise<NodeDelegateResult> => {
      cloned = structuredClone(req) // 若仍带 Proxy 会抛 DataCloneError
      return { ok: true, outputs: { MERGED: [1, 2, 3] }, logs: [] }
    })
    const wrapped = wrapExecutorWithDelegate('合并', NODE_EXECUTORS['合并'], {
      enabled: true,
      nodeType: '合并',
      run,
      cancel: vi.fn(),
      createRunId: () => 'nd-proxy-1',
    }) as (i: any, w: any, c?: any) => Promise<any>
    const out = await wrapped(proxyInputs, reactive({ expr: '1+1' }), {})
    expect(out).toEqual({ MERGED: [1, 2, 3] })
    expect(cloned.inputs).toEqual({ IN: [[1, 2], [3]] })
    expect('keepUndef' in cloned.inputs).toBe(true)
    expect(cloned.widgetValues).toEqual({ expr: '1+1' })
  })

  it('取消：signal abort 时发出带同一 runId 的 cancel，并以 AbortError 收尾', async () => {
    const ac = new AbortController()
    let sawRunId = ''
    const never = new Promise<NodeDelegateResult>(() => { /* 受控进程先不返回 */ })
    const run = vi.fn((req: NodeDelegateRequest) => {
      sawRunId = req.runId
      return never
    })
    const cancel = vi.fn()
    const wrapped = wrapExecutorWithDelegate('合并', NODE_EXECUTORS['合并'], {
      enabled: true,
      nodeType: '合并',
      run,
      cancel,
      createRunId: () => 'nd-cancel-1',
    }) as (i: any, w: any, c?: any) => Promise<any>
    const p = wrapped({ IN: [1] }, {}, { signal: ac.signal })
    await Promise.resolve()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(sawRunId).toBe('nd-cancel-1')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledWith('nd-cancel-1')
  })

  it('runId 每次运行唯一生成', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createDelegateRunId()))
    expect(ids.size).toBe(50)
  })

  it('委托返回错误：按 name + message 还原 Error 并保留 reason/port', async () => {
    const run = vi.fn(async (): Promise<NodeDelegateResult> => ({
      ok: false,
      logs: [],
      error: { name: 'RangeError', message: '[合并] 输入数 10001 超过 Houdini 上限 9999', reason: 'too-many-inputs', port: 'IN' },
    }))
    const wrapped = wrapExecutorWithDelegate('合并', NODE_EXECUTORS['合并'], {
      enabled: true,
      nodeType: '合并',
      run,
      cancel: vi.fn(),
    }) as (i: any, w: any, c?: any) => Promise<any>
    await expect(wrapped({ IN: [] }, {}, {})).rejects.toMatchObject({
      name: 'RangeError',
      message: '[合并] 输入数 10001 超过 Houdini 上限 9999',
      reason: 'too-many-inputs',
      port: 'IN',
    })
  })
})

describe('单节点执行委托 · 对照开关（同一进程两次运行）', () => {
  function graph() {
    return {
      nodes: [
        rnode('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }),
        rnode('merge', '合并'),
      ],
      edges: [redge('src', 'merge', 'ARRAY', 'IN')],
    }
  }

  it('同输入：一次委托、一次不委托，逐节点 outputs 严格一致；未命中节点照旧本地解析', async () => {
    expect(NODE_DELEGATE_TARGET_TYPE).toBe('合并')
    const { nodes, edges } = graph()
    const transport = makeLocalTransport()

    const delegated = await executeGraph(nodes, edges, { nodeDelegate: delegateOf(transport, true) })
    expect(transport.run).toHaveBeenCalledTimes(1)
    expect(transport.calls[0]).toMatchObject({ nodeType: '合并' })
    expect(transport.calls[0].inputs).toEqual({ IN: ['1', '2', '3'] })

    const local = await executeGraph(nodes, edges, { nodeDelegate: delegateOf(transport, false) })
    expect(transport.run).toHaveBeenCalledTimes(1) // 第二次没有走委托

    expect(delegated.errors).toEqual([])
    expect(local.errors).toEqual([])
    expect(delegated.order).toEqual(['src', 'merge'])
    expect(local.order).toEqual(delegated.order)
    // 逐节点 outputs 严格一致（含键序中的 undefined 语义）
    expect([...delegated.results.keys()]).toEqual([...local.results.keys()])
    for (const id of delegated.results.keys()) {
      expect(delegated.results.get(id)).toStrictEqual(local.results.get(id))
    }
    expect(delegated.results.get('merge')).toStrictEqual({ MERGED: ['1', '2', '3'] })
    expect(delegated.results.get('src')).toStrictEqual({ ARRAY: ['1', '2', '3'], OUTPUT: ['1', '2', '3'], COUNT: 3 })
    // logs 比消息文本（忽略耗时数字）
    expect(normalizeLogs(delegated.logs)).toEqual(normalizeLogs(local.logs))
    expect(delegated.logs.some((l) => l.includes('[ArraySrc] 生成 3 个元素'))).toBe(true)
  })

  it('未命中节点回落到原来的解析结果：节点包注册表优先于内置执行器表', async () => {
    const transport = makeLocalTransport()
    mocks.packageExecutors = { 分裂: () => ({ OUT1: 'pkg-split', OUT2: undefined, OUT3: undefined }) }
    const out = await executeGraph([rnode('s', '分裂')], [], { nodeDelegate: delegateOf(transport, true) })
    expect(transport.run).not.toHaveBeenCalled()
    expect(out.results.get('s')).toStrictEqual({ OUT1: 'pkg-split', OUT2: undefined, OUT3: undefined })
  })

  it('委托路径与本地路径的 errors 口径一致（kind + message，不比堆栈）', async () => {
    const big = Array.from({ length: 10001 }, (_, i) => String(i)).join(',')
    const nodes = [
      rnode('src', 'ArraySrc', { widgetValues: { value: big } }),
      rnode('merge', '合并'),
    ]
    const edges = [redge('src', 'merge', 'ARRAY', 'IN')]
    const transport = makeLocalTransport()
    const delegated = await executeGraph(nodes, edges, { nodeDelegate: delegateOf(transport, true) })
    const local = await executeGraph(nodes, edges, { nodeDelegate: delegateOf(transport, false) })
    expect(transport.run).toHaveBeenCalledTimes(1)
    const pick = (res: typeof delegated) => res.errors.map((e: any) => ({ nodeId: e.nodeId, nodeType: e.nodeType, errorKind: e.errorKind, error: e.error }))
    expect(pick(delegated)).toEqual(pick(local))
    expect(delegated.errors).toHaveLength(1)
    expect(delegated.errors[0].error).toContain('超过 Houdini 上限 9999')
    expect(normalizeLogs(delegated.logs)).toEqual(normalizeLogs(local.logs))
  })

  it('执行中取消：cancel 带 runId、engine 记「已被用户停止」且不记 errors', async () => {
    const ac = new AbortController()
    const cancel = vi.fn()
    const never = new Promise<NodeDelegateResult>(() => { /* 挂住直到 signal 取消 */ })
    const run = vi.fn((_req: NodeDelegateRequest) => never)
    const nodes = [rnode('src', 'ArraySrc', { widgetValues: { value: '1,2' } }), rnode('merge', '合并')]
    const edges = [redge('src', 'merge', 'ARRAY', 'IN')]
    const p = executeGraph(nodes, edges, {
      signal: ac.signal,
      nodeDelegate: { enabled: true, nodeType: '合并', run, cancel, createRunId: () => 'nd-abort-1' },
    })
    // 等到委托真的发出去再点取消
    for (let i = 0; i < 50 && run.mock.calls.length === 0; i++) await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(1)
    ac.abort()
    const out = await p
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalledWith('nd-abort-1')
    expect(out.errors).toEqual([])
    expect(out.logs.some((l) => l.includes('已被用户停止'))).toBe(true)
    expect(out.results.get('merge')).toEqual({})
  })
})

describe('画布侧委托开关解析（开关读在解析处，同进程可切换）', () => {
  function scope(lsValue: string | null) {
    const run = vi.fn(async () => ({ ok: true as const, outputs: {}, logs: [] }))
    const cancel = vi.fn()
    const store: Record<string, string> = lsValue == null ? {} : { [NODE_DELEGATE_TOGGLE_STORAGE_KEY]: lsValue }
    return {
      scope: {
        electron: { nodeDelegate: { run, cancel } },
        localStorage: { getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = v } },
      },
      run,
      cancel,
      store,
    }
  }

  it('没有 Electron 委托桥 → 不启用（浏览器原地执行不变）', () => {
    expect(resolveCanvasNodeDelegate({})).toBeUndefined()
    expect(resolveCanvasNodeDelegate({ electron: {} })).toBeUndefined()
  })

  it('有桥默认开启；localStorage 写 0/false/off 时关闭；通过 run/cancel 透传', () => {
    const on = scope(null)
    const opt = resolveCanvasNodeDelegate(on.scope)!
    expect(opt.enabled).toBe(true)
    expect(opt.nodeType).toBe('合并')
    void opt.run({ runId: 'r1', nodeType: '合并', inputs: {}, widgetValues: {} })
    opt.cancel?.('r1')
    expect(on.run).toHaveBeenCalledTimes(1)
    expect(on.cancel).toHaveBeenCalledWith('r1')

    const off = scope('0')
    const optOff = resolveCanvasNodeDelegate(off.scope)!
    expect(optOff.enabled).toBe(false)
    expect(scope('false').scope && resolveCanvasNodeDelegate(scope('false').scope)!.enabled).toBe(false)
    expect(resolveCanvasNodeDelegate(scope('off').scope)!.enabled).toBe(false)
  })

  it('同一进程内切换 localStorage 后重新解析 → 开关随之改变', () => {
    const s = scope('1')
    expect(resolveCanvasNodeDelegate(s.scope)!.enabled).toBe(true)
    s.store[NODE_DELEGATE_TOGGLE_STORAGE_KEY] = '0'
    expect(resolveCanvasNodeDelegate(s.scope)!.enabled).toBe(false)
    s.store[NODE_DELEGATE_TOGGLE_STORAGE_KEY] = '1'
    expect(resolveCanvasNodeDelegate(s.scope)!.enabled).toBe(true)
  })

  it('IPC 通道命名固定为 node-delegate:run / node-delegate:cancel', () => {
    expect(NODE_DELEGATE_IPC).toEqual({ run: 'node-delegate:run', cancel: 'node-delegate:cancel' })
  })
})
