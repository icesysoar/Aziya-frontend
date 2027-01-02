/**
 * core-solver-step-bridge.ts — 持久 Rust solver-sidecar 子进程步进客户端桥。
 *
 * 职责：把 aziya.geo.v1 载体的 point 层与 detail 节拍打包为 NDJSON 发给常驻
 * `solver-sidecar` 进程，再把响应映射回全新深拷贝 DataCarrier（不可变更新）。
 *
 * 协议与字段口径（与 native/solver-core/src/bin/solver-sidecar.rs 对齐）：
 * - 请求 `{ id, op: 'step_dop' | 'step_particles', dt, default_life?, points, dop_step?, dop_time? }`；
 *   点字段 `{ id, age, v, P, weight, life, Cd }`（life 为总寿命上限而非剩余倒计时；
 *   无点级寿命覆盖时发 `null`，sidecar 内部记 NaN 并回退 default_life / DEFAULT_PARTICLE_LIFE=10，
 *   与 TS core-particle-solver.ts 的 `age`（已活时长）+ `life`（总寿命）语义完全一致，无需换算）。
 * - `step_dop` 请求传当前 detail `dop.step`（缺省 0）与 `dop.time`（缺省 0）；Rust `step_dop_rs`
 *   内部执行 `dop_step + 1`、`dop_time + dt` 并回传新值，桥写回 detail 的 `dop.step`/`dop.time`/`dop.version`/`count`。
 * - 映射回 point 层时：先用 `blastPrimitive` 按 sidecar 存活结果剔除过期点（同步拓扑/组表/类型元数据，
 *   存活点保持原相对顺序压缩为 0..n-1），再按存活顺序用 `writeAttribute` 覆盖
 *   `P`/`v`/`age`/`weight`/`Cd`/`life`，保留原有点的其它非求解器属性。
 *
 * 超时与生命周期约定：
 * - 单请求默认超时 `timeoutMs`（默认 30000ms）：超时即从 pending Map 移除并 reject 对应 Promise；
 *   桥本身保持可用（sidecar 单线程顺序处理，后续响应若迟到会因无 pending 匹配而被忽略并 warn），
 *   不做隐式重启以免在途请求状态错乱。
 * - 子进程意外退出 / spawn error：立即 reject 全部 pending，之后的新请求直接拒绝。
 * - `close()` 幂等：置关闭标记 → 拒绝所有未完成请求 → 关闭 stdin（sidecar 读到 EOF 自行退出），
 *   兜底定时 kill（仅本实例 child）并等待 `'exit'` 事件（带超时兜底 resolve），不留无主句柄。
 */

import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  blastPrimitive,
  cloneCarrier,
  isDataCarrier,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'
import { DOP_SOLVER_VERSION } from './core-dop-solver.ts'

export type SolverStepFn = (c: DataCarrier, dt: number) => DataCarrier | Promise<DataCarrier>

export interface EnsureRustSidecarOptions {
  /** 显式指定 sidecar 可执行文件路径；给出时必须存在 */
  binaryPath?: string
  /** 覆盖 cargo target 目录（默认取 CARGO_TARGET_DIR 或 %LOCALAPPDATA%/Temp/aziya-solver-target） */
  cargoTargetDir?: string
}

export interface CreateRustSolverBridgeOptions extends EnsureRustSidecarOptions {
  /** 单请求超时（毫秒），默认 30000 */
  timeoutMs?: number
  /** 可选默认寿命覆盖（秒，有限正数）；缺省用两端一致的 DEFAULT_PARTICLE_LIFE=10 */
  defaultLife?: number
}

export interface RustSolverBridge {
  stepDop: SolverStepFn
  stepParticles: SolverStepFn
  close(): Promise<void>
}

interface SidecarPoint {
  id: number
  age: number
  v: [number, number, number]
  P: [number, number, number]
  weight: number
  life: number | null
  Cd: [number, number, number]
}

