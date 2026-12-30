/**
 * dev-esbuild-binary.mjs — 把 esbuild 原生二进制复制到 %TEMP% 再启动（Windows 必须）。
 *
 * 根因（2026-12-30 实测）：工作区里的 node_modules/@esbuild/win32-x64/esbuild.exe 带
 * `Mandatory Label\Low Mandatory Level`（icacls 可见）。Windows 强制完整性控制（MIC）下，
 * 从它启动的服务进程是低完整性，删不掉 %TEMP%（中完整性）里的文件。esbuild 对超过 1MiB 的
 * 输入（vite 构建时几个大 chunk 的压缩/转译）会写 `%TEMP%\esbuild-<hex>` 交给服务进程读取并删除，
 * 删除被拒就报 `[vite:esbuild-transpile] remove ...\esbuild-xxx: Access is denied.`，整次构建失败。
 * 复制到 %TEMP% 的副本继承中完整性，服务进程可正常删临时文件（同输入实测 25/25 通过）。
 *
 * 用法：在动态 import('vite') / import('esbuild') 之前调用 prepareEsbuildBinary('vite' | 'main')。
 * 已显式设置 ESBUILD_BINARY_PATH（CI/沙箱注入）时原样保留，不覆盖。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function esbuildPkgJson(kind) {
  // kind=vite：vite@5 自带嵌套 esbuild（0.21.x），二进制版本必须与它一致，否则服务起不来
  const candidates = kind === 'vite'
    ? [
        path.join(REPO_ROOT, 'node_modules', 'vite', 'node_modules', 'esbuild', 'package.json'),
        path.join(REPO_ROOT, 'node_modules', 'esbuild', 'package.json'),
      ]
    : [path.join(REPO_ROOT, 'node_modules', 'esbuild', 'package.json')]
  return candidates.find((p) => fs.existsSync(p)) || null
}

export function prepareEsbuildBinary(kind = 'main') {
  if (process.env.ESBUILD_BINARY_PATH) return process.env.ESBUILD_BINARY_PATH
  if (process.platform !== 'win32') return null
  const pkgJson = esbuildPkgJson(kind)
  if (!pkgJson) return null
  let source
  try {
    source = createRequire(pkgJson).resolve('@esbuild/win32-x64/esbuild.exe')
  } catch {
    return null
  }
  if (!fs.existsSync(source)) return null
  const version = JSON.parse(fs.readFileSync(pkgJson, 'utf8')).version
  const dir = path.join(os.tmpdir(), 'aziya-esbuild-bin')
  const target = path.join(dir, `esbuild-${version}.exe`)
  try {
    if (!fs.existsSync(target) || fs.statSync(target).size !== fs.statSync(source).size) {
      fs.mkdirSync(dir, { recursive: true })
      fs.copyFileSync(source, target)
    }
  } catch {
    return null
  }
  process.env.ESBUILD_BINARY_PATH = target
  return target
}
