// @ts-nocheck
//；platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/* execution-status.js — 节点执行状态 / 单步断点 (F2/F3) 运行时状态；纯 JS 模块 (无 TS 类型), 供节点渲染组件在纯 node 单测环境外使用；同时被 ui-store.ts 重新导出, 使 App.vue / CanvasPanel 等仍从 ui-store 取 */

// ─── 节点执行状态 (画布高亮) ─────────────────────────────；running → 执行中; done → 成功; error → 失败 (执行结束后保留 error, 清除 running/done)；2026-10-05 性能收口（用户报「节点多时卡」）：原先 `ref(new Map())` 每次写入都**整表替换；⇒ 所有 N 颗节点卡的渲染都订阅了整个 ref，跑一次工作流 = 每个状态/进度帧 × N 张卡重 diff；改为「**内层 reactive Map + 稳定快照外壳**」：`.value.get(id)` 的读取形状一字不变；（minimax-video-ux 锁的就是这个形状），但 reactive Map 的 get 是**按键粒度**追踪 ——；set 哪颗只有那颗卡重渲染（O(N) → O(1)）。外壳 ref 永不替换（reset 用 inner.clear()）；⚠️ 写侧纪律：**不许再出现 `nodeStatus.value = ...` 这类整表替换** —— 那会把粒度打回全局；迭代消费方（如 App.vue 的 agentOps.values()）读 reactive Map 的迭代也是正常追踪
import { reactive, ref } from 'vue';
import { nodeOutcomeStatus } from './core-replica-fragment.ts'
type StatusMap = Map<string, string>
const statusInner: StatusMap = reactive(new Map())
const statusView = { get: (k: string) => statusInner.get(k), has: (k: string) => statusInner.has(k) }
export const nodeStatus = ref(statusView as StatusMap)

export function setNodeStatus(id: string, status: string) {
  if (!id) return
  // 空串 = 「这一档不画」：直接摘掉那一格，而不是留一条 '' 在表里；（「全是参数回显、其实没算」那颗就靠这个回到无状态，等引擎真报到它再亮）
  if (!status) {
    if (statusInner.has(String(id))) statusInner.delete(String(id))
    return
  }
  // 同值守卫：重复喂同一状态（进度帧外的重入）不触发任何追踪者
  if (statusInner.get(String(id)) === status) return
  statusInner.set(String(id), status)
}
/** 执行结束后清除 running/done, 保留 error 态 */
export function clearTransientStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running' || s === 'done') statusInner.delete(id)
  }
}

/* 一轮跑完的收尾（2026-10-29 用户实拍：「跑完屏上什么都没了，只亮了一部分」）；· `running` 是「这一刻在跑」的瞬时读数 ⇒ 清；· `done` 是「这一轮真跑完了哪几颗」⇒ **留下** —— 它是「跑到哪亮到哪」这件事的终点读数；清掉就等于把刚做完的活从屏上抹掉（而下一轮开头各入口都调 resetNodeStatuses，不会跨轮累积）；· `error` 从来不在清之列（失败点要留在画布上指得出来）；· 进度全部清 —— 一条停在半路的条子比没有条子更坏 */
export function clearRunFinishStatuses() {
  for (const [id, s] of statusInner) {
    if (s === 'running') statusInner.delete(id)
  }
  progressInner.clear()
  // 分母也一起收：跑完了还留着本轮清单，下一屏没跑起来的格子会读到上一轮的进度
  clearRunScope()
}
/** 全部清除 (切换/重置时) */
export function resetNodeStatuses() {
  statusInner.clear()
  progressInner.clear()
  errorInner.clear()
  runtimeInner.clear()
  clearRunScope()
}

