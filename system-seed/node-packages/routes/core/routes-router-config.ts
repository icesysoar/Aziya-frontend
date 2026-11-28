/**
 * router-config.ts — 模型分档路由配置存取（吸收 EvoX M3 · ）
 * ============================================================================
 * 存法：和 `openaziya.currentModel` / `openaziya.compactionGate` 同一格
 * （data/user-settings.json 的「localStorage 键无损镜像」），键 `openaziya.router`
 * 落一个 JSON 字符串（router 整块 config）。盘上那份是真相源（§2.10 数据本地化）。
 *
 * 服务端读取（路由判定用）走 loadRouterConfig()；客户端经通用 /api/user-settings
 * PUT 那口写这一格（USER_SYNC_KEYS 里登记了 openaziya.router，见 lib/user-settings.ts）。
 * 缺格 / 坏 JSON 一律 normalizeRouterConfig() 兜底（禁假读、禁崩）。
 *
 * 安全底线：router 是"只选哪个 provider+model"的策略，不是凭据。落盘只认
 * 已登记的那一个键，不碰其他键（mergeUserSettings 是按键浅合并）。
 */

import { normalizeRouterConfig, type RouterConfig } from './routes-router-tier.ts'
import { USER_SETTINGS_FILE } from '../../../src/core-runtime-data.ts'
import { loadUserSettings, mergeUserSettings, persistUserSettings } from '../../../src/core-settings-store.ts'
export const ROUTER_SETTINGS_KEY = 'openaziya.router'

/** 盘上原始字符串（可能为空 = 未配置）。给读数/日志用。 */
export function readRawRouterSettings(file: string = USER_SETTINGS_FILE): string | null {
  const all = loadUserSettings(file)
  const v = all[ROUTER_SETTINGS_KEY]
  return v != null ? String(v) : null
}

/** 服务端路由判定读这一格：无/坏格返回全默认（不抛、不假读）。 */
export function loadRouterConfig(file: string = USER_SETTINGS_FILE): RouterConfig {
  const raw = readRawRouterSettings(file)
  if (!raw) return normalizeRouterConfig()
  try {
    return normalizeRouterConfig(JSON.parse(raw))
  } catch {
    // 坏 JSON 当未配置：假读比不读更坏（§1.6）
    return normalizeRouterConfig()
  }
}

/** 把一个 RouterConfig 落盘成 openaziya.router 格（按键浅合并，不碰别键）。 */
export function saveRouterConfig(config: RouterConfig, file: string = USER_SETTINGS_FILE): void {
  const doc = loadUserSettings(file)
  const next = mergeUserSettings(doc, { [ROUTER_SETTINGS_KEY]: JSON.stringify(config) })
  persistUserSettings(file, next)
}

/** 判定该格"已配置且非惰性"（至少一档给了 modelId）。惰性 = 三档都无 modelId。 */
export function isRouterConfigured(config: RouterConfig): boolean {
  return !config.disable && !!(config.tiers.cheap?.modelId || config.tiers.mid?.modelId || config.tiers.expensive?.modelId)
}
