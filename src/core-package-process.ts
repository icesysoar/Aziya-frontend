// core-package-process.ts — REQ-07 受管子进程与 git worktree（contract-11 纯加法，r19）
// 进程/output 流由壳统一持有：cwd 真实路径闸门、凭据环境变量过滤、输出上限、超时/显式 kill、
// 输出经 r15 context.emit 推 evox.process.output / evox.process.finished。
// r26：Windows ConPTY 由 node-pty 提供真实伪终端；依赖不可用时如实返回 pty:false，不伪造。
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFile, spawn, type ChildProcess } from 'node:child_process'

interface IPtyLike {
  pid: number
  onData: (cb: (data: string) => void) => unknown
  onExit: (cb: (e: { exitCode: number }) => void) => unknown
  kill: (signal?: string) => void
  resize?: (cols: number, rows: number) => void
}
const ptyNative: { spawn: (file: string, args: string[], opts: Record<string, unknown>) => IPtyLike } | null = (() => {
  try { return createRequire(import.meta.url)('node-pty') as any } catch { return null }
})()

export interface ManagedProcessSpawn {
  slug: string
  cmd: string
  args?: string[]
  cwd: string
  pty?: boolean
  timeoutMs?: number
  maxOutputBytes?: number
  env?: Record<string, string>
}

export interface ManagedProcessResult {
  id: string
  pid: number | null
  cwd: string
  pty: boolean
  timedOut: boolean
  truncated: boolean
  code: number | null
  stdout: string
  stderr: string
}

export interface ManagedProcessHandle {
  id: string
  pid: number | null
  cwd: string
  pty: boolean
  kill: () => boolean
  done: Promise<ManagedProcessResult>
}

export interface ProcessApi {
  spawn: (opts: ManagedProcessSpawn) => ManagedProcessHandle
  kill: (id: string) => boolean
  get: (id: string) => { id: string; pid: number | null; cwd: string; pty: boolean; active: boolean } | null
  list: (slug?: string) => Array<{ id: string; pid: number | null; cwd: string; pty: boolean; active: boolean }>
  capabilities: () => { pty: boolean; ptyReason: string; maxConcurrent: number }
}

export interface WorktreeApi {
  status: (cwd: string) => Promise<{ ok: boolean; branch: string; files: string[]; error?: string }>
  diff: (cwd: string, opts?: { path?: string; stat?: boolean }) => Promise<{ ok: boolean; text: string; error?: string }>
  create: (opts: { cwd: string; branch: string; base?: string }) => Promise<{ ok: boolean; path: string | null; error?: string }>
  list: (cwd: string) => Promise<{ ok: boolean; paths: string[]; error?: string }>
  remove: (opts: { cwd: string; target: string; force?: boolean }) => Promise<{ ok: boolean; error?: string }>
}

const MAX_CONCURRENT = 16
const DEFAULT_TIMEOUT_MS = 30_000
const MAX_TIMEOUT_MS = 120_000
const DEFAULT_MAX_BYTES = 256 * 1024
const MAX_OUTPUT_BYTES = 1024 * 1024
const SENSITIVE_ENV = /(TOKEN|SECRET|PASSWORD|API_?KEY|AUTH|COOKIE)/i
const active = new Map<string, { slug: string; cwd: string; pid: number | null; pty: boolean; child: ChildProcess | IPtyLike }>()
let seq = 0

function safeCwd(cwd: unknown, allowedRoots: string[]): string {
  const raw = String(cwd || '').trim()
  if (!raw || !path.isAbsolute(raw)) throw new Error('context.process cwd 必须是绝对路径')
  if (!fs.existsSync(raw) || !fs.statSync(raw).isDirectory()) throw new Error('context.process cwd 不存在或不是目录')
  const real = fs.realpathSync(raw)
  const roots = allowedRoots.map((r) => {
    try { return fs.realpathSync(r) } catch { return '' }
  }).filter(Boolean)
  if (roots.length && !roots.some((root) => real === root || real.startsWith(root + path.sep))) {
    throw new Error('context.process cwd 越出允许的工作区根')
  }
  return real
}

function cleanEnv(extra: Record<string, string> | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (k && !SENSITIVE_ENV.test(k)) env[k] = v
  }
  for (const [k, v] of Object.entries(extra || {})) {
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && !SENSITIVE_ENV.test(k) && typeof v === 'string') env[k] = v
  }
  return env
}

