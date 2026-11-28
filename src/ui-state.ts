/**
 * ui-state.ts — 界面杂项同步层（，数据本地化低缺口收尾）
 * ============================================================================
 * 口径同 「localStorage 键无损镜像」：盘上 data/ui-state.json
 * （经 mock /api/ui-state，与 user-settings 同一套 settings-store 泛型函数）= 真相源；
 * LS 降离线兜底缓存。覆盖域（只此白名单，其余键一概不上盘）：
 *   openaziya_ws_list_v1        工作区目录清单（JSON 串）
 *   alpha_node_favorites        节点收藏（JSON 串）
 *   alpha_node_usage            节点使用频次（JSON 串）
 *   openaziya.sidebar.view.v1   左栏视图 {groupBy,orderBy}（JSON 串）
 *   alpha_node_packages_disabled 节点包禁用集（包 id JSON 数组；跨刷新的「卸载」）
 *   openaziya.draft.*           聊天输入草稿（**动态族**，按 sendTarget 分键，裸串；
 *                               每击键都写 → 必须走 600ms 防抖）
 * 消费端读路全部不动（现场直读 LS）：水合先于 mount 覆写 LS 即生效。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
export const UI_STATE_STATIC_KEYS = [
  'openaziya_ws_list_v1',
  'alpha_node_favorites',
  'alpha_node_usage',
  'openaziya.sidebar.view.v1',
  'alpha_node_packages_disabled',
  // 2026-09-26 WQ 因子研究链族：STATE 四不变量（round/path/excluded/submittable/streak），
  // 由 wq/memory 节点执行后写回（node-packages/wq-blueprint/state.ts），跨刷新续跑必需。
  'openaziya_wq_state_v1',
  // 2026-09-26 MS-12 小说域：当前在写的书 id（章纲驾驶舱选定 → 五 Board 与五执行器共读，
  // 节点 widget `book` 留空时回落到它）。书自身的 STATE/管道/产物不在这里 —— 走 data/novels/。
  'openaziya_novel_active_book',
  // 2026-10-06 关系图谱：外观 + 筛选参数（斥力/线长/大小/箭头/深度/筛选/分组配色/两个显示开关）。
  // Obsidian 的图谱选项本来就会记住；这份是纯视图偏好，既不写进图也不写进任何文档。
  'openaziya.graph.settings.v1',
  // 2026-10-07 阅读器悬停预览（Obsidian 的 Page preview）那颗开关。纯视图偏好，不落进任何文档。
  'openaziya.reader.preview.v1',
  // 2026-10-10 阅读器「属性」那一块的折叠态（Obsidian 的 .metadata-container.is-collapsed）。
  // 与上面那颗同性质：视图偏好，不写进任何一篇文档（写进去就等于往别人的 md 里塞我们的私有键）。
  'openaziya.reader.propsFold.v1',
  // 2026-10-08 Base 视图：拖过的列宽（按「Base 名 + 视图名」分档存）。Obsidian 的列宽本来就是记住的，
  // 而它既不属于那张 *.base 的定义（Obsidian 打开同一份文件时不该看到我们的私有键），也不属于图。
  'openaziya.base.colw.v1',
  // 2026-10-26 应用态布局快照（编辑抽屉「保存布局/还原布局」）: dock 树 + 暂存名单的
  // 用户显式快照, 单槽覆盖式。写口 = AppDockLayout（LS 落笔后 pushUiStateKey 上盘）。
  'openaziya.app.layoutSnapshot.v1',
] as const
export const UI_STATE_KEY_PREFIXES = [
  'openaziya.draft.',
  // 关系图谱的**每节点镜像**：节点参数（工作流里那颗板）是手动保存的，光靠它会丢；
  // 镜像按节点分档（`openaziya.graph.settings.v1.<nodeId>`），两块板互不顶掉、重启也能读回。
  'openaziya.graph.settings.v1.',
] as const

export function isUiStateKey(key: string): boolean {
  return (UI_STATE_STATIC_KEYS as readonly string[]).includes(key)
    || UI_STATE_KEY_PREFIXES.some((p) => key.startsWith(p))
}

const MIGRATED_KEY = 'openaziya.uiState.migrated'

export interface HydrateUiStateResult {
  applied: number
  mode: 'server' | 'migrated' | 'empty' | 'offline'
}

/** 开机水合（永不抛错：失败=离线兜底模式）。须在 createApp/mount 之前 await。 */
export async function hydrateUiState(): Promise<HydrateUiStateResult> {
  let doc: unknown
  try {
    doc = await restFetch(buildConnectionConfig(), '/api/ui-state', { timeout: 2000 })
  } catch (e) {
    console.warn('[ui-state] 后端不可达，沿用 localStorage 离线兜底:', String(e))
    return { applied: 0, mode: 'offline' }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { applied: 0, mode: 'empty' }
  let applied = 0
  for (const [k, v] of Object.entries(doc as Record<string, unknown>)) {
    if (!isUiStateKey(k) || typeof v !== 'string') continue // 白名单外键不落本地
    try {
      localStorage.setItem(k, v)
      applied++
    } catch { /* 隐私模式：内存内生效即可 */ }
  }
  if (applied > 0) return { applied, mode: 'server' }

  // 盘上无此域 → 首启一次性上行迁移：扫 LS 命中白名单的键（只推用户显式存过的）
  if (localStorage.getItem(MIGRATED_KEY)) return { applied: 0, mode: 'empty' }
  const patch: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k || !isUiStateKey(k)) continue
    const v = localStorage.getItem(k)
    if (typeof v === 'string') patch[k] = v
  }
  if (Object.keys(patch).length === 0) return { applied: 0, mode: 'empty' }
  try {
    await restFetch(buildConnectionConfig(), '/api/ui-state', { method: 'PUT', body: patch, timeout: 5000 })
    localStorage.setItem(MIGRATED_KEY, '1')
    return { applied: 0, mode: 'migrated' }
  } catch (e) {
    console.warn('[ui-state] 一次性上行迁移失败（下次启动重试）:', String(e))
    return { applied: 0, mode: 'offline' }
  }
}

const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>()

/** 写口收点调用：LS 更新后 600ms 防抖上推单键（草稿=每击键，全靠这里合并） */
export function pushUiStateKey(key: string): void {
  if (!isUiStateKey(key)) return
  if (typeof localStorage === 'undefined') return
  const existing = pendingTimers.get(key)
  if (existing) clearTimeout(existing)
  pendingTimers.set(key, setTimeout(() => {
    pendingTimers.delete(key)
    void doPush(key)
  }, 600))
}

async function doPush(key: string): Promise<void> {
  if (typeof localStorage === 'undefined') return // 防抖窗口内存储被撤（Node 测试环境拆桩）：放弃本次
  const v = localStorage.getItem(key) // null = 键被移除 → 服务端 merge 同步删键
  try {
    await restFetch(buildConnectionConfig(), '/api/ui-state', { method: 'PUT', body: { [key]: v }, timeout: 5000 })
  } catch (e) {
    console.warn('[ui-state] 键上盘失败（离线兜底）' + key + ':', String(e))
  }
}
