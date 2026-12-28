/**
 * chat-typed-boundary.ts — T06：聊天节点边界（消息入图/出图）的 TypedCarrier 挂点。
 * ============================================================================
 * 口径（票面）：用 src/core-data-carrier.ts 的 createTypedCarrier 在聊天节点边界校验并
 * 包装；裸值路径保留兼容，不得破坏现有行为。三条规则写成三个分支：
 *
 * 入图（intoGraph）：
 *   · 已是数据载体（含 chat.* 与其它 schema）→ 原样穿回（不二次包装、不抢别家的场）；
 *   · 普通记录 → 按对应 Schema 校验并包装成 TypedCarrier；类型不符/缺必填/未知字段
 *     在边界就抛（脏数据不进图）；
 *   · 其余一律裸值（字符串/数字/布尔/null/undefined/数组/类实例…）→ 原样穿回，
 *     这就是「裸值路径保留兼容」：今天图里流过的东西一个都不被拦。
 * 出图（outOfGraph）：chat.* 载体拆回 detail 层裸记录（下游按原裸值口径读，往返等值）；
 *   其它载体与一切裸值原样返回。
 *
 * 本模块零副作用、纯函数；谁在运行期调用它（哪些节点在哪个端口挂入图/出图）由后续
 * 聚合票接线，本票只保证边界本体可导入、可校验、可拆包。
 */
import { createTypedCarrier, isDataCarrier } from "../../../src/core-data-carrier.ts"
import type { Schema } from "../../../src/core-schema-registry.ts"
import {
  CHAT_CONTEXT_SCHEMA,
  CHAT_MESSAGE_SCHEMA,
  CHAT_SESSION_SCHEMA,
  unwrapChatCarrier,
} from "../../../src/schema-chat.ts"

/** 与 createTypedCarrier 同一判据：只有普通对象才进 Schema 校验，其余都是裸值 */
function isPlainRecord(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false
  const proto = Object.getPrototypeOf(v)
  return proto === Object.prototype || proto === null
}

function intoGraph(schema: Schema, value: unknown): unknown {
  if (isDataCarrier(value)) return value
  if (isPlainRecord(value)) return createTypedCarrier(schema, value)
  return value
}

/** 消息入图：裸记录 → 校验并包装成 chat.message 载体；载体/裸值原样穿回 */
export function chatMessageIntoGraph(value: unknown): unknown {
  return intoGraph(CHAT_MESSAGE_SCHEMA, value)
}

/** 消息出图：chat.message 载体 → 拆回裸记录；其余原样 */
export function chatMessageOutOfGraph(value: unknown): unknown {
  return unwrapChatCarrier(value)
}

/** 会话入图 */
export function chatSessionIntoGraph(value: unknown): unknown {
  return intoGraph(CHAT_SESSION_SCHEMA, value)
}

/** 会话出图 */
export function chatSessionOutOfGraph(value: unknown): unknown {
  return unwrapChatCarrier(value)
}

/** 上下文入图 */
export function chatContextIntoGraph(value: unknown): unknown {
  return intoGraph(CHAT_CONTEXT_SCHEMA, value)
}

/** 上下文出图 */
export function chatContextOutOfGraph(value: unknown): unknown {
  return unwrapChatCarrier(value)
}
