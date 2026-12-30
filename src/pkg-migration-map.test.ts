/**
 * pkg-migration-map.test.ts —— S10 单票：作者数据流转映射编译守门。
 *
 * ① 六个工作流（dsh/chat/evox/workbuddy/trae/orca）全覆盖、12 个 point 属性无缺项；
 * ② 作者 dataFlow 逐条保真（source / target / kind / origin），且优先级高于派生来源；
 * ③ 所有旧字段根落在适配层与 T3 口径内，事件类型别名表同源；
 * ④ 编译结果与 map_workflow_event 实际 point 属性运行时一致；
 * ⑤ 确定性、只读、深度冻结；缺项 / 越权 / 非法清单一律判红；
 * ⑥ 求值期零写盘 / 零联网 / 零定时。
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
import { WORKFLOW_EVENT_ADAPTERS, map_workflow_event } from './core-workflow-adapters.ts'
import { AUTHOR_DATA_FLOW_TARGETS, type AuthorManifestInput } from './author-metadata-schema.ts'
import {
  POINT_ATTRIBUTE_KEYS,
  POINT_OPTIONAL_ATTRIBUTES,
  POINT_REQUIRED_ATTRIBUTES,
  buildFieldMap,
  type FieldMapEntry,
  type PointAttributeKey,
} from './pkg-migration-map.ts'

const flow = (source: string, target: string, kind: ParticleEventKind) => ({ source, target, kind })
const req = (id: string, text: string) => ({ id, text })

/** 六个工作流作者极简清单样本（与 S4 同源） */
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

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const rootOf = (source: string): string => source.split(/[.[]/)[0]!

/** 独立口径：适配层声明的旧字段键 ∪ T3 通用输入键 */
function knownRoots(workflow: ParticleWorkflow): Set<string> {
  const adapter = WORKFLOW_EVENT_ADAPTERS[workflow]
  return new Set([
    ...adapter.kindKeys, ...adapter.nameKeys, ...adapter.tsKeys,
    ...adapter.weightKeys, ...adapter.payloadKeys, ...Object.keys(adapter.kindAliases),
    'id', 'age', 'v', 'velocity', 'Cd', 'color', 'P', 'position', 'step',
    'kind', 'name', 'ts', 'weight', 'payload', 'workflow', 'family', 'origin',
  ])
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

describe('S10 buildFieldMap：六工作流字段映射编译', () => {
  it('1. 六个工作流全覆盖，12 个 aziya.geo.v1 point 属性无缺项', () => {
    const map = buildFieldMap(SAMPLES)
    expect(map.schema).toBe('aziya.geo.v1')
    expect([...map.workflowOrder]).toEqual([...PARTICLE_WORKFLOWS])
    expect([...map.workflowOrder]).toEqual(['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca'])
    expect([...map.attributes]).toEqual([...POINT_ATTRIBUTE_KEYS])
    expect([...map.attributes].sort()).toEqual([...AUTHOR_DATA_FLOW_TARGETS].sort())
    expect([...POINT_REQUIRED_ATTRIBUTES].length).toBe(11)
    expect([...POINT_OPTIONAL_ATTRIBUTES]).toEqual(['payload'])
    expect(Object.keys(map.workflows).sort()).toEqual([...PARTICLE_WORKFLOWS].sort())

    for (const wf of PARTICLE_WORKFLOWS) {
      const wfMap = map.workflows[wf]
      expect(wfMap.workflow, wf).toBe(wf)
      expect([...wfMap.missingAttributes], wf).toEqual([])
      expect(Object.keys(wfMap.byAttribute).sort(), wf).toEqual([...POINT_ATTRIBUTE_KEYS].sort())
      for (const attr of POINT_REQUIRED_ATTRIBUTES) {
        expect(wfMap.byAttribute[attr].length, `${wf}:${attr}`).toBeGreaterThan(0)
      }
      for (const [target, entries] of Object.entries(wfMap.byAttribute)) {
        expect(POINT_ATTRIBUTE_KEYS, `${wf}:${target}`).toContain(target)
        for (const e of entries) {
          expect(e.target, wf).toBe(target)
          expect(e.kind === null || PARTICLE_EVENT_KINDS.includes(e.kind), wf).toBe(true)
          expect(['author', 'adapter', 'derived'], wf).toContain(e.origin)
        }
      }
      expect(wfMap.entries.length, wf).toBeGreaterThan(0)
      const rank = { author: 0, adapter: 1, derived: 2 } as const
      const expectedOrder = [...wfMap.entries].sort((a, b) =>
        (POINT_ATTRIBUTE_KEYS.indexOf(a.target) - POINT_ATTRIBUTE_KEYS.indexOf(b.target))
        || (rank[a.origin] - rank[b.origin])
        || (a.source < b.source ? -1 : a.source > b.source ? 1 : 0)
        || ((a.kind ?? '') < (b.kind ?? '') ? -1 : (a.kind ?? '') > (b.kind ?? '') ? 1 : 0))
      expect(wfMap.entries, wf).toEqual(expectedOrder)
    }
  })

  it('2. 作者 dataFlow 逐条保真，且作者来源优先级高于适配/派生来源', () => {
    const map = buildFieldMap(SAMPLES)
    for (const sample of SAMPLES) {
      const wfMap = map.workflows[sample.workflow]
      for (const f of sample.dataFlow) {
        const matches = wfMap.byAttribute[f.target as PointAttributeKey].filter((e) => e.source === f.source)
        expect(matches.length, `${sample.workflow}:${f.source}→${f.target}`).toBeGreaterThan(0)
        const author = matches.find((e) => e.origin === 'author')
        expect(author, `${sample.workflow}:${f.source}→${f.target}`).toBeDefined()
        expect(author!.kind).toBe(f.kind)
        expect(author!.target).toBe(f.target)
        expect(wfMap.byAttribute[f.target as PointAttributeKey][0]!.origin, `${sample.workflow}:${f.target}`).toBe('author')
      }
      // 作者声明的源不得在编译中被改名或丢失
      const authorEntries = wfMap.entries.filter((e) => e.origin === 'author')
      expect(authorEntries.length, sample.workflow).toBe(sample.dataFlow.length)
    }
  })

  it('3. 所有旧字段根落在适配层与 T3 口径内，事件别名表与适配层同源', () => {
    const map = buildFieldMap(SAMPLES)
    for (const wf of PARTICLE_WORKFLOWS) {
      const wfMap = map.workflows[wf]
      const roots = knownRoots(wf)
      for (const [source, entries] of Object.entries(wfMap.bySource)) {
        expect(roots.has(rootOf(source)), `${wf}:${source}`).toBe(true)
        expect(entries.length, `${wf}:${source}`).toBeGreaterThan(0)
      }
      const expectedAliases = WORKFLOW_EVENT_ADAPTERS[wf].kindAliases
      expect(Object.keys(wfMap.kindAliases).sort(), wf).toEqual(Object.keys(expectedAliases).sort())
      for (const key of Object.keys(expectedAliases)) expect(wfMap.kindAliases[key], `${wf}:${key}`).toBe(expectedAliases[key])
    }
  })

  it('4. 编译结果与实际 map_workflow_event 的 point 属性一致', () => {
    const map = buildFieldMap(SAMPLES)
    for (const sample of SAMPLES) {
      const wf = sample.workflow
      const byTarget = new Map<string, FieldMapEntry>()
      for (const e of map.workflows[wf].entries.filter((x) => x.origin === 'author')) {
        if (!byTarget.has(e.target)) byTarget.set(e.target, e)
      }
      const event: ParticleEvent = {}
      const want: Record<string, unknown> = { workflow: wf, kind: byTarget.get('kind')!.kind }
      setPath(event, byTarget.get('kind')!.source, want.kind)
      setPath(event, byTarget.get('name')!.source, 'sample-node')
      want.name = 'sample-node'
      const payloadEntry = byTarget.get('payload')!
      if (payloadEntry.source === 'tool_calls') {
        // workbuddy 的 tool_calls 既是 payload 源，也是 tool_calls[0].name 的容器
        setPath(event, 'tool_calls', [{ name: 'sample-node' }])
        want.payload = '[{"name":"sample-node"}]'
      } else {
        setPath(event, payloadEntry.source, 'payload-text')
        want.payload = '"payload-text"'
      }
      if (byTarget.has('ts')) {
        setPath(event, byTarget.get('ts')!.source, 1700000000000)
        want.ts = 1700000000000
      }
      const point = map_workflow_event(wf, event, { step: 3, now: 1700000005000 })
      expect(point.attributes.workflow, wf).toBe(want.workflow)
      expect(point.attributes.kind, wf).toBe(want.kind)
      expect(point.attributes.name, wf).toBe(want.name)
      expect(point.attributes.payload, wf).toBe(want.payload)
      for (const attr of POINT_REQUIRED_ATTRIBUTES) {
        expect(Object.prototype.hasOwnProperty.call(point.attributes, attr), `${wf}:${attr}`).toBe(true)
      }
    }
  })

  it('5. 确定性、输入顺序无关、深度冻结且不改入参', () => {
    const input = clone(SAMPLES)
    const snapshot = JSON.stringify(input)
    const first = buildFieldMap(input)
    const second = buildFieldMap(input)
    const reversed = buildFieldMap([...clone(input)].reverse())
    expect(second).toEqual(first)
    expect(reversed).toEqual(first)
    expect(JSON.stringify(input)).toBe(snapshot)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.workflows)).toBe(true)
    expect(Object.isFrozen(first.workflowOrder)).toBe(true)
    expect(Object.isFrozen(first.attributes)).toBe(true)
    for (const wf of PARTICLE_WORKFLOWS) {
      const wfMap = first.workflows[wf]
      expect(Object.isFrozen(wfMap)).toBe(true)
      expect(Object.isFrozen(wfMap.entries)).toBe(true)
      expect(Object.isFrozen(wfMap.byAttribute)).toBe(true)
      expect(Object.isFrozen(wfMap.bySource)).toBe(true)
      expect(Object.isFrozen(wfMap.kindAliases)).toBe(true)
      for (const e of wfMap.entries) expect(Object.isFrozen(e)).toBe(true)
    }
  })

  it('6. 缺项 / 重复 / 未知工作流 / 非法清单 / 旧字段越权一律判红', () => {
    expect(() => buildFieldMap([])).toThrow(/缺项/)
    expect(() => buildFieldMap(SAMPLES.slice(0, 5))).toThrow(/缺项/)
    expect(() => buildFieldMap([...SAMPLES, clone(SAMPLES[0]!)])).toThrow(/重复/)
    const unknown = clone(SAMPLES[0]!) as unknown as Record<string, unknown>
    unknown.workflow = 'alien'
    expect(() => buildFieldMap([unknown as unknown as AuthorManifestInput, ...SAMPLES.slice(1)])).toThrow()

    const badAppearance = clone(SAMPLES)
    ;(badAppearance[1] as unknown as Record<string, unknown>).appearance = 'dsh'
    expect(() => buildFieldMap(badAppearance)).toThrow(/作者极简清单判红/)

    const badTarget = clone(SAMPLES)
    ;(badTarget[0]!.dataFlow[0] as unknown as Record<string, unknown>).target = 'evilAttr'
    expect(() => buildFieldMap(badTarget)).toThrow(/作者极简清单判红/)

    const ghostField = clone(SAMPLES)
    ;(ghostField[0]!.dataFlow[0] as unknown as Record<string, unknown>).source = 'ghostField'
    expect(() => buildFieldMap(ghostField)).toThrow(/未知旧字段/)
  })

  it('7. 求值期零写盘 / 零联网 / 零定时 / 零随机的源码守卫', () => {
    const src = readFileSync(path.resolve(process.cwd(), 'src/pkg-migration-map.ts'), 'utf8')
    expect(src).not.toMatch(/node:fs|\bfrom ['"]fs['"]|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/)
    expect(src).not.toMatch(/\b(?:setTimeout|setInterval|setImmediate|Date|performance|globalThis|process)\b|Math\.random/)
  })
})
