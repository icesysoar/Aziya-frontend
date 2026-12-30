/**
 * pkg-migration-carrier.test.ts —— S11 单票：按 S10 映射表把旧工作流事件迁成 aziya.geo.v1 载体。
 *
 * ① 六个工作流样本 × 六类事件（session/message/input/tool/context/file）全部产出 carrier；
 * ② 每个 point 满足 T3 11 项必填属性 + 可选 payload，detail / topology 符合载体契约；
 * ③ 作者 dataFlow 源优先于适配层与派生来源，兼容点分/数组下标旧字段路径；
 * ④ 纯函数：确定性、不改入参、不共享可变引用；非法输入显式判红；
 * ⑤ 求值期零写盘 / 零联网 / 零定时。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PARTICLE_EVENT_KINDS,
  PARTICLE_WORKFLOWS,
  type ParticleEvent,
  type ParticleEventKind,
  type ParticleWorkflow,
} from './core-particle-schema.ts'
import { isDataCarrier, readAttribute, type DataCarrier } from './core-data-carrier.ts'
import { AUTHOR_DATA_FLOW_TARGETS, type AuthorManifestInput } from './author-metadata-schema.ts'
import {
  POINT_ATTRIBUTE_KEYS,
  POINT_REQUIRED_ATTRIBUTES,
  buildFieldMap,
  type FieldMap,
  type FieldMapEntry,
  type PointAttributeKey,
} from './pkg-migration-map.ts'
import {
  migrateToParticleCarrier,
  type MigrationWorkflowSample,
} from './pkg-migration-carrier.ts'

const flow = (source: string, target: string, kind: ParticleEventKind) => ({ source, target, kind })
const req = (id: string, text: string) => ({ id, text })

/** 六个工作流作者极简清单样本（与 S10 同源） */
const SAMPLES: readonly AuthorManifestInput[] = [
  {
    workflow: 'dsh',
    requirements: [req('dsh.r1', '会话流转为粒子'), req('dsh.r2', '流式消息进对话区')],
    dataFlow: [
      flow('type', 'kind', 'message'),
      flow('sessionId', 'name', 'session'),
      flow('content', 'payload', 'message'),
      flow('ts', 'ts', 'message'),
    ],
    appearance: 'dsh',
  },
  {
    workflow: 'chat',
    requirements: [req('chat.r1', '输入栏提示词归集')],
    dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input'), flow('text', 'payload', 'input')],
    appearance: null,
  },
  {
    workflow: 'evox',
    requirements: [req('evox.r1', '工具调用与状态进轨迹')],
    dataFlow: [
      flow('event', 'kind', 'tool'),
      flow('toolName', 'name', 'tool'),
      flow('status', 'payload', 'tool'),
      flow('ts', 'ts', 'tool'),
    ],
    appearance: 'evox',
  },
  {
    workflow: 'workbuddy',
    requirements: [req('wb.r1', '四板块业务数据透传'), req('wb.r2', 'tool_calls 派生工具名')],
    dataFlow: [
      flow('eventType', 'kind', 'tool'),
      flow('tool_calls[0].name', 'name', 'tool'),
      flow('tool_calls', 'payload', 'tool'),
      flow('ts', 'ts', 'tool'),
    ],
    appearance: 'workbuddy',
  },
  {
    workflow: 'trae',
    requirements: [req('trae.r1', 'IDE 面板收编进壳')],
    dataFlow: [
      flow('kind', 'kind', 'message'),
      flow('activeSession', 'name', 'session'),
      flow('content', 'payload', 'message'),
    ],
    appearance: 'trae',
  },
  {
    workflow: 'orca',
    requirements: [req('orca.r1', '文件动作进上下文')],
    dataFlow: [flow('type', 'kind', 'file'), flow('path', 'name', 'file'), flow('action', 'payload', 'file')],
    appearance: null,
  },
]

