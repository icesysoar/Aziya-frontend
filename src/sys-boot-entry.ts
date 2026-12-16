/**
 * boot-entry.ts — 「这扇窗只需要渲染自己」的入口判据
 * ============================================================================
 * 设置 / 管理仓库 / 内置浏览器都是**同一份包指到某个 hash** 的第二颗渲染进程
 * （见 electron/main/main.ts 各自那颗 BrowserWindow）。它们照样会把 index.html 与
 * main.ts 的整条启动链跑一遍 —— 四次水合、装载 138 只节点包、准备画布，
 * 而这几屏一个都用不到（用户 2026-10-21：「打开设置要加载这不应该吧」）。
 *
 * 判据放在这里而不是 main.ts 里，是为了能单独锁（main.ts 有副作用，不适合直接被单测装载）：
 * hash 形状与 App.vue 那几处入口判断同源，**新增一扇「只渲染自己」的窗时两边一起改**。
 */
import { LOGS_HASH } from './ui-logs-popout.ts'
import { SHELL_BROWSER_HASH } from './sys-shell-browser-shared.ts'
import { CHAT_WORKBENCH_HASH } from './chat-workbench-shared.ts'
/** 四扇独立窗的 hash 段。主进程拼 URL 与渲染层分辨「我该只画哪一屏」都读这一张表。 */
export const POPOUT_HASHES = {
  /** 2026-11-08：设置/仓库/日志三页共用**同一扇**辅助窗，hash 形如 `#/aux/settings` */
  aux: 'aux',
  settings: 'settings',
  logs: LOGS_HASH,
  shellBrowser: SHELL_BROWSER_HASH,
  /** 聊天页样板：只渲染四块积木 + 22 槽位，不挂主窗画布与定时器 */
  chatWorkbench: CHAT_WORKBENCH_HASH,
} as const

/** 辅助窗的三个页签（渲染层按第二段切页；主进程只管拼 URL） */
export const AUX_TABS = ['settings', 'logs'] as const
export type AuxTab = (typeof AUX_TABS)[number]

/**
 * 「只渲染自己」的那几扇窗的 hash 段。
 * ⚠ `logs` 也在名单里（2026-11-11 补）：日志那一页从 2026-11-08 起并进了辅助窗（`#/aux/logs`），
 *   但**老 hash `#/logs` 仍留着给外部直达**（`LOGS_HASH` 那枚常量与 `App.vue` 的 `isLogsPopout` 都还读它）。
 *   它从前漏在这个名单外 ⇒ 从那个老 hash 进来的窗会跑**整条**启动链（138 只节点包 + 画布），
 *   而它只要一块日志面板 —— 那正是「日志打开很卡」的一条。
 */
export const LIGHT_BOOT_HASHES = ['aux', 'settings', 'logs', 'shell-browser', CHAT_WORKBENCH_HASH] as const

/**
 * `#/settings`、`#/shell-browser`（可带子路径 / 查询串）⇒ 轻启动。`#/vaults` 随知识库功能域退役。
 * 认不出的一律按整条启动链跑 —— 宁可多等，不许少做（少做那一档会在界面上表现为空白）。
 */
export function isLightBootEntry(hash: string): boolean {
  const path = String(hash || '').replace(/^#/, '').split('?')[0].replace(/\/+$/, '')
  const seg = path.split('/')[1] || ''
  return (LIGHT_BOOT_HASHES as readonly string[]).includes(seg)
}
