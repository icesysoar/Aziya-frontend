/**
 * stream-liveness-policy.ts — 「这轮还活着吗」的唯一判据（P2）。
 * 旧 200 秒整轮绝对闸量的是「跑了多久」，真正要问的是「还有没有事情在发生」：合法长回合会超时、
 * 等人回答的时间被误计、真挂死也要等满 200s。本判据照 deepseek idleWatchdog：弦只在等下一个事件时上着，
 * 事件一来就重上 ⇒ 40 分钟一直吐字不超时，240 秒无事件必被抓住。
 * pause(key)：ask 不带顶（人本来没有上限），tool 带 660s（宽于 shell-tools 的 600s，只兜真挂死）。
 * 刻意零 import：前后端与 Node 流式读循环共读同一份，两处各写迟早一边松一边紧。
 */

/**
 * 后端等上游一个 chunk 的空隙上限。
 * 取 180s 的凭据：本仓实测本地模型冷加载 20–40s、最长 2 分钟
 * （`App.vue` 那段 90s→200s 的调参历史与 `engine-network.ts:107-108` 都记着这件事）。
 */
export const UPSTREAM_IDLE_MS = 180_000

/**
 * 前端一整轮「没有任何事情发生」的上限。
 * **必须严格大于 UPSTREAM_IDLE_MS**：后端先超时才能带着真原因（哪个上游、几秒）回来，
 * 前端抢在前头只会把「上游挂了」改写成一句谁也看不懂的「本轮已中止」——
 * 那是拿兜底盖掉诊断，与 platform-08-2 修掉的那条同族。这条不等式由锁钉住。
 */
export const FRONTEND_TURN_IDLE_MS = 240_000

/** 一件在飞的工具能占住「本轮」多久。宽于 `shell-tools` 的 600s 上限，见文件头注。 */
export const TOOL_INFLIGHT_CEILING_MS = 660_000

/**
 * SSE 静默期心跳间隔（P3）。
 *
 * 为什么要有它：`routes-llm.ts` 那行 `'Connection': 'keep-alive'` 此前只是一句**声明** ——
 * `sseWrite` 只在上游吐出数据时才写，于是「模型在想」与「工具在跑」那段时间这条连接
 * 一个字节都不发，中间层与浏览器自己的空闲超时就可能把它掐掉，用户看到的是
 * 「话说到一半没了」。参照物那侧靠 WS 2s ping（`gateway/src/index.ts:137`）。
 *
 * 取 15s：明显短于任何现实的空闲超时，又不至于让日志与包量成为负担。
 * 必须**远小于**两个空闲阈值 —— 心跳是「我还活着」，不是「别检查我」。
 */
export const SSE_HEARTBEAT_MS = 15_000

export interface IdleDeadline {
  /** 有事发生了：重新上弦（已停或仍在暂停中则什么都不做） */
  touch(): void
  /**
   * 挂起空闲计时。`maxMs` 给出时是一次**有顶的**暂停（到 `maxMs` 仍没解除就判触发）；
   * 不给就是无上限暂停（等人的事）。同一个 key 重复 pause 只认第一次，
   * 免得一处早退漏了 resume 就让别的调用点替它续命。
   */
  pause(key: string, maxMs?: number): void
  /** 解除挂起：最后一个 key 解除时重新上一整根弦（挂起期间的时间不计入） */
  resume(key: string): void
  /** 收尾：撤弦并停用，之后的 touch/pause 都是空操作 */
  stop(): void
  /** 是否已经因为空闲触发过（区分「用户点的停止」与「它自己不行了」） */
  readonly tripped: boolean
  /** 当前是否处于挂起中（调试与锁用，不参与任何判定） */
  readonly paused: boolean
}

export interface IdleDeadlineOpts {
  idleMs: number
  /** 到点回调。只会被调一次（触发即停）。 */
  onTrip: () => void
}

