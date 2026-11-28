/**
 * comfy-runtime.ts — ComfyUI 生命周期管理（拉起 / 就绪 / 停止 / 归属判定）
 * ============================================================================
 * 2026-09-25 用户定标：「让项目能独立启动，不再手动开 Comfy-Desktop」。
 * 本模块 = aziya 侧唯一进程管理者，跑在 mock 后端（对纯浏览器 dev 与 Electron 都生效）：
 *
 *   复用本机已装 ComfyUI 的三样东西：main.py（代码）、.venv（torch 运行时）、models/（模型）。
 *   **不复制、不下载、不打包**（torch ~3GB / 模型 18GB 不进项目）；不改 Comfy-Desktop 文件。
 *
 * 归属铁律（「只杀自己拉起的」）：child 句柄 → pid 记录（settings/comfy-runtime.json）双层判定；
 *   无记录或 upstream 不符（Comfy-Desktop GUI / 手动启动）一律**只复用绝不 kill**。
 * Windows 注意：SIGTERM → TerminateProcess，mock 的信号/exit 处理器**不执行** ——
 *   故 Electron 主进程 cleanup() 也必须读同一份 pid 记录做兜底回收（单一记录文件，两处消费）。
 *
 * 就绪口径：GET {upstream}/system_stats **任何 HTTP 响应即视为活**（含 4xx/5xx）——
 *   对齐 launcher-core.isServerAlive 的既有判定（残留死记录不得劫持启动）。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { spawn, execFileSync, type ChildProcess } from 'node:child_process'
import { comfyUpstreamBase, looksLikeComfy, clearComfyUpstreamCache } from './comfy-proxy.ts'
import { isPidAlive } from '../../../src/core-proc-alive.ts'
import { resolveComfyRoot } from './comfy-models.ts'
import { candidatePythons, childlessEnv, resolveComfyPython, type ComfyPythonResolution } from './comfy-python.ts'
// 落点常量收口 runtime-data.ts（宪法 §4：data/ 路径只在一处定义）
import { COMFY_RUNTIME_FILE, COMFY_LAUNCH_LOG } from '../../../src/core-runtime-data.ts'
/**
 * 首次启动预算。
 * 2026-10-08 实测这台机器：ComfyUI 0.38.2 + 几百个自定义节点（comfyui-easy-use 单是 8.8s、
 * was-ns 3.7s、Apt_Preset 5.2s…），从 spawn 到打印 `To see the GUI go to:` 用掉 **134 秒以上**
 * —— 旧的 120 秒每次都差最后那几十秒，而且旧写法一超时就把**已经快起完的进程杀掉**，
 * 于是下一次又从零开始，永远起不来。
 * 现在给到 300 秒，并且超时**不再杀进程**（见 doStart 里那一段）—— 让它起完，
 * 下一次轮询按 `already_running` 接上，这才是"等一会儿就好"的正确形状。
 */
const FIRST_START_MS = 300_000

export interface ComfyRuntimeSettings {
  installDir?: string
  pythonPath?: string
  /** aziya 退出后是否保留 ComfyUI（默认 false = 一并关闭释放显存；Electron cleanup 读同一字段） */
  keepRunning?: boolean
  /** 显式指一台 ComfyUI（如 http://127.0.0.1:8188）；空 = 探（与 comfy-settings.json 同格） */
  upstream?: string
}

export interface ComfyRuntimeState {
  running: boolean
  starting: boolean
  owned: boolean
  upstream: string
  port: number | null
  python: ComfyPythonResolution | null
  root: { root: string; rootSource: string; exists: boolean }
  lastError?: string
  /** 启动中的已等待毫秒（供前端「正在启动…（12s）」进度） */
  waitedMs?: number
}

export type ComfyStartError =
  | 'comfy_python_missing'
  | 'comfy_torch_missing'
  /**
   * 「还在启动」—— 取代旧的 `comfy_start_timeout`。旧那一条每次都在末尾把快起完的进程杀掉，
   * 于是"超时"其实等于"永远起不来"；现在超时只说事实，进程留着（判据见 doStart 超时那一段）。
   */
  | 'comfy_starting'
  | 'comfy_port_occupied'
  | 'comfy_remote_upstream'
  | 'comfy_root_missing'
  | 'comfy_start_throttled'

