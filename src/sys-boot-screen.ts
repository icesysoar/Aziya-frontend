/**
 * boot-screen.ts — 启动画面（index.html 里的 `#app-loading`）的唯一驱动口
 * ============================================================================
 * 为什么要有这个文件：启动画面住 index.html（JS 还没跑就得有东西可看），但「现在走到
 * 哪一步」只有主模块知道 —— 水合设置、装载工作流目录、恢复界面状态，每一步都是真的在做事。
 * 于是把「写启动画面」收成两个函数，谁在主链上谁报一声，而不是让画面自己扫一条假进度条。
 *
 * 三条规矩：
 *  ① **进度是真的**。`done / total` 是**已完成的步数**，不是按时间猜的百分比；副标题写的是
 *     当下正在做的那一步。没步数可报时宁可停在原地（`--oa-boot-progress` 不动），也不做
 *     来回扫的假光条 —— 假进度在「其实卡住了」的时候最伤信任（宪法 §1.6 同口径）。
 *     2026-10-21 起那行小字的秒数与条数也全是主链现报的实测值（用户：「加载数据都是假的」）。
 *  ② **交接是淡出，不是硬切**。骨架已移出 `#app`（见 index.html body 注释），Vue 挂载不会
 *     顺手把它擦掉，所以由 finishBoot() 在真实启动完成后淡出再摘除；不设固定最短可见时长
 *     （2026-12-24 用户裁定「加载不能是等时间到了才过，要等真正跑完之后结束」）——
 *     跑完即交棒，唯一等待是 0.34s 淡出过渡本身。
 *  ③ **不依赖 Vue / Pinia**。本模块在 createApp 之前就要能用（那时什么 store 都还没建）。
 *     元素不在（jsdom、单测、故障面板已接管）就整体 no-op，绝不抛错 —— 启动链上的任何
 *     一个抛错都会被 index.html 的看门狗记成一次启动失败。
 */

import { isWarmStarted, markWarmStarted } from './dev-mode.ts'
/** 契约：id 与三个类名都在 index.html 里，改名即断（那边 head 注释 ③ 有登记） */
const SPLASH_ID = 'app-loading'
const SUB_SELECTOR = '.oa-splash-sub'
const META_SELECTOR = '.oa-splash-meta'

/**
 * 暖启动（开发态整页 reload 时**不重播**品牌开场）—— 判据在 src/lib/dev-mode.ts：
 * 键名真值源是 index.html 的 `<meta name="oa-boot-warm-key">`，启动画面与那边头内联脚本同读它。
 */

/** 淡出过渡时长，与 index.html 里 #app-loading 的 transition 同值（那边改这里要跟着改） */
const FADE_MS = 340

/** 读数行刷新间隔：秒数要动，但不能每帧都写 DOM（启动期主线程正忙） */
const META_TICK_MS = 200

/** navigation start（毫秒）。只用于显示「已用 Xs」真实读数，不参与交接时机 */
const startedAt: number =
  typeof performance !== 'undefined' && performance.timeOrigin ? performance.timeOrigin : Date.now()

/** 画面上这一轮的真实状态（只被 bootStage / finishBoot 写） */
let stepDone = 0
let stepTotal = 0
let stepFacts = ''
let ticker: number | null = null

/** 启动画面当前是否还挂在屏上（供测试与调用方判断，不参与决策） */
export function bootScreenVisible(): boolean {
  return !!document.getElementById(SPLASH_ID)
}

/**
 * 暖启动：这一窗已经启动过一次（开发态整页 reload）⇒ 品牌开场**不重播**。
 *
 * 用户 2026-10-30：「优化下修改代码会自动刷新相当是重启一样的」——「像重启」的一半
 * 就是这 520ms + 340ms 的品牌开场重播；另一半是未保存改动随页面一起消失
 * （那一半在 composables/use-workflow-tabs.ts 的会话快照里处理）。
 *
 * index.html 的头内联脚本已按同一个键把画面**藏起来**了（防首帧闪一下），
 * 这里只负责把它**摘掉**（别留一个隐形元素在 DOM 里占位）。
 */
if (isWarmStarted()) {
  try { document.getElementById(SPLASH_ID)?.remove() } catch { /* 没有就算了 */ }
}