// ─── 节点采样进度 (ComfyUI progress 事件转发; ③) ────────────────；nodeId → { value, max, node? } —— 生成节点跑 ComfyUI 采样时按 WS progress 帧实时更新；与 nodeStatus 分离: 状态是「running/done/error」这种离散档, 进度是「第几步/共几步」这种；连续读数; 只有正在 running 的节点会带进度, 结束/取消即清 (见 clearNodeProgress)；同上：内层 reactive Map（按节点粒度），外壳形状不变
const progressInner: Map<string, { value: number; max: number; node?: string }> = reactive(new Map())
const progressView = {
  get: (k: string) => progressInner.get(k),
  has: (k: string) => progressInner.has(k),
}
export const nodeProgress = ref(progressView)

export function setNodeProgress(id: string, p: { value: number; max: number; node?: string }) {
  if (!id) return
  const cur = progressInner.get(String(id))
  // 同值守卫：采样器重发同一帧不触发重渲染（高频进度通道上的常见噪声）
  if (cur && cur.value === p?.value && cur.max === p?.max && cur.node === p?.node) return
  progressInner.set(String(id), { value: p?.value ?? 0, max: p?.max ?? 0, ...(p?.node !== undefined ? { node: p.node } : {}) })
}
/** 清某节点进度 (该节点执行完/被跳过/取消时) */
// ─── 报错原文（2026-10-29 用户：「有好几个节点亮起，到底是哪里出问题了？」）──────────；状态那一格只能说「这颗红了」，说不出**为什么**；错因从前只活在 executeGraph 返回的 errors 数组里；画布上一个字都看不到（前端实测：报错那颗的卡上既没有文字也没有悬浮说明，只有红点）；这一张表按节点存错因，标题上那枚 ⚠ 的悬浮说明与中止提示都从这一处取
const errorInner: Map<string, string> = reactive(new Map())
const errorView = {
  get: (k: string) => errorInner.get(String(k)),
  has: (k: string) => errorInner.has(String(k)),
}
export const nodeErrorText = ref(errorView)

function setNodeErrorText(id: string, text: unknown) {
  if (!id || !text) return
  const msg = text instanceof Error ? text.message : String((text as any)?.error ?? text)
  if (!msg) return
  errorInner.set(String(id), msg)
}
function clearNodeErrorText(id: string) {
  errorInner.delete(String(id))
}

// ─── 节点运行时状态（Houdini cooking 状态：dirty/cached/cooking/error 等）────────
interface NodeRuntimeInfo {
  status: string
  cookCount: number
  revision: number
  cached: boolean
  duration?: number
}
const runtimeInner: Map<string, NodeRuntimeInfo> = reactive(new Map())
const runtimeView = {
  get: (k: string) => runtimeInner.get(k),
  has: (k: string) => runtimeInner.has(k),
}
export const nodeRuntime = ref(runtimeView)

export function setNodeRuntime(id: string, info: NodeRuntimeInfo | null | undefined) {
  if (!id) return
  if (!info) {
    runtimeInner.delete(String(id))
    return
  }
  runtimeInner.set(String(id), info)
}

export function clearNodeRuntime(id: string) {
  if (!id) return
  runtimeInner.delete(String(id))
}

// ─── 节点最近一次输出（2026-12-06 壳补 #7：应用态板拿真 outputs，sidecar 环回数据面退役）──；引擎每颗节点落结果时同步写这里；板读的是「最近一轮」，响应式（新一轮跑完板自己刷新）
const outputsInner = reactive(new Map<string, Record<string, unknown>>())
export function setNodeOutputs(id: string, outputs: Record<string, unknown> | null | undefined) {
  const key = String(id || '')
  if (!key) return
  if (!outputs) { outputsInner.delete(key); return }
  outputsInner.set(key, outputs)
}
export function outputsOf(id: string): Record<string, unknown> | null { return outputsInner.get(String(id || '')) || null }
export function clearNodeOutputs(): void { outputsInner.clear() }

