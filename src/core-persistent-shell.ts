/**
 * persistent-shell.ts — 常驻终端（P2 · 2026-11-13）
 * ============================================================================
 * 对齐 DSH `tool-bash-persistent` 的**可观测语义**（自写实现）：同一个 owner（助手 / 会话）
 * 复用同一个 shell 进程 —— `cd`、`$env:X` / `export X` 跨调用保留，命令按 owner 串行执行。
 *
 * 完成判据不靠 prompt（不同 shell 的提示符千差万别），靠**随机 nonce 的包围标记**：
 *   启动标记 → 用户命令（原样 eval / Invoke-Expression）→ 退出码标记。
 * 这样命令输出里混进任何提示符都不影响切分；nonce 用 UUID，正文里不会撞上。
 *
 * 三个失败档都**重置 shell 并明说**（与 DSH 同一条：下一次调用从工作区、干净环境开始）：
 *   · 超时 —— 杀掉进程，返回已捕获的部分输出 + `[timed out after Nms]`；
 *   · 用户中止 —— 杀掉进程，抛 AbortError（由内核按 ABORTED 收口）；
 *   · shell 自己退出（`exit` / 被杀）—— 返回已捕获输出 + `[shell exited: code N]`。
 *
 * ⚠️ 只在 Node 侧可达：`node:child_process` 用**动态 import**（与 shell-tools 同一条纪律，
 * 静态 import 会把它拖进浏览器包并让构建失败）。浏览器宿主经 `/api/agent/tool` 转发到后端执行。
 */

export interface PersistentCommandOptions {
  /** 归属键：助手 id 优先，其次会话 id（同一 owner 共享一个 shell） */
  ownerKey: string
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
}

export interface PersistentCommandResult {
  text: string
  exitCode?: number
  timedOut?: boolean
  /** 这一跑把 shell 弄退出了（输出已按部分结果返回） */
  shellExited?: { code: number | null; signal: string | null }
  /** 输出头部被缓冲上限截掉 */
  truncated?: boolean
  /** 本次之后 shell 已重置（超时 / 中止 / 退出三档） */
  reset?: boolean
}

const START_PREFIX = '__AZIYA_TERM_START_'
const END_PREFIX = '__AZIYA_TERM_END_'
const MAX_BUFFER_CHARS = 512 * 1024
const MAX_SHELLS = 8
const IDLE_KILL_MS = 30 * 60_000
const DEFAULT_TIMEOUT_MS = 300_000

interface CurrentRun {
  start: string
  end: string
  finish: (r: PersistentCommandResult) => void
  fail: (e: Error) => void
  timer: ReturnType<typeof setTimeout> | null
  signal?: AbortSignal
  onAbort?: () => void
}

interface ShellEntry {
  key: string
  child: import('node:child_process').ChildProcessWithoutNullStreams
  buffer: string
  bufferTruncated: boolean
  tail: Promise<unknown>
  lastUsedAt: number
  current: CurrentRun | null
  exited: { code: number | null; signal: string | null } | null
}

const shells = new Map<string, ShellEntry>()
let exitHookInstalled = false

