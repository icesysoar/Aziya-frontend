/**
 * tool-perms.ts — 「这件工具这次能不能执行」的唯一判定（纯函数，零 I/O，三个执行口共读这一条）。
 * ①②④⑤ 只作用于注册表标了 `dangerous` 的件 —— 漏标就等于任何持 token 的进程带个 agentId 就能整段
 * 替换某位助手的档案；③ 只管标了 `requiresNetwork` 的件。五维（详定义见 `decideToolCall`）：① 会话
 * 批准 `perms.allowTools === true`；② 档案白名单 `tools.allow`；③ `perms.allowNetwork` **显式 false
 * 才拦**；④ `identityOk` 危险件必须说得出「以谁的身份」执行，false 即拒（只读件不查）；⑤ `external`
 * 为真且无有效接管约 ⇒ 拒。缺省三条：字段不存在 = **不限制**（读成「全禁」会静默锁死存量助手）；显式
 * 写了**含空数组** = 白名单生效（空数组是「一个都不给批」不是没配，界面须让人分得清这两者）；`external`
 * 由调用口携带不猜。⚠ **可审计的意图声明层，不是安全边界**：id 与 perms 皆自报、全仓只有一把 `Bearer mock`（§2.12）。
 */

import type { ToolVerdictCode } from './tool-verdict-code.ts'
/** 档案 `tools.allow` 的解析结果：`allow=null` 表示「字段不存在 = 不限制」 */
export interface ParsedToolsAllow {
  allow: string[] | null
  /** 非字符串/空串这类坏条目，丢弃但如实计数（界面上要能说出来） */
  dropped: number
}

/** 容错解析：不是数组就当没配；数组里只留非空字符串，去重保序 */
export function parseToolsAllow(raw: unknown): ParsedToolsAllow {
  if (!Array.isArray(raw)) return { allow: null, dropped: 0 }
  const out: string[] = []
  let dropped = 0
  for (const item of raw) {
    const s = typeof item === 'string' ? item.trim() : ''
    if (!s) { dropped++; continue }
    if (!out.includes(s)) out.push(s)
  }
  return { allow: out, dropped }
}

/**
 * 档案白名单是否允许该工具进入「可被批准」范围。
 * `allow === null`（没配）⇒ 一律允许；配了 ⇒ 只有列出的件可以。
 */
export function profileAllowsTool(allow: string[] | null | undefined, name: string): boolean {
  if (!Array.isArray(allow)) return true
  return allow.includes(name)
}

/**
 * 一次调用的最终裁决（三个执行口共读这一条，别再各写一份判断）。
 * 返回 `ok:false` 时 `reason` 就是要回给人/模型的话 —— 必须是**可诊断**的，
 * 不能只说「不行」（§1.6：失败要说出是谁、为什么、怎么改）。
 * 同时带稳定 `code`（码表住 `tool-verdict-code.ts`）：`reason` 给这一次的用户（带插值），
 * `code` 给机器（审计聚合 / 分支 / 本地化）—— 两者并存，不是二选一。
 * 放行时不带 `code`（`'code' in ok === false`），免得调用方把「通过」也当成一种判决理由。
 *
 * 五维（2026-09-27 三维修好，2026-10-02 补第四维「身份可指向」，2026-10-05 补第五维「进程外须持约」）：
 *   · `dangerous` → 进程外持约 ∧ 身份可指向 ∧ 档案白名单 ∧ 会话批准；
 *   · `requiresNetwork` → 会话「允许联网」必须显式为真（`allowNetwork === false` 即拒）。
 * 网络那一维与危险无关：一件只读的网络请求不改状态，但用户关掉联网时它就是不该发出去。
 * 身份那一维也与危险相关：只读件没有副作用，不需要「以谁的身份」；危险件连身份都
 * 说不清（省略/ 伪称不存在的 id），批准与审计都没有对象，fail-closed 拒。
 * 持约那一维治的是「进程外的人不登记就能调危险件」，与身份那一维**问的不是一件事**：
 * 身份问「你声称自己是谁」，持约问「你有没有一份此刻有效的约」—— 声称得再像也不等于持约。
 * ⚠ 诚实边界：持约只证明「有个登记过的控制者此刻合法持有这个助手的约」，**不证明发起这次 HTTP 调用的进程就是那个控制者**
 * （controller 凭据未校验；真边界等凭据/角色分档，见 §2.12 与 §2.11）。
 */