export type ComfyStartResult =
  | { ok: true; state: 'already_running' | 'started'; owned: boolean; pid?: number; waitedMs: number; python: string }
  | { ok: false; error: ComfyStartError; message: string; logTail?: string[]; tried?: string[] }

export interface ComfyRuntimeRecord {
  pid: number
  port: number | null
  upstream: string
  python: string
  root: string
  startedAt: string
  /** 固定 'aziya'：Electron cleanup 据此判定「可回收」 */
  startedBy: 'aziya'
}

// ─── 上游地址解析 ────────────────────────────────────────────────────────────

function comfyUpstreamPort(upstream: string): number | null {
  try {
    const u = new URL(upstream)
    const p = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
    return Number.isFinite(p) && p > 0 ? p : null
  } catch {
    return null
  }
}

export function isLoopbackUpstream(upstream: string): boolean {
  try {
    const h = new URL(upstream).hostname.toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '::1'
  } catch {
    return false
  }
}

/** 任何 HTTP 响应（含 4xx/5xx）= 端口有活人 → 视为 ComfyUI 可达 */
export function probeComfyAlive(upstream: string, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const url = upstream.replace(/\/+$/, '') + '/system_stats'
    let settled = false
    const done = (v: boolean) => {
      if (settled) return
      settled = true
      resolve(v)
    }
    try {
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        res.resume()
        done(true)
      })
      req.on('timeout', () => {
        req.destroy()
        done(false)
      })
      req.on('error', () => done(false))
    } catch {
      done(false)
    }
  })
}

/** TCP 端口是否被占用（用于区分「端口被别的程序占了」与「ComfyUI 没起」） */
export function isPortOpen(port: number, host = '127.0.0.1', timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ port, host })
    let settled = false
    const done = (v: boolean) => {
      if (settled) return
      settled = true
      try { s.destroy() } catch (e) { console.warn('[mock] comfy 探活 socket destroy 失败:', String(e)) }
      resolve(v)
    }
    s.setTimeout(timeoutMs)
    s.once('connect', () => done(true))
    s.once('timeout', () => done(false))
    s.once('error', () => done(false))
  })
}

/**
 * 端口**能不能绑上** —— 这才是「这一扇此刻空不空」的判据（上面那个 connect 版不是）。
 *
 * 为什么要另写一条（2026-10-10 两起读数拼出来的那条缝）：`llama-server.exe` 是枚 9KB 启动器，
 * 真正的服务是它的子进程。`taskkill` 之后有一小段时间：监听已撤 ⇒ **connect 打不通** ⇒
 * `isPortOpen` 判成"空着"，可内核仍没放掉那个端口（TIME_WAIT / 句柄未释）⇒ **bind 会失败**，
 * 于是我们刚拉起的那颗一启动就退，而报错写的是「模型在不在、显存够不够」——把人支去查一个没坏的东西。
 * 直接 listen 一次就当场知道，且 `exclusive: true` 保证有别人占着时一定报错。
 */
export function canBindPort(port: number, host = '127.0.0.1', timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer()
    let settled = false
    const done = (v: boolean) => {
      if (settled) return
      settled = true
      try { s.close() } catch (e) { console.warn('[mock] comfy 探活 socket close 失败:', String(e)) }
      resolve(v)
    }
    const timer = setTimeout(() => done(false), timeoutMs)
    const finish = (v: boolean) => { clearTimeout(timer); done(v) }
    s.once('error', () => finish(false))
    try {
      s.listen({ port, host, exclusive: true }, () => finish(true))
    } catch {
      clearTimeout(timer)
      done(false)
    }
  })
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// ─── pid 记录（settings/comfy-runtime.json；Electron cleanup 消费同一文件）──────────

function recordFile(): string {
  return COMFY_RUNTIME_FILE
}

