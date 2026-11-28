/**
 * llama-inproc.ts — 内置 llama.cpp 加载器的**后端管理器**（B 路线的决策层）
 * ============================================================================
 * 分工（与上面两份文件的契约）：
 *   · `llama-inproc-protocol.ts` —— 协议形状 + 驱逐判据（纯函数叶子，两边共读）；
 *   · `llama-inproc-worker.js` —— 纯执行者（载/卸/聊，无策略）；
 *   · 本文件 —— 什么时候拉 worker、载哪颗、先逐谁、超时取消、崩了重拉、不可用时如实报名。
 *
 * 为什么决策住这不住 worker：ComfyUI 的 free_memory 住在 model_management（内核）而不是
 * 某个节点里——全进程唯一的驻留视图才有资格下驱逐令。我们的「内核」是后端进程，worker
 * 只是它的显存管家。这样策略判据（planEviction）永远跑在可单测的 TS 侧。
 *
 * 可用性口径（诚实降级）：node-llama-cpp 没装 / worker 起不来 ⇒ `available:false` + 人话 reason，
 * 由 server.ts 代理口原样回一句话说明（2026-10-30 起不再落回 llama-server —— 本地只剩这一个引擎）。
 */
import { fork, type ChildProcess, type ForkOptions } from 'node:child_process'
import fs from 'node:fs'
import pathMod from 'node:path'
import { fileURLToPath } from 'node:url'
import { planEviction, workerDiedFrame, type InprocFrame, type InprocRequest, type ResidentRow } from './llm-llama-inproc-protocol.ts'
import { kvBytesPerTokenOfFile } from './llm-gguf-meta.ts'
const MODULE_DIR = pathMod.dirname(fileURLToPath(import.meta.url))

/** worker 路径候选：dev = 本模块旁边；打包 = backend bundle 同根（voice worker 同款 external 通道） */
function resolveWorkerPath(): string {
  const cands = [
    process.env.AZIYA_LLAMA_WORKER || '',
    pathMod.join(MODULE_DIR, 'llama-inproc-worker.js'),
    pathMod.join(process.cwd(), 'llama-inproc-worker.js'),
  ].filter(Boolean)
  for (const c of cands) { try { if (fs.existsSync(c)) return c } catch { /* 没有就没有 */ } }
  return cands[1]
}

interface Pending {
  req: InprocRequest
  resolve: (f: InprocFrame) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout> | null
  onFrame?: (f: InprocFrame) => void
}

export interface InprocSpec {
  model: string
  modelPath: string
  fileBytes: number
  mmprojPath?: string | null
  ctxSize: number
  gpuLayers?: number | null
  /** 每 token 真实 KV 字节数（留空则载入前按 GGUF 元数据现算，读不到再用保守常数） */
  kvBytesPerToken?: number | null
}

export interface InprocStatus {
  residents: ResidentRow[]
  freeVramBytes: number | null
  totalVramBytes: number | null
  accounting: 'engine-vram' | 'estimate'
}

export class LlamaInproc {
  private child: ChildProcess | null = null
  private pending = new Map<string, Pending>()
  private idc = 0
  private spawnState: '' | 'trying' | 'ok' | 'failed' = ''
  private failReason = ''
  private failCheckedAt = 0
  private exitHandler: ((c: number | null) => void) | null = null
  // ⚠ 不用构造参数属性（`constructor(private opts …)`）：Node 的 strip-only TS 模式不支持（Node 26 实测直接
  //   抛 ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX，`npm run mock` 整条起不来），与 goal-store / plan-store 同一口径。
  private opts: {
    /** 数字或取数函数（函数每次拉 worker 时现读 —— 设置改了下一颗就生效，与旧路同一口径） */
    idleSeconds?: number | (() => number)
    /** 单测注入；缺省真 fork */
    forkImpl?: (modulePath: string, opts2: { env: Record<string, string> }) => ChildProcess
    existsImpl?: (p: string) => boolean
    loadTimeoutMs?: number
    chatTimeoutMs?: number
  }
  constructor(opts: {
    idleSeconds?: number | (() => number)
    forkImpl?: (modulePath: string, opts2: { env: Record<string, string> }) => ChildProcess
    existsImpl?: (p: string) => boolean
    loadTimeoutMs?: number
    chatTimeoutMs?: number
  } = {}) { this.opts = opts }