/** 包围标记的 nonce。用 Web Crypto（Node 与浏览器都有），避免把 `node:crypto` 拖进前端包。 */
function nonceOf(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

/** 收尸期的异常：进程已退出是常态，其余留一行线索（与 mcp-client 的 noteMcpQuiet 同形）。 */
function noteShellQuiet(where: string, e: unknown): void {
  const code = (e as { code?: string } | undefined)?.code
  if (code === 'ESRCH' || code === 'EPIPE' || code === 'ERR_STREAM_DESTROYED') return
  const msg = e instanceof Error ? e.message : String(e)
  console.warn(`[terminal] ${where} 失败（${code || msg}）`)
}

function ensureExitHook(): void {
  if (exitHookInstalled) return
  exitHookInstalled = true
  process.once('exit', () => {
    for (const e of shells.values()) {
      try { e.child.kill() } catch (err) { noteShellQuiet('exit.kill', err) }
    }
    shells.clear()
  })
}

function shellSpec(): { bin: string; args: string[] } {
  if (process.platform === 'win32') {
    return { bin: 'powershell', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', '-'] }
  }
  return { bin: 'bash', args: [] }
}

/** bash 单行包装（DSH `wrapCommand` 同形：`eval -- $'...'` 才能保留多行/引号）。 */
function quoteForBash(value: string): string {
  return `$'${value
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')}'`
}

function wrapBash(command: string, start: string, end: string): string {
  return `printf '%s\\n' '${start}'; eval -- ${quoteForBash(command)}; __azs_status=$?; printf '%s%s\\n' '${end}:' "$__azs_status"\n`
}

/** PowerShell 包装：命令 Base64 后走 Invoke-Expression（多行/引号原样；IEX 在当前作用域执行，cd/env 才留得住）。 */
function wrapPwsh(command: string, start: string, end: string): string {
  const b64 = Buffer.from(command, 'utf8').toString('base64')
  return [
    `Write-Output '${start}'`,
    `$global:LASTEXITCODE = $null`,
    `Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))`,
    `$__azs_status = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($?) { 0 } else { 1 }`,
    `Write-Output ("${end}:" + $__azs_status)`,
    '',
  ].join('\n')
}

function appendOutput(entry: ShellEntry, chunk: string): void {
  entry.buffer += chunk
  if (entry.buffer.length > MAX_BUFFER_CHARS) {
    entry.buffer = entry.buffer.slice(entry.buffer.length - MAX_BUFFER_CHARS)
    entry.bufferTruncated = true
  }
  const cur = entry.current
  if (!cur) return
  const endIdx = entry.buffer.lastIndexOf(cur.end)
  if (endIdx < 0) return
  const statusText = /^(\d+)/.exec(entry.buffer.slice(endIdx + cur.end.length + 1))
  if (!statusText) return
  resolveCurrent(entry, cur, Number(statusText[1]))
}

function resolveCurrent(entry: ShellEntry, cur: CurrentRun, exitCode?: number): void {
  const endIdx = entry.buffer.lastIndexOf(cur.end)
  const startIdx = endIdx >= 0 ? entry.buffer.lastIndexOf(cur.start, endIdx) : entry.buffer.lastIndexOf(cur.start)
  const from = startIdx >= 0 ? startIdx + cur.start.length : 0
  const to = endIdx >= 0 ? endIdx : entry.buffer.length
  let text = entry.buffer.slice(from, to)
  text = text.replace(/^\r?\n/, '').replace(/(?:\r?\n)+$/, '')
  const truncated = entry.bufferTruncated || startIdx < 0
  entry.buffer = ''
  entry.bufferTruncated = false
  entry.current = null
  if (cur.timer) clearTimeout(cur.timer)
  if (cur.signal && cur.onAbort) cur.signal.removeEventListener('abort', cur.onAbort)
  cur.finish({ text, exitCode, truncated })
}

function resetEntry(key: string, reason: string): void {
  const e = shells.get(key)
  if (!e) return
  shells.delete(key)
  try { e.child.kill() } catch (err) { noteShellQuiet('reset.kill', err) }
  const cur = e.current
  if (cur) {
    e.current = null
    if (cur.timer) clearTimeout(cur.timer)
    if (cur.signal && cur.onAbort) cur.signal.removeEventListener('abort', cur.onAbort)
    cur.fail(new Error(reason))
  }
}

function evictIdle(): void {
  const now = Date.now()
  for (const [key, e] of [...shells]) {
    if (e.current) continue
    if (now - e.lastUsedAt > IDLE_KILL_MS) {
      shells.delete(key)
      try { e.child.kill() } catch (err) { noteShellQuiet('idle.kill', err) }
    }
  }
  if (shells.size <= MAX_SHELLS) return
  const idle = [...shells].filter(([, e]) => !e.current).sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt)
  while (shells.size > MAX_SHELLS && idle.length) {
    const [key, e] = idle.shift()!
    shells.delete(key)
    try { e.child.kill() } catch (err) { noteShellQuiet('evict.kill', err) }
  }
}

async function spawnEntry(opts: PersistentCommandOptions): Promise<ShellEntry> {
  const cp = await import('node:child_process')
  const { bin, args } = shellSpec()
  const child = cp.spawn(bin, args, {
    cwd: opts.cwd || process.cwd(),
    windowsHide: true,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const entry: ShellEntry = {
    key: opts.ownerKey,
    child,
    buffer: '',
    bufferTruncated: false,
    tail: Promise.resolve(),
    lastUsedAt: Date.now(),
    current: null,
    exited: null,
  }
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (c: string) => appendOutput(entry, c))
  // stderr 并进同一条缓冲：同一条命令的 stderr 常夹在 stdout 中间，分开两段会打乱时序
  child.stderr.on('data', (c: string) => appendOutput(entry, c))
  child.on('error', (err) => {
    entry.exited = { code: null, signal: null }
    const cur = entry.current
    if (cur) {
      entry.current = null
      if (cur.timer) clearTimeout(cur.timer)
      cur.fail(new Error(`常驻 shell 起不来：${err instanceof Error ? err.message : String(err)}`))
    }
  })
  child.on('exit', (code, signal) => {
    entry.exited = { code, signal: signal ? String(signal) : null }
    shells.delete(entry.key)
    const cur = entry.current
    if (cur) {
      // 已捕获部分照实交回；由调用方补 `[shell exited: …]` 与重置说明
      entry.current = null
      if (cur.timer) clearTimeout(cur.timer)
      const partial = entry.buffer
      entry.buffer = ''
      cur.finish({ text: partial.replace(/^\r?\n/, '').replace(/(?:\r?\n)+$/, ''), shellExited: { code, signal: signal ? String(signal) : null }, reset: true })
    }
  })
  if (process.platform === 'win32') {
    // 中文/路径不乱码（与 bash 工具同一条 prelude）
    child.stdin.write('[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Console]::OutputEncoding\n')
  }
  shells.set(entry.key, entry)
  return entry
}

function getEntry(opts: PersistentCommandOptions): Promise<ShellEntry> {
  ensureExitHook()
  evictIdle()
  const existing = shells.get(opts.ownerKey)
  if (existing && !existing.exited) return Promise.resolve(existing)
  return spawnEntry(opts)
}

function enqueue<T>(entry: ShellEntry, task: () => Promise<T>): Promise<T> {
  const run = entry.tail.then(task, task)
  entry.tail = run.then(() => undefined, () => undefined)
  return run
}

function execOnce(entry: ShellEntry, command: string, opts: PersistentCommandOptions): Promise<PersistentCommandResult> {
  return new Promise<PersistentCommandResult>((resolve, reject) => {
    const nonce = nonceOf()
    const start = `${START_PREFIX}${nonce}`
    const end = `${END_PREFIX}${nonce}`
    const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS)
    entry.buffer = ''
    entry.bufferTruncated = false
    entry.lastUsedAt = Date.now()
    const cur: CurrentRun = {
      start,
      end,
      finish: (r) => resolve(r),
      fail: (e) => reject(e),
      timer: null,
      signal: opts.signal,
    }
    if (opts.signal) {
      if (opts.signal.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'))
        return
      }
      cur.onAbort = () => {
        if (entry.current !== cur) return
        // 中止 = 连 shell 一起重置（单条命令杀不干净，DSH 同口径）
        entry.current = null
        if (cur.timer) clearTimeout(cur.timer)
        resetEntry(entry.key, '常驻 shell 已中止')
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      }
      opts.signal.addEventListener('abort', cur.onAbort, { once: true })
    }
    cur.timer = setTimeout(() => {
      if (entry.current !== cur) return
      // 超时：先取走已捕获输出，再重置（顺序反了会把部分输出弄丢）
      const partial = entry.buffer.replace(/^\r?\n/, '').replace(/(?:\r?\n)+$/, '')
      entry.current = null
      entry.buffer = ''
      if (cur.signal && cur.onAbort) cur.signal.removeEventListener('abort', cur.onAbort)
      resetEntry(entry.key, `常驻 shell 命令超时（${timeoutMs}ms）`)
      resolve({ text: partial, timedOut: true, reset: true })
    }, timeoutMs)
    entry.current = cur
    try {
      entry.child.stdin.write(process.platform === 'win32' ? wrapPwsh(command, start, end) : wrapBash(command, start, end))
    } catch (e) {
      entry.current = null
      if (cur.timer) clearTimeout(cur.timer)
      resetEntry(entry.key, `常驻 shell 写入失败：${e instanceof Error ? e.message : String(e)}`)
      reject(new Error(`常驻 shell 写入失败：${e instanceof Error ? e.message : String(e)}`))
    }
  })
}

/**
 * 在常驻 shell 里跑一条命令（同一 owner 串行）。
 * 调用方负责把结果渲染成模型面文本（状态标记 / 重置说明）。
 */
export async function runPersistentCommand(
  command: string,
  opts: PersistentCommandOptions,
): Promise<PersistentCommandResult> {
  const entry = await getEntry(opts)
  return enqueue(entry, async () => {
    if (entry.exited) {
      return {
        text: '',
        shellExited: entry.exited,
        reset: true,
      }
    }
    return execOnce(entry, command, opts)
  })
}

/** 主动收掉某 owner 的 shell（删会话 / 删助手 / 测试收尾用） */
export function killPersistentShell(ownerKey: string): void {
  resetEntry(String(ownerKey || ''), '常驻 shell 已关闭')
}

/** 测试/停机用：全部收掉 */
export function killAllPersistentShells(): void {
  for (const key of [...shells.keys()]) resetEntry(key, '常驻 shell 已关闭')
}