interface SidecarResponse {
  id?: number | string | null
  ok: boolean
  error?: string
  op?: string
  points?: SidecarPoint[]
  count?: number
  detail_count?: number
  dop_step?: number
  dop_time?: number
  dop_version?: string
}

interface PendingRequest {
  resolve: (msg: SidecarResponse) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

const DEFAULT_TIMEOUT_MS = 30_000
const BUILD_TIMEOUT_MS = 300_000
const CLOSE_STDIN_GRACE_MS = 1200
const CLOSE_KILL_GRACE_MS = 1200
const CLOSE_HARD_TIMEOUT_MS = 4000

const buildInFlight = new Map<string, Promise<string>>()

function sidecarExeName(): string {
  return process.platform === 'win32' ? 'solver-sidecar.exe' : 'solver-sidecar'
}

/** 把 Git Bash 风格的 /c/Users/... 归一为 Windows cargo 可识别的 C:\Users\... */
function normalizeCargoTargetDir(raw: string): string {
  const m = /^\/([a-zA-Z])\/(.+)$/.exec(raw)
  if (m) return `${m[1].toUpperCase()}:\\${m[2].replace(/\//g, '\\')}`
  return raw
}

function defaultCargoTargetDir(): string {
  const envTarget = process.env.CARGO_TARGET_DIR?.trim()
  if (envTarget) return normalizeCargoTargetDir(envTarget)
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || 'C:\\Users\\Soara\\AppData\\Local'
    return path.join(localAppData, 'Temp', 'aziya-solver-target')
  }
  return path.join(os.tmpdir(), 'aziya-solver-target')
}

function solverCoreDir(): string {
  const fromModule = fileURLToPath(new URL('../native/solver-core', import.meta.url))
  if (fs.existsSync(path.join(fromModule, 'Cargo.toml'))) return fromModule
  return path.resolve(process.cwd(), 'native/solver-core')
}

function augmentedCargoPath(): string {
  const home = process.env.USERPROFILE || os.homedir()
  const cargoBin = path.join(home, '.cargo', 'bin')
  const cur = process.env.PATH ?? process.env.Path ?? ''
  const parts = cur.split(path.delimiter).filter(Boolean)
  return parts.includes(cargoBin) ? cur : [cargoBin, ...parts].join(path.delimiter)
}

async function buildSidecarBinary(targetDir: string, binPath: string): Promise<string> {
  const manifestPath = path.join(solverCoreDir(), 'Cargo.toml')
  const args = ['build', '--release', '--bin', 'solver-sidecar', '--manifest-path', manifestPath]
  await new Promise<void>((resolve, reject) => {
    const child = spawn('cargo', args, {
      cwd: solverCoreDir(),
      env: { ...process.env, CARGO_TARGET_DIR: targetDir, PATH: augmentedCargoPath() },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stderrTail = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* ignore */ }
      reject(new Error(`cargo build solver-sidecar 超时（${BUILD_TIMEOUT_MS}ms）`))
    }, BUILD_TIMEOUT_MS)
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-8000)
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(new Error(`启动 cargo 失败: ${err.message}`))
    })
    child.on('exit', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`cargo build solver-sidecar 失败（exit=${String(code)}）：\n${stderrTail}`))
    })
  })
  if (!fs.existsSync(binPath)) {
    throw new Error(`cargo build 成功但未找到 sidecar 二进制: ${binPath}`)
  }
  return binPath
}

/**
 * 定位（必要时自动 release 构建）solver-sidecar 可执行文件并返回路径。
 * 构建产物始终落在 cargo target 目录下，不在 native/solver-core 内生成 target/。
 */
