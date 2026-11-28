/**
 * comfy-engine-client.ts — 浏览器侧把编译好的 API 图交给**后端的移植引擎**那一口（零 Node 依赖）
 * ============================================================================
 * 为什么单独一片：引擎本体那片叶碰 `node:child_process`，浏览器引它 = 求值期就抛
 * （那起整张白屏的成因）。而界面上顶栏那颗 ▶ 走的正是浏览器内 executeGraph ⇒
 * 不接这一口，"跑在我们移植的引擎上"就只成立在机器面，界面上按下去还是去找一台 ComfyUI。
 * 地址与口令沿用 `src/config.ts` 那一份（与 comfy-models-client 同一口径），不另拼一份。
 *
 * ── 2026-10-26：这一口改成**看得到进度**（用户原话「还是会卡住…也不会跟 comfyUI 那样显示
 *    跑的当前节点的进度条」）────────────────────────────────────────────────────
 * 移植引擎是**一颗一颗算**的，而此前那一位只写在后端 console 里 ⇒ 界面上按 ▶ 之后：
 *   · 首帧要等 python 把 ComfyUI 那套节点代码载完（实测 40-50s，装模型还要更久），屏幕上零字；
 *   · 到出图为止没有一行读数，中途它要是崩了，前端也只会一直"运行中"（后端进程没了，fetch 悬着）。
 * 所以这一口现在是 SSE：`start` / 逐颗 `node` / `done` / `error`。
 *   · `start` 一收到就说话（"引擎启动中"），把那段冷启从黑屏变成一句话；
 *   · `node` 带 `index/total/classType` ⇒ 调 onProgress，进度条挂在**真的在算的那一颗**节点上
 *     （编译图的键就是画布节点 id，与复刻族序列化器同一口径）；
 *   · 流被切断而没收到 `done`/`error` ⇒ 如实报「后端这一口中途断了」，不许再假装"还在跑"。
 */
import { authHeaders, buildConnectionConfig } from '../../src/core-connection-config.ts'
import type { ReplicaImageRef } from './replica-submitters.ts'

export interface BackendEngineRun {
  ok: boolean
  promptId: string
  error: string
  images: ReplicaImageRef[]
  ran: number
  via: string
}

const EMPTY: Omit<BackendEngineRun, 'ok' | 'error'> = { promptId: '', images: [], ran: 0, via: '' }

export interface BackendEngineOpts {
  signal?: AbortSignal
  timeoutMs?: number
  /** 逐颗进度（整图级：value=第几颗，max=共几颗；**不带 node** —— 落到提交那颗，
   *  别写进刚算完那颗的读数，否则采样器的步进度会被回退，见 2026-10-26 实拍） */
  onProgress?: (p: { value: number; max: number; node?: string }) => void
  /**
   * 逐颗完成帧（2026-10-28 加）：`key` = **这一轮编译图里的节点键**（如 `lora_3` / `selflift`）。
   * 为什么单开一条而不塞进 onProgress 的 `node`：那条按既有口径**刻意不带 node**（整图级进度要落到
   * 提交那颗，带上就会把刚算完那颗的步进度盖回去，见下面 2026-10-26 那条实拍）。
   * 而「运行到哪亮到哪」要的恰恰是「哪一颗刚算完」⇒ 另开一位，各说各的事。
   */
  onEngineNode?: (key: string, info: { index: number; total: number; classType: string; ms: number }) => void
  /**
   * 与 onEngineNode 成对（2026-10-29）：`begin` = 这一颗**开始**算。
   * 从前只有"算完"那一帧 ⇒ 一颗要算一分钟的节点在这一分钟里屏上没有任何反应，
   * 「运行中」这一档从来没出现过，那条会走的进度条也就没有宿主。
   */
  onEngineBegin?: (key: string, info: { index: number; total: number; classType: string }) => void
  /** 人话读数（"引擎启动中…"、第 N/M 颗算什么）—— 落到界面的日志板 */
  onLog?: (m: string) => void
  /**
   * **单颗**的等待预算（毫秒）。后端默认 900 秒，够图像链；
   * 视频链里 `SelfLiftH3Sampler` 一颗要二十几分钟（低清+高清在同一次调用里，实测 1350s），
   * 沿默认会被判「引擎没回」⇒ 界面上就是跑到一半说没就没。透传给路由的 `?nodeTimeoutMs=`。
   */
  perNodeTimeoutMs?: number
}

