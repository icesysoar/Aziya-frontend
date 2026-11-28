/**
 * core-auto-compaction.ts — 发送前自动上下文压缩的宿主适配层
 * ============================================================================
 * 为什么在节点包里：压缩门、阈值、摘要管线、模型解析全都是 agent/chat 工作流的
 * 语义，不属于应用壳。宿主 App.vue 只注入「连接配置 + 日志 + 会话数据」，
 * 在这里拿回一个通用的发送前钩子，壳里不再出现任何压缩实现或压缩类型名。
 *
 * 行为与原 App.vue 内联实现逐字等价：
 *   - 从会话消息里读引擎自报的 context.limit / upstream used；
 *   - 生效模型变了就强制压一次；
 *   - 压缩失败 / 在途 / 历史不足一律原样继续发送；
 *   - 真替换时返回分隔线消息与检查点，由宿主写回会话。
 * ============================================================================
 */
import type { ChatMessage } from '../../session/core/session-store.ts'
import type { SessionCompaction } from './core-context-compaction.ts'
import { compactWithLlm, compactionDividerMessage, prepareCompaction } from './core-context-compaction.ts'
import { createCompactionGate, setLiveContextWindow, setLiveContextUsage } from './core-compaction-gate.ts'
import { resolveEffectiveModel } from '../../llm/core/llm-providers.ts'

export interface AutoCompactionHostDeps {
  /** 后端 HTTP 根（宿主每次发送前取，避免缓存旧连接配置） */
  httpBase: () => string
  /** 日志出口（宿主 logger） */
  log?: (line: string) => void
  /** 自定义摘要端点（单测可注入；缺省走 /api/agent/llm 的 compact 标记） */
  compactRequest?: (msgs: ChatMessage[], httpBase: string) => Promise<string>
}

export interface AutoCompactionInput {
  messages: ChatMessage[]
  sessionKey: string
  sessionMeta?: Record<string, unknown>
  fallbackModel?: string
}

export interface AutoCompactionResult {
  /** 压缩后的完整消息列表（含摘要、分隔线、保留的近期原文） */
  messages: ChatMessage[]
  /** 真替换时才有：宿主挂到会话文档上的检查点 */
  compaction?: SessionCompaction
}

/** 摘要前缀（与 core-context-compaction.summaryPrefix 同源，不在这里抄第二份） */
import { summaryPrefix } from './core-context-compaction.ts'

export function createAutoCompaction(deps: AutoCompactionHostDeps) {
  const log = deps.log || (() => {})
  const requestSummary = deps.compactRequest || (async (msgs, httpBase) => {
    const resp = await fetch(`${httpBase}/api/agent/llm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // M2：摘要走 M3 路由的 summaryTier（默认 mid）；compact:true 标记摘要请求。
      // 未配置路由时后端字节级回既有默认，flag 无副作用。
      body: JSON.stringify({ compact: true, temperature: '0.2', messages: msgs }),
      signal: AbortSignal.timeout(180000),
    })
    if (!resp.ok) throw new Error(`压缩端点 HTTP ${resp.status}`)
    const d = await resp.json()
    if (d && d.ok === false) throw new Error(String(d.error || '压缩模型调用失败'))
    return String((d && (d.response || d.RESPONSE)) || '')
  })

  const gate = createCompactionGate({
    canCompact: (messages, keepRecent) => prepareCompaction(messages, keepRecent) !== null,
    compact: (messages, cfg) => compactWithLlm(messages, {
      keepRecent: cfg.keepRecent,
      callLlm: async (msgs) => requestSummary(msgs as ChatMessage[], deps.httpBase()),
    }),
    log,
  })

  return {
    /**
     * 发送前钩子：返回 null = 没替换（原样发送）；非 null = 用返回的 messages 换掉会话历史。
     */
    async beforeSend(input: AutoCompactionInput): Promise<AutoCompactionResult | null> {
      const messages = Array.isArray(input.messages) ? input.messages : []
      if (!messages.length) return null

      // 预算跟着引擎自报的窗口走；取不到时沿用上一轮读数（不拿常数追 131k 引擎）。
      let limit = 0
      let usedUp = 0
      for (const mm of messages) {
        const ctx = (mm as any)?.usage?.context
        const v = Number(ctx?.limit)
        if (v > 0) limit = v
        if (String(ctx?.source) === 'upstream') {
          const u = Number(ctx?.used)
          if (u > 0) usedUp = u
        }
      }
      if (limit) setLiveContextWindow(limit)
      setLiveContextUsage(usedUp)

      // 模型切换：旧窗口读数属于上一个模型 ⇒ 待压历史就强制压一次。
      const effModel = resolveEffectiveModel(input.sessionMeta, input.fallbackModel)
      const modelSwitched = gate.noteModel(String(input.sessionKey || 'default'), effModel)
      const outcome = await gate.maybeCompact(
        messages,
        modelSwitched ? { force: true, reason: 'model-switch' } : undefined,
      )
      if (!outcome.replaced) return null

      // 分隔线也要留档：静默换历史 = 用户看不见发生了什么事。
      const divider = compactionDividerMessage(outcome.removed ?? 0, outcome.mode ?? 'extractive')
      return {
        messages: [outcome.messages[0], divider, ...outcome.messages.slice(1)],
        ...(outcome.compaction ? { compaction: outcome.compaction } : {}),
      }
    },

    /** 「上下文摘要」注入口：只认本包写下的前缀，不认别处的 system 消息。 */
    summaryOf(messages: ChatMessage[] | undefined): string | undefined {
      if (!Array.isArray(messages)) return undefined
      const prefix = summaryPrefix()
      for (let i = messages.length - 1; i >= 0; i -= 1) {
        const m = messages[i]
        if (m?.role === 'system' && String(m.content || '').startsWith(prefix)) return String(m.content)
      }
      return undefined
    },
  }
}