export function createProcessApi(
  emit: (event: string, payload?: unknown) => void,
  allowedRoots: string[] = [],
): ProcessApi {
  const api: ProcessApi = {
    capabilities: () => ({
      pty: Boolean(ptyNative),
      ptyReason: ptyNative
        ? (process.platform === 'win32' ? 'Windows ConPTY (node-pty)' : 'Unix PTY (node-pty)')
        : '壳未接入原生 PTY 依赖，当前以受管 stdio 流降级，不伪造伪终端',
      maxConcurrent: MAX_CONCURRENT,
    }),
    spawn(opts) {
      const slug = String(opts?.slug || '').trim()
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(slug)) throw new Error('context.process slug 非法')
      const cmd = String(opts?.cmd || '').trim()
      if (!cmd || cmd.length > 32_000) throw new Error('context.process 命令为空或过长')
      const cwd = safeCwd(opts?.cwd, allowedRoots)
      const running = [...active.values()].filter((r) => r.slug === slug)
      if (running.length >= MAX_CONCURRENT) throw new Error(`context.process 并发上限 ${MAX_CONCURRENT}`)
      const args = Array.isArray(opts?.args) ? opts.args.map((a) => String(a)) : []
      const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(100, Number(opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS))
      const maxOutputBytes = Math.min(MAX_OUTPUT_BYTES, Math.max(1024, Number(opts?.maxOutputBytes ?? DEFAULT_MAX_BYTES) || DEFAULT_MAX_BYTES))
      const pty = opts?.pty === true && Boolean(ptyNative)
      const id = `proc-${++seq}-${Date.now()}`
      if (pty && ptyNative) {
        const shellFile = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : '/bin/sh'
        const shellArgs = process.platform === 'win32'
          ? ['/c', [cmd, ...args].join(' ')]
          : ['-lc', [cmd, ...args].join(' ')]
        const term = ptyNative.spawn(shellFile, shellArgs, {
          name: 'xterm-256color',
          cwd,
          env: cleanEnv(opts?.env),
          cols: 120,
          rows: 40,
          windowsHide: true,
        })
        const row = { slug, cwd, pid: term.pid ?? null, pty: true, child: term }
        active.set(id, row)
        emit('evox.process.started', { slug, id, pid: row.pid, cwd, pty: true })
        let stdout = ''
        let bytes = 0
        let truncated = false
        let timedOut = false
        let settled = false
        const timer = setTimeout(() => {
          timedOut = true
          try { term.kill() } catch { /* 已退出 */ }
        }, timeoutMs)
        const done = new Promise<ManagedProcessResult>((resolve) => {
          const finish = (code: number | null): void => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            active.delete(id)
            // 正常退出只关闭 ConPTY socket/agent 句柄；超时/显式 kill 走 term.kill()
            try { (term as any)._close?.() } catch { /* 已关闭 */ }
            const result: ManagedProcessResult = { id, pid: row.pid, cwd, pty: true, timedOut, truncated, code, stdout, stderr: '' }
            emit('evox.process.finished', { slug, id, code, timedOut, truncated, pty: true })
            resolve(result)
          }
          term.onData((data: string) => {
            const remain = maxOutputBytes - bytes
            if (remain <= 0) { truncated = true; return }
            const piece = data.length > remain ? data.slice(0, remain) : data
            if (piece.length < data.length) truncated = true
            bytes += piece.length
            stdout += piece
            emit('evox.process.output', { slug, id, stream: 'stdout', chunk: piece, pty: true })
          })
          term.onExit((e: { exitCode: number }) => finish(timedOut ? 124 : (e?.exitCode ?? 1)))
        })
        return { id, pid: row.pid, cwd, pty: true, kill: () => api.kill(id), done }
      }
      const child = spawn(cmd, args, {
        cwd,
        env: cleanEnv(opts?.env),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
      })
      const row = { slug, cwd, pid: child.pid ?? null, pty, child }
      active.set(id, row)
      emit('evox.process.started', { slug, id, pid: row.pid, cwd, pty })
      let stdout = ''
      let stderr = ''
      let bytes = 0
      let truncated = false
      let timedOut = false
      let settled = false
      const append = (stream: 'stdout' | 'stderr', buf: Buffer): void => {
        const text = buf.toString('utf8')
        const remain = maxOutputBytes - bytes
        if (remain <= 0) { truncated = true; return }
        const piece = text.length > remain ? text.slice(0, remain) : text
        if (piece.length < text.length) truncated = true
        bytes += piece.length
        if (stream === 'stdout') stdout += piece; else stderr += piece
        emit('evox.process.output', { slug, id, stream, chunk: piece })
      }
      child.stdout?.on('data', (b: Buffer) => append('stdout', b))
      child.stderr?.on('data', (b: Buffer) => append('stderr', b))
      const timer = setTimeout(() => {
        timedOut = true
        try { child.kill() } catch { /* 已退出 */ }
      }, timeoutMs)
      const done = new Promise<ManagedProcessResult>((resolve) => {
        const finish = (code: number | null): void => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          active.delete(id)
          const result: ManagedProcessResult = { id, pid: row.pid, cwd, pty, timedOut, truncated, code, stdout, stderr }
          emit('evox.process.finished', { slug, id, code, timedOut, truncated })
          resolve(result)
        }
        child.on('error', (err: Error) => { stderr += `\n${err.message}`; finish(1) })
        child.on('close', (code) => finish(timedOut ? 124 : (code ?? 1)))
      })
      return {
        id,
        pid: row.pid,
        cwd,
        pty,
        kill: () => api.kill(id),
        done,
      }
    },
    kill(id) {
      const row = active.get(String(id || ''))
      if (!row) return false
      try { row.child.kill(); return true } catch { return false }
    },
    get(id) {
      const row = active.get(String(id || ''))
      return row ? { id: String(id), pid: row.pid, cwd: row.cwd, pty: row.pty, active: true } : null
    },
    list(slug) {
      return [...active.entries()].filter(([, r]) => !slug || r.slug === slug).map(([id, r]) => ({
        id, pid: r.pid, cwd: r.cwd, pty: r.pty, active: true,
      }))
    },
  }
  return api
}

