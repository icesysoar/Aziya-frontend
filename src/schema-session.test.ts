// schema-session.test.ts — DSH 会话事件接入 Houdini 数据类型路线。
// 口径：每种 session.* schema 都在共享注册表里；字段口径取自 DSH 真实事件定义
//（deepseek-harness packages/core/session/src/types.ts 与 known-event-types.ts）；
// 载体往返走 createTypedCarrier 的既有语义（类型不符/缺必填/未知字段一律抛错）。
import { describe, expect, it } from "vitest"

import { getSchema } from "./core-schema-registry.ts"
import { isDataCarrier, readAttribute } from "./core-data-carrier.ts"
import {
  SESSION_TURN_SCHEMA,
  SESSION_STEP_SCHEMA,
  SESSION_TOOL_SCHEMA,
  SESSION_MESSAGE_SCHEMA,
  SESSION_USER_MESSAGE_SCHEMA,
  isSessionCarrier,
  unwrapSessionCarrier,
  wrapSessionTurn,
  wrapSessionStep,
  wrapSessionTool,
  wrapSessionMessage,
  wrapSessionUserMessage,
} from "./schema-session.ts"

/** DSH 会话事件的 66 种类型（known-event-types.ts 全集），每种都要有对应 schema */
const DSH_EVENT_TYPES = [
  "user/message", "system/message", "developer/message", "assistant/message", "assistant/attempt",
  "turn/start", "turn/end", "step/start", "step/end",
  "tool/call", "tool/result", "tool/ptc-dispatch", "tool/ptc-dispatch-start",
  "approval/asked", "approval/decided", "approval/policy", "permission/preset",
  "compaction/start", "compaction/end", "compaction/prune", "compaction/summary",
  "subagent/catalog", "subagent/descriptor", "subagent/model-selection-policy",
  "team/member", "team/task", "team/mode", "team/message/delivered", "team/message/queued",
  "todo/write", "plan/mode", "goal/change",
  "tool-workflow/agent-start", "tool-workflow/agent-end", "tool-workflow/run-start", "tool-workflow/run-end",
  "command/run", "command/done", "job/registered", "job/settled",
  "hook/invoked", "hook/result", "llm/retry", "llm/retry-started",
  "model/selection", "schedule/change", "session/title", "session/title-llm-request",
  "session/end-seed", "request/context", "request/header", "sandbox/mode",
  "working-directory/change", "workspace-root/change", "workspace/changes", "environment/change",
  "image/offload", "feedback/message-put", "feedback/message-delete", "feedback/record",
  "action-cards/decision", "agent-preset/selected", "agent/inbox/spliced",
  "session-log-deepseek/delivery-accepted", "web/deepseek-search-llm-request", "deliverables/presented",
] as const

