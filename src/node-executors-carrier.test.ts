// @ts-nocheck
/**
 * P5 · 真实节点 cook 连通：几何源 → 属性读，验 aziya.geo.v1 四层载体与读写
 * 唯一 cook 入口 executeGraph；不注入桩执行器，走 NODE_EXECUTORS 真解析。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))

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

import { nodeDefs } from './core-nodes.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { executeGraph } from './core-execution-engine.ts'
import { isDataCarrier, readAttribute } from './core-data-carrier.ts'

const GEO_DEF = nodeDefs['几何源'] as Record<string, any>

function rnode(id: string, nodeType: string, widgetValues: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues } }
}
function redge(source: string, target: string, sh = 'GEO', th = 'IN') {
  return { id: `${source}->${target}`, source, target, sourceHandle: sh, targetHandle: th }
}
function cook(nodes: unknown[], edges: unknown[]) {
  return executeGraph(nodes, edges, { cache: false })
}

beforeEach(() => {
  mocks.defs = { 几何源: GEO_DEF }
})

describe('P5 · 真 cook 连通：几何源 → 属性读', () => {
  it('C1 几何源产出四层齐备载体，属性读经真边读到真实 P 值', async () => {
    expect(typeof NODE_EXECUTORS['几何源']).toBe('function')
    expect(typeof NODE_EXECUTORS['属性读']).toBe('function')
    const r = await cook(
      [rnode('s', '几何源'), rnode('r', '属性读', { name: 'P', level: 'point', element: 1 })],
      [redge('s', 'r')],
    )
    expect(r.errors).toEqual([])
    expect(r.order).toEqual(['s', 'r'])
    const ns = r.results.get('s')
    const c = ns.__carrier__
    expect(isDataCarrier(c)).toBe(true)
    expect(Object.keys(c.levels).sort()).toEqual(['detail', 'point', 'primitive', 'vertex'])
    expect(Object.keys(c.levels.detail)).toContain('0')
    expect(Object.keys(c.levels.primitive).length).toBeGreaterThan(0)
    expect(Object.keys(c.levels.point).length).toBeGreaterThan(0)
    expect(Object.keys(c.levels.vertex).length).toBeGreaterThan(0)
    expect(c.topology?.vertexPoint).toBeDefined()
    expect(c.topology?.vertexPrim).toBeDefined()
    expect(readAttribute(c, 'point', 1, 'P')).toEqual({ value: [1, 0, 0], foundAt: 'point' })
    expect(r.results.get('r')).toMatchObject({ VALUE: [1, 0, 0], FOUND: 'point' })
  })

  it('C2 细盖粗回退：vertex 起点经 topology 回退到 point/primitive/detail，缺失不猜默认', async () => {
    const r = await cook(
      [
        rnode('s', '几何源', {
          points: '[[0,0,0],[2,0,0],[0,2,0],[2,2,0]]',
          faces: '[[0,1,2],[1,3,2]]',
          detail: '{"instance":"p5-detail"}',
        }),
        rnode('cd', '属性读', { name: 'Cd', level: 'vertex', element: 2 }),
        rnode('nm', '属性读', { name: 'name', level: 'vertex', element: 3 }),
        rnode('inst', '属性读', { name: 'instance', level: 'point', element: 0 }),
        rnode('miss', '属性读', { name: '__no_such_attr__', level: 'vertex', element: 0 }),
      ],
      [redge('s', 'cd'), redge('s', 'nm'), redge('s', 'inst'), redge('s', 'miss')],
    )
    expect(r.errors).toEqual([])
    const c = r.results.get('s').__carrier__
    expect(readAttribute(c, 'vertex', 2, 'Cd').foundAt).toBe('point')
    expect(r.results.get('cd').FOUND).toBe('point')
    expect(Array.isArray(r.results.get('cd').VALUE)).toBe(true)
    expect(r.results.get('cd').VALUE).toEqual(readAttribute(c, 'vertex', 2, 'Cd').value)
    expect(r.results.get('nm').FOUND).toBe('primitive')
    expect(r.results.get('nm').VALUE).toBe(readAttribute(c, 'primitive', 1, 'name').value)
    expect(r.results.get('inst')).toMatchObject({ VALUE: 'p5-detail', FOUND: 'detail' })
    expect(r.results.get('miss')).toMatchObject({ VALUE: undefined, FOUND: null })
  })

  it('C3 属性读经 __carrierWrites__ 写回，P2 单点 writeAttribute 生效且不污染上游', async () => {
    const w = [0.1, 0.2, 0.3]
    const r = await cook(
      [
        rnode('s', '几何源'),
        rnode('r', '属性读', {
          name: 'Cd', level: 'point', element: 0,
          writeName: 'Cd', writeValue: w, writeLevel: 'vertex', writeElement: 0,
        }),
      ],
      [redge('s', 'r')],
    )
    expect(r.errors).toEqual([])
    const ns = r.results.get('s')
    const nr = r.results.get('r')
    expect(nr.VALUE).toEqual(readAttribute(ns.__carrier__, 'point', 0, 'Cd').value)
    expect(nr.FOUND).toBe('point')
    expect(Object.keys(nr)).toEqual(['VALUE', 'FOUND'])
    expect(Object.getOwnPropertyDescriptor(nr, '__carrier__')?.enumerable).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(nr, '__carrierWrites__')).toBe(false)
    expect(isDataCarrier(nr.__carrier__)).toBe(true)
    expect(readAttribute(nr.__carrier__, 'vertex', 0, 'Cd')).toEqual({ value: w, foundAt: 'vertex' })
    expect(readAttribute(ns.__carrier__, 'vertex', 0, 'Cd').foundAt).toBe('point')
    expect(nr.__carrier__).not.toBe(ns.__carrier__)
  })

  it('C4 多节点链路：几何源 → 合并 → 属性读，载体经真边继续可读', async () => {
    const r = await cook(
      [
        rnode('s', '几何源', { detail: '{"instance":"chain"}' }),
        rnode('m', '合并'),
        rnode('r', '属性读', { name: 'instance', level: 'vertex', element: 0 }),
      ],
      [redge('s', 'm', 'GEO', 'IN'), redge('m', 'r', 'MERGED', 'IN')],
    )
    expect(r.errors).toEqual([])
    expect(r.order).toEqual(['s', 'm', 'r'])
    expect(isDataCarrier(r.results.get('m').__carrier__)).toBe(true)
    expect(r.results.get('r')).toMatchObject({ VALUE: 'chain', FOUND: 'detail' })
  })
})

describe('P5 · 无载体老输入与既有无改节点不回退', () => {
  it('L1 属性读吃老标量输入：安全返回未找到，不造载体不残留写指令', async () => {
    const r = await cook(
      [rnode('r', '属性读', { name: 'P', level: 'point', element: 0, writeName: 'P', writeValue: 1 })],
      [],
    )
    expect(r.errors).toEqual([])
    expect(r.results.get('r')).toEqual({ VALUE: undefined, FOUND: null })
    expect(r.results.get('r').__carrier__).toBeUndefined()
  })

  it('L2 几何源非法参数回退默认四层载体', async () => {
    const r = await cook([rnode('s', '几何源', { points: 'not-json', faces: '{{{' })], [])
    expect(r.errors).toEqual([])
    const c = r.results.get('s').__carrier__
    expect(isDataCarrier(c)).toBe(true)
    expect(Object.keys(c.levels).sort()).toEqual(['detail', 'point', 'primitive', 'vertex'])
    expect(readAttribute(c, 'point', 0, 'P')).toEqual({ value: [0, 0, 0], foundAt: 'point' })
  })

  it('L3 既有无改节点（文本模板/JSON解析/合并/分裂/数值运算）老行为不变', async () => {
    const g1 = '{"points":[{"P":[0,0,0],"cd":1}],"primitives":[{"vertices":[0,1]}]}'
    const g2 = '{"points":[{"P":[1,0,0]}],"primitives":[{"vertices":[0,1]}]}'
    const r = await cook(
      [
        rnode('t1', '文本模板', { template: g1 }),
        rnode('j1', 'JSON解析'),
        rnode('t2', '文本模板', { template: g2 }),
        rnode('j2', 'JSON解析'),
        rnode('m', '合并'),
        rnode('arr', 'ArraySrc', { value: '[3,4]' }),
        rnode('sp', '分裂'),
        rnode('calc', '数值运算', { expr: 'a + b * 2' }),
      ],
      [
        redge('t1', 'j1', 'TEXT', 'data'),
        redge('t2', 'j2', 'TEXT', 'data'),
        redge('j1', 'm', 'RESULT', 'IN'),
        redge('j2', 'm', 'RESULT', 'IN'),
        redge('arr', 'sp', 'ARRAY', 'IN'),
        redge('sp', 'calc', 'OUT1', 'a'),
        redge('sp', 'calc', 'OUT2', 'b'),
      ],
    )
    expect(r.errors).toEqual([])
    const merged = r.results.get('m').MERGED
    expect(merged.points.map((p) => p.P)).toEqual([[0, 0, 0], [1, 0, 0]])
    expect(merged.points.map((p) => p.cd)).toEqual([1, 0])
    expect(merged.primitives.map((p) => p.vertices)).toEqual([[0, 1], [1, 2]])
    expect(r.results.get('m').__carrier__).toBeUndefined()
    expect(r.results.get('sp')).toEqual({ OUT1: 3, OUT2: 4, OUT3: undefined })
    expect(r.results.get('calc').RESULT).toBe(11)
  })
})
