/**
 * shell-agent-access-shared.ts — 壳内建智能体入口（本机 MCP / HTTP 自动化）总开关口径
 * ============================================================================
 * - 总开关存 user-settings 文档顶层键（`shellAgentAccess`），与 `shellBrowser` 同一套读写：
 *   后端每请求直读盘上文档判一次（无需重启），设置页走 getUserSettingsTopKey/putUserSettingsTopKey。
 * - 缺省 **开**（用户 2026-12-17 定调：智能体入口默认开启、默认中文、只监听本机 127.0.0.1）。
 *   只有显式写入 0/false/off/no 才算关闭；无文档 / 坏文档 / 读不到一律按开（默认态）。
 * - 判据/键名只此一份：sys-server 路由门、设置页开关、单测都从这里取，不许各写一个字符串。
 */
export const SHELL_AGENT_ACCESS_SETTING_KEY = 'shellAgentAccess'

/** 设置值口径：缺省/空/1/true/on/yes 算开；只有显式关闭值算关 */
export function isShellAgentAccessOn(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return true
  return !(s === '0' || s === 'false' || s === 'off' || s === 'no')
}

/** 写入口径：开 → '1'，关 → '0' */
export function shellAgentAccessSettingValue(on: boolean): string {
  return on ? '1' : '0'
}

/**
 * 归智能体入口管的路径：MCP、HTTP 自动化工具面、以及 app-bridge 的直接 submit。
 * drain/report/result 属于渲染层自身轮询，不在此列（关入口时渲染层仍要能收尾在途请求）。
 */
export function isAgentEntryPath(path: string): boolean {
  return path === '/mcp'
    || path === '/api/automation/tools'
    || path === '/api/automation/invoke'
    || path === '/api/automation/execute'
    || path === '/api/app-bridge/submit'
}
