// chat-port-types.test.ts — T06 票第 4 条：PORT_TYPES 体系新增 chat.* 具名端口类型，
// 接入 portTypeCheck 兼容矩阵（口径照 wq.* 先例：V 族 / rect / castTo 只放 JSON）。
// 同时锁「只增不改」：既有类型（STRING/DATA/JSON/wq.*）的色/形/castTo 与连线判据零变化。
import { describe, expect, it } from "vitest"
import {
  PORT_TYPES,
  checkCompatible,
  familyOf,
  getPortColor,
  getPortShape,
  isNamedPortType,
  portTypeCheck,
} from "./node-port-types.ts"

const CHAT_TYPES = ["chat.message", "chat.session", "chat.context"] as const

describe("T06 chat.* 端口类型注册", () => {
  it("1. 三个 chat.* 类型都在 PORT_TYPES：V 族 / rect / castTo 只放 JSON / token 颜色", () => {
    for (const name of CHAT_TYPES) {
      const def = (PORT_TYPES as Record<string, any>)[name]
      expect(def, `缺类型 ${name}`).toBeDefined()
      expect(def.family).toBe("V")
      expect(def.shape).toBe("rect")
      expect(def.castTo).toEqual(["JSON"])
      expect(def.color).toBe(`var(--an-type-datatype-${name})`)
    }
  })

  it("2. 颜色/形状/族查询接口都能认到（与 wq.* 同一套消费口）", () => {
    for (const name of CHAT_TYPES) {
      expect(getPortColor(name)).toBe(`var(--an-type-datatype-${name})`)
      expect(getPortShape(name)).toBe("rect")
      expect(familyOf(name)).toBe("V")
      expect(isNamedPortType(name)).toBe(true)
    }
  })
})

describe("T06 portTypeCheck 兼容矩阵接入 chat.*", () => {
  it("3. 同型直连放行（三种各自自连）", () => {
    for (const name of CHAT_TYPES) {
      const r = portTypeCheck(name, name)
      expect(r.ok, `${name} 自连被拒：${r.reason}`).toBe(true)
    }
  })

  it("4. chat.* 到 JSON 放行（显式 cast）；到 STRING / DATA 拒绝（不隐式转文本口）", () => {
    for (const name of CHAT_TYPES) {
      expect(portTypeCheck(name, "JSON").ok, `${name} 到 JSON`).toBe(true)
      const toStr = portTypeCheck(name, "STRING")
      expect(toStr.ok, `${name} 到 STRING 应拒`).toBe(false)
      expect(String(toStr.reason)).toContain(name)
      expect(portTypeCheck(name, "DATA").ok, `${name} 到 DATA 应拒`).toBe(false)
    }
  })

  it("5. STRING/DATA 到 chat.* 拒绝（具名类型不走泛型 sink 通道）", () => {
    for (const name of CHAT_TYPES) {
      expect(portTypeCheck("STRING", name).ok, `STRING 到 ${name} 应拒`).toBe(false)
      expect(portTypeCheck("DATA", name).ok, `DATA 到 ${name} 应拒`).toBe(false)
    }
  })

  it("6. chat.* 跨语义互拒（message / session / context 互不相同）", () => {
    expect(portTypeCheck("chat.message", "chat.session").ok).toBe(false)
    expect(portTypeCheck("chat.session", "chat.message").ok).toBe(false)
    expect(portTypeCheck("chat.context", "chat.message").ok).toBe(false)
    expect(portTypeCheck("chat.message", "chat.context").ok).toBe(false)
  })

  it("7. checkCompatible 同口径（拖拽侧判据与 portTypeCheck 一致）", () => {
    expect(checkCompatible("chat.message", "chat.message")).toBe(true)
    expect(checkCompatible("chat.message", "JSON")).toBe(true)
    expect(checkCompatible("chat.message", "STRING")).toBe(false)
    expect(checkCompatible("chat.message", "chat.session")).toBe(false)
  })
})

describe("T06 只增不改：既有类型零回归", () => {
  it("8. STRING/DATA/JSON 三个老类型原样（色/形/族/castTo）", () => {
    const legacy = PORT_TYPES as Record<string, any>
    expect(legacy.STRING).toEqual({ family: "K", color: "var(--an-type-datatype-string)", shape: "rect", castTo: ["JSON", "DATA"] })
    expect(legacy.DATA).toEqual({ family: "K", color: "var(--an-type-datatype-data)", shape: "rect", castTo: ["STRING", "JSON"] })
    expect(legacy.JSON).toEqual({ family: "K", color: "var(--an-type-datatype-json)", shape: "rect", castTo: ["STRING"] })
  })

  it("9. wq.* 先例不受影响：wq.alpha 自连仍通、wq.alpha 到 STRING 仍拒", () => {
    expect(portTypeCheck("wq.alpha", "wq.alpha").ok).toBe(true)
    expect(portTypeCheck("wq.alpha", "STRING").ok).toBe(false)
    expect(isNamedPortType("wq.alpha")).toBe(true)
  })

  it("10. 老连线判据不变：STRING 到 DATA 通、未知源拒", () => {
    expect(checkCompatible("STRING", "DATA")).toBe(true)
    expect(checkCompatible("UnknownType", "STRING")).toBe(false)
  })
})

