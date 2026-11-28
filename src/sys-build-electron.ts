/**
 * build-electron.ts — Electron 主进程 TS 构建脚本（esbuild bundle）。
 * 主进程/preload 只能加载 JS 系产物（.cjs/.mjs），无法直跑 .ts，故经本脚本编译为 CJS。
 * 入口三件套（2026-11-27 二次迁移：产物出 src，落 **dist-electron/** —— vite 的 dist/ 每次构建
 * 会整个清空，Electron 产物不能进 dist/ 同一顿受气；dist-electron 与 dist 并列为两层构建产物）：
 *   src/sys-electron-main.ts -> dist-electron/main.cjs    （bundle sys-launcher-core + backend.config）
 *   src/sys-preload.ts       -> dist-electron/preload.cjs
 *   src/sys-launch.ts        -> dist-electron/launch.cjs
 * 图标随构建拷入 dist-electron/（main 按 __dirname 同级找 app-icon.ico / tray-icon.png）。
 * external: electron / electron-updater（运行时由 Electron 与可选软依赖提供）。
 * 用法：node src/sys-build-electron.ts
 */
import { build } from 'esbuild'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(scriptDir, '..')
/** 源码与图标根：src/（图标是构建输入，随产物拷走） */
const srcDir = path.join(root, 'src')
/** 产物落点：dist-electron/（与 dist/ 并列的主进程构建产物层，gitignore） */
const outdir = path.join(root, 'dist-electron')

const entries = ([
  ['sys-electron-main.ts', 'main.cjs'],
  ['sys-preload.ts', 'preload.cjs'],
  ['sys-launch.ts', 'launch.cjs'],
] as const).map(([src, out]) => ({
  in: path.join(srcDir, src),
  out: path.join(outdir, out),
}))

fs.mkdirSync(outdir, { recursive: true })

for (const { in: entry, out } of entries) {
  await build({
    entryPoints: [entry],
    outfile: out,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    // electron 运行时提供；electron-updater 为可选软依赖（main 内懒加载 + catch 兜底）
    external: ['electron', 'electron-updater'],
    sourcemap: false,
    logLevel: 'warning',
  })
  console.log('[build-electron] ' + path.relative(root, out))
}

// 图标以 dist-electron 现存为准（2026-11-27 用户裁定：src 不放同名重复物）——
// 仅当 src 还有图标源时才覆盖拷贝；否则保留现存的（它们随 gitignore 策略由仓库携带）。
for (const icon of ['app-icon.ico', 'tray-icon.png']) {
  const from = path.join(srcDir, icon)
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(outdir, icon))
}

// 产物清单校验（缺失即 fail-fast，避免 package.json main 指向悬空）
for (const { out } of entries) {
  if (!fs.existsSync(out)) {
    console.error('[build-electron] 产物缺失: ' + out)
    process.exit(1)
  }
}
console.log('[build-electron] 完成 (3 产物 + 2 图标 -> dist-electron/)')
