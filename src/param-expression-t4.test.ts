import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  availability: {} as Record<string, unknown>,
  packageExecutors: {} as Record<string, unknown>,
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async (type: string) => mocks.availability[type] ?? { declared: false, available: true },
}))

vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: (type: string) => mocks.packageExecutors[type] ?? null },
}))

vi.mock('./node-executors.ts', () => ({
  NODE_EXECUTORS: {
    _passthrough: (inputs: Record<string, unknown>) => ({ OUTPUT: Object.values(inputs)[0] }),
  },
}))

vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: (errors: unknown[], throwOnError?: boolean) => {
    if (throwOnError && errors.length) throw new Error('throwOnError')
  },
}))

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'

function node(id: string, type: string, data: Record<string, unknown> = {}): { id: string; type: string; position: { x: number; y: number }; data: Record<string, any> } {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } as Record<string, any> }
}

function edge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle, targetHandle }
}

function defWith(options: Array<{ key: string; expression?: string }>) {
  const optional: Record<string, unknown> = {}
  for (const opt of options) {
    optional[opt.key] = ['FLOAT', { widget_type: 'float', default: 0, ...(opt.expression ? { expression: opt.expression } : {}) }]
  }
  return {
    name: 'param-expr',
    input_order: { required: [], optional: options.map((o) => o.key) },
    input: { required: {}, optional },
  }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T4 参数级表达式接入生产执行路径', () => {
  it('同节点参数表达式在真实运行生效：执行器收到 scale * 2 的结果', async () => {
    mocks.defs['expr.node'] = defWith([{ key: 'scale' }, { key: 'out', expression: 'scale * 2' }])
    const seen: Record<string, unknown>[] = []
    const executors = {
      'expr.node': async (_inputs: unknown, widgets: Record<string, unknown>) => {
        seen.push({ ...widgets })
        return { OUT: widgets.out }
      },
    }
    const instance = node('n1', 'expr.node', { widgetValues: { scale: 3, out: 0 } })
    const r = await executeGraph([instance], [], { executors })
    expect(r.errors).toEqual([])
    expect(seen).toEqual([{ scale: 3, out: 6 }])
    expect(r.results.get('n1')).toEqual({ OUT: 6 })
    expect(instance.data.widgetValues).toEqual({ scale: 3, out: 0 })
  })

  it('ch() 跨节点通道读取上游参数表达式的结果', async () => {
    mocks.defs['expr.src'] = defWith([{ key: 'base' }, { key: 'x', expression: 'base + 1' }])
    mocks.defs['expr.dst'] = defWith([{ key: 'out', expression: 'ch("a/x") * 2' }])
    const seen: Record<string, unknown>[] = []
    const executors = {
      'expr.src': async (_inputs: unknown, widgets: Record<string, unknown>) => { seen.push({ ...widgets }); return { X: widgets.x } },
      'expr.dst': async (_inputs: unknown, widgets: Record<string, unknown>) => { seen.push({ ...widgets }); return { OUT: widgets.out } },
    }
    const r = await executeGraph(
      [node('a', 'expr.src', { widgetValues: { base: 3, x: 0 } }), node('b', 'expr.dst', { widgetValues: { out: 0 } })],
      [edge('a', 'b', 'X', 'IN')],
      { executors },
    )
    expect(r.errors).toEqual([])
    expect(seen[0].x).toBe(4)
    expect(seen[1].out).toBe(8)
  })

  it('无 expression 元数据时原样透传，不做额外改写', async () => {
    mocks.defs['plain.node'] = defWith([{ key: 'scale' }, { key: 'out' }])
    const seen: Record<string, unknown>[] = []
    const executors = {
      'plain.node': async (_inputs: unknown, widgets: Record<string, unknown>) => {
        seen.push(widgets)
        return { OUT: widgets.out }
      },
    }
    const r = await executeGraph([node('p', 'plain.node', { widgetValues: { scale: 3, out: 0 } })], [], { executors })
    expect(r.errors).toEqual([])
    expect(seen[0]).toEqual({ scale: 3, out: 0 })
    expect(r.results.get('p')).toEqual({ OUT: 0 })
  })

  it('恶意表达式被拒并作为节点错误上报', async () => {
    mocks.defs['evil.node'] = defWith([{ key: 'out', expression: 'window' }])
    const executors = { 'evil.node': async () => ({ OUT: 1 }) }
    const r = await executeGraph([node('e', 'evil.node', { widgetValues: { out: 0 } })], [], { executors })
    expect(r.errors.length).toBe(1)
    expect(String(r.errors[0].error)).toContain('参数 out 表达式失败')
    expect(r.results.get('e')).toEqual({})
  })
})
