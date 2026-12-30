/**
 * pkg-migration-carrier.ts —— S11：按 S10 编译的旧字段映射表把旧工作流事件迁成载体。
 *
 * 事实来源（唯一真相源，不复制规则）：
 *   · 旧字段 → aziya.geo.v1 point 属性映射：src/pkg-migration-map.ts::buildFieldMap（S10）
 *   · point 属性归一化与载体装配：src/core-particle-schema.ts::events_to_carrier（T3）
 *   · 载体形状与属性读写：src/core-data-carrier.ts（writeAttribute / readAttribute）
 *
 * 纪律：纯函数、求值期零 IO / 零 DOM / 零时钟 / 零随机；入参只读不改；
 * 不改任何旧工作流包输出，只产出并存的新 carrier；缺项、重复、未知工作流、
 * 非法清单与未知事件类型一律显式判红，不做静默降级。
 */
import type { AuthorManifestInput } from './author-metadata-schema.ts'
import type { DataCarrier } from './core-data-carrier.ts'
import {
  events_to_carrier,
  type ParticleEvent,
  type ParticleEventKind,
  type ParticleNormalizeOptions,
  type ParticleWorkflow,
} from './core-particle-schema.ts'
import {
  POINT_ATTRIBUTE_KEYS,
  buildFieldMap,
  type FieldMap,
  type WorkflowFieldMap,
} from './pkg-migration-map.ts'

/** 单个工作流的旧事件样本 */
export interface MigrationWorkflowSample {
  readonly workflow: ParticleWorkflow
  readonly events: readonly ParticleEvent[]
}

/** 迁移选项：与 T3 归一化口径一致（now 仅供由 ts 推导 age） */
export type MigrationCarrierOptions = ParticleNormalizeOptions

const PATH_TOKEN_RE = /([A-Za-z0-9_]+)|\[(\d+)\]/g
const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v)

const isPresent = (v: unknown): boolean => v !== undefined && v !== null && v !== ''

/** 点分 / 数组下标旧字段路径切片 */
function parsePath(source: string): readonly (string | number)[] {
  const parts: (string | number)[] = []
  for (const m of source.matchAll(PATH_TOKEN_RE)) {
    const key = m[1]
    if (key !== undefined) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new Error(`migrateToParticleCarrier: 非法字段路径「${source}」`)
      }
      parts.push(key)
    } else if (m[2] !== undefined) {
      parts.push(Number(m[2]))
    }
  }
  if (parts.length === 0) throw new Error(`migrateToParticleCarrier: 非法字段路径「${source}」`)
  return parts
}

/** 只读按路径取值，不沿原型链回退 */
function readPath(root: ParticleEvent, parts: readonly (string | number)[]): unknown {
  let cur: unknown = root
  for (const seg of parts) {
    if (!cur || typeof cur !== 'object') return undefined
    if (typeof seg === 'string') {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined
      cur = (cur as Record<string, unknown>)[seg]
    } else {
      if (!Array.isArray(cur) || seg >= cur.length) return undefined
      cur = cur[seg]
    }
  }
  return cur
}

/** 旧事件类型值 → T3 六类闭表；不做猜测式兜底 */
function resolveKind(
  raw: unknown,
  workflow: ParticleWorkflow,
  source: string,
  kindAliases: Readonly<Record<string, ParticleEventKind>>,
): ParticleEventKind {
  const key = String(raw).trim().toLowerCase()
  const kind = Object.prototype.hasOwnProperty.call(kindAliases, key) ? kindAliases[key] : undefined
  if (!kind) {
    throw new Error(`migrateToParticleCarrier: 工作流「${workflow}」未知事件类型「${String(raw)}」（字段 ${source}）`)
  }
  return kind
}

/**
 * 依 S10 字段映射把一条旧工作流事件只读解析为 T3 通用事件。
 * 属性按 S10 有序映射取值（作者 > 适配层 > 派生），workflow 以分派键为权威。
 */
function resolveGenericEvent(
  workflow: ParticleWorkflow,
  wfMap: WorkflowFieldMap,
  raw: ParticleEvent,
): ParticleEvent {
  if (!isPlainObject(raw)) {
    throw new Error('migrateToParticleCarrier: event 必须是普通对象')
  }
  const generic: ParticleEvent = { workflow }
  for (const attr of POINT_ATTRIBUTE_KEYS) {
    if (attr === 'workflow') continue
    for (const entry of wfMap.byAttribute[attr]) {
      const value = readPath(raw, parsePath(entry.source))
      if (!isPresent(value)) continue
      generic[attr] = attr === 'kind'
        ? resolveKind(value, workflow, entry.source, wfMap.kindAliases)
        : value
      break
    }
  }
  if (generic.kind === undefined) {
    throw new Error(`migrateToParticleCarrier: 工作流「${workflow}」事件缺少可识别类型`)
  }
  return generic
}

/** 取 S10 编译映射（由调用方所给作者清单现编，不缓存全局态） */
function resolveFieldMap(
  manifestsOrMap: readonly AuthorManifestInput[] | FieldMap,
): FieldMap {
  if (Array.isArray(manifestsOrMap)) return buildFieldMap(manifestsOrMap)
  if (!Array.isArray(manifestsOrMap) && manifestsOrMap
    && 'schema' in manifestsOrMap && manifestsOrMap.schema === 'aziya.geo.v1'
    && isPlainObject(manifestsOrMap.workflows)) {
    return manifestsOrMap as FieldMap
  }
  throw new Error('migrateToParticleCarrier: 必须提供 S10 作者清单或编译后的 FieldMap')
}

/**
 * 按 S10 映射表把六个工作流样本（会话/消息/输入/工具/上下文/文件）转成 aziya.geo.v1 载体。
 * 入参可为单个样本或样本数组；返回全新 DataCarrier，旧工作流输出逐字节不受影响。
 */
export function migrateToParticleCarrier(
  samples: MigrationWorkflowSample | readonly MigrationWorkflowSample[],
  manifestsOrMap: readonly AuthorManifestInput[] | FieldMap,
  options: MigrationCarrierOptions = {},
): DataCarrier {
  const fieldMap = resolveFieldMap(manifestsOrMap)
  const list: readonly MigrationWorkflowSample[] = Array.isArray(samples) ? samples : [samples]
  if (list.length === 0) {
    throw new Error('migrateToParticleCarrier: 缺项——必须提供至少一个工作流样本')
  }

  const seen = new Set<ParticleWorkflow>()
  const genericEvents: ParticleEvent[] = []
  for (const sample of list) {
    if (!isPlainObject(sample) || typeof sample.workflow !== 'string'
      || !Object.prototype.hasOwnProperty.call(fieldMap.workflows, sample.workflow)) {
      throw new Error(`migrateToParticleCarrier: 未知工作流「${String(isPlainObject(sample) ? sample.workflow : sample)}」`)
    }
    const workflow = sample.workflow as ParticleWorkflow
    if (seen.has(workflow)) throw new Error(`migrateToParticleCarrier: 工作流重复「${workflow}」`)
    seen.add(workflow)
    if (!Array.isArray(sample.events) || sample.events.length === 0) {
      throw new Error(`migrateToParticleCarrier: 缺项——工作流「${workflow}」的 events 必须是非空事件列表`)
    }
    const wfMap = fieldMap.workflows[workflow]
    for (const raw of sample.events) {
      genericEvents.push(resolveGenericEvent(workflow, wfMap, raw))
    }
  }

  return events_to_carrier(genericEvents, options)
}