  private forkReal = (modulePath: string, o: { env: Record<string, string> }): ChildProcess =>
    fork(modulePath, [], { env: o.env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true } as ForkOptions & { windowsHide?: boolean })

  private exists = (p: string): boolean => { try { return fs.existsSync(p) } catch { return false } }

  private get forkImpl() { return this.opts.forkImpl || this.forkReal }
  private get existsImpl() { return this.opts.existsImpl || this.exists }
  private get loadTimeoutMs() { return this.opts.loadTimeoutMs ?? 300_000 }
  private get chatTimeoutMs() { return this.opts.chatTimeoutMs ?? 0 }

  private workerPath(): string { return resolveWorkerPath() }

  /** worker 活着吗；死了不清状态——下一发请求会先 ensureWorker */
  private isAlive(): boolean {
    const c = this.child
    return !!c && (c.exitCode === null || c.exitCode === undefined) && !c.killed
  }

  private ensureWorker(): ChildProcess {
    if (this.isAlive()) return this.child!
    const wp = this.workerPath()
    if (!this.existsImpl(wp)) throw new Error(`worker 文件不在：${wp}（打包链漏拷这一格——找 build-backend-bundle.ts）`)
    const env: Record<string, string> = {}
    const idle = typeof this.opts.idleSeconds === 'function' ? this.opts.idleSeconds() : this.opts.idleSeconds
    if ((idle ?? 0) > 0) env.LLAMA_INPROC_IDLE_SECONDS = String(Math.trunc(idle!))
    const child = this.forkImpl(wp, { env })
    this.child = child
    this.spawnState = 'trying'
    child.on('message', (raw: unknown) => {
      const f = raw as InprocFrame
      if (!f || typeof f.id !== 'string') return
      const p = this.pending.get(f.id)
      if (!p) return
      // 流式请求：delta/evicted 转发不收口；done/error 才收
      if (p.onFrame) {
        if (f.type === 'delta' || f.type === 'evicted') { p.onFrame(f); return }
        this.pending.delete(f.id)
        if (p.timer) clearTimeout(p.timer)
        if (f.type === 'error') p.reject(new Error(f.error || f.code || 'worker error'))
        else { p.onFrame(f); p.resolve(f) }
        return
      }
      this.pending.delete(f.id)
      if (p.timer) clearTimeout(p.timer)
      if (f.type === 'error') p.reject(new Error(f.error || f.code || 'worker error'))
      else p.resolve(f)
    })
    this.exitHandler = () => {
      this.child = null
      this.spawnState = ''
      // 在途请求如实收尾：模型把 worker 带崩 = 只死这一扇，8787 活着
      for (const [id, p] of [...this.pending.entries()]) {
        this.pending.delete(id)
        if (p.timer) clearTimeout(p.timer)
        p.reject(new Error(workerDiedFrame(id).error || 'worker died'))
      }
    }
    child.on('exit', (code) => this.exitHandler && this.exitHandler(code))
    void child.pid
    return child
  }

  private genId(): string { return `q${++this.idc}` }

