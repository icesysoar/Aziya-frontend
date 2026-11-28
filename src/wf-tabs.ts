/**
 * wf-tabs.ts — 工作流 tab 清单 + 激活页同步层（；2026-09-22 读盘唯一真相源改造）
 * ============================================================================
 * 盘上 data/wf-tabs.json（经 /api/wf-tabs，合一文档 {tabs,active}）= 唯一真相源；
 * LS 两键（openaziya_wf_tabs_v1 / openaziya_wf_active）仅作一次性迁移口粮，读后即删。
 * - 开机 hydrateWfTabs()（main.ts 闸门链，mount 前）：有档→内存持有 hydratedDoc，
 *   setup 经 getHydratedTabs() 直取（不再覆写 LS 中转）；无档+本地存量→一次性上行
 *   迁移（幂等闸门）；离线→吞错返回 null（消费方空壳兜底空白工作流）。
 * - 写口 touchWfTabs()：结构性操作（开关/改名/排序/切页）调一行；600ms 防抖，
 *   **发射时刻**经 snapshotProvider 取最新 {tabs,active} 整文档 PUT —— 不在调用点
 *   取参（新建流程清单先变、active 后变，取参会发半新文档）。
 * - 跨窗同步（2026-09-22 双端一致性）：2.5s 轮询 + focus 立即拉 GET /api/wf-tabs，
 *   盘上文档与本窗已知值不一致 → 派发 'alpha-wf-tabs-remote' 交 tab 域应用；
 *   本窗推送在途/防抖未发时让位，推送成功登记回声值，不倒灌不乒乓。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { lsGet, lsSet, lsDel } from './core-safe-storage.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { isLightBootEntry } from './sys-boot-entry.ts'
const WF_TABS_LS_KEY = 'openaziya_wf_tabs_v1'
const WF_ACTIVE_LS_KEY = 'openaziya_wf_active'
const MIGRATED_KEY = 'openaziya.wfTabs.migrated'

export interface WfTabsSnapshot {
  tabs: unknown[]
  active: string
}

/** 页签清单里的一条（形状与 use-workflow-tabs 那份对齐；多带字段原样交回） */
export interface WfTabEntry { type: string; label?: string; kind?: string; [k: string]: unknown }

/**
 * 目标图不在这个应用工作流的页签清单里时，补一条引用页签（判据只这一处，任务账 ）。
 * 语义抄「从工作流库打开」那一条（App.vue 的 onOpenWorkflowFromLibraryEvent）：
 * **要在页上打开一张图，就得先有那一页**。缺这一步的实测后果：`app_switch_workflow`
 * 切到一张不在清单里的图，图瞬时装上、随后被页签同步夹回原页 —— 调用方读到的是
 * 「已切到…（9 节点 / 9 连线）」而屏上是三枚空栏占位（§1.6 的假成功形状）。
 * `added:false` = 原样交回（已在清单里 / 目标名空），调用方据此决定要不要落盘与播报。
 * 不改传入的那份数组（幂等、不串台）。
 */
export function ensureTabForType(
  tabs: readonly WfTabEntry[],
  type: string,
  label: string,
): { tabs: WfTabEntry[]; added: boolean } {
  const copy = tabs.map((x) => ({ ...x }))
  const t = String(type || '').trim()
  if (!t) return { tabs: copy, added: false }
  if (copy.some((x) => String(x?.type) === t)) return { tabs: copy, added: false }
  return { tabs: [...copy, { type: t, label: String(label || t), kind: 'blank' }], added: true }
}

export interface HydrateWfTabsResult {
  mode: 'server' | 'migrated' | 'empty' | 'offline'
  doc: WfTabsSnapshot | null
}

let snapshotProvider: (() => WfTabsSnapshot) | null = null
/** App.vue setup 注册：发射时口粮从那里现取（防抖窗口内的多次变更合并为最后状态） */
export function registerWfTabsSource(fn: () => WfTabsSnapshot): void {
  snapshotProvider = fn
}

function isDoc(v: unknown): v is WfTabsSnapshot {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const d = v as { tabs?: unknown; active?: unknown }
  return Array.isArray(d.tabs) && d.tabs.length > 0 && typeof d.active === 'string'
}

let hydratedDoc: WfTabsSnapshot | null = null
/** mount 前 hydrateWfTabs() 拿到的盘上权威文档；null = 服务端无档/不可达（消费方空壳兜底） */
export function getHydratedTabs(): WfTabsSnapshot | null {
  return hydratedDoc
}

