/**
 * user-settings.ts — 设置中枢同步层（，数据本地化 Phase H）
 * 口径：盘上（data/user-settings.json，经 mock /api/user-settings）= 真相源，localStorage
 * 降级为离线兜底。传输是「键无损镜像」——只搬原始字符串，不解释各键 schema。
 * - hydrateUserSettings()：服务端有键 → 覆写 localStorage（须在 Pinia store 初始化/主题回放前 await）；
 * - 服务端空且本地有存量 → 一次性幂等上行迁移；
 * - 各写口落盘后 pushUserSettingsKey(key)：600ms 防抖、只 PUT 变更键；
 * - 后端不可达：静默降级（localStorage 仍生效），不阻断启动。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块经 i18n/compaction-gate 进入 Node 直跑单测图（type-stripping 无扩展名解析）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
// 设置保存总线事件名单点（与 SettingsModal 派发、CanvasPanel 订阅共读一枚）
import { SETTINGS_SAVED_EVENT } from './core-settings-live.ts'
/** 同步白名单 = 原 localStorage 键（新增设置类键在此登记即得落盘，其余键一概不动） */
export const USER_SYNC_KEYS = [
  'alpha_settings_v1',
  'hana-theme',
  'alpha_locale_v1',
  'openaziya.chatMode',
  'openaziya.compactionGate',
  'openaziya.currentModel',
  'openaziya.currentProvider',
  'openaziya.agentHooks',
  'openaziya.devEnv',
  'openaziya.thinking',
'openaziya.referenceDirs',
  // M3 模型分档路由配置（吸收 EvoX）：server 端读 openaziya/router-apply 用它选档
  'openaziya.router',
  // 工作步骤展示（四档 + 折叠时机 + 折叠后留哪些回复）—— 真相源在 chat-dialog/transcript-view.ts
  'openaziya.chat.transcriptView',
  // 应用态面板 tab 条的摆放（byPanel: panelId -> top/bottom/left/right/hidden）
  'openaziya.appStatusStrip',
  // T3 板块外观模板库（存/列/删/套；同 id 覆盖，走本文件统一落盘管道）
  'openaziya.appearanceTemplates',
  ] as const

export type UserSyncKey = (typeof USER_SYNC_KEYS)[number]

/** 一次性上行迁移的幂等闸门（存 localStorage：本机浏览器迁移过一次即可，盘上为准） */
const MIGRATED_KEY = 'openaziya.userSettings.migrated'

export interface HydrateResult {
  applied: number
  mode: 'server' | 'migrated' | 'empty' | 'offline'
}

/**
 * 水合到的值（本会话内存真相源）。
 * 为什么不能只靠 localStorage：Electron 进程若写不进自己的配置目录（权限/配额/存储后端只读），
 * `setItem` 会静默失败或只在内存里成功，下一次全量重启就读回磁盘旧值 —— 用户刚调的主题/字体
 * 「下次打开怎么都不认识了」。读侧因此优先取这里，localStorage 只做离线兜底。
 */
const hydratedValues = new Map<string, string>()

export function readHydratedUserSetting(key: string): string | null {
  return hydratedValues.has(key) ? hydratedValues.get(key)! : null
}

export function rememberHydratedUserSetting(key: string, value: string): void {
  hydratedValues.set(key, value)
}

export function forgetHydratedUserSetting(key: string): void {
  hydratedValues.delete(key)
}

export function clearHydratedUserSettings(): void {
  hydratedValues.clear()
}

/** 白名单键的读取口：本会话水合值优先，localStorage 离线兜底；坏存储不抛 */
export function readUserSettingRaw(key: UserSyncKey): string | null {
  const hydrated = readHydratedUserSetting(key)
  if (hydrated !== null) return hydrated
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key)
  } catch {
    return null
  }
}

/** 白名单键的写入口：内存镜像 + localStorage 镜像 + 立即上推，落盘管道唯一收口 */
export function writeUserSettingRaw(key: UserSyncKey, value: string): void {
  rememberHydratedUserSetting(key, value)
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value)
  } catch { /* 存储后端只读：内存镜像仍然生效 */ }
  pushUserSettingsKeyNow(key)
}

/** 开机水合（永不抛错：失败=离线兜底模式） */
export async function hydrateUserSettings(): Promise<HydrateResult> {
  let doc: unknown
  try {
    doc = await restFetch(buildConnectionConfig(), '/api/user-settings', { timeout: 2000 })
  } catch (e) {
    console.warn('[user-settings] 后端不可达，沿用 localStorage 离线兜底:', String(e))
    return { applied: 0, mode: 'offline' }
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { applied: 0, mode: 'empty' }
  const record = doc as Record<string, unknown>

  let applied = 0
  for (const key of USER_SYNC_KEYS) {
    const v = record[key]
    if (typeof v === 'string') {
      // 先记内存：写不进 localStorage 时它仍是本会话/本进程的真相源
      hydratedValues.set(key, v)
      try {
        localStorage.setItem(key, v)
        applied++
      } catch { /* 隐私模式 / 存储后端只读：内存内生效即可 */ }
    }
  }
  if (applied > 0) {
    // 水合覆写了 alpha_settings_v1 → 重放设置总线（同标签页 setItem 不触发 storage 事件，
    // group-chat-feature 等响应式消费方依赖该事件同步，对齐 SettingsModal.saveSettings 的派发）
    if ('alpha_settings_v1' in record && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(SETTINGS_SAVED_EVENT))
    }
    return { applied, mode: 'server' }
  }

  // 盘上无此域 → 首启一次性上行迁移（只推「用户显式存过」的键，DEFAULT 合并值不冒充用户意图）
  if (localStorage.getItem(MIGRATED_KEY)) return { applied: 0, mode: 'empty' }
  const patch: Record<string, string> = {}
  for (const key of USER_SYNC_KEYS) {
    const v = localStorage.getItem(key)
    if (typeof v === 'string') patch[key] = v
  }
  if (Object.keys(patch).length === 0) return { applied: 0, mode: 'empty' }
  try {
    await restFetch(buildConnectionConfig(), '/api/user-settings', { method: 'PUT', body: patch, timeout: 5000 })
    localStorage.setItem(MIGRATED_KEY, '1')
    return { applied: 0, mode: 'migrated' }
  } catch (e) {
    console.warn('[user-settings] 一次性上行迁移失败（下次启动重试）:', String(e))
    return { applied: 0, mode: 'offline' }
  }
}

