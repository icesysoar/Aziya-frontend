/**
 * DSH(DeepSeek harness) 默认模型 —— 单一真相源读取器。
 * ============================================================================
 * 真相源不是本仓，而是 harness 的 `packages/bundle/base/cordis.patch.yml` 里
 * `agent-default-model` 那一段（provider + model）。harness 官方升级改那一行，
 * 这里下次读到就跟着变 —— 本仓不写死模型名，只写「去哪里读」。
 *
 * 路径优先级：env AZIYA_DSH_ROOT > env DSH_HOME > 本机默认安装位。
 * 读不到/解析不出时返回带 source='fallback' 的兜底，并如实标注，不假装成功。
 * TTL 缓存：官方改了 yml 后最多 DEFAULT_TTL_MS 生效，避免每次请求都读盘。
 * ============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'

export const DSH_DEFAULT_MODEL_PATH = 'packages/bundle/base/cordis.patch.yml'

/** 只有一个兜底：harness 该行读取失败时用它，source 会写 'fallback'，前端据此可提示。 */
export const FALLBACK_DEFAULT_MODEL = { provider: 'deepseek-official', model: 'deepseek-flash' }

export interface DshDefaultModel {
  provider: string
  model: string
  /** 来源：harness 配置路径 / fallback（读取失败） */
  source: string
  /** 真正读到的配置文件路径；fallback 时为 null */
  configPath: string | null
}

const DEFAULT_ROOTS = [
  'E:/WorkBuddy/Agent/deepseek-harness',
  'D:/WorkBuddy/Agent/deepseek-harness',
]

const DEFAULT_TTL_MS = 30_000
let cache: { at: number; value: DshDefaultModel } | null = null

function candidateRoots(): string[] {
  // 显式指定了根就只认它（不回退默认安装位）——语义干净：指定错就如实 fallback，不悄悄读别处的 harness。
  const explicit = String(process.env.AZIYA_DSH_ROOT || process.env.DSH_HOME || '').trim()
  if (explicit) return [explicit]
  return [...DEFAULT_ROOTS]
}

/** 从 cordis.patch.yml 里精确抽 `id: agent-default-model` 那段的 provider/model。 */
export function parseAgentDefaultModel(yaml: string): { provider: string; model: string } | null {
  const lines = String(yaml || '').split(/\r?\n/)
  let inBlock = false
  let provider = ''
  let model = ''
  let blockIndent = -1
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    if (trimmed === '- id: agent-default-model') {
      inBlock = true
      blockIndent = indent
      provider = ''
      model = ''
      continue
    }
    if (inBlock) {
      // 下一个同级条目（同样缩进的 '- id:'）到来 => 本段结束
      if (trimmed.startsWith('- ') && indent <= blockIndent) break
      if (/^provider:\s*/.test(trimmed)) provider = trimmed.replace(/^provider:\s*/, '').trim().replace(/^['"]|['"]$/g, '')
      if (/^model:\s*/.test(trimmed)) model = trimmed.replace(/^model:\s*/, '').trim().replace(/^['"]|['"]$/g, '')
    }
  }
  return provider && model ? { provider, model } : null
}

/** 读 DSH 默认模型（带 TTL 缓存）。不抛异常 —— 读不到一律返回 fallback。 */
export function readDshDefaultModel(now = Date.now()): DshDefaultModel {
  if (cache && now - cache.at < DEFAULT_TTL_MS) return cache.value
  let value: DshDefaultModel = { ...FALLBACK_DEFAULT_MODEL, source: 'fallback', configPath: null }
  for (const root of candidateRoots()) {
    const configPath = path.join(root, ...DSH_DEFAULT_MODEL_PATH.split('/'))
    try {
      const raw = fs.readFileSync(configPath, 'utf-8')
      const parsed = parseAgentDefaultModel(raw)
      if (parsed) {
        value = { ...parsed, source: 'harness', configPath }
        break
      }
    } catch { /* 该根没装 harness，试下一个 */ }
  }
  cache = { at: now, value }
  return value
}

/** 仅供测试：清缓存，让下一次调用重新读盘。 */
export function clearDshDefaultModelCache(): void {
  cache = null
}
