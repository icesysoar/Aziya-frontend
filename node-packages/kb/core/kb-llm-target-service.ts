/**
 * kb-llm-target-service.ts — 「知识库这一跑该用哪台模型」的服务端事实源。
 * 背景：三个调用点硬编码 gpt-4o ⇒ 回落 Ollama（已停用）⇒ 从未真跑。
 * 判据（回落顺序）住 lib/kb-llm-target.ts（纯函数、零 IO）；本文件只做事实收集：
 * 本机自带本地模型是哪位、盘上名册、角色表那一格；依赖全注入，不读盘/模块状态。
 * 「自带」按 base_url 认（/api/llama/p/<port>/v1 这一族），不写死 id/端口。
 */
import { resolveKbLlmTarget, KB_DEFAULT_ROLE, type KbLlmTarget, type KbLlmFacts } from './kb-llm-target.ts'
import { isBuiltinLlamaProvider } from '../../llm/core/llm-provider-models.ts'
import { isPlaceholderModelName } from '../../llm/core/llm-model-roles.ts'
export interface KbLlmProviderLike {
  base_url?: unknown
  enabled?: unknown
  models?: unknown
}

export interface KbLlmServiceDeps {
  /** 提供方清单（id → 配置）。注入 const 对象（原地变更）即得活视图 */
  providers: Record<string, KbLlmProviderLike | undefined>
  /** 盘上名册扫描（服务端那一档的真实清单）。注入 llamaProviderModels 的结果映射 */
  localModelsOf: (cached: unknown) => string[]
  /** 角色表那一格（服务端 default-model.json 的 roles 格） */
  roleModelOf: (role: string) => string
}

export interface KbLlmTargetParams {
  /** 节点参数里人点名的提供方 */
  provider?: unknown
  /** 节点参数里人点名的模型 */
  model?: unknown
  /** 节点参数里人点名的角色（空 = 知识库默认角色 macro） */
  role?: unknown
}

/**
 * 造一个判定函数。返回的目标里 provider/model 都是**可直接用的具体值**
 * （model = 盘上真有的模型名；provider = 本机自带那一档的 id）。
 */
export function createKbLlmTargetService(deps: KbLlmServiceDeps) {
  const providers = deps.providers || {}

  /** 本机自带本地模型那一档的 id（base_url 走应用内代理口的那一位）；没有 ⇒ 空串 */
  const localProviderId = (): string => {
    for (const [id, p] of Object.entries(providers)) {
      if (!p || p.enabled === false) continue
      if (isBuiltinLlamaProvider(p.base_url)) return id
    }
    return ''
  }

  /** 盘上名册（该档真有的模型名） */
  const localModels = (): string[] => {
    const id = localProviderId()
    if (!id) return []
    try {
      return deps.localModelsOf(providers[id]?.models).map((s) => String(s || '').trim()).filter(Boolean)
    } catch {
      return []
    }
  }

  /**
   * 判定这一跑用哪台模型。
   * ⚠ 占位名（'gpt-4o' / 'claude' / 空）**不算人点名** —— 它是各调用点没指定模型时
   * 随手填的默认值（node.json 的 model 默认值就是它）。当成真模型名硬打出去 =
   * 「我以为在用本地模型，其实在打云端」。这把尺与 llm-runtime 的角色查表同一把
   * （isPlaceholderModelName，lib/model-roles.ts 唯一一份）。
   */
  const kbLlmTargetOf = (params: KbLlmTargetParams = {}): KbLlmTarget => {
    const role = String(params.role ?? '').trim() || KB_DEFAULT_ROLE
    let roleModel = ''
    try {
      roleModel = deps.roleModelOf(role)
    } catch {
      roleModel = ''
    }
    const explicitModel = isPlaceholderModelName(params.model) ? '' : String(params.model ?? '').trim()
    return resolveKbLlmTarget({
      explicitProvider: String(params.provider ?? '').trim(),
      explicitModel,
      role,
      roleModel,
      localProvider: localProviderId(),
      localModels: localModels(),
    })
  }

  /** 事实快照（供只读口回话：让人看得见「凭什么选了它」） */
  const factsOf = (role?: unknown): KbLlmFacts => {
    const r = String(role ?? '').trim() || KB_DEFAULT_ROLE
    let roleModel = ''
    try { roleModel = deps.roleModelOf(r) } catch { roleModel = '' }
    return {
      role: r,
      roleModel,
      localProvider: localProviderId(),
      localModels: localModels(),
    }
  }

  return { kbLlmTargetOf, factsOf, localProviderId, localModels }
}