/* 「这颗这一轮的结果该怎么写」的唯一一口：状态 + 错因两格一起落；四条运行入口从前各写一遍 setNodeStatus(...nodeOutcomeStatus(...))，而**错因那一格谁都没写** ——；合成一口之后既不会有「一条口有红点、另一条口连红点都没有」，也不会有红点而无原因；2026-12-06 壳补 #7：顺手把 out 记进节点输出登记表（应用态板读真 outputs，sidecar 环回退役）；out 非对象（裸值）包一层 { value: out }，端口名对不上的板读 .value */
export function noteNodeOutcome(id: string, out?: unknown, err?: unknown): void {
  setNodeStatus(id, nodeOutcomeStatus(out, err))
  if (out !== undefined && out !== null && typeof out === 'object' && !Array.isArray(out)) setNodeOutputs(id, out as Record<string, unknown>)
  else if (out === undefined || out === null) setNodeOutputs(id, null)
  else setNodeOutputs(id, { value: out })
  if (err) {
    setNodeErrorText(id, err)
    // 2026-12-14 默认反馈口（用户拍板：报错默认可见、Agent 免开关）：错因不只挂在节点卡片上 —— 同步进事件日志（顶栏胶囊/日志窗/独立窗 + 落盘 ui-*.log），包作者不开 DevTools 也看得到；Agent 走 shell_logs_recent 直接读
    addExecutionLog({ type: '节点', level: 'error', nodeId: String(id), message: `节点 ${id} 运行失败：${String((err as Error)?.message || err).slice(0, 200)}` })
  }
  else clearNodeErrorText(id)
}

export function clearNodeProgress(id: string) {
  if (!progressInner.has(String(id))) return;
  progressInner.delete(String(id))
}

// ─── 容器内部本轮跑的是哪些格（蓝图壳那圈进度环的分母，2026-11-02 从参照物搬来）──────；引擎在容器内拓扑序算完、开跑**之前**那一刻交出来（execution-engine 的 onNestedRunOrder）；为什么非要这一刻：这个数此前只活在 executeGraph 的局部变量里，跑完才进日志与返回值；⇒ 「这颗壳跑到哪了」在屏上从来没有答案（环没有分母可画）；⚠ 只剩「容器内部」这一份清单：外层那份（本轮整屏跑哪几颗）在 2026-11-02 统一标准之后；没有读者了 —— 环改成「此刻在跑的那一颗才亮」，分母只用来把壳折成内部各格的总数
const _runScope = ref(new Map<string, string[]>())

/** 某颗容器内部本轮的执行清单（内层报上来的那份） */
export function setRunScope(containerId, ids) {
  const cid = String(containerId ?? '')
  if (!cid) return
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x ?? '')).filter(Boolean)
  const next = new Map(_runScope.value)
  if (list.length) next.set(cid, list); else next.delete(cid)
  _runScope.value = next   // 换引用才惊动读它的那些芯片（Map 本身不是响应式的）
}
function clearRunScope() {
  if (_runScope.value.size) _runScope.value = new Map()
}

interface ScopeCount { total: number; done: number; running: number; failed: boolean }

/** 一颗格折成叶子计数：它有内部清单就按内部各格加起来，没有就算它自己这一颗 */
function countScope(id: string, depth: number): ScopeCount {
  const inner = depth < 8 ? _runScope.value.get(id) : undefined
  if (inner && inner.length) {
    const acc: ScopeCount = { total: 0, done: 0, running: 0, failed: false }
    for (const c of inner) {
      const r = countScope(c, depth + 1)
      acc.total += r.total; acc.done += r.done; acc.running += r.running
      acc.failed = acc.failed || r.failed
    }
    if (acc.total) return acc
  }
  const s = statusInner.get(id)
  return {
    total: 1,
    done: s === 'done' || s === 'error' ? 1 : 0,
    running: s === 'running' ? 1 : 0,
    failed: s === 'error',
  }
}

export interface RunProgress {
  /** 0..1 —— 环扫过的比例（1 = 转满一圈） */
  value: number
  total: number
  done: number
  /** 这一份范围里此刻有格子在跑（环要呼吸，别画成一根停住的死线） */
  active: boolean
  /** 范围里有格子出错（环走错误色，与整卡的 error 皮肤同一件事） */
  failed: boolean
  /* 在跑，但没有任何能折成百分比的读数（这一颗既没报分步、范围里也只有它自己）；用户 2026-11-02 的口径：这种情形**不许画成停在某处的假百分比**，也不许什么都不画；—— 环走 Windows 那一档「从一处慢慢长出来」的扫动，说得出口的是「在跑」而不是「跑到几成」 */
  indeterminate: boolean
}

