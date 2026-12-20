/**
 * hook-runtime.ts — 外部 Hook 的执行侧（Node 专用 · 2026-11-13）
 * ============================================================================
 * 协议（解析/匹配/解码/合并）住 `src/lib/hook-protocol.ts`；本文件只做三件事：
 *   ① 读配置：`~/.aziya/settings/hooks.json`（可用 `AZIYA_HOOKS_PATH` 改指），按 mtime+size 缓存；
 *   ② 跑命令：按配置顺序逐条 spawn，stdin 喂 JSON，收集 stdout/stderr + exit code，超时/中止杀进程；
 *   ③ 留痕：每次调用追加一行到 `data/logs/external-hooks.jsonl`（谁、哪个点、多久、怎么判的）。
 *
 * 与 DSH 对齐的硬口径：
 *   - exit 2 = 拦下，stderr 当理由；exit 0 才读结构化 JSON；其它退出码 = 非阻塞错误（回合照常）；
 *   - 单条超时 = 配置的 `timeout`（秒），缺省用全局 `defaultTimeoutMs`（参照实现 10 分钟）；
 *   - 启动失败也算「非阻塞错误」：不抛、不炸回合，理由进审计。
 */

import fs from 'node:fs'
import path from 'node:path'
import cp from 'node:child_process'
import {
  DEFAULT_HOOK_TIMEOUT_MS,
  configuredPoints,
  mergeHookOutputs,
  parseHookOutput,
  parseHooksConfig,
  selectHookGroups,
  type CommandHook,
  type HookConfig,
  type HookDialect,
  type HookPoint,
  type MergedHookOutcome,
  type ParsedHooksConfig,
  type SkippedHook,
} from './skill-hook-protocol.ts'
import { HOOKS_FILE, HOOKS_LOG_FILE } from '../../../src/core-runtime-data.ts'
/** 单条 hook 输出上限（防一条命令把内存吃穿；超出部分截断并在审计里标） */
const MAX_CAPTURE_BYTES = 1024 * 1024
/** 审计里的 stderr 摘要上限（与 DSH `stderrSummaryMaxChars` 同量级） */
const STDERR_SUMMARY_MAX = 500

export interface HookConfigSnapshot {
  path: string
  exists: boolean
  enabled: boolean
  dialect: HookDialect
  defaultTimeoutMs: number
  points: HookPoint[]
  skipped: SkippedHook[]
  /** 配置坏了（JSON 解析失败 / matcher 非法）时的原因；此时 enabled=false */
  error?: string
}

export interface HookRunRecord {
  handlerId: string
  command: string
  matcher?: string
  exitCode?: number
  decision?: string
  durationMs: number
  stderrSummary?: string
}

export interface HookPointResult extends MergedHookOutcome {
  enabled: boolean
  runs: HookRunRecord[]
  /** 配置读取失败的原因（有它时 runs 必为空） */
  error?: string
}

interface ConfigCache {
  key: string
  parsed: ParsedHooksConfig
  error?: string
}

let cache: ConfigCache | null = null

/** 配置路径：默认 `settings/hooks.json`；`AZIYA_HOOKS_PATH` 可改指（测试/离盘验证用） */
export function hooksConfigPath(): string {
  const override = String(process.env.AZIYA_HOOKS_PATH || '').trim()
  return override ? path.resolve(override) : HOOKS_FILE
}

function fileKey(p: string): string {
  try {
    const st = fs.statSync(p)
    return `${st.mtimeMs}:${st.size}`
  } catch {
    return 'missing'
  }
}

/**
 * 读当前配置（带缓存）。坏配置不抛：返回 `enabled:false + error`，
 * 让状态口能如实说出「你的 hooks.json 第几行坏了」，而不是静默没有 hook。
 */
export function readHooksConfig(force = false): { parsed: ParsedHooksConfig; error?: string; path: string } {
  const p = hooksConfigPath()
  const key = fileKey(p)
  if (!force && cache && cache.key === key) return { parsed: cache.parsed, error: cache.error, path: p }
  let parsed: ParsedHooksConfig = {
    enabled: false, dialect: 'claude-code', defaultTimeoutMs: DEFAULT_HOOK_TIMEOUT_MS, config: {}, skipped: [],
  }
  let error: string | undefined
  if (key !== 'missing') {
    try {
      parsed = parseHooksConfig(JSON.parse(fs.readFileSync(p, 'utf8')))
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      parsed = { ...parsed, enabled: false }
    }
  }
  cache = { key, parsed, ...(error !== undefined ? { error } : {}) }
  return { parsed, ...(error !== undefined ? { error } : {}), path: p }
}

