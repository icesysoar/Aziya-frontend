/**
 * llm-auto-model.ts —— 「Auto 选模档」的单一判据（纯函数，零 IO / 零时钟）。
 * ============================================================================
 * 背景（壳需求 C1）：原版 Trae SOLO 模型菜单含 Auto 档（自动选模）。壳此前
 * `GET /api/providers/summary` 的 providers 里没有任何 Auto 条目，也没有一条
 * 「请求 model=Auto 时由壳路由到当前可用模型」的判据。
 *
 * 本文件只做三件事：
 *   ① `autoModelProviderSummary()`：summary 响应里置顶的合成条目（包按既有
 *      providers 形状消费即可零改动看到 Auto）；
 *   ② `isAutoModelName()`：判断请求是否点名 Auto；
 *   ③ `pickAutoModel()`：按可用性挑一颗真正能跑的模型 —— 顺序：
 *      a. 角色 chat 指定的模型（可用时）；
 *      b. DSH 默认模型（其提供方已配好且清单里有这一颗时）；
 *      c. 内置 llama.cpp 盘上名册里最小的一颗（复用 pickSmallestLocalModel）；
 *      d. 其它启用且配置完整的提供方里第一颗非嵌入模型。
 *      候选判定复用 provider-models.ts 的 `checkModelAvailability` / `providerModelsOf`，
 *      不在这里另抄一套「算不算可用」。
 *
 * ⚠️ 本文件不读盘、不发请求；调用方（sys-server.ts）把 summary 形状的 providers 与
 *    角色/DSH 事实传进来。返回 null 时调用方必须如实报「需要先配置模型」，不兜假默认。
 */
import {
  checkModelAvailability,
  isBuiltinLlamaProvider,
  providerModelsOf,
  providerNeedsApiKey,
  type ModelEntry,
} from './llm-provider-models.ts'
import { pickSmallestLocalModel } from '../../../src/core-local-model-pick.ts'

export const AUTO_PROVIDER_ID = 'auto'
export const AUTO_MODEL_ID = 'Auto'
export const AUTO_MODEL_HINT = '按可用性与配额自动选择'

/** 请求是不是点名 Auto 档（大小写/空白容错；空串不算——空模型是既有兜底语义，不改） */
export function isAutoModelName(model: unknown): boolean {
  return String(model ?? '').trim().toLowerCase() === 'auto'
}

/** summary 里的合成 Auto 条目 —— 形状对齐 buildProviderSummary 的最小可用子集，置顶插入 providers */
export function autoModelProviderSummary(): Record<string, unknown> {
  const models: ModelEntry[] = [{ id: AUTO_MODEL_ID, name: AUTO_MODEL_ID, hint: AUTO_MODEL_HINT }]
  return {
    type: 'auto',
    auth_type: 'optional',
    display_name: AUTO_MODEL_ID,
    base_url: '',
    api: 'auto',
    api_key: '',
    headers: {},
    models,
    custom_models: [],
    enabled: true,
    models_disabled: [],
    has_credentials: true,
    supports_oauth: false,
    can_delete: false,
    custom: false,
    is_configured: true,
    config_status: 'ok',
    scope: 'online',
    hint: AUTO_MODEL_HINT,
  }
}

interface AutoProviderLike {
  type?: string
  display_name?: string
  base_url?: string
  auth_type?: string
  api_key?: string
  has_credentials?: boolean
  is_configured?: boolean
  config_status?: string
  enabled?: boolean
  models?: ModelEntry[] | null
  custom_models?: ModelEntry[] | null
  models_disabled?: string[] | null
}

function providerUsable(p: AutoProviderLike | null | undefined): boolean {
  if (!p) return false
  if (p.enabled === false) return false
  if (p.is_configured === false || String(p.config_status || '') === 'needs_setup') return false
  if (providerNeedsApiKey(p) && p.has_credentials !== true && !String(p.api_key || '').trim()) return false
  return true
}

function isEmbeddingModel(id: string): boolean {
  return /(embed|rerank)/i.test(String(id || ''))
}