  /** 一次非流式请求（load/unload/status/hello） */
  private ask(req: InprocRequest, timeoutMs: number, onFrame?: (f: InprocFrame) => void): Promise<InprocFrame> {
    const child = this.ensureWorker()
    return new Promise<InprocFrame>((resolve, reject) => {
      const p: Pending = { req, resolve, reject, timer: null, onFrame }
      if (timeoutMs > 0) p.timer = setTimeout(() => { this.pending.delete(req.id); reject(new Error(`worker ${(timeoutMs / 1000) | 0}s 没应答（op=${req.op}）`)) }, timeoutMs)
      this.pending.set(req.id, p)
      child.send(req, (err) => { if (err) { this.pending.delete(req.id); if (p.timer) clearTimeout(p.timer); reject(new Error(`worker 通道发不出去：${err.message}`)) } })
    })
  }

  /**
   * 这一刻能不能干。三种不可用各自说实话，绝不含糊成「本地模型坏了」：
   * 依赖没装 / worker 起不来 / 开关被关。结果缓存 60s（装没装这个事实不会一秒一变）。
   */
  async availability(): Promise<{ ok: boolean; reason: string }> {
    if (process.env.AZIYA_LLAMA_INPROC === 'off') return { ok: false, reason: '内置加载器被 AZIYA_LLAMA_INPROC=off 关掉了（此刻全走 llama-server.exe 旧路）' }
    if (this.spawnState === 'ok' && this.isAlive()) return { ok: true, reason: '' }
    if (Date.now() - this.failCheckedAt < 60_000 && this.spawnState === 'failed') return { ok: false, reason: this.failReason }
    const wp = this.workerPath()
    if (!this.existsImpl(wp)) { this.spawnState = 'failed'; this.failReason = `worker 文件不在：${wp}`; this.failCheckedAt = Date.now(); return { ok: false, reason: this.failReason } }
    try {
      this.ensureWorker()
      await this.ask({ id: this.genId(), op: 'hello' }, 4000)
      this.spawnState = 'ok'; this.failReason = ''
      return { ok: true, reason: '' }
    } catch (e) {
      this.spawnState = 'failed'
      this.failReason = `worker 起不来或没应答：${e instanceof Error ? e.message : String(e)}（八成是 node-llama-cpp 没装：npm i node-llama-cpp 然后 npx node-llama-cpp download --cuda）`
      this.failCheckedAt = Date.now()
      return { ok: false, reason: this.failReason }
    }
  }

  /** 当前驻留读数（拿不到 worker 就是空表，不猜） */
  async status(): Promise<InprocStatus | null> {
    if (!this.isAlive()) return null
    try {
      const f = await this.ask({ id: this.genId(), op: 'status' }, 5000)
      if (f.type !== 'status') return null
      return { residents: f.residents || [], freeVramBytes: f.freeVramBytes ?? null, totalVramBytes: f.totalVramBytes ?? null, accounting: f.accounting || 'estimate' }
    } catch { return null }
  }

  /** 某颗已驻留模型的实际窗口 —— 聊天上下文真相源（resolveContextLimit 读它） */
  ctxOfModel(model: string): number {
    if (!this.isAlive()) return 0
    // 同步读不出（驻留在子进程里）——由 status() 的缓存喂；没缓存就是 0（0 = 不裁，诚实）
    const hit = this._ctxCache.get(String(model || ''))
    return hit || 0
  }
  private _ctxCache = new Map<string, number>()
  private _ctxCacheAt = 0
  async refreshCtxCache(): Promise<void> {
    if (Date.now() - this._ctxCacheAt < 5000) return
    const s = await this.status()
    this._ctxCache = new Map((s?.residents || []).map((r) => [r.model, r.ctxSize]))
    this._ctxCacheAt = Date.now()
  }