interface Frame {
  type?: string
  id?: string
  index?: number
  total?: number
  classType?: string
  ms?: number
  /** step 帧：第 value 步 / 共 max 步（采样步，界面上会走的那条） */
  value?: number
  max?: number
  status?: number
  result?: Partial<BackendEngineRun>
}

function toRun(j: Partial<BackendEngineRun> | null | undefined): BackendEngineRun {
  const images = Array.isArray(j?.images) ? j!.images!.map((i) => ({
    filename: String(i?.filename || ''), subfolder: String(i?.subfolder || ''), type: String(i?.type || 'output'),
  })) : []
  const ok = j?.ok === true && images.length > 0
  return {
    ok,
    promptId: String(j?.promptId || ''),
    error: j?.ok === true ? (images.length ? '' : '后端引擎跑完而一张产物都没有') : String(j?.error || '后端引擎没回结果'),
    images,
    ran: Number(j?.ran || 0),
    via: String(j?.via || 'backend-engine'),
  }
}

/**
 * 跑一张图。失败一律回 `{ok:false,error:<原话>}` 而不抛：调用侧要在"换提交那一路"之前把原因说给人看。
 */
import { cleanGraphNumbers } from './graph-numbers.ts'

export async function runGraphViaBackend(
  graph: Record<string, unknown>,
  opts: BackendEngineOpts = {},
): Promise<BackendEngineRun> {
  const cfg = buildConnectionConfig()
  const base = String(cfg.httpBase || '').replace(/\/+$/, '')
  if (!base) return { ...EMPTY, ok: false, error: '没连上后端（httpBase 是空的）—— 这一口要的是后端进程' }
  const say = (m: string): void => { try { opts.onLog?.(m) } catch { console.warn('[comfy-engine-client] 日志口坏了，这句没上屏:', m) } }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 1_800_000)
  const onAbort = (): void => ctrl.abort()
  opts.signal?.addEventListener('abort', onAbort)
  try {
    const res = await fetch(`${base}/api/comfy/engine/prompt?stream=1${opts.perNodeTimeoutMs ? `&nodeTimeoutMs=${Math.trunc(opts.perNodeTimeoutMs)}` : ''}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        // 同一份口令只有一个出口（§7.1）：authHeaders() 与本行原来手写的
        // `cfg.token ? { Authorization: `Bearer ${cfg.token}` }` 是逐字同值，收口到一处而已。
        ...authHeaders(),
      },
      // 提交边界清一遍浮点尾数（0.8000000000000002 → 0.8）：与原版同数据才算同输入
      body: JSON.stringify(cleanGraphNumbers(graph as Record<string, { inputs?: Record<string, unknown> }>)),
      signal: ctrl.signal,
    })
    // 老后端（或中间层）没按 SSE 回：照旧当一份 JSON 读，不假装拿到流
    const ctype = res.headers.get('content-type') || ''
    if (!res.body || !ctype.includes('text/event-stream')) {
      const j = (await res.json().catch(() => null)) as Partial<BackendEngineRun> | null
      if (!res.ok && !j) return { ...EMPTY, ok: false, error: `后端回了 ${res.status}（不是流也不是 JSON）` }
      return toRun(j)
    }

    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    let result: BackendEngineRun | null = null
    let failure: string = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      // SSE 帧以空行分隔；最后一段可能不完整，留在 buf 里等下一次
      let cut = buf.indexOf('\n\n')
      while (cut >= 0) {
        const block = buf.slice(0, cut)
        buf = buf.slice(cut + 2)
        cut = buf.indexOf('\n\n')
        const line = block.split('\n').find((l) => l.startsWith('data:'))
        if (!line) continue
        let f: Frame
        try { f = JSON.parse(line.slice(5).trim()) as Frame } catch { continue }
        if (f.type === 'start') {
          say('[本地引擎] 启动中…首次要载入 ComfyUI 节点代码，通常 30-60 秒（装模型更久），这一屏不算卡')
        } else if (f.type === 'node') {
          const index = Number(f.index) || 0
          const total = Number(f.total) || 0
          say(`[本地引擎] ${index}/${total} ${f.classType || ''}（节点 #${f.id || '?'}）· ${((Number(f.ms) || 0) / 1000).toFixed(1)}s`)
          // 2026-10-26 订正：node 帧是**整图级**进度（第 N/M 颗），不带 node 地发 ——
          // 提交器那侧 `p.node || selfNodeId` 会把它落到提交那颗上（整图进度单调爬升）。
          // 带上 node 就会把它写进**刚算完那颗**的读数：采样器自己那条 7/7=100% 的步进度
          // 立刻被 8/15≈53% 盖掉，用户看到的就是「跑到底又回退到一半」（实拍 09:25）。
          try { opts.onProgress?.({ value: index, max: total }) } catch { console.warn('[comfy-engine-client] 进度口坏了，这一帧丢掉') }
          try {
            opts.onEngineNode?.(String(f.id || ''), {
              index, total, classType: String(f.classType || ''), ms: Number(f.ms) || 0,
            })
          } catch { console.warn('[comfy-engine-client] 逐颗口坏了，这一帧丢掉') }
        } else if (f.type === 'begin') {
          // 「这颗开始算了」⇒ 画布把它涂成运行中（有步数就再长一条会走的条）。
          // 丢掉这一帧的后果是实测过的：一颗一分钟的节点在这一分钟里屏上没有任何反应。
          try {
            opts.onEngineBegin?.(String(f.id || ''), {
              index: Number(f.index) || 0, total: Number(f.total) || 0, classType: String(f.classType || ''),
            })
          } catch { console.warn('[comfy-engine-client] 开始帧口坏了，这一帧丢掉') }
        } else if (f.type === 'step') {
          // 采样步：挂在**正在采样的那一颗**上。这条才是「跟 ComfyUI 一样会走的进度条」——
          // node 帧只在整颗算完时跳一下，KSampler 跑的几十秒里靠它。
          const value = Number(f.value) || 0
          const max = Number(f.max) || 0
          const node = String(f.id || '')
          try { opts.onProgress?.({ value, max, node }) } catch { console.warn('[comfy-engine-client] 进度口坏了，这一帧丢掉') }
        } else if (f.type === 'beat') {
          // 后端每 15s 一帧：把"还在算"与"已经死了"分开（没这一句，界面只能靠猜）
          say(`[本地引擎] 还在算…已 ${Math.round((Number((f as { elapsedMs?: number }).elapsedMs) || 0) / 1000)}s`)
        } else if (f.type === 'done' || f.type === 'error') {
          result = toRun(f.result)
          if (f.type === 'error' && !result.error) result.error = `后端引擎判了这一轮失败（HTTP ${f.status ?? '?'}）`
        }
      }
    }
    if (result) return result
    // 流断了却没有终态帧 —— 后端进程八成中途没了（实测过：它一死，前端就永远"运行中"）
    failure = opts.signal?.aborted ? '这一轮被中断了' : '后端这一口中途断了（没收到收尾帧）—— 后端进程可能已经退出，看它的控制台'
    return { ...EMPTY, ok: false, error: failure }
  } catch (e) {
    const why = opts.signal?.aborted ? '这一轮被中断了' : `后端那一口没答上：${String((e as Error)?.message || e)}`
    return { ...EMPTY, ok: false, error: why }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}
