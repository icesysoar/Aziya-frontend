/**
 * core-particle-schema.ts — 统一粒子属性 Schema（纯函数、无副作用、确定性）。
 *
 * 把六类事件（session / message / input / tool / context / file）归一成
 * aziya.geo.v1 的 point 属性（至少含 id / age / v / Cd / name，另附 P / kind /
 * workflow / step / ts / weight），供离散时间步求解器与载体原语消费。
 *
 * 设计口径：
 *  - 属性名与类型遵循 core-data-carrier.ts 的 COMMON_ATTRIBUTES（id:int、v:vector、
 *    Cd:vector、name:string、P:vector），全部落在 7 类型闭表内；
 *  - 事件 → 属性只依赖输入本身和 options，不读时钟、不读全局态、不用随机数；
 *  - index 仅决定点在载体中的落位，不参与属性推导，保证单事件归一与批量构造等价；
 *  - 不改各工作流包原有输出，老工作流逐字节行为不受影响。
 */

import { writeAttribute, type DataCarrier } from './core-data-carrier.ts'

/** 六类事件闭表 */
export const PARTICLE_EVENT_KINDS = ['session', 'message', 'input', 'tool', 'context', 'file'] as const
export type ParticleEventKind = typeof PARTICLE_EVENT_KINDS[number]

/** 六个工作流闭表 */
export const PARTICLE_WORKFLOWS = ['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca'] as const
export type ParticleWorkflow = typeof PARTICLE_WORKFLOWS[number]

/** 原始事件：兼容六个工作流各异的字段命名 */
export type ParticleEvent = Record<string, unknown>

export interface ParticleNormalizeOptions {
  /** 工作流名或别名；未给时从事件字段推断，仍无则默认 chat */
  workflow?: ParticleWorkflow | string
  /** 参考时刻（毫秒），用于由事件 ts 推导 age（秒） */
  now?: number
  /** 离散时间步 */
  step?: number
  /** 点在载体中的落位下标；不参与属性推导 */
  index?: number
}

/** 可直接写入 aziya.geo.v1 levels.point[i] 的属性集 */
export interface ParticlePointAttributes {
  id: number
  age: number
  v: [number, number, number]
  Cd: [number, number, number]
  name: string
  P: [number, number, number]
  kind: ParticleEventKind
  workflow: ParticleWorkflow
  step: number
  ts: number
  weight: number
  payload?: string
}

export interface ParticlePoint {
  index: number
  attributes: ParticlePointAttributes
}

type Vec3 = [number, number, number]

const KIND_ALIASES: Readonly<Record<string, ParticleEventKind>> = {
  session: 'session', sessions: 'session', activesession: 'session', conversation: 'session', '会话': 'session',
  message: 'message', msg: 'message', response: 'message', stream: 'message', assistant: 'message', '消息': 'message',
  input: 'input', composer: 'input', prompt: 'input', userinput: 'input', '输入': 'input',
  tool: 'tool', tool_call: 'tool', toolcall: 'tool', tool_result: 'tool', '工具': 'tool',
  context: 'context', contexts: 'context', memory: 'context', '上下文': 'context',
  file: 'file', files: 'file', path: 'file', doc: 'file', changes: 'file', '文件': 'file',
}

const WORKFLOW_ALIASES: Readonly<Record<string, ParticleWorkflow>> = {
  dsh: 'dsh', deepseek: 'dsh',
  chat: 'chat', '聊天': 'chat', 'chat-dialog': 'chat', assistant: 'chat', fifth: 'chat',
  evox: 'evox',
  workbuddy: 'workbuddy', wb: 'workbuddy',
  trae: 'trae',
  orca: 'orca',
}

/** 每类事件的确定性基速度与基色（线性 RGB，落在 [0,1]） */
const KIND_MOTION: Readonly<Record<ParticleEventKind, { v: Vec3; Cd: Vec3 }>> = {
  session: { v: [0, 0.2, 0], Cd: [0.20, 0.55, 0.95] },
  message: { v: [0.6, 0.3, 0], Cd: [0.35, 0.85, 0.55] },
  input: { v: [0.8, 0, 0], Cd: [0.95, 0.75, 0.25] },
  tool: { v: [0, -0.5, 0.4], Cd: [0.95, 0.40, 0.35] },
  context: { v: [-0.4, 0.1, 0.2], Cd: [0.65, 0.45, 0.95] },
  file: { v: [0.1, -0.6, -0.3], Cd: [0.45, 0.80, 0.90] },
}

