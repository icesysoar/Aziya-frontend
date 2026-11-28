/**
 * node-only-modules.ts — 「浏览器侧拿不到、只在 Node 执行期跑」那几片仓内模块的**唯一**名单。
 * 两处共读它：`vite.config.ts` 的 rollupOptions.external（别把它们静态打进前端 chunk，build 会崩在
 * fileURLToPath 那类 Node 只有的东西上）。
 * 往这张表里加一枚前先读 vite.config.ts 里 2026-10-11 / 10-19 的实测，不要为了迁就旧包而扩表。
 */

/** 键既可能是仓库相对的 `src/...`（宿主表那边），也可能是绝对路径（vite 的 id）—— 两条都归一到同一条尺子 */
const NODE_ONLY: RegExp[] = [
  /dev-env-store/,
  /[\\/]node-packages[\\/].*[\\/]local-(pose|upscale)\.ts$/,
  /[\\/]node-packages[\\/]common[\\/]local-python\.ts$/,
]

export function isNodeOnlyModule(id: string): boolean {
  return NODE_ONLY.some((re) => re.test(id))
}