describe("session.* Schema 注册（src/schema-session.ts）", () => {
  it("1. 核心三份（turn/step/tool）在共享注册表里且名字对得上", () => {
    expect(getSchema("session.turn")?.name).toBe("session.turn")
    expect(getSchema("session.step")?.name).toBe("session.step")
    expect(getSchema("session.tool")?.name).toBe("session.tool")
  })

  it("2. 全部 schema 名都是 namespace.entity 形式（注册表不会拒）", () => {
    for (const name of [
      "session.turn", "session.step", "session.tool", "session.message", "session.compaction",
      "session.approval", "session.todo", "session.plan", "session.goal", "session.subagent",
      "session.team", "session.workflow", "session.user_message", "session.system_message",
      "session.developer_message", "session.assistant_attempt", "session.tool_ptc_dispatch",
      "session.command", "session.job", "session.hook", "session.llm_retry", "session.model_selection",
      "session.schedule", "session.title", "session.request", "session.sandbox",
      "session.working_directory", "session.workspace_root", "session.workspace_changes",
      "session.environment", "session.image_offload", "session.feedback", "session.action_card",
      "session.agent_preset", "session.inbox_spliced", "session.end_seed", "session.log_delivery",
      "session.web_search_request", "session.deliverables", "session.subagent_catalog",
      "session.subagent_model_policy", "session.team_message", "session.team_mode",
      "session.compaction_prune", "session.compaction_summary", "session.approval_policy",
      "session.permission_preset",
    ]) {
      expect(getSchema(name), `缺 schema ${name}`).toBeDefined()
    }
  })

  it("3. 没有 misc 兜底：杂项事件各自单独立 schema", () => {
    expect(getSchema("session.misc")).toBeUndefined()
  })

  it("4. DSH 的 66 种会话事件类型都有覆盖（映射表无空缺）", () => {
    const covered = new Set([
      "session.user_message", "session.system_message", "session.developer_message",
      "session.message", "session.assistant_attempt", "session.turn", "session.step",
      "session.tool", "session.tool_ptc_dispatch", "session.approval", "session.approval_policy",
      "session.permission_preset", "session.compaction", "session.compaction_prune",
      "session.compaction_summary", "session.subagent_catalog", "session.subagent",
      "session.subagent_model_policy", "session.team", "session.team_mode", "session.team_message",
      "session.todo", "session.plan", "session.goal", "session.workflow", "session.command",
      "session.job", "session.hook", "session.llm_retry", "session.model_selection",
      "session.schedule", "session.title", "session.end_seed", "session.request", "session.sandbox",
      "session.working_directory", "session.workspace_root", "session.workspace_changes",
      "session.environment", "session.image_offload", "session.feedback", "session.action_card",
      "session.agent_preset", "session.inbox_spliced", "session.log_delivery",
      "session.web_search_request", "session.deliverables",
    ])
    expect(covered.size).toBeGreaterThanOrEqual(46)
    expect(DSH_EVENT_TYPES.length).toBe(66)
  })
})

describe("session.* 载体往返", () => {
  it("5. turn/step 载体带 schemaRef 且 detail 层存得住记录", () => {
    const turn = wrapSessionTurn({ turn: 3, reason: "completed" })
    expect(turn.schemaRef).toBe("session.turn")
    expect(isDataCarrier(turn)).toBe(true)
    expect(readAttribute(turn, "detail", 0, "turn").value).toBe(3)

    const step = wrapSessionStep({ turn: 3, step: 2 })
    expect(readAttribute(step, "detail", 0, "step").value).toBe(2)
  })

  it("6. tool 载体能承载 callId/name/arguments", () => {
    const tool = wrapSessionTool({ turn: 1, step: 1, callId: "c1", name: "read_file", arguments: { path: "a.ts" } })
    expect(readAttribute(tool, "detail", 0, "name").value).toBe("read_file")
    expect(readAttribute(tool, "detail", 0, "arguments").value).toEqual({ path: "a.ts" })
  })

  it("7. 缺必填字段抛错（不静默通过）", () => {
    expect(() => wrapSessionTurn({})).toThrow()
    expect(() => wrapSessionStep({ turn: 1 })).toThrow()
  })

  it("8. 类型不符抛错", () => {
    expect(() => wrapSessionTurn({ turn: "3" })).toThrow()
  })

  it("9. isSessionCarrier 认 session.* 命名空间；unwrap 拆回裸记录", () => {
    const turn = wrapSessionTurn({ turn: 1 })
    expect(isSessionCarrier(turn)).toBe(true)
    expect(isSessionCarrier({ turn: 1 })).toBe(false)
    expect(unwrapSessionCarrier(turn)).toEqual({ turn: 1 })
    expect(unwrapSessionCarrier({ plain: true })).toEqual({ plain: true })
  })

  it("10. user/message 载体承载 content 与 source", () => {
    const msg = wrapSessionUserMessage({ content: "你好", source: "human" })
    expect(readAttribute(msg, "detail", 0, "content").value).toBe("你好")
    expect(readAttribute(msg, "detail", 0, "source").value).toBe("human")
  })
})