/** 开机水合（永不抛错）。须在 Pinia/App.vue setup 之前 await。 */
export async function hydrateWfTabs(): Promise<HydrateWfTabsResult> {
  let doc: unknown
  try {
    doc = await restFetch(buildConnectionConfig(), '/api/wf-tabs', { timeout: 2000 })
  } catch (e) {
    console.warn('[wf-tabs] 后端不可达，本次会话无 tab 水合（空壳兜底）:', String(e))
    return { mode: 'offline', doc: null }
  }
  if (isDoc(doc)) {
    hydratedDoc = { tabs: doc.tabs, active: doc.active }
    _lastServerJson = JSON.stringify(hydratedDoc)
    // 盘上权威已到手 → 旧 LS 镜像键一次性清除（防第二真相源复活）
    lsDel(WF_TABS_LS_KEY)
    lsDel(WF_ACTIVE_LS_KEY)
    return { mode: 'server', doc: hydratedDoc }
  }
  if (doc !== null) return { mode: 'empty', doc: null } // 意外 shape：不迁移不覆写，等服务端裁决

  // 无档 → 首启一次性上行迁移（仅推「本地显式存过」的值；默认四 tab 从未落 LS 即无 raw，不冒充用户意图）
  const rawTabs = lsGet(WF_TABS_LS_KEY)
  if (!rawTabs || lsGet(MIGRATED_KEY)) return { mode: 'empty', doc: null }
  let tabs: unknown
  try { tabs = JSON.parse(rawTabs) } catch { return { mode: 'empty', doc: null } }
  if (!Array.isArray(tabs) || !tabs.length) return { mode: 'empty', doc: null }
  // 空壳裁定: 不再兜底 'chat' 预置页 —— 极端脏数据下宁可留空由消费方回落首个 tab
  const active = lsGet(WF_ACTIVE_LS_KEY) || String((tabs[0] as { type?: string }).type || '')
  try {
    await restFetch(buildConnectionConfig(), '/api/wf-tabs', { method: 'PUT', body: { tabs, active }, timeout: 5000 })
    hydratedDoc = { tabs, active }
    _lastServerJson = JSON.stringify(hydratedDoc)
    lsSet(MIGRATED_KEY, '1')
    lsDel(WF_TABS_LS_KEY)
    lsDel(WF_ACTIVE_LS_KEY)
    return { mode: 'migrated', doc: hydratedDoc }
  } catch (e) {
    console.warn('[wf-tabs] 一次性上行迁移失败（下次启动重试）:', String(e))
    return { mode: 'offline', doc: null }
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
/** 结构性变更后调用：600ms 防抖整文档 PUT（发射时现取快照）。
 *  _pushPending 期间轮询让位（本地为准，防离线期的远端陈旧档倒灌覆盖本地编辑）。 */
let _pushPending = false
export function touchWfTabs(): void {
  _pushPending = true
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void doPush()
  }, 600)
}

async function doPush(): Promise<void> {
  if (!snapshotProvider) { _pushPending = false; return }
  const snap = snapshotProvider()
  if (!snap || !Array.isArray(snap.tabs) || !snap.tabs.length) { _pushPending = false; return }
  try {
    await restFetch(buildConnectionConfig(), '/api/wf-tabs', { method: 'PUT', body: snap, timeout: 5000 })
    _lastServerJson = JSON.stringify(snap) // 回声抑制: 自己刚推的整文档不再倒灌
    // 本窗已把整文档写盘 → 内存权威同步到这份（否则 getHydratedTabs 停在开机快照：
    // 首启无档时它会一直返回 null，画布保存取不到当前页签标题，只能落默认名）。
    hydratedDoc = { tabs: snap.tabs, active: snap.active }
  } catch (e) {
    console.warn('[wf-tabs] 上盘失败（离线兜底）:', String(e))
  }
  _pushPending = false
}

// ─── 跨窗同步（2026-09-22 双端一致性）─────────────────────────────────────
// 应用壳与网页版各是一扇窗 —— tab 清单/激活页以盘上合一文档为准轮询对齐:
// 2.5s 定时 + focus 立即拉; 服务端文档与本地已知值不同 → 派发
// 'alpha-wf-tabs-remote' 由 tab 域 (use-workflow-tabs) 应用。
let _lastServerJson: string | null = null
let _polling = false
async function pollWfTabs(): Promise<void> {
  if (_polling || _pushPending || timer != null) return // 本地推送在途/防抖未发 → 让位
  _polling = true
  try {
    const doc = await restFetch(buildConnectionConfig(), '/api/wf-tabs', { timeout: 3000 })
    if (!isDoc(doc)) return
    const s = JSON.stringify({ tabs: doc.tabs, active: doc.active })
    if (s === _lastServerJson) return
    _lastServerJson = s
    hydratedDoc = { tabs: doc.tabs, active: doc.active }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('alpha-wf-tabs-remote', { detail: hydratedDoc }))
    }
  } catch { /* 离线静默 */ } finally { _polling = false }
}
// 副窗（设置 / 日志 / 仓库）是轻启动：它不画工作流，也没有工作流 tab 域要同步。
// 这一条 2.5s 轮询在副窗里只是白烧电（且会派发 alpha-wf-tabs-remote 给一个没有消费方的页面）。
// 判据与 main.ts / App.vue / use-workflow-tabs 同源（lib/boot-entry.ts）。
const lightBootWfTabs = typeof window !== 'undefined' && isLightBootEntry(window.location.hash)
if (typeof window !== 'undefined' && !lightBootWfTabs) {
  window.setInterval(() => { void pollWfTabs() }, 2500)
  window.addEventListener('focus', () => { void pollWfTabs() })
}
