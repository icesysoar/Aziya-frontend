/**
 * tool-verdict-code.ts — 工具判决的稳定码表（吸收 dsh-superagent 的 Reason 审计系统）
 * ============================================================================
 * 出处：dsh-superagent src/core/reasons.ts —— 每个决策带一个稳定 `code` + 原话（said）+
 * 可本地化文案（reasonText），面板按 reason.<code> 取词。本仓把它吸收成工具判决的码表。
 *
 * 为什么要有 code（而 decideToolCall 已经回了人话 reason）：
 *   人话 reason 是给**这一次**的用户看的（带 `${o.name}` 插值、中文），但：
 *     · 审计要能**聚合** —— 「本周有多少次因 allowNetwork=false 被拒」靠散文案数不出来；
 *     · 界面要能**本地化** —— 散文中案换语言就得重写；
 *     · 上游要能**分支** —— 按 code 决定下一步（如 network_disabled 引导去开权限，
 *       not_in_allowlist 引导去档案卡勾白名单），不用正则匹配中文。
 * code 是稳定标识（永不改），reason 人话仍是 decideToolCall 那一份（带插值、给这一次用户）。
 * 两者并存：code 给机器（审计/分支/本地化），reason 给人（这一次的具体话）。
 *
 * 本模块零 I/O、纯码表 + 取词，Node 单测可直接 import。
 */

/** 工具判决的稳定码（永不改；新增拒绝理由就加一枚，绝不复用旧码换语义） */
export type ToolVerdictCode =
  | 'browser_network_disabled'
  | 'browser_identity_missing'
  | 'browser_lease_required'
  | 'network_disabled'
  | 'lease_required'
  | 'identity_missing'
  | 'not_in_allowlist'
  | 'session_not_approved'

/** code → 缺省中文文案（无插值的那一份；带 `${name}` 的具体话仍由 decideToolCall 现拼） */
export const TOOL_VERDICT_CODE_TEXT: Record<ToolVerdictCode, string> = {
  browser_network_disabled: '浏览器操控要发网络请求，而本会话已关掉「允许联网」',
  browser_identity_missing: '浏览器操控必须能指出以哪位助手身份执行',
  browser_lease_required: '浏览器操控从进程外进来，必须先持一份未过期的接管约',
  network_disabled: '要发网络请求，而本会话已关掉「允许联网」',
  lease_required: '危险工具从进程外进来，必须先持一份未过期的接管约',
  identity_missing: '危险工具必须以名册内真实存在的助手身份调用',
  not_in_allowlist: '不在该助手的可批准清单（档案 tools.allow）内',
  session_not_approved: '需要授权（本轮会话未批准）',
}

/** code 是否合法（外部传进来的 code 要校验，不认得的一律拒） */
export function isToolVerdictCode(v: unknown): v is ToolVerdictCode {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(TOOL_VERDICT_CODE_TEXT, v)
}

/** code → 本地化文案；不认得的 code 返回空串（不编一句，§1.6） */
export function toolVerdictText(code: ToolVerdictCode): string {
  return isToolVerdictCode(code) ? TOOL_VERDICT_CODE_TEXT[code] : '';
}
