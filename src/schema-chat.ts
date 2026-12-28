/**
 * schema-chat.ts — T06：聊天域三份 Schema（chat.message / chat.session / chat.context）。
 * ============================================================================
 * 只做「定义 + 登记 + 包装助手」：登记走 core-schema-registry.ts 的 defineSchema（共享
 * 注册表一字未动；聚合接线是 T09 的事）。字段口径全部取自真实落库形状：
 *
 * · chat.session —— src/core-data-io.ts decideChannelImports 的 accepted 分支十格全集
 *   （id/name/description/isDM/peerId/peerName/pinned/members/messages/settings）；
 *   必填四格 = 该分支真正校验过的格（name 非空串、members/messages 必须是数组）加 always
 *   在场的 id。
 * · chat.message —— node-packages/chat/core/chat-queue-store.ts 的 QueuedChatMessage 六格
 *   （id/sessionId/text/payload/createdAt/pushing）加 chat 包内消息读数口径
 *   node-packages/chat/core/chat-stats.ts StatMessage 的 role/content 两格；
 *   必填三格 = 队列每条必写的 id/sessionId/createdAt。
 * · chat.context —— node-packages/chat/core/chat-governance-policy.ts 的 ChatAdmissionContext
 *   （sender/strength/reason/ruleHits/whitelist/unlistedAddressed）加 buildChatToolActionPayload
 *   落进 .aziya/chat-actions.json 的入账事实（policyVersion/stage/waitingOn/tool/mode/
 *   argsBrief/reviewDeadlineAt）；必填五格 = 唯一拼装口每次必写的
 *   sender/strength/policyVersion/stage/waitingOn。
 *
 * 载体包装用 core-data-carrier.ts 的 createTypedCarrier（裸值路径不经过这里，零影响）。
 */
import { defineSchema, type Schema } from "./core-schema-registry.ts"
import { createTypedCarrier, isDataCarrier, type DataCarrier, type TypedCarrier } from "./core-data-carrier.ts"

/** 聊天消息：队列六格 + 读数两格；必填 = id/sessionId/createdAt */
export const CHAT_MESSAGE_SCHEMA: Schema = defineSchema("chat.message", [
  { name: "id", type: "string", required: true },
  { name: "sessionId", type: "string", required: true },
  { name: "role", type: "string" },
  { name: "content", type: "string" },
  { name: "text", type: "string" },
  { name: "payload", type: "json" },
  { name: "createdAt", type: "number", required: true },
  { name: "pushing", type: "boolean" },
])

/** 会话（频道/单聊档案）：core-data-io accepted 分支十格；必填 = id/name/members/messages */
export const CHAT_SESSION_SCHEMA: Schema = defineSchema("chat.session", [
  { name: "id", type: "string", required: true },
  { name: "name", type: "string", required: true },
  { name: "description", type: "string" },
  { name: "isDM", type: "boolean" },
  { name: "peerId", type: "string" },
  { name: "peerName", type: "string" },
  { name: "pinned", type: "boolean" },
  { name: "members", type: "json", required: true },
  { name: "messages", type: "json", required: true },
  { name: "settings", type: "json" },
])

/** 上下文（准入 + 入账事实）：必填五格 = 唯一拼装口每次必写的事实 */
export const CHAT_CONTEXT_SCHEMA: Schema = defineSchema("chat.context", [
  { name: "sender", type: "string", required: true },
  { name: "strength", type: "string", required: true },
  { name: "policyVersion", type: "string", required: true },
  { name: "ruleHits", type: "json" },
  { name: "stage", type: "string", required: true },
  { name: "waitingOn", type: "string", required: true },
  { name: "reason", type: "string" },
  { name: "tool", type: "string" },
  { name: "mode", type: "string" },
  { name: "argsBrief", type: "string" },
  { name: "reviewDeadlineAt", type: "number" },
  { name: "whitelist", type: "string" },
  { name: "unlistedAddressed", type: "string" },
])

/** 按 chat.message 校验并包装（类型不符/缺必填/未知字段一律抛错） */
export function wrapChatMessage(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(CHAT_MESSAGE_SCHEMA, values)
}

/** 按 chat.session 校验并包装 */
export function wrapChatSession(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(CHAT_SESSION_SCHEMA, values)
}

/** 按 chat.context 校验并包装 */
export function wrapChatContext(values: Record<string, unknown>): TypedCarrier {
  return createTypedCarrier(CHAT_CONTEXT_SCHEMA, values)
}

/** 判别：是不是 chat.* 命名空间的类型化载体（其它载体/裸值一律 false） */
export function isChatCarrier(v: unknown): boolean {
  if (!isDataCarrier(v)) return false
  const ref = (v as TypedCarrier).schemaRef
  return typeof ref === "string" && ref.startsWith("chat.")
}

/**
 * 拆包：chat.* 载体 → detail 层裸记录（下游按原裸值口径读）；
 * 不是 chat.* 载体（含别的 schema 的载体、一切裸值）→ 原样返回，一个字节不动。
 */
export function unwrapChatCarrier(v: unknown): unknown {
  if (!isChatCarrier(v)) return v
  const rec = (v as DataCarrier).levels?.detail?.[0]
  return rec && typeof rec === "object" ? rec : v
}