const pendingTimers = new Map<UserSyncKey, ReturnType<typeof setTimeout>>()

/**
 * 把还在防抖窗口里的键立刻上推。给「改完可能马上刷新/退出」用：
 * 600ms 窗口内刷新，盘上还是旧值，下次开机就会把用户刚改的档覆盖回去。
 * Electron 的 reload / 关窗会触发 pagehide，这里挂一次即可；测试也可直接调。
 */
export async function flushPendingUserSettings(): Promise<void> {
  const keys = [...pendingTimers.keys()]
  if (!keys.length) return
  for (const t of pendingTimers.values()) clearTimeout(t)
  pendingTimers.clear()
  await Promise.all(keys.map((k) => doPush(k)))
}

/**
 * pagehide 的**单一订阅点**：全仓只挂这一颗监听器，别处要「刷新/关窗前留一份」就往这里登记。
 * 不另挂第二颗不是洁癖 —— 每多一颗就是 C-11 那本资源释放账上一格收不掉的命中。
 */
const pageHideSubs: Array<() => void> = []
export function onPageHideFlush(fn: () => void): void { pageHideSubs.push(fn) }

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const fn of pageHideSubs) {
      try { fn() } catch { /* 一颗抛错不许带走别颗 */ }
    }
    void flushPendingUserSettings()
  })
}

/** 写口收点调用：localStorage 更新后增量上推单键（600ms 防抖合并连续点击） */
export function pushUserSettingsKey(key: UserSyncKey): void {
  if (!(USER_SYNC_KEYS as readonly string[]).includes(key)) return // 白名单外键不上盘
  if (typeof localStorage === 'undefined') return // Node/SSR 无存储环境：本地都存不了，无从上盘
  const existing = pendingTimers.get(key)
  if (existing) clearTimeout(existing)
  pendingTimers.set(key, setTimeout(() => {
    pendingTimers.delete(key)
    void doPush(key)
  }, 600))
}

/**
 * 立即上推（不防抖）。给「点完就可能立刻刷新」的键用 —— 主题切换就是这一档：
 * 600ms 窗口内刷新，盘上还是旧值，开机水合会把用户刚点的档覆盖回去。
 * 同一键只保留最后一次写入由服务端 merge 保证，不依赖本地防抖。
 */
export function pushUserSettingsKeyNow(key: UserSyncKey): void {
  if (!(USER_SYNC_KEYS as readonly string[]).includes(key)) return
  if (typeof localStorage === 'undefined') return
  void doPush(key)
}

async function doPush(key: UserSyncKey): Promise<void> {
  if (typeof localStorage === 'undefined') return // 防抖窗口内存储被撤（Node 测试环境拆桩）：放弃本次
  const v = localStorage.getItem(key) // null = 键被移除 → 服务端同步删键
  try {
    await restFetch(buildConnectionConfig(), '/api/user-settings', { method: 'PUT', body: { [key]: v }, timeout: 5000 })
  } catch (e) {
    // 断网窗口内的写只能丢（离线兜底语义）；重启后任何一次本地写会再推
    console.warn('[user-settings] 键上盘失败（离线兜底）' + key + ':', String(e))
  }
}

/**
 * 顶层单键直读直写（2026-10-09 新增，给「壳内 AI 浏览器」那一格用）。
 *
 * 为什么不走上面那族镜像：那族搬的是 **localStorage 键**，而 `shellBrowser` 不属于 localStorage 域 ——
 * 它是**主进程开机读一次**的开关（`src/electron/main/main.ts` 读 `doc['shellBrowser']` 决定要不要起领帧循环）。
 * 把它塞进 `alpha_settings_v1` 那团 JSON 里，主进程那一格就永远读不到（键在文档的顶层，不在镜像串里）。
 *
 * 写只发**这一格**（`{ [key]: value }`）：`PUT /api/user-settings` 在服务端是 merge
 * （`routes-settings.ts` 的 `mergeUserSettings(load, json)`），所以整份文档不必经过这里，
 * 也就没有"渲染层拿旧快照覆盖别人刚写的键"那一类事故。
 */
export async function getUserSettingsTopKey(key: string): Promise<string> {
  try {
    const doc = await restFetch(buildConnectionConfig(), '/api/user-settings', { timeout: 3000 })
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ''
    const v = (doc as Record<string, unknown>)[key]
    return v === undefined || v === null ? '' : String(v)
  } catch {
    return '' // 读不到 ≠ 开：与主进程那条「读设置失败按不开处理」同口径
  }
}

/** 写顶层单键；回 false = 没写进去（后端不可达），调用方要把话说明白而不是假装成功 */
export async function putUserSettingsTopKey(key: string, value: string): Promise<boolean> {
  try {
    await restFetch(buildConnectionConfig(), '/api/user-settings', { method: 'PUT', body: { [key]: value }, timeout: 5000 })
    return true
  } catch (e) {
    console.warn('[user-settings] 顶层键写入失败 ' + key + ':', String(e))
    return false
  }
}
