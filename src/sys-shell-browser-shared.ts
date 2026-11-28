/**
 * shell-browser-shared.ts — 「壳内浏览器」跨进程共用的常量（纯字符串，不 import electron）
 * ============================================================================
 * 为什么单独一个文件：partition 这个名字**两边都要用** —— 渲染层建 `<webview>` 时写它，
 * 主进程认领 guest 时拿它验明正身。写两遍迟早有一处先漂（宪法 §0 硬规则 2 同一条理由）。
 * 渲染层不 import `src/electron/**`（全仓零先例），主进程也不能被 DOM 侧拖进去，
 * 所以这个常量只能住在这种两边都够得着的纯模块里。
 *
 * ⚠ 这个名字本身就是那道闸的内容：2026-10-08 用户裁定「助手驱动的壳内页**不许带用户登录态**」。
 *   实测（.tmp-shellbrowser/iso-probe.cjs）：独立 partition 的 guest 只看得见自己写的 cookie，
 *   默认 session 里那条 `who=USER` 一点都读不到 ⇒ 隔离成立。
 *   主进程认领时靠 `wc.session === session.fromPartition(本常量)` 判，**不信渲染层自报**。
 */
export const SHELL_BROWSER_PARTITION = 'persist:aziya-shell-browser'

/**
 * 给人看的身份标签：界面上必须说清这块页现在是谁的登录态（裁定要求"看得出"）。
 * 2026-10-25 用户要求「浏览器要支持登录」：这一档 partition 本身就是**持久资料夹**
 * （`persist:` 前缀，cookie/localStorage 跨重启保留），Agent 与用户共用这一份登录态。
 * 它仍然**不带应用默认 session** 的登录态（隔离那条裁定没变），所以标签写「资料夹」而不是「会话」。
 */
export const SHELL_BROWSER_LABEL = '独立资料夹（登录态单独保存）'

/**
 * 总开关在**用户设置文档**里的那一格（`user-settings.json`，走既有 `GET/POST /api/settings`）。
 * 键名只此一份：主进程开机读它决定要不要起领帧循环，验证侧读它决定页落在哪儿 ——
 * 两处各写一遍字符串，迟早有一处先漂。
 * 缺省 **关**：这条能力今天还没有设置屏（渲染层对 `/api/user-settings` 零消费者），
 * 所以开它只有两条路：`PUT /api/user-settings {"shellBrowser":"1"}` 或环境变量 `AZIYA_SHELL_BROWSER=1`。
 */
export const SHELL_BROWSER_SETTING_KEY = 'shellBrowser'

/** 设置值的口径与全仓其它布尔一致：只有显式 '1'/'true'/'on' 算开（读不到 / 空 = 不开） */
export function isShellBrowserOn(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toLowerCase()
  return s === '1' || s === 'true' || s === 'on' || s === 'yes'
}

/**
 * 独立那颗「AI 浏览器」窗加载的是**同一份包**，靠这个 hash 认出「这一屏只摆浏览器」
 * —— 与设置那颗窗（`#/settings`）同一条做法：同一套 token、同一套组件，不做第二个 html 入口。
 */
export const SHELL_BROWSER_HASH = 'shell-browser'

/** 窗口标题 / 自绘标题带上那行字（两处共用一个数，别各写一遍） */
export const SHELL_BROWSER_TITLE = 'AI 浏览器'

/**
 * 顶部工具行（2026-10-25 用户口径：标签移到左侧竖栏）：工具行 36 = 68→36
 * （见 ShellBrowserView.vue 那两排的 CSS；2026-10-20 曾合成过单行 48，多标签进来 tab 行回归）。
 * 为什么要在主进程也备一份：宿主在**没有现成壳内槽**时会兜底自建一颗 WebContentsView 挂上去
 * （见 shell-browser.ts createPage），那条 y 偏移必须避开这两排控件，否则网页盖住地址栏 ——
 * 两处各写一个数，改一屏布局就必然错位。
 * ⚠ 2026-10-21 这两个常量曾被并行会话的改写误删（宿主编译当场红）——这里是合并回来的正本。
 */
export const SHELL_BROWSER_CHROME_H = 36

/**
 * 左侧标签栏的**常驻宽度**（图标态 48；展开是渲染层覆盖层，不挤占网页）。
 * 宿主兜底自建 view 时按这一格让位，避免盖住图标条。
 */
export const SHELL_BROWSER_TAB_RAIL_W = 48

/** 底部那条读数栏的高度（同上：兜底自建 view 时不能把它盖掉） */
export const SHELL_BROWSER_STATUS_H = 20
