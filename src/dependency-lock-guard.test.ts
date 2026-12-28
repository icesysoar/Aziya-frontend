// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

type DepMap = Record<string, string>
interface PkgManifest {
  dependencies?: DepMap
  devDependencies?: DepMap
}
interface LockManifest {
  packages?: Record<string, { dependencies?: DepMap; devDependencies?: DepMap }>
}

/** 精确语义化版本：禁止 ^ ~ > < * 等范围修饰符 */
const EXACT_SEMVER = /^\d+\.\d+\.\d+(-[\w.-]+)?$/
/** G-02 / T2：dist-electron/node-packages 零引用且无依赖闭包的其他包 */
const REMOVED_DEPS = ['@lezer/highlight', '@xterm/xterm', '@xterm/addon-fit']

// jsdom 下 import.meta.url 可能不是 file scheme，统一按 cwd（仓根）定位文件
function readJson<T>(relPath: string): T {
  const absPath = resolve(process.cwd(), relPath)
  return JSON.parse(readFileSync(absPath, 'utf8')) as T
}

const pkg = readJson<PkgManifest>('package.json')
const lock = readJson<LockManifest>('package-lock.json')

function rangesOf(map: DepMap | undefined): string[] {
  return Object.entries(map ?? {})
    .filter(([, version]) => !EXACT_SEMVER.test(version))
    .map(([name, version]) => `${name}@${version}`)
}

describe('依赖锁定守卫（T2 / G-02）', () => {
  it('package.json 的 dependencies 与 devDependencies 全部为精确语义化版本（无 ^ ~ > < *）', () => {
    const badDeps = rangesOf(pkg.dependencies)
    const badDevDeps = rangesOf(pkg.devDependencies)
    expect(
      badDeps,
      `dependencies 存在非精确版本：${badDeps.join(', ') || '(无)'}；必须写成 x.y.z`,
    ).toEqual([])
    expect(
      badDevDeps,
      `devDependencies 存在非精确版本：${badDevDeps.join(', ') || '(无)'}；必须写成 x.y.z`,
    ).toEqual([])
  })

  it('3 个零引用依赖已从 dependencies 与 devDependencies 中移除', () => {
    for (const name of REMOVED_DEPS) {
      expect(
        pkg.dependencies?.[name],
        `${name} 仍残留在 dependencies（值为 ${pkg.dependencies?.[name]}），应从 package.json 删除`,
      ).toBeUndefined()
      expect(
        pkg.devDependencies?.[name],
        `${name} 仍残留在 devDependencies（值为 ${pkg.devDependencies?.[name]}），应从 package.json 删除`,
      ).toBeUndefined()
    }
  })

  it('esbuild-wasm 与 Vite 内嵌 esbuild 同版本（T1 受限沙箱回退兼构建兼容）', () => {
    const wasmVersion = pkg.devDependencies?.['esbuild-wasm']
    expect(
      wasmVersion,
      'devDependencies 缺少 esbuild-wasm，会导致 T1 原生 esbuild 不可执行时的 wasm 回退失效',
    ).toBeDefined()
    const viteEsbuild = readJson<{ version: string }>('node_modules/vite/node_modules/esbuild/package.json')
    expect(
      wasmVersion,
      `esbuild-wasm 版本须与 Vite 内嵌 esbuild 一致（${viteEsbuild.version}），否则 esbuild-transpile 目标降级失败`,
    ).toBe(viteEsbuild.version)
  })

  it('package-lock.json 根包 dependencies/devDependencies 与 package.json 逐键逐值一致', () => {
    const root = lock.packages?.['']
    expect(root, 'package-lock.json 的 packages[""] 根包条目缺失，锁文件结构不完整').toBeDefined()
    expect(
      root?.dependencies,
      'package-lock.json 根包 dependencies 缺失（package.json 有声明），请用 npm install --package-lock-only 同步',
    ).toEqual(pkg.dependencies)
    expect(
      root?.devDependencies,
      'package-lock.json 根包 devDependencies 缺失（package.json 有声明），请用 npm install --package-lock-only 同步',
    ).toEqual(pkg.devDependencies)
    expect(
      Object.keys(root?.dependencies ?? {}).sort(),
      'package-lock.json 根包 dependencies 的键与 package.json 不一致（可能残留已删依赖或漏同步）',
    ).toEqual(Object.keys(pkg.dependencies ?? {}).sort())
    expect(
      Object.keys(root?.devDependencies ?? {}).sort(),
      'package-lock.json 根包 devDependencies 的键与 package.json 不一致',
    ).toEqual(Object.keys(pkg.devDependencies ?? {}).sort())
  })
})
