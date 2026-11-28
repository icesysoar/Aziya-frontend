/**
 * dev-url.ts — 开发态渲染层基址的**唯一一份**。
 *
 * 为什么不能各窗各写一遍 `http://localhost:33333`：vite 的 `server.port` 被占时会静默换号
 * （本仓 vite.config.ts 没有设 strictPort）⇒ 写死的 loadURL 会连到**别的站**（或连不上），
 * 而界面上看不出任何异常。编排脚本 `src/scripts/dev-shell.ts` 从 vite 自己的启动输出里读出
 * 它真正绑定的地址，经 `AZIYA_DEV_WEB_ORIGIN` 递进来；手写 `npm run dev` 时仍落回缺省 33333。
 *
 * 主窗 / 设置窗 / 仓库窗 / 日志窗 / 宠物窗 / 壳内浏览器窗都从这里取址。
 */
export const DEV_WEB_ORIGIN = (process.env.AZIYA_DEV_WEB_ORIGIN || 'http://localhost:33333').replace(/\/+$/, '')

/** 拼开发态页面地址（hash 段带 #，或直接给 'pet.html'） */
export function devUrl(hash = ''): string {
  return `${DEV_WEB_ORIGIN}/${hash}`
}
