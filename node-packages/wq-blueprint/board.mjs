// wq-blueprint —— 应用态 Board（contract-2 前端）
//
// 复原自原版 `src/node-packages/wq-blueprint/boards/WqBoard.vue`（2718 行）。
// 原版依赖 8 个宿主模块（workflow-engine/widgets.ts、stores/ui-store.ts、execution-engine.ts、
// workflow-storage.ts、execution-status.ts、Logger.ts、composables/use-on-screen.ts、config.ts）
// 与 `@vue-flow/core`；contract-2 的 R2 明文禁止包引用宿主源码 ⇒ 那些能力在本文件内自包含实现：
//
//   原版依赖                    → 本包内实现
//   ──────────────────────────    ───────────────────────────────────────────
//   ui.executionResults          → /api/board-snapshots（宿主后端已提供该端点）
//   ui.setPageResults            → shell_run（壳开放的自动化命令，targetIds=本节点及上游）
//   executeGraph（整链）          → shell_run（无 targetIds = 整张图）
//   useWqBoard().writeBack       → shell_node_update + shell_save
//   useBoardVisible / useVisiblePoll → 页面级可见性判断 + 本包内轮询器
//   useUiStore()                 → 不需要（快照即真相源）
//   AnTextarea/AnSelect/AnNumberStepper/AnSearch/AnTextInput → 包内自绘件（ctx.h）
//   getHttpBase/authHeaders      → context.backendUrl + 包内 token 头
//
// props 形状：壳的 usage block 通道实际传 `{block, isRunning, onNodeEvent, onStop}`，
// 其中 block = {id, nodeId, blockType, nodeType, title, widgetValues}（**没有 outputs**）。
// 故本组件以 block.widgetValues 为参数真相源、以快照端点为 outputs 真相源。

import { BOARD_CSS as BASE_BOARD_CSS } from './nodes/alphas-db/lib/vendor/board-style.mjs'
import { createKbBaseBoard } from './kb-base-board.mjs'
import { applyOrder as applyColOrder, moveColumn as moveCol } from './nodes/alphas-db/lib/kb-col-order.mjs'
import { WQ_BOARD_CONFIGS } from './shared/wq-config.js'
import { screenForQueue } from './shared/expr-gate.js'
import { readMostRecentWqState, createEmptyWqState } from './shared/state.js'
import { resolveWqSidecarBase } from './lib/adapters/config.js'

// ── 壳接口 ───────────────────────────────────────────────────────────────

function invoke(command, args = {}) {
  const api = globalThis.__aziyaAutomation
  if (!api || typeof api.invoke !== 'function') return Promise.resolve(null)
  return Promise.resolve(api.invoke(command, args))
}

let HTTP_BASE = ''
export function setBoardHttpBase(u) {
  if (typeof u === 'string') HTTP_BASE = u
}

function authHeaders() {
  const h = { 'Content-Type': 'application/json' }
  // 新壳的令牌在 __ICESY_CONFIG__（旧壳的 __AZIYA_TOKEN__/__aziyaToken 已不存在）；
  // 读错全局 ⇒ Authorization 恒空 ⇒ 壳基址的 board-snapshots/ui-state 全 401（2026-12-04 实测）。
  const cfg = globalThis.__ICESY_CONFIG__ || {}
  const t = cfg.token || globalThis.__AZIYA_TOKEN__ || globalThis.__aziyaToken || ''
  if (t) h.Authorization = `Bearer ${t}`
  return h
}

// ── 统一日志桥（WQ 一切日志的唯一出口，样式/去重/落盘全由壳日志系统承担）──────────
// 优先壳正门 __alphaAddExecutionLog（壳暴露后本窗抽屉实时可见，见 SHELL_FIX_RECOMMENDATION.md 缺陷四）；
// 未暴露时兜底 logCenter.append（跨窗与重启回放可见；本窗实时显示取决于壳广播策略）。
// ── 落盘兜底（绕开壳 zp() 的断懒加载：ui-*.log 自 11-28 起零引擎条目，见 SHELL_FIX_RECOMMENDATION.md 建议四）──
// 形状与壳 zp() 逐字一致：POST /api/logs/ui，{page,entries:[{ts,level,type,nodeId,message,count,merged}]}；
// 后端 appendUiLog 用服务端时间戳落盘。攒 8 条或 800ms flush；基址/token 缺失（冒烟环境）静默跳过。
// 防双写语义：正门命中时不走这里（addExecutionLog 本身会触发壳 zp 落盘——壳修复四落地后单一路径）；
// 正门缺失时才走 ⇒ 现状（zp 断 + 正门缺）下这里是 WQ 板面日志唯一的落盘通道。
let wqSinkBuf = []
let wqSinkTimer = null
function wqSinkFlush() {
  const batch = wqSinkBuf
  wqSinkBuf = []
  if (wqSinkTimer) { clearTimeout(wqSinkTimer); wqSinkTimer = null }
  if (!batch.length) return
  const base = (globalThis.__ICESY_CONFIG__ && globalThis.__ICESY_CONFIG__.httpBase) || ''
  if (!base) return
  void fetch(base + '/api/logs/ui', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ page: 'wq', entries: batch }),
  }).catch(() => { /* 落盘失败不影响内存/广播链路 */ })
}
function wqSinkQueue(item) {
  wqSinkBuf.push({
    ts: Date.now(),
    level: item.level || 'info',
    type: item.type ?? null,
    nodeId: item.nodeId ?? null,
    message: item.message ?? '',
    count: 1,
    merged: false,
  })
  if (wqSinkBuf.length >= 8) { wqSinkFlush(); return }
  wqSinkTimer = wqSinkTimer || setTimeout(wqSinkFlush, 800)
}

function wqLog(entry) {
  const item = {
    ts: entry.ts || new Date().toISOString(),
    nodeId: entry.nodeId ?? null,
    type: entry.type ?? null,
    level: entry.level || 'info',
    message: String(entry.message ?? ''),
  }
  const gate = globalThis.__alphaAddExecutionLog
  if (typeof gate === 'function') { try { gate(item); return } catch { /* 正门异常走兜底 */ } }
  try { globalThis.electron?.logCenter?.append?.(item) } catch { /* 无 electron 宿主（冒烟环境）跳过 */ }
  wqSinkQueue(item)
}

function wqLogLevelOf(text) {
  const s = String(text ?? '')
  // 设计内行为/正常汇报先白名单降级（误判实例：「剔除失败族 1 个」→error、「幂等跳过」→warn）
  if (/剔除失败族|幂等跳过|未判死|如实沿用|直通|秒回|延续上轮|缓存快照/.test(s)) return 'info'
  if (/失败|错误|error|Error|HTTP \d{3}|异常|超时|不可达/.test(s)) return 'error'
  if (/警告|warn|跳过|无法|未取到|重试/.test(s)) return 'warn'
  return 'info'
}

function wqLogLine(nodeId, type, line) {
  const msg = String(line ?? '').trim()
  if (!msg) return
  wqLog({ nodeId, type, level: wqLogLevelOf(msg), message: msg })
}

// 执行器日志出口（index.mjs 的 execute 包装器用）：引擎 ctx.log 在（canvas/板面两条运行路径都接了
// onNodeLog → 统一日志）就信任壳链路；引擎口缺失（裸调/异形宿主）才走桥兜底，避免同一行 count×2。
/** 引擎日志的落盘补充（仅壳未修时）：引擎 ctx.log → 抽屉 ✓，但 zp 断 ⇒ 文件 ✗。
 *  壳正门 __alphaAddExecutionLog 暴露 = 壳已修 = zp 健康 ⇒ 本函数 no-op（防双写）。
 *  index.mjs 的 wqExecutorLog 引擎口命中分支调用；板面桥日志走 wqLog 自带 sink，不经这里。 */
export function wqSinkLine(nodeId, type, message) {
  if (typeof globalThis.__alphaAddExecutionLog === 'function') return
  const msg = String(message ?? '').trim()
  if (!msg) return
  wqSinkQueue({ nodeId, type, level: wqLogLevelOf(msg), message: msg })
}

export function wqExecutorLog(context, type) {
  const nodeId = (context && context.nodeId) || null
  const hasEngine = !!(context && typeof context.log === 'function')
  return (line) => {
    const msg = String(line ?? '').trim()
    if (!msg) return
    if (hasEngine) {
      try { context.log(msg) } catch { wqLogLine(nodeId, type, msg); return }
      wqSinkLine(nodeId, type, msg) // 抽屉已由 onNodeLog 覆盖；这里只补文件缺口（壳未修时）
    }
    else wqLogLine(nodeId, type, msg)
  }
}

// WQ sidecar（server.mjs 随壳拉起，承接原版 /api/wq/* 与 /api/run/wq/* 面）。
// 壳后端只有 /api/board-snapshots / /api/ui-state 等 WQ 无关路由 —— 板上的 WQ 实况
// 一律分流到 sidecar，快照口留在壳基址。
// T05：基址不再硬编码 —— resolveWqSidecarBase()（__WQ_SIDECAR_BASE__ 可注入，缺省 8210）
function baseFor(path) {
  return /^\/api\/(wq|run\/wq)\b/.test(path) ? resolveWqSidecarBase() : HTTP_BASE
}

// GET 节流（2026-12-07）：同 URL 3s 内共享同一 Promise —— 15 块应用态面板各自轮询同一端点时
// 实测把壳后端日志顶到 242MB/天；全部是重复读，合并无副作用（POST 写操作不节流）。
const _getCache = new Map()
async function apiGet(path) {
  const hit = _getCache.get(path)
  if (hit && Date.now() - hit.at < 3000) return hit.p
  const p = (async () => {
    const r = await fetch(baseFor(path) + path, { headers: authHeaders(), cache: 'no-store' })
    const j = await r.json().catch(() => null)
    return { status: r.status, ok: r.ok, body: j }
  })()
  _getCache.set(path, { at: Date.now(), p })
  p.finally(() => { const cur = _getCache.get(path); if (cur && cur.p === p && Date.now() - cur.at >= 3000) _getCache.delete(path) })
  return p
}

async function apiPost(path, body) {
  const r = await fetch(baseFor(path) + path, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body || {}),
  })
  const j = await r.json().catch(() => null)
  return { status: r.status, ok: r.ok, body: j }
}

// ── 轮询器（原 use-wq-polling.ts：句柄统一卸载清理）─────────────────────

// ── 模块级数据缓存（跨重挂兜底）─────────────────────────────────────────
// 壳 AppDock 在窗口缩放时用 dockview fromJSON 重建布局 → 面板全部卸载重挂，
// 重挂瞬间组件 data 是全新的空状态 → 肉眼可见的"消失又出现"。
// 把已水合的数据放在模块级 Map（模块不会被重建），重挂时 created 里直接回填，闪空不可见。
// 壳侧根治（改用增量布局 API，不 fromJSON）已另立报告给节点壳程序员。
const SNAPSHOT_MEM = new Map() // nodeId -> { outputs, savedAt }
// 拉取日志转发游标（nodeId -> 尾行）：**模块级** —— 板重挂载（切页签往返）重建实例后仍保留，
// 否则重挂载首轮 refreshPullStatus 会全量回放同一批日志（2026-12-05 实测连发两遍）。
const PULL_LOG_LASTLINE = new Map()
// 快照读写失败告警去重（nodeId Set）：同样模块级 —— 重挂载不该把同一故障再告一遍。
const SNAPSHOT_WARNED = new Set()
const DBROWS_MEM = new Map()   // nodeId -> { rows, total, viewCounts }

function createPoll(every, run, immediate) {
  let timer = null
  let running = false
  const api = {
    get isRunning() { return running },
    start() {
      if (running) return
      running = true
      timer = setInterval(() => { try { void run() } catch { /* 轮询失败不炸板 */ } }, every)
    },
    stop() {
      running = false
      if (timer) { clearInterval(timer); timer = null }
    },
    restart() { api.stop(); api.start() },
  }
  if (immediate) api.start()
  return api
}

// ── 样式（原 WqBoard.vue <style scoped>，逐条搬；消费 --an-* 双主题 token）──