  /**
   * 载入一颗（先跑 LRU 驱逐决策，再下「先逐谁」的指令）。
   * 失败回结构化 Error（message 里带 code 前缀），调用方翻译成人话。
   * 同一颗在途去重：并发几条点名同一颗 = 一次载入几条等结果（worker 侧不认第二份重载指令）。
   */
  async load(spec: InprocSpec): Promise<{ evicted: string[]; accounting: 'engine-vram' | 'estimate' }> {
    const inflight = this._loads.get(spec.model)
    if (inflight) return inflight
    const p = this._loadOnce(spec).finally(() => { this._loads.delete(spec.model) })
    this._loads.set(spec.model, p)
    return p
  }
  private _loads = new Map<string, Promise<{ evicted: string[]; accounting: 'engine-vram' | 'estimate' }>>()
  private async _loadOnce(spec: InprocSpec): Promise<{ evicted: string[]; accounting: 'engine-vram' | 'estimate' }> {
    const st = await this.status()
    // 2026-11-07：KV 尺子按这颗模型的 GGUF 架构现算（GQA 头数 / head_dim / 层数 × K+V × f16）；
    // 元数据缺字段才退回保守常数。显式传入的系数优先（调用方已经算过就不重复读盘）。
    const kvBytesPerToken = Number(spec.kvBytesPerToken) > 0
      ? Number(spec.kvBytesPerToken)
      : (kvBytesPerTokenOfFile(spec.modelPath) ?? undefined)
    const plan = planEviction(
      // fileBytes 是原始权重字节数（estVramBytes 已含 KV 附加，不能再喂一遍 —— 双算会把 LRU 排序挤歪）
      (st?.residents || []).map((r) => ({ model: r.model, fileBytes: r.fileBytes, ctxSize: r.ctxSize, lastUsedAt: r.lastUsedAt, kvBytesPerToken: r.kvBytesPerToken })),
      { model: spec.model, fileBytes: spec.fileBytes, ctxSize: spec.ctxSize, kvBytesPerToken },
      st ? st.freeVramBytes : null,
      { totalVramBytes: st ? st.totalVramBytes : null },
    )
    const f = await this.ask({ id: this.genId(), op: 'load', model: spec.model, modelPath: spec.modelPath, fileBytes: spec.fileBytes, mmprojPath: spec.mmprojPath ?? null, ctxSize: spec.ctxSize, gpuLayers: spec.gpuLayers ?? null, evictFirst: plan.evict, kvBytesPerToken: kvBytesPerToken ?? null }, this.loadTimeoutMs)
    if (f.type === 'error') { const e = new Error(f.error || f.code || 'load failed'); e.name = `INPROC_${f.code || 'ERROR'}`; throw e }
    return { evicted: f.evicted || plan.evict, accounting: f.accounting || plan.accounting }
  }

  /** 流式聊天：delta 逐帧上抛，toolcalls/done/error 收口。
   *  带 tools 的请求也走这里（2026-10-30 起内置引擎就是唯一引擎：工具调用只**返回**、不执行）。 */
  async chat(req: {
    model: string
    messages: unknown[]
    tools?: unknown[]
    enableThinking?: boolean
    temperature?: number
    maxTokens?: number | null
  }, onFrame: (f: InprocFrame) => void): Promise<void> {
    const id = this.genId()
    this._lastChatId = id
    await this.ask({ id, op: 'chat', model: req.model, messages: req.messages, tools: req.tools, enable_thinking: req.enableThinking, temperature: req.temperature, maxTokens: req.maxTokens ?? null }, this.chatTimeoutMs, onFrame)
  }

  private _lastChatId = ''
  /** 客户端断开（res close）时叫停在途的那一发聊天 */
  cancelChat(): void {
    if (!this.isAlive() || !this._lastChatId) return
    const id = this.genId()
    try { this.child!.send({ id, op: 'cancel', cancelOf: this._lastChatId }) } catch { /* 死了就死了 */ }
  }

  /** 卸一颗（显存闸要它让路 / 用户换模型） */
  async unload(model: string): Promise<void> {
    if (!this.isAlive()) return
    await this.ask({ id: this.genId(), op: 'unload', model }, 10_000).catch(() => {})
  }

  /** 测试与关机用 */
  kill(): void {
    if (this.child) { try { this.child.kill() } catch { /* 已没了 */ } }
    this.child = null
  }
}
