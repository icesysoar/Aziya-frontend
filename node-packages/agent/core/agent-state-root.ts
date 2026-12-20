/**
 * agent-state-root.ts — 会话状态引擎（目标/清单/计划）的落点接缝：不直接 import runtime-data，否则 `fileURLToPath(import.meta.url)` 会进前端打包图、build 当场崩。
 * 落点做成注册制：Node 侧 mock/server.ts 启动时 setAgentRoots() 传唯一真相；没注册退回 AZIYA_PRIVATE_ROOT / AZIYA_DATA_ROOT（测试与离盘实例走这条）；
 * 仍拿不到就留空，让使用时报明白话而不是 import 时崩。浏览器侧永远没人调这几台引擎（它们改盘上的账），留空是正确形状。
 * ⚠ 导出用 `let`：ESM live binding 让注册后所有引用方看到新值。
 */


/**
 * 拼路径用 node:path，与本仓其它落点**同一把尺**（测试与其它模块都按 path.join 的结果比字符串，
 * 手工折成 '/' 会在 Windows 上比不中：同一个文件两个写法，看着像 bug 又不报错）。
 * import 一个 node: 模块本身在前端图里是无害的 —— 有害的是**在浏览器里调用它**，
 * 而这里的 join 只在 `setAgentRoots` 内跑，那一格只有 Node 侧会调。
 */
function joinSegments(...parts: string[]): string {
  // 浏览器图里 `node:path` 是空壳（见下面那条 import 注释）。正常路径只有 Node 侧会走到这里，
  // 但一旦有人在浏览器里调了 setAgentRoots，旧写法就是整屏白（TypeError: ...join is not a function）。
  // 兜底用 '/' 拼（与 runtime-data.ts 的 settingsFile 同口径），并留一行堆栈指出「谁在浏览器里调它」。
  const p = nodePath as unknown as { join?: (...a: string[]) => string }
  if (typeof p.join === 'function') return p.join(...parts)
  console.warn('[agent-state-root] 浏览器侧调用了 setAgentRoots —— 路径按 "/" 拼，调用栈：', new Error().stack)
  return parts.filter((x) => x !== '' && x !== undefined && x !== null).join('/').replace(/\/+/g, '/')
}

// ⚠ **default import**，不是 `{ join }`：`node:path` 在浏览器侧被 vite 换成空壳 external，
// 命名 import 会被 rollup 判成"`join` is not exported by __vite-browser-external"而 build 直接崩
// （2026-10-10 实测），而 default import  tolerated —— 本仓其余走这条路的重试都是这么写的。
import nodePath from 'node:path'
export let PRIVATE_ROOT = ''
export let MEMORY_STATE_ROOT = ''
export let AGENT_HOME_ROOT = ''
export let GLOBAL_KB_ROOT = ''
/** 计划文件那一格（Qoder CN 的 `plansDir` 等价） */
export let PLANS_DIR = ''
/** 记忆根名单用（计划模式的写路径例外那一族） */
export let LEGACY_MEMORY_ROOT = ''

/**
 * 注册落点。`privateRoot` 必填；`dataRoot` 缺省时只影响 `LEGACY_MEMORY_ROOT` 那一格。
 * 重复调用以最后一次为准（离盘实例与测试会这么干）。
 */
export function setAgentRoots(roots: { privateRoot: string; dataRoot?: string }): void {
  PRIVATE_ROOT = roots.privateRoot
  MEMORY_STATE_ROOT = joinSegments(PRIVATE_ROOT, 'memory-state')
  AGENT_HOME_ROOT = joinSegments(PRIVATE_ROOT, 'agents')
  GLOBAL_KB_ROOT = joinSegments(PRIVATE_ROOT, 'knowledge')
  PLANS_DIR = joinSegments(PRIVATE_ROOT, 'plans')
  LEGACY_MEMORY_ROOT = joinSegments(roots.dataRoot || joinSegments(PRIVATE_ROOT, 'data'), 'memory')
}

/**
 * 读环境变量。**必须走 globalThis 而不是裸 `process.env`**：
 * 浏览器里没有 `process` 这个全局，而这一支会在前端图里被求值（模块顶层那一句就跑它）。
 * 实测的坏形状：rollup 对 `process.env` 不报错、build 绿，浏览器一打开整屏白，
 * 报 `ReferenceError: process is not defined` —— 只有真开一次浏览器才看得见（2026-10-10 就撞在这）。
 */
function envOf(key: string): string | undefined {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  return env?.[key]
}

/** 没注册时按环境变量兜一次（测试、独立脚本、离盘实例）；注册过就不再看 env */
if (!PRIVATE_ROOT && envOf('AZIYA_PRIVATE_ROOT')) {
  setAgentRoots({
    privateRoot: envOf('AZIYA_PRIVATE_ROOT') as string,
    ...(envOf('AZIYA_DATA_ROOT') ? { dataRoot: envOf('AZIYA_DATA_ROOT') as string } : {}),
  })
}

/**
 * 取用前的那道闸。留空时抛的这一句是**给开发者看的**：它点名"谁来注册"，
 * 而不是让引擎去写一个相对路径 `memory-state/...`（那会悄悄写到进程当前目录，
 * 看起来像"落盘成功了"，实际把账写进了别人的工作目录）。
 */
export function requireAgentRoots(): void {
  if (PRIVATE_ROOT) return
  throw new Error(
    '会话状态引擎还没有落点：请在 Node 侧入口调用 setAgentRoots({ privateRoot })'
    + '（`mock/server.ts` 已经在启动时做了），或给进程设 AZIYA_PRIVATE_ROOT。'
    + '浏览器侧不该调用目标 / 清单 / 计划这三台引擎 —— 它们改的是盘上的账。',
  )
}

export function agentRootsReady(): boolean { return !!PRIVATE_ROOT }
