// 统一粒子属性 Schema：六类事件 → aziya.geo.v1 point 属性；六个工作流样本逐例验收。
import { describe, expect, it } from 'vitest'
import { isDataCarrier, readAttribute, type DataCarrier } from './core-data-carrier.ts'
import {
  PARTICLE_EVENT_KINDS,
  PARTICLE_WORKFLOWS,
  events_to_carrier,
  normalize_event_to_point,
  type ParticlePoint,
  type ParticlePointAttributes,
} from './core-particle-schema.ts'

type RawEvent = Record<string, unknown>

const REQUIRED_POINT_KEYS = ['id', 'age', 'v', 'Cd', 'name', 'P', 'kind', 'workflow', 'step', 'ts', 'weight'] as const

/** 六个工作流各自的真实事件形态样本（字段命名各异，统一映射到同一套 point 属性） */
const SAMPLES: Readonly<Record<(typeof PARTICLE_WORKFLOWS)[number], readonly RawEvent[]>> = {
  dsh: [
    { type: 'SESSION', sessionId: 'dsh-s1', ts: 1700000000000 },
    { type: 'MESSAGE', role: 'user', content: 'hello', ts: 1700000001000 },
    { type: 'STREAM', content: 'hi', ts: 1700000002000 },
    { type: 'TOOL', toolName: 'search', ts: 1700000003000 },
  ],
  chat: [
    { kind: 'input', prompt: '写一段代码', ts: 1700000010000 },
    { kind: 'message', content: '好的', ts: 1700000011000 },
    { kind: 'context', context: 'chat-rules', ts: 1700000012000 },
    { kind: 'file', path: 'notes.md', ts: 1700000013000 },
  ],
  evox: [
    { event: 'session', name: 'evox-run', ts: 1700000020000 },
    { event: 'tool', toolName: 'comfy', status: 'ok', ts: 1700000021000 },
    { event: 'file', filePath: 'out.png', ts: 1700000022000 },
  ],
  workbuddy: [
    { eventType: 'session', id: 'wb-1', ts: 1700000030000 },
    { eventType: 'message', role: 'assistant', content: '已处理', ts: 1700000031000 },
    { eventType: 'tool', tool_calls: [{ name: 'read' }], ts: 1700000032000 },
    { eventType: 'context', contexts: ['ctx-a'], ts: 1700000033000 },
  ],
  trae: [
    { kind: 'SESSION', activeSession: 'trae-1', ts: 1700000040000 },
    { kind: 'RESPONSE', content: 'done', ts: 1700000041000 },
    { kind: 'FILE', path: 'plan.json', ts: 1700000042000 },
    { kind: 'INPUT', prompt: 'run', ts: 1700000043000 },
  ],
  orca: [
    { type: 'file', path: 'plan.json', action: 'write', ts: 1700000050000 },
    { type: 'tool', toolCall: 'run', ts: 1700000051000 },
    { type: 'context', memory: 'short-term', ts: 1700000052000 },
    { type: 'message', text: 'done', ts: 1700000053000 },
  ],
}

function assertPointAttributes(attrs: ParticlePointAttributes, workflow: string, kind: string): void {
  for (const key of REQUIRED_POINT_KEYS) {
    expect(Object.prototype.hasOwnProperty.call(attrs, key)).toBe(true)
  }
  expect(Number.isInteger(attrs.id)).toBe(true)
  expect(attrs.id).toBeGreaterThanOrEqual(0)
  expect(typeof attrs.age).toBe('number')
  expect(Number.isFinite(attrs.age)).toBe(true)
  expect(attrs.age).toBeGreaterThanOrEqual(0)
  expect(Array.isArray(attrs.v)).toBe(true)
  expect(attrs.v).toHaveLength(3)
  expect(attrs.v.every((n) => typeof n === 'number' && Number.isFinite(n))).toBe(true)
  expect(Array.isArray(attrs.Cd)).toBe(true)
  expect(attrs.Cd).toHaveLength(3)
  expect(attrs.Cd.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)).toBe(true)
  expect(typeof attrs.name).toBe('string')
  expect(attrs.name.length).toBeGreaterThan(0)
  expect(Array.isArray(attrs.P)).toBe(true)
  expect(attrs.P).toHaveLength(3)
  expect(attrs.kind).toBe(kind)
  expect(attrs.workflow).toBe(workflow)
  expect(Number.isInteger(attrs.step)).toBe(true)
  expect(typeof attrs.ts).toBe('number')
  expect(typeof attrs.weight).toBe('number')
}

