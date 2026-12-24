/**
 * shell-tools.ts — shell 执行工具：bash
 * ============================================================================
 * 对齐 deepseek-harness tool-bash 的**可观测语义**（自写实现）：
 *   - 输出末附状态标记：`[exit code: N]` / `[timed out after Nms]` / `[killed by signal: X]`
 *     —— **非零退出不抛错**（dsh 语义：交模型读错误信息自行判断下一步）；
 *   - 每路输出保留 **tail** + 截断提示（dsh 保留 64KB 内存上限的尾部）；
 *   - 每次调用新环境、无状态；`cwd` 固定为会话工作目录（Windows 上 PowerShell 亦以此为准）。
 *
 * ⚠️ **诚实边界**：本工具的 cwd 只是**默认工作目录**，命令自身仍具备进程权限 ——
 * 不等同 dsh 的沙箱（dsh 在 OS 级限制写路径）。安全闸由权限模式（ui-48）+ 审批闸承担，
 * 工具描述里也明确告知模型。Windows 走 PowerShell，其余平台走 bash（工具名保持 bash 以对齐 dsh）。
 */

import type { AgentTool, ToolExecutionContext } from '../node-packages/tool/core/tool-registry.ts'
// 后台任务注册表（对齐 dsh jobs 三件套 —— job_list/job_output/job_kill）
import { jobAppend, jobMark, jobRegister } from '../node-packages/task/core/task-jobs-registry.ts'
import { killProcessTree } from './core-kill-tree.ts'
import { utf8Tail } from './core-utf8-tail.ts'
const MAX_OUTPUT_BYTES = 64 * 1024
const DEFAULT_TIMEOUT_MS = 120_000
const MAX_TIMEOUT_MS = 600_000

/** 取尾部截断（保留最后 N 字节，行边界对齐）
 *  解码必须落在 UTF-8 字符边界上：直接 subarray 会把起点落在汉字中间的残字节解成 U+FFFD
 *  （用户看到的「验��报告」就是这一类）。 */
function tail(text: string, limit = MAX_OUTPUT_BYTES): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, 'utf8')
  if (buf.length <= limit) return { text, truncated: false }
  const sliced = utf8Tail(buf, limit)
  return { text: sliced.slice(Math.max(0, sliced.indexOf('\n') + 1)), truncated: true }
}

/** 平台 shell 选择（Windows: PowerShell；其他: bash -lc） */
function shellSpec(command: string): { bin: string; args: string[] } {
  if (process.platform === 'win32') {
    // 显式设 UTF-8 输出，避免中文/路径乱码
    const prelude = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Console]::OutputEncoding; '
    return { bin: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', prelude + command] }
  }
  return { bin: 'bash', args: ['-lc', command] }
}

/**
 * 杀不掉一个已经交出去的子进程时留一行可见的交代（§2.13 ⑧：吞异常必须有一行说得出原因）。
 * 为什么不能整体忽略：这几处 catch 的原意是「进程早就退了，杀它是多余的」，那确实无害；
 * 但 `EPERM`（权限）与 `ESRCH` 之外的错是**另一种病**——它意味着我们以为收停了、实际没收停，
 * 孤儿进程还在跑并继续往注册表里灌输出。静默吞掉就是让下一个人去猜。
 * 已经不在（ESRCH）与"没有这个句柄了"（ERR_RAPHANOM）按预期处理，不报。
 */
function noteKillFail(where: string, e: unknown): void {
  const code = (e as { code?: string } | undefined)?.code
  if (!code || code === 'ESRCH' || code === 'ERR_RAPHANOM') return
  console.warn(`[shell] ${where} 杀子进程失败（${code}）—— 它可能还在跑`)
}

