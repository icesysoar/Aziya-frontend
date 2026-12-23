// @ts-nocheck
// C2 · 单节点多原语链执行器：真 cook、逐条传递 carrier、失败即停定位、无 pipeline 不回退
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  defs: {} as Record<string, unknown>,
  primitiveCalls: [] as string[],
}))

vi.mock('./node-registry.ts', () => ({
  getNodeDef: (type: string) => mocks.defs[type] ?? null,
  getAvailability: async () => ({ declared: false, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
  fetchWithTimeout: vi.fn(),
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))
vi.mock('./core-data-carrier.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./core-data-carrier.ts')>()
  return {
    ...actual,
    applyPrimitive: (carrier: any, name: string, params: any) => {
      mocks.primitiveCalls.push(name)
      return actual.applyPrimitive(carrier, name, params)
    },
  }
})

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS, pipelineOrder, runPrimitiveChain } from './node-executors.ts'
import { executeGraph } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute } from './core-data-carrier.ts'

const GEO_DEF = nodeDefs['几何源'] as Record<string, any>

function rnode(id: string, nodeType: string, widgetValues: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues } }
}
function redge(source: string, target: string, sh = 'OUT', th = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle: sh, targetHandle: th }
}
function cook(nodes: unknown[], edges: unknown[]) {
  return executeGraph(nodes, edges, { cache: false })
}
function seedCarrier() {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: {
      detail: { 0: { instance: 'seed' } },
      point: { 0: { P: [0, 0, 0], Cd: [0, 0, 0] }, 1: { P: [1, 0, 0], Cd: [0, 0, 0] } },
    },
    topology: { vertexPoint: { 0: 0, 1: 1 }, vertexPrim: { 0: 0, 1: 0 } },
  }
}

beforeEach(() => {
  mocks.defs = { 几何源: GEO_DEF }
  mocks.primitiveCalls = []
})