const FIELD_MAP: FieldMap = buildFieldMap(SAMPLES)
const KIND_ALIAS: Readonly<Record<ParticleEventKind, string>> = {
  session: '会话', message: '消息', input: '输入', tool: '工具', context: '上下文', file: '文件',
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function authorEntries(workflow: ParticleWorkflow): Record<string, FieldMapEntry> {
  const out: Record<string, FieldMapEntry> = {}
  for (const e of FIELD_MAP.workflows[workflow].entries) {
    if (e.origin === 'author' && !out[e.target]) out[e.target] = e
  }
  return out
}

function setPath(obj: ParticleEvent, source: string, value: unknown): void {
  const parts = source.split(/\.|\[(\d+)\]/).filter((p) => p !== undefined && p !== '')
  let cur: Record<string, unknown> | unknown[] = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!
    const next = parts[i + 1]!
    const container = cur as Record<string, unknown>
    if (container[key] === undefined) container[key] = /^\d+$/.test(next) ? [] : {}
    cur = container[key] as Record<string, unknown> | unknown[]
  }
  ;(cur as Record<string, unknown>)[parts[parts.length - 1]!] = value
}

/** 依 S10 作者映射构造某工作流下六类事件的旧字段样本 */
function buildEvents(workflow: ParticleWorkflow): ParticleEvent[] {
  const byTarget = authorEntries(workflow)
  return PARTICLE_EVENT_KINDS.map((kind, i) => {
    const event: ParticleEvent = {}
    setPath(event, byTarget.kind!.source, FIELD_MAP.workflows[workflow].kindAliases[KIND_ALIAS[kind]] ?? kind)
    const nameValue = `${workflow}.${kind}.node`
    const payloadValue = { kind, text: `${workflow}-${kind}-payload` }
    if (workflow === 'workbuddy') {
      // tool_calls 既是 payload 源，也是 tool_calls[0].name 的容器
      setPath(event, 'tool_calls', [{ name: nameValue }, payloadValue])
    } else {
      setPath(event, byTarget.name!.source, nameValue)
      setPath(event, byTarget.payload!.source, payloadValue)
    }
    if (byTarget.ts) setPath(event, byTarget.ts.source, 1700000000000 + i * 1000)
    event.id = 1000 + i
    event.step = i
    return event
  })
}

function buildSamples(): MigrationWorkflowSample[] {
  return PARTICLE_WORKFLOWS.map((workflow, i) => ({
    workflow,
    events: buildEvents(workflow).map((ev, j) => ({ ...ev, weight: 1 + (i + j) / 10 })),
  }))
}

function assertPointAttrs(carrier: DataCarrier, index: number, label: string): void {
  const rec = carrier.levels.point?.[index]
  expect(rec, `${label}:point[${index}]`).toBeDefined()
  for (const attr of POINT_REQUIRED_ATTRIBUTES) {
    expect(Object.prototype.hasOwnProperty.call(rec, attr), `${label}:${attr}`).toBe(true)
  }
  const keys = Object.keys(rec!).filter((k) => (POINT_ATTRIBUTE_KEYS as readonly string[]).includes(k))
  expect([...keys].sort(), label).toEqual([...POINT_ATTRIBUTE_KEYS].sort())
  expect(typeof rec!.id, label).toBe('number')
  expect(Number.isInteger(rec!.id) && (rec!.id as number) >= 0, label).toBe(true)
  for (const scalar of ['age', 'step', 'ts', 'weight'] as const) {
    expect(typeof rec![scalar], `${label}:${scalar}`).toBe('number')
    expect(Number.isFinite(rec![scalar]), `${label}:${scalar}`).toBe(true)
  }
  expect((rec!.age as number) >= 0, label).toBe(true)
  expect((rec!.weight as number) > 0, label).toBe(true)
  for (const vec of ['v', 'Cd', 'P'] as const) {
    expect(Array.isArray(rec![vec]) && (rec![vec] as unknown[]).length === 3, `${label}:${vec}`).toBe(true)
    expect((rec![vec] as unknown[]).every((n) => typeof n === 'number' && Number.isFinite(n)), `${label}:${vec}`).toBe(true)
  }
  expect(typeof rec!.name, label).toBe('string')
  expect((rec!.name as string).length, label).toBeGreaterThan(0)
  expect(PARTICLE_EVENT_KINDS, label).toContain(rec!.kind)
  expect(PARTICLE_WORKFLOWS, label).toContain(rec!.workflow)
  expect(typeof rec!.payload, label).toBe('string')
  expect((rec!.payload as string).length, label).toBeLessThanOrEqual(256)
  expect(readAttribute(carrier, 'point', index, 'id').foundAt, label).toBe('point')
}

