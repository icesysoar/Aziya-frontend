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
import path from 'path'
import fs from 'fs'
import { prepareEsbuildBinary } from './dev-esbuild-binary.mjs'
import { esbuildWasmFallbackImport } from './dev-esbuild-wasm-fallback.mjs'
import { REPO_ROOT } from './sys-version-source.ts'
import { assertSafeBundle } from './sys-bundle-guard.ts'

// 工作区里的 esbuild.exe 是低完整性（Mandatory Label\Low），删不掉 %TEMP% 里的临时文件，
// 大产物构建会报 Access is denied；先复制到 %TEMP% 再启动。
prepareEsbuildBinary('main')
// 与测试入口、前端构建共用同一回退真源；必须在动态 import('esbuild') 之前注册。
// 注：esbuild-wasm 的 Node CLI 包装在管道 stdout 下有背压缺陷；本脚本大产物构建
// 在受限沙箱仍需按宪法环境规则设 ESBUILD_BINARY_PATH 指向可用的同版本原生二进制。
esbuildWasmFallbackImport()
const { build } = await import('esbuild')
const root = REPO_ROOT
/** 源码与图标根：src/（图标是构建输入，随产物拷走） */
const srcDir = path.join(root, 'src')
/** 产物落点：dist-electron/（与 dist/ 并列的主进程构建产物层，gitignore） */
const outdir = path.join(root, 'dist-electron')

const entries = ([
  ['sys-electron-main.ts', 'main.cjs'],
  ['sys-preload.ts', 'preload.cjs'],
  ['sys-launch.ts', 'launch.cjs'],
  // 单节点执行委托的受控进程入口：主进程 utilityProcess.fork(path.join(__dirname, 'delegate-worker.cjs'))
  ['sys-delegate-worker.ts', 'delegate-worker.cjs'],
  // 整图执行委托的受控进程入口（A03）：主进程 utilityProcess.fork(graph-delegate-worker.cjs)
  ['sys-graph-delegate-worker.ts', 'graph-delegate-worker.cjs'],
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

// 仅当 src 还有图标源时才覆盖拷贝；否则保留现存的（它们随 gitignore 策略由仓库携带）。
for (const icon of ['app-icon.ico', 'tray-icon.png']) {
  const from = path.join(srcDir, icon)
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(outdir, icon))
}

// 产物清单 + 装箱边界校验（缺失或裸取路径即 fail-fast，坏包不进门）
for (const { out } of entries) {
  if (!fs.existsSync(out)) {
    console.error('[build-electron] 产物缺失: ' + out)
    process.exit(1)
  }
  try {
    assertSafeBundle(fs.readFileSync(out, 'utf8'), path.relative(root, out))
  } catch (error) {
    console.error('[build-electron] ' + (error instanceof Error ? error.message : String(error)))
    process.exit(1)
  }
}
console.log('[build-electron] 完成 (' + entries.length + ' 产物 + 2 图标 -> dist-electron/；装箱边界闸已过)')