function readRuntimeRecord(): ComfyRuntimeRecord | null {
  try {
    const v = JSON.parse(fs.readFileSync(recordFile(), 'utf8'))
    return v && typeof v.pid === 'number' && v.pid > 0 ? (v as ComfyRuntimeRecord) : null
  } catch {
    return null
  }
}

function writeRuntimeRecord(rec: ComfyRuntimeRecord): void {
  try {
    fs.mkdirSync(pathMod.dirname(recordFile()), { recursive: true })
    const tmp = `${recordFile()}.tmp-${process.pid}-${Date.now()}`
    fs.writeFileSync(tmp, JSON.stringify(rec, null, 2))
    fs.renameSync(tmp, recordFile())
  } catch (e) {
    console.warn('[mock] comfy-runtime 记录写入失败:', String(e))
  }
}

function clearRuntimeRecord(): void {
  try { fs.unlinkSync(recordFile()) } catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') console.warn('[mock] comfy-runtime 过期记录清理失败:', String(e)) }
}

/**
 * 我们自己拉起的那一台现在住哪（settings/comfy-runtime.json 的 upstream 格）。
 * 解析层（resolveComfyUpstream）拿它当第一顺位候选——启动时换过端口的新实例全靠这一格被找到。
 */
export function recordedComfyUpstream(): string {
  try {
    return String(readRuntimeRecord()?.upstream || '')
  } catch {
    return ''
  }
}

/**
 * 从 preferred 起往上找一扇当场 bind 得上的口（与 llama-runtime 多槽同一把尺：bind 判，不 connect 判）。
 * 找不到就回 preferred —— 让它落到既有的报错路上，绝不静默选一个没验证过的口。
 */
async function allocateComfyPort(preferred: number): Promise<number> {
  for (let p = preferred; p < preferred + 60; p++) {
    if (await canBindPort(p)) return p
  }
  return preferred
}

// ─── 归属指纹：pid 存活 ≠ 那个进程还是我们拉起的 ComfyUI ──────────────────────
// 记录文件落在 data/ 里，而「上一次退出没来得及清记录」是常态（崩溃 / 任务管理器 / 断电），
// Windows 的 PID 又会被复用（重启后必然）—— 只按 pid 杀，就可能杀掉现在占着那个号的
// 别人的进程。故杀/收养前一律核该 pid 的实际命令行：对不上就当外部实例，清记录、不动进程。
// 判定不了（查不到命令行 / 超时 / 未知平台）同样按「不认」处理：宁可留孤儿，不可误杀。

/** 路径写法归一（CIM 给反斜杠、大小写不一；join 结果在测试与实际查询间须可比） */
function normPath(s: string): string {
  return String(s || '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '')
}

/** 纯函数（单测锁死）：该命令行是否就是我们记录的「用 rec.python 跑 rec/root 下的 main.py」 */
export function recordMatchesCommandLine(
  rec: Pick<ComfyRuntimeRecord, 'python' | 'root'>,
  commandLine: string | null | undefined,
): boolean {
  if (!commandLine) return false
  const hay = normPath(commandLine)
  const py = normPath(rec.python)
  const entry = py && normPath(rec.root) ? `${normPath(rec.root)}/main.py` : ''
  if (!py || !entry) return false
  return hay.includes(py) && hay.includes(entry)
}

/** 取某 pid 的实际命令行；查不到/异常一律 null（= 判不匹配，宁可不杀） */
export function pidCommandLine(pid: number, timeoutMs = 4000): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null
  try {
    if (process.platform === 'win32') {
      // pid 已验证为整数才进 WQL 串，无拼接注入面
      const out = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
      ], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true })
      return String(out || '').trim() || null
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8', timeout: timeoutMs })
    return String(out || '').trim() || null
  } catch {
    return null
  }
}

/**
 * 指纹判定带 5s 记忆：/api/comfy/status 会轮询，而 CIM 查询单次数百毫秒——
 * 同一个 pid 在极短窗口内不会换主，缓存不会让「已死的号」被误认成活的（存活另有 isPidAlive 现查）。
 */
