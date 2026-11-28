/**
 * sidecar-supervisor.ts — 侧车监督看门狗（，EvoX A1）
 * ============================================================================
 * EvoX 参照物：supervisor 持子 stdin 写端 + ppid 探针 + installStdioGuards（吞
 * EPIPE/ERR_STREAM_DESTROYED，防 libuv 在死 fd 上每轮唤醒烧一个核）——field incident
 * 「translocated-app orphan alive 21h at 99% CPU」就是没有这层的结果。
 * Aziya 化裁定（对着本仓真实信号，不是照抄 Go supervisor）：
 *   · **子进程全是第三方**（WQ Python / ComfyUI / llama-server）⇒ 子侧 stdin 守卫与 ppid
 *     探针做不了（要改子进程源码）——本原语只做**父侧**三件事：
 *     ① stdio 死管道守卫（子退后父还在写 pipe ⇒ EPIPE 烧核，这是 Aziya 侧真实可受害的）；
 *     ② 登记账（spawn 即记账、exit 自动清账——重启后残账 = 孤儿候选名单）；
 *     ③ 重启孤儿回收（recoverSidecars：残账里还活着的 pid 逐个杀）。
 *   · **kill 不重建**：杀树逻辑复用 comfy-runtime.killTree（执行序事实源，宪法 §0 硬规则 2），
 *     由调用方经 deps.kill 注入 —— 本文件零 import mock 侧模块。
 *   · comfy/llama 已有各自 pid 落盘与归属铁律（「只杀自己拉起的」）⇒ 它们只补 stdio 守卫，
 *     **不双重登记**（两份账就是两个真相，迟早打架）。
 * deps 全注入（isAlive/kill/ledger 读写/now/log），单测不起任何真进程。
 */
import type { ChildProcess } from 'node:child_process'
/** 登记账一行（落盘形状；spawn 即记账，exit 自动清） */
export interface SidecarRecord {
  pid: number
  /** 命令摘要（人类审计用；不存完整 argv —— 里面可能有凭证） */
  cmd: string
  /** 业务标签（wq-ds-scan / comfy-serve / llama-serve …） */
  tag: string
  spawnedAt: string
}

/** 可注入依赖（全缺省真实现；单测全换假件） */
export interface SupervisorDeps {
  /** 探活（缺省 process.kill(pid, 0)） */
  isAlive?: (pid: number) => boolean
  /** 杀（缺省 process.kill(pid, 'SIGKILL')；生产组装时注入 killTree 杀整棵树） */
  kill?: (pid: number) => void
  /** 登记账读（缺省 fs 读 ledgerPath；坏档如实按空账处理） */
  readLedger?: () => SidecarRecord[]
  /** 登记账写（缺省 fs 原子写 ledgerPath） */
  writeLedger?: (list: SidecarRecord[]) => void
  now?: () => number
  log?: (msg: string) => void
}

const EPIPE_CODES = new Set(['EPIPE', 'ERR_STREAM_DESTROYED'])

/**
 * stdio 死管道守卫：三个管道的 'error' 事件里只吞 EPIPE / ERR_STREAM_DESTROYED
 * （子已退，父侧写/读死 fd 是预期噪声，吞掉防 libuv 每轮唤醒烧核）；其余错误照常抛
 * （真错误静默 = 把事故藏起来，EvoX 守卫的 rethrow 语义同款）。
 * 幂等：重复调用重复挂监听无害（同事件多监听都吞同一批码），但 disposer 场景无重复挂的必要。
 */
export function installStdioGuards(child: ChildProcess, log: (msg: string) => void = () => {}): void {
  for (const stream of [child.stdout, child.stderr, child.stdin]) {
    if (!stream) continue
    stream.on('error', (err: NodeJS.ErrnoException) => {
      if (EPIPE_CODES.has(String(err?.code || ''))) {
        log(`[sidecar] 死管道噪声已吞（code=${err.code}）—— 子进程已退，此路是预期残响`)
        return
      }
      throw err
    })
  }
}

/** 监督一个刚 spawn 的侧车：stdio 守卫 + 登记 + exit 自动清账；返回 disposer（主动杀 + 清账） */
export function superviseSidecar(
  child: ChildProcess,
  opts: { tag: string; cmd?: string; deps?: SupervisorDeps } = { tag: 'sidecar' },
): { dispose: () => void } {
  const deps = opts.deps || {}
  const log = deps.log || ((m: string) => console.log(m))
  const isAlive = deps.isAlive || ((pid: number) => { try { process.kill(pid, 0); return true } catch { return false } })
  const killDefault = deps.kill || ((pid: number) => { try { process.kill(pid, 'SIGKILL') } catch { /* 已死 = 目的已达 */ } })
  installStdioGuards(child, log)
  const pid = child.pid ?? 0
  const record: SidecarRecord | null = pid
    ? { pid, cmd: String(opts.cmd || opts.tag), tag: opts.tag, spawnedAt: new Date((deps.now || Date.now)()).toISOString() }
    : null
  if (record && deps.writeLedger) {
    const rest = deps.readLedger ? deps.readLedger() : []
    deps.writeLedger([...rest.filter((r) => r.pid !== pid), record])
  }
  /** exit / error 都清账（error 时 spawn 没成不产生 pid；close 兜住正常退出路径） */
  const clear = (): void => {
    if (!record || !deps.writeLedger) return
    const rest = deps.readLedger ? deps.readLedger() : []
    deps.writeLedger(rest.filter((r) => r.pid !== pid))
  }
  child.on('close', clear)
  child.on('error', () => { /* spawn 失败无 pid 可清，错误由调用方既有 handler 记 */ })
  return {
    dispose: () => {
      if (pid && isAlive(pid)) killDefault(pid)
      clear()
    },
  }
}

/**
 * 重启孤儿回收：读登记残账（上次进程没来得及清的），还活着的逐个杀，然后清空账。
 * 只动**账上有的** pid —— 账外进程（Comfy-Desktop GUI / 手动启动）绝不能碰，归属铁律同 comfy-runtime。
 * 返回 { killed, dead, cleared } 供启动日志点名。
 */
export function recoverSidecars(
  opts: { deps?: SupervisorDeps } = {},
): { killed: number[]; dead: number[]; cleared: number } {
  const deps = opts.deps || {}
  const log = deps.log || ((m: string) => console.log(m))
  const isAlive = deps.isAlive || ((pid: number) => { try { process.kill(pid, 0); return true } catch { return false } })
  const kill = deps.kill || ((pid: number) => { try { process.kill(pid, 'SIGKILL') } catch { /* 同上 */ } })
  const list = deps.readLedger ? deps.readLedger() : []
  const killed: number[] = []
  const dead: number[] = []
  for (const r of Array.isArray(list) ? list : []) {
    const pid = Number(r?.pid)
    if (!Number.isFinite(pid) || pid <= 0) continue
    if (isAlive(pid)) {
      try { kill(pid); killed.push(pid) } catch (e) { log(`[sidecar] 杀孤儿 ${pid} 失败: ${e instanceof Error ? e.message : String(e)}`) }
    } else {
      dead.push(pid)
    }
  }
  if (deps.writeLedger) deps.writeLedger([])
  if (killed.length) log(`[sidecar] 重启孤儿回收：杀掉 ${killed.join(', ')}（上次运行的遗留）`)
  else if (dead.length) log(`[sidecar] 残账 ${dead.length} 条均已自然退出，清账即可`)
  return { killed, dead, cleared: list.length }
}