/* 图标上那圈进度环读的那一份数 —— **唯一出口**（四处消费点不许各算一遍）；三条来源按优先级：① 采样器真报了连续进度（`nodeProgress`，第几步/共几步）⇒ 直接用它；② 蓝图壳：内部本轮各格**合起来的总进度**（里面跑 A、跑 B，环说的是这两格加起来的完成度；不是壳自己那一颗）；③ 普通格：它在本轮清单里就算一颗（running ⇒ 空环呼吸；done/error ⇒ 满环）；三条都不成立（这一格本轮没排上、也没在跑）⇒ 交回 null，**不画环**：静止的格子顶着一圈灰环装作排队中，就是界面在说假话 */
/* 图标外环那一圈的读数。**统一标准（用户 2026-11-02）**：只挂在「此刻在跑」的那一颗上 ——；哪个节点在运行就在那个节点亮，没在运行的不亮；为什么把 `done` 也排除掉（它此前会画成一整圈满环）：2026-10-29 那次「跑完屏上什么都没了」；留下的是**瓦片自己的 done 皮肤**（`.alpha-node--done`；旗标那支 `alpha-node__flag--done`；已于 2026-11-29 随「运行态不是 Houdini 旗标」裁定退役），那一格本来就在说「这颗跑完了」；环再说一遍同一件事，结果是一轮之后满屏挂着环；「哪个在跑」这个唯一的读数被淹掉 —— 两条载体各说各的才是要修的；出错那颗同理：它由板缘红环 + 错因（瓦片 title）指出来，环不亮（它没在跑） */
export function runProgressOf(node): RunProgress | null {
  if (!node || node.id == null) return null
  const self = String(node.id)
  if (statusInner.get(self) !== 'running') return null
  const explicit = progressInner.get(self)
  if (explicit && Number(explicit.max) > 0) {
    const v = Math.max(0, Math.min(1, Number(explicit.value) / Number(explicit.max)))
    return { value: v, total: 1, done: v >= 1 ? 1 : 0, active: true, failed: false, indeterminate: false }
  }
  const c = countScope(self, 0)
  if (!c.total) return null
  // 只它一颗、又没分步读数 ⇒ 拿不出百分比（走 Windows 那一档扫动）
  const indeterminate = c.total <= 1 && c.done === 0
  return { value: c.done / c.total, total: c.total, done: c.done, active: true, failed: c.failed, indeterminate }
}

// ─── 单步执行 (F3) ─────────────────────────────────；2026-11-21 死代码清理（重放）：breakpoints/toggleBreakpoint/clearBreakpoints 已删 ——；集合只有「写入」没有「读取」（执行器的 pauseAt 闸门从未被喂过断点清单）；右键菜单「在此处断点」是纯摆设（用户拍板「删掉，以后再说」）；单步暂停那一套（isPaused/pauseAt/continueRun/stepOnce）保留，属执行器既有接口
export const isPaused = ref(false);
/** 单步模式: 每个节点执行前都暂停 (而非仅断点) */
export const stepAllMode = ref(false);
let _pauseResolver = null;
/** 阻塞直到暂停闸门被 resolve (供需要时 await) */
export function waitWhilePaused() {
  if (!_pauseResolver) return Promise.resolve()
  return new Promise((resolve) => {
    const prev = _pauseResolver
    _pauseResolver = () => { prev && prev(); resolve() }
  })
}
/** 执行器在断点处调用, 返回挂起的 promise, UI 通过 continueRun/stepOnce resolve */
export function pauseAt(/* id */) {
  isPaused.value = true;
  return new Promise((resolve) => { _pauseResolver = resolve; });
}
/** 继续 (直到下一个断点) */
export function continueRun() {
  isPaused.value = false;
  stepAllMode.value = false;
  const r = _pauseResolver;
  _pauseResolver = null;
  r && r();
}
/** 单步 (执行下一个节点后再次暂停) */
export function stepOnce() {
  const r = _pauseResolver;
  _pauseResolver = null;
  r && r();
}