function paintMeta(): void {
  const el = document.getElementById(SPLASH_ID)
  if (!el) return
  const meta = el.querySelector(META_SELECTOR)
  if (!meta) return
  const secs = ((Date.now() - startedAt) / 1000).toFixed(1)
  const pos = stepTotal ? `第 ${Math.min(stepDone + 1, stepTotal)} / ${stepTotal} 步 · ` : ''
  meta.textContent = `${pos}已用 ${secs}s${stepFacts ? ` · ${stepFacts}` : ''}`
  // 给 index.html 那道启动门看的**活性读数**：只要步号在往前走，应用就是「慢但在动」，
  // readyState 已 complete 之后把这段进展判成"没渲染出来"，连烧三次 → 永远起不来）。
  // 刻意用不被 min() 截断的 `stepDone + 1`：截断后最后一步会永远相同，门就再也读不到进展。
  el.setAttribute('data-boot-step', String(stepDone + 1))
}

function ensureTicker(): void {
  if (ticker !== null || typeof window === 'undefined') return
  ticker = window.setInterval(paintMeta, META_TICK_MS)
}

function stopTicker(): void {
  if (ticker === null) return
  window.clearInterval(ticker)
  ticker = null
}

/**
 * 报一个启动阶段。
 * @param label 给用户看的一句话（「装载能力包…」这种，不要写「init done」）
 * @param done  已完成几步（0 起）
 * @param total 一共几步
 * @param facts 已经**量到**的真实条数（「设置 32 项 · 标签页 3 个」），没量到就留空
 */
export function bootStage(label: string, done: number, total: number, facts = ''): void {
  const el = document.getElementById(SPLASH_ID)
  if (!el) return
  stepTotal = Math.max(0, Math.round(total))
  stepDone = Math.max(0, Math.min(stepTotal, Math.round(done)))
  if (facts) stepFacts = facts
  const pct = stepTotal ? Math.round((stepDone / stepTotal) * 100) : 0
  el.style.setProperty('--oa-boot-progress', `${pct}%`)
  const pctEl = el.querySelector('.oa-splash-pct')
  if (pctEl) pctEl.textContent = `${pct}%`
  if (label) {
    const sub = el.querySelector(SUB_SELECTOR)
    // 看门狗重试时那格写的是故障实话，不许被阶段文案盖掉；慢启动只加提示行，具体阶段文案照常更新
    if (sub && !el.classList.contains('is-retrying')) sub.textContent = label
  }
  paintMeta()
  ensureTicker()
  // 排障/实测用：一次启动里每一步的真实时刻与读数，挂在 window 上（不参与任何决策）
  try {
    const w = window as unknown as { __oaBootTrail?: Array<Record<string, unknown>> }
    ;(w.__oaBootTrail ||= []).push({ label, done: stepDone, total: stepTotal, facts: stepFacts, at: Math.round(Date.now() - startedAt) })
  } catch {
    /* 极端环境（无 window）：不需要读数 */
  }
}

/**
 * 启动完成：真实启动链跑完（Vue 已挂载）即推到 100% 并立刻淡出摘除，
 * 不再等固定最短可见时长（2026-12-24 用户裁定「等真正跑完之后结束，自然跳到项目里」）。
 * 幂等 —— 重复调用只生效一次（热更新、重复挂载都不会让画面闪两下）。
 * @param facts 收尾时补上的最后一段真实读数（例如能力包只数）
 */
export function finishBoot(facts = ''): void {
  const el = document.getElementById(SPLASH_ID)
  if (!el || el.dataset.oaBootDone === '1') return
  el.dataset.oaBootDone = '1'
  if (facts) stepFacts = facts
  stepDone = stepTotal || 1
  el.style.setProperty('--oa-boot-progress', '100%')
  paintMeta()
  stopTicker()
  el.setAttribute('aria-busy', 'false')

  // 主进程以 Houdini 小窗（460×260）启动；主链真跑完了才扩回正常窗（1180×800）。
  // 报错面板走同一条 IPC，避免小窗把报错裁掉；非 Electron 环境直接 no-op。
  try {
    const electron = (window as unknown as { electron?: { bootFinish?: () => unknown } }).electron
    electron?.bootFinish?.()
  } catch { /* 非 Electron 忽略 */ }

  // 记住「这一窗启动过了」⇒ 下一次整页 reload 不重播品牌开场。
  // ⚠ 只在开发态写：生产档每次启动都要播开场，而 sessionStorage 跨启动存活。
  markWarmStarted()
  // 故障面板/看门狗可能已经把它摘了（它们先到就先赢，这里不抢）
  if (!el.isConnected) return
  el.classList.add('is-done')
  let removed = false
  const drop = (): void => {
    if (removed) return
    removed = true
    el.remove()
  }
  el.addEventListener('transitionend', drop, { once: true })
  // 兜底：过渡被禁用（prefers-reduced-motion）、窗口在后台被节流、或 transitionend 没来
  window.setTimeout(drop, FADE_MS + 260)
}