const fpMemo = new Map<number, { ok: boolean; at: number }>()
function recordFingerprintOk(rec: ComfyRuntimeRecord, timeoutMs = 4000): boolean {
  const hit = fpMemo.get(rec.pid)
  if (hit && Date.now() - hit.at < 5000) return hit.ok
  const ok = recordMatchesCommandLine(rec, pidCommandLine(rec.pid, timeoutMs))
  fpMemo.set(rec.pid, { ok, at: Date.now() })
  if (fpMemo.size > 16) fpMemo.clear()
  return ok
}

/** 记录指向的进程是否可判定为「本应用拉起的且仍是 ComfyUI」 */
function ownedLiveRecord(rec: ComfyRuntimeRecord | null): rec is ComfyRuntimeRecord {
  if (!rec || !isPidAlive(rec.pid)) return false
  return recordFingerprintOk(rec)
}

/** 结束整棵进程树（Windows 的 SIGTERM = TerminateProcess 只终结单 pid，python 的子进程会留下孤儿） */
/** 杀进程树（Windows 上单杀父进程会留下真正占端口的子进程 —— llama-runtime 那一扇就撞过）。仓里只此一份。 */
import { killProcessTree } from '../../../src/core-kill-tree.ts'
/**
 * 树杀那一件事现在只有一份实现，住在 `src/lib/kill-tree.ts`（收编）。
 * 这里保留 `void` 签名与这个导出名是因为 `llama-runtime.ts` 在按这个名字复用；
 * 要拿结论（`mode` 与 `error`）的调用方请直接用 lib 那一份。
 */
export function killTree(pid: number): void {
  killProcessTree(pid, 'mock')
}

// ─── 启动日志（子进程自己写 fd · 失败时只回显文件尾部）───────────────────────
//
// ⚠ 为什么不走 pipe（2026-10-08 实测的那一起「等一会儿就结束」）：
//   旧写法是 `stdio:['ignore','pipe','pipe']` + 父进程 `on('data')` 灌环形缓冲。
//   而父进程在 ComfyUI 启动那几十秒里会被**同步**调用卡住 —— 浏览器每几秒轮一次
//   `/api/comfy/status`，那条链上有 `execFileSync('powershell.exe', …)`（pid 命令行指纹，
//   单次最多 4 秒）。父进程一停摆，64KB 的管道就写满，**子进程卡在写日志上**：
//   ComfyUI 载 3216 个节点类 + 几百个自定义节点，启动期打印量远超一截管道。
//   结果：每次都停在 `[Prompt Server] web root` 那一句，120 秒就绪不了，然后被
//   `stopComfy()` 杀掉 —— 而同一行命令、同一个 python、同一份环境，手工起（stdio:'ignore'）
//   42 秒就 READY。差的那一条就是有没有管道。
//   ⇒ 日志交给操作系统直接写文件描述符：父进程阻塞与否都与子进程无关。
//   环形缓冲随之没有数据来源，所以「最近日志」改成**读文件尾部**（判据不变：只回显几行，
//   永不把整段塞进 HTTP 响应）。

function launchLogFile(): string {
  return COMFY_LAUNCH_LOG
}