function assertCarrierReads(carrier: DataCarrier, points: readonly ParticlePoint[]): void {
  expect(isDataCarrier(carrier)).toBe(true)
  expect(Object.keys(carrier.levels.point ?? {})).toHaveLength(points.length)
  expect(carrier.topology?.vertexPoint).toBeDefined()
  for (const p of points) {
    for (const key of REQUIRED_POINT_KEYS) {
      expect(readAttribute(carrier, 'point', p.index, key)).toEqual({ value: p.attributes[key], foundAt: 'point' })
      expect(readAttribute(carrier, 'vertex', p.index, key)).toEqual({ value: p.attributes[key], foundAt: 'point' })
    }
  }
}

describe('统一粒子属性 Schema 契约', () => {
  it('暴露六类事件与六个工作流闭表', () => {
    expect([...PARTICLE_EVENT_KINDS]).toEqual(['session', 'message', 'input', 'tool', 'context', 'file'])
    expect([...PARTICLE_WORKFLOWS]).toEqual(['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca'])
  })

  it('六类事件各自有确定且互异的 Cd/v；相同输入重复归一逐字节一致且不改入参', () => {
    const seenCd = new Set<string>()
    const seenV = new Set<string>()
    for (const kind of PARTICLE_EVENT_KINDS) {
      const raw: RawEvent = { kind, ts: 1700000000000, name: `${kind}-evt` }
      const frozen = JSON.stringify(raw)
      const a = normalize_event_to_point(raw, { workflow: 'chat', now: 1700000005000 })
      const b = normalize_event_to_point(raw, { workflow: 'chat', now: 1700000005000 })
      expect(JSON.stringify(raw)).toBe(frozen)
      expect(a).toEqual(b)
      assertPointAttributes(a.attributes, 'chat', kind)
      expect(a.attributes.name).toBe(`${kind}-evt`)
      expect(a.attributes.age).toBe(5)
      seenCd.add(JSON.stringify(a.attributes.Cd))
      seenV.add(JSON.stringify(a.attributes.v))
    }
    expect(seenCd.size).toBe(6)
    expect(seenV.size).toBe(6)
  })

  it('显式 id / v / Cd / age 覆盖推导值，未知 kind 与未知 workflow 显式报错', () => {
    const p = normalize_event_to_point(
      { kind: 'tool', id: 42, v: [1, 2, 3], Cd: [0.1, 0.2, 0.3], age: 7.5, ts: 1000 },
      { workflow: 'evox', now: 99999 },
    )
    expect(p.attributes.id).toBe(42)
    expect(p.attributes.v).toEqual([1, 2, 3])
    expect(p.attributes.Cd).toEqual([0.1, 0.2, 0.3])
    expect(p.attributes.age).toBe(7.5)
    expect(() => normalize_event_to_point({ type: 'unknown-thing' }, { workflow: 'chat' })).toThrow()
    expect(() => normalize_event_to_point({ kind: 'message' }, { workflow: 'unknown-wf' })).toThrow()
  })
})

for (const workflow of PARTICLE_WORKFLOWS) {
  describe(`工作流样本 ${workflow}`, () => {
    it('六类事件映射的 point 属性可被 aziya.geo.v1 载体直接读取', () => {
      const events = SAMPLES[workflow]
      const now = events[events.length - 1].ts as number + 2000
      const opts = { workflow, now, step: 1 }
      const points = events.map((e, i) => normalize_event_to_point(e, { ...opts, index: i }))
      expect(points).toHaveLength(events.length)
      for (const p of points) assertPointAttributes(p.attributes, workflow, p.attributes.kind)
      // 同批不同事件 id 必须互异，age 随 ts 单调递增
      expect(new Set(points.map((p) => p.attributes.id)).size).toBe(points.length)
      const ages = points.map((p) => p.attributes.age)
      expect([...ages].sort((a, b) => b - a)).toEqual(ages)
      assertCarrierReads(events_to_carrier(events, opts), points)
    })
  })
}
