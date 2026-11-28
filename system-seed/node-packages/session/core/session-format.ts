/**
 * session-format.ts — task-3 会话事件流格式（DSH 对齐）。
 *
 * 结构（对齐 DSH `session-persistence` 与 `session-format-v0-to-v1/codec.ts`）：
 *   <dir>/manifest.json      = { id, version, createdAt }   （一次建，之后不动）
 *   <dir>/stream.v<N>.jsonl  = 逐行 event，每行 { type, seq, time, data, sourceEventSeqs? }
 *
 * v1 事件类型（raw delta 流；打包 run 留 v2）：
 *   text-delta / reasoning-delta / tool-call-delta / turn/end
 *
 * 承重保证（写侧硬保证，读侧 fail-closed）：
 *   ① seq 严格连续（从 0 起，无洞）；
 *   ② turn/end 永不留洞（read 时 turn 边界不可丢）；
 *   ③ 版本闸：manifest.version != SESSION_FORMAT_VERSION ⇒ refuse（fail-closed，
 *      「新代写档本代拒」，防写坏）；
 *   ④ 未知事件类型 ⇒ refuse（除非 ignorable 标记，留待后续）。
 */
export const SESSION_FORMAT_VERSION = 1

export const EVENT_TYPES = {
  textDelta: 'text-delta',
  reasoningDelta: 'reasoning-delta',
  toolCallDelta: 'tool-call-delta',
  turnEnd: 'turn/end',
  /** 整条会话消息（迁移旧 sessions/*.json 用；data=原 message 对象，lossless）。 */
  message: 'message',
} as const

export type SessionEventType = (typeof EVENT_TYPES)[keyof (typeof EVENT_TYPES)]

/** 一行事件（jsonl 一行一个）。seq 由写者给，连续由 append 硬保证。 */
export interface SessionEvent {
  type: SessionEventType
  seq: number
  time: number // ms
  data: Record<string, unknown>
  /** fork 源范围 [start,end]（严格递增引用）。v2 起用。 */
  sourceEventSeqs?: number[][]
}

export type TextDeltaData = { text: string }
export type ReasoningDeltaData = { reasoning: string }
export type ToolCallDeltaData = { id: string; name: string; argumentsDelta: string }
export type TurnEndData = {}

export function isTurnEnd(e: SessionEvent): boolean {
  return e.type === EVENT_TYPES.turnEnd
}

/** manifest 形状。fork 子会话带 `isSeeded` + `parentSession`；迁移档带 `docMeta`。 */
export interface SessionManifest {
  id: string
  version: number
  createdAt: number
  cwd?: string
  /** 是“分叉播种”出来的会话（继承源前缀），true。 */
  isSeeded?: boolean
  /** 分叉来源会话 id（仅 isSeeded 会话有）。 */
  parentSession?: string
  /**
   * v0 迁移的旧 `sessions/<id>.json` 整文档去掉 `messages` 后的其余顶层字段
   *（`version`(锁)/`updatedAt`/`cwd`/`meta`… 全保），读时拼回完整旧文档。
   */
  docMeta?: Record<string, unknown>
}

export const STREAM_FILE = (version: number): string => `stream.v${version}.jsonl`
export const MANIFEST_FILE = 'manifest.json'

export class SessionFormatError extends Error {
  constructor(message: string) {
    super(message)
  }
}

/** 未知事件类型 / 坏版本 / seq 不连续等，统一 fail-closed 拒。 */
export class SessionRefuseError extends SessionFormatError {}