export async function ensureRustSidecarBinary(options: EnsureRustSidecarOptions = {}): Promise<string> {
  if (options.binaryPath) {
    const explicit = path.resolve(options.binaryPath)
    if (!fs.existsSync(explicit) || !fs.statSync(explicit).isFile()) {
      throw new Error(`指定的 solver-sidecar 二进制不存在: ${explicit}`)
    }
    return explicit
  }
  const targetDir = path.resolve(options.cargoTargetDir || defaultCargoTargetDir())
  const binPath = path.join(targetDir, 'release', sidecarExeName())
  if (fs.existsSync(binPath) && fs.statSync(binPath).isFile()) return binPath

  let pendingBuild = buildInFlight.get(targetDir)
  if (!pendingBuild) {
    pendingBuild = buildSidecarBinary(targetDir, binPath).finally(() => {
      buildInFlight.delete(targetDir)
    })
    buildInFlight.set(targetDir, pendingBuild)
  }
  return pendingBuild
}

function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function vec3(v: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(v) || v.length !== 3) return [...fallback]
  const a = v.map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : null))
  return a.every((x) => x !== null) ? [a[0]!, a[1]!, a[2]!] : [...fallback]
}

function sortedPointIndices(c: DataCarrier): number[] {
  return Object.keys(c.levels.point ?? {})
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b)
}

function detailNumber(c: DataCarrier, name: string): number {
  const rec = c.levels.detail?.[0]
  return finiteOr(rec ? rec[name] : undefined, 0)
}

function toSidecarPoints(c: DataCarrier, indices: number[]): SidecarPoint[] {
  const table = c.levels.point ?? {}
  return indices.map((i) => {
    const rec = table[i] ?? {}
    const ownLife = finiteOr(rec.life, NaN)
    return {
      id: finiteOr(rec.id, i),
      age: finiteOr(rec.age, 0),
      v: vec3(rec.v, [0, 0, 0]),
      P: vec3(rec.P, [0, 0, 0]),
      weight: finiteOr(rec.weight, 1),
      life: Number.isFinite(ownLife) && ownLife > 0 ? ownLife : null,
      Cd: vec3(rec.Cd, [0, 0, 0]),
    }
  })
}

/**
 * 把 sidecar 返回的点集与节拍映射为全新 DataCarrier（不改输入 c）。
 * sidecar 存活点顺序 = 输入存活点按原下标升序，故与 blastPrimitive 压缩后的下标一一对应。
 */
function applyResponseToCarrier(c: DataCarrier, res: SidecarResponse, op: 'step_dop' | 'step_particles', dt: number): DataCarrier {
  const srcIndices = sortedPointIndices(c)
  const srcTable = c.levels.point ?? {}
  const rustPoints = Array.isArray(res.points) ? res.points : []

  // 双指针对齐存活点与原下标（id 已随请求往返保留），找出被终止的原下标
  const survivedOrigIndices: number[] = []
  const survivedOrigSet = new Set<number>()
  let cursor = 0
  for (const rp of rustPoints) {
    const targetId = finiteOr(rp.id, -1)
    let foundPos = -1
    for (let j = cursor; j < srcIndices.length; j++) {
      const origIdx = srcIndices[j]
      const origId = finiteOr(srcTable[origIdx]?.id, origIdx)
      if (origId === targetId) { foundPos = j; break }
    }
    if (foundPos < 0) foundPos = Math.min(cursor, Math.max(0, srcIndices.length - 1))
    if (srcIndices.length > 0) {
      const origIdx = srcIndices[foundPos]
      cursor = foundPos + 1
      if (!survivedOrigSet.has(origIdx)) {
        survivedOrigSet.add(origIdx)
        survivedOrigIndices.push(origIdx)
      }
    }
  }

  const expired = srcIndices.filter((i) => !survivedOrigSet.has(i))
  let out: DataCarrier = expired.length > 0
    ? blastPrimitive(c, { level: 'point', elements: expired })
    : cloneCarrier(c)

  // blastPrimitive 后存活点已压缩到 0..n-1 且顺序与 rustPoints 一致
  const compactIndices = sortedPointIndices(out)
  for (let k = 0; k < rustPoints.length && k < compactIndices.length; k++) {
    const rp = rustPoints[k]
    const idx = compactIndices[k]
    writeAttribute(out, 'point', idx, 'P', vec3(rp.P, [0, 0, 0]))
    writeAttribute(out, 'point', idx, 'v', vec3(rp.v, [0, 0, 0]))
    writeAttribute(out, 'point', idx, 'age', finiteOr(rp.age, 0))
    writeAttribute(out, 'point', idx, 'weight', finiteOr(rp.weight, 1))
    if (typeof rp.life === 'number' && Number.isFinite(rp.life) && rp.life > 0) {
      writeAttribute(out, 'point', idx, 'life', rp.life)
    }
    writeAttribute(out, 'point', idx, 'Cd', vec3(rp.Cd, [0, 0, 0]))
  }

  writeAttribute(out, 'detail', 0, 'count', sortedPointIndices(out).length)
  if (op === 'step_dop') {
    writeAttribute(out, 'detail', 0, 'dop.step', finiteOr(res.dop_step, detailNumber(c, 'dop.step') + 1))
    writeAttribute(out, 'detail', 0, 'dop.time', finiteOr(res.dop_time, detailNumber(c, 'dop.time') + dt))
    writeAttribute(
      out,
      'detail',
      0,
      'dop.version',
      typeof res.dop_version === 'string' && res.dop_version ? res.dop_version : DOP_SOLVER_VERSION,
    )
  }
  return out
}