// ─── 统一日志（全壳日志的唯一真相源）──────────────────────────────；结构化日志: { id, ts, nodeId, type, level, page, message }；这一条流吃四个来源，写口只有 addExecutionLog 这一处：① 节点执行日志（nodeId + type=节点类型 + page=工作流，跑图时由 onNodeLog 灌）；② 应用提示（type='提示'，即原右上角那枚 toast 的内容 —— 见 logNotice）；③ Logger sink（type=scope，画布/蓝图那些运行日志 —— 原先另有一条 consoleLogs 流；它有生产者没读者，属于「有第二份账、谁都看不见」的死流，已就地拆除）；④ 其它窗广播进来的条目（见下面那段跨窗接线）；⑤ 包 Board 经 logCenter.append 直推的条目（2026-12-04 统一标准：主进程回显给发送窗，见 __echo）
export const executionLogs = ref<any[]>([])
// 节点耗时: nodeId -> 毫秒 (用于日志面板耗时统计)
export const nodeTimings = ref(new Map())
let _logSeq = 0

/* 同文案合并窗口（用户 2026-11-15 口径）：3 秒内同一条文案只占一行，行尾显示 ×N；为什么需要：一次失败会被两条通道各说一遍（toast → `提示`、错误条 → `报错`）；从前屏幕上就是同一条消息连着两行 —— 读起来像两件事，实际是一件；级别取**更严重**的那一档（提示 + 报错 ⇒ 报错），时间跟着最近一次 */
export const LOG_MERGE_WINDOW_MS = 3000
const LEVEL_RANK = { debug: 1, info: 2, success: 3, warn: 4, error: 5 }
function rankOf(level) { return LEVEL_RANK[level] || 2 }

// ─── 入口归一化（2026-12-04 统一标准）──────────────────────────────；五个来源（引擎 / 提示 / logger / 跨窗广播 / 包 Board 直推）字段形状各写各的，谁不守约谁的内容就显示不出来；这一层把所有已知别名收敛到同一份 schema：{ ts, level, type, nodeId, page, message, count }；ts 收毫秒数或 ISO 字符串（wq-blueprint Board 直推的就是 ISO），级别收 warning→warn、err/fail→error、ok→success，message 收 message/msg/text/line/content，工作流收 page/workflow/wf/工作流
interface NormalizedLog { ts: number; level: string; type: string | null; nodeId: string | null; page: string | null; message: string; count: number }
export function normalizeLogEntry(raw: unknown): NormalizedLog {
  const e = (raw && typeof raw === 'object') ? (raw as Record<string, unknown>) : {}
  const pick = (...keys: string[]) => { for (const k of keys) { const v = e[k]; if (v !== undefined && v !== null && v !== '') return v } return undefined }
  const rawTs = pick('ts', 'time', 'timestamp')
  let ts = Date.now()
  if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) ts = rawTs
  else if (typeof rawTs === 'string' && rawTs) { const d = new Date(rawTs); if (!Number.isNaN(d.getTime())) ts = d.getTime() }
  const rawLevel = String(pick('level', 'severity') ?? 'info').toLowerCase()
  const level = rawLevel === 'warning' || rawLevel === 'notice' ? 'warn' : (rawLevel === 'err' || rawLevel === 'fail' || rawLevel === 'failed') ? 'error' : rawLevel === 'ok' ? 'success' : (rawLevel in LEVEL_RANK) ? rawLevel : 'info'
  const rawMsg = pick('message', 'msg', 'text', 'line', 'content')
  const message = rawMsg instanceof Error ? (rawMsg.stack || rawMsg.message) : (typeof rawMsg === 'object' ? JSON.stringify(rawMsg) : String(rawMsg ?? ''))
  return {
    ts,
    level,
    type: pick('type', 'scope', 'source', 'module', 'category') != null ? String(pick('type', 'scope', 'source', 'module', 'category')) : null,
    nodeId: pick('nodeId', 'node_id', 'node') != null ? String(pick('nodeId', 'node_id', 'node')) : null,
    page: pick('page', 'workflow', 'wf', '工作流') != null ? String(pick('page', 'workflow', 'wf', '工作流')) : null,
    message,
    count: Number(pick('count')) || 1,
  }
}

