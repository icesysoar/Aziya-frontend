'use strict'
/**
 * launcher-core.ts — 启动器核心逻辑（不依赖 electron 运行时，可在纯 Node 下测试）。
 * 职责：解析后端配置、spawn 后端进程、等待后端就绪、解析真实 server 的 stdout。
 *
 * 产物布局说明：本模块经 esbuild bundle 至 src/electron/out/launcher-core.cjs，
 * 路径计算一律基于 PROJECT_ROOT（向上探测 package.json），不假设 __dirname 层级。
 */
import { spawn } from 'child_process'
import http from 'http'
import fs from 'fs'
import os from 'os'
import path from 'path'
import backendConfig from './sys-backend-config.ts'
import type { RealParsed } from './sys-backend-config.ts'
/** 从 startDir 向上找最近的含 package.json 的目录（兼容源码 src/electron/ 与产物 src/electron/out/ 两种布局） */
function findProjectRoot(startDir: string): string {
  let dir = startDir
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return startDir
}

export const PROJECT_ROOT = findProjectRoot(__dirname)

/** 后端连接配置（resolveBackendConfig 的返回形状） */
export interface BackendConfig {
  mode: 'mock' | 'real'
  httpBase: string
  wsUrl: string
  token: string
  autoConnect: boolean
  realCmd?: string
  realCwd?: string
  parseReal?: (line: string) => { port: string; token: string; wsUrl: string; httpBase: string } | null
  /**
   * 装机态（②）：打包后 `PROJECT_ROOT` 落在**只读的 app.asar** 里，数据根与隐私根都从它推 ⇒
   * 开机第一次写任务账/日志就失败。壳侧（能拿到 `app.getPath('userData')` 那一侧）算好一份可写根传进来。
   * 两个必须**一起给**：只给一个就是本仓量过两次的「半隔离」（`src/mock/runtime-data.ts` 那条 warn）。
   */
  writableRoots?: { dataRoot: string; privateRoot: string }
}

/** 一次 mock 后端的启动计划（纯函数，不 import electron ⇒ 能在 vitest 里求值，判据见 lock ① 组） */
export interface BackendLaunch {
  exe: string
  args: string[]
  env: NodeJS.ProcessEnv
  /** 是不是用**随包自带**的那份 node 跑的（装机态必须是；用 Electron 自己当 Node 是另一条被否决的路） */
  viaBundledNode: boolean
  /** 打包态但备料里没有那颗 node ⇒ true（后端必然起不来，别静默） */
  missingBundledNode: boolean
  /** 打包态而调用方没给 writableRoots ⇒ true（那条路会把两个数据根留在只读 app.asar 里，②）。开发态恒 false */
  missingWritableRoots: boolean
  /**
   * 子进程的工作目录，必须是**盘上真实存在的一个目录**。
   * 为什么单独立一格：装机态 `PROJECT_ROOT` 落在 `resources/app.asar` 里，而 asar 是归档不是目录 ⇒
   * `spawn(exe, args, {cwd: <asar 路径>})` 报的是 `spawn <exe> ENOENT`（Node 在 Windows 上把坏 cwd
   * 算到文件头上，2026-10-19 装机实测：错误框写着 `spawn ...\Aziya.exe ENOENT`，那颗 exe 明明在盘上）。
   */
  cwd: string
}

/**
 * 启动后端的落点与执行体怎么定（①②，补 ④）：
 *  ① 开发态 = 系统 `node` 直跑 `src/mock/server.ts`（Node 原生擦类型）；装机态那台机器**没有 Node**，
 *     所以走 `resources/node.exe`（`src/scripts/stage-node-runtime.ts` 备料）跑编译产物 mock-server.js。
 *     刻意不用 Electron 自己当 Node：见下面 line ~200 那条老规矩与 `planBackendLaunch` 里那段实测记录。
 *  ② 装机态还把两根显式指到可写目录（调用方给的 `writableRoots`），两个 env 一起设、不留半隔离。
 *  ③ 非打包态 `process.resourcesPath` 是 undefined ⇒ 落点仍按 `src/mock/server.ts`，行为与改之前逐字相同。
 *  ④ `cwd` 必须给一个盘上真实存在的目录：装机态 `PROJECT_ROOT` 是 `app.asar` 里的路径，拿它当 cwd
 *     会让 spawn 报成「那颗 exe 找不到」，而错误框就挂在主进程上（2026-10-19 装机实测）。
 */
