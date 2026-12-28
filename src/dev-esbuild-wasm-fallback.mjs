/**
 * dev-esbuild-wasm-fallback.mjs — 全新环境受限沙箱下 esbuild 回退的唯一真源。
 *
 * 原生 esbuild 二进制可能被 ACL 拒执行（spawn exit 5，vite:esbuild 报 The service was stopped）。
 * 仅当 ESBUILD_BINARY_PATH 未设置、且所有原生二进制候选 --version 探测都失败时，才把 `esbuild`
 * 解析重定向到 package.json 已声明的 esbuild-wasm；正常环境零钩子、零行为变化。
 *
 * 主线程 registerHooks 不会自动传播到 worker_threads，故返回同一段钩子的 `--import data:`
 * 参数供调用方显式传给 worker（vitest threads pool 会过滤 process.execArgv）。
 * junction 路径下 Node ESM 对 CJS 具名导出分析会失败（transform$1 is not a function），
 * 所以 wasm 入口先 realpath 到真身再拼 file://；realpath 失败时保持原样，让原始错误如实暴露。
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function esbuildWasmFallbackImport() {
  if (process.env.ESBUILD_BINARY_PATH) return null
  const req = createRequire(import.meta.url)
  const pkg = `@esbuild/${process.platform}-${process.arch}`
  const subpath = process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'
  const bases = [import.meta.url]
  try { bases.push(pathToFileURL(req.resolve('vite')).href) } catch { /* 没有 vite 就只探仓根 */ }
  const binaries = []
  for (const base of bases) {
    try { binaries.push(createRequire(base).resolve(`${pkg}/${subpath}`)) } catch { /* 该安装位没有原生包 */ }
  }
  if (binaries.length > 0) {
    const allOk = binaries.every((bin) => {
      try {
        const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true })
        return r.status === 0 && /^\d+\.\d+\.\d+/.test((r.stdout || '').trim())
      } catch { return false }
    })
    if (allOk) return null
  }
  let wasmMain
  try {
    wasmMain = pathToFileURL(fs.realpathSync.native(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/esbuild-wasm/lib/main.js'),
    )).href
  } catch { return null }
  const hookSource = [
    "import { registerHooks } from 'node:module';",
    `const wasmMain = ${JSON.stringify(wasmMain)};`,
    'registerHooks({ resolve(specifier, context, nextResolve) {',
    "  if (specifier === 'esbuild') return { url: wasmMain, shortCircuit: true };",
    '  return nextResolve(specifier, context);',
    '} });',
  ].join(' ')
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'esbuild') return { url: wasmMain, shortCircuit: true }
      return nextResolve(specifier, context)
    },
  })
  return `data:text/javascript,${encodeURIComponent(hookSource)}`
}
