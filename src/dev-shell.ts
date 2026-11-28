/**
 * dev-shell.ts — 开发态一条命令起齐 vite + Electron 窗口（自 aziya 壳回灌，2026-10-30）
 * ============================================================================
 * 用户诉求：「优化下修改代码会自动刷新相当是重启一样的」。
 * 这一条命令把开发态那两样东西一次拉齐：
 *   · vite dev server（渲染层：.vue 走 HMR，.ts 走 full reload）
 *   · Electron 窗口（经既有 `src/electron/out/launch.cjs` 那条路：沙盒策略 / 日志落盘 / READY 标记都在那一层）
 *   · 后端 8787（**由 Electron 主进程拉起** —— 后端是主进程的孩子，不是本脚本的）
 */
/**
 * 为什么后端不由本脚本拉：后端只能有**一个主人**。主进程已经会 spawn 它、探它的身份、
 * 收它、并在源码变更时换它（见 `src/electron/main/main.ts` 的 dev-watch 那一段）。
 * 本脚本再拉一份 ⇒ 两个进程抢 8787，而「复用已有后端」那条既定口径会把本进程的孩子洗掉。
 */
/**
 * 为什么端口不写死：vite 的 `server.port` 被占时会**静默换号**（本仓 vite.config.ts 没设 strictPort）。
 * 写死 33333 的后果是 Electron 连到**别的站**（或连不上），而界面上看不出任何异常。
 * 所以这里从 vite 自己的启动输出里读出它**真正**绑定的地址，再经 `AZIYA_DEV_WEB_ORIGIN`
 * 递给主进程（主进程那一侧的判据在 main.ts 的 `DEV_WEB_ORIGIN`，只此一处）。
 *
 * 用法：node src/scripts/dev-shell.ts（即 `npm run dev:shell`）
 *   Ctrl+C 收干净（vite + Electron 那一棵树）。
 * ⚠ 本仓的 launch.cjs **没有** `--dev` 这个开关（那是 aziya 壳那侧的启动器），所以这里直接把
 *   开发态的环境变量递进去（OPENAZIYA_DEV=1 ⇒ main.ts 的 IS_DEV）。
 * ============================================================================
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { declaredNodeRange, isValidNodeRange, nodeSatisfies } from './node-range.ts'
import { killProcessTree } from './core-kill-tree.ts'
import backendConfig from './sys-backend-config.ts'
// ⚠ 判据在 shared/backend-health.ts，**不是** launcher-core.ts —— 后者用 `__dirname`
//   定位项目根（只能活在 esbuild 出来的 CJS 产物里），原生 ESM 直接 import 会炸。
import { probeBackendHealth } from './sys-backend-health.ts'
const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const VITE_BIN = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
const LAUNCH_CJS = path.join(ROOT, 'dist-electron', 'launch.cjs')
const BUILD_ELECTRON = 'src/sys-build-electron.ts'

const say = (s = '') => console.log(s)

function fail(title: string, detail: string, hint?: string): never {
  say('')
  console.log(`      ✗ ${title}`)
  if (detail) console.log(`        ${detail}`)
  if (hint) console.log(`        ${hint}`)
  say('')
  say('  开发环境启动中止。')
  process.exit(1)
}

/**
 * 剥掉 ANSI 转义序列（颜色码）。
 *
 * ⚠ 这一步不是洁癖：vite 的输出**即便不是 TTY 也带颜色码**，而且颜色码会插在 URL **中间** ——
 * 实测那一行是 `…Local\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m23334\x1b[22m/\x1b[39m`
 * ⇒ 不剥色码，「Local:」这四个字后面跟的不是一个冒号而是转义序列 ⇒ URL 根本匹配不到
 * ⇒ 整条开发链卡在「vite 起来了但 Electron 不起来」。
 */
function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
}

/**
 * 从 vite 的启动输出里读出它**真正**绑定的地址。
 *
 * vite 5 的形状：`➜  Local:   http://localhost:33333/`（带颜色码，见 stripAnsi）。
 * ⚠ 端口被占时这一行的端口会变（静默换号）—— 这正是**不能**在别处写死缺省端口（本仓 33333）的原因。
 * 读不到就返回 null（不许猜一个默认端口顶上去：猜错的后果是连到别的站，且看不出异常）。
 */