// ─── 工作流字段（用户 2026-12-04：日志必须标明属于哪一张图）──────────；写口自己带 page 的（引擎 / 包 Board）以写口为准；没带的（logger sink / logNotice / 片段公告）由这里补当前页 —— 提供器由 sys-main 开机注入（wf-workflow-storage 那串 import 拉太重，直 import 会成环）
let _pageProvider: (() => string | null) | null = null
export function setCurrentPageKeyProvider(fn: (() => string | null) | null | undefined): void { _pageProvider = typeof fn === 'function' ? fn : null }
function currentPageKeyOf(): string | null { try { return (_pageProvider && _pageProvider()) || null } catch { return null } }

/** 本地入列（不跨窗转发）；opts.remote=true = 跨窗/回放进来的（不补页、不落盘，对面窗已补过写过） */
function _pushExecutionLog(entry: unknown, opts?: { remote?: boolean }) {
  const remote = !!(opts && opts.remote)
  const n = normalizeLogEntry(entry)
  const message = n.message
  const level = n.level
  const ts = n.ts
  const page = n.page || (remote ? null : currentPageKeyOf())
  const type = n.type
  const nodeId = n.nodeId
  const all = executionLogs.value
  const last = all.length ? all[all.length - 1] : null
  if (last && last.message === message && last.page === page && ts - last.ts <= LOG_MERGE_WINDOW_MS) {
    // 更严重的那一档连**类型**一起顶上来：否则屏幕上会出现「提示 ×2」却染着报错色；读的人会以为提示通道出了错（实景：toast 先写提示、错误条紧跟一条同文案的报错）
    const escalate = rankOf(level) > rankOf(last.level)
    // 级别相同时（两边都是 error）也换掉泛化的「提示」：明确的通道名比通用名更说明问题
    const specific = !escalate && last.type === '提示' && type && type !== '提示'
    const merged = {
      ...last,
      ts, // 跟最近一次：顶栏胶囊按 ts 挑「最新」，合并后它才是最新那条
      level: escalate ? level : last.level,
      type: escalate || specific ? (type ?? last.type) : last.type,
      count: (last.count || 1) + (n.count || 1),
    }
    executionLogs.value = [...all.slice(0, -1), merged]
    return merged
  }
  const item = {
    id: ++_logSeq,
    ts,
    nodeId,
    type,
    level,
    page,
    message,
    count: n.count,
  }
  executionLogs.value = [...executionLogs.value, item].slice(-500) // 保留最近 500 条
  return item
}

/* ── 跨窗去重（2026-12-04 同窗回显）──────────────────────────────；本窗经 addExecutionLog 写的条目，主进程现在也回显给本窗（为了让包 Board 直推 logCenter 的行能同窗可见）—— 靠 _uid 认出「自己刚发出去的那条」不再灌一遍 */
const _relaySeen: Set<string> = new Set()

/** 跨窗通道：本窗写一条 → 主进程存档并广播（含本窗回显，__echo 标记）。`page`/`_uid` 一起带：对面窗同一套 3 秒合并自动对上，本窗靠 _uid 去重。 */
let _relaySeq = 0
function _relayToOtherWindows(item: Record<string, any>) {
  const uid = `${item.ts}-${++_relaySeq}`
  _relaySeen.add(uid)
  if (_relaySeen.size > 200) _relaySeen.clear()
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as { electron?: { logCenter?: { append?: (e: unknown) => void } } }).electron
    : undefined
  try { electron?.logCenter?.append?.({ ts: item.ts, nodeId: item.nodeId, type: item.type, level: item.level, page: item.page, message: item.message, count: item.count, _uid: uid }) } catch { /* 纯浏览器环境没有通道，本地日志照常工作 */ }
}