/**
 * 一次「带空闲上限」的流读取 —— 全仓**唯一**一份实现（§0 硬规则 2）。
 *
 * 用法：把 `await reader.read()` 换成 `await readWithIdle(reader, UPSTREAM_IDLE_MS, '名字')`。
 * 每调一次就是重新上一根新弦，于是循环天然变成「每块数据重新计时」而不是
 * 「整条流一个总闸」—— 这正是本仓原来搞反的地方：
 * `llm-runtime.ts` 的流式上游挂一个一次性 120s `abort()`，合法长流被自己的后端掐死；
 * 而工具循环那条 `streamLlmWithTools` 一个定时器都没有，上游挂起就永远挂着。
 * 两条路现在共读这一处，方向一致。
 *
 * 到点抛的是 `name = 'TimeoutError'`，**不是** AbortError ——
 * platform-08-2 已经立过「超时 ≠ 用户中止」，两件事的下一步动作相反。
 *
 * 计时器输了之后底层那次 `read()` 仍可能晚点落定：它的 then/catch 都指向一个
 * 已经 settle 的 promise，因此是空操作，不会产生未处理的 rejection。
 */
export async function readWithIdle<T>(
  reader: { read(): Promise<IteratorResult<T, any>> },
  idleMs: number,
  label = 'stream',
): Promise<IteratorResult<T, any>> {
  if (!Number.isFinite(idleMs) || idleMs <= 0) {
    throw new Error(`readWithIdle: idleMs 必须是正数毫秒，收到 ${String(idleMs)}`)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<IteratorResult<T, any>>((resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error(`上游 ${Math.round(idleMs / 1000)}s 没有再吐出任何数据（${label}）`)
        err.name = 'TimeoutError'
        reject(err)
      }, idleMs)
      reader.read().then(resolve, reject)
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * 造一把空闲看门狗。
 *
 * 非法的 `idleMs` 当场抛，**不当成「不设限」**：一个拼错的常数把保护静默关掉，
 * 比没有保护更糟 —— 没人会去查一条从来不喊的闸（§1.6）。
 */
export function createIdleDeadline(opts: IdleDeadlineOpts): IdleDeadline {
  const idleMs = opts.idleMs
  if (!Number.isFinite(idleMs) || idleMs <= 0) {
    throw new Error(`createIdleDeadline: idleMs 必须是正数毫秒，收到 ${String(idleMs)}`)
  }
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let tripped = false
  /**
   * key → 这次挂起的**绝对到期时刻**（null = 无上限）。
   * 存到期时刻而不是存时长：否则一段无上限挂起（等人）会把有顶挂起（在飞工具）的
   * 钟整个冻住 —— 解除之后那个顶又从头数一遍，等于「有顶」悄悄退化成「无顶」。
   * 顶的意义正是「工具自己既不返回也不超时时，最终仍然有人管」。
   */
  const pauses = new Map<string, number | null>()

  const disarm = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  /** 下一次该在多久之后喊：挂起中取各顶的最小剩余（无上限则不喊），否则 idleMs */
  const nextDelay = (): number | null => {
    if (pauses.size === 0) return idleMs
    const now = Date.now()
    let min: number | null = null
    for (const expiresAt of pauses.values()) {
      if (expiresAt === null) return null // 有一个无上限挂起 ⇒ 这段时间就是不喊
      const left = expiresAt - now
      if (min === null || left < min) min = left
    }
    return min
  }
  const arm = () => {
    disarm()
    if (stopped || tripped) return
    const delay = nextDelay()
    if (delay === null) return
    // 剩余时间已经为负（顶在挂起期间就过了，只是被无上限那次压着没喊）⇒ 立刻补喊，
    // 不能把负数交给 setTimeout（那等于一次不喊）
    timer = setTimeout(() => {
      timer = null
      if (stopped || tripped) return
      tripped = true
      opts.onTrip()
    }, Math.max(0, delay))
  }

  return {
    /**
     * 有事发生。挂起期间**不重新上弦** —— 否则一次 touch 就把在飞工具的顶往后推一次，
     * 那条「有顶的暂停」就退化成无顶暂停，正是这里要避免的那一手。
     */
    touch: () => { if (!stopped && !tripped && pauses.size === 0) arm() },
    pause: (key: string, maxMs?: number) => {
      if (stopped || tripped) return
      if (!pauses.has(key)) {
        pauses.set(key, typeof maxMs === 'number' ? Date.now() + maxMs : null)
      }
      arm()
    },
    resume: (key: string) => {
      if (!pauses.delete(key)) return
      arm()
    },
    stop: () => {
      stopped = true
      disarm()
      pauses.clear()
    },
    get tripped() { return tripped },
    get paused() { return pauses.size > 0 },
  }
}
