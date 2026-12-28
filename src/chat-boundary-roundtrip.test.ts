// @ts-nocheck
/**
 * chat-boundary-roundtrip.test.ts — T09：聊天域数据读写闭环锁。
 * 记录 →（引擎默认通道，端口类型 chat.*）→ TypedCarrier →（unwrapChatCarrier）→ 原记录，
 * 往返等值；且默认通道挂接不改变旧消费方可见的任何东西（可枚举键集合/JSON 形状）。
 * 与 schema-chat.test.ts（边界本体）和 core-typed-channel.test.ts（通道本体）互补：
 * 这里锁的是两半接在一起之后的端到端等值。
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
import { unwrapChatCarrier } from './schema-chat.ts'
import { readTypedChannel } from './core-typed-channel.ts'

const MSG = { id: 'm1', sessionId: 's1', createdAt: 1700000000000, role: 'user', content: '你好' }
const SESSION = { id: 'c1', name: '研究组', members: ['a', 'b'], messages: [MSG] }

function node(id: string, type: string) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {} } }
}

beforeEach(() => {
  mocks.defs = {}
  mocks.availability = {}
  mocks.packageExecutors = {}
})

describe('T09 · 聊天域读写闭环：记录 → 载体 → 记录 往返等值', () => {
  it('1. 入图：chat.message 端口的记录被默认通道包成载体，拆包后与原记录深等', async () => {
    mocks.defs['chat-in'] = {
      name: 'chat-in',
      input: { required: {} },
      input_port_types: { IN: 'chat.message' },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'DATA' },
    }
    let seen: any = null
    const result = await executeGraph(
      [node('src', 'src'), node('dst', 'chat-in')],
      [{ id: 'e1', source: 'src', target: 'dst', sourceHandle: 'OUT', targetHandle: 'IN' }],
      {
        executors: {
          src: async () => ({ OUT: { ...MSG } }),
          'chat-in': async (inputs: Record<string, unknown>) => {
            seen = inputs
            return { OUT: inputs.IN }
          },
        },
      },
    )
    expect(result.errors).toEqual([])
    // 旧消费方口径：执行器看到的还是裸记录，键集合不变
    expect(Object.keys(seen)).toEqual(['IN'])
    expect(seen.IN).toMatchObject(MSG)
    // 默认通道：载体在场，拆包回原记录（逐字段）
    const view = readTypedChannel(seen)
    expect(view?.carriers).toHaveLength(1)
    expect(view?.carriers[0].schemaRef).toBe('chat.message')
    expect(unwrapChatCarrier(view!.carriers[0])).toEqual(MSG)
    // 出图同样带通道（OUT 类型是 DATA，不挂 —— 但 IN 的视图随 inputs 对象存在）
    expect(readTypedChannel(result.results.get('dst'))).toBeNull()
  })

  it('2. 出图：chat.session 端口的记录被包成载体，拆包深等；裸值口径不变', async () => {
    mocks.defs['chat-out'] = {
      name: 'chat-out',
      input: { required: {} },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'chat.session' },
    }
    const session = { ...SESSION }
    const result = await executeGraph(
      [node('a', 'chat-out')],
      [],
      { executors: { 'chat-out': async () => ({ OUT: session }) } },
    )
    expect(result.errors).toEqual([])
    const out = result.results.get('a') as any
    // 旧消费方：OUT 还是那条裸记录，序列化形状一字不差
    expect(out.OUT).toEqual(session)
    expect(JSON.parse(JSON.stringify(out))).toEqual({ OUT: session })
    // 默认通道：载体在场，拆包回原记录
    const view = readTypedChannel(out)
    expect(view?.carriers[0].schemaRef).toBe('chat.session')
    expect(unwrapChatCarrier(view!.carriers[0])).toEqual(session)
  })

  it('3. 脏数据闭环：不符 Schema 的记录在通道里不包载体，裸值照旧流动（不炸图）', async () => {
    mocks.defs['chat-dirty'] = {
      name: 'chat-dirty',
      input: { required: {} },
      output: ['DATA'],
      output_name: ['OUT'],
      output_port_types: { OUT: 'chat.message' },
    }
    const dirty = { id: 'm1' } // 缺 sessionId/createdAt 必填
    const result = await executeGraph(
      [node('a', 'chat-dirty')],
      [],
      { executors: { 'chat-dirty': async () => ({ OUT: dirty }) } },
    )
    expect(result.errors).toEqual([])
    const out = result.results.get('a') as any
    expect(out.OUT).toBe(dirty)
    expect(readTypedChannel(out)).toBeNull()
  })
})
