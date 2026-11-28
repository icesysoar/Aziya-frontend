/**
 * kb-llm-target.ts — 知识库节点该用哪台模型（判据单一源，零 IO）。
 * 背景：三个调用点（kb.compile / kb.absorb / vault-absorb REST）此前硬编码占位名 `gpt-4o`
 * ⇒ 回落 Ollama（已停用）⇒ 知识编译在节点路径上从未真跑过。
 * 回落顺序（只此一份）：① 人点名 model/provider；② 角色表 roles.macro；③ 本机自带本地模型
 * （最小且够用）；④ 都空 ⇒ 如实说「没有可选模型」，不许偷偷打云端。
 * 事实由 GET /api/knowledge/llm-target 收拢（本地名册 + 角色表），本文件只判定。
 */

import { pickSmallestLocalModel } from '../../../src/core-local-model-pick.ts'
export type KbLlmSource = 'explicit' | 'role' | 'local-default' | 'none'

export interface KbLlmTarget {
  /** 提供方 id（空 = 不点名，让服务端按模型名自己认） */
  provider: string
  /** 模型名（空 = 没有可选模型） */
  model: string
  /** 命中的是哪一条回落 */
  source: KbLlmSource
  /** 命中理由（人话，进 STATS 与日志） */
  reason: string
}

export interface KbLlmFacts {
  /** 节点参数里人点名的提供方 */
  explicitProvider?: string
  /** 节点参数里人点名的模型 */
  explicitModel?: string
  /** 节点参数里人点名的角色（空 = 用知识库默认角色） */
  role?: string
  /** 角色表那一格的值（服务端给的；空 = 没配） */
  roleModel?: string
  /** 本机自带本地模型那一档的 provider id（服务端给的） */
  localProvider?: string
  /** 本机自带本地模型那一档的盘上名册（模型名数组，服务端给的） */
  localModels?: string[]
}

/** 知识库默认角色：跑大工程 / 长任务主力输出用的模型（与 model-roles.ts 的 macro 释义一致） */
export const KB_DEFAULT_ROLE = 'macro'

/**
 * 知识库 LLM 单轮产出预算（2026-10-31 实测钉死，抄两份迟早漂 ⇒ 只住这里）。
 * ============================================================================
 * BONSAI 27B（LocalEngine）是重思维链模型：usage 里 reasoning_tokens 与正文**共享
 * max_tokens 预算**，实测 reasoning 最高 8111 tokens。8192 预算下 20 步编译有 3 步
 * 空回复、1 步塌缩成 135 字（正文一个字都装不下）；32768 后 10/10 全绿。
 * 同时这一格是 「思维模型预算自救」的武装开关：调用方不带 max_tokens ⇒
 * content 空 + reasoning 非空时不会放大重试。所以知识库这一族**必须带**。
 * ⚠ 若把知识库节点改指到输出上限更小的云端模型（如 deepseek-chat 8K），上游会报
 *   max_tokens 超限 —— 那是模型选型问题，不是这一格的错；如实改小或换模型。
 */
export const KB_LLM_MAX_TOKENS = 32768

const str = (v: unknown): string => String(v ?? '').trim()

/**
 * 判定「知识库这一跑该用哪台模型」。
 * 纯函数：不读盘、不发请求、不看时钟 ⇒ 可离线单测，也可被前端与后端共用同一份。
 */
export function resolveKbLlmTarget(facts: KbLlmFacts): KbLlmTarget {
  const explicitProvider = str(facts.explicitProvider)
  const explicitModel = str(facts.explicitModel)
  const role = str(facts.role) || KB_DEFAULT_ROLE
  const roleModel = str(facts.roleModel)
  const localProvider = str(facts.localProvider)
  const localModels = (facts.localModels || []).map(str).filter(Boolean)

  // ① 人点名的模型优先（点名具体模型时角色不越权 —— 与 llm-runtime 的 isPlaceholderName 同一把尺）
  if (explicitModel) {
    return {
      provider: explicitProvider,
      model: explicitModel,
      source: 'explicit',
      reason: `节点点名了模型「${explicitModel}」${explicitProvider ? `（提供方 ${explicitProvider}）` : ''} ⇒ 照办`,
    }
  }

  // ② 角色表那一格
  if (roleModel) {
    return {
      provider: explicitProvider,
      model: roleModel,
      source: 'role',
      reason: `节点没点名模型 ⇒ 走角色「${role}」，角色表那一格是「${roleModel}」`,
    }
  }

  // ③ 本机自带的本地模型 —— 挑**最小且够用**的那一颗（判据 lib/local-model-pick.ts，与接待员同一把尺）。
  //    ⚠ 不是「名册里第一颗」：名册是按名字排的，第一颗可能是 19.7GB 的 35B（冷加载 30–175 秒），
  //    而默认该给的是「能起来、够用、别让调用方干等」的那一颗。
  const localPick = pickSmallestLocalModel(localModels, { allowBelowMin: true })
  if (localPick) {
    return {
      provider: explicitProvider || localProvider,
      model: localPick,
      source: 'local-default',
      reason: `节点没点名模型、角色「${role}」在角色表里也没配 ⇒ 用本机自带的本地模型「${localPick}」${localProvider ? `（${localProvider}）` : ''}`,
    }
  }

  // ④ 没有可选模型：如实说，不偷偷打云端
  return {
    provider: explicitProvider,
    model: '',
    source: 'none',
    reason: `节点没点名模型、角色「${role}」在角色表里没配、本机也没有可用的自带本地模型 ⇒ 没有可选模型（去设置里给「${role}」角色配一颗，或在节点上点名模型）`,
  }
}
