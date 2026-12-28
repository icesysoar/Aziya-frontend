/**
 * vitest-run.ts — 单测入口（受限环境可跑的那条路）。
 * 受限沙箱禁管道：vite 打包配置、vitest forks IPC、esbuild 变换三处都会 EPERM ⇒ 本入口
 * configFile:false 读原生配置、pool 在 vitest.config 统一 threads。
 * 配置真相源仍只有 vitest.config.ts 一处。用法：npm test 或
 * node src/dev-vitest-run.ts [过滤串]；有失败用例即 1。
 * （另有 VITEST 环境位与 8.3 短名 TEMP 的归一，见下方两段。）
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { esbuildWasmFallbackImport } from './dev-esbuild-wasm-fallback.mjs'

// 仅受限沙箱（原生 esbuild 探测失败）才注册 wasm 回退并返回 worker 注入参数，见共享模块。
const esbuildWasmImport = esbuildWasmFallbackImport()

const argv = process.argv.slice(2)
// session-store 的服务端同步闸除了读 import.meta.env.VITEST 还认这一位 —— 编程入口
// （config:false）不会像 CLI 那样注入 import.meta.env，闸必须在这里关死：否则测试的
// 落盘节拍会去 fetch 真后端、把测试会话 migrate 上去，同步链还会把写盘尾巴拖进
// 下一条用例的清盘窗口（temp-voice 205 那条的偶发红就是这么来的）。worker 继承本进程环境。
process.env.VITEST = process.env.VITEST || 'true'
// Windows 的 TEMP 常是 8.3 短名（C:\Users\ADMINI~1\…）；libuv 的 fs.watch 在短名下会断言退出
// （`!_wcsnicmp(filename, dir, dirlen)`，exit 127，无汇总行）。换成 realpath 长名再起 worker。
try {
  const tmpLong = fs.realpathSync.native(os.tmpdir())
  if (tmpLong !== os.tmpdir()) {
    process.env.TEMP = tmpLong
    process.env.TMP = tmpLong
    process.env.TMPDIR = tmpLong
  }
} catch { /* 读不到就维持原样：测试环境的尽力而为，不拿它当产品失败 */ }
// ADR-004/005：把 git 的「向上找仓库」钉在 `<repo>/.tmp` 这一层之下。
// 现场：`.git/config` 被三次写成 core.bare=true（21:48 / 00:01:54 / 00:41:48），三次全落在跑套件的窗口里，
// 而三棵工作树共用同一份 common config ⇒ 任何一棵树里「在 .tmp 下、自己还没有 .git」的 cwd 都能顺着父目录
// 写到真仓的 config 上（离盘复现见 src/tests/unit/git-sandbox-isolation.test.ts）。逐个夹具搬出去只能保一棵树，
// 这一行保的是本棵树里**今后所有**的仓内临时目录 —— 含还没写出来的那些。
// 语义边界（刻意的，不是碰巧）：git 先认 cwd 自己，所以放在 .tmp 下的干净克隆（自带 .git）照旧可用。
try {
  const scratch = path.join(process.cwd(), '.tmp')
  const listed = (process.env.GIT_CEILING_DIRECTORIES || '').split(path.delimiter).filter(Boolean)
  if (!listed.some((p) => path.resolve(p) === path.resolve(scratch))) {
    process.env.GIT_CEILING_DIRECTORIES = [...listed, scratch].join(path.delimiter)
  }
} catch { /* 拼不出来就维持原样：多一道保险，不该让测试因为一道保险而起不来 */ }
// 只认一个开关 `--cache=<bool>`（commit-gate 沿用它关掉 transform 缓存：受管 fs-shim 拒写缓存
// 会以 unhandled EPERM 形状把全绿判成 exit 1）；其余位置参数仍按 vitest 的过滤串处理。
const cacheArg = argv.find((a) => a.startsWith('--cache='))
// commit-gate 传 `--report-json=<path>`：让 vitest 自带的 json reporter 落一份机器可读结果，
// 闸不再只靠 stdout 的 ANSI 汇总行判「有没有失败」。位置参数仍按 vitest 的过滤串处理。
const reportJsonArg = argv.find((a) => a.startsWith('--report-json='))
const filters = argv.filter((a) => !a.startsWith('--'))
const cacheDisabled = cacheArg ? cacheArg.slice('--cache='.length) === 'false' : false
const reportJsonPath = reportJsonArg ? reportJsonArg.slice('--report-json='.length) : null
// `--coverage` 在 filters 里会被剥掉（所有 `--` 开头的都算开关）；这里单独认它，
// 把配置里的 coverage 段（见 vitest.config.ts）打开。默认 `npm test` 不插桩。
const coverage = argv.includes('--coverage')