export interface AutoModelPick {
  model: string
  provider: string
  providerName: string
  /** 选型来源：role=角色表 / dsh=DSH 默认 / local=内置 llama.cpp 最小 / available=首个可用提供方 */
  via: 'role' | 'dsh' | 'local' | 'available'
  reason: string
}

export interface PickAutoModelOptions {
  /** 五角色表里的 chat 模型（可空） */
  roleModel?: string
  /** DSH 默认模型（可空） */
  dshDefault?: { provider?: string; model?: string } | null
}

/**
 * 从 summary 形状的 providers 里挑出 Auto 要路由到的那颗模型。
 * 找不到可用模型返回 null（不猜、不返回假默认）。
 */
export function pickAutoModel(
  providers: Record<string, AutoProviderLike> | null | undefined,
  opts: PickAutoModelOptions = {},
): AutoModelPick | null {
  if (!providers || typeof providers !== 'object') return null

  const pickNamed = (model: unknown, via: AutoModelPick['via'], providerHint?: string): AutoModelPick | null => {
    const m = String(model ?? '').trim()
    if (!m || isAutoModelName(m)) return null
    const r = checkModelAvailability({
      model: m,
      provider: providerHint,
      providers: providers as never,
    })
    if (!r.ok) return null
    return {
      model: m,
      provider: r.providerId,
      providerName: r.providerName || r.providerId,
      via,
      reason: `${via === 'role' ? '角色 chat' : 'DSH 默认'}指定模型可用：${r.providerName || r.providerId}/${m}`,
    }
  }

  const byRole = pickNamed(opts.roleModel, 'role')
  if (byRole) return byRole

  const byDsh = pickNamed(opts.dshDefault?.model, 'dsh', opts.dshDefault?.provider)
  if (byDsh) return byDsh

  const entries = Object.entries(providers).filter(([pid, p]) => pid !== AUTO_PROVIDER_ID && p && p.enabled !== false)

  // 已配置凭据的在线提供方优先（稳定按配置顺序取第一颗非嵌入模型）：真正能应答的概率最高
  for (const [pid, p] of entries) {
    if (isBuiltinLlamaProvider(p.base_url)) continue
    if (!providerUsable(p) || p.has_credentials !== true) continue
    const models = providerModelsOf(p).map((m) => m.id).filter((id) => !isEmbeddingModel(id))
    if (!models.length) continue
    const model = models[0]
    return {
      model,
      provider: pid,
      providerName: String(p.display_name || pid),
      via: 'available',
      reason: `已配置凭据的提供方 ${p.display_name || pid} 的模型：${model}`,
    }
  }

  // 次选内置 llama.cpp：盘上名册里按 pickSmallestLocalModel 挑最小的一颗（它由壳自愈加载）
  for (const [pid, p] of entries) {
    if (!isBuiltinLlamaProvider(p.base_url) || !providerUsable(p)) continue
    const ids = providerModelsOf(p).map((m) => m.id).filter((id) => !isEmbeddingModel(id))
    if (!ids.length) continue
    const smallest = pickSmallestLocalModel(ids, { allowBelowMin: true })
    const model = smallest || ids[0]
    return {
      model,
      provider: pid,
      providerName: String(p.display_name || pid),
      via: 'local',
      reason: `内置 llama.cpp 可用模型里选最小的一颗：${model}`,
    }
  }

  // 其余启用且配置完整的提供方（如免密钥本地/自建端点）：仍按配置顺序取第一颗非嵌入模型
  for (const [pid, p] of entries) {
    if (!providerUsable(p)) continue
    const models = providerModelsOf(p).map((m) => m.id).filter((id) => !isEmbeddingModel(id))
    if (!models.length) continue
    const model = models[0]
    return {
      model,
      provider: pid,
      providerName: String(p.display_name || pid),
      via: 'available',
      reason: `首个可用提供方 ${p.display_name || pid} 的模型：${model}`,
    }
  }

  return null
}
