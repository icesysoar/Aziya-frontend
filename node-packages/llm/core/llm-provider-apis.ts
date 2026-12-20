/**
 * provider-apis.ts — 模型协议枚举与各 provider 可见协议配置表 (AB.1.3)
 * ============================================================================
 * 协议值与后端 mock/llm-protocols.ts 对齐:
 *   openai-completions / openai-chat → OpenAI 兼容 /chat/completions
 *   openai-responses                 → OpenAI Responses /v1/responses
 *   ollama-native                    → Ollama 原生 /api/chat
 *   anthropic                        → Anthropic /v1/messages
 *   google                           → Google Gemini (stub)
 * SettingsModal 模型服务卡片据此渲染协议下拉; 保存时校验白名单。
 * ============================================================================
 */

/** 协议枚举 (单一真相源) */
const API_PROTOCOLS = [
  'openai-completions',
  'openai-chat',
  'openai-responses',
  'ollama-native',
  'anthropic',
  'google',
] as const

export type ApiProtocol = (typeof API_PROTOCOLS)[number]

/** 各 provider 可见协议枚举 (默认配置表) */
const PROTOCOL_OPTIONS: Record<string, ApiProtocol[]> = {
  ollama: ['ollama-native', 'openai-completions'],   // 默认 native
  openai: ['openai-chat', 'openai-completions', 'openai-responses'], // 默认 chat
  deepseek: ['openai-completions'],                  // 仅 1 项
  qwen: ['openai-completions'],
  anthropic: ['anthropic'],
  google: ['google'],
  custom: [...API_PROTOCOLS],                        // 全 6 可选
}

/** 各 provider 默认协议 (新配置/新 provider 时用) */
const DEFAULT_PROTOCOLS: Record<string, ApiProtocol> = {
  ollama: 'ollama-native',
  openai: 'openai-chat',
  deepseek: 'openai-completions',
  qwen: 'openai-completions',
  anthropic: 'anthropic',
  google: 'google',
  custom: 'openai-chat',
}

/** 旧版 preset api 值 (曾用 openai/deepseek/qwen/gemini/ollama 等) — 属 OpenAI 兼容类 */
const LEGACY_OPENAI_COMPAT = new Set(['openai', 'deepseek', 'qwen', 'gemini', 'openai-completions'])

function isKnownProtocol(v: string): v is ApiProtocol {
  return (API_PROTOCOLS as readonly string[]).includes(v)
}

/** 某 provider 可见协议列表 (未知 provider 回落 custom) */
export function protocolOptionsFor(providerId: string): ApiProtocol[] {
  return PROTOCOL_OPTIONS[providerId] || PROTOCOL_OPTIONS.custom
}

/**
 * 归一化 provider.api → 合法协议:
 *   已合法且在该 provider 选项内 → 原值;
 *   旧版 OpenAI 兼容值 → 首个 openai 协议;
 *   其余 → provider 默认协议 (保回归)。
 */
export function normalizeProtocol(providerId: string, api: string | undefined): ApiProtocol {
  const opts = protocolOptionsFor(providerId)
  if (api && isKnownProtocol(api) && opts.includes(api)) return api
  if (api && LEGACY_OPENAI_COMPAT.has(api)) {
    return opts.find((o) => o.startsWith('openai')) || opts[0]
  }
  return DEFAULT_PROTOCOLS[providerId] || opts[0]
}

/**
 * 协议白名单校验 (AB.1.2 保存门禁):
 *   合法协议必须在 provider 选项内; 旧值兼容视为可保存 (保存时归一化); 其余 (bogus) 拒绝。
 */
export function isApiWhitelisted(providerId: string, api: string | undefined): boolean {
  const opts = protocolOptionsFor(providerId)
  if (api && isKnownProtocol(api)) return opts.includes(api)
  return !!api && LEGACY_OPENAI_COMPAT.has(api)
}
