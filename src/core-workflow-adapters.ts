/**
 * core-workflow-adapters.ts — 六包事件只读适配层（先扩）。
 *
 * 以包名（dsh / chat / evox / workbuddy / trae / orca）为键的分派表，把各工作流
 * 常见事件字段只读规整为 T3（core-particle-schema.ts）可消费的通用事件，再调
 * normalize_event_to_point 得到 aziya.geo.v1 point 属性。
 *
 * 设计口径：
 *  - 壳不依赖具体业务包：本文件不 import 六个工作流包，只读入参对象，不改任何
 *    工作流包源码或输出，老工作流逐字节行为不变；
 *  - 纯只读、确定性：入参（含嵌套对象）与 options 都不被修改，不读时钟/全局态；
 *  - 未知工作流与未知事件类型显式报错，不做静默降级；分派键对 options.workflow
 *    有权威，避免事件归属与实际分派不一致。
 */

import {
  PARTICLE_WORKFLOWS,
  normalize_event_to_point,
  type ParticleEvent,
  type ParticleEventKind,
  type ParticleNormalizeOptions,
  type ParticlePoint,
  type ParticleWorkflow,
} from './core-particle-schema.ts'

/** 单个工作流的只读字段规整声明（分派表条目） */
export interface WorkflowEventAdapter {
  readonly workflow: ParticleWorkflow
  /** 按优先级读取原始事件类型的键 */
  readonly kindKeys: readonly string[]
  /** 该工作流特有的事件类型别名，映射到 T3 六类闭表 */
  readonly kindAliases: Readonly<Record<string, ParticleEventKind>>
  /** 按优先级推导通用 name 的键 */
  readonly nameKeys: readonly string[]
  /** 按优先级读取时间戳的键 */
  readonly tsKeys: readonly string[]
  /** 按优先级读取权重的键 */
  readonly weightKeys: readonly string[]
  /** 按优先级读取 payload 的键（内容/状态等附加信息） */
  readonly payloadKeys: readonly string[]
  /** 从工作流特有嵌套字段只读派生通用字段，例如 workbuddy 的 tool_calls */
  readonly derive?: (event: ParticleEvent) => ParticleEvent
}

const COMMON_KIND_ALIASES: Readonly<Record<string, ParticleEventKind>> = {
  session: 'session', sessions: 'session', activesession: 'session', active_session: 'session',
  conversation: 'session', '会话': 'session',
  message: 'message', msg: 'message', response: 'message', stream: 'message', assistant: 'message', '消息': 'message',
  input: 'input', composer: 'input', prompt: 'input', userinput: 'input', suggestion: 'input', '输入': 'input',
  tool: 'tool', tool_call: 'tool', toolcall: 'tool', tool_calls: 'tool', tool_result: 'tool', '工具': 'tool',
  context: 'context', contexts: 'context', memory: 'context', summary: 'context', '上下文': 'context',
  file: 'file', files: 'file', path: 'file', doc: 'file', changes: 'file', '文件': 'file',
}

function withCommonAliases(extra: Readonly<Record<string, ParticleEventKind>> = {}): Readonly<Record<string, ParticleEventKind>> {
  return { ...COMMON_KIND_ALIASES, ...extra }
}

const TS_KEYS = ['ts', 'timestamp', 'time'] as const
const WEIGHT_KEYS = ['weight', 'intensity', 'strength'] as const
/** T3 已识别的通用透传字段；只拷引用供 T3 只读消费，T3 会另造新数组 */
const PASSTHROUGH_KEYS = [
  'id', 'weight', 'intensity', 'strength', 'age', 'v', 'velocity', 'Cd', 'color', 'P', 'position', 'step',
] as const

/** workbuddy 输出 tool_calls 为数组时，只读抽出首个工具名作为通用 toolName */
function deriveWorkbuddyToolName(event: ParticleEvent): ParticleEvent {
  const calls = event.tool_calls
  if (!Array.isArray(calls) || calls.length === 0) return {}
  const first = calls[0]
  if (!first || typeof first !== 'object' || Array.isArray(first)) return {}
  const name = (first as Record<string, unknown>).name
  return name !== undefined && name !== null && name !== '' ? { toolName: String(name) } : {}
}

