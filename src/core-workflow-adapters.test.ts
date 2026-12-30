// 六包事件适配层：只读适配、包名分派、未知工作流显式报错、各工作流样本逐例验收。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PARTICLE_WORKFLOWS, normalize_event_to_point, type ParticlePoint } from './core-particle-schema.ts'
import {
  WORKFLOW_EVENT_ADAPTERS,
  adapt_workflow_event,
  map_workflow_event,
} from './core-workflow-adapters.ts'

type RawEvent = Record<string, unknown>

interface Sample {
  readonly workflow: (typeof PARTICLE_WORKFLOWS)[number]
  readonly event: RawEvent
  readonly kind: string
  readonly name: string
  /** 适配层产出的通用事件 payload（原始值） */
  readonly genericPayload: unknown
  /** T3 归一化后的 point.attributes.payload（稳定 JSON 串，上限 256） */
  readonly payload: string
}

/** 六个工作流各自的常见事件形态（字段命名各异，均来自本仓既有契约/样本） */
const SAMPLES: readonly Sample[] = [
  {
    workflow: 'dsh',
    event: { type: 'STREAM', sessionId: 'dsh-s42', role: 'assistant', content: 'hi from dsh', ts: 1700000001000 },
    kind: 'message',
    name: 'dsh-s42',
    genericPayload: 'hi from dsh',
    payload: '"hi from dsh"',
  },
  {
    workflow: 'chat',
    event: { kind: 'input', prompt: '写一段代码', ts: 1700000010000 },
    kind: 'input',
    name: '写一段代码',
    genericPayload: '写一段代码',
    payload: '"写一段代码"',
  },
  {
    workflow: 'evox',
    event: { event: 'tool', toolName: 'comfy', status: 'ok', ts: 1700000021000 },
    kind: 'tool',
    name: 'comfy',
    genericPayload: 'ok',
    payload: '"ok"',
  },
  {
    workflow: 'workbuddy',
    event: { eventType: 'tool', tool_calls: [{ name: 'read' }], ts: 1700000032000 },
    kind: 'tool',
    name: 'read',
    genericPayload: [{ name: 'read' }],
    payload: '[{"name":"read"}]',
  },
  {
    workflow: 'trae',
    event: { kind: 'RESPONSE', activeSession: 'trae-1', content: 'done', ts: 1700000041000 },
    kind: 'message',
    name: 'trae-1',
    genericPayload: 'done',
    payload: '"done"',
  },
  {
    workflow: 'orca',
    event: { type: 'file', path: 'plan.json', action: 'write', ts: 1700000050000 },
    kind: 'file',
    name: 'plan.json',
    genericPayload: 'write',
    payload: '"write"',
  },
]

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

describe('六包事件适配层契约', () => {
  it('分派表以六个工作流包名为键，且不含对任何工作流包源码的 import', () => {
    expect(Object.keys(WORKFLOW_EVENT_ADAPTERS).sort()).toEqual([...PARTICLE_WORKFLOWS].sort())
    const src = fs.readFileSync(path.join(import.meta.dirname, 'core-workflow-adapters.ts'), 'utf8')
    for (const pkg of PARTICLE_WORKFLOWS) expect(src).toContain(pkg)
    expect(src).not.toMatch(/from\s+['"].*(node-packages|chat-adapters|\/dsh|\/trae|\/orca|\/evox)/)
    expect(src).not.toMatch(/require\s*\(\s*['"].*(node-packages|chat-adapters)/)
  })

  it('未知工作流与非法入参显式报错，不做静默降级', () => {
    const evt: RawEvent = { kind: 'message', content: 'hi' }
    expect(() => adapt_workflow_event('unknown-wf', evt)).toThrow(/未知工作流/)
    expect(() => map_workflow_event('unknown-wf', evt)).toThrow(/未知工作流/)
    expect(() => map_workflow_event('deepseek', evt)).toThrow(/未知工作流/)
    expect(() => map_workflow_event('chat', null as unknown as RawEvent)).toThrow(/普通对象/)
    expect(() => map_workflow_event('chat', [] as unknown as RawEvent)).toThrow(/普通对象/)
    expect(() => map_workflow_event('chat', { type: 'not-a-kind' })).toThrow(/未知事件类型/)
  })

  it('options.workflow 不覆盖分派键，options 的 now/step/index 透传给 T3', () => {
    const evt = deepFreeze({ kind: 'input', prompt: 'go', ts: 1700000000000 })
    const point = map_workflow_event('orca', evt, {
      workflow: 'chat', now: 1700000005000, step: 3, index: 7,
    })
    expect(point.attributes.workflow).toBe('orca')
    expect(point.attributes.age).toBe(5)
    expect(point.attributes.step).toBe(3)
    expect(point.index).toBe(7)
  })
})

for (const sample of SAMPLES) {
  describe(`工作流适配 ${sample.workflow}`, () => {
    it('只读映射为 T3 通用事件与 point 属性，重复调用确定性一致', () => {
      const raw = deepFreeze({ ...sample.event })
      const before = JSON.stringify(raw)
      const opts = deepFreeze({ now: (sample.event.ts as number) + 3000, step: 2, index: 1 })

      const generic = adapt_workflow_event(sample.workflow, raw)
      expect(generic.kind).toBe(sample.kind)
      expect(generic.name).toBe(sample.name)
      expect(generic.payload).toEqual(sample.genericPayload)
      expect(generic.workflow).toBe(sample.workflow)
      expect(generic.ts).toBe(sample.event.ts)

      const point: ParticlePoint = map_workflow_event(sample.workflow, raw, opts)
      const again = map_workflow_event(sample.workflow, raw, opts)
      expect(JSON.stringify(raw)).toBe(before)
      expect(point).toEqual(again)
      expect(point.index).toBe(1)
      expect(point.attributes.workflow).toBe(sample.workflow)
      expect(point.attributes.kind).toBe(sample.kind)
      expect(point.attributes.name).toBe(sample.name)
      expect(point.attributes.payload).toBe(sample.payload)
      expect(point.attributes.ts).toBe(sample.event.ts)
      expect(point.attributes.age).toBe(3)
      expect(point.attributes.step).toBe(2)
      expect(point).toEqual(normalize_event_to_point(generic, { ...opts, workflow: sample.workflow }))
    })
  })
}
