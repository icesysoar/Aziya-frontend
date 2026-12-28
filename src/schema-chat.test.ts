// schema-chat.test.ts — T06 聊天/上下文数据接入 Houdini 数据类型路线。
// 验收口径（票面原文）：chat.message 字段数≥8；类型不符抛错；缺必填抛错；裸值路径零回归；
// 另锁三份 Schema 的落库口径来源（chat.session=core-data-io accepted 分支 / chat.message=QueuedChatMessage+StatMessage /
// chat.context=chat-governance-policy 准入上下文与入账载荷）与聊天节点边界（入图/出图）的 TypedCarrier 往返。
import { describe, expect, it, beforeEach } from "vitest"
import { createPinia, setActivePinia } from "pinia"

import { getSchema } from "./core-schema-registry.ts"
import { readAttribute } from "./core-data-carrier.ts"
import {
  CHAT_CONTEXT_SCHEMA,
  CHAT_MESSAGE_SCHEMA,
  CHAT_SESSION_SCHEMA,
  isChatCarrier,
  unwrapChatCarrier,
  wrapChatContext,
  wrapChatMessage,
  wrapChatSession,
} from "./schema-chat.ts"
import {
  chatContextIntoGraph,
  chatContextOutOfGraph,
  chatMessageIntoGraph,
  chatMessageOutOfGraph,
  chatSessionIntoGraph,
  chatSessionOutOfGraph,
} from "../node-packages/chat/core/chat-typed-boundary.ts"
import { useChatQueueStore } from "../node-packages/chat/core/chat-queue-store.ts"

/** 一条合法 chat.message（六格队列口径 + 两格读数口径都填齐） */
function validMessage() {
  return {
    id: "msg-1",
    sessionId: "sess-1",
    role: "user",
    content: "你好",
    text: "你好",
    payload: { images: [], skillPrompt: "" },
    createdAt: 1703500000000,
    pushing: false,
  }
}

describe("T06 三份 Schema 注册（src/schema-chat.ts 可导入、登记进共享注册表）", () => {
  it("1. chat.message / chat.session / chat.context 都在注册表里且名字对得上", () => {
    expect(getSchema("chat.message")).toBeDefined()
    expect(getSchema("chat.session")).toBeDefined()
    expect(getSchema("chat.context")).toBeDefined()
    expect(getSchema("chat.message")?.name).toBe("chat.message")
    expect(getSchema("chat.session")?.name).toBe("chat.session")
    expect(getSchema("chat.context")?.name).toBe("chat.context")
    expect(CHAT_MESSAGE_SCHEMA.name).toBe("chat.message")
    expect(CHAT_SESSION_SCHEMA.name).toBe("chat.session")
    expect(CHAT_CONTEXT_SCHEMA.name).toBe("chat.context")
  })

  it("2. chat.message 字段数 ≥ 8，且含队列口径六格（QueuedChatMessage）与读数口径两格（StatMessage）", () => {
    const names = CHAT_MESSAGE_SCHEMA.fields.map((f) => f.name)
    expect(names.length).toBeGreaterThanOrEqual(8)
    for (const required of ["id", "sessionId", "text", "payload", "createdAt", "pushing"]) {
      expect(names, `chat.message 缺队列口径字段 ${required}`).toContain(required)
    }
    for (const required of ["role", "content"]) {
      expect(names, `chat.message 缺读数口径字段 ${required}`).toContain(required)
    }
  })

  it("3. chat.session 字段集 = core-data-io accepted 分支全集（10 格）", () => {
    const names = CHAT_SESSION_SCHEMA.fields.map((f) => f.name).sort()
    expect(names).toEqual([
      "description", "isDM", "id", "members", "messages", "name", "peerId", "peerName", "pinned", "settings",
    ].sort())
  })

  it("4. chat.context 含治理入账五件必填事实（sender/strength/policyVersion/stage/waitingOn）", () => {
    const names = CHAT_CONTEXT_SCHEMA.fields.map((f) => f.name)
    for (const required of ["sender", "strength", "policyVersion", "stage", "waitingOn"]) {
      expect(names, `缺治理字段 ${required}`).toContain(required)
    }
    const requiredSet = CHAT_CONTEXT_SCHEMA.fields.filter((f) => f.required).map((f) => f.name).sort()
    expect(requiredSet).toEqual(["policyVersion", "sender", "stage", "strength", "waitingOn"])
  })
})