/** 状态口用：不跑命令，只报告「配了没有、方言、哪些点、跳过了什么」 */
export function hooksConfigSnapshot(force = false): HookConfigSnapshot {
  const { parsed, error, path: p } = readHooksConfig(force)
  const exists = fs.existsSync(p)
  return {
    path: p,
    exists,
    enabled: parsed.enabled && !error,
    dialect: parsed.dialect,
    defaultTimeoutMs: parsed.defaultTimeoutMs,
    points: configuredPoints(parsed.config),
    skipped: parsed.skipped,
    ...(error !== undefined ? { error } : {}),
  }
}

/** 坏配置/未启用时统一返回的中性结果 */
function neutral(extra: { error?: string } = {}): HookPointResult {
  return {
    enabled: false,
    decision: 'none',
    stop: false,
    additionalContext: [],
    systemMessages: [],
    runs: [],
    ...extra,
  }
}

/** 进程句柄整棵树收掉：Windows 上 PowerShell 套 node 的子进程也要死（与 shell 工具同一条纪律） */
function killTree(child: cp.ChildProcess): void {
  const pid = child.pid
  if (typeof pid !== 'number') { try { child.kill() } catch { /* 已退出 */ } return }
  if (process.platform === 'win32') {
    try {
      const k = cp.spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
      k.on('error', () => { try { child.kill() } catch { /* 已退出 */ } })
      return
    } catch { /* 落到 child.kill */ }
  }
  try { child.kill('SIGKILL') } catch { /* 已退出 */ }
}

interface RawRun {
  exitCode?: number
  stdout: string
  stderr: string
  durationMs: number
}

/**
 * 跑一条命令，收集输出。永不抛：启动失败也返回一个「无 exit code + stderr 说明」的结果。
 * 命令按平台交给 PowerShell / bash —— 与 `bash` 工具同一种 shell 语义，用户写的 hooks 命令才有地方跑。
 */
function runCommand(command: string, opts: {
  payload: string
  cwd?: string
  env?: Record<string, string>
  timeoutMs: number
  trailingNewline: boolean
  signal?: AbortSignal
}): Promise<RawRun> {
  const started = Date.now()
  return new Promise<RawRun>((resolve) => {
    let settled = false
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let child: cp.ChildProcess | undefined
    const done = (exitCode: number | undefined, extraErr?: string): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (extraErr) stderr = stderr ? `${stderr}\n${extraErr}` : extraErr
      resolve({
        ...(exitCode !== undefined ? { exitCode } : {}),
        stdout,
        stderr,
        durationMs: Date.now() - started,
      })
    }
    const append = (which: 'out' | 'err', chunk: Buffer): void => {
      const text = chunk.toString('utf8')
      if (which === 'out') {
        if (stdout.length >= MAX_CAPTURE_BYTES) return
        stdout += text.slice(0, MAX_CAPTURE_BYTES - stdout.length)
      } else {
        if (stderr.length >= MAX_CAPTURE_BYTES) return
        stderr += text.slice(0, MAX_CAPTURE_BYTES - stderr.length)
      }
    }
    let timer: ReturnType<typeof setTimeout> | null = null
    try {
      const win = process.platform === 'win32'
      child = win
        ? cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command], {
          cwd: opts.cwd, windowsHide: true, env: { ...process.env, ...opts.env },
        })
        : cp.spawn('/bin/bash', ['-lc', command], {
          cwd: opts.cwd, windowsHide: true, env: { ...process.env, ...opts.env },
        })
      child.stdout?.on('data', (c: Buffer) => append('out', c))
      child.stderr?.on('data', (c: Buffer) => append('err', c))
      child.on('error', (e) => done(undefined, `hook 启动失败：${e.message}`))
      child.on('close', (code, sig) => {
        if (timedOut) done(undefined, `hook 超时（${opts.timeoutMs}ms）`)
        else if (sig) done(undefined, `hook 被信号终止（${sig}）`)
        else done(code ?? undefined)
      })
      const onAbort = (): void => {
        timedOut = true
        killTree(child as cp.ChildProcess)
      }
      opts.signal?.addEventListener('abort', onAbort, { once: true })
      child.on('close', () => opts.signal?.removeEventListener('abort', onAbort))
      if (opts.signal?.aborted) onAbort()
      timer = setTimeout(() => {
        timedOut = true
        killTree(child as cp.ChildProcess)
      }, Math.max(1000, opts.timeoutMs))
      const stdin = opts.trailingNewline ? `${opts.payload}\n` : opts.payload
      try {
        child.stdin?.write(stdin)
        child.stdin?.end()
      } catch { /* 管道已断 = 命令没读 stdin，照常等退出 */ }
    } catch (e) {
      done(undefined, `hook 无法启动：${e instanceof Error ? e.message : String(e)}`)
    }
  })
}