/** 读启动日志尾部若干行（只读最后 16KB，失败回空数组 —— 日志不是关键路径） */
function comfyLogTail(n = 3): string[] {
  try {
    const size = fs.statSync(launchLogFile()).size
    const from = Math.max(0, size - 16_384)
    const fd = fs.openSync(launchLogFile(), 'r')
    try {
      const buf = Buffer.alloc(size - from)
      fs.readSync(fd, buf, 0, buf.length, from)
      return buf.toString('utf-8').split(/\r?\n/).filter((l) => l.trim()).slice(-Math.max(1, n))
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return []
  }
}

// ─── 模块级单例状态 ──────────────────────────────────────────────────────────

let child: ChildProcess | null = null
let startPromise: Promise<ComfyStartResult> | null = null
let startBeginAt = 0
let lastError = ''
let lastAutoStartAt = 0

/** 归属判定：child 句柄 → pid 记录（**必须再过命令行指纹**，见上） */
function detectOwned(upstream: string): boolean {
  if (child && child.pid && child.exitCode == null) return true
  const rec = readRuntimeRecord()
  return !!(rec && rec.upstream === upstream && ownedLiveRecord(rec))
}

/** mock 启动时调用一次：收养存活实例（不杀不重启）；清理死记录与被复用的号 */
export function adoptOrCleanStaleRecord(): void {
  const rec = readRuntimeRecord()
  if (!rec) return
  if (!isPidAlive(rec.pid)) {
    clearRuntimeRecord()
    console.log('[mock] comfy-runtime 记录已过期（pid 不存在），已清理')
    return
  }
  if (!recordFingerprintOk(rec)) {
    // pid 活着但那不是我们拉起的 ComfyUI（号被复用/进程已被换）→ 既不收养也不杀
    clearRuntimeRecord()
    console.log(`[mock] comfy-runtime 记录指向的 pid=${rec.pid} 命令行对不上（pid 复用？），已清理记录且不触碰该进程`)
    return
  }
  console.log(`[mock] 收养已有 ComfyUI 实例 pid=${rec.pid}（${rec.upstream}），不重复拉起`)
}

/** 注册退出清理：只杀「本应用拉起的」（child 句柄或**指纹确认过的** pid 记录指向者） */
let exitHooked = false
export function registerComfyExitCleanup(): void {
  if (exitHooked) return
  exitHooked = true
  const cleanup = () => {
    try {
      if (child?.pid) { killTree(child.pid); return }
      const rec = readRuntimeRecord()
      // exit 钩子里不能等，指纹查询压到 1.5s；查不到即视为不认（宁可留孤儿）
      if (rec && isPidAlive(rec.pid) && recordFingerprintOk(rec, 1500)) killTree(rec.pid)
    } catch (e) {
      console.warn('[mock] comfy 退出钩子清理未走完（尽力回收，可能留孤儿进程）:', String(e))
    }
  }
  process.on('exit', cleanup)
  // dev 控制台 Ctrl+C：显式回收后退出（原默认行为即退出，不改变用户预期）
  process.on('SIGINT', () => { cleanup(); process.exit(0) })
  process.on('SIGTERM', () => { cleanup(); process.exit(0) })
}

// ─── 状态 ────────────────────────────────────────────────────────────────────

export async function comfyStatus(
  opts: { deep?: boolean; env?: Record<string, string | undefined>; settings?: ComfyRuntimeSettings } = {},
): Promise<ComfyRuntimeState> {
  const env = opts.env || process.env
  const settings = opts.settings || {}
  // 2026-10-26：我们自己拉起的那一台可能换过口（记录在案优先），状态屏不许对着缺省口说谎
  const upstream = recordedComfyUpstream() || comfyUpstreamBase(env)
  const rootRes = resolveComfyRoot(env, settings)
  const py = rootRes.exists ? resolveComfyPython(rootRes.root, env, settings, { deep: !!opts.deep }) : null
  const stage: ComfyRuntimeState = {
    running: false,
    starting: !!startPromise,
    owned: false,
    upstream,
    port: comfyUpstreamPort(upstream),
    python: py,
    root: { root: rootRes.root, rootSource: rootRes.source, exists: rootRes.exists },
    lastError: lastError || undefined,
    waitedMs: startPromise ? Date.now() - startBeginAt : undefined,
  }
  stage.running = await probeComfyAlive(upstream)
  if (stage.running) stage.owned = detectOwned(upstream)
  return stage
}

// ─── 启动（幂等单飞）─────────────────────────────────────────────────────────

export async function startComfy(
  opts: { env?: Record<string, string | undefined>; settings?: ComfyRuntimeSettings; throttleMs?: number } = {},
): Promise<ComfyStartResult> {
  const env = opts.env || process.env
  const settings = opts.settings || {}
  // 2026-10-26：缺省口被占时可以往下换（见第 4 步），所以 upstream/port 必须是 let
  let upstream = comfyUpstreamBase(env)
  let port = comfyUpstreamPort(upstream)
  /** 换口时给人的一句话（成功结果里带出去，日志与界面都要能说清「为什么不在 8190」） */
  let portNote = ''

  // 1) 已在运行（含外部实例）→ 复用。
  //    ⚠ 判据必须是「真 ComfyUI」（/system_stats 回 system 键），不是「端口有活人」——
  //    2026-10-26 K2 出不了图的真因：缺省 8190 上常驻的是我们自己的 llama-server，
  //    旧的 probeComfyAlive（任何 HTTP 都算活）把它当成了 ComfyUI ⇒ 永远不拉起真机，
  //    然后 /prompt 打在 llama-server 上吃 404。判据与 resolveComfyUpstream 同一把尺。
  if (await looksLikeComfy(upstream)) {
    const py = resolveComfyPython(resolveComfyRoot(env, settings).root, env, settings, { deep: false })
    return { ok: true, state: 'already_running', owned: detectOwned(upstream), waitedMs: 0, python: py.path }
  }
  // 2) 非回环上游 → 拒绝自动拉起（尊重远程配置）
  if (!isLoopbackUpstream(upstream)) {
    lastError = 'comfy_remote_upstream'
    return {
      ok: false,
      error: 'comfy_remote_upstream',
      message: `上游 COMFY_UPSTREAM=${upstream} 不是本机地址，不会自动拉起 —— 请手工启动远端 ComfyUI。`,
    }
  }
  // 3) 节流（代理层自动拉起用；避免连续失败把机器拖死）
  if (opts.throttleMs && Date.now() - lastAutoStartAt < opts.throttleMs) {
    return {
      ok: false,
      error: 'comfy_start_throttled',
      message: `ComfyUI 刚刚尝试启动过（${Math.round((Date.now() - lastAutoStartAt) / 1000)} 秒前），请稍候再试。`,
    }
  }
  // 4) 缺省口开着但不是 ComfyUI —— 两种情况分开，且**不再把人支去关进程**：
  //    ① 是**我们自己刚起的那一份**（pid 记录还在、命令行指纹对得上）⇒ 它只是还没载完
  //       几百个自定义节点。这时候再 spawn 一个就是两份 ComfyUI 抢同一份显存，
  //       所以回 comfy_starting 让调用方去接它，而不是去杀它、也不是再起一份。
  //    ② 占口的是别人 —— 2026-10-26 实测这一格几乎总是**我们自己的 llama-server**
  //       （LLAMA_DEFAULT_PORT 与缺省上游同号，）。让用户「关掉占用进程」是反向动作：
  //       llama 是聊天那条腿，不该为出图让路。改成 ComfyUI 自己换一扇空口（8190 起往上找），
  //       换口写进记录，解析层（recordedComfyUpstream）跟记录走。
  if (port && (await isPortOpen(port))) {
    const rec = readRuntimeRecord()
    if (rec && recordFingerprintOk(rec)) {
      lastError = 'comfy_starting'
      return {
        ok: false,
        error: 'comfy_starting',
        message: `端口 ${port} 上是我们自己起的 ComfyUI（pid ${rec.pid}），它还在载自定义节点 —— 稍候再试，这一份不会被重复启动。`,
      }
    }
    const alt = await allocateComfyPort(port + 1)
    if (alt !== port) {
      portNote = `缺省口 ${port} 被别的运行时占着（多半是我们自己的 llama-server，两边缺省同号），ComfyUI 改用 ${alt} 起了。`
      console.log(`[comfy-runtime] ${portNote}`)
      port = alt
      upstream = `http://127.0.0.1:${alt}`
    } else {
      // 一扇空口都找不到（极端）：照旧报 occupied，至少话是实的
      lastError = 'comfy_port_occupied'
      return {
        ok: false,
        error: 'comfy_port_occupied',
        message: `端口 ${port} 已被其他程序占用，且 ${port} 往上 60 扇都腾不出来。请关掉一个占口的程序后重试。`,
      }
    }
  }
  // 5) ComfyUI 根
  const rootRes = resolveComfyRoot(env, settings)
  if (!rootRes.exists) {
    lastError = 'comfy_root_missing'
    return {
      ok: false,
      error: 'comfy_root_missing',
      message: `ComfyUI 安装根未找到（${rootRes.root}）—— 请在 设置 → 本地 填写安装根路径。`,
    }
  }
  // 6) python 运行时（启动路径必须深探：真 import torch 才放行）
  const py = resolveComfyPython(rootRes.root, env, settings, { deep: true })
  const tried = candidatePythons(rootRes.root, env, settings).map((c) => c.python)
  if (py.verified && !py.verified.ok) {
    lastError = 'comfy_torch_missing'
    return {
      ok: false,
      error: 'comfy_torch_missing',
      message:
        `找到 ${py.path} 但它没有 torch（${py.verified.error || 'import torch 失败'}）—— 该解释器不是 ComfyUI 的 venv。` +
        `请改填 ${pathMod.join(rootRes.root, '.venv', 'Scripts', 'python.exe')}，或用 Comfy-Desktop 修复环境后重试。`,
      tried,
    }
  }
  if (!py.torchDir) {
    lastError = 'comfy_python_missing'
    return {
      ok: false,
      error: 'comfy_python_missing',
      message:
        `未找到可用的 ComfyUI Python 运行时（需含 torch 的 venv）。已试：${tried.join(' ; ')}。` +
        `请在 设置 → 本地 填入 python.exe 路径（通常是 <root>\\.venv\\Scripts\\python.exe）。`,
      tried,
    }
  }

  // 7) 单飞启动（并发请求共享同一个 Promise）
  if (startPromise) return startPromise
  startBeginAt = Date.now()
  startPromise = doStart({ python: py.path, root: rootRes.root, port, upstream })
  try {
    return await startPromise
  } finally {
    startPromise = null
  }
}

async function doStart(p: { python: string; root: string; port: number | null; upstream: string }): Promise<ComfyStartResult> {
  const args = [pathMod.join(p.root, 'main.py'), '--listen', '127.0.0.1']
  if (p.port) args.push('--port', String(p.port))
  args.push('--disable-auto-launch') // 否则 ComfyUI 会自己开浏览器标签
  // 日志：本次启动截断重建。**开一个 fd 交给子进程自己写**，不走父进程的 pipe ——
  // 原因整段写在上面 `comfyLogTail` 那节（2026-10-08 实测：管道反压 = 每次都卡在 120 秒超时）。
  let logFd: number | null = null
  try {
    fs.mkdirSync(pathMod.dirname(launchLogFile()), { recursive: true })
    logFd = fs.openSync(launchLogFile(), 'w')
  } catch { logFd = null /* 建不出日志就退回 ignore：宁可看不到日志，也不能拿 pipe 把启动堵死 */ }

  let proc: ChildProcess
  try {
    proc = spawn(p.python, args, {
      cwd: p.root, // 必须：ComfyUI 以 cwd 解析 models/custom_nodes/output
      env: childlessEnv(),
      windowsHide: true,
      stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'],
    })
  } catch (e) {
    if (logFd !== null) try { fs.closeSync(logFd) } catch (e) { console.warn('[mock] 启动日志 fd 关闭失败（报错文案照常走）:', String(e)) }
    const msg = String((e as Error)?.message || e)
    lastError = msg
    return { ok: false, error: 'comfy_python_missing', message: `启动 ${p.python} 失败：${msg}` }
  }
  // 子进程已经拿到这个 fd 的副本，父进程这一份必须关掉 —— 不关就是每次启动泄一个句柄
  if (logFd !== null) try { fs.closeSync(logFd) } catch (e) { console.warn('[mock] 启动日志 fd 归还失败（父进程侧泄一个句柄）:', String(e)) }
  child = proc
  proc.once('exit', () => {
    if (child === proc) child = null
    // 进程自然退出（崩/被杀）后记录即失效；主动 stop 已先清记录
    const rec = readRuntimeRecord()
    if (rec && rec.pid === proc.pid) clearRuntimeRecord()
  })
  if (proc.pid) {
    writeRuntimeRecord({
      pid: proc.pid,
      port: p.port,
      upstream: p.upstream,
      python: p.python,
      root: p.root,
      startedAt: new Date().toISOString(),
      startedBy: 'aziya',
    })
  }

  const ready = await waitReady(p.upstream, FIRST_START_MS)
  const waitedMs = Date.now() - startBeginAt
  if (!ready) {
    // 到点了再问一次：`waitReady` 的最后一轮与这一句之间它可能刚好起完
    const alive = await probeComfyAlive(p.upstream)
    if (alive) return { ok: true, state: 'started', owned: true, pid: proc.pid, waitedMs, python: p.python }
    const tail = comfyLogTail(3)
    // ★ 刻意**不** stopComfy()。旧写法在这里杀掉进程，理由写的是"半死进程占端口 → 避免下次
    //   误判端口被占用"—— 而那正是永远起不来的闭环：这台机器实测要 134 秒以上才起完，
    //   每次都在最后几十秒被杀，下一次又从 0 开始。端口那头的误判已经在 startComfy 第 4 步
    //   按"是不是我们自己起的那一份"分开处理了，不必用杀进程去换。
    lastError = 'comfy_starting'
    return {
      ok: false,
      error: 'comfy_starting',
      message:
        `ComfyUI 还在启动（已等 ${Math.round(waitedMs / 1000)} 秒，未在 ${p.upstream} 应答）——` +
        `这一份我们**不杀掉**，它起完后下一次会自动接上。` +
        `最近日志：${tail.join(' | ') || '(空)'} —— 完整日志见 ${COMFY_LAUNCH_LOG}`,
      logTail: tail,
    }
  }
  lastError = ''
  lastAutoStartAt = Date.now()
  // 换口/新实例都可能让 30s 的解析缓存说旧话 —— 起来了就作废，下一发解析重新探
  clearComfyUpstreamCache()
  return { ok: true, state: 'started', owned: true, pid: proc.pid, waitedMs, python: p.python }
}

/** 轮询就绪；进程中途退出（启动即崩）= 立即失败，不空等 */
async function waitReady(upstream: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await probeComfyAlive(upstream, 1500)) return true
    if (child && child.exitCode != null) return false
    await sleep(500)
  }
  return false
}