/** bash — 执行一条 shell 命令 */
export const bashTool: AgentTool = {
  name: 'bash',
  description:
    'Run a shell command in the session working directory and return its stdout/stderr with a trailing status marker ' +
    '([exit code: N] / [timed out after Nms]). A non-zero exit code is normal output, not a failure — read the message ' +
    'and decide the next step. On Windows this executes through PowerShell; elsewhere through bash -lc. ' +
    'By default each call runs in a fresh shell; pass persistent:true to reuse a per-session shell so cwd/exported env ' +
    'carry over (pass reset:true to reset it first). Use it for builds, tests, git and other CLI work; ' +
    'use read/glob/grep instead of cat/find/grep for file inspection.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: '要执行的命令原文' },
      description: { type: 'string', description: '5-10 词的命令用途说明（给人看）' },
      timeoutMs: { type: 'number', description: `超时毫秒（默认 ${DEFAULT_TIMEOUT_MS}，上限 ${MAX_TIMEOUT_MS}）` },
      run_in_background: { type: 'boolean', description: 'true = 转入后台立即返回 job_id（长命令不占轮次），随后用 job_output 轮询输出' },
      persistent: { type: 'boolean', description: 'true = 复用按会话隔离的常驻 shell（保持 cwd/env），适合 cd/激活环境后的连续命令' },
      reset: { type: 'boolean', description: 'true = 先重置该会话的常驻 shell（清空 cwd/env），再执行本条命令' },
    },
    required: ['command', 'description'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const command = String(args.command ?? '').trim()
    if (!command) throw new Error('command 不能为空')
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1000, Number(args.timeoutMs) || DEFAULT_TIMEOUT_MS))
    const workdir = (ctx?.cwd && String(ctx.cwd).trim()) || process.cwd()
    // cwd 不存在时 spawn 会抛 "ENOENT: powershell" 这种**误导性**错误（实测踩到）→ 提前给出可读错误，
    // 模型才能据此纠正（dsh 的可修复错误原则）。
    if (ctx?.cwd) {
      const fsp = await import('node:fs/promises')
      let okDir = false
      try {
        okDir = (await fsp.stat(workdir)).isDirectory()
      } catch {
        okDir = false
      }
      if (!okDir) throw new Error(`工作目录不存在或不是目录：${workdir}（请检查会话工作目录设置）`)
    }
    const persistent = args.persistent === true || args.persistent === 'true'
    const wantReset = args.reset === true || args.reset === 'true'
    if (persistent && !(args.run_in_background === true || args.run_in_background === 'true')) {
      const ownerKey = `bash:${ctx?.sessionId || ctx?.agentId || 'default'}:${workdir}`
      const { killPersistentShell, runPersistentCommand } = await import('./core-persistent-shell.ts')
      if (wantReset) killPersistentShell(ownerKey)
      const r = await runPersistentCommand(command, { ownerKey, cwd: workdir, timeoutMs, signal: ctx?.signal })
      const parts: string[] = []
      if (wantReset) parts.push('常驻 bash 已重置：从当前工作目录与干净环境开始。')
      if (r.truncated) parts.push('（输出头部被终端缓冲上限截掉，下面是保留的后半段）')
      if (r.text) parts.push(r.text)
      if (r.timedOut) parts.push(`[timed out after ${timeoutMs}ms]`)
      if (typeof r.exitCode === 'number') parts.push(`[exit code: ${r.exitCode}]`)
      if (r.shellExited) {
        parts.push(r.shellExited.signal
          ? `[shell killed by signal: ${r.shellExited.signal}]`
          : `[shell exited: code ${r.shellExited.code ?? 'null'}]`)
      }
      if (r.reset) parts.push('常驻 shell 已重置：下一次调用从工作区与干净环境开始。')
      const text = parts.join('\n')
      return r.timedOut ? { __text: text, __ok: false } : { __text: text }
    }
    const cp = await import('node:child_process')
    const { bin, args: shellArgs } = shellSpec(command)

    // dev-env（对齐 TraeCode 开发环境）：设置页「开发环境」选了 Node.js 时，把该版本
    // 目录前置进子进程 PATH —— agent 跑 node/npm 即用所选版本（Trae 语义：运行项目、
    // 安装依赖、执行构建或测试命令时使用的 Node.js 环境）。无选择 = env 原样（零行为变化）。
    let spawnEnv: NodeJS.ProcessEnv | undefined
    try {
      const { readDevEnvSelection } = await import('./dev-env-store.ts')
      const nodePath = (await readDevEnvSelection()).nodePath
      if (nodePath) {
        const pathMod = await import('node:path')
        const nodeDir = pathMod.dirname(nodePath)
        const sep = process.platform === 'win32' ? ';' : ':'
        spawnEnv = { ...process.env, PATH: `${nodeDir}${sep}${process.env.PATH || ''}` }
      }
    } catch (e) {
      const code = (e as { code?: string } | undefined)?.code
      if (code !== 'ENOENT') console.warn('[shell] 读开发环境选择失败，按「跟随系统」处理:', code || (e as Error)?.message || e)
    }

    // run_in_background —— spawn 后不等待，立即返回 job_id。
    // 输出实时写入 jobs-registry（保尾 64KB），模型用 job_output 轮询 / job_kill 终止（对齐 dsh）。
    if (args.run_in_background === true || args.run_in_background === 'true') {
      const job = jobRegister({
        command,
        description: String(args.description || ''),
        sessionId: ctx?.sessionId,
        agentId: ctx?.agentId,
        callId: ctx?.callId,
        cwd: workdir,
      })
      const child = cp.spawn(bin, shellArgs, { cwd: workdir, windowsHide: true, env: spawnEnv })
      // 句柄带上 `killTree`：`child.kill()` 只收直接子进程，而这条链上真正的活计常在孙进程里
      // （Windows 上 powershell 套 node 那一层，`close` 可以永远不来 —— 见本文件头注）。
      // 能力挂在句柄上而不是在注册表里直接 taskkill，是为了让单测能注入假句柄、
      // 不去杀真进程（同 llama-runtime 的 killImpl 那条纪律）。
      jobMark(job, {
        child: {
          kill: () => child.kill(),
          ...(typeof child.pid === 'number' ? { pid: child.pid, killTree: () => killProcessTree(child.pid as number, 'bash').ok } : {}),
        },
      })
      child.stdout?.on('data', (c: Buffer) => jobAppend(job, 'stdout', c.toString('utf8')))
      child.stderr?.on('data', (c: Buffer) => jobAppend(job, 'stderr', c.toString('utf8')))
      child.on('error', () => jobMark(job, { status: 'failed', exitCode: 1, endedAt: Date.now() }))
      child.on('close', (code: number | null, sig: string | null) => {
        jobMark(job, {
          status: sig ? 'killed' : code === 0 ? 'completed' : 'failed',
          exitCode: code ?? undefined,
          signal: sig ?? undefined,
          endedAt: Date.now(),
        })
      })
      // 会话中止（用户点停止）→ 一并杀掉后台任务，不留孤儿进程
      ctx?.signal?.addEventListener('abort', () => { try { child.kill() } catch (e) { noteKillFail('会话中止', e) } }, { once: true })
      return {
        __text:
          `已转入后台执行\njob ${job.id} [running]${job.description ? ` — ${job.description}` : ''}\n` +
          `command: ${command}\n用 job_output(job_id: "${job.id}") 查看输出；job_kill(job_id) 可终止。`,
      }
    }

    /**
     * 前台这一路也进任务账（标 `foreground`），为的是一件事：**跑的时候界面看得见输出**。
     * 原来这里是 `execFile` —— 它只在结束时一次性交回缓冲，所以一条跑 40 秒的命令在界面上
     * 就是「终端命令 运行中」五个字干等 40 秒，一个字都不长；而 Qoder CN 那一行是边跑边长的。
     * 换成 `spawn` + 把分片喂进注册表，界面那条只读口（`GET /api/agent/jobs`）就能轮询到尾部。
     * 三条不变量，故意照旧：
     *  ① **交回给模型的文本一个字都不改形状**（两路各保尾 64KB + 截断提示 + `[exit code…]` 那套
     *     状态标记 + 超时/信号那两档自报失败）；注册表那侧本来就是"保尾 64KB"的同一把尺子，
     *     所以这里不再自己另攒一份 8MB 缓冲 —— 同一份尾部只存一处。
     *  ② 超时仍按 `timeoutMs` 杀进程（`execFile` 的 `timeout` 语义搬到手动计时器上）。
     *  ③ 会话中止（用户点停止）仍旧 kill 子进程并抛 AbortError，与旧的 `signal` 分支同形。
     */
    const job = jobRegister({
      command,
      description: String(args.description ?? ''),
      sessionId: ctx?.sessionId,
      agentId: ctx?.agentId,
      callId: ctx?.callId,
      cwd: workdir,
      foreground: true,
    })
    return new Promise<{ __text: string; __ok?: boolean }>((resolve, reject) => {
      if (ctx?.signal?.aborted) {
        jobMark(job, { status: 'killed', signal: 'abort', endedAt: Date.now() })
        reject(new DOMException('The operation was aborted.', 'AbortError'))
        return
      }
      const child = cp.spawn(bin, shellArgs, { cwd: workdir, windowsHide: true, env: spawnEnv })
      let settled = false
      let timedOut = false
      // 两路各自**收过多少字节**（本地计数器）：注册表那个 `truncated` 旗子是两路共用的一个布尔，
      // 拿它去说"stderr 被裁过"会在只有 stdout 超长时指错一路 —— 截断提示要说准是哪一路少了。
      let soBytes = 0
      let seBytes = 0
      const kill = () => { try { child.kill() } catch (e) { noteKillFail('外部信号收口', e) } }
      /**
       * 超时那一档的**兜底收口**（2026-10-12）：`child.kill()` 只杀直接子进程，而下面等的是 `close`
       * —— `close` 要两路 stdio 管道都关掉才来。Windows 上 `powershell -Command "node …"` 这类
       * 一层套一层的命令，孙进程还占着管道 ⇒ **`close` 可以永远不来**，于是"1200ms 的超时"
       * 在实际执行里变成一句 30 秒都不返回的挂死（本文件 ③ 那组在提交闸的入口下撞到的就是这个）。
       * 这里是**按时把话说完**：超过 grace 还没 close，就用已经收到的
       * 输出收口，并且明写这是"收口没等到"、孙进程可能还在跑 —— 拿"没等到"冒充"结果就是这些"
       * 是 §1.6 那条反例，冒充成"还在等"同样是。
       *
       * 两处留给下一笔的，写在这儿免得下一个人重新查（`120fdaf6` 的提交信息里我把第一条说窄了）：
       *  ① 本仓并非没有树杀 —— `src/mock/comfy-runtime.ts:292` 导出过 `killTree`，`llama-runtime.ts:282`
       *    已经在用它，它自己的注释就是"单杀父进程会把真正占着端口的那颗留下"。本笔没引它，理由有两条硬的：
       *    分层上 runtime 的执行器不该反向依赖 mock 里的一个域模块（`npm run build` 那道门死在
       *    「客户端→Node」这类违规边上过），而那只文件此刻正被 那侧改（静默 catch 清偿）
       *    —— 在别人热区上叠一条跨模块依赖是给别人造冲突。要真收敛（收成 `src/lib/kill-tree.ts` 那种一处），
       *    应当单开一卡把 comfy-runtime / llama-runtime / electron-main 那几份一起收编。
       *  ② 同一族还有一格没修：`jobs-tools.ts:88` 的"停止任务"也是 `job.child?.kill()`
       *    ⇒ 只杀直接子进程，界面回"已停止"而孙进程可能还在跑。它改的是回给模型的读数与任务终态，
       *    要连 `jobs-registry` 的语义一起想，不在本笔顺手。
       */
      const GRACE_MS = 1500
      const settleWithoutClose = () => {
        if (settled) return
        settled = true
        clearTimeout(killer)
        jobMark(job, { status: 'killed', signal: 'timeout', endedAt: Date.now() })
        const so = tail(job.stdout)
        const se = tail(job.stderr)
        const parts: string[] = []
        if (so.text) parts.push(so.text.replace(/\s+$/, ''))
        if (se.text) parts.push(`[stderr]\n${se.text.replace(/\s+$/, '')}`)
        parts.push(`[timed out after ${timeoutMs}ms]`)
        parts.push('（命令未跑完：这条输出不是最终结果。长命令请传 run_in_background:true 转后台，再用 job_output 轮询。）'
          + `（这一条是**收口没等到**：直接子进程已杀，但管道在 ${GRACE_MS}ms 内没关 —— `
          + 'Windows 上通常是孙进程还占着它，那个进程可能仍在跑，这里没有强杀整棵进程树。）')
        resolve({ __text: parts.join('\n'), __ok: false })
      }
      const killer = setTimeout(() => {
        timedOut = true
        try { child.kill() } catch (e) { noteKillFail(`超时 ${timeoutMs}ms`, e) }
        setTimeout(settleWithoutClose, GRACE_MS)
      }, timeoutMs)
      child.stdout?.on('data', (c: Buffer) => { soBytes += c.length; jobAppend(job, 'stdout', c.toString('utf8')) })
      child.stderr?.on('data', (c: Buffer) => { seBytes += c.length; jobAppend(job, 'stderr', c.toString('utf8')) })
      child.on('error', (e: unknown) => {
        if (settled) return
        settled = true
        clearTimeout(killer)
        jobMark(job, { status: 'failed', exitCode: 1, endedAt: Date.now() })
        const err = e as { code?: string; message?: string }
        if (err?.code === 'ENOENT') reject(new Error(`shell 不存在：${bin}（${err.message}）`))
        else reject(e instanceof Error ? e : new Error(String(e)))
      })
      child.on('close', (code: number | null, sig: string | null) => {
        if (settled) return
        settled = true
        clearTimeout(killer)
        const so = tail(job.stdout)
        const se = tail(job.stderr)
        // 截断提示不能只看这一次 `tail()`：注册表那侧是**边跑边裁**的环形保尾（64KB），
        // 所以"被裁过"这件事记在 `job.truncated` 上。不并进来，超 64KB 的输出会安静地少一段
        // —— 少一段而不说，比少一段而说出来更难查（§1.6）。
        const soTrunc = so.truncated || (job.truncated && !!job.stdout)
        const seTrunc = se.truncated || (job.truncated && !!job.stderr)
        const hardStop = timedOut || (!!sig && !timedOut && code === null)
        jobMark(job, {
          status: timedOut || sig ? 'killed' : code === 0 ? 'completed' : 'failed',
          ...(typeof code === 'number' ? { exitCode: code } : {}),
          ...(sig ? { signal: sig } : {}),
          endedAt: Date.now(),
        })
        const parts: string[] = []
        if (so.text) parts.push(so.text.replace(/\s+$/, ''))
        if (so.truncated) parts.push('[output truncated; showing the tail]')
        if (se.text) parts.push(`[stderr]\n${se.text.replace(/\s+$/, '')}`)
        if (se.truncated) parts.push('[stderr truncated; showing the tail]')
        // 超时/被信号杀 = 命令**没跑完**，与「跑完了但退出码非零」是两回事：后者按本工具
        // 头注的语义仍是正常输出（ok 不动），前者必须自报失败，否则调用方（含外部控制器）
        // 会把「没等到结果」读成「结果就是这些」。
        if (timedOut) parts.push(`[timed out after ${timeoutMs}ms]`)
        else if (sig) parts.push(`[killed by signal: ${sig}]`)
        else parts.push(`[exit code: ${typeof code === 'number' ? code : 1}]`)
        if (hardStop) parts.push('（命令未跑完：这条输出不是最终结果。长命令请传 run_in_background:true 转后台，再用 job_output 轮询）')
        resolve(hardStop ? { __text: parts.join('\n'), __ok: false } : { __text: parts.join('\n') })
      })
      ctx?.signal?.addEventListener(
        'abort',
        () => {
          if (settled) return
          settled = true
          clearTimeout(killer)
          kill()
          jobMark(job, { status: 'killed', signal: 'abort', endedAt: Date.now() })
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        },
        { once: true },
      )
    })
  },
}