/** 审计：一行一次调用（best-effort；写不进去不影响这一回合） */
function audit(row: Record<string, unknown>): void {
  const target = String(process.env.AZIYA_HOOKS_LOG || '').trim()
  const file = target ? path.resolve(target) : HOOKS_LOG_FILE
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // 同步追加：一行几十字节，代价可忽略；异步会让「刚跑完就读审计」的测试/诊断读到空文件
    fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), ...row })}\n`, 'utf8')
  } catch { /* 只读盘/无权限：审计不是功能前提 */ }
}

/** 稳定 handler id：同一个点 + 同一条命令在审计里可关联（不引 crypto，保持同步简单） */
function handlerIdOf(point: HookPoint, index: number, command: string): string {
  let h = 5381
  for (let i = 0; i < command.length; i++) h = ((h * 33) ^ command.charCodeAt(i)) >>> 0
  return `hk_${point}_${index}_${h.toString(36)}`
}

export interface RunHookPointOptions {
  /** matcher 的匹配对象（工具名 / agent_type）；提示与 Stop 传 '' */
  subject?: string
  /** 已构造好的载荷（字段名见 hook-protocol 的载荷构造器）；运行侧只补 cwd */
  payload: Record<string, unknown>
  cwd?: string
  sessionId?: string
  projectDir?: string
  signal?: AbortSignal
}

/**
 * 跑一个 hook 点：选组 → 逐条执行 → 合并。
 * 没有配置 / 未启用 / 该点没配 hook ⇒ `enabled:false` 的中性结果（调用方据此零成本跳过）。
 */
export async function runHookPoint(point: HookPoint, opts: RunHookPointOptions): Promise<HookPointResult> {
  const { parsed, error } = readHooksConfig()
  if (error !== undefined) return neutral({ error })
  if (!parsed.enabled) return neutral()
  const groups = selectHookGroups(parsed.config[point as keyof HookConfig], opts.subject ?? '', parsed.dialect)
  if (groups.length === 0) return neutral()

  const payload = { ...opts.payload, cwd: opts.cwd || process.cwd() }
  const env: Record<string, string> = {}
  if (parsed.dialect === 'claude-code') env.CLAUDE_PROJECT_DIR = opts.projectDir || opts.cwd || process.cwd()

  const outputs = []
  const runs: HookRunRecord[] = []
  let index = 0
  for (const group of groups) {
    for (const hook of group.hooks as CommandHook[]) {
      const handlerId = handlerIdOf(point, index++, hook.command)
      const raw = await runCommand(hook.command, {
        payload: JSON.stringify(payload),
        ...(opts.cwd ? { cwd: opts.cwd } : {}),
        ...(Object.keys(env).length ? { env } : {}),
        timeoutMs: hook.timeoutSec !== undefined ? Math.round(hook.timeoutSec * 1000) : parsed.defaultTimeoutMs,
        // CC 的 stdin 末尾带换行；Codex 不带（两边参照实现就是这个差别）
        trailingNewline: parsed.dialect === 'claude-code',
        ...(opts.signal ? { signal: opts.signal } : {}),
      })
      const output = parseHookOutput(raw.exitCode, raw.stdout, raw.stderr, point)
      // Codex 的 SessionStart / UserPromptSubmit：**纯文本 stdout** 就是附加语境
      // （参照实现给这两个点开 `plainStdoutAsContext`；CC 不这么做，保留原样）。
      if (
        parsed.dialect === 'codex'
        && (point === 'SessionStart' || point === 'UserPromptSubmit')
        && output.decision === undefined
        && output.additionalContext === undefined
        && output.exitCode === 0
        && output.stdout.length > 0
      ) {
        output.additionalContext = output.stdout
      }
      outputs.push(output)
      const stderrSummary = raw.stderr.trim()
        ? (raw.stderr.trim().length > STDERR_SUMMARY_MAX ? `${raw.stderr.trim().slice(0, STDERR_SUMMARY_MAX)}…` : raw.stderr.trim())
        : undefined
      const record: HookRunRecord = {
        handlerId,
        command: hook.command,
        ...(group.matcher !== undefined ? { matcher: group.matcher } : {}),
        ...(raw.exitCode !== undefined ? { exitCode: raw.exitCode } : {}),
        ...(output.decision !== undefined ? { decision: output.decision } : {}),
        durationMs: raw.durationMs,
        ...(stderrSummary !== undefined ? { stderrSummary } : {}),
      }
      runs.push(record)
      audit({
        point,
        subject: opts.subject ?? '',
        sessionId: opts.sessionId ?? '',
        dialect: parsed.dialect,
        handlerId,
        matcher: group.matcher ?? '',
        exitCode: raw.exitCode ?? null,
        decision: output.decision ?? (output.continue === false ? 'stop' : 'pass'),
        durationMs: raw.durationMs,
        stderr: stderrSummary ?? '',
      })
    }
  }

  return { enabled: true, ...mergeHookOutputs(outputs), runs }
}