const CSS = `
.wq-board{display:flex;flex-direction:column;gap:var(--an-space-15);font-size:var(--an-text-base);min-height:100%;height:100%;overflow:hidden;container-type:inline-size;container-name:wq-board;color:var(--an-foreground)}
.wq-board *{box-sizing:border-box}
.wq-board.is-collapsed > :not(.wq-board__collapsed-bar){display:none}
.wq-board__collapsed-bar{display:flex;align-items:center;gap:var(--an-space-15);width:100%;padding:var(--an-space-1) var(--an-space-2);border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-sm);background:var(--an-bg-soft);color:var(--an-foreground);font-size:var(--an-text-sm);text-align:left;cursor:pointer}
.wq-board__collapsed-bar:hover{background:var(--an-bg-soft)}
.wq-board__collapsed-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wq-board__collapsed-arrow{font-size:var(--an-text-xs);opacity:.65;flex:none}
.wq-board__collapse-btn{border:none;background:none;color:var(--an-muted);font-size:var(--an-text-xs);padding:0;cursor:pointer;text-decoration:underline dotted}
.wq-board__status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--an-space-15) var(--an-space-2);padding:var(--an-space-1) var(--an-space-2);background:var(--an-bg-soft);border-radius:var(--an-radius-sm);flex-shrink:0}
.wq-board__pfield{display:inline-flex;align-items:center;gap:var(--an-space-1)}
.wq-board__plabel{font-size:var(--an-text-xs);color:var(--an-text-dim);white-space:nowrap}
.wq-board__paramrow{display:flex;flex-direction:column;gap:var(--an-space-15);padding:var(--an-space-15) var(--an-space-2);background:var(--an-bg-soft);border-radius:var(--an-radius-sm);flex-shrink:0}
.wq-board__spacer{flex:1}
.wq-board__badge{padding:0 var(--an-space-15);border-radius:var(--an-radius-pill);font-size:var(--an-text-xs)}
.wq-board__badge.is-idle{background:var(--an-hover);color:var(--an-muted-foreground)}
.wq-board__badge.is-running{background:var(--an-warning-tint);color:var(--an-warning)}
.wq-board__badge.is-done{background:var(--an-success-tint);color:var(--an-success)}
.wq-board__state{color:var(--an-muted-foreground);font-size:var(--an-text-xs)}
.wq-board__state.is-pass{color:var(--an-success)}
.wq-board__state.is-fail{color:var(--an-danger-fg)}
.wq-board__state.is-stale{color:var(--an-warning)}
.wq-board__stat{display:inline-flex;align-items:center;gap:var(--an-space-1);padding:0.0625rem var(--an-space-2);border-radius:var(--an-radius-pill);background:var(--an-bg-soft);color:var(--an-muted-foreground);font-size:var(--an-text-xs);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.wq-board__stat.is-ok{background:var(--an-success-tint);color:var(--an-success)}
.wq-board__stat.is-info{background:var(--an-primary-tint);color:var(--an-primary)}
.wq-board__stat.is-warn{background:var(--an-warning-tint);color:var(--an-warning)}
.wq-board__btn{flex-shrink:0;padding:var(--an-space-1) var(--an-space-2);border:0.0625rem solid var(--an-primary);border-radius:var(--an-radius-sm);background:var(--an-primary);color:var(--an-primary-foreground);font-size:var(--an-text-xs);cursor:pointer;line-height:1.35;font-family:inherit}
.wq-board__btn--all{background:var(--an-card);color:var(--an-primary)}
.wq-board__btn--sm{padding:0.0625rem var(--an-space-2)}
.wq-board__btn:disabled{opacity:.5;cursor:not-allowed}
.wq-board__btn.is-on{background:var(--an-success-tint);border-color:var(--an-success);color:var(--an-success)}
.wq-board__btn.is-open{background:var(--an-card);color:var(--an-primary)}
.wq-board__caret{margin-left:var(--an-space-1);font-size:var(--an-text-xs);opacity:.75}
.wq-board__cols{display:flex;flex-direction:column;gap:var(--an-space-15);flex:1;min-height:0;overflow:hidden}
.wq-board__params{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;gap:var(--an-space-15) var(--an-space-2);flex-shrink:0;padding:var(--an-space-15) var(--an-space-2);border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-md);background:var(--an-surface)}
.wq-board__params-head{display:flex;align-items:center;gap:var(--an-space-1);font-size:var(--an-text-xs);letter-spacing:.06em;color:var(--an-muted-foreground)}
.wq-board__params-title{text-transform:uppercase}
.wq-board__params-count{min-width:var(--an-space-4);padding:0 var(--an-space-1);border-radius:var(--an-radius-pill);background:var(--an-primary-tint);color:var(--an-primary);font-variant-numeric:tabular-nums;text-align:center}
.wq-board__field{display:flex;align-items:center;gap:var(--an-space-15);min-width:0;padding-left:var(--an-space-1);border-left:var(--an-space-0) solid transparent;border-radius:var(--an-radius-sm);transition:border-color .12s ease}
.wq-board__field:hover,.wq-board__field:focus-within{border-left-color:var(--an-type-param)}
.wq-board__field--block{flex:1 1 100%;align-items:flex-start;gap:var(--an-space-1)}
.wq-board__label{font-size:var(--an-text-xs);color:var(--an-muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:5.75rem;line-height:1.4}
.wq-board__ta{width:100%;font-family:var(--font-family-mono,monospace)}
.wq-board__text{width:8.125rem}
.wq-board__sel{flex:0 0 auto;min-width:0}
.wq-board__main{flex:1;display:flex;flex-direction:column;gap:var(--an-space-2);min-width:0;min-height:0;overflow-y:auto;overflow-x:auto;overflow-wrap:normal}
.wq-board__cards{display:flex;flex-wrap:wrap;gap:var(--an-space-2);flex-shrink:0}
.wq-board__card{border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-sm);padding:var(--an-space-15) var(--an-space-2);background:var(--an-surface);display:flex;flex-direction:column;gap:var(--an-space-0)}
.wq-board__card strong{font-size:var(--an-text-xs);color:var(--an-muted-foreground);font-weight:500}
.wq-board__num{display:inline-block;min-width:var(--an-space-4);padding:0 var(--an-space-1);border-radius:var(--an-radius-pill);background:var(--an-primary-tint);color:var(--an-primary);font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs);font-weight:600;text-align:center;line-height:var(--an-space-4);font-variant-numeric:tabular-nums}
.wq-board__num.is-raw{background:var(--an-bg-soft);color:var(--an-muted-foreground)}
.wq-board__paths{display:flex;gap:var(--an-space-15);flex-wrap:wrap}
.wq-board__path{padding:var(--an-space-0) var(--an-space-2);border-radius:var(--an-radius-sm);border:0.0625rem solid var(--an-border);color:var(--an-muted-foreground);font-size:var(--an-text-xs)}
.wq-board__path.is-on{border-color:var(--an-success);background:var(--an-success-tint);color:var(--an-success);font-weight:600}
.wq-board__row{display:flex;justify-content:space-between;gap:var(--an-space-15);padding:var(--an-space-1) var(--an-space-15);border-bottom:0.0625rem solid var(--an-border);font-size:var(--an-text-sm)}
.wq-board__row.is-pass{color:var(--an-success)}
.wq-board__row.is-fail{color:var(--an-danger-fg)}
.wq-board__mini{font-size:var(--an-text-sm);padding:var(--an-space-0) 0}
.wq-board__lanes{display:flex;gap:var(--an-space-2)}
.wq-board__lane{flex:1;border-radius:var(--an-radius-sm);padding:var(--an-space-2);border:0.0625rem solid var(--an-border);font-size:var(--an-text-sm);min-width:0}
.wq-board__lane.is-sub{background:var(--an-success-tint)}
.wq-board__lane.is-pro{background:var(--an-warning-tint)}
.wq-board__lane.is-rej{background:var(--an-danger-bg)}
.wq-board__table{width:100%;border-collapse:collapse;font-size:var(--an-text-sm)}
.wq-board__table th,.wq-board__table td{border:0.0625rem solid var(--an-border);padding:var(--an-space-1) var(--an-space-2);text-align:left}
.wq-board__th{cursor:pointer;user-select:none;font-size:var(--an-text-xs);padding:var(--an-space-1) var(--an-space-2);white-space:nowrap}
.wq-board__th:hover{background:var(--an-hover)}
.wq-board__expr{max-width:21.25rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs)}
.wq-board__code{font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs)}
.wq-board__empty{color:var(--an-muted-foreground);padding:var(--an-space-3) var(--an-space-2);text-align:center;font-size:var(--an-text-sm)}
.wq-board__muted{color:var(--an-muted-foreground);font-size:var(--an-text-xs)}
.wq-board__details{margin:var(--an-space-0) 0}
.wq-board__details>summary{cursor:pointer;font-size:var(--an-text-xs);color:var(--an-muted-foreground);padding:var(--an-space-0) 0;user-select:none}
.wq-board__details>summary:hover{color:var(--an-primary)}
.wq-board__pager{display:flex;align-items:center;justify-content:center;gap:var(--an-space-2);padding:var(--an-space-1) 0;flex-shrink:0;flex-wrap:wrap}
.wq-board__pager-input{width:3.625rem;flex-shrink:0}
.wq-board__filters{display:flex;gap:var(--an-space-15);align-items:center;margin-bottom:var(--an-space-0);flex-shrink:0;flex-wrap:wrap}
.wq-board__toolbar{display:flex;gap:var(--an-space-2);align-items:center;flex-wrap:wrap}
.wq-board__scanlog{margin:0;font-size:var(--an-text-xs);white-space:pre-wrap;color:var(--an-muted-foreground);font-family:var(--font-family-mono,monospace)}
.wq-board__chips{display:flex;flex-wrap:wrap;gap:var(--an-space-15);max-height:9.375rem;overflow:auto}
.wq-board__chip{border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-sm);background:var(--an-surface);color:var(--an-foreground);font-size:var(--an-text-xs);padding:var(--an-space-0) var(--an-space-2);cursor:pointer;white-space:nowrap}
.wq-board__chip:hover{border-color:var(--an-primary)}
.wq-board__chip.is-on{border-color:var(--an-primary);color:var(--an-primary);background:var(--an-primary-tint)}
.wq-board__mwrap{overflow-x:auto;flex-shrink:0}
.wq-board__matrix th{text-align:center;font-size:var(--an-text-xs);padding:var(--an-space-0) var(--an-space-1)}
.wq-board__mcat{text-align:left;white-space:nowrap;font-size:var(--an-text-xs);color:var(--an-muted-foreground);min-width:4.75rem}
.wq-board__mdelay{font-size:var(--an-text-xs);color:var(--an-muted-foreground)}
.wq-board__mcell{text-align:center;min-width:1.875rem;font-size:var(--an-text-xs);color:var(--an-muted-foreground)}
.wq-board__mcell-age{display:block;font-size:var(--an-text-xs2);line-height:1.1;opacity:.72;font-weight:400}
.wq-board__mcell.is-partial{background:var(--an-success);opacity:.45;color:var(--an-card-foreground)}
.wq-board__mcell.is-lit{background:var(--an-success);color:var(--an-background);font-weight:700;opacity:1}
.wq-board__table--wrap{flex:1;overflow-y:auto;overflow-x:auto;min-height:0;min-width:0}
.wq-board__table--db{width:100%;min-width:max-content;border-collapse:collapse;font-size:var(--an-text-sm);font-variant-numeric:tabular-nums}
.wq-board__table--db th{position:sticky;top:0;background:var(--an-card);z-index:1;color:var(--an-muted-foreground);font-weight:400;border-bottom:0;box-shadow:inset 0 -0.0625rem 0 var(--an-border)}
.wq-board__table--db th+th{border-left:0.0625rem solid var(--an-border)}
.wq-board__table--db td{border-left:0;border-right:0;padding:var(--an-space-1) var(--an-space-2)}
.wq-board__table--db td:first-child,.wq-board__table--db th:first-child{white-space:nowrap;min-width:4.5rem}
.wq-board__table--db td:first-child{position:sticky;left:0;z-index:2;background-color:var(--an-card);background-image:linear-gradient(var(--row-tint,transparent),var(--row-tint,transparent));border-right:0.0625rem solid var(--an-border)}
.wq-board__table--db th:first-child{position:sticky;left:0;z-index:3}
.wq-board__table--db th:nth-child(2){min-width:3.75rem}
.wq-board__table--db th:nth-child(3){min-width:4.25rem}
.wq-board__table--db th:nth-child(4){min-width:4.75rem}
.wq-board__table--db th:nth-child(5){min-width:4.5rem}
.wq-board__table--db th:nth-child(6){min-width:3.875rem}
.wq-board__table--db th:nth-child(7){min-width:5.25rem}
.wq-board__table--db th:nth-child(8){min-width:3.25rem}
.wq-board__fill{border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-md);padding:var(--an-space-2);display:flex;flex-direction:column;gap:var(--an-space-15)}
.wq-board__fill-head{display:flex;align-items:baseline;gap:var(--an-space-2)}
.wq-board__fill-row{display:flex;align-items:center;gap:var(--an-space-2);flex-wrap:wrap}
.wq-board__fill-input{flex:0 0 auto}
.wq-board__qlist{max-height:11.875rem;overflow-y:auto;border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-sm)}
.wq-board__qrow{display:flex;align-items:center;gap:var(--an-space-15);padding:var(--an-space-1) var(--an-space-2);min-width:0;font-size:var(--an-text-xs)}
.wq-board__qrow:nth-child(odd){background:var(--an-bg-soft)}
.wq-board__qrow:hover{background:var(--an-hover)}
.wq-board__qdel{flex-shrink:0;border:none;background:none;color:var(--an-muted-foreground);cursor:pointer;font-size:var(--an-text-xs);padding:0 var(--an-space-0);line-height:1}
.wq-board__qdel:hover{color:var(--an-error)}
.wq-board__qexpr{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs)}
.wq-board__qchip{flex-shrink:0;padding:0 var(--an-space-15);border-radius:var(--an-radius-pill);background:var(--an-bg-soft);border:0.0625rem solid var(--an-border);color:var(--an-primary);font-size:var(--an-text-xs);line-height:var(--an-space-4)}
.wq-board__qtime{flex-shrink:0;color:var(--an-muted-foreground);font-size:var(--an-text-xs);font-variant-numeric:tabular-nums}
.wq-board__logview{height:10rem;overflow-y:auto;font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs);line-height:1.55;background:var(--an-bg-soft);border-radius:var(--an-radius-sm);padding:var(--an-space-1) var(--an-space-2)}
.wq-board__logline{white-space:pre-wrap;word-break:break-all;color:var(--an-foreground)}
.wq-board__logline.is-error{color:var(--an-error)}
.wq-board__logline.is-warn{color:var(--an-warning)}
.wq-board__logts{color:var(--an-muted-foreground);margin-right:var(--an-space-15)}
.wq-board__logmod{color:var(--an-primary);margin-right:var(--an-space-15)}
.wq-board__foot{display:flex;align-items:center;gap:var(--an-space-15);padding-top:var(--an-space-1);border-top:0.0625rem solid var(--an-border);flex-shrink:0}
.wq-cell-pop{position:fixed;z-index:2600;display:flex;flex-direction:column;background:var(--an-card);color:var(--an-foreground);border:0.0625rem solid var(--an-border);border-radius:var(--an-radius-md);box-shadow:0 var(--an-space-25) 1.875rem var(--an-shadow-card);overflow:hidden;font-size:var(--an-text-base)}
.wq-cell-pop__head{flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;gap:var(--an-space-2);padding:var(--an-space-2) var(--an-space-3);border-bottom:0.0625rem solid var(--an-border);background:var(--an-bg-soft)}
.wq-cell-pop__title{font-weight:600;display:flex;align-items:baseline;gap:var(--an-space-2)}
.wq-cell-pop__sub{font-weight:400;font-size:var(--an-text-xs);color:var(--an-muted-foreground)}
.wq-cell-pop__close{flex:0 0 auto;width:1.375rem;height:1.375rem;border:none;background:transparent;color:var(--an-muted-foreground);font-size:var(--an-text-xl);line-height:1;cursor:pointer}
.wq-cell-pop__close:hover{color:var(--an-foreground)}
.wq-cell-pop__body{flex:1;min-height:0;overflow:auto;padding:var(--an-space-2) var(--an-space-3) var(--an-space-3)}
.wq-cell-pop__sec+.wq-cell-pop__sec{margin-top:var(--an-space-3)}
.wq-cell-pop__sec-title{font-size:var(--an-text-xs);color:var(--an-muted-foreground);margin-bottom:var(--an-space-15)}
.wq-cell-pop__kv{display:grid;grid-template-columns:auto 1fr auto 1fr;gap:var(--an-space-1) var(--an-space-2);align-items:baseline}
.wq-cell-pop__kv span{color:var(--an-muted-foreground);font-size:var(--an-text-xs)}
.wq-cell-pop__kv b{font-variant-numeric:tabular-nums}
.wq-cell-pop__note{margin-top:var(--an-space-1);font-size:var(--an-text-xs);color:var(--an-muted-foreground);line-height:1.5}
.wq-cell-pop__note.is-pass{color:var(--an-success)}
.wq-cell-pop__note.is-fail{color:var(--an-warning)}
.wq-cell-pop__table{width:100%;border-collapse:collapse;font-size:var(--an-text-sm)}
.wq-cell-pop__table th,.wq-cell-pop__table td{border:0.0625rem solid var(--an-border);padding:var(--an-space-1) var(--an-space-2);text-align:left;vertical-align:top}
.wq-cell-pop__table th{position:sticky;top:0;background:var(--an-card);z-index:1}
.wq-cell-pop__table tr.is-blocked td{background:var(--an-bg-soft)}
.wq-cell-pop__table td.is-pass{color:var(--an-success)}
.wq-cell-pop__table td.is-fail{color:var(--an-danger-fg)}
.wq-pulllog-win{position:fixed;inset:0;z-index:2600;display:flex;align-items:center;justify-content:center;background:var(--an-overlay)}
.wq-pulllog-win__panel{width:min(42.5rem,92vw);height:min(32.5rem,76vh)}
.wq-pulllog-win__body{flex:1 1 auto;min-height:0;overflow:auto;padding:var(--an-space-2) var(--an-space-3);display:flex;flex-direction:column;gap:var(--an-space-0);font-family:var(--font-family-mono,monospace);font-size:var(--an-text-xs);line-height:1.55}
.wq-pulllog-win__line{white-space:pre-wrap;word-break:break-all;color:var(--an-muted-foreground)}
.wq-pulllog-win__line.is-err{color:var(--an-danger-fg)}
/* 胶囊开关（布尔 combo 的开关化；视觉对齐壳 AnToggle） */
/* 浮层进出过渡（原版 Vue <Transition name="wq-cell-pop">：从按钮下沿展开 + 淡入，不整屏飞入） */
   包内不走 Vue <Transition>（壳只给 ctx.h），改用 CSS animation 等价实现 */
.wq-cell-pop.is-enter{animation:wq-cell-pop-in .12s ease}
/* Vue <Transition name="wq-cell-pop"> 的等价类名契约（原版用组件，包内无 Transition ⇒ 手写等价）
   语义：进出场从按钮下沿展开（上到下 var(--an-space-15) 位移 + 淡入），不整屏飞入 */
.wq-cell-pop-enter-active,.wq-cell-pop-leave-active{transition:opacity .12s ease,transform .12s ease}
.wq-cell-pop-enter-from,.wq-cell-pop-leave-to{opacity:0;transform:translateY(-var(--an-space-15))}
@keyframes wq-cell-pop-in{from{opacity:0;transform:translateY(-var(--an-space-15))}to{opacity:1;transform:translateY(0)}}
@media (min-width:28.75rem){.wq-board__cols{flex-direction:row;gap:var(--an-space-2)}.wq-board__params{width:11.5rem;min-width:10rem;flex-direction:column;align-items:stretch;gap:var(--an-space-15);overflow-y:auto;padding:var(--an-space-15) var(--an-space-2) var(--an-space-2)}.wq-board__params-head{position:sticky;top:0;z-index:1;margin:-0.0625rem 0 var(--an-space-0);padding:0.0625rem 0 var(--an-space-1);background:var(--an-card);border-bottom:0.0625rem solid var(--an-border)}.wq-board__params-title{flex:1}.wq-board__field{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);align-items:center;gap:var(--an-space-15)}.wq-board__field--block{grid-template-columns:minmax(0,1fr);gap:var(--an-space-1);align-items:start}.wq-board__label{max-width:none}.wq-board__text,.wq-board__field--block .wq-board__ta{width:100%}}
`

// ── 参数控件（2026-12-08 用户令：一律走壳官方控件 ctx.controls，样式与画布/属性栏统一）──
// 旧壳没有 ctx.controls 时回退包内自绘件（仅宽度、原生外观），不阻断装载。

let CONTROLS = null
export function setBoardControls(c) {
  CONTROLS = c && typeof c === 'object' ? c : null
}

function textInput(h, value, onInput, opts = {}) {
  if (CONTROLS && typeof CONTROLS.text === 'function') {
    return CONTROLS.text({ value, placeholder: opts.placeholder || '', onInput, class: opts.class, style: opts.style, title: opts.title })
  }
  return h('span', { class: 'wq-board__muted', title: '壳控件工厂不可用（需 contract-5 壳）' }, String(value == null ? '' : value))
}

function textArea(h, value, onInput, opts = {}) {
  if (CONTROLS && typeof CONTROLS.textarea === 'function') {
    return CONTROLS.textarea({ value, rows: opts.rows || 3, placeholder: opts.placeholder || '', onInput, class: opts.class, style: opts.style, title: opts.title })
  }
  return h('span', { class: 'wq-board__muted', title: '壳控件工厂不可用（需 contract-5 壳）' }, String(value == null ? '' : value))
}

/** 下拉：options = [{value,label}]；找不到当前值时补一枚「（目录外）」兜底项（不悄悄改用户配置） */
function select(h, value, options, onChange, opts = {}) {
  const cur = String(value == null ? '' : value)
  const opts2 = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  const has = opts2.some((o) => String(o.value) === cur)
  const list = has || !cur ? opts2 : [{ value: cur, label: `${cur}（目录外）` }, ...opts2]
  if (CONTROLS && typeof CONTROLS.select === 'function') {
    return CONTROLS.select({ value: cur, options: list, disabled: opts.disabled || false, onChange, class: opts.class, style: opts.style, title: opts.title })
  }
  return h('span', { class: 'wq-board__muted', title: '壳控件工厂不可用（需 contract-5 壳）' }, cur || '—')
}

function numberInput(h, value, onInput, opts = {}) {
  if (CONTROLS && typeof CONTROLS.number === 'function') {
    return CONTROLS.number({
      // 2026-12-09 统一规范：参数名画进胶囊内左端，外部标签行不再重复
      label: opts.label || '',
      value,
      min: opts.min,
      max: opts.max,
      step: opts.step,
      onChange: (v) => {
        const n = Number(v)
        onInput(String(v) === '' || !Number.isFinite(n) ? v : n)
      },
      class: opts.class,
      style: opts.style,
      title: opts.title,
    })
  }
  return h('span', { class: 'wq-board__muted', title: '壳控件工厂不可用（需 contract-5 壳）' }, String(value == null ? '' : value))
}

function button(h, label, onClick, opts = {}) {
  return h('button', {
    class: ['wq-board__btn', opts.variant ? `wq-board__btn--${opts.variant}` : '', opts.on ? 'is-on' : '', opts.open ? 'is-open' : ''].filter(Boolean).join(' '),
    disabled: opts.disabled || false,
    title: opts.title || '',
    type: 'button',
    onClick,
  }, label)
}

/** 搜索栏（2026-12-08 用户令：全仓搜索统一走壳 AnSearch；Enter 触发检索与原板同语义） */
function searchInput(h, value, onInput, opts = {}) {
  if (CONTROLS && typeof CONTROLS.search === 'function') {
    return CONTROLS.search({ value, placeholder: opts.placeholder || '', onInput, onSearch: opts.onSearch, class: opts.class, style: opts.style, title: opts.title })
  }
  return h('span', { class: 'wq-board__muted', title: '壳控件工厂不可用（需 contract-5 壳）' }, String(value == null ? '' : value))
}

// ── 取数辅助 ─────────────────────────────────────────────────────────────

function asArray(v) {
  if (Array.isArray(v)) return v
  if (typeof v === 'string' && v.trim().startsWith('[')) {
    try { const p = JSON.parse(v); return Array.isArray(p) ? p : [] } catch { return [] }
  }
  return []
}
function asObj(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try { const p = JSON.parse(v); return p && typeof p === 'object' ? p : null } catch { return null }
  }
  return null
}
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d }
function fmt(v) {
  if (v === null || v === undefined) return '—'
  if (typeof v === 'object') { try { return JSON.stringify(v) } catch { return String(v) } }
  return String(v)
}
function thousands(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n.toLocaleString('zh-CN') : fmt(v)
}
/** ISO 时刻 → 本地「MM-DD HH:mm」（用户的时区才是他读到的时间；原样 ISO 没人看得懂） */
function shortLocal(iso) {
  const s = String(iso || '')
  const t = Date.parse(s)
  if (!Number.isFinite(t)) return s
  const d = new Date(t)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function numCell(v, digits = 2) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '未取到'
  return v.toFixed(digits)
}
function pctCell(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '未取到'
  return (v * 100).toFixed(1) + '%'
}
function cellClass(v) { return typeof v === 'number' && Number.isFinite(v) ? '' : 'wq-board__muted' }
function cellTitle(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (v === null) return '未取到（库里是 NULL：这条候选入库时没拿到这个读数）'
  if (v === undefined || v === '') return '未取到（响应里没有这一格）'
  return `未取到（值是 ${String(v)}，不是数字）`
}
function longShort(r) {
  const l = r.longCount, s = r.shortCount
  const lok = typeof l === 'number' && Number.isFinite(l)
  const sok = typeof s === 'number' && Number.isFinite(s)
  if (!lok && !sok) return '未取到'
  if (!lok || !sok) return `${lok ? l : '?'}/${sok ? s : '?'}`
  return `${l}/${s}`
}

// ── 组件 ─────────────────────────────────────────────────────────────────