export function planBackendLaunch(p: {
  packaged: boolean
  resourcesPath?: string
  parentEnv?: NodeJS.ProcessEnv
  writableRoots?: { dataRoot: string; privateRoot: string }
  projectRoot?: string
}): BackendLaunch {
  const env: NodeJS.ProcessEnv = { ...(p.parentEnv || {}) }
  delete env.ELECTRON_RUN_AS_NODE
  const bundle = p.resourcesPath ? `${p.resourcesPath}/mock-server.js` : ''
  // 装机包自带一份真 Node（`resources/node.exe`，由 src/scripts/stage-node-runtime.ts 备料）。
  // ⚠ 刻意**不**用 process.execPath + ELECTRON_RUN_AS_NODE：本文件 line 200 那条老规矩写着
  // 「绝不用 Electron 的 execPath 去跑 server」，而且装机实测就是死在它上面 ——
  // spawn 一个 GUI 壳当 Node，报 ENOENT 弹「A JavaScript error occurred in the main process」。
  const bundledNode = p.resourcesPath ? `${p.resourcesPath}/${process.platform === 'win32' ? 'node.exe' : 'node'}` : ''
  const useBundle = p.packaged && !!p.resourcesPath
  // 打包档的工作目录取 resources 那一层：它是盘上真实存在的目录，而 PROJECT_ROOT 是 app.asar 里的路径
  //（归档不是目录 ⇒ 拿它当 cwd 会让 spawn 报成「exe 找不到」，2026-10-19 装机实测踩过）。
  const cwd = useBundle ? String(p.resourcesPath) : p.projectRoot || PROJECT_ROOT
  if (p.writableRoots) {
    env.AZIYA_DATA_ROOT = p.writableRoots.dataRoot
    env.AZIYA_PRIVATE_ROOT = p.writableRoots.privateRoot
  }
  return {
    exe: useBundle ? bundledNode : 'node',
    args: [useBundle ? bundle : 'src/sys-server.ts'],
    env,
    cwd,
    viaBundledNode: useBundle && !!bundledNode,
    // 打包态少哪一件都当场报出来，不静默按"能跑"算：缺 node = 后端起不来，缺两根 = 往只读目录写
    missingBundledNode: useBundle && !bundledNode,
    missingWritableRoots: useBundle && !p.writableRoots,
  }
}

/** server-info.json 的解析结果 */
export interface ServerInfo {
  port: string
  token: string
  wsUrl: string
  httpBase: string
}

/**
 * 读取原版 server 写入的 server-info.json，拿到 port/token。
 * 原版 server 把 { port, token } 写到 HANA_HOME/server-info.json。
 * 候选目录优先级：ICESY_SERVER_HOME → HANA_HOME → ~/.hanako → ~/.icesy-dev。
 * 返回 { port, token, wsUrl, httpBase } 或 null。
 */
export function readServerInfo(): ServerInfo | null {
  const candidates = [
    process.env.ICESY_SERVER_HOME,
    process.env.HANA_HOME,
    path.join(os.homedir(), '.hanako'),
    path.join(os.homedir(), '.icesy-dev'),
  ].filter(Boolean) as string[]
  for (const dir of candidates) {
    const p = path.join(dir, 'server-info.json')
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf-8'))
      if (data && data.port) {
        const port = String(data.port)
        return {
          port,
          token: data.token || '',
          wsUrl: `ws://127.0.0.1:${port}`,
          httpBase: `http://127.0.0.1:${port}`,
        }
      }
    } catch {
      /* 文件不存在或解析失败，试下一个 */
    }
  }
  return null
}

/**
 * 探测 server-info 记录的 server 是否真的活着（1.5s 超时）。
 * platform-11: 残留死记录（进程已消失）不得劫持启动 —— 任何 HTTP 响应（含 4xx/5xx）= 端口有活人。
 */
export function isServerAlive(httpBase: string): Promise<boolean> {
  return new Promise((resolve) => {
    const url = httpBase.replace(/\/+$/, '') + '/api/sessions/new'
    const req = http.get(url, { timeout: 1500 }, (res) => {
      res.resume()
      resolve(true)
    })
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
    req.on('error', () => resolve(false))
  })
}

/**
 * 解析后端配置。模式：`ICESY_BACKEND=mock`(默认) | `real`。
 * ：**real 只认显式 env**。旧逻辑会在未指定时读 `~/.icesy-dev/server-info.json` 并探活后
 * 自动切 real —— 那份记录属于别的应用，一旦活着，壳就连到别的后端、读写另一套用户数据，
 * 自己的后端还不启动。自动升级已撤；`readServerInfo`/`isServerAlive` 只供显式 real 复用已有实例。
 */
