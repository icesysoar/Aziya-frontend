import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'

// 两个坐标（2026-11-05 起必须都在 server.fs.allow 里，原因见下方 server 段注释）：
// ROOT      = 本配置文件所在目录 = 工作目录形态（本机是 Downloads\openaziya，junction）
// REAL_ROOT = 它 realpath 之后的真身（本机 .aziya\openaziya）；无 junction 时两者相同
const ROOT = fileURLToPath(new URL('.', import.meta.url))
const REAL_ROOT = ((): string => {
  try { return fs.realpathSync.native(ROOT) } catch { return ROOT }
})()

/**
 * 仓根 package.json 的 version（**版本号唯一真相源**，见 src/sys-version-source.ts）。
 * 这里不 import 那个模块 —— vitest.config.ts 是配置入口，早于任何 alias/插件解析，
 * 直接读文件最省事也最不容易被链路变化波及。读不到就回落 '0.0.0'（**只喂测试**，
 * 出货路径上的版本号一律走 vite.config.ts 从 package.json 读）。
 */
function readAppVersion(): string {
  try {
    const raw = fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    const version = String((JSON.parse(raw) as { version?: string }).version || '')
    return version || '0.0.0'
  } catch {
    return '0.0.0'
  }
}

/**
 * vitest.config.ts — 单测配置（回归防护验收门）
 * - alias 与 vite.config.ts 同源（'@' -> src），保证测试内导入与运行时解析一致
 * - environment: node —— 全部单测为纯逻辑/契约校验，无需 DOM
 * - include 只点名单测目录（2026-09-23 起位于 src/tests），避免误扫其余源码与 mock/
 * - plugins: vue —— 部分 composable（如 useNodeChat）经 node-registry 链路会 import .vue
 *   能力组件，无此插件则该链路在测试里解析失败（stream-01 回归需要它）。
 */