export function addExecutionLog(entry: unknown) {
  const item = _pushExecutionLog(entry)
  _relayToOtherWindows(item)
  _queueLogFile(item)
  return item
}
/* ── 文件那一路（用户 2026-11-15：「外部要能实时查看」）──────────────────；走**既有**入口 `POST /api/logs/ui`（后端 `appendUiLog` 落 <私有根>/logs/ui-YYYY-MM-DD.log）；不新造第二套通道。批量：攒 800ms 或满 50 条发一次，绝不每条一发 HTTP；开关由主入口显式打开（`enableLogFileSink`）—— 单测里没人开，就不会在测试进程里发网络；落盘失败一律吞掉：界面那一份已经在屏上，写文件失败不能反过来影响业务 */
const LOG_FILE_FLUSH_MS = 800
const LOG_FILE_BATCH_MAX = 50
let _fileSinkOn = false
let _fileQueue = []
let _fileTimer = null

/** 主入口（main.ts）开机调一次：打开「界面日志 → 文件」这一半。 */
export function enableLogFileSink() { _fileSinkOn = true }

function _queueLogFile(item) {
  if (!_fileSinkOn) return
  // `merged` = 这一条是「同文案合并」写出来的（文件是只能追加的，外部 tail 的人靠这一格；分得清「真的又发生了一次」和「同一次被合并计数」；日志页那一侧看的是 ×N）；page 跟条目走（2026-12-04：不再统一写成「日志」，工作流归属在文件里也要保得住）
  _fileQueue.push({ ts: item.ts, level: item.level, type: item.type, nodeId: item.nodeId, page: item.page, message: item.message, count: item.count, merged: item.count > 1 })
  if (_fileQueue.length >= LOG_FILE_BATCH_MAX) { void _flushLogFile(); return }
  if (_fileTimer) return
  _fileTimer = setTimeout(() => { _fileTimer = null; void _flushLogFile() }, LOG_FILE_FLUSH_MS)
}

async function _flushLogFile() {
  if (!_fileSinkOn || !_fileQueue.length) return
  const batch = _fileQueue
  _fileQueue = []
  try {
    const [{ restFetch }, { buildConnectionConfig }] = await Promise.all([
      import('../node-packages/net/core/net-rest.ts'),
      import('./core-connection-config.ts'), // 2026-12-04 修正：buildConnectionConfig 真身在 core-connection-config（原先 import core-config 是错的 ⇒ 文件 sink 每次都静默炸，从未落过盘）
    ])
    await restFetch(buildConnectionConfig(), '/api/logs/ui', {
      method: 'POST',
      timeout: 4000,
      body: { entries: batch }, // 条目各自带 page（工作流），不再由这里统一盖「日志」戳
    })
  } catch { /* 后端不可达/写盘失败：界面日志照常，文件这半静默跳过 */ }
}

/** 应用提示统一入口（原 toast）：kind ∈ success / info / warning / error。
 *  第三参是旧 toast 的显示时长 —— 日志持久化后不再有意义，收下但不使用（调用点零改动迁移）。 */
export function logNotice(kind, message, _duration?) {
  const level = kind === 'warning' ? 'warn' : (kind || 'info')
  return addExecutionLog({ type: '提示', level, message: String(message ?? '') })
}

export function addNodeTiming(nodeId, ms) {
  const next = new Map(nodeTimings.value)
  next.set(nodeId, ms)
  nodeTimings.value = next
}

/* 清空那一格（2026-11-11 用户实拍：「日志清空了，关掉再打开又是那些旧日志」）；从前只清**本窗**的内存：主进程那份存档（`logCenterBuf`）原封不动 ⇒ 重开一扇日志窗时；`dump()` 把旧存档回放出来 ⇒ 用户看着像"清空这一下是假动作"；三件一起做：本地清 · 通知主进程清存档（主进程再广播给别的窗）· 收到广播的窗跟着清 */
export function clearExecutionLogs() {
  _clearLocal()
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as { electron?: { logCenter?: { clear?: () => unknown } } }).electron
    : undefined
  try { electron?.logCenter?.clear?.() } catch { /* 纯浏览器环境没有通道，本地日志照常清 */ }
}

