/**
 * E02 子图排错：缺必填口 / 类型不兼容 / 执行器抛错
 * 验收：三种失败都能从顶层 errors[0] 定位到子图外层节点、内部节点（id+type）、端口与原因。
 * 定位字段约定：
 *   - nodeId/nodeType  = 顶层图里失败的容器（画布据此给容器标红）
 *   - innerNodeId/innerNodeType = 子图里真正出错的节点
 *   - port = 内部出错端口（沿用引擎既有 errors[].port 契约）
 *   - reason = required-input-unwired / port-type-mismatch / executor-error
 *   - error = 人话消息（含子图名、内部节点、端口、原始错因）
 */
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

import { executeGraph } from './core-execution-engine.ts'

function node(id: string, type: string, data: Record<string, unknown> = {}) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } }
}

function container(id: string, label: string, subgraph: Record<string, unknown>) {
  return node(id, 'container', { label, subgraph })
}

function link(source: string, sourceHandle: string, target: string, targetHandle: string) {
  return { id: `l_${source}_${target}`, source, target, sourceHandle, targetHandle }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('E02 子图排错', () => {
  it('缺必填口：定位到内部节点 + 端口 + required-input-unwired，且执行器未被调用', async () => {
    mocks.defs['inner.clean'] = {
      input: { required: { TEXT: ['STRING', { widget_type: 'none' }] } },
      input_port_types: { TEXT: 'STRING' },
      output_name: ['OUT'],
      output_port_types: { OUT: 'STRING' },
    }
    const cleanExec = vi.fn(async () => ({ OUT: 'should-not-run' }))
    const outer = container('box-required', '清洗盒子', {
      inputs: [],
      outputs: [],
      nodes: [node('n_clean', 'inner.clean')],
      links: [],
    })
    const r = await executeGraph([outer], [], { executors: { 'inner.clean': cleanExec } })
    expect(cleanExec).not.toHaveBeenCalled()
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({
      nodeId: 'box-required',
      nodeType: 'container',
      reason: 'required-input-unwired',
      port: 'TEXT',
      innerNodeId: 'n_clean',
      innerNodeType: 'inner.clean',
    })
    const msg = String(r.errors[0].error)
    expect(msg).toContain('子图「清洗盒子」')
    expect(msg).toContain('inner.clean')
    expect(msg).toContain('n_clean')
    expect(msg).toContain('TEXT')
    expect(msg).toContain('缺少必填输入端口')
  })

  it('类型不兼容：内部连线 DATA → INT 在开跑前被拒并定位到目标节点/端口/原因', async () => {
    mocks.defs['inner.src'] = {
      input: {},
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    mocks.defs['inner.sink-int'] = {
      input: { required: { IN: ['INT', { widget_type: 'none' }] } },
      input_port_types: { IN: 'INT' },
      output_name: ['OUT'],
      output_port_types: { OUT: 'INT' },
    }
    const srcExec = vi.fn(async () => ({ OUT: 'payload' }))
    const sinkExec = vi.fn(async () => ({ OUT: 1 }))
    const outer = container('box-type', '类型盒子', {
      inputs: [],
      outputs: [],
      nodes: [node('n_src', 'inner.src'), node('n_sink', 'inner.sink-int')],
      links: [link('n_src', 'type:OUT:DATA', 'n_sink', 'type:IN:INT')],
    })
    const r = await executeGraph([outer], [], {
      executors: { 'inner.src': srcExec, 'inner.sink-int': sinkExec },
    })
    expect(srcExec).not.toHaveBeenCalled()
    expect(sinkExec).not.toHaveBeenCalled()
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({
      nodeId: 'box-type',
      nodeType: 'container',
      reason: 'port-type-mismatch',
      port: 'IN',
      innerNodeId: 'n_sink',
      innerNodeType: 'inner.sink-int',
    })
    const msg = String(r.errors[0].error)
    expect(msg).toContain('子图「类型盒子」')
    expect(msg).toContain('端口类型不匹配: DATA → INT')
    expect(msg).toContain('n_sink')
    expect(msg).toContain('IN')
    expect(msg).toContain('n_src')
    expect(msg).toContain('OUT')
  })

  it('类型兼容正例：同型 DATA → DATA 正常执行，不被前检误伤', async () => {
    mocks.defs['inner.src'] = {
      input: {},
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    mocks.defs['inner.sink-data'] = {
      input: { required: { IN: ['DATA', { widget_type: 'none' }] } },
      input_port_types: { IN: 'DATA' },
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    const srcExec = vi.fn(async () => ({ OUT: 'payload' }))
    const sinkExec = vi.fn(async (inputs: Record<string, unknown>) => ({ OUT: inputs.IN }))
    const outer = container('box-ok', '兼容盒子', {
      inputs: [],
      outputs: [{ id: 'RESULT', name: 'RESULT', type: 'DATA', from: { kind: 'port', nodeId: 'n_sink', handle: 'type:OUT:DATA' } }],
      nodes: [node('n_src', 'inner.src'), node('n_sink', 'inner.sink-data')],
      links: [link('n_src', 'type:OUT:DATA', 'n_sink', 'type:IN:DATA')],
    })
    const r = await executeGraph([outer], [], {
      executors: { 'inner.src': srcExec, 'inner.sink-data': sinkExec },
    })
    expect(r.errors).toEqual([])
    expect(srcExec).toHaveBeenCalledTimes(1)
    expect(sinkExec).toHaveBeenCalledTimes(1)
    expect(r.results.get('box-ok')).toEqual({ RESULT: 'payload' })
  })

  it('执行器抛错：定位到内部节点 + 端口 + executor-error，原始错因保留', async () => {
    mocks.defs['inner.src'] = {
      input: {},
      output_name: ['OUT'],
      output_port_types: { OUT: 'STRING' },
    }
    mocks.defs['inner.boom'] = {
      input: { optional: { IN: ['STRING', { widget_type: 'none' }] } },
      input_port_types: { IN: 'STRING' },
      output_name: ['OUT'],
      output_port_types: { OUT: 'STRING' },
    }
    const srcExec = vi.fn(async () => ({ OUT: 'x' }))
    const boomExec = vi.fn(async () => {
      throw new Error('boom 爆炸')
    })
    const outer = container('box-throw', '爆炸盒子', {
      inputs: [],
      outputs: [],
      nodes: [node('n_src', 'inner.src'), node('n_boom', 'inner.boom')],
      links: [link('n_src', 'type:OUT:STRING', 'n_boom', 'type:IN:STRING')],
    })
    const r = await executeGraph([outer], [], {
      executors: { 'inner.src': srcExec, 'inner.boom': boomExec },
    })
    expect(boomExec).toHaveBeenCalledTimes(1)
    expect(r.errors).toHaveLength(1)
    expect(r.errors[0]).toMatchObject({
      nodeId: 'box-throw',
      nodeType: 'container',
      reason: 'executor-error',
      port: 'IN',
      innerNodeId: 'n_boom',
      innerNodeType: 'inner.boom',
    })
    const msg = String(r.errors[0].error)
    expect(msg).toContain('子图「爆炸盒子」')
    expect(msg).toContain('inner.boom')
    expect(msg).toContain('n_boom')
    expect(msg).toContain('IN')
    expect(msg).toContain('boom 爆炸')
    expect(typeof (r.errors[0] as Record<string, unknown>).errorKind).toBe('string')
  })
})