export default defineConfig({
  plugins: [vue()],
  // 关于页组件引用 __APP_COMMITS__ / __APP_COMMIT_SHA__ / __APP_BUILD_TIME__ (vite.config.ts
  // 构建时注入)。vitest 不走 vite.config.ts, 这里补同族 define, 否则挂载关于页即
  // ReferenceError。取值只服务测试断言 (about-updater.test.ts), 与真实构建解耦。
  // **不是当前提交数**（同日复核真实 HEAD 已 4305）；它只喂「V0.N 格式 + 挂载不炸」的牙口，
  // 真实版本号永远由构建时 `git rev-list --count HEAD` 现读（vite.config.ts:12）。
  // 每次提交 +1 就会让这里的快照过期 —— 故意不跟：跟了就等于在测试里复刻 git 调用，
  // 而测试环境读 git 正是要绕开的（见 src/scripts/vitest-run.ts 头注）。
  // ⚠ __APP_VERSION__ 原来写死 '0.1.0-test'（2026-11-30 治「版本号散点」时改）：
  //   写死的意思是「壳升到 0.1.2 后这个值还停在 0.1.0」⇒ 与 package.json 说的不是同一版。
  //   现在从 package.json 读真相源再缀 '-test'（仍是合法 semver 预发布号），
  //   既不会漂，也保留了「这是测试值、不是出货值」的标记。
  define: {
    __APP_VERSION__: JSON.stringify(`${readAppVersion()}-test`),
    __APP_COMMITS__: JSON.stringify(4194),
    __APP_COMMIT_SHA__: JSON.stringify('testsha'),
    __APP_BUILD_TIME__: JSON.stringify('2026-10-16T00:00:00.000Z'),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
    // 本仓开发盘常为网络映射盘（Z: → \\<host>\<share>）。Vite 默认对模块做 realpath
    // 解析，会把映射盘 cwd 还原成 UNC 真身，中文段还会被 GBK 污染 ⇒ ERR_MODULE_NOT_FOUND
    // （vite-node 兜不住）。当初因此设 true，理由附一句「本地盘 node_modules 无 symlink ⇒
    // typecheck-env-20261030 的 junction。true 下 setupFiles 被 realpath 到真身坐标、测试链
    // 走 junction 坐标 ⇒ 同一 registry 模块双实例 ⇒ 录用注册表空（node 域「用例跑全、断言
    // 全红」就是这个形状）。改 false：两链统一走 junction 坐标。读数见本条提交说明
    // （实验件留在 .tmp/ctx-experiment/，未入库）。
    preserveSymlinks: false,
  },
  // 新增，治 jsdom 域（vitest 的 test 块没有 fs 选项，这条只能走 vite 层 server.fs）。
  // 机制：jsdom 环境 transformMode="web"（vitest 2.1.9 resolveConfig）⇒ loadAndTransform 走非
  // ssr 分支 ⇒ 先过 isFileServingAllowed；其默认 allow 只含 junction 根 + vitest/vite 的 dist
  // ⇒ 真身坐标被拦 ⇒ 根本不发起 readFile ⇒ code=null ⇒ 报「Does the file exist?」（文件确实在）。
  // strict:false 关掉这道闸；allow 同时写两个坐标是因为：junction 根是所有会话与闸的默认 cwd，
  // 真身根才是源码与 node_modules 实体的落点 —— 少任一条就有一半运行形态挂掉。注入后实测
  // junction cwd 两支 jsdom 转绿（probe 见 readFile OK），真身 cwd 5 支 171 用例全绿。
  server: {
    fs: {
      strict: false,
      allow: [ROOT, REAL_ROOT],
    },
  },
  test: {
    environment: 'node',
    include: ['src/*.test.ts', 'src/**/*.test.ts'],
    /**
     * 线程池，而不是 vitest 缺省的 `forks`（2026-09-30 实测）。
     * `forks` 走 `child_process.fork` —— 那条通道是**管道**，受限沙箱禁止进程建管道 ⇒ EPERM，
     * 一条用例都跑不到（实测 `ProcessWorker.initialize → fork → EPERM`）。
     * `threads` 走 `worker_threads`/MessagePort（进程内），实测可用。
     * 口径统一放在这里而不是某个入口脚本里：`npm test` 与 `npx vitest` 必须是同一套跑法。
     */
    pool: 'threads',
    /**
     * 这里**不加**全局 testTimeout。2026-10-11 我先加过一版 20s，理由是「全仓扫描在 5s 上假红」，
     * 那个判断是错的：真正的慢源来自探针自己的环境 —— 为了让 esbuild 不在删 %TEMP% 时被拒，
     * 我把 TEMP/TMPDIR/TMPDIR 指进仓内 `.tmp-*`，而本仓在**网络映射盘**上，于是
     * `os.tmpdir()` 那一批真读盘/真装载的用例（bypass-display ③、save-image-merged、glob-tool-paths）
     * 一起被拖到 30s 撞墙。同一批用例把 TEMP 还原成系统本地临时目录后 **13/13 全绿**（实测）。
     * 结论：跑测试别改 TEMP；只有 `npm run build` 才需要那一步。判据保持默认的严，读数才可比。
     */
    // 全局注入 localStorage / scrollIntoView / $t (见 src/vitest.setup.ts 说明)
    // 落点随 从仓库根迁入 src/tests/：根目录只留配置，测试件住测试目录。
    coverage: {
      provider: 'v8',
      // （终端只给四个总数），于是「补测试」只能靠猜哪只文件没测到 —— 目标里的「单测覆盖」因此
      // 长期停在口头。加这一档把每只文件的 % 落到 reportsDirectory 那份 JSON 里（同一目录、
      // gitignored，不改产品构建，也不改任何判据阈值：`all` 的范围与 include/exclude 一字未动）。
      reporter: ['text-summary', 'json-summary'],
      reportsDirectory: '.tmp/cov',
      reportOnFailure: true,
      include: ['src/**/*.{ts,vue}'],
      exclude: ['src/*.test.ts', 'src/**/*.d.ts', 'src/electron/out/**'],
    },
    setupFiles: ['./src/vitest.setup.ts'],
    globalSetup: ['./src/vitest-global-setup.ts'],
  },
})
