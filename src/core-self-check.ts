/**
 * self-check.ts —— 装机器用的那一格「JS 到底跑到了没有」的判据（纯函数，能测）。
 * 为什么要有：本机实测（那轮四格矩阵）exe 路径含非 ASCII × Chromium 沙盒开 ⇒ 主进程在
 * 跑进 JS **之前**就秒退 0x80000003、一个字都不吐 ⇒ 应用自己出不了声，只有安装器能在崩之前动手。
 * 安装器不去猜"哪个字符是中文"（NSIS 里判码点没有干净写法），而是直接量结果：
 * 带 `--self-check` 起一次，这一格在 main.ts 最顶上落一个哨兵文件就退出（不开窗、不起后端、不播种），
 * 哨兵没落下来就是起不来。边界：它只证明"主进程进了 JS"，不证明渲染层/GPU 也起得来。
 */
export const SELF_CHECK_FLAG = '--self-check'
const SELF_CHECK_OUT_PREFIX = '--self-check-out='

/** 没带旗标 = null；带了但没给落点 = ''（只退出，不落文件）。 */
export function selfCheckOutPath(argv: string[]): string | null {
  if (!argv.includes(SELF_CHECK_FLAG)) return null
  const hit = argv.find((a) => a.startsWith(SELF_CHECK_OUT_PREFIX))
  return hit ? hit.slice(SELF_CHECK_OUT_PREFIX.length) : ''
}
