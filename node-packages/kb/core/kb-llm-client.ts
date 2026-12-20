/**
 * kb-llm-client.ts — 知识库节点侧「打哪台模型」的客户端（**一份契约，两处执行**）
 * ============================================================================
 * 存在理由（2026-10-31）：知识库三个 LLM 调用点此前**全都硬编码 `model: 'gpt-4o'`** ——
 * 那是占位名（execLlm 的角色查表认它）⇒ 回落到 Ollama 探测 ⇒ 本机那一档已停用
 * （11434 无监听）⇒ 每次编译都得到「没有可选模型」。
 * 换句话说：**知识库的编译五步在节点路径上从来没有真跑过**。
 *
 * 现在这一份是「节点侧问、服务端答」：
 *   ① GET /api/knowledge/llm-target?provider=&model=&role=  → 服务端按判据答
 *      （判据 lib/kb-llm-target.ts，事实服务端收拢 —— 节点侧不算第二遍）
 *   ② POST /api/agent/llm  → 用答回来的 provider/model 真打
 * 前端执行器与后端执行器**共读这一份**（§1.6 人机同行为）——
 * 抄一份就会漂（一边选了本地、一边还在打云端，而界面看着是同一个节点）。
 *
 * 缓存：判定结果按 (provider|model|role) 记 30 秒。一跑吸收要打几百次 LLM，
 * 每一次都去问一遍服务端是白跑；但也不能记死（用户刚换了模型 ⇒ 30 秒内生效）。
 */
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import type { KbLlmTarget } from './kb-llm-target.ts'
import { KB_LLM_MAX_TOKENS } from './kb-llm-target.ts'
import { isPlaceholderModelName } from '../../llm/core/llm-model-roles.ts'
export interface KbLlmRequest {
  system: string
  user: string
  /** 人点名的模型（空 / 'gpt-4o' / 'claude' 这些占位名**不算**点名） */
  model?: string
  /** 人点名的提供方 */
  provider?: string
  /** 人点名的角色（空 = 知识库默认角色 macro） */
  role?: string
  /** 采样温度（默认 0.2 —— 编译要的是「照着改」，不是发挥） */
  temperature?: number
}

/** 判定结果的缓存寿命（毫秒） */
const TARGET_TTL_MS = 30_000
/** 缓存条数上限（键 = provider|model|role；节点上一般只有一两种组合） */
const TARGET_CACHE_MAX = 16
const targetCache = new Map<string, { at: number; target: KbLlmTarget }>()

function cacheKey(provider: string, model: string, role: string): string {
  return `${provider}|${model}|${role}`
}

/**
 * 问服务端「知识库这一跑该用哪台模型」。
 * 兜底：这一口问不通（老服务端没这条口）但**人点名了具体模型** ⇒ 直接照办 ——
 * 人点名的优先级最高，不能因为一条只读口缺席就把他点好的模型丢掉。
 */
async function resolveKbLlmTargetClient(req: KbLlmRequest = { system: '', user: '' }): Promise<KbLlmTarget> {
  const provider = String(req.provider ?? '').trim()
  const model = String(req.model ?? '').trim()
  const role = String(req.role ?? '').trim()
  const key = cacheKey(provider, model, role)
  const hit = targetCache.get(key)
  if (hit && Date.now() - hit.at < TARGET_TTL_MS) return hit.target
  try {
    const cfg = buildConnectionConfig()
    const qs = new URLSearchParams()
    if (provider) qs.set('provider', provider)
    if (model) qs.set('model', model)
    if (role) qs.set('role', role)
    const suffix = qs.toString()
    const res = (await restFetch(cfg, `/api/knowledge/llm-target${suffix ? `?${suffix}` : ''}`)) as {
      ok?: boolean
      target?: KbLlmTarget
      message?: string
    }
    const target = res?.target
    if (!target || typeof target.model !== 'string') {
      throw new Error(res?.message || '这一口没有回 target')
    }
    if (targetCache.size >= TARGET_CACHE_MAX) {
      const oldest = [...targetCache.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest) targetCache.delete(oldest[0])
    }
    targetCache.set(key, { at: Date.now(), target })
    return target
  } catch (e) {
    // 人点名了**具体**模型 ⇒ 照办（点名的优先级高于任何自动挑法）
    if (!isPlaceholderModelName(req.model)) {
      return {
        provider,
        model: String(req.model).trim(),
        source: 'explicit',
        reason: `节点点名了模型「${String(req.model).trim()}」⇒ 照办（问服务端失败：${e instanceof Error ? e.message : String(e)}）`,
      }
    }
    throw e instanceof Error ? e : new Error(String(e))
  }
}

/**
 * 知识库节点的单轮 LLM 调用（编译五步、要点提炼都用它）。
 * 与 kb.compile / kb.absorb 两侧共用这一份 —— 契约只此一份（§1.6）。
 *
 * 空回复重试一次：本地单模型驻留（BONSAI 27B）在机器同时跑构建/测试时**真会**返回空正文
 * —— 2026-10-31 实测：同一份 AGENTS.md 的提炼提示词，独占时 61 秒拿到 7994 字，
 * 与 `node src/scripts/build.ts` 并发时两次都是空回复，吸收这跑于是记成 2 篇失败、
 * 卡片 0 张（用户看到的正是「按了运行没结果」）。空回复不是确定性错误，重试一次成本
 * 远低于让人以为流程坏了；仍空就照实抛，不编内容。
 */
export async function kbLlmCall(req: KbLlmRequest): Promise<string> {
  const target = await resolveKbLlmTargetClient(req)
  if (!target.model) {
    throw new Error(`知识库没有可选模型：${target.reason}`)
  }
  const cfg = buildConnectionConfig()
  const post = async (): Promise<Record<string, unknown>> =>
    (await restFetch(cfg, '/api/agent/llm', {
      method: 'POST',
      body: {
        model: target.model,
        system_prompt: req.system,
        user_prompt: req.user,
        temperature: typeof req.temperature === 'number' ? req.temperature : 0.2,
        provider: target.provider || undefined,
        // 产出预算必须带（KB_LLM_MAX_TOKENS = 32768）：BONSAI 这类重思维链模型不带预算
        // 会被 reasoning 吃光 content；且 自救只在调用方带 max_tokens 时武装。
        max_tokens: KB_LLM_MAX_TOKENS,
      },
    })) as Record<string, unknown>

  let res = await post()
  let text = String(res?.response ?? res?.RESPONSE ?? '')
  if (!text.trim()) {
    console.warn('[kb-llm] 空回复，重试一次（模型可能被其他任务抢占）')
    res = await post()
    text = String(res?.response ?? res?.RESPONSE ?? '')
  }
  if (!text.trim()) {
    const upstream = String(res?.error ?? '').trim()
    throw new Error(upstream ? `LLM 空回复：${upstream}` : 'LLM 空回复（无 response 字段）')
  }
  return text
}