// 拆分口径（与 vitest 内部合并顺序一致，见 cli-api 的 `deepMerge({}, configDefaults, viteConfig.test, options)`）：
// · 配置文件里的 `test` 块**只有配置文件被加载时才生效**；`config:false` 跳过了加载，
// 所以必须把测试选项摊到顶层（CLI 形状）传进去 —— 事实仍只有一份，来自 vitest.config.ts。
// · vite 层的东西（plugins / resolve）走第 4 参 viteOverrides。
// vitest/vite 会在模块求值时就 import esbuild；必须等上面的回退钩子注册完再动态加载它们
const { startVitest } = await import('vitest/node')
const { default: userConfig } = await import('./vitest.config.ts')
const { test: testOptions, ...viteOptions } = userConfig
const vitest = await startVitest(
  'test',
  filters,
  {
    ...(testOptions ?? {}),
    ...(cacheDisabled ? { cache: false } : {}),
    ...(coverage ? { coverage: { ...(((testOptions ?? {}).coverage as Record<string, unknown> | undefined) ?? {}), enabled: true } } : {}),
    // 走 vitest 官方 json reporter 写 `--report-json` 指定的文件（Jest 兼容形状：
    // `testResults[]`，每个文件的 `assertionResults[]` 才是用例）。保留 default 档，stdout 照旧有人读。
    ...(reportJsonPath ? {
      reporters: ['default', ['json', { outputFile: reportJsonPath }]] as unknown as never,
    } : {}),
    ...(esbuildWasmImport ? {
      poolOptions: {
        ...(((testOptions ?? {}).poolOptions as Record<string, unknown> | undefined) ?? {}),
        threads: {
          ...((((testOptions ?? {}).poolOptions as Record<string, unknown> | undefined)?.threads as Record<string, unknown> | undefined) ?? {}),
          execArgv: ['--import', esbuildWasmImport],
        },
      },
    } : {}),
    // 跳过配置查找与打包（开关名见 vitest 内部 `options.config === false`）
    config: false,
    // 对齐 CLI 的 `vitest run`（编程入口缺省是 watch，留在 CI 里会挂着不退）
    watch: false,
  },
  viteOptions,
)
if (!vitest) {
  console.error('[vitest-run] 启动失败（startVitest 返回 undefined）')
  process.exit(1)
}
const fileStates = vitest.state.getFiles()
const files = fileStates.length
const countFailedCases = (tasks: any[]): number => tasks.reduce((n, t) => n + (t.type === 'test' && t.result?.state === 'fail' ? 1 : 0) + countFailedCases(t.tasks || []), 0)
const failedCases = fileStates.reduce((n, f) => n + countFailedCases(f.tasks || []), 0)
await vitest.close()
// 零命中不是通过：include/filter 配错时 startVitest 不报错，必须判红，避免把 0 passed 当绿
if (files === 0) {
  console.error('[vitest-run] 无测试文件命中（include 或 filter 不匹配），判失败')
  process.exit(1)
}
// 显式 exitCode：`startVitest` 是编程入口，它不会替调用方设进程退出码
process.exit(failedCases > 0 ? 1 : 0)