/** 本窗清空（世代 +1）。世代这一格是「开窗拉存量」与「清空」撞车时的裁判：
 *  拉存量在途时清过 ⇒ 那份回放已经过期，不许再灌回来（否则清空之后旧日志又冒出来）。 */
let _clearSeq = 0
function _clearLocal(): void {
  executionLogs.value = []
  nodeTimings.value = new Map()
  _logSeq = 0
  _clearSeq++
  _relaySeen.clear()
  // 清空连「还没发出去的那一批」一起丢：否则清屏后文件里又冒出几条已经看不见的旧行
  _fileQueue = []
}

/** 后端文件日志（ui-*.log 尾部）回放进屏：只进内存，不回写文件、不广播、不盖页戳（这些行在文件里已经带 page）。 */
export function ingestExternalLogs(rows: unknown) {
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (row && typeof row === 'object') _pushExecutionLog(row, { remote: true })
  }
}

// ─── 跨窗汇聚接线（模块加载即挂；纯浏览器环境静默跳过）───────────────────；打开即拉一次主进程存档（其他窗在我打开前写的日志），再订阅增量；2026-12-04 统一标准：主进程广播含发送窗回显 —— 本窗 addExecutionLog 的条目靠 `_uid` 认出不再灌一遍；包 Board 直推的条目（无 `_uid`、`__echo=true`）本窗第一次真正进屏（以前被「排除发送窗」挡住，WQ 拉取日志同窗永远看不见的就是它）；远端条目一律 remote=true（不补页、不落盘）
;(() => {
  const electron = (typeof window !== 'undefined')
    ? (window as unknown as {
        electron?: {
          logCenter?: {
            append?: (e: unknown) => void
            dump?: () => Promise<Array<Record<string, unknown>>>
            onUpdate?: (cb: (e: Record<string, unknown>) => void) => void
            onClear?: (cb: () => void) => void
          }
        }
      }).electron
    : undefined
  if (!electron?.logCenter) return
  const ingestRelay = (entry: unknown) => {
    const e = (entry && typeof entry === 'object') ? entry as Record<string, unknown> : {}
    const uid = typeof e._uid === 'string' ? e._uid : null
    if (uid) {
      // 见过 = 本窗自己发出去的那条（回显）⇒ 丢；没见过 = 别的窗写的那条 ⇒ 照常进屏
      if (_relaySeen.has(uid)) return
      _relaySeen.add(uid); if (_relaySeen.size > 200) _relaySeen.clear()
    }
    const echoMine = e.__echo === true && !uid // 本窗包 Board 直推的那条：算本地来源，补页 + 落盘
    _pushExecutionLog(e, { remote: !echoMine })
  }
  try {
    electron.logCenter.onUpdate?.(ingestRelay)
    // 别的窗清空了 ⇒ 本窗跟着清（否则两扇窗各说各话）
    electron.logCenter.onClear?.(() => { _clearLocal() })
    // 拉存量在途时若被清过 ⇒ 那份回放已过期（世代对不上就不灌回来）
    const seqAtRequest = _clearSeq
    void electron.logCenter.dump?.()?.then?.((list) => {
      if (_clearSeq !== seqAtRequest) return
      for (const entry of (list || [])) {
        _pushExecutionLog(entry as Record<string, unknown>, { remote: true }) // 存档回放一律当远端：对面窗已补页、已落盘；_uid 在归一化层被丢弃，不影响
      }
    })
  } catch { /* 通道异常不影响本地日志 */ }
})()

// （2026-11-02 搬运时并入：PA4 那条 consoleLogs 通用流上面那条统一流已经管着同一件事 ——；它生前只有 CanvasPanel 一处 sink 喂入、零 UI 消费，属于「有生产者没读者」的死流；Logger sink 现在直接写 addExecutionLog（type=scope），第二真相源就地拆除。）

