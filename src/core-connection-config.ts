import type { ConnectionConfig } from './core-types.ts'
/**
 * platform-12 — 连接配置单一真相源（全项目唯一）。
 *
 * 解析优先级：
 *   1. Electron 应用壳：launcher spawn 后端后经 preload 注入 window.__ICESY_CONFIG__（最高优先）
 *   2. 网页版 / 未注入：默认连本地 mock 后端 127.0.0.1:8787
 *
 * 两端因此永远连同一个后端（mock 端口自愈复用：谁先起谁服务，后者自动退出复用）。
 *
 * ⚠️ 历史教训（本卡根除）：旧版会把注入值自动回写 localStorage(`icesy-vue-conn`)，
 * 之后网页版打开时读到旧注入值连错端口 —— 这是「应用壳与网页版行为不一致」的污染桥。
 * 现在：注入只在应用壳内生效、不落盘；本模块不再读写 localStorage。
 * Node 单测 / 脚本环境可继续用 ALPHA_REST_BASE 环境变量覆盖（各业务模块自行处理优先级）。
 */

/**
 * 默认后端基址 —— LocalEngine 统一架构（2026-11-20）：
 * **同源推导**：页面从哪个入口打开，REST/WS 就打哪个入口（相对面），
 * 由该入口的代理层转发给内部后端：
 *   · 8095（主入口，ninfer-router 托管 dist）→ router 反代到内部 mock :8101
 *   · 8100（vite dev，只在开发壳时用）     → vite 代理到内部 mock :8101
 * 浏览器永远只看到一个地址，端口细节全部收进代理层。
 * Node 环境（无 location，单测/脚本）回落 8100。
 */
const _loc = (globalThis as Record<string, unknown>).location as
  | { origin?: string }
  | undefined
const _origin = _loc?.origin?.startsWith("http") ? _loc.origin : ""
export const DEFAULT_HTTP_BASE = _origin || 'http://127.0.0.1:8100'
/** 默认 WS 基址（与 HTTP 基址同源配对） */
const DEFAULT_WS_URL = _origin
  ? _origin.replace(/^http/, 'ws')
  : 'ws://127.0.0.1:8100'

/** 读取 launcher 注入（无注入 / 注入为空时返回 null）。用 globalThis 兼容 Node 单测环境。 */
function readInjected(): Partial<ConnectionConfig> | null {
  const cfg = (globalThis as Record<string, unknown>).__ICESY_CONFIG__ as
    | Partial<ConnectionConfig>
    | undefined
  return cfg && (cfg.httpBase || cfg.wsUrl) ? cfg : null
}

/**
 * 开发期一次性覆盖（**不落盘**）：`?api=http://127.0.0.1:8799`。
 *
 * 为什么要这一格：AGENTS.md §4 那条「验证请离盘」对 Node 侧有 `AZIYA_DATA_ROOT` +
 * `MOCK_PORT` 两条口子，**浏览器侧一道都没有** —— 网页版永远硬连 8787。
 * 于是想在离盘实例上看界面就只能去动用户那台活实例（那类越界事故的形状），
 * 或者干脆不看、只交源码级证据（本轮我交的就是后者，这是个真空）。
 *
 * 三条边界，缺一条就会重演当年 `icesy-vue-conn` 那起污染：
 *  - **只在 DEV**：生产构建里这个函数直接返回 null，线上不可能被 URL 改到连错后端；
 *  - **不写回任何存储**：只读当前这一个 URL；刷新换链接就回到默认（当年就是"注入值回写
 *    localStorage"导致下次打开连错端口）；
 *  - **httpBase 与 wsUrl 同源推导**：只给一个地址，两个自己配对，不给"半对"的机会
 *    （一半新一半旧 = REST 打到测试后端、WS 打到生产，那比全错更难查）。
 */
function readUrlOverride(): { httpBase: string; wsUrl: string } | null {
  try {
    if (!import.meta.env?.DEV) return null
    const g = globalThis as Record<string, unknown>
    const loc = g.location as { search?: string; origin?: string } | undefined
    const search = loc?.search
    if (!search) return null
    const raw = new URLSearchParams(search).get('api')
    if (!raw) return null
    const u = new URL(raw, loc?.origin || 'http://127.0.0.1')
    if (!/^https?:$/.test(u.protocol)) return null
    const httpBase = `${u.protocol}//${u.host}`
    const wsProto = u.protocol === 'https:' ? 'wss:' : 'ws:'
    return { httpBase, wsUrl: `${wsProto}//${u.host}` }
  } catch {
    // 覆盖口自己出错就当没有（宁可连默认，也不要一个说不清楚的半状态）
    return null
  }
}

/** REST 基址：注入 > 开发期 URL > 默认。 */
export function getHttpBase(): string {
  return readInjected()?.httpBase || readUrlOverride()?.httpBase || DEFAULT_HTTP_BASE
}

/** WS 基址：注入 > 开发期 URL > 默认。 */
export function getWsUrl(): string {
  return readInjected()?.wsUrl || readUrlOverride()?.wsUrl || DEFAULT_WS_URL
}

/** 统一构造聊天/REST 组件的 ConnectionConfig（替代散落各处的硬编码字面量）。 */
export function buildConnectionConfig(): ConnectionConfig {
  const inj = readInjected()
  const url = readUrlOverride()
  return {
    httpBase: inj?.httpBase || url?.httpBase || DEFAULT_HTTP_BASE,
    wsUrl: inj?.wsUrl || url?.wsUrl || DEFAULT_WS_URL,
    token: inj?.token || 'mock',
    autoConnect: inj?.autoConnect ?? true,
  }
}

/** 兼容既有消费方（CanvasPanel / WorkflowLibraryPanel / QueueDrawer）。 */
export function resolveConfig(): ConnectionConfig {
  return buildConnectionConfig()
}

/**
 * 鉴权头单一真相源（-16）。
 *
 * ⚠️ 为什么必须「调用点自带」而不是靠补丁：浏览器宿主由 `main.ts` 包装 `window.fetch`
 * 统一注入 Bearer；但引擎也会跑在 **Node 宿主**（mock 后端进程内的群聊 ticker → executeGraph
 * → 工具端点/流式 LLM），那里没有 `window.fetch` 可补 —— 不带此头即 HTTP 401，
 * 表现为「群聊成员的工具全部未执行 / 回复报未配置模型」。
 */
export function authHeaders(): Record<string, string> {
  const token = buildConnectionConfig().token
  return token ? { Authorization: `Bearer ${token}` } : {}
}