export function decideToolCall(o: {
  name: string
  dangerous?: boolean
  /** 浏览器操控件：接管约（进程外）或应用内会话即授权，见 AgentTool.browserControl 的注释 */
  browserControl?: boolean
  requiresNetwork?: boolean
  sessionApproved?: unknown
  networkApproved?: unknown
  allow?: string[] | null
  identityOk?: boolean
  /**
   * 这次调用是不是从**进程外**进来的（2026-10-05 丙路线）。
   * 刻意做成调用方给的**事实**而不是本函数去猜的。⚠ 但「`/api/agent/tool` 按定义就是进程外」
   * 那句在 2026-10-23 被实测推翻：应用自己的对话循环跑在渲染进程，工具执行由
   * `node-packages/llm-call/remote.ts` 代成同一条 POST —— 于是她在界面上调 bash 也要持接管约
   * （用户点了「允许一次」仍被拒）。现在那一格由调用口按**来源声明**给：
   * `remote.ts` 带 via='app-chat-loop' ⇒ external:false，其余进程外调用（curl / 外部 agent）
   * 不带声明 ⇒ 照旧须持约。诚实边界同 §2.17：**声明不是认证**。
   * **缺省 = 不校验**（同 `allow=null` 口径）⇒ 会话侧一行不改、存量行为零变化。
   */
  external?: boolean
  /**
   * 该助手此刻是否持有一份**未过期**的接管约。宿主查好传进来 —— 本函数刻意保持纯函数、
   * 零 I/O、不碰 Date.now()（否则它没法被单测，也没法复用到别的执行口）。
   * 过期判断在宿主那侧：`takeovers.isTaken()` 读时顺带判过期。
   */
  leaseHeld?: boolean
}): { ok: boolean; reason?: string; code?: ToolVerdictCode } {
  // 浏览器操控件：**接管即授权**。刻意排在危险件四维之前 —— 它不改本机状态，
  // 改的是我们自己的浏览器资料夹；把「档案白名单 / 每点一下批准一次」套上去，
  // 接管后连一次搜索都做不完（2026-10-25 用户口径：要符合常规写代码/测试习惯）。
  // 保住的两维：身份（审计到人）与联网（关网不许发请求）；进程外必须持约。
  if (o.browserControl) {
    if (o.requiresNetwork && o.networkApproved === false) {
      return { ok: false, code: 'browser_network_disabled', reason: `浏览器操控「${o.name}」要发网络请求，而本会话已关掉「允许联网」（allowNetwork=false）` }
    }
    if (o.identityOk === false) {
      return { ok: false, code: 'browser_identity_missing', reason: `浏览器操控「${o.name}」必须能指出以哪位助手身份执行（agentId 缺失或不在名册）` }
    }
    if (o.external === true && o.leaseHeld !== true) {
      return { ok: false, code: 'browser_lease_required', reason: `浏览器操控「${o.name}」从进程外进来，必须先持一份未过期的接管约（POST /api/agents/<id>/takeover）` }
    }
    return { ok: true }
  }
  if (!o.dangerous) {
    if (o.requiresNetwork && o.networkApproved === false) {
      return {
        ok: false,
        code: 'network_disabled',
        reason: `工具 "${o.name}" 要发网络请求，而本会话已关掉「允许联网」（allowNetwork=false）—— 需要在输入栏权限里打开，或改用不联网的方式`,
      }
    }
    return { ok: true }
  }
  // ⑤ 进程外须持约（2026-10-05）。放在身份维**之前**是刻意的：身份问「你声称自己是谁」，
  // 持约问「你有没有一份此刻有效的约」—— 一个进程自报一个名册内的 id 就能通过身份维，
  // 所以持约必须排在它前面，否则这道闸形同虚设。
  // 只拦 `external === true`：会话内循环不传这字段 ⇒ 用户自己跟助手聊天不受影响；
  // 浏览器拖卡走的是 routes-tasks 那十个口，物理上不经这里 ⇒ 人拖卡原样保留。
  if (o.external === true && o.leaseHeld !== true) {
    return {
      ok: false,
      code: 'lease_required',
      reason: `工具 "${o.name}" 是危险件，而这次调用是从进程外进来的 —— 外部要动这位助手的危险工具，必须先持一份未过期的接管约：先在 /api/takeover/controllers 登记并取得一次性口令，再 POST /api/agents/<id>/takeover 取约（leaseId 与口令续期各是一条路）。约会过期，进程读时即判过期。接管只解决「有没有登记并持约」，不解决「你声称的 allowTools 是不是你自己批准的」—— 那属凭据分档。`,
    }
  }
  if (o.identityOk === false) {
    return {
      ok: false,
      code: 'identity_missing',
      reason: `工具 "${o.name}" 是危险件，必须以名册内真实存在的助手身份（agentId）调用 —— 危险工具的执行必须能审计到「以谁的身份」；请带上会话绑定助手的 id`,
    }
  }
  if (!profileAllowsTool(o.allow, o.name)) {
    return {
      ok: false,
      code: 'not_in_allowlist',
      reason: `工具 "${o.name}" 不在该助手的可批准清单（档案 tools.allow）内 —— 到助手档案卡「危险工具白名单」里勾上它，或清除该白名单`,
    }
  }
  // 联网闸只管注册表标了 requiresNetwork 的件（头注③）：危险但本机执行的件
  // （bash/run_python/write…）不得被 allowNetwork=false 顺手摘掉 —— 2026-09-27 接管
  // 实战实测：run_python 只跑 os.path.exists 也被拦，理由文案还是「要发网络请求」。
  if (o.requiresNetwork && o.networkApproved === false) {
    return {
      ok: false,
      code: 'network_disabled',
      reason: `工具 "${o.name}" 要发网络请求，而本会话已关掉「允许联网」（allowNetwork=false）`,
    }
  }
  if (o.sessionApproved !== true) {
    return {
      ok: false,
      code: 'session_not_approved',
      reason: `工具 "${o.name}" 需要授权（本轮会话未批准；allowTools=false）`,
    }
  }
  return { ok: true }
}