describe("T06 chat.message TypedCarrier（createTypedCarrier 校验并包装）", () => {
  it("5. 合法消息 → 类型化载体：schemaRef=chat.message，detail 层可回读", () => {
    const carrier = wrapChatMessage(validMessage())
    expect(carrier.__carrier__).toBe("aziya.geo.v1")
    expect(carrier.schemaRef).toBe("chat.message")
    const got = readAttribute(carrier, "detail", 0, "id")
    expect(got.foundAt).toBe("detail")
    expect(got.value).toBe("msg-1")
  })

  it("6. 类型不符抛错（id 给了数字）", () => {
    const bad = { ...validMessage(), id: 123 }
    expect(() => wrapChatMessage(bad)).toThrow(/类型不符/)
    expect(() => wrapChatMessage(bad)).toThrow(/chat\.message/)
  })

  it("7. 缺必填抛错（缺 sessionId 与 createdAt）", () => {
    const { sessionId: _s, createdAt: _c, ...rest } = validMessage()
    expect(() => wrapChatMessage(rest)).toThrow(/缺少必填字段/)
    expect(() => wrapChatMessage(rest)).toThrow(/sessionId|createdAt/)
  })

  it("8. 未知字段抛错（边界不把来路不明的键放进载体）", () => {
    const bad = { ...validMessage(), mystery: 1 }
    expect(() => wrapChatMessage(bad)).toThrow(/未知字段/)
  })
})

describe("T06 chat.session / chat.context 载体", () => {
  it("9. chat.session 合法档案 → 载体；必填（id/name/members/messages）缺一即抛", () => {
    const session = {
      id: "ch-1", name: "资料组", description: "", isDM: false, peerId: "", peerName: "",
      pinned: false, members: ["u1", "u2"], messages: [{ id: "m1" }], settings: { theme: "dark" },
    }
    const carrier = wrapChatSession(session)
    expect(carrier.schemaRef).toBe("chat.session")
    expect(readAttribute(carrier, "detail", 0, "name").value).toBe("资料组")
    const { name: _n, ...noName } = session
    expect(() => wrapChatSession(noName)).toThrow(/缺少必填字段/)
    const { members: _m, ...noMembers } = session
    expect(() => wrapChatSession(noMembers)).toThrow(/缺少必填字段/)
  })

  it("10. chat.context 合法准入上下文 → 载体；缺 sender 抛错；ruleHits 走 json 格", () => {
    const ctx = {
      sender: "local", strength: "explicit", policyVersion: "fp-1", ruleHits: ["r1", "r2"],
      stage: "queued", waitingOn: "runner", reason: "", tool: "shell_run", mode: "auto",
      argsBrief: "shell_run {}", whitelist: "", unlistedAddressed: "ignore",
    }
    const carrier = wrapChatContext(ctx)
    expect(carrier.schemaRef).toBe("chat.context")
    expect(readAttribute(carrier, "detail", 0, "ruleHits").value).toEqual(["r1", "r2"])
    const { sender: _s, ...noSender } = ctx
    expect(() => wrapChatContext(noSender)).toThrow(/缺少必填字段/)
  })
})