export function parseViteLocalUrl(text: string): string | null {
  const m = stripAnsi(text).match(/Local:\s*(https?:\/\/[^\s/]+)/)
  return m ? m[1].replace(/\/+$/, '') : null
}

/** 跑一个 node 脚本（构建用），透传输出；失败即中止 */
function runNodeScript(rel: string, label: string): void {
  const script = path.join(ROOT, rel)
  const r = spawnSync(process.execPath, [script], { cwd: ROOT, stdio: 'inherit' })
  if (r.status !== 0) {
    fail(`${label}失败`, `退出码 ${r.status ?? '（信号终止）'}`, '按上面的报错修完后重跑本命令')
  }
}

// ─────────────────────────────────────────────────────────────────────────
// 主流程
// ─────────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  // 0) 横幅
  say('')
  say('  ╔══════════════════════════════════════════════════════════╗')
  say('  ║   Aziya · 开发环境（vite + Electron + 后端热循环）        ║')
  say('  ╚══════════════════════════════════════════════════════════╝')
  say('')
  say(`      项目根   ${ROOT}`)
  say(`      Node     ${process.version}  (${process.execPath})`)

  // 1) Node 版本（唯一真相源 = package.json 的 engines.node，判据在 src/scripts/node-range.ts）
  const NODE_RANGE = declaredNodeRange(ROOT)
  if (!isValidNodeRange(NODE_RANGE)) {
    fail(
      'package.json 的 engines.node 不是合法的版本范围',
      `当前写的是 ${JSON.stringify(NODE_RANGE)}`,
      '这一格是本仓对 Node 版本的唯一声明（启动器与提交闸都读它）⇒ 写错会让两处判据一起失灵，先把它改对',
    )
  }
  if (!nodeSatisfies(process.version, NODE_RANGE)) {
    fail(
      `Node 版本不满足本仓要求（当前 ${process.version}）`,
      `本仓要求 ${NODE_RANGE} —— 这一句在 package.json 的 engines.node 里，是唯一真相源`,
      '用满足范围的 Node 起本命令（nvm use / 换 PATH 都可）',
    )
  }
  say(`      ✓ Node ${process.version} 满足要求（${NODE_RANGE}）`)

  // 2) 依赖 + 主进程产物
  say('')
  say('  [1/3] 依赖与主进程产物')
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) {
    fail('依赖未安装（缺 node_modules）', '首次运行或刚拉下来代码时需要先装一次', '在项目根执行：npm install')
  }
  if (!fs.existsSync(VITE_BIN)) {
    fail('vite 不在盘上', `找不到 ${path.relative(ROOT, VITE_BIN)}`, '在项目根执行：npm install')
  }
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'))) {
    fail('electron 二进制缺失', 'node_modules 装得不全', '在项目根执行：npm install')
  }
  // 主进程产物每次重建：Electron 跑的是 bundle，改了 main.ts 不重建就还是旧壳。
  // （esbuild 一秒内跑完；这一步不做类型检查 —— 类型门禁在 npm run gate）
  runNodeScript(BUILD_ELECTRON, '主进程产物构建')
  if (!fs.existsSync(LAUNCH_CJS)) {
    fail('启动器产物缺失', path.relative(ROOT, LAUNCH_CJS), '上面那步应该已经构建过')
  }
  say('      ✓ 主进程产物就绪')

  // 3) 后端端口预检（不抢也不杀）
  const httpBase = backendConfig.mock.httpBase
  const occupied = await probeBackendHealth(httpBase)
  if (occupied) {
    fail(
      `端口 ${httpBase} 上已有一个后端在跑（pid ${occupied.pid}）`,
      '开发态那条热循环要**自己持有**后端进程：端口上站着别人的 ⇒ 本进程的孩子会退出复用，改了后端代码换不动它',
      '先停掉那一个（任务管理器），或设 MOCK_PORT 换一个端口再起本命令（离盘验证请同时给 AZIYA_DATA_ROOT 与 AZIYA_PRIVATE_ROOT）',
    )
  }

  // 4) 起 vite —— 从它的输出里读出真实地址
  say('')
  say('  [2/3] vite dev server')
  const viteProc: ChildProcess = spawn(process.execPath, [VITE_BIN, '--clearScreen', 'false'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  })
  let viteTail = ''
  let viteOrigin: string | null = null
  let launcherPid = 0
  let shuttingDown = false

  /** 收干净：vite + Electron 那一棵树（launch.cjs → electron） */
  const shutdown = (code: number): void => {
    if (shuttingDown) return
    shuttingDown = true
    try {
      if (viteProc && viteProc.exitCode === null) viteProc.kill()
    } catch {
      /* 已经退了 */
    }
    if (launcherPid) {
      try {
        killProcessTree(launcherPid, 'dev-shell')
      } catch {
        /* 收不动就算了：Electron 自己也会退 */
      }
    }
    process.exit(code)
  }

  /** vite 报出真实地址 ⇒ 起 Electron（走既有 launch.cjs 那条路；开发档由 env 递进去） */
  const startElectron = (origin: string): void => {
    say('')
    say('  [3/3] Electron 窗口')
    say(`      渲染层基址 ${origin}（已递进主进程，改了 vite 端口也不会连错站）`)
    say('      后端由主进程拉起；改后端代码会自动换后端（渲染层不重启）')
    say('')
    const child = spawn(process.execPath, [LAUNCH_CJS], {
      cwd: ROOT,
      stdio: 'inherit',
      // 本仓的 launch.cjs 没有 --dev 开关（那是 aziya 壳那侧的启动器）⇒ 开发档直接由 env 认：
      //   OPENAZIYA_DEV=1 → main.ts 的 IS_DEV；AZIYA_DEV_WEB_ORIGIN = vite 真正绑定的地址。
      env: { ...process.env, OPENAZIYA_DEV: '1', AZIYA_DEV_WEB_ORIGIN: origin },
    })
    launcherPid = child.pid ?? 0
    child.on('error', (e: Error) => {
      fail('Electron 起不来', e.message, '检查 node_modules/electron 是否完整（npm install）')
    })
    child.on('exit', (code, signal) => {
      say('')
      if (signal) say(`  应用被信号 ${signal} 结束。`)
      else if (code === 0) say('  应用已正常退出。')
      else say(`  应用异常退出（退出码 ${code}）。真因在上面那几行 launch 输出里。`)
      shutdown(typeof code === 'number' ? code : 1)
    })
  }

  viteProc.stdout?.on('data', (c: Buffer) => {
    const t = c.toString()
    process.stdout.write(t)
    viteTail = (viteTail + t).slice(-4000)
    if (!viteOrigin) {
      const u = parseViteLocalUrl(viteTail)
      if (u) {
        viteOrigin = u
        startElectron(u)
      }
    }
  })
  viteProc.stderr?.on('data', (c: Buffer) => process.stderr.write(c))
  viteProc.on('error', (e: Error) => {
    fail('vite 起不来', e.message, '在项目根执行：npm install')
  })
  viteProc.on('exit', (code) => {
    if (viteOrigin) return // 收尾阶段（应用退了才轮到 vite）不重复报错
    fail('vite 提前退出', `退出码 ${code ?? '（信号终止）'}`, '上面那几行 vite 输出里有真因')
  })

  process.on('SIGINT', () => shutdown(0))
  process.on('SIGTERM', () => shutdown(0))

  // vite 一直没报出地址（装依赖、端口全占、机器卡住…）—— 不许无限等下去
  setTimeout(() => {
    if (!viteOrigin) {
      fail('vite 60 秒内没报出本地地址', '上面那几行 vite 输出里有真因', '端口全被占的话 vite 会换号；换号也失败说明机器上实在没端口了')
    }
  }, 60000).unref?.()
}

// ⚠ 只在**被直接执行**时才跑（单测 import 本文件只取纯函数）。
//   判据与 src/scripts/test-inventory.ts 那一条同款：看 argv[1] 是不是本文件。
const invoked = (process.argv[1] ?? '').replace(/\\/g, '/')
if (invoked.endsWith('dev-shell.ts')) void main()
