/**
 * comfy-submit.ts — 复刻族「像原版那样跑」的那一次提交（收成一处实现）
 * ============================================================================
 * 来由：`krea2-replica/client.ts:runKrea2ReplicaGraph` 与 `qwen21-replica/client.ts:runReplicaGraph`
 * 是同一段循环抄了两遍（只差超时档：900s / 600s，以及拒绝详情截断 800 / 600）。
 * 这一次要给节点加**采样进度条**（用户 2026-10-03：「要有跟 ComfyUI 那样的进度条显示」），
 * 而进度要开一条 ws、要在提交体里带 `client_id`（ComfyUI 按 client_id 分片进度，
 * 两处不一致就永远收不到帧 —— minimax 那条流程的注释早已写明「先开流再提交」）。
 * 这些必须在**一处**发生：两份实现里加一遍就是一处漏一处的下一个 bug。
 *
 * 「没等到」与「跑完了」是两件事，所以：
 *   · 提交被拒 ⇒ 带 ComfyUI 的原话回来（截断，但截了要说）；
 *   · `status_str === 'error'` ⇒ **不算成功**，即使 outputs 里有图 —— 那是中途预览（temp），
 *     把它当成就就是「报错却说成了」（minimax 那侧同一件事的既有判据）；
 *   · 超时 ⇒ 说「等了 N 分钟平台还没出结果（图可能仍在跑）」并如实带 promptId，
 *     不返回 `{ok:true, images:[]}` 冒充跑完。
 */
import { buildConnectionConfig } from '../../src/core-connection-config.ts'
import { restFetch } from '../net/core/net-rest.ts'
import { genComfyClientId, openComfyProgressStream, type ComfyProgressFrame } from './comfy-progress.ts'
import type { ReplicaImageRef } from './replica-submitters.ts'

const COMFY_PROXY = '/api/comfy/proxy'

export interface ComfyRunResult {
  ok: boolean
  promptId: string
  error: string
  /** 产物三元组：type 区分 output（成图）/ temp（PreviewImage 预览）—— /view 取回时要带对 */
  images: ReplicaImageRef[]
}

export interface ComfyRunOpts {
  /** 人话进度日志（每步一句；坏口不许把出图带崩） */
  onStatus?: (m: string) => void
  /**
   * 采样进度帧。`node` 是**编译图里那颗的 id** —— 而复刻族编译图的键就是画布节点 id
   * （`serializeKrea2ReplicaGraph` 里 `out[String(n.id)] = …`），所以这一句直接读得出
   * 「此刻是哪一颗在算」，不需要第二份 id 映射表。
   */
  onProgress?: (p: ComfyProgressFrame) => void
  /** 等待上限（默认 900s，与原 krea2 那条一致；qwen21 那侧沿用它自己的 600s） */
  timeoutMs?: number
  /** 轮询间隔（缺省 2000ms；测试注 0 让它立刻落定） */
  pollMs?: number
  /** 注入以便单测（缺省 restFetch —— 出网仍只走应用代理，渲染进程零直连 :8188） */
  fetchImpl?: (path: string, init?: { method?: string; body?: unknown }) => Promise<unknown>
  /** 进度流的开法（缺省开真 ws；测试注一个假口数帧数） */
  openStream?: (opts: { clientId: string; promptId?: string; onFrame: (p: ComfyProgressFrame) => void }) => () => void
  /**
   * 取消信号（2026-10-26）。此前这条等待循环**不吃 signal**：界面上按了「停止」，
   * 引擎那侧确实松了（execution-engine 的 awaitWithAbort 把 UI 放开了），可这条循环还在
   * 每 2s 打一次 /history 直到 900s —— 于是「运行卡着」的观感是真的：一个已取消的图仍在占着
   * 出图通道，下一轮点运行还要排在它后面。收 signal 之后：立刻中断 ComfyUI 那一轮并返回。
   */
  signal?: AbortSignal
  /** 心跳间隔（ms）：等待期每这么久说一句「已等待 Ns / 排在第几位」，0 = 不说（测试用） */
  heartbeatMs?: number
}