describe("T06 聊天节点边界（消息入图/出图）挂 TypedCarrier", () => {
  it("11. 入图：裸记录 → 校验并包装；出图：包装 → 拆回裸记录（往返等值）", () => {
    const raw = validMessage()
    const wrapped = chatMessageIntoGraph(raw)
    expect(isChatCarrier(wrapped)).toBe(true)
    expect((wrapped as { schemaRef?: string }).schemaRef).toBe("chat.message")
    const unwrapped = chatMessageOutOfGraph(wrapped)
    expect(unwrapped).toEqual(raw)
  })

  it("12. 入图校验：类型不符/缺必填在边界就抛（不把脏数据放进图里）", () => {
    expect(() => chatMessageIntoGraph({ ...validMessage(), createdAt: "not-a-number" })).toThrow(/类型不符/)
    expect(() => chatMessageIntoGraph({ id: "x" })).toThrow(/缺少必填字段/)
  })

  it("13. 裸值路径零回归：字符串/数字/null/undefined/布尔/数组原样穿过，不被包装也不被拒", () => {
    expect(chatMessageIntoGraph("hello")).toBe("hello")
    expect(chatMessageIntoGraph(42)).toBe(42)
    expect(chatMessageIntoGraph(null)).toBe(null)
    expect(chatMessageIntoGraph(undefined)).toBe(undefined)
    expect(chatMessageIntoGraph(true)).toBe(true)
    const arr = ["a", "b"]
    expect(chatMessageIntoGraph(arr)).toBe(arr)
    expect(chatMessageOutOfGraph("hello")).toBe("hello")
    expect(chatMessageOutOfGraph(7)).toBe(7)
    const once = chatMessageIntoGraph(validMessage())
    expect(chatMessageIntoGraph(once)).toBe(once)
  })

  it("14. session/context 边界同款：入图包装、出图拆回、裸值穿回", () => {
    const session = { id: "ch-9", name: "群", members: [], messages: [] }
    const inS = chatSessionIntoGraph(session)
    expect(isChatCarrier(inS)).toBe(true)
    expect(chatSessionOutOfGraph(inS)).toEqual(session)
    expect(chatSessionIntoGraph("raw")).toBe("raw")
    const ctx = { sender: "local", strength: "explicit", policyVersion: "v", stage: "idle", waitingOn: "" }
    const inC = chatContextIntoGraph(ctx)
    expect(isChatCarrier(inC)).toBe(true)
    expect(chatContextOutOfGraph(inC)).toEqual(ctx)
    expect(chatContextOutOfGraph("raw")).toBe("raw")
  })

  it("15. 出图只拆 chat.* 载体；别的载体（如 wq.alpha）与普通裸记录都不动", () => {
    const foreign = { __carrier__: "aziya.geo.v1", schemaRef: "wq.alpha", levels: { detail: { 0: { alpha_id: "a" } } } }
    expect(chatMessageOutOfGraph(foreign)).toBe(foreign)
    const plain = { role: "assistant", content: "hi" }
    expect(chatMessageOutOfGraph(plain)).toBe(plain)
  })
})

describe("T06 裸值路径零回归（队列存储形状不变）", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it("16. enqueue/takeFirst 仍存裸 QueuedChatMessage（六格、无载体壳），跨会话隔离不破", () => {
    const store = useChatQueueStore()
    const id = store.enqueue({ images: ["a.png"] }, "sess-A", "第一条")
    store.enqueue({ images: [] }, "sess-B", "别会话的")
    expect(store.items).toHaveLength(2)
    const item = store.items.find((x) => x.id === id)
    expect(item).toBeDefined()
    expect(Object.keys(item!).sort()).toEqual(["createdAt", "id", "payload", "pushing", "sessionId", "text"])
    expect((item as Record<string, unknown>).__carrier__).toBeUndefined()
    expect(item!.pushing).toBe(false)
    const taken = store.takeFirst("sess-A")
    expect(taken?.id).toBe(id)
    expect(store.listFor("sess-B")).toHaveLength(1)
    expect(store.takeFirst("sess-C")).toBeNull()
  })
})

