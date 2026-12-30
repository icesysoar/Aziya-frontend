// @vitest-environment node
// 工作区卫生守卫：esbuild 回退单一真源 + 已退役 seed 死模块防再生。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { esbuildWasmFallbackImport } from './dev-esbuild-wasm-fallback.mjs'

const ROOT = path.resolve(__dirname, '..')

// —— S3 防再生白名单（具名常量；加条目必须在注释里写出处，不许散在断言里）——
/** src/ 下合法常驻的 .tmp* 目录：`src/.tmp` 是 vite 配置本位落点 ——
 *  vite.config.ts:98 `root: 'src'` + :100 `cacheDir: '.tmp/vite'`（相对 vite root 解析）。
 *  扫到名字即停（不深入其内部），只放行这一条。 */
const SRC_TMP_WHITELIST = ['src/.tmp']
/** 根层 *.bundle 白名单：当前为空 ⇒ 一条都不许留（备份 bundle 的 ref 重建核对完即删，见 2026-12-30 仓库卫生清理）。 */
const ROOT_BUNDLE_WHITELIST: string[] = []

describe('工作区卫生：回退归一与死代码防再生', () => {
  it('ESBUILD_BINARY_PATH 已设时回退钩子不生效（正常环境零行为变化）', () => {
    const prev = process.env.ESBUILD_BINARY_PATH
    process.env.ESBUILD_BINARY_PATH = path.join(ROOT, 'node_modules', 'placeholder-esbuild')
    try {
      expect(esbuildWasmFallbackImport(), '显式指定原生 esbuild 时不应注册 wasm 钩子').toBeNull()
    } finally {
      if (prev === undefined) delete process.env.ESBUILD_BINARY_PATH
      else process.env.ESBUILD_BINARY_PATH = prev
    }
  })

  it('测试入口与前端构建入口共用同一回退模块，不得各自内联 registerHooks', () => {
    for (const rel of ['src/dev-vitest-run.ts', 'src/sys-build-frontend.mjs', 'src/sys-build-electron.ts']) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8')
      expect(src.includes('dev-esbuild-wasm-fallback.mjs'), `${rel} 未引用共享回退模块`).toBe(true)
      expect(src.includes('registerHooks('), `${rel} 仍内联 registerHooks，回退出现第二套实现`).toBe(false)
    }
  })

  it('共享回退模块对 wasm 入口做 realpath 归一（防 junction 下 transform$1 is not a function）', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/dev-esbuild-wasm-fallback.mjs'), 'utf8')
    expect(src.includes('realpathSync.native'), 'wasm 入口缺少 realpath 归一').toBe(true)
  })

  it('4 个已退役的 v1 seed 死模块不得再生（职责已由 sys-node-package-bootstrap/sys-package-docs 承接）', () => {
    for (const name of [
      'sys-seed-package-workflows.ts',
      'sys-seed-repo-tasks.ts',
      'sys-seed-repo-workflows.ts',
      'sys-stage-factory-skills.ts',
    ]) {
      expect(fs.existsSync(path.join(ROOT, 'src', name)), `${name} 是无引用的 v1 遗留死模块`).toBe(false)
    }
  })
})

describe('工作区卫生：S3 防再生（根层事故目录 / 根层 bundle / src 临时目录 / public 同名嵌套）', () => {
  it('a. 仓库根层不得出现 TMP=* 形状的目录（仅根层，不递归）', () => {
    const hits = fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^TMP=/.test(e.name))
      .map((e) => e.name)
    expect(hits, `根层 TMP=* 事故目录再生：${hits.join(', ')}`).toEqual([])
  })

  it('b. src/ 下不得出现 .tmp* 目录（白名单放行 src/.tmp —— vite 配置本位落点）', () => {
    const hits = fs
      .readdirSync(path.join(ROOT, 'src'), { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name.startsWith('.tmp'))
      .map((e) => `src/${e.name}`)
      .filter((rel) => !SRC_TMP_WHITELIST.includes(rel))
    expect(hits, `src/ 下 .tmp* 临时目录再生（白名单外）：${hits.join(', ')}`).toEqual([])
  })

  it('c. 仓库根层不得有白名单外的 *.bundle', () => {
    const hits = fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.bundle') && !ROOT_BUNDLE_WHITELIST.includes(e.name))
      .map((e) => e.name)
    expect(hits, `根层备份 bundle 再生（白名单外）：${hits.join(', ')}`).toEqual([])
  })

  it('d. src/public/ 下不得有同名嵌套子目录（public/<name>/<name>）', () => {
    const pub = path.join(ROOT, 'src', 'public')
    const hits: string[] = []
    if (fs.existsSync(pub)) {
      for (const e of fs.readdirSync(pub, { withFileTypes: true })) {
        if (!e.isDirectory()) continue
        const nested = path.join(pub, e.name, e.name)
        if (fs.existsSync(nested) && fs.statSync(nested).isDirectory()) hits.push(`src/public/${e.name}/${e.name}`)
      }
    }
    expect(hits, `src/public/ 出现同名嵌套目录：${hits.join(', ')}`).toEqual([])
  })
})
