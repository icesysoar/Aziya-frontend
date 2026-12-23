// @ts-nocheck
// C3 · 载体跨子图与端口粒度下推等价性（真 executeGraph / cache:false / 真边）
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ defs: {} as Record<string, unknown> }))
vi.mock('./node-registry.ts', () => ({
  getNodeDef: (t: string) => mocks.defs[t] ?? null,
  getAvailability: async () => ({ declared: false, available: true }),
}))
vi.mock('./node-package-registry.ts', () => ({
  nodeRegistry: { getNodeExecutor: () => null },
}))
vi.mock('./core-engine-network.ts', () => ({
  streamLlm: vi.fn(),
  abortOnError: () => {},
}))
vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph, carrierOfInputs } from './core-execution-engine.ts'
import { projectNodeInputs } from './node-port-attributes.ts'
import { isDataCarrier, readAttribute } from './core-data-carrier.ts'

function rnode(id: string, nodeType: string, widgetValues: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return { id, type: nodeType, position: { x: 0, y: 0 }, data: { nodeType, widgetValues, ...extra } }
}
function redge(source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') {
  return { id: `${source}->${target}:${targetHandle}`, source, target, sourceHandle, targetHandle }
}
function shellPort(id: string, nodeId: string, handle: string) {
  return { id, from: { nodeId, handle } }
}
function container(id: string, subgraph: Record<string, unknown>) {
  return rnode(id, 'container', {}, { label: id, subgraph })
}
function chain(id: string, steps: unknown[]) {
  return rnode(id, '属性原语链', { pipeline: steps })
}
function cook(nodes: unknown[], edges: unknown[], opts: Record<string, unknown> = {}) {
  return executeGraph(nodes, edges, { cache: false, ...opts })
}
function snapshot(res: any, nodeId: string, outKey = 'OUT') {
  const r = res.results.get(nodeId)
  return {
    carrier: r.__carrier__ ? JSON.stringify(r.__carrier__) : null,
    isCarrier: isDataCarrier(r.__carrier__),
    visible: JSON.stringify(r[outKey]),
    ownNames: Object.getOwnPropertyNames(r),
  }
}

const STEPS_A = [
  { op: 'create', params: { level: 'point', element: 0, name: 'weight', type: 'float', value: 2 } },
  { op: 'set', params: { level: 'point', element: 0, name: 'weight', value: 7.5 } },
  { op: 'cast', params: { level: 'point', element: 0, name: 'weight', type: 'string' } },
  { op: 'rename', params: { level: 'point', element: 0, oldName: 'weight', newName: 'mass' } },
]
const STEPS_B = [
  { op: 'create', params: { level: 'detail', element: 0, name: 'seed', type: 'string', value: '0' } },
  { op: 'set', params: { level: 'detail', element: 0, name: 'seed', value: '42' } },
  { op: 'cast', params: { level: 'detail', element: 0, name: 'seed', type: 'int' } },
  { op: 'rename', params: { level: 'detail', element: 0, oldName: 'seed', newName: 'serial' } },
]
const STEPS_C = [
  { op: 'create', params: { level: 'vertex', element: 0, name: 'uv2', type: 'vector2', value: [0.5, 0.5] } },
  { op: 'set', params: { level: 'vertex', element: 0, name: 'uv2', value: [1.5, 2.5] } },
  { op: 'cast', params: { level: 'vertex', element: 0, name: 'uv2', type: 'string' } },
  { op: 'rename', params: { level: 'vertex', element: 0, oldName: 'uv2', newName: 'tag' } },
]
const CASES = [
  { name: 'E1 point 层 create→set→cast→rename', steps: STEPS_A, level: 'point', element: 0, attrName: 'mass', value: '7.5' },
  { name: 'E2 detail 层 create→set→cast→rename', steps: STEPS_B, level: 'detail', element: 0, attrName: 'serial', value: 42 },
  { name: 'E3 vertex 层 create→set→cast→rename', steps: STEPS_C, level: 'vertex', element: 0, attrName: 'tag', value: '[1.5,2.5]' },
]

beforeEach(() => {
  mocks.defs = {}
})

describe('C3-A · N 段链 vs 拆 N 节点（真 executeGraph / 真边）', () => {
  for (const c of CASES) {
    it(`${c.name}：单颗链与 N 颗逐段链最终 carrier 与可见输出 100% 一致`, async () => {
      const a = await cook(
        [rnode('src', '几何源'), chain('whole', c.steps)],
        [redge('src', 'whole')],
      )
      const bNodes = [rnode('src', '几何源')]
      const bEdges = []
      c.steps.forEach((s, i) => {
        const id = `seg${i + 1}`
        bNodes.push(chain(id, [s]))
        bEdges.push(redge(i === 0 ? 'src' : `seg${i}`, id))
      })
      const b = await cook(bNodes, bEdges)
      expect(a.errors).toEqual([])
      expect(b.errors).toEqual([])
      expect(snapshot(a, 'whole')).toEqual(snapshot(b, `seg${c.steps.length}`))
      expect(readAttribute(a.results.get('whole').__carrier__, c.level, c.element, c.attrName)).toEqual({
        value: c.value, foundAt: c.level,
      })
      expect(readAttribute(b.results.get(`seg${c.steps.length}`).__carrier__, c.level, c.element, c.attrName)).toEqual({
        value: c.value, foundAt: c.level,
      })
    })
  }
})