/** 创建常驻 sidecar 子进程桥；同一实例内并发 step 通过递增 id 配对互不串线。 */
export async function createRustSolverBridge(
  options: CreateRustSolverBridgeOptions = {},
): Promise<RustSolverBridge> {
  const timeoutMs = typeof options.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_TIMEOUT_MS
  const binaryPath = await ensureRustSidecarBinary({
    binaryPath: options.binaryPath,
    cargoTargetDir: options.cargoTargetDir,
  })

  const child: ChildProcess = spawn(binaryPath, [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })

  let nextId = 1
  const pending = new Map<number, PendingRequest>()
  let stdoutBuf = ''
  let stderrTail = ''
  let closed = false
  let exited = false
  let exitDescription = ''
  let closePromise: Promise<void> | null = null

  const failAllPending = (err: Error): void => {
    for (const p of pending.values()) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    pending.clear()
  }

  const handleLine = (line: string): void => {
    const trimmed = line.trim()
    if (!trimmed) return
    let msg: SidecarResponse
    try {
      msg = JSON.parse(trimmed) as SidecarResponse
    } catch {
      console.warn('[solver-bridge] 忽略非 JSON stdout 行:', trimmed.slice(0, 120))
      return
    }
    if (!msg || typeof msg !== 'object' || typeof msg.id !== 'number') {
      console.warn('[solver-bridge] 忽略缺少数值 id 的响应行:', trimmed.slice(0, 120))
      return
    }
    const req = pending.get(msg.id)
    if (!req) {
      console.warn(`[solver-bridge] 忽略无匹配 pending 的响应 id=${msg.id}（可能已超时）`)
      return
    }
    pending.delete(msg.id)
    clearTimeout(req.timer)
    if (msg.ok === true) req.resolve(msg)
    else req.reject(new Error(typeof msg.error === 'string' && msg.error ? msg.error : 'sidecar 返回失败'))
  }

  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    stdoutBuf += chunk
    let nl = stdoutBuf.indexOf('\n')
    while (nl >= 0) {
      const line = stdoutBuf.slice(0, nl)
      stdoutBuf = stdoutBuf.slice(nl + 1)
      handleLine(line)
      nl = stdoutBuf.indexOf('\n')
    }
  })

  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-4000)
  })

  child.stdin?.on('error', (err: Error) => {
    if (!closed) failAllPending(new Error(`sidecar stdin 写入失败: ${err.message}`))
  })

  child.on('error', (err: Error) => {
    exited = true
    exitDescription = err.message
    failAllPending(new Error(`sidecar 子进程启动/运行错误: ${err.message}`))
  })

  child.on('exit', (code: number | null, signal: NodeJS.Signals | null) => {
    exited = true
    exitDescription = `code=${String(code)} signal=${String(signal)}`
    if (stdoutBuf.trim()) {
      handleLine(stdoutBuf)
      stdoutBuf = ''
    }
    const detail = stderrTail.trim() ? `\nstderr: ${stderrTail.trim()}` : ''
    failAllPending(new Error(`sidecar 子进程退出（${exitDescription}）${detail}`))
  })

  const request = (op: 'step_dop' | 'step_particles', c: DataCarrier, dt: number): Promise<DataCarrier> => {
    if (closed) return Promise.reject(new Error('solver-step-bridge 已关闭（close 后不再接受新 step）'))
    if (exited || child.exitCode !== null || !child.stdin) {
      return Promise.reject(new Error(`sidecar 子进程不可用（${exitDescription || `exitCode=${String(child.exitCode)}`}）`))
    }
    if (!isDataCarrier(c)) return Promise.reject(new Error(`${op}: 输入不是 aziya.geo.v1 载体`))
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt < 0) {
      return Promise.reject(new Error(`${op}: dt 必须是有限非负数`))
    }

    const indices = sortedPointIndices(c)
    const reqBody: Record<string, unknown> = {
      id: nextId++,
      op,
      dt,
      points: toSidecarPoints(c, indices),
    }
    if (typeof options.defaultLife === 'number' && Number.isFinite(options.defaultLife) && options.defaultLife > 0) {
      reqBody.default_life = options.defaultLife
    }
    if (op === 'step_dop') {
      reqBody.dop_step = detailNumber(c, 'dop.step')
      reqBody.dop_time = detailNumber(c, 'dop.time')
    }

    const id = reqBody.id as number
    return new Promise<DataCarrier>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return
        reject(new Error(`${op} sidecar 请求 #${id} 超时（${timeoutMs}ms），已从 pending 移除；桥可继续使用`))
      }, timeoutMs)

      pending.set(id, {
        timer,
        resolve: (msg) => {
          try {
            resolve(applyResponseToCarrier(c, msg, op, dt))
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)))
          }
        },
        reject,
      })

      child.stdin!.write(`${JSON.stringify(reqBody)}\n`, (err) => {
        if (err) {
          const p = pending.get(id)
          if (p) {
            pending.delete(id)
            clearTimeout(p.timer)
            p.reject(err)
          }
        }
      })
    })
  }

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    failAllPending(new Error('solver-step-bridge 已关闭，未完成请求被取消'))

    closePromise = new Promise<void>((resolve) => {
      if (exited || child.exitCode !== null) {
        try { child.stdin?.end() } catch { /* ignore */ }
        child.stdout?.removeAllListeners('data')
        child.stderr?.removeAllListeners('data')
        resolve()
        return
      }
      let finished = false
      const timers: NodeJS.Timeout[] = []
      const finish = (): void => {
        if (finished) return
        finished = true
        for (const t of timers) clearTimeout(t)
        child.removeListener('exit', finish)
        try { child.stdout?.removeAllListeners('data') } catch { /* ignore */ }
        try { child.stderr?.removeAllListeners('data') } catch { /* ignore */ }
        resolve()
      }
      child.on('exit', finish)
      timers.push(setTimeout(() => {
        if (child.exitCode === null) {
          try { child.kill() } catch { /* ignore */ }
        }
      }, CLOSE_STDIN_GRACE_MS))
      timers.push(setTimeout(() => {
        if (child.exitCode === null) {
          try { child.kill('SIGKILL') } catch { /* ignore */ }
        }
      }, CLOSE_STDIN_GRACE_MS + CLOSE_KILL_GRACE_MS))
      timers.push(setTimeout(finish, CLOSE_HARD_TIMEOUT_MS))
      try { child.stdin?.end() } catch { /* ignore */ }
    })
    return closePromise
  }

  return {
    stepDop: (c, dt) => request('step_dop', c, dt),
    stepParticles: (c, dt) => request('step_particles', c, dt),
    close,
  }
}
