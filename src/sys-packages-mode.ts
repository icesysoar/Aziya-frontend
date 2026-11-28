/**
 * packages-mode.ts — 「这一台机器吃哪一张节点包表」那一格的决定，纯函数（装机档缺省 = 盘上）。
 * 为什么单独立一叶：这一格决定的是**界面从哪来**（盘上那 139 枚 vs 编译期那张），写在 main.ts 里
 * 就只能靠"真装真起"去验，而这台机器的安装路径带中文、打包 exe 起不来（同一件事 10-19 量过一轮）。
 * 判据只有一条：显式给的值赢；没给时，装机/预览包 = 'external'，开发态 = ''（编译期那张）。
 * 要退回编译期那一张请显式给 'bundled'（排障口子；渲染层把任何非 'external' 都当编译期档）。
 */
export function resolvePackagesMode(p: { packaged: boolean; explicit?: string }): string {
  if (p.explicit) return p.explicit
  return p.packaged ? 'external' : ''
}