export function makeWqBoard(h, defineComponent, config) {
  const alphasBaseBoard = config.type === 'wq/alphas-db'
    ? createKbBaseBoard({ h, defineComponent, log: console, controls: CONTROLS }, { button })
    : null
  return defineComponent({
    name: 'WqBoard-' + config.type,
    // 壳（main-*.js 的 registerNode → renderBoard 包装）实际传的 props 是
    // `["block","value","node","outputs","widgetValues"]` —— 2026-12-02 从 app.asar 里读出来的原文。
    // 此前这里写的是 nodeOutputs/nodeWidgets，壳从不传这两个名字 ⇒ `this.outputs` / `this.widgetValues`
    // 恒为 undefined：① 执行完拿不到结果（结果区永远空，看着像"点运行没反应"）
    // ② 参数读不到已保存值（面板永远显示默认，改过的值要靠 block.widgetValues 兜）。
    props: ['block', 'value', 'node', 'outputs', 'widgetValues', 'isRunning'],
    // h 由工厂闭包捕获（包内不许 import Vue）；Vue 把未知选项原样留在 $options，render 里据此取回
    wqH: h,
    data() {
      return {
        params: {},
        snapshot: {},
        snapshotAt: '',
        lastDump: '',
        quota: { limit: null, remaining: null, err: '' },
        todaySub: { count: null, limit: 4, items: [] },
        vaultThreads: { active: null, autopilot: null },
        wqDash: { funnel: {}, backtests: {}, queue: {} },
        actionReq: { n: 0, ids: [], latest_headline: '' },
        actionReqErr: '',
        vaultLive: null,
        sharedQueue: [],
        sharedState: '',
        // 真提交（不可逆）：armId = 已点过一次、等第二次确认的 alpha_id；live 存逐条结果。
        submitArmId: '',
        submitBusyId: '',
        submitLive: {},
        dataOrigin: 'none',
        catalogRows: [],
        dbRows: [],
        // Base 视图（kb-base-view 同款交互）：views 页签 / 搜索 / 排序 / 分组 / 行窗口
        baseFeed: null, baseErr: '', baseBusy: false,
        digJobs: [],
        baseViewSel: '', baseQ: '', baseSortKey: '', baseSortDesc: true, baseGroupBy: '', basePage: 500,
        // 列拖拽与列宽（只读浏览的本地调节，持久化 localStorage —— 不写 .base）
        colDrag: null, colResizing: null,
        baseColWidths: {},
        basePageSize: 500,
        dbTotal: 0,
        dbLoading: false,
        paramsOpen: false,
        page: 1,
        pageSize: 50,
        sortKey: 'discovered_at',
        sortDir: -1,
        searchText: '',
        filterRegion: '',
        filterMinSharpe: 0,
        filterQuality: '',
        onlyTrulySubmittable: false,
        alsoStorePromising: 'true',
        dbViewCounts: null,
        backfillBusy: false,
        backfillProgress: '',
        backfillNote: '',
        pullMode: 'incremental',
        pullRunning: false,
        pullLog: [],
        pullNote: '',
        pullNoteTitle: '',
        pullLogOpen: false,
        fillText: '',
        fillRegion: 'IND',
        fillUniverse: 'TOP500',
        fillDelay: '1',
        fillResult: null,
        scanRegions: '',
        scanDelays: '',
        scanBusy: false,
        scanNote: '',
        runErr: '',
        scanTail: [],
        dsDelay: '',
        dsRegion: '',
        dsUniverse: '',
        dsNeut: '',
        dsDataset: '',
        dsSearch: '',
        previewBusy: false,
        previewRows: [],
        previewNote: '',
        cachedMatrix: [],
        cachedMeta: null,
        cachedLoaded: false,
        matrixRefreshBusy: false,
        cellPopOpen: false,
        cellPopStyle: {},
        busy: false,
        opBusy: '',
        wqState: createEmptyWqState(),
      }
    },
    computed: {
      nodeId() {
        const b = this.block
        if (b && b.nodeId) return String(b.nodeId)
        if (this.node && this.node.id) return String(this.node.id)
        return ''
      },
      type() {
        const b = this.block
        if (b && b.blockType) {
          const t = String(b.blockType)
          const i = t.lastIndexOf(':')
          return i >= 0 ? t.slice(i + 1) : t
        }
        if (b && b.nodeType) return String(b.nodeType)
        return config.type
      },
      /** 参数真相源 = 节点的 widgetValues（壳传 block.widgetValues / prop widgetValues）。
       *  ⚠️ 名字刻意不叫 widgetValues：props 里已有同名声明，computed 同名会触发
       *  「Computed property "widgetValues" is already defined in Props」并**覆盖 prop** ——
       *  旧写法还会在 computed 里 `this.widgetValues` 自引用。改名后 prop 照常可读。 */
      widgetValuesLive() {
        const b = this.block
        if (b && b.widgetValues && Object.keys(b.widgetValues).length) return b.widgetValues
        const raw = this.widgetValues
        if (raw && Object.keys(raw).length) return raw
        return this.params
      },
      /** 结果真相源：壳传的 outputs prop（执行结果），无则回落上次落盘的快照 */
      outputsLive() {
        const o = this.outputs
        if (o && typeof o === 'object' && Object.keys(o).length) return o
        return this.snapshot
      },
      business() { return config.business || 'state' },
      hasOutputs() { return Object.keys(this.outputsLive).length > 0 },
      // ── 派生读数（必须在 computed 里：methods 里的 get 不响应式）──
      rowSharpeStats() {
        let ge125 = 0, ge150 = 0, best = 0
        for (const r of this.dbRows) {
          const v = Number(r && r.sharpe) || 0
          if (v >= 1.25) ge125++
          if (v >= 1.5) ge150++
          if (v > best) best = v
        }
        return { total: this.dbRows.length, ge125, ge150, best: best.toFixed(2) }
      },
      trulySubmittableRows() {
        const hasNum = (v) => typeof v === 'number' && Number.isFinite(v)
        return this.dbRows.filter((r) =>
          hasNum(r.sharpe) && r.sharpe >= 1.58 &&
          hasNum(r.fitness) && r.fitness >= 1.0 &&
          hasNum(r.turnover) && r.turnover <= 0.4 &&
          hasNum(r.two_year_sharpe) && r.two_year_sharpe >= 1.58 &&
          hasNum(r.prod_corr) && r.prod_corr <= 0.7 &&
          r.yearly_ok === 1)
      },
      shownDbRows() { return this.onlyTrulySubmittable ? this.trulySubmittableRows : this.dbRows },
      // ── Base 视图派生（kb-base-view 同款口径）──
      baseOut() { return this.baseFeed || {} },
      baseViews() { return Array.isArray(this.baseOut.VIEWS) ? this.baseOut.VIEWS : [] },
      baseColsRaw() { return Array.isArray(this.baseOut.COLUMNS) ? this.baseOut.COLUMNS : [] },
      baseCols() { return applyColOrder(this.baseColsRaw, this.baseColOrderOf(this.baseOut.VIEW)) },
      baseRows() { return Array.isArray(this.baseOut.ROWS) ? this.baseOut.ROWS : [] },
      baseGroups() { return Array.isArray(this.baseOut.GROUPS) ? this.baseOut.GROUPS : [] },
      baseViewType() { return String(this.baseOut.VIEW_TYPE || 'table') },
      baseGrouped() { return this.baseGroups.length > 0 && !!this.baseGroups[0].by },
      baseTitleKey() { return this.baseCols.find((c) => c.key === 'alpha_id')?.key || this.baseCols[0]?.key || 'alpha_id' },
      baseShownCols() { const c = this.baseCols; return this.baseViewType === 'table' ? c : c.slice(0, 6) },
      baseHint() {
        const st = this.baseOut.STATS || {}
        if (!st.total) return ''
        const bits = [`${st.total} 行`, `${st.columns || this.baseCols.length} 列`]
        if (st.filteredOut) bits.push(`筛掉 ${st.filteredOut}`)
        return bits.join(' · ')
      },
      displayMatrix() {
        const last = asArray(this.outputsLive.matrix)
        return last.length ? last : this.cachedMatrix
      },
      displayMeta() {
        const last = asObj(this.outputsLive.matrix_meta)
        return last ? last : this.cachedMeta
      },
      matrixColumns() {
        const grid = this.displayMeta && Array.isArray(this.displayMeta.market_grid) ? this.displayMeta.market_grid : []
        if (grid.length) {
          const cols = []
          for (const g of grid) for (const d of (g.delays || [])) cols.push({ region: String(g.region), delay: String(d) })
          return cols
        }
        const seen = new Map()
        for (const c of this.displayMatrix) {
          const r = String(c.region || '')
          const d = String(c.delay ?? '1')
          seen.set(`${r}/D${d}`, { region: r, delay: d })
        }
        const ORDER = ['USA', 'GLB', 'EUR', 'ASI', 'CHN', 'KOR', 'HKG', 'JPN', 'AMR', 'IND', 'MEA', 'DEU', 'GBR']
        return [...seen.values()].sort((a, b) => {
          const ra = ORDER.indexOf(a.region.toUpperCase())
          const rb = ORDER.indexOf(b.region.toUpperCase())
          if (ra !== rb) return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb)
          return Number(a.delay) - Number(b.delay)
        })
      },
      matrixRegionGroups() {
        const groups = []
        for (const col of this.matrixColumns) {
          const last = groups[groups.length - 1]
          if (last && last.region === col.region) last.span++
          else groups.push({ region: col.region, span: 1 })
        }
        return groups
      },
      matrixRows() {
        const cats = this.displayMeta && Array.isArray(this.displayMeta.categories) ? this.displayMeta.categories : []
        if (cats.length) return cats
        const seen = new Map()
        for (const c of this.displayMatrix) {
          const id = String(c.category || '')
          if (id && !seen.has(id)) seen.set(id, id)
        }
        return [...seen.entries()].map(([id, name]) => ({ id, name }))
      },
      cellDetails() {
        const map = new Map()
        const keyOf = (c) => `${String((c && c.region) || '')}/${String((c && c.category) || '')}/d${String((c && c.delay) ?? '')}`
        const ensure = (c) => {
          const key = keyOf(c)
          let row = map.get(key)
          if (!row) {
            row = {
              key,
              region: String((c && c.region) || '—'),
              category: String((c && c.category) || '—'),
              delay: String((c && c.delay) ?? '—'),
              alphaCount: num(c && c.alphaCount, 0),
              cap: num(c && c.cap, 0) > 0 ? num(c.cap, 0) : num(this.displayMeta && this.displayMeta.cell_cap, 3),
              lastUpdated: String((c && c.last_updated) || ''),
              suggest: null, blocked: false, note: '',
            }
            map.set(key, row)
          }
          return row
        }
        for (const c of asArray(this.outputsLive.cell_quotas)) {
          const row = ensure(c)
          row.alphaCount = Math.max(row.alphaCount, num(c.alphaCount, 0))
          if (num(c.cap, 0) > 0) row.cap = num(c.cap, 0)
          if (c.suggest != null) row.suggest = num(c.suggest, 0)
          if (c.reason) row.note = String(c.reason)
        }
        for (const c of asArray(this.outputsLive.target_cells)) {
          const row = ensure(c)
          row.alphaCount = Math.max(row.alphaCount, num(c.alphaCount, 0))
          if (c.status) row.note = String(c.status)
        }
        for (const c of asArray(this.outputsLive.blocked)) {
          const row = ensure(c)
          row.blocked = true
          row.suggest = 0
          row.alphaCount = Math.max(row.alphaCount, num(c.alphaCount, 0))
          if (c.reason) row.note = String(c.reason)
        }
        // 逐格「最近点亮」：来自矩阵输出（服务端只在真的变亮时刷），
        // 输出里没带就看快照矩阵，两处都没有就留空（如实显示「未知」，不猜）。
        for (const c of this.displayMatrix) {
          const row = ensure(c)
          if (!row.lastUpdated && c.last_updated) row.lastUpdated = String(c.last_updated)
        }
        // 禁投判定与原版 matrixLitClass 同口径（即时算：alphaCount≥cap 即禁投），
        // 不依赖 blocked 输出数组 —— 「联网刷新矩阵」只更新矩阵数据、不产 blocked，
        // 只认数组会让满格在明细里显示「可投」（2026-12-06 用户报的就是这个）。
        for (const row of map.values()) {
          if (row.alphaCount >= row.cap) { row.blocked = true; if (!row.note) row.note = `已投 ${row.alphaCount} ≥ 上限 ${row.cap}` }
        }
        return [...map.values()].sort((a, b) =>
          (Number(a.blocked) - Number(b.blocked)) || (b.alphaCount - a.alphaCount) || a.key.localeCompare(b.key))
      },
      cellDetailTargetable() { return this.cellDetails.filter((c) => !c.blocked).length },
      cellDetailBlocked() { return this.cellDetails.length - this.cellDetailTargetable },
      pyramidBudget() { return asObj(this.outputsLive.budget) },
      dsStats() {
        const all = this.catalogRows
        const usable = all.filter((r) => typeof r.scanned_fields === 'number' && r.scanned_fields > 0)
        return {
          regions: new Set(usable.map((r) => String(r.region || '').toUpperCase()).filter(Boolean)).size,
          universes: new Set(usable.map((r) => String(r.universe || '').toUpperCase()).filter(Boolean)).size,
          delays: new Set(usable.map((r) => String(r.delay ?? '')).filter((x) => x !== '')).size,
          neuts: new Set(usable.flatMap((r) => (Array.isArray(r.neutralizations) ? r.neutralizations : []))
            .map((x) => String(x).toUpperCase()).filter(Boolean)).size,
          usable: new Set(usable.map((r) => `${String(r.region || '').toUpperCase()}|${String(r.dataset || '')}`)).size,
          catalogTotal: new Set(all.map((r) => String(r.dataset || '')).filter(Boolean)).size,
        }
      },
      dsRows() {
        let pool = this.catalogRows.filter((r) => typeof r.scanned_fields === 'number' && r.scanned_fields > 0)
        if (this.dsDelay !== '') pool = pool.filter((r) => String(r.delay ?? '') === this.dsDelay)
        if (this.dsRegion) pool = pool.filter((r) => String(r.region || '').toUpperCase() === this.dsRegion.toUpperCase())
        if (this.dsUniverse) pool = pool.filter((r) => String(r.universe || '').toUpperCase() === this.dsUniverse.toUpperCase())
        if (this.dsNeut) pool = pool.filter((r) => Array.isArray(r.neutralizations)
          && r.neutralizations.some((x) => String(x).toUpperCase() === this.dsNeut.toUpperCase()))
        if (this.dsDataset) pool = pool.filter((r) => String(r.dataset || '') === this.dsDataset)
        const q = this.dsSearch.trim().toLowerCase()
        if (q) pool = pool.filter((r) => String(r.dataset || '').toLowerCase().includes(q)
          || String(r.name || '').toLowerCase().includes(q))
        return pool
      },
      dsChips() {
        const seen = new Map()
        for (const r of this.dsRows) {
          const id = String(r.dataset || '').trim()
          if (!id || seen.has(id)) continue
          seen.set(id, { id, n: r.scanned_fields, name: String(r.name || '') })
        }
        return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id))
      },
      dsRegionCount() {
        const m = new Map()
        for (const r of this.catalogRows) {
          if (!(typeof r.scanned_fields === 'number' && r.scanned_fields > 0)) continue
          const k = String(r.region || '').toUpperCase()
          const id = String(r.dataset || '').trim()
          if (!k || !id) continue
          if (!m.has(k)) m.set(k, new Set())
          m.get(k).add(id)
        }
        return new Map([...m].map(([k, v]) => [k, v.size]))
      },
    },
    watch: {
      'block.widgetValues': {
        deep: true,
        handler(v) { if (v && typeof v === 'object') this.params = { ...v } },
      },
      'block.nodeId'() { void this.loadSnapshot() },
      // outputs 变化 ⇒ 重读 STATE（memory 执行后已写盘）+ 结果落盘（数据固化裁定：
      // 打开 Board 不用先跑一遍，上次运行的数据一直在）
      outputsLive: {
        deep: true,
        handler(o) {
          this.refreshState()
          const dump = JSON.stringify(o)
          if (!dump || dump === '{}' || dump === this.lastDump) return
          this.lastDump = dump
          this.queueSaveSnapshot(o)
        },
      },
    },
    methods: {
      // ── 参数回写（原 useWqBoard.writeBack：两态同数据 + 值比较守卫）──
      setParam(key, v) {
        this.params = { ...this.params, [key]: v }
        void this.writeBack({ [key]: v })
      },
      async writeBack(patch) {
        const nid = this.nodeId
        if (!nid) return
        const cur = this.widgetValuesLive || {}
        // 只回写本节点面板字段：壳给的 widgetValues 带全族键（实测 vault 44 / alphas_db 85），
        // 原样 `{...cur}` 存回去会把污染永久钉在图上，并把数据口写成空串（盖掉上游注入）。
        const allowed = new Set((config.fields || []).map((f) => f.key))
        const next = {}
        for (const [k, v] of Object.entries(cur)) if (allowed.has(k)) next[k] = v
        let changed = false
        for (const [k, v] of Object.entries(patch)) {
          if (!Object.is(next[k], v)) { next[k] = v; changed = true }
        }
        if (!changed) return
        await invoke('shell_node_update', { nodeId: nid, widgets: next })
        await invoke('shell_save')
      },
      // ── 快照读写（/api/board-snapshots：宿主已提供该端点）──
      /** STATE 刷新（原版 refreshState）：执行结果变化即重读 STATE；T05 随图分槽后跟最近 cook 的图槽 */
      refreshState() { this.wqState = readMostRecentWqState() },
      async loadSnapshot(retry = 0) {
        const nid = this.nodeId
        if (!nid) return
        try {
          const { body } = await apiPost('/api/board-snapshots', { action: 'load', node_id: nid })
          if (body && body.ok && body.snapshot && typeof body.snapshot.outputs === 'object') {
            this.snapshot = body.snapshot.outputs
            this.snapshotAt = String(body.snapshot.saved_at || '')
            SNAPSHOT_MEM.set(nid, { outputs: this.snapshot, savedAt: this.snapshotAt })
            this._snapshotRetry = 0
          } else this.warnSnapshotOnce(body)
        } catch (e) {
          // 启动窗口期（板 mounted 早于壳后端监听 8201）必然 Failed to fetch —— 2026-12-04 实测
          // 14 板同秒全败 ⇒ 用户重启后板面数据全空且永不自愈。退避重试（4s×3），成功即停。
          if (retry < 3 && /fetch|network|timeout/i.test(String(e instanceof Error ? e.message : e))) {
            this._snapshotRetry = retry + 1
            setTimeout(() => { void this.loadSnapshot(retry + 1) }, 4000)
            return
          }
          this.warnSnapshotOnce({ error: e instanceof Error ? e.message : String(e) })
        }
      },
      // 快照通道失败只报一次（鉴权/后端问题会每 2s 重演，刷屏毫无信息量）；去重游标模块级（跨重挂载）
      warnSnapshotOnce(body) {
        const nid = this.nodeId || this.type || 'unknown'
        if (SNAPSHOT_WARNED.has(nid)) return
        SNAPSHOT_WARNED.add(nid)
        wqLog({ nodeId: this.nodeId, type: this.type, level: 'warn', message: `【WQ·快照】读写失败（${String((body && body.error) || '未知')}）—— 板改用内存结果；恢复后自动续用` })
      },
      /** 结果落盘（原版 queueSaveSnapshot）：600ms 防抖，连跑多节点时不逐键打后端 */
      queueSaveSnapshot(o) {
        if (this.saveTimer) clearTimeout(this.saveTimer)
        const doc = o
        this.saveTimer = setTimeout(() => { void this.saveSnapshot(doc) }, 600)
      },
      async saveSnapshot(o) {
        const nid = this.nodeId
        if (!nid) return
        try {
          const { body } = await apiPost('/api/board-snapshots', {
            action: 'save', node_id: nid, block_type: this.type,
            saved_at: new Date().toISOString(), outputs: o,
          })
          if (body && body.ok && body.saved_at) this.snapshotAt = String(body.saved_at)
          else this.warnSnapshotOnce(body)
          SNAPSHOT_MEM.set(nid, { outputs: o, savedAt: this.snapshotAt })
        } catch (e) { this.warnSnapshotOnce({ error: e instanceof Error ? e.message : String(e) }) }
      },
      // ── 执行（宿主能力内联：shell_run 走既有执行引擎）──
      async runNode() {
        if (this.busy || this.isRunning) return
        this.busy = true
        this.runErr = ''
        try {
          const ret = await invoke('shell_run', { targetIds: [this.nodeId] })
          // 宿主没装自动化面时 invoke 返回 null —— 此前这里静默吞掉，用户只看到「点了没反应」。
          if (ret === null) this.runErr = '点不动：当前宿主没有开放执行通道（__aziyaAutomation 缺失）'
          else if (ret && typeof ret === 'object' && ret.ok === false) this.runErr = '执行失败：' + String(ret.error || ret.message || '未知错误')
          wqLog({ nodeId: this.nodeId, type: this.type, level: this.runErr ? 'error' : 'info', message: this.runErr ? `【WQ·运行】${this.runErr}` : '【WQ·运行】本节点执行完毕（详见引擎逐行日志）' })
          await this.loadSnapshot()
        } catch (e) {
          this.runErr = '执行失败：' + (e instanceof Error ? e.message : String(e))
          wqLog({ nodeId: this.nodeId, type: this.type, level: 'error', message: `【WQ·运行】${this.runErr}` })
        } finally { this.busy = false }
      },
      async runAll() {
        if (this.busy || this.isRunning) return
        this.busy = true
        this.runErr = ''
        try {
          const ret = await invoke('shell_run', {})
          if (ret === null) this.runErr = '点不动：当前宿主没有开放执行通道（__aziyaAutomation 缺失）'
          wqLog({ nodeId: this.nodeId, type: this.type, level: this.runErr ? 'error' : 'info', message: this.runErr ? `【WQ·运行】${this.runErr}` : '【WQ·运行】整链执行完毕（详见引擎逐行日志）' })
          await this.loadSnapshot()
        } catch (e) {
          this.runErr = '执行失败：' + (e instanceof Error ? e.message : String(e))
          wqLog({ nodeId: this.nodeId, type: this.type, level: 'error', message: `【WQ·运行】${this.runErr}` })
        } finally { this.busy = false }
      },
      // ── 状态条读数 ──
      async refreshQuota() {
        try {
          const { body } = await apiGet('/api/wq/quota')
          if (body && body.ok) this.quota = { ...body, err: '' }
          else this.quota = { ...this.quota, err: (body && body.error) || '读不到' }
        } catch (e) { this.quota = { ...this.quota, err: e instanceof Error ? e.message : String(e) } }
      },
      async refreshTodaySub() {
        try {
          const { body } = await apiGet('/api/wq/platform/alphas?source=recent&limit=30')
          if (body && body.ok) this.todaySub = { count: body.today_count ?? 0, limit: body.today_quota_limit ?? 4, items: body.today_items || [] }
          else this.todaySub = { ...this.todaySub, err: (body && body.error) || '读不到' }
        } catch (e) { this.todaySub = { ...this.todaySub, err: e instanceof Error ? e.message : String(e) } }
      },
      async refreshVaultThreads() {
        try {
          const { body } = await apiGet('/api/run/wq/vault-queue')
          if (body && body.ok) {
            this.vaultThreads = {
              active: body.active_count ?? 0,
              autopilot: body.autopilot ? { running: true, cycles: body.autopilot.cycles ?? 0, heartbeat_stale: !!body.autopilot.heartbeat_stale } : null,
            }
          }
        } catch { /* 拿不到保持旧值，不清零 */ }
      },
      async refreshWqDash() {
        try {
          const { body } = await apiGet('/api/run/wq/dashboard')
          if (body && body.ok) this.wqDash = { ...(body.data || {}), err: '' }
        } catch (e) { this.wqDash = { ...this.wqDash, err: e instanceof Error ? e.message : String(e) } }
      },
      async pollActionRequired() {
        try {
          const { body } = await apiGet('/api/run/wq/digging/status')
          if (body && body.ok && body.action_required) { this.actionReq = body.action_required; this.actionReqErr = '' }
        } catch (e) {
          // 拿不到时保持旧值、不清零：清零等于对操作员说「没有待办」，而真相是「没问到」
          this.actionReqErr = e instanceof Error ? e.message : String(e)
        }
      },
      /** 共享队列读数（原 WqBoard.pollSharedQueue）：跨操作员可见的那一份 */
      /** 快照轮询（原版 queueTick）：本机有内存结果时不覆盖它 */
      async queueTick() {
        if (this.$props.outputs && Object.keys(this.$props.outputs).length) { this.dataOrigin = 'live'; return }
        await this.loadSnapshot()
        this.dataOrigin = 'snapshot'
      },
      async pollSharedQueue() {
        try {
          const { body } = await apiGet('/api/run/wq/queue')
          if (body && body.ok) {
            this.sharedQueue = Array.isArray(body.queue) ? body.queue : []
            this.sharedState = body.total != null ? `${body.total} 条` : ''
          }
        } catch (e) {
          // 读不到时如实标出，不清零
          this.sharedState = `读不到共享队列（${e instanceof Error ? e.message : String(e)}）`
        }
      },
      async pollVaultLive() {
        try {
          const { body } = await apiGet('/api/run/wq/vault-queue')
          if (body && body.ok) {
            this.vaultLive = body
          }
        } catch (e) { this.vaultLive = { __err: e instanceof Error ? e.message : String(e) } }
      },
      // ── 目录（离线 catalog_query，零配额；模块级缓存 60s，多板共享）──
      async loadCatalog() {
        if (this.catalogRows.length) return
        try {
          const { body } = await apiPost('/api/wq/digging', { catalog_query: {} })
          if (body && body.ok && body.data && body.data.mode === 'catalog' && Array.isArray(body.data.rows)) {
            this.catalogRows = body.data.rows
          }
        } catch { /* 目录不可用 ⇒ 下拉回落静态 options */ }
      },
      comboOptions(f) {
        const rows = this.catalogRows
        if (!f.dynamic || f.kind !== 'combo') return (f.options || []).map((o) => ({ value: o, label: o }))
        if (!rows.length) return (f.options || []).map((o) => ({ value: o, label: o }))
        const region = String(this.params.region || '').trim().toUpperCase()
        const universe = String(this.params.universe || '').trim().toUpperCase()
        const cur = String(this.params[f.key] ?? '')
        const ensure = (list) => (cur && !list.some((o) => String(o.value) === cur)
          ? [{ value: cur, label: `${cur}（目录外）` }, ...list] : list)
        if (f.dynamic === 'catalog-region') {
          return ensure([...new Set(rows.map((r) => String(r.region || '').toUpperCase()).filter(Boolean))].sort().map((v) => ({ value: v, label: v })))
        }
        let pool = rows
        if (region) pool = pool.filter((r) => String(r.region || '').toUpperCase() === region)
        if (f.dynamic === 'catalog-universe') {
          return ensure([...new Set(pool.map((r) => String(r.universe || '').toUpperCase()).filter(Boolean))].sort().map((v) => ({ value: v, label: v })))
        }
        if (universe) pool = pool.filter((r) => String(r.universe || '').toUpperCase() === universe)
        if (f.dynamic === 'catalog-dataset') {
          const seen = new Map()
          for (const r of pool) {
            const id = String(r.dataset || '').trim()
            if (!id || seen.has(id)) continue
            const name = String(r.name || r.category_name || '').trim()
            const sf = r.scanned_fields
            const fc = r.fieldCount ?? null
            const fl = (typeof sf === 'number' && sf >= 0) ? `实扫 ${sf}` : `字段 ${fc === null ? '?' : fc}·未实扫`
            seen.set(id, { value: id, label: `${id} · ${name || '未命名'}（${fl}）` })
          }
          const list = ensure([...seen.values()].sort((a, b) => String(a.value).localeCompare(String(b.value))))
          // 「不指定」必须是可选项，否则用户无法把「用哪个数据集」的决定权交回数据源目录。
          return f.allowEmpty ? [{ value: '', label: '（不指定 · 交由数据源目录挑）' }, ...list] : list
        }
        if (f.dynamic === 'catalog-neutralization') {
          const set = new Set()
          for (const r of pool) for (const n of (Array.isArray(r.neutralizations) ? r.neutralizations : [])) set.add(String(n || '').toUpperCase())
          return ensure([...set].filter(Boolean).sort().map((v) => ({ value: v, label: v })))
        }
        return (f.options || []).map((o) => ({ value: o, label: o }))
      },
      // ── 字段实扫（拿本账号凭据探测，唯一可信口径）──
      async startDsScan() {
        if (this.scanBusy) return
        this.scanBusy = true
        this.scanNote = '启动中…'
        wqLog({ nodeId: this.nodeId, type: 'wq/data-source', level: 'info', message: `【WQ·数据源实扫】已启动（regions=${this.scanRegions.trim() || '全部'}，delays=${this.scanDelays.trim() || '默认'}）· 分钟级` })
        try {
          const { body } = await apiPost('/api/wq/ds-scan', { regions: this.scanRegions.trim(), delays: this.scanDelays.trim() })
          if (body && body.ok) { this.scanNote = '扫描已启动（分钟级）…'; this.pollDsScan() }
          else { this.scanNote = `启动失败：${(body && body.error) || '未知'}`; this.scanBusy = false; wqLog({ nodeId: this.nodeId, type: 'wq/data-source', level: 'error', message: `【WQ·数据源实扫】启动失败：${(body && body.error) || '未知'}` }) }
        } catch (e) {
          this.scanNote = `启动失败：${e instanceof Error ? e.message : String(e)}`
          this.scanBusy = false
          wqLog({ nodeId: this.nodeId, type: 'wq/data-source', level: 'error', message: `【WQ·数据源实扫】启动失败：${e instanceof Error ? e.message : String(e)}` })
        }
      },
      async pollDsScan() {
        try {
          const { body } = await apiGet('/api/wq/ds-scan')
          if (!body || !body.ok) return
          const tail = Array.isArray(body.tail) ? body.tail : []
          const lastScan = this._scanTailLast || ''
          if (tail.length && tail[tail.length - 1] !== lastScan) {
            const idx = lastScan ? tail.indexOf(lastScan) : -1
            for (const line of tail.slice(idx >= 0 ? idx + 1 : Math.max(0, tail.length - 4))) wqLogLine(this.nodeId, 'wq/data-source', '【WQ·数据源实扫】' + line)
            this._scanTailLast = tail[tail.length - 1]
          }
          this.scanTail = tail
          if (body.running) {
            this.scanBusy = true
            this.scanNote = `扫描中（${body.regions || '全部非禁投区'}${body.delays ? `，delay ${body.delays}` : ''}）…`
          } else if (this.scanBusy) {
            this.scanBusy = false
            this.scanNote = body.exit_code === 0 ? '扫描完成 —— 目录刷新后看「实扫」列' : `扫描异常退出（码 ${body.exit_code}），看尾行定位`
            wqLog({ nodeId: this.nodeId, type: 'wq/data-source', level: body.exit_code === 0 ? 'info' : 'error', message: `【WQ·数据源实扫】${body.exit_code === 0 ? '完成' : `异常退出（码 ${body.exit_code}）`}` })
            this.catalogRows = []
            void this.loadCatalog()
          }
        } catch (e) { this.scanNote = `进度读不到：${e instanceof Error ? e.message : String(e)}` }
      },
      dsScanCombo() {
        this.scanRegions = this.dsRegion
        this.scanDelays = this.dsDelay === '' ? '' : this.dsDelay
        void this.startDsScan()
      },
      // ── scope 短名单预览（平台目录查询，需凭据；显式点击触发）──
      async previewShortlist() {
        if (this.previewBusy) return
        const ds = String(this.params.dataset_id || '').trim()
        if (!ds) { this.previewNote = '未指定数据集：先在参数栏「数据集」选择一个，再预览'; return }
        this.previewBusy = true
        this.previewNote = ''
        this.previewRows = []
        try {
          const { body } = await apiPost('/api/wq/digging', {
            discover_dataset: ds,
            discover_limit: Math.max(1, num(this.params.shortlist_size, 40)),
            discover_offset: 0,
            region: String(this.params.region || 'EUR'),
            universe: String(this.params.universe || 'TOP2500'),
            delay: 1,
          })
          const d = body && body.data
          if (body && body.ok && d && d.mode === 'discover' && Array.isArray(d.fields)) {
            this.previewRows = d.fields
            this.previewNote = `平台目录预览：${ds} 共 ${d.fields.length} 字段（仅目录查询，未提交任何仿真）`
          } else {
            this.previewNote = `预览不可用：${(body && body.error) || (d && d.note) || '未知'}（平台目录查询需凭据；离线候选以 wq/data-source 的目录为准）`
          }
        } catch (e) { this.previewNote = `预览失败：${e instanceof Error ? e.message : String(e)}` }
        finally { this.previewBusy = false }
      },
      // ── 储存器入队（准入 = 与发射同一份判据）──
      async enqueue() {
        const lines = this.fillText.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
        if (!lines.length) { this.fillResult = { ok: 0, dup: 0, rejected: [] }; return }
        const admitted = []
        const rejected = []
        for (const line of lines) {
          const r = screenForQueue(line)
          if (!r.ok) { rejected.push({ expr: line, reason: r.reason }); continue }
          admitted.push({
            expr: line,
            region: this.fillRegion,
            universe: this.fillUniverse,
            delay: num(this.fillDelay, 1) || 1,
            via: 'panel',
          })
        }
        if (!admitted.length) { this.fillResult = { ok: 0, dup: 0, rejected }; wqLog({ nodeId: this.nodeId, type: 'wq/vault', level: 'warn', message: `【WQ·表达式储存器】装配 0 条入队（${rejected.length} 条拒收）` }); return }
        try {
          const { body } = await apiPost('/api/run/wq/vault-queue', { add: admitted })
          if (!body || !body.ok) {
            this.fillResult = { ok: 0, dup: 0, rejected: [{ expr: '（共享队列写入失败）', reason: String((body && body.error) || '未知') }] }
            wqLog({ nodeId: this.nodeId, type: 'wq/vault', level: 'error', message: `【WQ·表达式储存器】共享队列写入失败：${String((body && body.error) || '未知')}` })
            return
          }
          this.fillResult = { ok: num(body.added, 0), dup: num(body.dup, 0), rejected }
          wqLog({ nodeId: this.nodeId, type: 'wq/vault', level: 'info', message: `【WQ·表达式储存器】装配入队：入队 ${num(body.added, 0)} · 重复 ${num(body.dup, 0)} · 拒收 ${rejected.length}` })
          void this.pollVaultLive()
        } catch (e) {
          this.fillResult = { ok: 0, dup: 0, rejected: [{ expr: '（共享队列写入失败）', reason: e instanceof Error ? e.message : String(e) }] }
          wqLog({ nodeId: this.nodeId, type: 'wq/vault', level: 'error', message: `【WQ·表达式储存器】共享队列写入失败：${e instanceof Error ? e.message : String(e)}` })
          return
        }
        this.fillText = ''
      },
      async removeVaultPending(id) {
        try {
          await apiPost('/api/run/wq/vault-queue', { remove_ids: [id] })
          wqLog({ nodeId: this.nodeId, type: 'wq/vault', level: 'info', message: `【WQ·表达式储存器】已从队列移除 1 条` })
        } catch { /* 轮询下一轮会如实报 */ }
        void this.pollVaultLive()
      },
      // 真提交：不可逆且吃当日额度 ⇒ 两段确认（第一次只 arm，第二次才发）。
      armSubmit(id) {
        this.submitArmId = this.submitArmId === id ? '' : id
      },
      async realSubmit(id) {
        if (!id || this.submitBusyId) return
        if (this.submitArmId !== id) { this.submitArmId = id; return }
        this.submitArmId = ''
        this.submitBusyId = id
        try {
          const { body } = await apiPost(`/api/wq/platform/alpha/${encodeURIComponent(id)}/submit`, {})
          const r = body || {}
          const okSubmit = r.ok === true || r.submitHttp === 200
          const why = String(r.error || (r.body ? (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) : '') || `提交失败（HTTP ${r.httpStatus || '?'}）`)
          this.submitLive = {
            ...this.submitLive,
            [id]: okSubmit
              ? { ok: true, status: String(r.platformStatus || ''), at: String(r.dateSubmitted || ''), url: String(r.webUrl || '') }
              : { ok: false, err: why },
          }
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: okSubmit ? 'info' : 'error', message: okSubmit
            ? `【WQ·真提交】${id} → 已提交${r.platformStatus ? `（平台态 ${r.platformStatus}）` : ''}`
            : `【WQ·真提交】${id} → ${why}` })
        } catch (e) {
          this.submitLive = { ...this.submitLive, [id]: { ok: false, err: e instanceof Error ? e.message : String(e) } }
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'error', message: `【WQ·真提交】${id} → ${e instanceof Error ? e.message : String(e)}` })
        } finally {
          this.submitBusyId = ''
        }
      },
      // ── Alpha 库表格 ──
      async loadDbRows() {
        const nid = this.nodeId
        this.dbLoading = true
        try {
          const sp = new URLSearchParams({
            limit: String(this.pageSize),
            offset: String((this.page - 1) * this.pageSize),
            order_by: `${this.sortKey} ${this.sortDir === 1 ? 'ASC' : 'DESC'}`,
          })
          if (this.filterRegion) sp.set('region', this.filterRegion)
          if (this.filterMinSharpe) sp.set('min_sharpe', String(this.filterMinSharpe))
          if (this.searchText.trim()) sp.set('q', this.searchText.trim())
          if (this.filterQuality === 'selected') sp.set('quality', 'selected')
          else if (this.filterQuality === 'archived') sp.set('quality', 'archived')
          else if (this.filterQuality === 'submitted') sp.set('submitted', '1')
          const { body } = await apiGet('/api/wq/alphas?' + sp.toString())
          if (body && body.ok) {
            this.dbRows = body.alphas || []
            this.dbTotal = body.total || 0
            const vc = body.view_counts
            this.dbViewCounts = vc && typeof vc.note === 'string' ? vc : null
            // 读库不碰 params（此前每次读库都重置 params → 触发整板重渲染 = 闪跳根因之二）
            DBROWS_MEM.set(nid, { rows: this.dbRows, total: this.dbTotal, viewCounts: this.dbViewCounts })
          }
        } catch { /* 后端暂不可达，保留旧页数据 */ }
        finally { this.dbLoading = false }
      },
      // ── Base 视图方法（kb-base-view 同款交互；数据源 /api/wq/alphas/view）──
      async loadBaseView(over) {
        this.baseBusy = true
        try {
          const { body } = await apiPost('/api/wq/alphas/view', {
            view: this.baseViewSel || '',
            q: this.baseQ,
            sort: over && over.sort !== undefined ? over.sort : (this.baseSortKey ? (this.baseSortDesc ? '-' : '') + this.baseSortKey : ''),
            groupBy: over && over.groupBy !== undefined ? over.groupBy : this.baseGroupBy,
          })
          if (!body || body.ok !== true) throw new Error(String((body && body.error) || '取数失败'))
          this.baseFeed = body
          this.baseErr = ''
          if (!this.baseViewSel && body.VIEW) this.baseViewSel = body.VIEW
          // 列宽持久层 → 响应式（重渲染不回弹的关键）
          try { this.baseColWidths = JSON.parse(localStorage.getItem(this.colWidthKey(body.VIEW)) || '{}') } catch { this.baseColWidths = {} }
          this._widthsOwner = body.VIEW
          this.basePage = 300
        } catch (e) {
          this.baseErr = String((e && e.message) || e || '取数失败')
        } finally { this.baseBusy = false }
      },
      pickBaseView(v) { this.baseViewSel = v; this.baseSortKey = ''; this.baseGroupBy = ''; void this.loadBaseView() },
      toggleSortBase(key) {
        if (this.baseSortKey === key) this.baseSortDesc = !this.baseSortDesc
        else { this.baseSortKey = key; this.baseSortDesc = false }
        void this.loadBaseView({ sort: (this.baseSortDesc ? '-' : '') + key })
      },
      async refreshDigJobs() {
        try { const { body } = await apiGet('/api/run/wq/digging/status'); if (body && body.ok) this.digJobs = Array.isArray(body.jobs) ? body.jobs : this.digJobs } catch { /* 后端暂不可达下轮再试 */ }
      },
      pickGroupBase(key) { this.baseGroupBy = key; void this.loadBaseView({ groupBy: key }) },
      // ── 列拖拽 / 列宽（判据 kb-col-order；持久化 localStorage，每视图一份）──
      colOrderKey(view) { return 'wq_alphas_base_colorder_' + String(view || '') },
      colWidthKey(view) { return 'wq_alphas_base_colwidth_' + String(view || '') },
      baseColOrderOf(view) {
        try { const v = JSON.parse(localStorage.getItem(this.colOrderKey(view)) || '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
      },
      baseColWidthOf(view) {
        // 响应式优先：拖宽即时写进 baseColWidths，Vue 重渲染按 vdom diff 不回弹；localStorage 只做跨启动持久化
        if (view && this._widthsOwner === view) return this.baseColWidths || {}
        try { const v = JSON.parse(localStorage.getItem(this.colWidthKey(view)) || '{}'); return (v && typeof v === 'object') ? v : {} } catch { return {} }
      },
      onColDragStart(view, key, ev) {
        this.colDrag = { view, key }
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; try { ev.dataTransfer.setData('text/plain', key) } catch { /* 旧壳无此 API */ } }
      },
      onColDrop(view, targetKey) {
        const from = this.colDrag && this.colDrag.view === view ? this.colDrag.key : null
        this.colDrag = null
        if (!from || from === targetKey) return
        // 判据 moveColumn：from 挪到 target 左侧；没动位置就不写
        const cur = this.baseColOrderOf(view)
        const moved = moveCol(cur.length ? cur : this.baseColsRaw.map((c) => c.key), from, targetKey, 'before')
        if (!moved) return
        localStorage.setItem(this.colOrderKey(view), JSON.stringify(moved))
        this.$forceUpdate()
      },
      startColResize(view, key, ev) {
        ev.preventDefault(); ev.stopPropagation()
        const th = ev.target.closest('th')
        if (!th) return
        const tableEl = th.closest('table')
        if (tableEl) tableEl.classList.add('is-resizing')
        this.colResizing = { view, key, th, startX: ev.clientX, startW: th.getBoundingClientRect().width }
        const move = (e2) => {
          const r = this.colResizing
          if (!r) return
          const w = Math.max(60, r.startW + (e2.clientX - r.startX))
          r.th.style.width = w + 'px'
          r.th.style.minWidth = w + 'px'
        }
        const up = () => {
          const r = this.colResizing
          if (r) {
            const widths = this.baseColWidthOf(r.view)
            widths[r.key] = Math.round(r.th.getBoundingClientRect().width)
            if (this._widthsOwner === r.view) this.baseColWidths = widths
            localStorage.setItem(this.colWidthKey(r.view), JSON.stringify(widths))
            this.colResizing = null
          }
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
          const tb = th.closest('table')
          if (tb) tb.classList.remove('is-resizing')
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      },
      cellTextOf(v) { return v === undefined || v === null ? '' : String(v) },
      toggleSort(key) {
        if (this.sortKey === key) this.sortDir = this.sortDir === 1 ? -1 : 1
        else { this.sortKey = key; this.sortDir = -1 }
        void this.loadDbRows()
      },
      gotoPage(p) {
        this.page = Math.min(Math.max(p, 1), Math.max(1, Math.ceil(this.dbTotal / this.pageSize)))
        void this.loadDbRows()
      },
      applyPageSize(v) {
        const n = Math.floor(Number(v))
        if (!Number.isFinite(n) || n < 1) return
        const clamped = Math.min(n, 5000)
        this.pageSize = clamped
        this.page = 1
        void this.loadDbRows()
      },
      async startBackfill() {
        this.backfillBusy = true
        this.backfillProgress = '0/0'
        wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'info', message: '【WQ·补数据】已受理（limit=20，逐条向平台补验读数，进度见轮询）' })
        try {
          const { body, ok } = await apiPost('/api/run/wq/backfill', { limit: 20 })
          if (!ok) { this.backfillNote = String((body && body.error) || '受理失败'); this.backfillBusy = false; wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'error', message: `【WQ·补数据】受理失败：${String((body && body.error) || '未知')}` }); return }
          this.backfillNote = String((body && body.note) || '已受理')
          this.backfillTick()
        } catch (e) {
          this.backfillNote = e instanceof Error ? e.message : String(e)
          this.backfillBusy = false
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'error', message: `【WQ·补数据】受理失败：${e instanceof Error ? e.message : String(e)}` })
        }
      },
      async backfillTick() {
        const { body } = await apiGet('/api/run/wq/backfill/status')
        if (!body) return
        if (body.running === false && !this.backfillBusy) return // 空闲静默：不写字段不触发渲染
        this.backfillProgress = `${num(body.done, 0)}/${num(body.total, 0)}`
        this.backfillNote = `写回 ${num(body.updated, 0)} · 平台未给 ${num(body.pending, 0)} · 失败 ${(Array.isArray(body.failed) ? body.failed.length : 0)}`
        // 只在「忙→闲」的跳变沿重拉表格（此前空闲也每 1.5s 重拉 = 表格闪跳根因）
        if (body.running === false && this.backfillBusy) {
          this.backfillBusy = false
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: num(body.failed, 0) + (Array.isArray(body.failed) ? body.failed.length : 0) > 0 ? 'warn' : 'info', message: `【WQ·补数据】完成：写回 ${num(body.updated, 0)} · 平台未给 ${num(body.pending, 0)} · 失败 ${(Array.isArray(body.failed) ? body.failed.length : 0)}` })
          await this.loadDbRows()
        }
      },
      // ── 账号同步（BRAIN 平台拉取 → 本地 Alpha 库）──
      async startPull() {
        if (this.pullRunning) return
        this.pullNote = ''
        try {
          const { body, ok } = await apiPost('/api/wq/alphas/pull/start', { mode: this.pullMode })
          if (!ok || !body || !body.ok) { this.pullNote = `启动失败：${(body && body.error) || '未知'}`; wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'error', message: `【WQ·阿尔法库拉取】启动失败：${(body && body.error) || '未知'}` }); return }
          this.pullRunning = true
          this.pullLog = []
          PULL_LOG_LASTLINE.delete(this.nodeId || 'alphas-db') // 新任务从零起游标
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'info', message: `【WQ·阿尔法库拉取】已启动（mode=${this.pullMode}）` })
          this.pullTick()
        } catch (e) { this.pullNote = `启动失败：${e instanceof Error ? e.message : String(e)}` }
      },
      async stopPull() {
        try { await apiPost('/api/wq/alphas/pull/stop', {}) } catch { /* 状态以轮询为准 */ }
        wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'info', message: '【WQ·阿尔法库拉取】已请求停止' })
        void this.refreshPullStatus()
      },
      async refreshPullStatus() {
        try {
          const { body } = await apiGet('/api/wq/alphas/pull/status')
          if (!body) return
          const wasRunning = this.pullRunning
          const running = !!body.running
          const log = Array.isArray(body.log) ? body.log : []
          // 值没变就不触发渲染（空闲轮询静默；此前空闲也每 2s 重拉整表 = 闪跳根因之三）
          const sig = JSON.stringify([running, log.length, log.length ? log[log.length - 1] : '', body.error, body.local_total, body.added, body.updated, body.skipped])
          if (sig === this._pullSig) return
          this._pullSig = sig
          // 拉取日志进左上角统一日志（logCenter）：逐行转发，环形滚动的旧行不重发。
          // 主进程广播排除发送窗 ⇒ 同窗的统一日志 UI 是否实时显示取决于壳（见 SHELL_FIX_RECOMMENDATION.md）；
          // 跨窗与重启回放（dump 500 条）在节点侧就能保证。
          this.forwardPullLogToCenter(log)
          this.pullRunning = running
          this.pullLog = log
          if (!running) {
            const added = num(body.added, 0)
            const upd = num(body.updated, 0)
            const skipped = num(body.skipped, 0)
            const scanned = num(body.pulled, 0)
            const vis = body.visible_total
            const arch = body.archived_total
            const all = body.local_total
            // 面上只留读数；「为什么不含归档」放 title（宪法 v1.2 §8.1：面板不留解释性长文）。
            this.pullNoteTitle = `扫描 ${scanned} · 新增 ${added} · 更新 ${upd} · 跳过 ${skipped}\n`
              + `列表可见 ${thousands(vis)} 条 / 归档差种 ${thousands(arch)} 条（默认不显示）/ 库内合计 ${thousands(all)} 条`
            const latest = body.latest
            if (body.error) {
              this.pullNote = `失败：${body.error}`
              wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'error', message: `【WQ·阿尔法库拉取】失败：${body.error}` })
            } else if (added + upd > 0) {
              // 有新行/改写行就切到「最新入库」第 1 页 —— 否则按别的列排序时，变更根本不在眼前。
              this.sortKey = 'discovered_at'; this.sortDir = -1; this.page = 1
              this.pullNote = `新增 ${added} · 更新 ${upd} · 扫描 ${scanned} ｜ 已按最新入库排序（可见 ${thousands(vis)} / 归档 ${thousands(arch)}）`
              wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: 'info', message: `【WQ·阿尔法库拉取】完成：新增 ${added} · 更新 ${upd} · 扫描 ${scanned}` })
            } else {
              // 真实场景（2026-12-02 用户报）：增量游标已到最新、平台没有新建 alpha，
              // 补扫那条又是本地已有 ⇒ 一行都没改。旧文案只写「完成」+ 巨大的库内总数，
              // 读起来像「更新过了」。这里把「没变」和最近的入库读数并排摆出来。
              this.pullNote = `新增 0 · 更新 0 · 扫描 ${scanned} ｜ 平台无更新`
                + (latest && latest.alpha_id
                  ? `；最新入库 ${latest.alpha_id} ${shortLocal(latest.discovered_at)} ${latest.status || ''}`.trimEnd()
                  : '')
            }
            if (wasRunning) void this.loadDbRows() // 只在「拉取刚结束」的跳变沿重拉表格
          }
        } catch { /* 后端暂不可达，下轮轮询再试 */ }
      },
      pullLogLineIsErr(l) { return /失败|错误|error|Error|HTTP \d{3}/.test(l) },
      forwardPullLogToCenter(log) {
        if (!Array.isArray(log) || !log.length) return
        // 尾行游标用**模块级**状态（nodeId 键控）：板重挂载（切页签往返）会重建实例，
        // 实例级 _pullLogLastLine 重置 ⇒ 首轮 refreshPullStatus 全量回放 ⇒ 同一批日志连发两遍
        // （2026-12-05 05:29 实测：拉取 5 条整批重复）。模块级游标让重挂载首查就跳过已转发行。
        const nid = this.nodeId || 'alphas-db'
        const last = PULL_LOG_LASTLINE.get(nid) || ''
        let from = 0
        if (last) {
          const idx = log.indexOf(last)
          from = idx >= 0 ? idx + 1 : 0 // 环形滚动把 last 挤出去时，从头补发总比丢行好
        }
        if (from >= log.length) return
        const fresh = log.slice(from)
        PULL_LOG_LASTLINE.set(nid, log[log.length - 1])
        for (const line of fresh) wqLogLine(nid, 'wq/alphas-db', '【WQ·阿尔法库拉取】' + line)
      },
      // ── 检查 / 提交（透传 wq_submit.py）──
      async wqOp(action, aid, force = false) {
        this.opBusy = action + ':' + aid
        try {
          const { body, ok } = await apiPost('/api/run/wq/op', { action, alpha_id: aid, force })
          const okFlag = !!(body && body.ok)
          const head = String((body && body.data && (body.data.note || body.data.status)) || (body && body.error) || (okFlag ? '完成' : '失败'))
          wqLog({ nodeId: this.nodeId, type: 'wq/alphas-db', level: okFlag ? 'info' : 'error', message: `【WQ·${action === 'submit' ? '真提交' : '平台核验'}】${aid} → ${head}` })
          if (action === 'submit' && body && body.ok) void this.refreshTodaySub()
        } finally { this.opBusy = '' }
      },
      // ── 点亮矩阵缓存直读（预览；点「刷新」才真拉平台）──
      async loadCachedMatrix() {
        if (this.cachedLoaded) return
        this.cachedLoaded = true
        try {
          const { body } = await apiPost('/api/wq/digging', { pyramid_cache: true })
          const d = body && body.data
          if (body && body.ok && d && d.mode === 'pyramid' && d.matrix_ok && Array.isArray(d.cells)) {
            // 逐格点亮时刻：缓存里叫 cell_meta（键 region|category|delay），摊到每格 last_updated
            const cm = (d.cell_meta && typeof d.cell_meta === 'object' && !Array.isArray(d.cell_meta)) ? d.cell_meta : {}
            this.cachedMatrix = d.cells.map((c) => {
              // 键与服务端归一后一致：大写区|大写类|裸 delay
              const k = `${String(c.region ?? '').toUpperCase()}|${String(c.category ?? '').toUpperCase()}|${String(c.delay ?? '').replace(/^d/i, '')}`
              const m = cm[k]
              return { ...c, last_updated: m && m.last_updated ? String(m.last_updated) : '' }
            })
            this.cachedMeta = {
              matrix_ok: true, stale: true,
              fetched_at: String(d.fetched_at || ''), source_count: num(d.source_count, 0),
              cell_cap: num(this.params.cell_cap, 3),
              categories: Array.isArray(d.categories) ? d.categories : [],
              market_grid: Array.isArray(d.market_grid) ? d.market_grid : [],
              quarter: d.quarter && typeof d.quarter === 'object' ? d.quarter : undefined,
              note: String(d.note || ''),
            }
          }
        } catch { /* 缓存预览拉不到就维持空态 */ }
      },
      /** 联网刷新矩阵（唯一会真打平台的入口）。
       *  为什么单独一个按钮、而不是让「运行」每次都去拉：pyramid 是 strategy / data-source
       *  的上游（workflow 边 e2/e24），canvas 跑任何下游节点都会先跑它 ⇒ 之前点「数据源」也
       *  要等平台分布拉完，看上去就是「只有点亮证据在跑」。现在执行器默认读缓存，要不要最新
       *  分布由用户在这一下决定（先拉平台落盘，再跑本节点把 outputs 按新快照重算）。 */
      async refreshMatrixLive() {
        if (this.matrixRefreshBusy) return
        this.matrixRefreshBusy = true
        this.runErr = ''
        wqLog({ nodeId: this.nodeId, type: 'wq/pyramid', level: 'info', message: '【WQ·点亮矩阵】开始联网刷新（向 BRAIN 平台拉实时分布，先拉平台落盘再重算本节点）' })
        try {
          const { body, ok } = await apiPost('/api/wq/digging', { pyramid_matrix: true })
          const d = body && body.data
          if (!ok || !body || !body.ok || !d || d.mode !== 'pyramid' || !d.matrix_ok) {
            const why = String((d && d.note) || (body && body.error) || '平台不可达（缓存未被覆盖）')
            this.runErr = '刷新失败：' + why
            wqLog({ nodeId: this.nodeId, type: 'wq/pyramid', level: 'error', message: `【WQ·点亮矩阵】刷新失败：${why}` })
            return
          }
          wqLog({ nodeId: this.nodeId, type: 'wq/pyramid', level: 'info', message: `【WQ·点亮矩阵】平台快照已落盘${d.note ? `（${d.note}）` : ''}，按新快照重算本节点` })
          this.cachedLoaded = false              // 让 loadCachedMatrix 重读刚落盘的快照
          await this.loadCachedMatrix()
          const ret = await invoke('shell_run', { targetIds: [this.nodeId] })
          if (ret === null) this.runErr = '平台快照已刷新，但当前宿主没有开放执行通道（__aziyaAutomation 缺失）—— 面板显示的是新快照，节点输出未更新'
          wqLog({ nodeId: this.nodeId, type: 'wq/pyramid', level: ret === null ? 'warn' : 'info', message: ret === null ? '【WQ·点亮矩阵】快照已刷新但执行通道缺失，节点输出未重算' : '【WQ·点亮矩阵】刷新完成，节点已按新快照重算' })
          await this.loadSnapshot()
        } catch (e) {
          this.runErr = '刷新失败：' + (e instanceof Error ? e.message : String(e))
          wqLog({ nodeId: this.nodeId, type: 'wq/pyramid', level: 'error', message: `【WQ·点亮矩阵】刷新失败：${e instanceof Error ? e.message : String(e)}` })
        } finally { this.matrixRefreshBusy = false }
      },
      // ── 格明细浮窗（按钮正下方弹出，Teleport 到 body）──
      placeCellPop() {
        const el = this.$refs.cellPopBtn
        if (!el || typeof el.getBoundingClientRect !== 'function') return
        const r = el.getBoundingClientRect()
        const vw = window.innerWidth, vh = window.innerHeight
        const width = Math.min(560, Math.max(320, vw - 24))
        const left = Math.min(Math.max(8, r.left), Math.max(8, vw - width - 8))
        const top = r.bottom + 4
        this.cellPopStyle = {
          top: `${Math.round(top)}px`, left: `${Math.round(left)}px`,
          width: `${Math.round(width)}px`, maxHeight: `${Math.max(180, Math.round(vh - top - 10))}px`,
        }
      },
      openCellPop() { this.placeCellPop(); this.cellPopOpen = true },
      closeCellPop() { this.cellPopOpen = false },
      toggleCellPop() { if (this.cellPopOpen) this.closeCellPop(); else this.openCellPop() },
      onCellPopOutside(e) {
        if (!this.cellPopOpen) return
        const t = e.target
        if (!t) return
        if (this.$refs.cellPopBtn && this.$refs.cellPopBtn.contains(t)) return
        const pop = document.querySelector('.wq-cell-pop')
        if (pop && pop.contains(t)) return
        this.closeCellPop()
      },
      onCellPopKey(e) { if (e.key === 'Escape') this.closeCellPop() },
      onCellPopReflow() {
        if (!this.cellPopOpen) return
        const el = this.$refs.cellPopBtn
        if (!el || typeof el.getBoundingClientRect !== 'function') return
        const r = el.getBoundingClientRect()
        if (r.bottom < 0 || r.top > window.innerHeight) { this.closeCellPop(); return }
        this.placeCellPop()
      },
      onPullLogKey(e) { if (e.key === 'Escape') this.closePullLogWin() },
    // ── 参数内联控件（工具条用；原左侧参数列拆除，2026-12-01 用户裁定）──
    paramInlineNodes(h, config, p) {
      const fields = config.fields || []
      const SKIP = { db: ['also_store_promising', 'limit'] } // db 工具条已有同款控件，防重复
      const skip = SKIP[this.business] || []
      const nodes = []
      for (const f of fields) {
        if (f.kind === 'textarea' || skip.includes(f.key)) continue
        // 覆盖类字段只在「跟随开局裁定」= false 时出现 —— 跟随中它们不生效，
        // 一直摆着就是「改了没反应」的假旋钮（2026-12-02 用户报的就是这个）。
        if (f.advanced && String(p.follow_directives || 'true') !== 'false') continue
        const cur = p[f.key] !== undefined ? p[f.key] : (f.options && f.options.length ? f.options[0] : '')
        let input
        // 布尔 combo（options 恰为 true/false 两枚）⇒ 胶囊开关（2026-12-09 用户令：布尔参数开关化）
        const boolCombo = f.kind === 'combo' && Array.isArray(f.options) && f.options.length === 2 && f.options.every((o) => o === 'true' || o === 'false')
        if (boolCombo) {
          input = (CONTROLS && typeof CONTROLS.toggle === 'function')
            ? CONTROLS.toggle({ value: String(cur) === 'true', title: f.title || f.label, onChange: (v) => this.setParam(f.key, v ? 'true' : 'false') })
            : h('span', { class: 'wq-board__muted' }, String(cur))
        }
        else if (f.kind === 'combo') input = select(h, cur, this.comboOptions(f), (v) => this.setParam(f.key, v), { title: f.label })
        else if (f.kind === 'number') input = numberInput(h, cur, (v) => this.setParam(f.key, v), { label: f.label || f.key, min: f.min, max: f.max, step: f.step })
        else input = textInput(h, cur, (v) => this.setParam(f.key, v), { placeholder: f.label })
        // 2026-12-09 统一规范：number 的参数名画进胶囊内，外部 plabel 不再重复；其它类型控件无内嵌名，label 保留
        nodes.push(h('span', { class: 'wq-board__pfield', title: f.title || f.label }, [
          f.kind === 'number' ? null : h('span', { class: 'wq-board__plabel' }, String(f.label || f.key)),
          input,
        ]))
      }
      // 跟随中时补一个只读提示：区/池/延迟/数据集以「开局指挥」本轮裁定为准，
      // 面板上不再重复摆一份（此前三处各存一份，改了只有一处生效）。
      if (fields.some((f) => f.advanced) && String(p.follow_directives || 'true') !== 'false') {
        nodes.push(h('span', {
          class: 'wq-board__pfield',
          title: '本轮区/池/延迟/数据集 = 「开局指挥」面板上那四格；要自己指定就把「跟随开局裁定」设为 false',
        }, [h('span', { class: 'wq-board__plabel' }, '口径：跟随开局裁定')]))
      }
      return nodes
    },
    renderBusiness(h, p, out, field) {
      const b = this.business
      const rows = []
      const table = (head, body) => h('table', { class: 'wq-board__table' }, [
        h('thead', null, [h('tr', null, head.map((x) => h('th', { class: 'wq-board__th' }, String(x))))]),
        h('tbody', null, body),
      ])

      if (b === 'state') {
        const s = this.wqState
        rows.push(h('div', { class: 'wq-board__cards' }, [
          this.card(h, '轮次', String(num(s.round))),
          this.card(h, '可提交', String((s.submittable || []).length)),
          this.card(h, '连败', String(num(s.no_pass_streak))),
          this.card(h, 'STOP 命中', `${this.stopProgress()}/3`),
        ]))
        const dec = asObj(field('decision'))
        const stop = asObj(field('stop'))
        rows.push(h('div', { class: 'wq-board__paths' }, [
          ...['A', 'B', 'C'].map((k) => h('span', { class: `wq-board__path ${s.path === k ? 'is-on' : ''}` },
            k === 'A' ? 'A 种子反推' : k === 'B' ? 'B 从零' : 'C 增强')),
          h('span', { class: `wq-board__path ${dec && dec.path === 'VAULT' ? 'is-on' : ''}` }, 'VAULT 复用'),
        ]))
        if (dec) {
          rows.push(h('div', { class: 'wq-board__state' },
            `开局裁定：path=${dec.path} 目标 ${dec.region}/${dec.universe}` +
            (dec.reuse && dec.reuse.length ? `（复用 ${dec.reuse.length} 条）` : '') +
            (dec.blocked_cells && dec.blocked_cells.length ? `；禁投 ${dec.blocked_cells.length} 格` : '')))
        }
        if (stop) rows.push(h('div', { class: 'wq-board__state' }, fmt(stop)))
        const pb = asObj(field('playbook'))
        if (pb) rows.push(this.renderPlaybook(h, pb))
      } else if (b === 'vault') {
        const hits = asArray(field('hits'))
        const skip = asObj(field('skip'))
        // asObj 对「没有这个输出」返回 null（不是 {}）—— 必须先兜底再取属性，
        // 否则未运行/无该端口时整个应用态工作区直接抛错（2026-12-02 用户报的就是这个）。
        const read = asObj(field('read')) || {}
        const fn = asObj(read.funnel) || {}
        // 合并「读取阿尔法数据库」后的第一行读数：这一轮到底从哪儿拿了多少条。
        if (read.source) {
          const srcTxt = read.source === 'upstream'
            ? `上游候选池 ${num(read.scanned)} 条`
            : `自读本地 Alpha 库 ${num(read.scanned)} 条（库内共 ${num(read.total)} 条，取前 ${num(read.cap)}）`
          const funnelTxt = fn.pool_in
            ? ` → 未提交 ${num(fn.status_ok)} → 过夏普 ${num(fn.sharpe_ok)} → 过换手 ${num(fn.turnover_ok)} → 过相关 ${num(fn.corr_ok)} → 可复用 ${num(read.eligible)}`
            : ''
          rows.push(h('div', { class: 'wq-board__state' }, [srcTxt, funnelTxt]))
        }
        if (hits.length) {
          rows.push(table(['alpha_id', 'sharpe', 'yearly_ok', '表达式'],
            hits.map((x, i) => h('tr', { key: i }, [
              h('td', null, String(x.alpha_id || x.id || '')),
              h('td', null, String(x.sharpe ?? '')),
              h('td', null, String(x.yearly_ok ?? '')),
              h('td', { class: 'wq-board__expr', title: String(x.expression || '') }, String(x.expression || '')),
            ]))))
        } else {
          // 过了机械门但缺年度证据的那批要看得见 —— 否则「筛出 10 条」和「一条没有」在界面上长得一样。
          const cands = asArray(field('candidates'))
          if (cands.length) {
            rows.push(h('div', { class: 'wq-board__state' }, `过完四道机械门的候选 ${cands.length} 条 —— 全部缺年度数据期证据，不能直通复用（红线 8）`))
            rows.push(table(['alpha_id', 'sharpe', '换手', '区', '状态', '表达式'],
              cands.map((x, i) => h('tr', { key: i }, [
                h('td', null, [h('code', { class: 'wq-board__code' }, String(x.alpha_id || ''))]),
                h('td', null, [h('strong', { style: { color: this.sharpeColor(x.sharpe) } }, x.sharpe != null ? Number(x.sharpe).toFixed(2) : '-')]),
                h('td', null, x.turnover != null ? Number(x.turnover).toFixed(2) : '-'),
                h('td', null, String(x.region || '-')),
                h('td', null, '待补年度校验'),
                h('td', { class: 'wq-board__expr', title: String(x.expression || '') }, String(x.expression || '')),
              ]))))
          }
        }
        if (skip) {
          const hasCand = asArray(field('candidates')).length > 0
          rows.push(h('div', { class: 'wq-board__empty' },
            hasCand
              ? `无「可直接复用」候选 → 本轮按 S0 从零挖掘；上表那几条若人工补到年度证据，可改走复用通道`
              : `本轮无候选 → 回 S0 从零挖掘（${skip.reason || ''}）`))
        }
        if (!hits.length && !skip && !read.source) rows.push(h('div', { class: 'wq-board__empty' }, '点右上「运行本节点」读本地 Alpha 库'))
      } else if (b === 'pyramid') {
        const dm = this.displayMatrix
        const dmeta = this.displayMeta
        // 唯一的联网入口：平时运行只读盘上快照，秒回；要最新分布才点这里。
        rows.push(h('div', { class: 'wq-board__toolbar' }, [
          button(h, this.matrixRefreshBusy ? '拉平台中…' : '联网刷新矩阵', () => this.refreshMatrixLive(), {
            disabled: this.matrixRefreshBusy,
            title: '从平台拉 Pyramid 分布（约 30–60 秒），落盘后按新快照重算目标格。日常运行不点这个，只读本地快照',
          }),
        ]))
        if (dm.length) {
          // 统计口径（2026-12-02）：本季提交 = quarter.in_scope；累计扫描 = source_count。
          // 这两个数此前只在「非 stale」分支显示，缓存快照时用户就看不到总量。
          const stat = dmeta && dmeta.quarter
            ? `本季 ${dmeta.quarter.label} 已提交 ${dmeta.quarter.in_scope} 条（累计扫描 ${dmeta.source_count || dmeta.quarter.scanned || 0} 条，跨季 ${dmeta.quarter.dropped || 0} 条不计）`
            : `已提交 alpha ${(dmeta && dmeta.source_count) || 0} 条`
          rows.push(h('div', { class: `wq-board__state ${dmeta && dmeta.stale ? 'is-stale' : ''}` },
            dmeta && dmeta.stale
              ? `${dmeta.note || `缓存快照（${dmeta.fetched_at || '时刻未知'}）—— 非实时，点「联网刷新矩阵」拉平台最新`} · ${stat} · ${dm.length} 格`
              : `快照 ${(dmeta && dmeta.fetched_at) || ''} · ${stat} · ${dm.length} 格`))
          const cols = this.matrixColumns
          const groups = this.matrixRegionGroups
          const mrows = this.matrixRows
          rows.push(h('div', { class: 'wq-board__mwrap' }, [
            h('table', { class: 'wq-board__table wq-board__matrix' }, [
              h('thead', null, [
                h('tr', null, [h('th', { rowspan: 2, class: 'wq-board__mcat' }, 'Category'),
                  ...groups.map((g) => h('th', { colspan: g.span, key: g.region }, g.region))]),
                h('tr', null, cols.map((c, i) => h('th', { class: 'wq-board__mdelay', key: 'dc' + i }, String(c.delay)))),
              ]),
              h('tbody', null, mrows.map((cat) => h('tr', { key: cat.id }, [
                h('td', { class: 'wq-board__mcat' }, String(cat.name)),
                ...cols.map((col, i) => {
                  const cell = this.matrixCell(col.region, col.delay, cat.id)
                  const age = this.cellAgeTag(cell)
                  const when = cell.lastUpdated ? String(cell.lastUpdated).slice(0, 16).replace('T', ' ') : '无变更记录'
                  return h('td', {
                    class: `wq-board__mcell ${this.matrixCellClass(cell)}`,
                    key: 'cell' + i,
                    title: `${col.region}/D${col.delay}/${cat.id} = ${cell.count} / 上限 ${cell.cap}\n最近点亮：${when}`,
                  }, [
                    String(cell.count),
                    age ? h('span', { class: 'wq-board__mcell-age' }, age) : null,
                  ])
                }),
              ]))),
            ]),
          ]))
        }
        if (!dm.length && !this.cellDetails.length) {
          rows.push(h('div', { class: 'wq-board__empty' }, '还没有矩阵快照 —— 点上方「联网刷新矩阵」拉取'))
        } else if (!dm.length) {
          rows.push(h('div', { class: 'wq-board__empty' }, `本轮算出 ${this.cellDetails.length} 格明细 —— 点状态条「格明细」看`))
        }
      } else if (b === 'catalog') {
        rows.push(this.renderCatalog(h))
      } else if (b === 'directive') {
        rows.push(h('div', { class: 'wq-board__toolbar' }, [
          button(h, this.previewBusy ? '预览中…' : '预览字段', () => this.previewShortlist(), { disabled: this.previewBusy, title: '按当前数据集从平台目录列字段（需凭据；仅目录查询，不提交仿真）。数据集生效优先级：当轮裁定 ＞ 目录首选 ＞ 面板值' }),
        ]))
        if (this.previewRows.length) {
          rows.push(table(['字段', '说明', '数据集', '类型'],
            this.previewRows.map((f, i) => h('tr', { key: 'p' + i }, [
              h('td', null, String(f.id || '')),
              h('td', { class: 'wq-board__expr', title: String(f.name || '') }, String(f.name || '')),
              h('td', null, String(f.dataset || '')),
              h('td', null, String(f.type || '')),
            ]))))
        }
        if (this.previewNote) rows.push(h('div', { class: 'wq-board__state' }, this.previewNote))
        const fields = asArray(field('fields'))
        if (fields.length) {
          rows.push(table(['字段', '依据'],
            fields.map((f, i) => h('tr', { key: i }, [
              h('td', null, String(f.name || '')),
              h('td', null, String(f.reason || '')),
            ]))))
        } else {
          rows.push(h('div', { class: 'wq-board__empty' }, '无字段建议（数据源未配置）'))
        }
      } else if (b === 'exprs') {
        const exprs = asArray(field('exprs'))
        for (const e of exprs) {
          rows.push(h('div', { class: 'wq-board__row' }, [
            h('code', null, String(e.expr || '')),
            h('span', { class: 'wq-board__muted' }, String(e.claim || '')),
          ]))
        }
        const div = asObj(field('diversity'))
        if (div) {
          rows.push(h('div', { class: `wq-board__state ${div.ok ? 'is-pass' : 'is-fail'}` },
            `多样性自查：族 ${div.skeleton_families} / 算子 ${(div.distinct_operators || []).join(',')} — ${div.ok ? '通过' : '待改善'}` +
            (div.issues && div.issues.length ? `（${div.issues.join('；')}）` : '')))
        }
        if (!exprs.length && !div) rows.push(h('div', { class: 'wq-board__empty' }, '运行工作流后产出候选表达式集'))
      } else if (b === 'launcher') {
        rows.push(this.renderLauncher(h))
      } else if (b === 'digging') {
        const batch = asArray(field('result'))
        if (batch.length) {
          rows.push(table(['alpha_id', 'sharpe', 'fitness', '表达式'],
            batch.map((a, i) => h('tr', { key: i }, [
              h('td', null, String(a.alpha_id || '')),
              h('td', null, String(a.sharpe ?? '')),
              h('td', null, String(a.fitness ?? '')),
              h('td', { class: 'wq-board__expr', title: String(a.expression || '') }, String(a.expression || '')),
            ]))))
        } else {
          rows.push(h('div', { class: 'wq-board__empty' }, '投测结果落本表；进行中看统一日志'))
          if (Array.isArray(this.digJobs) && this.digJobs.length) {
            rows.push(h('div', { class: 'wq-board__row', style: { flexDirection: 'column', alignItems: 'stretch', gap: 'var(--an-space-0)' } },
              this.digJobs.slice(0, 5).map((j, i) => h('div', { key: i, class: 'wq-board__muted', style: { color: j.state === 'failed' || j.state === 'interrupted' ? 'var(--an-warning)' : 'inherit' } },
                `${j.id} · ${j.state} · ${j.n_exprs || 0} 条${j.simulated ? ' · simulated' : ''}${j.error ? ' · ' + String(j.error).slice(0, 60) : ''}`))))
          }
        }
      } else if (b === 'gate') {
        const sub = asArray(field('submittable'))
        const pro = asArray(field('promising'))
        const rej = asArray(field('reject'))
        rows.push(h('div', { class: 'wq-board__lanes' }, [
          h('div', { class: 'wq-board__lane is-sub' }, [
            h('strong', null, `SUBMITTABLE ${sub.length}`),
            ...sub.map((a, i) => h('div', { class: 'wq-board__mini', key: 's' + i }, String(a.alpha_id || ''))),
          ]),
          h('div', { class: 'wq-board__lane is-pro' }, [
            h('strong', null, `PROMISING ${pro.length}`),
            ...pro.map((a, i) => h('div', { class: 'wq-board__mini', key: 'p' + i }, String(a.alpha_id || ''))),
          ]),
          h('div', { class: 'wq-board__lane is-rej' }, [
            h('strong', null, `REJECT ${rej.length}`),
            ...rej.map((a, i) => h('div', { class: 'wq-board__mini', key: 'r' + i }, [
              String(a.alpha_id || ''), ' ', h('span', { class: 'wq-board__muted' }, String(a.failure_category || '')),
            ])),
          ]),
        ]))
      } else if (b === 'harden') {
        const conf = asArray(field('confirmed'))
        const down = asArray(field('downgrade'))
        rows.push(h('div', { class: 'wq-board__cards' }, [
          this.card(h, 'CONFIRMED', String(conf.length)),
          this.card(h, '降级', String(down.length)),
        ]))
        for (const a of down) rows.push(h('div', { class: 'wq-board__row is-fail' }, h('span', null, String(a.reason || ''))))
      } else if (b === 'repair') {
        const variants = asArray(field('variants'))
        if (variants.length) {
          rows.push(table(['父', '策略', '变体表达式'],
            variants.map((v, i) => h('tr', { key: i }, [
              h('td', null, String(v.parent_id || '')),
              h('td', null, String(v.strategy || '')),
              h('td', { class: 'wq-board__expr', title: String(v.expr || '') }, String(v.expr || '')),
            ]))))
        } else {
          rows.push(h('div', { class: 'wq-board__empty' }, '变体待生成（冻结核心字段 / 参数扰动）'))
        }
      } else if (b === 'submit') {
        const res = asArray(field('result'))
        const forb = asArray(field('forbidden'))
        rows.push(h('div', { class: 'wq-board__cards' }, [
          this.card(h, '已记账·本地', String(res.length)),
          this.card(h, '门禁', String(forb.length)),
        ]))
        // 状态行（不是说明段）：口径必须显性——这一步只记账，没向平台提交任何东西。
        const doneN = Object.keys(this.submitLive).filter((k) => this.submitLive[k] && this.submitLive[k].ok).length
        rows.push(h('div', { class: 'wq-board__row' }, [
          h('span', { class: 'wq-board__muted', style: { color: 'var(--an-warning)' } }, '⚠ 本地记账·未向平台提交（真提交走下方逐条「真提交」按钮，两段确认）'),
          h('span', null, `格位来源 ${String(field('grid_source') || 'none')} · 单区上限 ${p.per_region_limit ?? 3}${doneN ? ` · 本次真提交 ${doneN} 条` : ''}`),
        ]))
        // 真提交出口：每条一次、两段确认（不可逆、吃当日额度）；不提交就仍是本地记账。
        for (const a of res) {
          const aid = String(a.alpha_id || a.id || '')
          const live = this.submitLive[aid]
          const armed = this.submitArmId === aid
          const busy = this.submitBusyId === aid
          rows.push(h('div', { class: 'wq-board__row' }, [
            h('span', { class: 'wq-board__muted' }, aid || '—'),
            h('span', null, `s=${String(a.sharpe ?? '-')} f=${String(a.fitness ?? '-')}`),
            button(h, busy ? '提交中…' : armed ? '确认提交（不可逆）' : '真提交', () => this.realSubmit(aid),
              { disabled: busy || !aid, title: '向平台 POST /alphas/{id}/submit：不可逆、吃当日额度（每天 4 条）' }),
            live ? h('span', { style: { color: live.ok ? 'var(--an-success)' : 'var(--an-danger-fg)' } },
              live.ok ? `已提交${live.status ? `（${live.status}）` : ''}${live.at ? ` · ${live.at}` : ''}` : `失败：${live.err}`) : null,
          ]))
        }
        for (const a of forb) rows.push(h('div', { class: 'wq-board__row is-fail' }, h('span', null, `${a.alpha_id || ''} — ${a.reason || ''}`)))
      } else if (b === 'memory') {
        const s = this.wqState
        const patch = asObj(field('state'))
        const lessons = asArray(field('lessons'))
        rows.push(h('div', { class: 'wq-board__cards' }, [
          this.card(h, '下一轮', String(num(s.round) + 1)),
          this.card(h, '连败', String(num(s.no_pass_streak))),
          this.card(h, '排除族', String((s.excluded_datasets || []).length)),
        ]))
        if (patch) {
          rows.push(h('div', { class: 'wq-board__state' },
            `结算补丁：round=${patch.round} · streak=${patch.no_pass_streak} · 新增可提交 ${patch.submittable_delta} · 族计数 ${Object.keys(patch.family_pass_count || {}).length}`))
        }
        for (const l of lessons) {
          rows.push(h('div', { class: 'wq-board__row' }, [
            h('span', { class: 'wq-board__muted' }, 'lesson'),
            h('span', null, String(l)),
          ]))
        }
        if (!patch && !lessons.length) rows.push(h('div', { class: 'wq-board__empty' }, '运行到本节点 → 进入下一轮'))
      } else if (b === 'db') {
        rows.push(this.renderDb(h))
      } else if (b === 'readalpha') {
        const src = asArray(field('DOCS'))
        rows.push(h('div', { class: 'wq-board__state' }, ['候选池 ', h('strong', null, String(src.length)), ' 条（喂「WQ 库内优选」）']))
        if (src.length) {
          rows.push(h('div', { class: 'wq-board__table--wrap' }, [
            table(['ID', 'Sharpe', 'Fit', 'Turn', '区', '表达式'],
              src.slice(0, 30).map((r, i) => h('tr', { key: i }, [
                h('td', null, [h('code', { class: 'wq-board__code' }, String(r.alpha_id || ''))]),
                h('td', null, [h('strong', { style: { color: this.sharpeColor(r.sharpe) } }, r.sharpe != null ? Number(r.sharpe).toFixed(2) : '-')]),
                h('td', null, r.fitness != null ? Number(r.fitness).toFixed(2) : '-'),
                h('td', null, r.turnover != null ? Number(r.turnover).toFixed(2) : '-'),
                h('td', null, String(r.region || '-')),
                h('td', { class: 'wq-board__expr', title: String(r.expression || '') }, String(r.expression || '')),
              ]))),
          ]))
        } else {
          rows.push(h('div', { class: 'wq-board__empty' }, 'Alpha 库为空 — 跑挖掘引擎并入库'))
        }
      } else {
        rows.push(h('div', { class: 'wq-board__empty' }, `${config.title}：应用态面板`))
      }
      return rows
    },
    card(h, label, value) {
      return h('div', { class: 'wq-board__card' }, [h('strong', null, label), h('span', null, value)])
    },
    sharpeColor(v) {
      const n = Number(v)
      if (n >= 1.5) return 'var(--an-success)'
      if (n >= 1.25) return 'var(--an-warning)'
      return 'var(--an-muted-foreground)'
    },
    stopProgress() {
      const s = this.wqState
      let hit = 0
      if ((s.submittable || []).length >= num(this.params.target_submittable, 1)) hit++
      if (num(s.no_pass_streak) >= num(this.params.streak_threshold, 3)) hit++
      if (num(s.round) >= num(this.params.max_rounds, 10)) hit++
      return hit
    },
    // ── 子区块渲染 ──
    renderPlaybook(h, pb) {
      const cards = Array.isArray(pb.cards) ? pb.cards : []
      const excluded = Array.isArray(pb.excluded_routes) ? pb.excluded_routes : []
      const walls = Array.isArray(pb.wall_keys) ? pb.wall_keys : []
      const checklist = Array.isArray(pb.operator_checklist) ? pb.operator_checklist : []
      const kids = []
      if (pb.unreadable === true) {
        kids.push(h('div', { class: 'wq-board__state' }, '方法卡读不出来'))
      }
      if (cards.length) {
        kids.push(h('div', { class: 'wq-board__mini' }, [
          h('strong', null, '已验证路线'),
          ...cards.map((c, i) => h('div', { class: 'wq-board__row', key: i }, [
            h('span', null, [String(c.title || c.id || ''), h('span', { class: 'wq-board__muted' }, ` · ${c.status || ''}`)]),
            h('span', { class: 'wq-board__muted' }, String(c.universe_hint || c.region || '')),
          ])),
          ...cards.map((c, i) => h('div', { class: 'wq-board__state', key: (c.id || '') + '_ev' }, [
            `信号锚：${c.signal_anchor || '—'}`,
            h('br'),
            h('span', { class: 'wq-board__muted' }, `证据：${c.evidence || '—'}`),
            c.known_blockers && c.known_blockers.length ? `；已知墙：${c.known_blockers.join('、')}` : '',
          ])),
        ]))
      }
      if (excluded.length) {
        kids.push(h('div', { class: 'wq-board__mini' }, [
          h('strong', null, '已排除（别重走）'),
          ...excluded.map((e, i) => h('div', { class: 'wq-board__state', key: i },
            `${e.claim || ''}：${e.conclusion || ''}${e.fix_required_first ? `；先修：${e.fix_required_first}` : ''}`)),
        ]))
      }
      if (walls.length) {
        kids.push(h('div', { class: 'wq-board__mini' }, [
          h('strong', null, '撞过的墙'),
          ...walls.map((w, i) => h('div', { class: 'wq-board__state', key: i },
            `${w.wall || ''} — ${w.meaning || ''}${w.fixes && w.fixes.length ? `；修法：${(w.fixes[0] || {}).fix || '—'}` : ''}`)),
        ]))
      }
      if (checklist.length) {
        kids.push(h('div', { class: 'wq-board__mini' }, [
          h('strong', null, '本轮检查单'),
          ...checklist.map((c, i) => h('div', { class: 'wq-board__state', key: i }, typeof c === 'string' ? c : fmt(c))),
        ]))
      }
      if (pb.updated_at) kids.push(h('div', { class: 'wq-board__muted', style: { paddingTop: 'var(--an-space-0)' } }, `方法卡版本 ${pb.updated_at}`))
      return h('details', { class: 'wq-board__details' }, [
        h('summary', null, `本轮可选方法（${pb.region || '—'} · 已验证 ${cards.length} · 已排除 ${excluded.length}）`),
        ...kids,
      ])
    },
    renderCatalog(h) {
      const kids = []
      // 2026-12-02 收口（用户报「区域/股票池/延迟各有两个」）：页面上只留一套可见控件。
      // 「扫描区/扫描 delay」是**维护动作**（去平台探字段，耗凭据），不是每轮都要调的旋钮，
      // 收进折叠；「浏览筛选」只筛下表、不改节点输出，也收进折叠。执行口径只在参数栏一处。
      kids.push(h('div', { class: 'wq-board__toolbar' }, [
        button(h, this.scanBusy ? '扫描中…' : '扫描字段', () => this.startDsScan(), { disabled: this.scanBusy, title: '拿本账号凭据逐数据集探平台 /data-fields，落盘' }),
        button(h, '扫描此组合', () => this.dsScanCombo(), { disabled: this.scanBusy || (!this.dsRegion && !this.dsDelay), title: '只扫当前浏览筛选选中的区/delay 组合' }),
        h('span', { class: 'wq-board__muted' }, this.scanNote),
      ]))
      kids.push(h('details', { class: 'wq-board__details' }, [
        h('summary', null, `扫描范围设置（区 ${this.scanRegions || '全部可投区'} · delay ${this.scanDelays || '各集默认'}）`),
        h('div', { class: 'wq-board__toolbar' }, [
          textInput(h, this.scanRegions, (v) => { this.scanRegions = v }, { placeholder: '扫描区（空=全部非禁投区）', style: 'width:10.625rem' }),
          textInput(h, this.scanDelays, (v) => { this.scanDelays = v }, { placeholder: 'delay（如 0,1；空=各集默认）', style: 'width:9.375rem' }),
        ]),
      ]))
      if (this.scanTail.length) {
        kids.push(h('div', { class: 'wq-board__table--wrap', style: { maxHeight: '6.875rem', overflow: 'auto', flex: 'none' } },
          h('pre', { class: 'wq-board__scanlog' }, this.scanTail.slice(-8).join('\n'))))
      }
      const st = this.dsStats
      kids.push(h('div', { class: 'wq-board__cards' }, [
        this.card(h, '区域', String(st.regions)),
        this.card(h, '股票池', String(st.universes)),
        this.card(h, '延迟档', String(st.delays)),
        this.card(h, '中性化', String(st.neuts)),
        this.card(h, '实扫可用', String(st.usable)),
        this.card(h, '目录总数', String(st.catalogTotal)),
      ]))
      // 浏览筛选：只影响下面那张表和 chip 云，不影响节点输出。
      // 折叠起来是为了不再和参数栏的「区域/股票池/延迟」看着像两套一样的东西。
      kids.push(h('details', { class: 'wq-board__details' }, [
        h('summary', null, `浏览筛选（${this.dsRegion || '全区'} / D${this.dsDelay === '' ? '*' : this.dsDelay} / ${this.dsUniverse || '全池'}${this.dsNeut ? ' / ' + this.dsNeut : ''}）— 只筛下面的表，不改节点输出`),
        h('div', { class: 'wq-board__toolbar' }, [
          select(h, this.dsRegion, [{ value: '', label: '区域·全部' }, ...this.dsOpts('region').map((r) => ({ value: r, label: r + ' (' + (this.dsRegionCount.get(r) ?? 0) + ')' }))], (v) => { this.dsRegion = v }, { title: '区域 region' }),
          select(h, this.dsDelay, [{ value: '', label: '延迟·全部' }, ...this.dsOpts('delay').map((d) => ({ value: d, label: 'D' + d }))], (v) => { this.dsDelay = v }, { title: '延迟 delay' }),
          select(h, this.dsUniverse, [{ value: '', label: '股票池·全部' }, ...this.dsOpts('universe')], (v) => { this.dsUniverse = v }, { title: '股票池 universe' }),
          select(h, this.dsNeut, [{ value: '', label: '中性化·全部' }, ...this.dsOpts('neut')], (v) => { this.dsNeut = v }, { title: '中性化 neutralization' }),
          searchInput(h, this.dsSearch, (v) => { this.dsSearch = v }, { placeholder: '搜索数据集…（按名 / ID）', style: 'flex:1;min-width:8.125rem' }),
          button(h, '清空筛选', () => this.dsClearFilters(), { title: '清空全部浏览筛选/搜索' }),
        ]),
      ]))
      kids.push(h('div', { class: 'wq-board__state' }, [
        '该组合下可用数据集 ', h('span', { class: 'wq-board__num' }, String(this.dsChips.length)), ' 个',
        (this.dsRegion || this.dsDelay !== '' || this.dsUniverse || this.dsNeut)
          ? `（${this.dsRegion || '全区'} / D${this.dsDelay === '' ? '*' : this.dsDelay} / ${this.dsUniverse || '全池'}）` : '',
        this.dsDataset ? `· 已选 ${this.dsDataset}` : '',
      ]))
      if (this.dsChips.length) {
        kids.push(h('div', { class: 'wq-board__chips' },
          this.dsChips.map((c) => h('button', {
            class: `wq-board__chip ${this.dsDataset === c.id ? 'is-on' : ''}`,
            key: c.id,
            type: 'button',
            title: `${c.id} · ${c.name || '未命名'} · 本账号实扫 ${c.n} 字段`,
            onClick: () => { this.dsDataset = this.dsDataset === c.id ? '' : c.id },
          }, [c.id, ' ', h('span', { class: 'wq-board__num' }, String(c.n))]))))
      } else {
        kids.push(h('div', { class: 'wq-board__empty' }, '该组合下还没有实扫有字段的数据集 — 未扫的区点「扫描字段」跑真扫描；扫过为 0 的说明账号不可用/已下架，不显示'))
      }
      if (this.dsRows.length) {
        kids.push(h('div', { class: 'wq-board__table--wrap' }, [
          h('table', { class: 'wq-board__table' }, [
            h('thead', null, [h('tr', null, ['数据集', '名称', '区/池/D', '实扫字段', '各延迟', '中性化'].map((x) => h('th', { class: 'wq-board__th' }, x)))]),
            h('tbody', null, this.dsRows.slice(0, 40).map((d, i) => h('tr', { key: i }, [
              h('td', null, [h('code', { class: 'wq-board__code' }, String(d.dataset || ''))]),
              h('td', { class: 'wq-board__expr', title: String(d.name || '') }, String(d.name || '-')),
              h('td', null, `${d.region || ''}/${d.universe || '-'}/D${d.delay ?? '-'}`),
              h('td', { title: `实扫时刻 ${String(d.scanned_at || '')}` }, [
                h('span', { class: 'wq-board__num' }, String(d.scanned_fields ?? '')),
                h('span', { class: 'wq-board__muted' }, ' ' + String(d.scanned_at || '').slice(5, 16)),
              ]),
              h('td', { title: '各 delay 实测字段数（-1=探测失败）' }, this.fmtDelays(d.scanned_delays)),
              h('td', { class: 'wq-board__expr', title: (d.neutralizations || []).join('/') }, (d.neutralizations || []).join('/') || '-'),
            ]))),
          ]),
        ]))
      }
      kids.push(h('div', { class: 'wq-board__state', title: '节点运行后的 datasets 输出端口（喂「WQ 范围探索」PATH_B）' },
        `节点输出（喂范围探索 PATH_B）：${asArray(this.outputsLive.datasets).length} 行 = 节点参数的筛选结果；面板浏览不改输出`))
      return kids
    },
    renderLauncher(h) {
      const kids = []
      kids.push(h('div', { class: 'wq-board__fill' }, [
        textArea(h, this.fillText, (v) => { this.fillText = v }, { rows: 4, placeholder: 'rank(ts_delta(close, 5))\nts_zscore(volume, 66)' }),
        h('div', { class: 'wq-board__fill-row' }, [
          h('label', { class: 'wq-board__label' }, '区域'),
          textInput(h, this.fillRegion, (v) => { this.fillRegion = v }, { class: 'wq-board__fill-input', style: 'width:5.375rem' }),
          h('label', { class: 'wq-board__label' }, '宇宙'),
          textInput(h, this.fillUniverse, (v) => { this.fillUniverse = v }, { class: 'wq-board__fill-input', style: 'width:6rem' }),
          h('label', { class: 'wq-board__label' }, '延迟'),
          textInput(h, this.fillDelay, (v) => { this.fillDelay = v }, { class: 'wq-board__fill-input', style: 'width:3.5rem' }),
          button(h, '入队', () => this.enqueue(), { disabled: !this.fillText.trim() }),
        ]),
        this.fillResult ? h('div', { class: `wq-board__row ${this.fillResult.ok ? 'is-pass' : 'is-fail'}` }, [
          h('span', { class: 'wq-board__muted' }, [
            `入队 ${this.fillResult.ok} 条`,
            this.fillResult.dup ? `（另有 ${this.fillResult.dup} 条已在队列里，跳过）` : '',
            this.fillResult.rejected.length ? ` · ${this.fillResult.rejected.length} 条未入池：` : '',
          ]),
          ...this.fillResult.rejected.map((r, i) => h('div', { class: 'wq-board__state', key: 'fr' + i }, [
            h('code', { class: 'wq-board__expr' }, String(r.expr)), ` — ${r.reason}`,
          ])),
        ]) : null,
      ]))
      const vl = this.vaultLive || {}
      const pending = vl.pending_items || []
      kids.push(h('div', { class: 'wq-board__mini' }, [
        h('div', { class: 'wq-board__fill-head' }, [
          h('strong', null, '储存器队列（CLI / autopilot）'),
          h('span', { class: 'wq-board__muted' },
            `${pending.length} 条待发射${vl.autopilot ? ` · 攒够 ${vl.autopilot.min_batch} 发` : ''}`),
          this.sharedState ? h('span', { class: 'wq-board__muted' }, ` · 共享队列 ${this.sharedState}`) : null,
        ]),
        // 台账可视（2026-12-04）：inflight 批次没人结算就一直挂着（CLI 才写结算行），必须能看见
        (() => {
          const ledger = Array.isArray((this.outputsLive || {}).ledger) ? (this.outputsLive || {}).ledger : []
          const inflight = ledger.filter((r) => String(r.state || '') === 'inflight').length
          const active = num(vl.active_count, 0)
          const settle = num(vl.settled_pending_collect, 0)
          return (inflight || active || settle) ? h('div', { class: 'wq-board__muted', style: { padding: '0 var(--an-space-1) var(--an-space-0)' } },
            `在途：本节点台账 ${inflight} · CLI 活动批 ${active} · 待回收 ${settle}`) : null
        })(),
        h('div', { class: 'wq-board__qlist' }, pending.length
          ? pending.map((it, i) => h('div', { class: 'wq-board__qrow', key: it.id || i, title: String(it.expr || '') }, [
            h('button', { class: 'wq-board__qdel', type: 'button', title: '从队列移除这条', onClick: () => this.removeVaultPending(it.id) }, '✕'),
            h('code', { class: 'wq-board__qexpr' }, String(it.expr || '')),
            h('span', { class: 'wq-board__qchip' }, `${it.region || ''}/${it.universe || '-'}/d${it.delay}`),
            h('span', { class: 'wq-board__qtime' }, String(it.added_at || '').slice(11, 16)),
          ]))
          : [h('div', { class: 'wq-board__muted', style: { padding: 'var(--an-space-0) var(--an-space-1)' } }, '（空）')]),
      ]))
      // 双源合并：canvas 本轮的发射日志（launch_stats.log）置顶，CLI/autopilot（activity.jsonl）在下 ——
      // 此前面板只读 activity.jsonl，画布上点「运行本节点」的日志根本不出现，看的人以为没跑。
      const stats = asObj((this.outputsLive || {}).launch_stats) || asObj((this.outputs || {}).launch_stats) || {}
      const canvasLog = Array.isArray(stats.log) ? stats.log : []
      return kids
    },
    renderDb(h) {
      // 阿尔法库 = Base 视图整份组件（kb-base-view v3.2.0 移植：样式/交互/编辑 1:1）；
      // 拉取条保留（运维动作）。组件自管取数与状态（Boundary 已内建降级）。
      const kids = []
      kids.push(h('div', { class: 'wq-board__filters' }, [
        select(h, this.pullMode, [{ value: 'incremental', label: '增量拉取' }, { value: 'full', label: '全量拉取' }], (v) => { this.pullMode = v }, { disabled: this.pullRunning, style: 'width:5.75rem' }),
        button(h, '拉取', () => this.startPull(), { disabled: this.pullRunning }),
        this.pullRunning ? button(h, '停止', () => this.stopPull(), { variant: 'all' }) : null,
        this.pullRunning ? h('span', { class: 'wq-board__muted', style: { flexShrink: '0' } }, '同步中…')
          : this.pullNote ? h('span', { class: 'wq-board__muted', style: { flex: '1', minWidth: '0', whiteSpace: 'normal', lineHeight: '1.35' }, title: this.pullNoteTitle || this.pullNote }, this.pullNote) : null,
        this.backfillBusy
          ? h('span', { class: 'wq-board__muted', style: { flexShrink: '0' }, title: this.backfillNote }, `补数据中${this.backfillProgress}…`)
          : button(h, '补数据', () => this.startBackfill(), { title: '从平台把库里缺的官方读数补回来（只读端点，不烧仿真配额）' }),
      ]))
      if (alphasBaseBoard) kids.push(h(alphasBaseBoard, {
        value: this.value, node: this.node, outputs: this.baseFeed || this.outputs,
        widgetValues: this.widgetValues, block: this.block,
      }))
      return kids
    },

    renderCellPop(h) {
      const kids = []
      const budget = this.pyramidBudget
      if (budget) {
        kids.push(h('section', { class: 'wq-cell-pop__sec' }, [
          h('div', { class: 'wq-cell-pop__sec-title' }, '产能盘面'),
          h('div', { class: 'wq-cell-pop__kv' }, [
            h('span', null, '可投格'), h('b', null, String(budget.cells_targetable ?? '')),
            h('span', null, '每格条数'), h('b', null, String(budget.per_cell_exprs ?? '')),
            h('span', null, '填满合计'), h('b', null, `${budget.exprs_if_filled ?? ''} 条`),
            h('span', null, '≈ 批次 / 轮次'), h('b', null, `${budget.batches_available ?? ''} / ${budget.rounds_available ?? ''}`),
          ]),
          h('div', { class: `wq-cell-pop__note ${(budget.rounds_available || 0) >= 50 ? 'is-pass' : 'is-fail'}` }, String(budget.note || '')),
          h('div', { class: 'wq-cell-pop__note' },
            `一轮 ${budget.round_exprs ?? ''} 条 = 8 并发 × 4。单格上限就是 cell_cap（投满即禁投）⇒ 每格只需投 ${budget.per_cell_exprs ?? ''} 条试水。`),
        ]))
      }
      const details = this.cellDetails
      if (details.length) {
        kids.push(h('section', { class: 'wq-cell-pop__sec' }, [
          h('div', { class: 'wq-cell-pop__sec-title' }, `逐格 · ${details.length} 格（可投在前，最接近满的先点）`),
          h('table', { class: 'wq-cell-pop__table' }, [
            h('thead', null, [h('tr', null, ['#', '格（region / 类别 / 延迟）', '已投 / 上限', '最近点亮', '建议条数', '判定 / 依据'].map((x) => h('th', null, x)))]),
            h('tbody', null, details.map((c, i) => h('tr', { key: c.key, class: c.blocked ? 'is-blocked' : '' }, [
              h('td', null, String(i + 1)),
              h('td', null, [h('code', null, `${c.region}/${c.category}/d${c.delay}`)]),
              h('td', null, `${c.alphaCount} / ${c.cap}`),
              h('td', null, c.lastUpdated ? String(c.lastUpdated).slice(0, 10) : '—'),
              h('td', null, c.suggest == null ? '—' : String(c.suggest)),
              h('td', { class: c.blocked ? 'is-fail' : 'is-pass' }, [
                h('b', null, c.blocked ? '禁投' : '可投'),
                c.note ? h('span', null, ` · ${c.note}`) : null,
              ]),
            ]))),
          ]),
        ]))
      } else {
        kids.push(h('div', { class: 'wq-cell-pop__note' }, '还没有格明细 —— 跑一次本节点（或点「刷新」拉快照）才有。'))
      }
      return kids
    },
    // ── catalog 辅助 ──
    dsClearFilters() {
      this.dsDelay = ''; this.dsRegion = ''; this.dsUniverse = ''
      this.dsNeut = ''; this.dsDataset = ''; this.dsSearch = ''
    },
    fmtDelays(d) {
      if (!d || typeof d !== 'object') return '-'
      return Object.entries(d).sort(([a], [b]) => Number(a) - Number(b))
        .map(([k, v]) => `D${k}:${v}`).join(' ') || '-'
    },
    dsOpts(field) {
      const all = this.catalogRows.filter((r) => typeof r.scanned_fields === 'number' && r.scanned_fields > 0)
      if (field === 'delay') return [...new Set(all.map((r) => String(r.delay ?? '')).filter((x) => x !== ''))].sort()
      if (field === 'region') return [...new Set(all.map((r) => String(r.region || '').toUpperCase()).filter(Boolean))].sort()
      let pool = all
      if (field === 'universe') {
        if (this.dsRegion) pool = pool.filter((r) => String(r.region || '').toUpperCase() === this.dsRegion.toUpperCase())
        return [...new Set(pool.map((r) => String(r.universe || '').toUpperCase()).filter(Boolean))].sort()
      }
      if (this.dsRegion) pool = pool.filter((r) => String(r.region || '').toUpperCase() === this.dsRegion.toUpperCase())
      if (this.dsUniverse) pool = pool.filter((r) => String(r.universe || '').toUpperCase() === this.dsUniverse.toUpperCase())
      return [...new Set(pool.flatMap((r) => (Array.isArray(r.neutralizations) ? r.neutralizations : []))
        .map((x) => String(x).toUpperCase()).filter(Boolean))].sort()
    },
    matrixCell(region, delay, categoryId) {
      for (const c of this.displayMatrix) {
        if (String(c.region) === region && String(c.delay ?? '1') === delay && String(c.category).toUpperCase() === categoryId.toUpperCase()) {
          return { count: num(c.alphaCount, 0), cap: num(c.cap, 3), lastUpdated: String(c.last_updated || '') }
        }
      }
      return { count: 0, cap: num(this.displayMeta && this.displayMeta.cell_cap, 3), lastUpdated: '' }
    },
    /** 格子点亮时间标签：今天 / 近 7 天 / 更早（显示月-日）。
     *  空 last_updated = 快照里没有这格的变更记录，如实留空，不猜。 */
    cellAgeTag(cell) {
      const s = String(cell && cell.lastUpdated || '')
      if (!s) return ''
      const t = Date.parse(s)
      if (!Number.isFinite(t)) return ''
      const d = new Date(t)
      const now = new Date()
      const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()
      if (sameDay) return '今'
      const days = (now.getTime() - t) / 86400000
      if (days < 7) return '近'
      return `${d.getMonth() + 1}-${d.getDate()}`
    },
    matrixCellClass(cell) {
      if (cell.count >= cell.cap) return 'is-lit'
      if (cell.count > 0) return 'is-partial'
      return 'is-zero'
    },
    },
    created() {
      // 缩放重挂兜底：从模块级缓存即时回填，闪空不可见（真数据随后由 mounted 静默刷新）
      const nid = this.nodeId
      if (nid && SNAPSHOT_MEM.has(nid)) {
        const s = SNAPSHOT_MEM.get(nid)
        this.snapshot = s.outputs
        this.snapshotAt = String(s.savedAt || '')
      }
      if ((this.business === 'db' || this.business === 'readalpha') && DBROWS_MEM.has(nid)) {
        const d = DBROWS_MEM.get(nid)
        this.dbRows = d.rows
        this.dbTotal = d.total
        this.dbViewCounts = d.viewCounts
      }
    },
    mounted() {
      this.params = { ...(this.widgetValuesLive || {}) }
      this.refreshState()
      void this.loadSnapshot()
      void this.refreshQuota()
      // ── v2 一节点一板：轮询器按业务门控（原版 16 节点共享一块板只跑一份轮询；
      //    不门控的话 15 块板 × 9 轮询 ≈ 每秒 13 个请求轰同一个单线程后端 —— 2026-12-01 实测）──
      const biz = this.business
      const inBiz = (list) => list.includes(biz)
      if (inBiz(['submit', 'launcher', 'vault', 'memory'])) void this.refreshTodaySub()
      if (inBiz(['launcher', 'vault'])) void this.refreshVaultThreads()
      void this.refreshWqDash()
      if (biz === 'submit' || biz === 'gate' || biz === 'strategy') void this.pollActionRequired()
      // 2026-12-02：凡是参数里有「目录联动下拉」的节点都要先拉一次目录。
      // 此前只有 catalog 业务拉 ⇒ 开局指挥的区/池/数据集下拉永远空，只剩当前值一项
      // （用户看到的「区域只有 CHN、其他都选不了」即此）。
      if (biz === 'catalog' || (config.fields || []).some((f) => f.dynamic)) void this.loadCatalog()
      if (biz === 'pyramid') void this.loadCachedMatrix()
      if (biz === 'db' || biz === 'readalpha') void this.loadDbRows()
      if (biz === 'db' || biz === 'readalpha') { void this.refreshPullStatus(); void this.loadBaseView() }
      if (biz === 'launcher') { void this.pollVaultLive(); void this.pollSharedQueue() }

      this.polls = [
        createPoll(60000, () => this.refreshQuota()),
        createPoll(120000, () => this.refreshWqDash()),
        createPoll(60000, () => {
          if (inBiz(['submit', 'launcher', 'vault', 'memory'])) this.refreshTodaySub()
          if (inBiz(['launcher', 'vault'])) this.refreshVaultThreads()
        }),
        createPoll(30000, () => { if (biz === 'submit' || biz === 'gate' || biz === 'strategy') this.pollActionRequired() }),
        createPoll(10000, () => { if (inBiz(['launcher', 'vault'])) { this.pollVaultLive(); this.pollSharedQueue() } }),
        createPoll(10000, () => { if (inBiz(['launcher', 'strategy', 'vault'])) this.queueTick() }),
        createPoll(1500, () => { if (biz === 'db' || biz === 'readalpha') this.backfillTick() }),
        createPoll(15000, () => { if (biz === 'digging') void this.refreshDigJobs() }),
        createPoll(2000, () => { if (biz === 'db' || biz === 'readalpha') this.refreshPullStatus() }),
        createPoll(5000, () => { if (biz === 'catalog') this.pollDsScan() }),
      ]
      for (const p of this.polls) p.start()

      window.addEventListener('keydown', this.onCellPopKey)
      window.addEventListener('keydown', this.onPullLogKey)
      window.addEventListener('pointerdown', this.onCellPopOutside, true)
      window.addEventListener('resize', this.onCellPopReflow)
      window.addEventListener('scroll', this.onCellPopReflow, true)
    },
    unmounted() {
      for (const p of this.polls || []) p.stop()
      if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null }
      window.removeEventListener('keydown', this.onCellPopKey)
      window.removeEventListener('keydown', this.onPullLogKey)
      window.removeEventListener('pointerdown', this.onCellPopOutside, true)
      window.removeEventListener('resize', this.onCellPopReflow)
      window.removeEventListener('scroll', this.onCellPopReflow, true)
    },
    render() {
      const h = this.$options.wqH
      const p = this.params
      const out = this.outputsLive
      const field = (k) => (out && out[k] !== undefined ? out[k] : undefined)

      // ── 状态条 ──
      const status = []
      const badge = this.busy || this.isRunning ? 'is-running' : this.hasOutputs ? 'is-done' : 'is-idle'
      status.push(h('span', { class: `wq-board__badge ${badge}` }, this.busy || this.isRunning ? '运行中' : this.hasOutputs ? '完成' : '待命'))
      if (this.type === 'wq/memory') {
        status.push(h('span', { class: 'wq-board__state', title: 'STATE 四不变量摘要' },
          `R${num(this.wqState.round)} · 过线 ${(this.wqState.submittable || []).length} · 累计 ${num(this.wqState.total_backtests)} · 连败 ${num(this.wqState.no_pass_streak)}`))
        status.push(h('span', { class: 'wq-board__stat is-info', title: this.quota.err || 'BRAIN 每日回测配额（与提交额度独立）' },
          `配额 ${this.quota.limit == null ? '未取到' : `${this.quota.remaining}/${this.quota.limit}`}`))
      }
      if (this.type === 'wq/alphas-db') {
        const s = this.rowSharpeStats
        status.push(h('span', { class: 'wq-board__state' },
          `总${s.total} ≥1.25:${s.ge125} ≥1.5:${s.ge150} 最佳:${s.total ? s.best : '-'}`))
        status.push(h('span', { class: 'wq-board__stat is-info' },
          `配额 ${this.quota.limit == null ? '未取到' : `${this.quota.remaining}/${this.quota.limit}`}`))
      }
      if (this.type === 'wq/launcher') {
        status.push(h('span', { class: 'wq-board__stat is-ok', title: '口径：只有提交成功才计数；回测额度与提交额度独立' },
          `今日提交 ${this.todaySub.count ?? '?'}/${this.todaySub.limit}`))
        const ap = this.vaultThreads.autopilot
        status.push(h('span', { class: `wq-board__stat ${ap && !ap.heartbeat_stale ? 'is-info' : 'is-warn'}`, title: '储存器在途批 / autopilot 心跳' },
          `线程 ${this.vaultThreads.active ?? '?'} 在途${ap ? (ap.heartbeat_stale ? ' · 心跳停摆' : ' · 守护中') : ' · 守护未开'}`))
        const fn = this.wqDash.funnel || {}
        status.push(h('span', { class: 'wq-board__stat is-info', title: '挖掘漏斗（累计）' },
          `漏斗 ${fn.launched ?? '?'}发/${fn.passed ?? '?'}过`))
        const bt = this.wqDash.backtests || {}
        status.push(h('span', { class: 'wq-board__stat is-info', title: '回测消耗（今日台账近似）' },
          `回测 ${bt.today ?? '?'}/5000`))
      }
      if (this.actionReq.n > 0) {
        status.push(h('span', { class: 'wq-board__stat is-warn', title: this.actionReq.latest_headline },
          `待你决定 ${this.actionReq.n} 条`))
      } else if (this.actionReqErr) {
        status.push(h('span', { class: 'wq-board__muted', title: this.actionReqErr }, '待办读不到（后端未就绪）'))
      }
      if (this.dataOrigin === 'snapshot') {
        status.push(h('span', { class: 'wq-board__muted', title: '这份读数来自盘上快照（含其他操作员跑出来的）；本机刚跑出的结果优先显示' },
          '读数来源：盘上快照'))
      } else if (this.dataOrigin === 'live') {
        status.push(h('span', { class: 'wq-board__muted', title: '这份读数来自本浏览器这次运行的执行结果' }, '读数来源：本机运行'))
      }
      status.push(h('span', { class: 'wq-board__spacer' }))
      // 点「运行」后没出数时，先把失败原因摆出来 —— 静默吞错是「点了没反应」的元凶。
      if (this.runErr) status.push(h('span', { class: 'wq-board__stat is-warn', title: this.runErr }, this.runErr))
      // ── 参数并入工具条（原左侧参数列拆除；2026-12-01 用户裁定）──
      status.push(...this.paramInlineNodes(h, config, p))
      if ((config.fields || []).some((f) => f.kind === 'textarea')) {
        status.push(button(h, this.paramsOpen ? '收起参数' : '参数', () => { this.paramsOpen = !this.paramsOpen }, { open: this.paramsOpen, title: '展开多行参数（模板/代码类）' }))
      }
      if (this.business === 'pyramid') {
        status.push(h('button', {
          ref: 'cellPopBtn',
          class: `wq-board__btn wq-board__btn--all ${this.cellPopOpen ? 'is-open' : ''}`,
          type: 'button',
          title: this.cellDetails.length ? `可投 ${this.cellDetailTargetable} 格 · 禁投 ${this.cellDetailBlocked} 格` : '点开格明细（还没跑过本节点时会如实说「跑一次才有读数」）',
          onClick: () => this.toggleCellPop(),
        }, [`格明细 ${this.cellDetails.length ? this.cellDetails.length + ' 格' : ''}`, h('span', { class: 'wq-board__caret' }, '▾')]))
      }
      if (this.type !== 'wq/alphas-db') {
        status.push(button(h, '运行本节点', () => this.runNode(), { disabled: this.busy || this.isRunning, title: '仅执行本节点（连同其上游）' }))
      }
      if (this.type === 'wq/memory') {
        status.push(button(h, '运行整链', () => this.runAll(), { variant: 'all', disabled: this.busy || this.isRunning, title: '按拓扑序执行整条 WQ 工作流' }))
      }

      // ── 参数（并入工具条；原左侧参数列拆除，2026-12-01 用户裁定）──
      const fields = config.fields || []
      const SKIP_INLINE = { db: ['also_store_promising', 'limit'] } // 工具条已有同款控件，防重复
      const blockFields = fields.filter((f) => f.kind === 'textarea')
      const hasBlockField = blockFields.length > 0

      // ── 主业务区 ──
      const main = h('div', { class: 'wq-board__main' }, this.renderBusiness(h, p, out, field))

      const children = [
        h('style', { type: 'text/css' }, CSS),
        h('div', { class: 'wq-board__status' }, status),
        (hasBlockField && this.paramsOpen)
          ? h('div', { class: 'wq-board__paramrow' }, blockFields.map((f) => {
              const cur = p[f.key] !== undefined ? p[f.key] : (f.options && f.options.length ? f.options[0] : '')
              const input = f.kind === 'textarea'
                ? textArea(h, cur, (v) => this.setParam(f.key, v), { placeholder: f.placeholder })
                : textInput(h, cur, (v) => this.setParam(f.key, v), { placeholder: f.label })
              return h('div', { class: 'wq-board__field wq-board__field--block' }, [
                h('div', { class: 'wq-board__label', title: f.label }, String(f.label || f.key)),
                input,
              ])
            }))
          : null,
        main,
        h('div', { class: 'wq-board__foot' }),
      ]

      // 浮窗（格明细 / 账号同步日志）：挂到 body（板内 overflow:hidden 会裁半截）
      if (this.cellPopOpen) {
        children.push(h('div', { class: 'wq-cell-pop is-enter', style: this.cellPopStyle, role: 'dialog', 'aria-label': '格明细' }, [
          h('div', { class: 'wq-cell-pop__head' }, [
            h('div', { class: 'wq-cell-pop__title' }, [
              '格明细',
              h('span', { class: 'wq-cell-pop__sub' }, this.cellDetails.length ? `可投 ${this.cellDetailTargetable} · 禁投 ${this.cellDetailBlocked}` : '还没读数'),
            ]),
            h('button', { class: 'wq-cell-pop__close', type: 'button', title: '关闭（Esc）', onClick: () => this.closeCellPop() }, '×'),
          ]),
          h('div', { class: 'wq-cell-pop__body' }, this.renderCellPop(h, field)),
        ]))
      }
      return h('div', { class: 'wq-board' }, children)
    },
  })
}
