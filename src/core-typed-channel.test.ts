// @ts-nocheck
/**
 * core-typed-channel.test.ts — T09 子项2：TypedCarrier 默认数据通道（转正）。
 * 节点执行出入参处默认挂 TypedCarrier（四域）：端口声明类型命中已登记 Schema 时，
 * 默认通道在出入参上挂载体视图（非枚举）；裸值兼容层保留不删 —— 旧消费方拿到的
 * 可枚举键集合与值形状逐字节不变。执行引擎的拓扑/缓存/bypass/冻结/halt 一律不碰。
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

vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({
  kindOfError: () => ({ errorKind: 'unknown' }),
}))

import { executeGraph } from './core-execution-engine.ts'
import { getSchema } from './core-schema-registry.ts'
import './core-schema-aggregate.ts'
import { isDataCarrier } from './core-data-carrier.ts'
import {
  TYPED_CHANNEL_KEY,
  attachTypedChannelToInputs,
  attachTypedChannelToOutputs,
  domainOfSchemaRef,
  readTypedChannel,
  wrapTypedChannelValue,
} from './core-typed-channel.ts'

const CHAT_MSG = { id: 'm1', sessionId: 's1', createdAt: 1 }
const IMAGEGEN = { prompt: 'p', model: 'm', seed: 7, filename: 'f.png', created_at: new Date(0).toISOString() }

function node(id: string, type: string) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} } }
}

function edge(source: string, target: string) {
  return { id: `${source}->${target}`, source, target, sourceHandle: 'OUT', targetHandle: 'IN' }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T09 · 默认通道单值包装（纯函数，永不抛）', () => {
  it('1. 端口类型命中已登记 Schema 且值是普通记录 → 包成 TypedCarrier', () => {
    const out = wrapTypedChannelValue('chat.message', { ...CHAT_MSG })
    expect(isDataCarrier(out)).toBe(true)
    expect((out as any).schemaRef).toBe('chat.message')
    expect((out as any).levels.detail[0].id).toBe('m1')
  })

  it('2. 已是载体的值原样穿回（不二次包装、不抢别家的场）', () => {
    const carrier = wrapTypedChannelValue('chat.message', { ...CHAT_MSG }) as any
    expect(wrapTypedChannelValue('chat.message', carrier)).toBe(carrier)
    expect(wrapTypedChannelValue('imagegen.artifact', carrier)).toBe(carrier)
  })

  it('3. 校验不过 → 裸值原样穿回（兼容层，绝不抛）', () => {
    const bad = { id: 'm1' } // 缺 sessionId/createdAt 必填
    expect(wrapTypedChannelValue('chat.message', bad)).toBe(bad)
    const unknownField = { ...CHAT_MSG, nope: 1 }
    expect(wrapTypedChannelValue('chat.message', unknownField)).toBe(unknownField)
  })

  it('4. 端口类型未登记 / 非字符串 / 值不是普通记录 → 一律原样穿回', () => {
    const rec = { a: 1 }
    expect(wrapTypedChannelValue('DATA', rec)).toBe(rec)
    expect(wrapTypedChannelValue(undefined, rec)).toBe(rec)
    expect(wrapTypedChannelValue('', rec)).toBe(rec)
    expect(wrapTypedChannelValue('chat.message', 'str')).toBe('str')
    expect(wrapTypedChannelValue('chat.message', 42)).toBe(42)
    expect(wrapTypedChannelValue('chat.message', null)).toBe(null)
    const arr = [CHAT_MSG]
    expect(wrapTypedChannelValue('chat.message', arr)).toBe(arr)
  })

  it('5. 域归属判定：chat/imagegen/wq 三域可辨，未登记为 null', () => {
    expect(domainOfSchemaRef('chat.message')).toBe('chat')
    expect(domainOfSchemaRef('chat.session')).toBe('chat')
    expect(domainOfSchemaRef('chat.context')).toBe('chat')
    expect(domainOfSchemaRef('imagegen.artifact')).toBe('imagegen')
    expect(domainOfSchemaRef('wq.alpha')).toBe('wq')
    expect(domainOfSchemaRef('wq.alphas')).toBeNull()
    expect(domainOfSchemaRef(undefined)).toBeNull()
  })
})

describe('T09 · 默认通道挂接（非枚举视图，可枚举键集合逐字节不变）', () => {
  it('6. 输出侧：命中 Schema 的端口挂上载体视图，裸值与键集合不动', () => {
    const def = { output_port_types: { OUT: 'imagegen.artifact', OTHER: 'DATA' } }
    const record = { ...IMAGEGEN }
    const outputs: Record<string, unknown> = { OUT: record }
    const view = attachTypedChannelToOutputs(outputs, def)
    expect(view).not.toBeNull()
    expect(view!.carriers).toHaveLength(1)
    expect(view!.carriers[0].schemaRef).toBe('imagegen.artifact')
    expect(view!.byPort.OUT[0]).toBe(view!.carriers[0])
    expect(outputs.OUT).toBe(record) // 裸值原封不动（兼容层）
    expect(Object.keys(outputs)).toEqual(['OUT']) // 可枚举键集合不变
    expect(JSON.parse(JSON.stringify(outputs))).toEqual({ OUT: record })
    const desc = Object.getOwnPropertyDescriptor(outputs, TYPED_CHANNEL_KEY)
    expect(desc.enumerable).toBe(false)
    expect(readTypedChannel(outputs)).toBe(view)
  })

  it('7. 未命中（端口类型未登记 / 无端口类型表）→ 一个字节都不挂', () => {
    const outputs1: Record<string, unknown> = { OUT: { a: 1 } }
    expect(attachTypedChannelToOutputs(outputs1, { output_port_types: { OUT: 'DATA' } })).toBeNull()
    expect(Object.getOwnPropertyNames(outputs1)).toEqual(['OUT'])
    const outputs2: Record<string, unknown> = { OUT: { a: 1 } }
    expect(attachTypedChannelToOutputs(outputs2, null)).toBeNull()
    expect(Object.getOwnPropertyNames(outputs2)).toEqual(['OUT'])
  })

  it('8. 输入侧：同判据挂 input_port_types，执行器可见的可枚举键不变', () => {
    const def = { input_port_types: { IN: 'chat.message' } }
    const record = { ...CHAT_MSG }
    const inputs: Record<string, unknown> = { IN: record }
    const view = attachTypedChannelToInputs(inputs, def)
    expect(view).not.toBeNull()
    expect(view!.carriers[0].schemaRef).toBe('chat.message')
    expect(inputs.IN).toBe(record)
    expect(Object.keys(inputs)).toEqual(['IN'])
    expect(Object.getOwnPropertyDescriptor(inputs, TYPED_CHANNEL_KEY).enumerable).toBe(false)
  })
})

describe('T09 · 执行引擎出入参默认挂接（真 executeGraph）', () => {
  it('9. 输出口命中 Schema：结果对象带默认通道视图，OUT 值仍是裸记录', async () => {
    mocks.defs['typed-out'] = {
      name: 'typed-out',
      input: { required: {} },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'imagegen.artifact' },
    }
    const record = { ...IMAGEGEN }
    const result = await executeGraph(
      [node('a', 'typed-out')],
      [],
      { executors: { 'typed-out': async () => ({ OUT: record }) } },
    )
    expect(result.errors).toEqual([])
    const out = result.results.get('a') as any
    expect(out.OUT).toBe(record) // 旧消费方拿到裸值：行为零变化
    const view = readTypedChannel(out)
    expect(view).not.toBeNull()
    expect(view.carriers).toHaveLength(1)
    expect(view.carriers[0].schemaRef).toBe('imagegen.artifact')
    expect(view.byPort.OUT[0]).toBe(view.carriers[0])
    expect(Object.keys(out)).toEqual(['OUT'])
    expect(JSON.stringify(out)).toBe(JSON.stringify({ OUT: record }))
  })

  it('10. 输入口命中 Schema：执行器可见键集合不变，inputs 上带默认通道视图', async () => {
    mocks.defs['typed-in'] = {
      name: 'typed-in',
      input: { required: {} },
      input_port_types: { IN: 'chat.message' },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    const record = { ...CHAT_MSG }
    let seenInputs: any = null
    let seenKeys: string[] = []
    const result = await executeGraph(
      [node('src', 'src'), node('dst', 'typed-in')],
      [edge('src', 'dst')],
      {
        executors: {
          src: async () => ({ OUT: record }),
          'typed-in': async (inputs: Record<string, unknown>) => {
            seenInputs = inputs
            seenKeys = Object.keys(inputs)
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    expect(seenKeys).toEqual(['IN']) // 执行器可见的可枚举键集合不变
    expect(seenInputs.IN).toBe(record)
    const view = readTypedChannel(seenInputs)
    expect(view).not.toBeNull()
    expect(view.carriers[0].schemaRef).toBe('chat.message')
    expect(result.results.get('dst').OUT).toBe(record)
  })

  it('11. 端口类型未登记 Schema 的图：默认通道一个字节都不挂（老图零变化）', async () => {
    mocks.defs['plain'] = {
      name: 'plain',
      input: { required: {} },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    const result = await executeGraph(
      [node('a', 'plain')],
      [],
      { executors: { plain: async () => ({ OUT: { any: 'record' } }) } },
    )
    expect(result.errors).toEqual([])
    const out = result.results.get('a') as any
    expect(Object.getOwnPropertyNames(out)).toEqual(['OUT'])
    expect(readTypedChannel(out)).toBeNull()
  })
})