const WORKFLOW_GAIN: Readonly<Record<ParticleWorkflow, number>> = {
  dsh: 1.0, chat: 1.0, evox: 1.1, workbuddy: 1.2, trae: 0.9, orca: 1.05,
}

const KIND_ORDER: Readonly<Record<ParticleEventKind, number>> = {
  session: 0, message: 1, input: 2, tool: 3, context: 4, file: 5,
}

function pickFirst(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const k of keys) {
    const v = obj[k]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

function finiteNumber(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return v
}

function finiteInt(v: unknown): number | null {
  const n = finiteNumber(v)
  return n !== null && Number.isInteger(n) ? n : null
}

function vec3(v: unknown): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3) return null
  const nums = v.map(finiteNumber)
  return nums.every((n): n is number => n !== null) ? [nums[0], nums[1], nums[2]] : null
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6
}

/** 键序无关的确定性 JSON 串（带环保护与长度上限），绝不依赖对象字面量键顺序 */
function stableStringify(value: unknown, seen: Set<object> = new Set()): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (typeof value !== 'object') return JSON.stringify(String(value))
  if (seen.has(value)) return '"[cycle]"'
  seen.add(value)
  let out: string
  if (Array.isArray(value)) {
    out = `[${value.map((item) => stableStringify(item, seen)).join(',')}]`
  } else {
    const keys = Object.keys(value as Record<string, unknown>).sort()
    out = `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify((value as Record<string, unknown>)[k], seen)}`).join(',')}}`
  }
  seen.delete(value)
  return out
}

/** FNV-1a 32-bit，返回非负整数 id */
function hash32(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

function normalizeKind(event: Record<string, unknown>): ParticleEventKind {
  const explicit = pickFirst(event, ['kind', 'type', 'event', 'eventType', 'event_type', 'category'])
  if (explicit !== undefined) {
    const key = String(explicit).trim().toLowerCase()
    const kind = KIND_ALIASES[key]
    if (!kind) throw new Error(`normalize_event_to_point: 未知事件类型「${String(explicit)}」`)
    return kind
  }
  if (pickFirst(event, ['toolName', 'toolCall', 'tool_call', 'tool_calls', 'tool_result']) !== undefined) return 'tool'
  if (pickFirst(event, ['path', 'filePath', 'filename', 'file']) !== undefined) return 'file'
  if (pickFirst(event, ['prompt', 'query', 'userInput', 'input']) !== undefined) return 'input'
  if (pickFirst(event, ['context', 'contexts', 'memory']) !== undefined) return 'context'
  if (pickFirst(event, ['content', 'message', 'text', 'response', 'stream']) !== undefined) return 'message'
  if (pickFirst(event, ['session', 'sessionId', 'activeSession']) !== undefined) return 'session'
  throw new Error('normalize_event_to_point: 事件缺少可识别类型')
}

function normalizeWorkflow(event: Record<string, unknown>, options: ParticleNormalizeOptions): ParticleWorkflow {
  const explicit = options.workflow === undefined
    ? undefined
    : String(options.workflow).trim().toLowerCase()
  if (explicit !== undefined) {
    const wf = WORKFLOW_ALIASES[explicit]
    if (!wf) throw new Error(`normalize_event_to_point: 未知工作流「${String(options.workflow)}」`)
    return wf
  }
  // workflow / family / origin 是显式工作流声明，非法即报错；source 可能是普通事件源，仅在匹配时采纳
  for (const key of ['workflow', 'family', 'origin'] as const) {
    const raw = event[key]
    if (raw === undefined || raw === null || raw === '') continue
    const k = String(raw).trim().toLowerCase()
    const wf = WORKFLOW_ALIASES[k]
    if (!wf) throw new Error(`normalize_event_to_point: 未知工作流「${String(raw)}」`)
    return wf
  }
  const src = event.source
  if (src !== undefined && src !== null && src !== '') {
    const wf = WORKFLOW_ALIASES[String(src).trim().toLowerCase()]
    if (wf) return wf
  }
  return 'chat'
}

/**
 * 单条事件 → aziya.geo.v1 的 point 属性（含 id / age / v / Cd / name）。
 * 纯函数：不改入参、不读时钟、不产生随机性；同输入必得同输出。
 */
export function normalize_event_to_point(
  event: ParticleEvent,
  options: ParticleNormalizeOptions = {},
): ParticlePoint {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error('normalize_event_to_point: event 必须是普通对象')
  }
  const workflow = normalizeWorkflow(event, options)
  const kind = normalizeKind(event)
  const ts = finiteNumber(pickFirst(event, ['ts', 'timestamp', 'time'])) ?? 0
  const step = finiteInt(options.step ?? event.step) ?? 0
  const index = finiteInt(options.index) ?? 0
  const now = finiteNumber(options.now)

  const rawWeight = finiteNumber(pickFirst(event, ['weight', 'intensity', 'strength']))
  const weight = rawWeight !== null && rawWeight > 0 ? rawWeight : 1

  const explicitAge = finiteNumber(event.age)
  const age = explicitAge !== null
    ? Math.max(0, explicitAge)
    : (now !== null ? Math.max(0, (now - ts) / 1000) : 0)

  const explicitId = finiteInt(event.id)
  const id = explicitId !== null && explicitId >= 0
    ? explicitId
    : hash32(stableStringify([workflow, kind, step, event]))

  const nameRaw = pickFirst(event, ['name', 'label', 'title', 'toolName', 'toolCall', 'path', 'filePath', 'sessionId', 'id'])
  const name = nameRaw !== undefined && String(nameRaw) !== '' ? String(nameRaw) : `${kind}:${id}`

  const motion = KIND_MOTION[kind]
  const explicitV = vec3(pickFirst(event, ['v', 'velocity']))
  const v: Vec3 = explicitV ?? [
    round6(motion.v[0] * weight * WORKFLOW_GAIN[workflow]),
    round6(motion.v[1] * weight * WORKFLOW_GAIN[workflow]),
    round6(motion.v[2] * weight * WORKFLOW_GAIN[workflow]),
  ]

  const explicitCd = vec3(pickFirst(event, ['Cd', 'color']))
  const cd: Vec3 = explicitCd && explicitCd.every((n) => n >= 0 && n <= 1)
    ? explicitCd
    : [...motion.Cd] as Vec3

  const explicitP = vec3(pickFirst(event, ['P', 'position']))
  const p: Vec3 = explicitP ?? [
    round6((KIND_ORDER[kind] - 2.5) * 0.5),
    round6(((id % 997) / 997) * 4 - 2),
    round6(step * 0.1),
  ]

  const attributes: ParticlePointAttributes = {
    id, age, v, Cd: cd, name, P: p, kind, workflow, step, ts, weight,
  }
  const payload = pickFirst(event, ['payload'])
  if (payload !== undefined) attributes.payload = stableStringify(payload).slice(0, 256)

  return { index, attributes }
}

/**
 * 载体构造辅助：事件序列 → aziya.geo.v1 载体。
 * point 层存归一化属性，detail 层存批次元信息，topology.vertexPoint 提供 vertex→point 归属。
 */
export function events_to_carrier(
  events: readonly ParticleEvent[],
  options: ParticleNormalizeOptions = {},
): DataCarrier {
  if (!Array.isArray(events)) throw new Error('events_to_carrier: events 必须是数组')
  const carrier: DataCarrier = { __carrier__: 'aziya.geo.v1', levels: {} }
  const vertexPoint: Record<number, number> = {}
  const workflows = new Set<ParticleWorkflow>()
  for (let i = 0; i < events.length; i++) {
    const point = normalize_event_to_point(events[i], { ...options, index: i })
    for (const [key, value] of Object.entries(point.attributes)) {
      writeAttribute(carrier, 'point', i, key, value)
    }
    vertexPoint[i] = i
    workflows.add(point.attributes.workflow)
  }
  writeAttribute(carrier, 'detail', 0, 'schema', 'particle.v1')
  writeAttribute(carrier, 'detail', 0, 'count', events.length)
  writeAttribute(carrier, 'detail', 0, 'workflow', workflows.size === 1 ? [...workflows][0] : 'mixed')
  carrier.topology = { vertexPoint }
  return carrier
}