describe('S11 migrateToParticleCarrier：六工作流六类事件 → aziya.geo.v1 载体', () => {
  it('1. 六个工作流样本逐个产出合法 carrier，每样本覆盖六类事件', () => {
    for (const sample of buildSamples()) {
      const carrier = migrateToParticleCarrier(sample, SAMPLES)
      const label = sample.workflow
      expect(isDataCarrier(carrier), label).toBe(true)
      expect(carrier.__carrier__, label).toBe('aziya.geo.v1')
      expect(carrier.levels.detail?.[0], label).toEqual({ schema: 'particle.v1', count: 6, workflow: sample.workflow })
      expect(Object.keys(carrier.levels.point ?? {}).map(Number).sort((a, b) => a - b), label).toEqual([0, 1, 2, 3, 4, 5])
      expect(carrier.topology?.vertexPoint, label).toEqual({ 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 })
      for (let i = 0; i < 6; i++) assertPointAttrs(carrier, i, label)
      const kinds = [0, 1, 2, 3, 4, 5].map((i) => carrier.levels.point![i]!.kind)
      expect([...kinds].sort(), label).toEqual([...PARTICLE_EVENT_KINDS].sort())
      for (let i = 0; i < 6; i++) {
        expect(carrier.levels.point![i]!.workflow, label).toBe(sample.workflow)
      }
    }
  })

  it('2. 六样本合并产出 36 点 carrier，字段取值与 S10 作者映射逐条一致', () => {
    const samples = buildSamples()
    const carrier = migrateToParticleCarrier(samples, SAMPLES)
    expect(isDataCarrier(carrier)).toBe(true)
    expect(carrier.levels.detail?.[0]).toEqual({ schema: 'particle.v1', count: 36, workflow: 'mixed' })
    expect(Object.keys(carrier.levels.point ?? {}).length).toBe(36)
    expect(new Set(Object.values(carrier.topology?.vertexPoint ?? {})).size).toBe(36)
    for (let i = 0; i < 36; i++) assertPointAttrs(carrier, i, 'combined')

    let offset = 0
    for (const sample of samples) {
      const byTarget = authorEntries(sample.workflow)
      for (let j = 0; j < sample.events.length; j++) {
        const rec = carrier.levels.point![offset + j]!
        const kind = PARTICLE_EVENT_KINDS[j]!
        const nameValue = `${sample.workflow}.${kind}.node`
        const payloadValue = sample.workflow === 'workbuddy'
          ? JSON.stringify([{ name: nameValue }, { kind, text: `${sample.workflow}-${kind}-payload` }])
          : JSON.stringify({ kind, text: `${sample.workflow}-${kind}-payload` })
        expect(rec.kind, `${sample.workflow}:${kind}:kind`).toBe(kind)
        expect(rec.workflow, `${sample.workflow}:${kind}:workflow`).toBe(sample.workflow)
        expect(rec.name, `${sample.workflow}:${kind}:name`).toBe(nameValue)
        expect(rec.payload, `${sample.workflow}:${kind}:payload`).toBe(payloadValue)
        expect(rec.step, `${sample.workflow}:${kind}:step`).toBe(j)
        expect(rec.weight, `${sample.workflow}:${kind}:weight`).toBe(sample.events[j]!.weight)
        if (byTarget.ts) expect(rec.ts, `${sample.workflow}:${kind}:ts`).toBe(1700000000000 + j * 1000)
      }
      offset += sample.events.length
    }
    expect(new Set(Object.values(carrier.levels.point!).map((p) => p.workflow))).toEqual(new Set(PARTICLE_WORKFLOWS))
    expect(new Set(Object.values(carrier.levels.point!).map((p) => p.kind))).toEqual(new Set(PARTICLE_EVENT_KINDS))
  })

  it('3. 作者来源优先于适配层与派生来源；显式透传字段参与归一化', () => {
    const raw: ParticleEvent = {
      type: '消息',
      sessionId: 'author-session',
      name: 'adapter-name',
      content: '作者内容',
      payload: '适配内容',
      ts: 1700000123000,
      timestamp: 1700000999000,
      position: [1, 2, 3],
      velocity: [0.1, 0.2, 0.3],
      color: [0.2, 0.4, 0.6],
      intensity: 2,
      age: 4,
    }
    const carrier = migrateToParticleCarrier({ workflow: 'dsh', events: [raw] }, SAMPLES)
    assertPointAttrs(carrier, 0, 'priority')
    const rec = carrier.levels.point![0]!
    expect(rec.kind).toBe('message')
    expect(rec.name).toBe('author-session')
    expect(rec.payload).toBe('"作者内容"')
    expect(rec.ts).toBe(1700000123000)
    expect(rec.P).toEqual([1, 2, 3])
    expect(rec.v).toEqual([0.1, 0.2, 0.3])
    expect(rec.Cd).toEqual([0.2, 0.4, 0.6])
    expect(rec.weight).toBe(2)
    expect(rec.age).toBe(4)
  })

  it('4. 确定性、入参只读、输出不共享可变引用', () => {
    const sampleInput = buildSamples()
    const manifestInput = clone(SAMPLES)
    const snapshot = JSON.stringify({ sampleInput, manifestInput })
    const first = migrateToParticleCarrier(sampleInput, manifestInput, { now: 1700000005000 })
    const second = migrateToParticleCarrier(sampleInput, manifestInput, { now: 1700000005000 })
    expect(second).toEqual(first)
    expect(JSON.stringify({ sampleInput, manifestInput })).toBe(snapshot)
    expect(Object.isFrozen(first)).toBe(false)

    const explicit: ParticleEvent = { type: '文件', path: 'a.ts', action: 'edit', velocity: [1, 2, 3] }
    const carrier = migrateToParticleCarrier({ workflow: 'orca', events: [explicit] }, SAMPLES)
    expect(carrier.levels.point![0]!.v).toEqual([1, 2, 3])
    expect(carrier.levels.point![0]!.v).not.toBe(explicit.velocity)
    expect(explicit.velocity).toEqual([1, 2, 3])
    expect(JSON.stringify(explicit)).toBe('{"type":"文件","path":"a.ts","action":"edit","velocity":[1,2,3]}')
    expect([...AUTHOR_DATA_FLOW_TARGETS].sort()).toEqual([...POINT_ATTRIBUTE_KEYS].sort())
  })

  it('5. 缺项 / 重复 / 未知工作流 / 非法清单 / 非法事件一律判红', () => {
    const samples = buildSamples()
    expect(() => migrateToParticleCarrier([], SAMPLES)).toThrow(/缺项/)
    expect(() => migrateToParticleCarrier({ workflow: 'dsh', events: [] }, SAMPLES)).toThrow(/缺项/)
    expect(() => migrateToParticleCarrier([...samples, clone(samples[0]!)], SAMPLES)).toThrow(/重复/)
    expect(() => migrateToParticleCarrier([{ workflow: 'alien' as ParticleWorkflow, events: [{}] }], SAMPLES)).toThrow(/未知工作流/)
    expect(() => migrateToParticleCarrier(samples, SAMPLES.slice(0, 5))).toThrow(/缺项/)
    expect(() => migrateToParticleCarrier({ workflow: 'dsh', events: [null as unknown as ParticleEvent] }, SAMPLES)).toThrow(/普通对象/)
    expect(() => migrateToParticleCarrier({ workflow: 'dsh', events: [{ type: '未知类型' }] }, SAMPLES)).toThrow(/未知事件类型/)
  })

  it('6. 求值期零写盘 / 零联网 / 零定时 / 零随机的源码守卫', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/pkg-migration-carrier.ts'), 'utf8')
    expect(src).not.toMatch(/node:fs|\bfrom ['"]fs['"]|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/)
    expect(src).not.toMatch(/\b(?:setTimeout|setInterval|setImmediate|Date|performance|globalThis|process)\b|Math\.random/)
  })
})