const GIT_ALLOWED = new Set(['status', 'diff', 'worktree', 'rev-parse'])

function runGit(cwd: string, args: string[], timeoutMs = 15_000): Promise<{ ok: boolean; text: string; error?: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) resolve({ ok: false, text: String(stdout || ''), error: String(stderr || error.message || error).trim().slice(0, 2000) })
        else resolve({ ok: true, text: String(stdout || '') })
      })
  })
}

export function createWorktreeApi(allowedRoots: string[] = []): WorktreeApi {
  const rootOf = (cwd: unknown): string => safeCwd(cwd, allowedRoots)
  const git = (cwd: string, args: string[]) => {
    if (!GIT_ALLOWED.has(String(args?.[0] || ''))) return Promise.resolve({ ok: false, text: '', error: 'context.worktree 仅允许 git status/diff/worktree/rev-parse' })
    return runGit(cwd, args)
  }
  return {
    async status(cwd) {
      try {
        const r = await git(rootOf(cwd), ['status', '--porcelain=v1', '-b'])
        const branch = r.text.split(/\r?\n/).find((l) => l.startsWith('## '))?.slice(3).split('...')[0].trim() || ''
        const files = r.text.split(/\r?\n/).filter((l) => l && !l.startsWith('## ')).slice(0, 200)
        return { ok: r.ok, branch, files, error: r.error }
      } catch (e) { return { ok: false, branch: '', files: [], error: e instanceof Error ? e.message : String(e) } }
    },
    async diff(cwd, opts) {
      try {
        const root = rootOf(cwd)
        const args = ['diff', '--no-color']
        if (opts?.stat) args.push('--stat')
        if (opts?.path) args.push('--', String(opts.path))
        return await git(root, args)
      } catch (e) { return { ok: false, text: '', error: e instanceof Error ? e.message : String(e) } }
    },
    async create(opts) {
      try {
        const root = rootOf(opts?.cwd)
        const branch = String(opts?.branch || '').trim()
        if (!/^[A-Za-z0-9._/-]{1,120}$/.test(branch) || branch.includes('..')) return { ok: false, path: null, error: 'worktree 分支名非法' }
        const base = String(opts?.base || 'HEAD').trim()
        if (!/^[A-Za-z0-9._/-]{1,120}$/.test(base)) return { ok: false, path: null, error: 'worktree base 非法' }
        const parent = path.dirname(root)
        const target = path.join(parent, `${path.basename(root)}-wt-${branch.replace(/[^\w.-]/g, '-')}`)
        if (fs.existsSync(target)) return { ok: false, path: null, error: 'worktree 目标已存在' }
        const r = await runGit(root, ['worktree', 'add', '-b', branch, target, base])
        return { ok: r.ok, path: r.ok ? target : null, error: r.error }
      } catch (e) { return { ok: false, path: null, error: e instanceof Error ? e.message : String(e) } }
    },
    async list(cwd) {
      try {
        const r = await git(rootOf(cwd), ['worktree', 'list', '--porcelain'])
        const paths = r.text.split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9).trim())
        return { ok: r.ok, paths, error: r.error }
      } catch (e) { return { ok: false, paths: [], error: e instanceof Error ? e.message : String(e) } }
    },
    async remove(opts) {
      try {
        const root = rootOf(opts?.cwd)
        const target = safeCwd(opts?.target, [path.dirname(root), root])
        const args = ['worktree', 'remove']
        if (opts?.force) args.push('--force')
        args.push(target)
        return await git(root, args)
      } catch (e) { return { ok: false, text: '', error: e instanceof Error ? e.message : String(e) } }
    },
  }
}