describe('C2 · runPrimitiveChain 统一签名与失败定位', () => {
  it('R1 逐条传递上一条返回的 carrier，原输入载体不被污染', () => {
    const src = seedCarrier()
    const pipeline = [
      { op: 'create', params: { level: 'point', element: 1, name: 'weight', type: 'float', value: 2 } },
      { op: 'set', params: { level: 'point', element: 1, name: 'weight', value: 7.5 } },
      { op: 'cast', params: { level: 'point', element: 1, name: 'weight', type: 'string' } },
      { op: 'rename', params: { level: 'point', element: 1, oldName: 'weight', newName: 'mass' } },
      { op: 'delete', params: { level: 'point', element: 0, name: 'Cd' } },
    ]
    const out = runPrimitiveChain(src, pipeline)
    expect(mocks.primitiveCalls).toEqual(['create', 'set', 'cast', 'rename', 'delete'])
    expect(isDataCarrier(out)).toBe(true)
    expect(readAttribute(out, 'point', 1, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
    expect(readAttribute(out, 'point', 1, 'weight').foundAt).toBeNull()
    expect(readAttribute(out, 'point', 0, 'Cd').foundAt).toBeNull()
    expect(readAttribute(src, 'point', 0, 'Cd')).toEqual({ value: [0, 0, 0], foundAt: 'point' })
    expect(readAttribute(src, 'point', 1, 'mass').foundAt).toBeNull()
  })

  it('R2 第 N 条失败即停，错误信息带序号与名并保留原错误 cause/message', () => {
    const src = seedCarrier()
    let caught: any = null
    try {
      runPrimitiveChain(src, [
        { op: 'create', params: { level: 'point', element: 0, name: 'flag', type: 'int', value: 1 } },
        { op: 'cast', params: { level: 'point', element: 0, name: '__missing__', type: 'int' } },
        { op: 'set', params: { level: 'point', element: 0, name: 'never', value: 42 } },
      ])
    } catch (e) { caught = e }
    expect(caught).toBeInstanceOf(Error)
    expect(caught.message).toContain('第 2 条原语（cast）失败')
    expect(caught.message).toContain('cast: 属性「__missing__」不存在')
    expect(caught.cause).toBeInstanceOf(Error)
    expect(caught.cause.message).toContain('cast: 属性「__missing__」不存在')
    expect(mocks.primitiveCalls).toEqual(['create', 'cast'])
  })

  it('R3 校验失败也报 1 起原语序号与原语名，且不执行任何原语', () => {
    let caught: any = null
    try {
      runPrimitiveChain(seedCarrier(), [
        { op: 'set', params: { level: 'point', name: 'Cd', value: 1 } },
        { op: 'teleport', params: {} },
      ])
    } catch (e) { caught = e }
    expect(caught).toBeInstanceOf(Error)
    expect(caught.message).toContain('第 2 条原语（teleport）失败')
    expect(mocks.primitiveCalls).toEqual([])
  })

  it('R4 无 pipeline 时原样返回同一 carrier，不写任何属性', () => {
    const src = seedCarrier()
    expect(runPrimitiveChain(src, undefined)).toBe(src)
    expect(runPrimitiveChain(src, '')).toBe(src)
    expect(mocks.primitiveCalls).toEqual([])
  })
})

describe('C2 · 属性原语链执行器真 cook', () => {
  it('C1 ≥3 段链（create→set→cast→rename→delete）经真边产出最终载体并交给下游属性读', async () => {
    expect(typeof NODE_EXECUTORS['属性原语链']).toBe('function')
    const pipeline = [
      { op: 'create', params: { level: 'point', element: 1, name: 'weight', type: 'float', value: 2 } },
      { op: 'set', params: { level: 'point', element: 1, name: 'weight', value: 7.5 } },
      { op: 'cast', params: { level: 'point', element: 1, name: 'weight', type: 'string' } },
      { op: 'rename', params: { level: 'point', element: 1, oldName: 'weight', newName: 'mass' } },
      { op: 'delete', params: { level: 'point', element: 0, name: 'Cd' } },
    ]
    const r = await cook(
      [
        rnode('s', '几何源'),
        rnode('chain', '属性原语链', { pipeline }),
        rnode('read', '属性读', { name: 'mass', level: 'point', element: 1 }),
      ],
      [redge('s', 'chain', 'GEO', 'IN'), redge('chain', 'read', 'OUT', 'IN')],
    )
    expect(r.errors).toEqual([])
    expect(r.order).toEqual(['s', 'chain', 'read'])
    expect(mocks.primitiveCalls).toEqual(['create', 'set', 'cast', 'rename', 'delete'])
    const nchain = r.results.get('chain')
    expect(nchain.COUNT).toBe(5)
    expect(nchain.OUT).toBe(nchain.__carrier__)
    expect(Object.keys(nchain)).toEqual(['COUNT', 'OUT'])
    expect(Object.getOwnPropertyDescriptor(nchain, '__carrier__')?.enumerable).toBe(false)
    expect(isDataCarrier(nchain.__carrier__)).toBe(true)
    expect(readAttribute(nchain.__carrier__, 'point', 1, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
    expect(readAttribute(nchain.__carrier__, 'point', 0, 'Cd').foundAt).toBeNull()
    expect(readAttribute(r.results.get('s').__carrier__, 'point', 1, 'mass').foundAt).toBeNull()
    expect(readAttribute(r.results.get('s').__carrier__, 'point', 0, 'Cd')).toEqual({ value: [0, 0.2, 0.8], foundAt: 'point' })
    expect(r.results.get('read')).toMatchObject({ VALUE: '7.5', FOUND: 'point' })
  })

  it('C2 失败定位准确且后续原语与下游节点均未执行', async () => {
    const r = await cook(
      [
        rnode('s', '几何源'),
        rnode('chain', '属性原语链', {
          pipeline: [
            { op: 'create', params: { level: 'point', element: 0, name: 'flag', type: 'int', value: 1 } },
            { op: 'cast', params: { level: 'point', element: 0, name: '__missing__', type: 'int' } },
            { op: 'set', params: { level: 'point', element: 0, name: 'never_written', value: 42 } },
          ],
        }),
        rnode('down', '属性读', { name: 'flag', level: 'point', element: 0 }),
      ],
      [redge('s', 'chain', 'GEO', 'IN'), redge('chain', 'down', 'OUT', 'IN')],
    )
    expect(mocks.primitiveCalls).toEqual(['create', 'cast'])
    expect(r.errors.length).toBe(1)
    expect(r.errors[0].nodeId).toBe('chain')
    expect(r.errors[0].error).toContain('第 2 条原语（cast）失败')
    expect(r.errors[0].error).toContain('cast: 属性「__missing__」不存在')
    expect(r.results.get('chain')).toEqual({})
    expect(r.results.get('down')).toBeUndefined()
  })

  it('C3 规格字符串与 JSON 字符串同样可执行，端口拓扑不随 pipeline 变化', async () => {
    const r = await cook(
      [
        rnode('s', '几何源'),
        rnode('chain', '属性原语链', {
          pipeline: JSON.stringify([
            { op: 'set', params: { level: 'detail', element: 0, name: 'tag', value: 'json-chain' } },
            { op: 'cast', params: { level: 'detail', element: 0, name: 'tag', type: 'string' } },
          ]),
        }),
        rnode('read', '属性读', { name: 'tag', level: 'point', element: 0 }),
      ],
      [redge('s', 'chain', 'GEO', 'IN'), redge('chain', 'read', 'OUT', 'IN')],
    )
    expect(r.errors).toEqual([])
    expect(pipelineOrder(JSON.stringify([{ op: 'set', params: {} }, { op: 'cast', params: {} }]))).toEqual(['set', 'cast'])
    expect(r.results.get('chain').COUNT).toBe(2)
    expect(Object.keys(r.results.get('chain'))).toEqual(['COUNT', 'OUT'])
    expect(r.results.get('read')).toMatchObject({ VALUE: 'json-chain', FOUND: 'detail' })
  })
})

describe('C2 · 无 pipeline 老行为不回退', () => {
  it('L1 链执行器无 pipeline 时透传载体且计数 0，不调用任何原语', async () => {
    const r = await cook(
      [rnode('s', '几何源'), rnode('chain', '属性原语链')],
      [redge('s', 'chain', 'GEO', 'IN')],
    )
    expect(r.errors).toEqual([])
    expect(mocks.primitiveCalls).toEqual([])
    const nchain = r.results.get('chain')
    expect(nchain.COUNT).toBe(0)
    expect(isDataCarrier(nchain.__carrier__)).toBe(true)
    expect(readAttribute(nchain.__carrier__, 'point', 1, 'P')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
    expect(nchain.OUT).toBe(nchain.__carrier__)
    expect(nchain.__carrier__).toBe(r.results.get('s').__carrier__)
  })

  it('L2 既有几何源 → 属性读与无载体老节点 cook 逐例不变', async () => {
    const r = await cook(
      [
        rnode('s', '几何源', { detail: '{"instance":"legacy"}' }),
        rnode('read', '属性读', { name: 'instance', level: 'vertex', element: 0 }),
        rnode('t', '文本模板', { template: 'legacy-ok' }),
      ],
      [redge('s', 'read', 'GEO', 'IN')],
    )
    expect(r.errors).toEqual([])
    expect(r.results.get('read')).toMatchObject({ VALUE: 'legacy', FOUND: 'detail' })
    expect(r.results.get('t')).toEqual({ TEXT: 'legacy-ok' })
  })
})