// ─── 停止（只杀 owned；外部实例绝不触碰）─────────────────────────────────────

export async function stopComfy(
  opts: { upstream?: string } = {},
): Promise<{ ok: boolean; stopped: boolean; reason?: 'not_running' | 'not_owned'; message?: string }> {
  // 2026-10-26：换过口的实例记录里带着真 upstream —— 停机必须停记录里那台，不然永远 not_running
  const upstream = opts.upstream || recordedComfyUpstream() || comfyUpstreamBase()
  let targetPid: number | null = null
  if (child && child.pid && child.exitCode == null) {
    targetPid = child.pid
  } else {
    // 无 child 句柄（mock 重启过）时，记录里那个 pid 必须过命令行指纹才允许杀
    const rec = readRuntimeRecord()
    if (rec && rec.upstream === upstream && ownedLiveRecord(rec)) targetPid = rec.pid
    else if (rec && rec.upstream === upstream && isPidAlive(rec.pid)) {
      clearRuntimeRecord()
      console.log(`[mock] stopComfy: 记录里的 pid=${rec.pid} 指纹对不上，判定为非本应用实例，已清记录不杀`)
    }
  }
  const alive = await probeComfyAlive(upstream)
  if (!targetPid) {
    clearRuntimeRecord()
    if (!alive) return { ok: true, stopped: false, reason: 'not_running', message: 'ComfyUI 未在运行' }
    return {
      ok: true,
      stopped: false,
      reason: 'not_owned',
      message: '该 ComfyUI 是外部实例（Comfy-Desktop / 手动启动），本应用不会关闭它',
    }
  }
  // 杀整棵树：Windows 下单 pid 的 TerminateProcess 会留下 python 拉起的子进程（显存不释放）
  killTree(targetPid)
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    if (!(await probeComfyAlive(upstream, 800))) break
    await sleep(300)
  }
  if (child && child.exitCode == null) {
    try { child.kill('SIGKILL') } catch (e) { if ((e as NodeJS.ErrnoException)?.code !== 'ESRCH') console.warn('[mock] 停机 SIGKILL 失败（进程可能还活着）:', String(e)) }
  }
  clearRuntimeRecord()
  child = null
  return { ok: true, stopped: true }
}