/** 六个工作流包名为键的只读分派表 */
export const WORKFLOW_EVENT_ADAPTERS: Readonly<Record<ParticleWorkflow, WorkflowEventAdapter>> = {
  dsh: {
    workflow: 'dsh',
    kindKeys: ['type', 'kind', 'event', 'eventType', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'toolName', 'sessionId', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'content', 'message', 'text'],
  },
  chat: {
    workflow: 'chat',
    kindKeys: ['kind', 'type', 'event', 'eventType', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'path', 'filePath', 'prompt', 'sessionId', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'content', 'text', 'prompt', 'context'],
  },
  evox: {
    workflow: 'evox',
    kindKeys: ['event', 'type', 'kind', 'eventType', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'toolName', 'filePath', 'path', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'content', 'status', 'detail'],
  },
  workbuddy: {
    workflow: 'workbuddy',
    kindKeys: ['eventType', 'type', 'kind', 'event', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'toolName', 'activeSession', 'sessionId', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'content', 'summary', 'contexts', 'tool_calls'],
    derive: deriveWorkbuddyToolName,
  },
  trae: {
    workflow: 'trae',
    kindKeys: ['kind', 'type', 'event', 'eventType', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'activeSession', 'sessionId', 'path', 'filePath', 'prompt', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'content', 'prompt', 'text'],
  },
  orca: {
    workflow: 'orca',
    kindKeys: ['type', 'kind', 'event', 'eventType', 'event_type', 'category'],
    kindAliases: withCommonAliases(),
    nameKeys: ['name', 'label', 'title', 'path', 'filePath', 'toolCall', 'toolName', 'id'],
    tsKeys: TS_KEYS,
    weightKeys: WEIGHT_KEYS,
    payloadKeys: ['payload', 'text', 'content', 'memory', 'action'],
  },
}

function pickFirst(obj: ParticleEvent, keys: readonly string[]): unknown {
  for (const key of keys) {
    const v = obj[key]
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

function resolveAdapter(workflow: string): WorkflowEventAdapter {
  const key = String(workflow ?? '').trim().toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(WORKFLOW_EVENT_ADAPTERS, key)) {
    throw new Error(`map_workflow_event: 未知工作流「${String(workflow)}」`)
  }
  return WORKFLOW_EVENT_ADAPTERS[key as ParticleWorkflow]
}

function assertPlainEvent(event: ParticleEvent): void {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error('map_workflow_event: event 必须是普通对象')
  }
}

/**
 * 只读把某个工作流的原始事件规整成 T3 通用事件（kind ∈ T3 六类闭表）。
 * 返回全新对象，绝不写入入参；未知工作流或未知事件类型显式抛错。
 */
export function adapt_workflow_event(workflow: string, event: ParticleEvent): ParticleEvent {
  assertPlainEvent(event)
  const adapter = resolveAdapter(workflow)

  const rawKind = pickFirst(event, adapter.kindKeys)
  if (rawKind === undefined) {
    throw new Error(`map_workflow_event: 工作流「${adapter.workflow}」事件缺少可识别类型`)
  }
  const kind = adapter.kindAliases[String(rawKind).trim().toLowerCase()]
  if (!kind) {
    throw new Error(`map_workflow_event: 工作流「${adapter.workflow}」未知事件类型「${String(rawKind)}」`)
  }

  const derived = adapter.derive?.(event) ?? {}
  const generic: ParticleEvent = { workflow: adapter.workflow, kind }
  for (const key of PASSTHROUGH_KEYS) {
    if (event[key] !== undefined) generic[key] = event[key]
  }
  const name = pickFirst(derived, adapter.nameKeys) ?? pickFirst(event, adapter.nameKeys)
  if (name !== undefined) generic.name = name
  const ts = pickFirst(event, adapter.tsKeys)
  if (ts !== undefined) generic.ts = ts
  const weight = pickFirst(event, adapter.weightKeys)
  if (weight !== undefined) generic.weight = weight
  const payload = pickFirst(event, adapter.payloadKeys)
  if (payload !== undefined) generic.payload = payload
  return generic
}

/**
 * 单条工作流事件 → T3 归一化后的 aziya.geo.v1 point 属性。
 * 分派键为权威工作流；options.workflow 被覆盖，options 其余字段透传且不修改。
 */
export function map_workflow_event(
  workflow: string,
  event: ParticleEvent,
  options: ParticleNormalizeOptions = {},
): ParticlePoint {
  const generic = adapt_workflow_event(workflow, event)
  return normalize_event_to_point(generic, {
    ...options,
    workflow: generic.workflow as ParticleWorkflow,
  })
}

/** 六个工作流闭表的重导出，便于调用方一次拿到适配层与 T3 的边界 */
export const ADAPTER_WORKFLOWS = PARTICLE_WORKFLOWS