/** 把 history 里那一轮的 outputs 摊成产物三元组（两种复刻写法此前各抄了一份，同一件事）。 */
export function collectRunImages(outputs: Record<string, { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }> | undefined): ReplicaImageRef[] {
  const files: ReplicaImageRef[] = []
  for (const o of Object.values(outputs || {})) {
    for (const im of o?.images || []) {
      if (!im?.filename) continue
      files.push({ filename: String(im.filename), subfolder: String(im.subfolder || ''), type: String(im.type || 'output') })
    }
  }
  return files
}

export async function runComfyPrompt(graph: Record<string, unknown>, opts: ComfyRunOpts = {}): Promise<ComfyRunResult> {
  const cfg = buildConnectionConfig()
  const say = (m: string) => { try { opts.onStatus?.(m) } catch { console.warn('[comfy-submit] 状态口坏了，这条日志没上屏:', m) } }
  const timeoutMs = opts.timeoutMs ?? 900_000
  const pollMs = opts.pollMs ?? 2000
  const post = opts.fetchImpl || ((path: string, init?: { method?: string; body?: unknown }) => restFetch(cfg, path, init as never))
  const clientId = genComfyClientId()
  let closeStream: () => void = () => {}
  try {
    // 先开流再提交：ComfyUI 的 progress 帧不补发，晚开就把最前面几步丢了（minimax 同一条教训）。
    // 这一轮还没有 promptId，所以先用 clientId 过滤，拿到 id 后由 history 那条轮询负责终态。
    const open = opts.openStream || openComfyProgressStream
    closeStream = open({ clientId, onFrame: (p) => { try { opts.onProgress?.(p) } catch { console.warn('[comfy-submit] 进度口坏了，这一帧丢掉') } } })
    const res = await post(`${COMFY_PROXY}/prompt`, { method: 'POST', body: { prompt: graph, client_id: clientId } })
    const r = (res && typeof res === 'object' ? res : {}) as Record<string, unknown>
    const pid = String(r.prompt_id || r.promptId || '')
    if (!pid) {
      const detail = r.error ? JSON.stringify(r.error).slice(0, 800) : '没回 prompt_id'
      say(`提交被拒：${detail}`)
      return { ok: false, promptId: '', error: `ComfyUI 拒绝了这张图：${detail}`, images: [] }
    }
    say(`已提交 ${pid}，等结果…`)
    const deadline = Date.now() + timeoutMs
    const startedAt = Date.now()
    const heartbeatMs = opts.heartbeatMs ?? 15_000
    let nextBeat = heartbeatMs
    let queueChecked = false
    /** 取消：尽力中断上游那一轮（ComfyUI 无按 id 取消，/interrupt 中断的是当前执行） */
    const abortedNow = async (): Promise<ComfyRunResult> => {
      say('已取消：正在中断 ComfyUI 这一轮')
      try { await post(`${COMFY_PROXY}/interrupt`, { method: 'POST', body: { prompt_id: pid } }) } catch { console.warn('[comfy-submit] 中断请求没发出去（取消本身已经生效）') }
      return { ok: false, promptId: pid, error: '已取消（已请求中断 ComfyUI 这一轮；它那边可能还要一两秒才停）', images: [] }
    }
    while (Date.now() < deadline) {
      if (opts.signal?.aborted) return await abortedNow()
      if (pollMs > 0) await new Promise((r2) => setTimeout(r2, pollMs))
      if (opts.signal?.aborted) return await abortedNow()
      const h = (await post(`${COMFY_PROXY}/history/${pid}`)) as Record<string, unknown>
      const entry = h?.[pid] as
        | { outputs?: Record<string, { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }>; status?: { status_str?: string; completed?: boolean } }
        | undefined
      /**
       * 「没进历史」有两种，此前一律当同一种傻等（最长 900s = 15 分钟，界面上就是"卡着"）：
       *   ① 真的在排队/在载模型（马上会进历史）—— 该等，但要**说出等多久**（心跳）；
       *   ② 那一轮根本没进去（提交后 ComfyUI 重启过 / 被清队 / 打到了别的上游）—— 再等也不会来。
       * 60 秒那一刻查一次 /queue 分辨这两者：既不在 queue_running 也不在 queue_pending ⇒ 判②。
       */
      if (!entry) {
        if (!queueChecked && Date.now() - startedAt >= 60_000) {
          queueChecked = true
          try {
            const q = (await post(`${COMFY_PROXY}/queue`)) as Record<string, unknown>
            const inBucket = (b: unknown): boolean =>
              Array.isArray(b) && b.some((it) => Array.isArray(it) && String(it[1] ?? '') === pid)
            if (!inBucket(q?.queue_running) && !inBucket(q?.queue_pending)) {
              say('提交成功但它既不在队列也没进历史')
              return {
                ok: false,
                promptId: pid,
                error: `ComfyUI 收了这张图（${pid}）但 60 秒内既不在队列也不在历史里 —— `
                  + `它多半被清队/重启过，或者这次打到的上游不是它（看响应头 X-Comfy-Upstream 是哪一台）`,
                images: [],
              }
            }
          } catch { console.warn('[comfy-submit] /queue 没读到（不改判，继续等历史）') }
        }
        const waitedMs = Date.now() - startedAt
        if (heartbeatMs > 0 && waitedMs >= nextBeat) {
          nextBeat = waitedMs + heartbeatMs
          say(`已等待 ${Math.round(waitedMs / 1000)}s（还没进历史：ComfyUI 那边在排队或载模型）`)
        }
        continue
      }
      const files = collectRunImages(entry.outputs)
      if (entry.status?.status_str === 'error') {
        say(`ComfyUI 执行报错（status=error），只收到 ${files.length} 个中途产物`)
        return { ok: false, promptId: pid, error: 'ComfyUI 执行报错（history status=error）——列出的只是中途预览，不是成图', images: files }
      }
      /**
       * 第三条终态，此前被漏掉：**上游报 success，却一张产物都没交回**。
       * 2026-10-10 实测到的真形状：参照物那页 `history.status_str="success"`、`completed=true`、
       * 无任何异常，但 `outputs` 里只有两颗文本件 —— 三条输出分支被 ComfyUI 整条丢弃
       * （`comfy-launch.log`：`Failed to validate prompt for output 272 … Output will be ignored`，
       * 逐颗点名 `LoadImage 277: Invalid image file: pasted/image (23).png`，那两张输入图不在盘上），
       * 而队列状态照旧是 success。原来这里直接 `ok:true, images:[]` ⇒ 界面读成"跑完了、没东西"，
       * 引擎把它计入成功。这就是 那一族的又一格：**"没抓到问题"不等于"确认没问题"**（宪法 §1.6）。
       * 刻意**不去自己判"文件在不在"** —— 那是第二份可达性判据（会和 `mock/comfy-inputs.ts` 打架，
       * §0 硬规则 2）；这里只转述上游交回的这一维：产物数为零。
       */
      if (files.length === 0) {
        const why = entry.status?.status_str ? `（上游状态 ${entry.status.status_str}）` : ''
        say('上游没交回任何产物')
        return {
          ok: false,
          promptId: pid,
          error: `ComfyUI 跑完了${why}，但一个产物都没交回 —— 这条输出分支被它忽略了`
            + `（图里指的输入文件或模型不在它那边；原话在 隐私根/comfy-launch.log 里那句 "Output will be ignored"）`,
          images: [],
        }
      }
      say(`完成：${files.length} 张产物`)
      return { ok: true, promptId: pid, error: '', images: files }
    }
    const mins = Math.round(timeoutMs / 60000)
    return { ok: false, promptId: pid, error: `等了 ${mins} 分钟平台还没出结果（图可能仍在跑，看 ComfyUI 那边）`, images: [] }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    say(`提交失败：${msg}`)
    return { ok: false, promptId: '', error: `提交失败：${msg}（ComfyUI 没在跑？还是代理地址不对？）`, images: [] }
  } finally {
    // 流程结束（成功、报错、超时都算）一定要关：留一条开着的 ws = 下一轮可能收到上一轮的帧，
    // 界面上就是「这一颗还停在第 12/30 步」而它其实早跑完了。
    try { closeStream() } catch { console.warn('[comfy-submit] 关进度流被拒绝（连接已断，忽略）') }
  }
}
