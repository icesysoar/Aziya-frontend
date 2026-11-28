// @ts-nocheck
// platform-07: 原 .mjs 迁移（纯 JS 零标注渐进类型化起点——类型检查随渐进补标注逐步开启）
// mock-llm-protocols.mjs — 模型协议分发纯逻辑 (AB.1.1)
// ============================================================================
// mock-server 与 node:test 共用: 由 provider.api 决定 LLM 调用形态。
//   协议枚举 (与前端 src/lib/provider-apis.ts 对齐):
//     openai-completions / openai-chat → OpenAI 兼容 /chat/completions
//     openai-responses                 → OpenAI Responses /v1/responses
//     ollama-native                    → Ollama 原生 /api/chat
//     anthropic                        → Anthropic /v1/messages
//     google                           → Gemini (stub)
//   旧值兼容: openai/deepseek/qwen/gemini → openai-chat; ollama → openai-completions
//   未知值   → 回落 openai-chat + warn 标志 (负向测试锚点)
// ============================================================================

/** 合法协议集合 */

/** 旧版 preset api 值 → 新协议 (保持既有 OpenAI 兼容行为) */
const LEGACY_MAP = {
  openai: 'openai-chat',
  deepseek: 'openai-chat',
  qwen: 'openai-chat',
  gemini: 'openai-chat',
  ollama: 'openai-completions',
  anthropic: 'anthropic',
  demo: 'demo',
}

/**
 * 归一化 provider.api → 协议 (旧值映射 + 缺省 openai-chat)
 * @param {string|undefined} api
 * @returns {string} 协议值
 */
function normalizeApiProtocol(api) {
  if (api && LEGACY_MAP[api]) return LEGACY_MAP[api]
  return api || 'openai-chat'
}

/**
 * 由 provider 决定 LLM 调用形态 (端点分类 + 是否未知告警)。
 * @param {{api?: string}} provider
 * @returns {{api: 'openai'|'ollama-native'|'anthropic'|'google', endpoint: string, warn?: boolean, unknown?: string}}
 */
export function pickLlmCallShape(provider) {
  const api = normalizeApiProtocol(provider && provider.api)
  if (api === 'demo') return { api: 'demo', endpoint: 'demo' }
  if (api === 'ollama-native') return { api: 'ollama-native', endpoint: 'ollama-native' }
  if (api === 'anthropic') return { api: 'anthropic', endpoint: 'anthropic' }
  if (api === 'google') return { api: 'google', endpoint: 'google-stub' }
  if (api === 'openai-responses') return { api: 'openai-responses', endpoint: 'openai-responses' }
  if (api === 'openai-chat' || api === 'openai-completions') return { api: 'openai', endpoint: 'openai' }
  return { api: 'openai', endpoint: 'openai', warn: true, unknown: api }
}