/**
 * terminal — 常驻 shell（P2，对齐 DSH `tool-bash-persistent` 的模型面语义）。
 *
 * 与 `bash` 的唯一区别是**状态**：同一个助手 / 会话复用同一个 shell 进程，
 * `cd` 与导出的环境变量跨调用保留（DSH 的默认 bash 就是这一档）。
 * 完成判据、超时重置、shell 退出交代全在 `persistent-shell.ts`；这里只做参数校验与文本渲染。
 *
 * 为什么要与 bash 并存而不是替换它：`bash` 的「每次新环境」是已有宿主与测试依赖的契约
 * （后台任务、单次命令行都按它写）。常驻那一档是**追加能力**，不拿它改别人的语义。
 */
export const terminalTool: AgentTool = {
  name: 'terminal',
  description:
    'Run commands in a persistent shell for this agent. State — including the current directory and exported ' +
    'environment variables — persists across calls, so a long task can keep its context (cd into a repo, activate an ' +
    'env, then keep working). Output is returned with a trailing [exit code: N]. A timeout, abort, or shell exit resets ' +
    'the shell and says so; the next call starts from the workspace with a fresh environment. On Windows this is ' +
    'PowerShell; elsewhere bash. Use `bash` instead when the command must not share state.',
  parameters: {
    type: 'object',
    properties: {
      command: { type: 'string', description: '要执行的命令原文（多行按整段执行）' },
      description: { type: 'string', description: '5-10 词的命令用途说明（给人看）' },
      timeoutMs: { type: 'number', description: `单条命令超时毫秒（默认 ${DEFAULT_TIMEOUT_MS}，上限 ${MAX_TIMEOUT_MS}）` },
    },
    required: ['command'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const command = String(args.command ?? '').trim()
    if (!command) throw new Error('command 不能为空')
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(1000, Number(args.timeoutMs) || DEFAULT_TIMEOUT_MS))
    const ownerKey = String(ctx?.agentId || ctx?.sessionId || 'default')
    const { runPersistentCommand } = await import('./core-persistent-shell.ts')
    const r = await runPersistentCommand(command, {
      ownerKey,
      cwd: ctx?.cwd ? String(ctx.cwd) : undefined,
      timeoutMs,
      signal: ctx?.signal,
    })
    const parts: string[] = []
    if (r.truncated) parts.push('（输出头部被终端缓冲上限截掉，下面是保留的后半段）')
    if (r.text) parts.push(r.text)
    if (r.timedOut) parts.push(`[timed out after ${timeoutMs}ms]`)
    if (typeof r.exitCode === 'number') parts.push(`[exit code: ${r.exitCode}]`)
    if (r.shellExited) {
      parts.push(r.shellExited.signal
        ? `[shell killed by signal: ${r.shellExited.signal}]`
        : `[shell exited: code ${r.shellExited.code ?? 'null'}]`)
    }
    if (r.reset) parts.push('常驻 shell 已重置：下一次调用从工作区与干净环境开始。')
    const text = parts.join('\n')
    return r.timedOut ? { __text: text, __ok: false } : { __text: text }
  },
}