/**
 * 应用自己那条对话循环的**来源声明值**（第五维 `external` 的唯一判据）。
 * `node-packages/llm-call/remote.ts` 是它的唯一发出方，`routes-llm.ts` 是唯一消费方 ——
 * 名单只在这一处定义，两边共读，免得有人把字面量抄第二份再漂。
 */
export const APP_LOOP_VIA = 'app-chat-loop'

/**
 * 这一笔工具调用算不算「进程外」（要持接管约）。
 * 只有**逐字相等**的声明算会话内：空、别的值、大小写不同一律按进程外判（fail-closed）。
 */
export function isExternalToolCall(via: unknown): boolean {
  return typeof via === 'string' && via === APP_LOOP_VIA ? false : true
}

/** 危险件清单（供档案卡只渲染这一批；运行期事实从注册表派生，不手抄名单） */
export function dangerousToolNames(tools: Array<{ name?: string; dangerous?: boolean }>): string[] {
  return (tools || []).filter((t) => t && t.dangerous === true && typeof t.name === 'string').map((t) => t.name as string)
}

/** 联网件清单（同上，一件一件数出来给界面/文档用；「允许联网」那一维管谁） */
export function networkToolNames(tools: Array<{ name?: string; requiresNetwork?: boolean }>): string[] {
  return (tools || []).filter((t) => t && t.requiresNetwork === true && typeof t.name === 'string').map((t) => t.name as string)
}