describe('C3-B · 载体跨子图与端口粒度下推', () => {
  it('S1 载体进子图→内部读/改→出子图：外壳非枚举 __carrier__ 带出内部改动', async () => {
    const sub = {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', 'n1', 'OUT')],
      nodes: [chain('n1', STEPS_A)],
      links: [],
    }
    const res = await cook(
      [rnode('src', '几何源'), container('box', sub), rnode('r', '属性读', { level: 'point', element: 0, name: 'mass' })],
      [redge('src', 'box'), redge('box', 'r')],
    )
    expect(res.errors).toEqual([])
    const box = res.results.get('box')
    expect(Object.getOwnPropertyNames(box)).toEqual(['OUT', '__carrier__'])
    expect(Object.getOwnPropertyDescriptor(box, '__carrier__').enumerable).toBe(false)
    expect(isDataCarrier(box.__carrier__)).toBe(true)
    expect(readAttribute(box.__carrier__, 'point', 0, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
    expect(JSON.stringify(box.OUT)).toBe(JSON.stringify(box.__carrier__))
    expect(res.results.get('r').VALUE).toBe('7.5')
  })

  it('S2 多层嵌套子图：两层容器均保住载体与内部改动', async () => {
    const innerBox = container('boxB', {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', 'n1', 'OUT')],
      nodes: [chain('n1', STEPS_A)],
      links: [],
    })
    const outerBox = container('boxA', {
      inputs: [shellPort('IN', 'boxB', 'IN')],
      outputs: [shellPort('OUT', 'boxB', 'OUT')],
      nodes: [innerBox],
      links: [],
    })
    const done = new Map<string, any>()
    const res = await cook(
      [rnode('src', '几何源'), outerBox, rnode('r', '属性读', { level: 'point', element: 0, name: 'mass' })],
      [redge('src', 'boxA'), redge('boxA', 'r')],
      { onNodeDone: (id: string, _t: string, out: any) => done.set(id, out) },
    )
    expect(res.errors).toEqual([])
    for (const id of ['boxB', 'boxA']) {
      const r = done.get(id)
      expect(isDataCarrier(r.__carrier__)).toBe(true)
      expect(readAttribute(r.__carrier__, 'point', 0, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
      expect(JSON.stringify(r.OUT)).toBe(JSON.stringify(r.__carrier__))
    }
    expect(res.results.get('r').VALUE).toBe('7.5')
  })

  it('S3 端口属性投影下载体不丢：投影不删载体输入、不塞老输入键、非枚举视图保留', async () => {
    mocks.defs['几何源'] = { port_attributes: { OUT: { instance: 'STRING', tag: 'STRING' } } }
    mocks.defs['container'] = { input_attributes: { IN: ['instance'] } }
    const sub = {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', 'n1', 'OUT')],
      nodes: [chain('n1', STEPS_A)],
      links: [],
    }
    const res = await cook(
      [rnode('src', '几何源'), container('box', sub), rnode('r', '属性读', { level: 'point', element: 0, name: 'mass' })],
      [redge('src', 'box'), redge('box', 'r')],
    )
    expect(res.errors).toEqual([])
    expect(readAttribute(res.results.get('box').__carrier__, 'point', 0, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
    expect(res.results.get('r').VALUE).toBe('7.5')

    const c = res.results.get('src').OUT
    const inp = { IN: c }
    Object.defineProperty(inp, '__carrier__', { value: carrierOfInputs(inp), enumerable: false, configurable: true })
    const p = projectNodeInputs(inp, rnode('x', 'container'), [redge('src', 'x')], {
      nodeMap: new Map([['src', rnode('src', '几何源')]]),
      getDef: (t: string) => mocks.defs[t] ?? null,
    })
    expect(p.errors).toEqual([])
    expect(Object.keys(p.inputs)).toEqual(['IN'])
    expect(p.inputs.IN).toBe(c)
    expect(p.inputs.__carrier__).toEqual({ byPort: { IN: [c] }, carriers: [c] })
    expect(Object.getOwnPropertyDescriptor(p.inputs, '__carrier__').enumerable).toBe(false)
  })

  it('S4 跨子图 N 段链 vs 子图内拆 N 节点一致性', async () => {
    const subWhole = {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', 'n1', 'OUT')],
      nodes: [chain('n1', STEPS_A)],
      links: [],
    }
    const splitNodes = []
    const splitLinks = []
    STEPS_A.forEach((s, i) => {
      const id = `n${i + 1}`
      splitNodes.push(chain(id, [s]))
      if (i > 0) splitLinks.push({ id: `l${i}`, source: `n${i}`, target: id, sourceHandle: 'OUT', targetHandle: 'IN' })
    })
    const subSplit = {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', `n${STEPS_A.length}`, 'OUT')],
      nodes: splitNodes,
      links: splitLinks,
    }
    const a = await cook(
      [rnode('src', '几何源'), container('box', subWhole), rnode('r', '属性读', { level: 'point', element: 0, name: 'mass' })],
      [redge('src', 'box'), redge('box', 'r')],
    )
    const b = await cook(
      [rnode('src', '几何源'), container('box', subSplit), rnode('r', '属性读', { level: 'point', element: 0, name: 'mass' })],
      [redge('src', 'box'), redge('box', 'r')],
    )
    expect(a.errors).toEqual([])
    expect(b.errors).toEqual([])
    expect(snapshot(a, 'box')).toEqual(snapshot(b, 'box'))
    expect(snapshot(a, 'r', 'VALUE')).toEqual(snapshot(b, 'r', 'VALUE'))
    expect(a.results.get('r').VALUE).toBe('7.5')
    expect(readAttribute(a.results.get('box').__carrier__, 'point', 0, 'mass')).toEqual({ value: '7.5', foundAt: 'point' })
  })

  it('S5 多输入端口按 byPort 映射下推：两路载体不串线', async () => {
    const sub = {
      inputs: [shellPort('IN_A', 'na', 'IN'), shellPort('IN_B', 'nb', 'IN')],
      outputs: [shellPort('OUT_A', 'na', 'OUT'), shellPort('OUT_B', 'nb', 'OUT')],
      nodes: [
        chain('na', [{ op: 'set', params: { level: 'detail', element: 0, name: 'fromA', value: 'A' } }]),
        chain('nb', [{ op: 'set', params: { level: 'detail', element: 0, name: 'fromB', value: 'B' } }]),
      ],
      links: [],
    }
    const res = await cook(
      [
        rnode('srcA', '几何源', { detail: { instance: 'left' } }),
        rnode('srcB', '几何源', { detail: { instance: 'right' } }),
        container('box', sub),
      ],
      [redge('srcA', 'box', 'OUT', 'IN_A'), redge('srcB', 'box', 'OUT', 'IN_B')],
    )
    expect(res.errors).toEqual([])
    const box = res.results.get('box')
    expect(Object.getOwnPropertyNames(box)).toEqual(['OUT_A', 'OUT_B', '__carrier__'])
    expect(Object.getOwnPropertyDescriptor(box, '__carrier__').enumerable).toBe(false)
    expect(readAttribute(box.OUT_A, 'detail', 0, 'instance')).toEqual({ value: 'left', foundAt: 'detail' })
    expect(readAttribute(box.OUT_A, 'detail', 0, 'fromA')).toEqual({ value: 'A', foundAt: 'detail' })
    expect(readAttribute(box.OUT_B, 'detail', 0, 'instance')).toEqual({ value: 'right', foundAt: 'detail' })
    expect(readAttribute(box.OUT_B, 'detail', 0, 'fromB')).toEqual({ value: 'B', foundAt: 'detail' })
    expect(JSON.stringify(box.__carrier__)).toBe(JSON.stringify(box.OUT_A))
  })

  it('S6 无载体老输出逐字节不变：容器结果与投影输入输出键/JSON 均零变化', async () => {
    const seen: string[][] = []
    const sub = {
      inputs: [shellPort('IN', 'n1', 'IN')],
      outputs: [shellPort('OUT', 'n1', 'OUT')],
      nodes: [rnode('n1', 'legacy')],
      links: [],
    }
    const res = await cook(
      [rnode('src', 'legacy_src'), container('box', sub)],
      [redge('src', 'box')],
      {
        executors: {
          legacy_src: () => ({ OUT: { rows: 12 } }),
          legacy: (inputs: Record<string, unknown>) => {
            seen.push(Object.getOwnPropertyNames(inputs))
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(res.errors).toEqual([])
    expect(seen).toEqual([['IN']])
    expect(Object.getOwnPropertyNames(res.results.get('box'))).toEqual(['OUT'])
    expect(JSON.stringify(res.results.get('box'))).toBe('{"OUT":{"rows":12}}')
    expect(res.results.get('box').__carrier__).toBeUndefined()

    const defs = {
      up: { port_attributes: { OUT: { color: 'STRING', speed: 'NUMBER' } } },
      down: { input_attributes: { IN: ['color'] } },
    }
    const p = projectNodeInputs({ IN: { color: 'red', speed: 1 } }, rnode('x', 'down'), [redge('src', 'x')], {
      nodeMap: new Map([['src', rnode('src', 'up')]]),
      getDef: (t: string) => defs[t] ?? null,
    })
    expect(Object.getOwnPropertyNames(p.inputs)).toEqual(['IN'])
    expect(JSON.stringify(p.inputs)).toBe('{"IN":{"color":"red"}}')
  })
})