export async function resolveBackendConfig(): Promise<BackendConfig> {
  const explicit = process.env.ICESY_BACKEND || ''
  const mode: 'mock' | 'real' = explicit === 'real' ? 'real' : 'mock'
  if (mode === 'real') {
    const realCmd = process.env.ICESY_BACKEND_CMD || backendConfig.realCmd
    const realCwd = process.env.ICESY_BACKEND_CWD || backendConfig.realCwd
    if (!realCmd) throw new Error('[launcher] ICESY_BACKEND=real 必须同时给 ICESY_BACKEND_CMD（旧默认值指向别的项目，已撤）；拒绝启动，不静默落回 mock。')
    return {
      mode: 'real',
      httpBase: process.env.ICESY_HTTP_BASE || backendConfig.real.httpBase,
      wsUrl: process.env.ICESY_WS_URL || backendConfig.real.wsUrl,
      token: process.env.ICESY_TOKEN || backendConfig.real.token,
      autoConnect:
        process.env.ICESY_AUTO_CONNECT != null
          ? process.env.ICESY_AUTO_CONNECT === '1'
          : backendConfig.real.autoConnect,
      realCmd,
      realCwd,
      parseReal: backendConfig.parseReal,
    }
  }
  const cfg: BackendConfig = { mode: 'mock', ...backendConfig.mock }
  if (process.env.ICESY_HTTP_BASE) cfg.httpBase = process.env.ICESY_HTTP_BASE
  if (process.env.ICESY_WS_URL) cfg.wsUrl = process.env.ICESY_WS_URL
  if (process.env.ICESY_TOKEN) cfg.token = process.env.ICESY_TOKEN
  if (process.env.ICESY_AUTO_CONNECT != null) cfg.autoConnect = process.env.ICESY_AUTO_CONNECT === '1'
  return cfg
}

/**
 * 关键修复：剥离 ELECTRON_RUN_AS_NODE，避免子进程（server）被污染导致渲染/启动崩溃（旧坑）。
 * 同时绝不用 Electron 的 execPath 去跑 server —— 那等价于把 Electron 当 Node 启动。
 */
export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  return env
}

/** 轮询健康检查 URL，直到返回（默认 20s 超时）。 */
export function waitForServer(url: string, timeoutMs: number = 20000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume()
        resolve(true)
      })
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('waitForServer timeout: ' + url))
        else setTimeout(tick, 300)
      })
      req.on('timeout', () => req.destroy())
    }
    tick()
  })
}

/** 启动后端进程。mock 用普通 node 跑自带 mock-server；real 按 realCmd 启动原 Server。 */
export function startBackend(cfg: BackendConfig, packaged: boolean): ReturnType<typeof spawn> {
  if (cfg.mode === 'real') {
    const parts = (cfg.realCmd || '').split(' ').filter(Boolean)
    const [exe, ...args] = parts
    return spawn(exe, args, {
      cwd: cfg.realCwd,
      env: childEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }
  // platform-07: dev = 系统 node 直跑 src/mock/server.ts（Node 原生擦类型）；
  // 打包 = Electron 自带那颗 Node 跑 resources 下的编译产物 mock-server.js。
  // ⚠ 装机态那台机器上没有系统 node（①），所以执行体跟着这一档一起换；判据抽在
  // planBackendLaunch() 那一个纯函数里 —— 它不 import electron，所以能在 vitest 里真求值。
  // 「打包态」这一维**只由调用方给**（壳侧 app.isPackaged），不许从 process.resourcesPath 推：
  // 开发态的 Electron 一样有 resourcesPath（指向 node_modules/electron/dist/resources，那里面只有
  // default_app.asar）⇒ 拿它当判据就会去 spawn 一颗不存在的 resources/node.exe，后端静默不起、
  // 界面全线空（2026-10-20 用户看到的「我的载入中 / 助手 0 枚」正是这一形）。
  const launch = planBackendLaunch({
    packaged,
    resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath,
    parentEnv: process.env,
    writableRoots: cfg.writableRoots,
  })
  return spawn(launch.exe, launch.args, {
    cwd: launch.cwd,
    env: launch.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** 实时解析真实 server 的 stdout，捕获 port/token（best-effort）。 */
/** attachRealParser 回调收到的解析结果（内部保证非 null；setTimeout 兜底传空对象） */
export type RealServerResolved = Partial<RealParsed>

export function attachRealParser(
  proc: ReturnType<typeof spawn>,
  cfg: BackendConfig,
  onResolved: (r: RealServerResolved) => void,
): void {
  let buf = ''
  let done = false
  const handle = (chunk: Buffer) => {
    buf += chunk.toString()
    const lines = buf.split('\n')
    buf = lines.pop() || ''
    for (const line of lines) {
      const r = cfg.parseReal ? cfg.parseReal(line) : null
      if (r && !done) {
        done = true
        onResolved(r)
      }
    }
  }
  proc.stdout?.on('data', handle)
  proc.stderr?.on('data', (c: Buffer) => process.stdout.write('[backend] ' + c.toString()))
}
