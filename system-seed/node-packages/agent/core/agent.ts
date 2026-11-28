// : 助手列表共享态（移植 IcesyAgent core/agent-manager 的列表缓存 + 焦点回落语义）
// ============================================================================
// 此前 7 处组件各自 fetch /api/agents 且回落逻辑不一：chip/面板/欢迎页显示
// 「主助手兜底」，而 App 发送链路只读原始 meta（空 → 默认人格）→ 显示的助手 ≠ 实际的助手。
// 本 store 收口三件事：
//   1) 列表 30s TTL 缓存 + 并发去重（对齐 Icesy AGENT_LIST_TTL=30_000）
//   2) effectiveId(bound)：会话未绑定 → isPrimary → agents[0] 的唯一回落口径
//   3) openaziya:agents-updated 广播 → 静默刷新（新建/删除/改档案即时同步）
// ============================================================================
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { agentsList } from './agent-agents.ts'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import type { Agent } from '../../../src/core-types.ts'
const LIST_TTL_MS = 30_000

/** 模块级：window 监听只绑一次；回调走 last-wins 指针（重挂载/多 pinia 实例时始终刷新最新 store） */
let broadcastBound = false
let activeRefresh: (() => Promise<unknown>) | null = null

export const useAgentStore = defineStore('agent', () => {
  const agents = ref<Agent[]>([])
  /** 可参与「换一个助手来对话」的助手：网页版对话 Agent（`web-*`）是群成员，不参与切换。
   *  判据与 SettingsAgentsPanel 的助手列表同一口径（id 不以 `web-` 开头）。 */
  const chattableAgents = computed(() => agents.value.filter((a) => !String(a.id || '').startsWith('web-')))
  const loadedAt = ref(0)
  let pending: Promise<Agent[]> | null = null

  /** 强制拉取；并发共享同一 promise；失败保留旧列表（后端不可达不砸 UI） */
  function refresh(): Promise<Agent[]> {
    if (pending) return pending
    pending = agentsList(buildConnectionConfig())
      .then((list) => {
        agents.value = list
        loadedAt.value = Date.now()
        return list
      })
      .catch(() => agents.value)
      .finally(() => { pending = null })
    return pending
  }

  /** 缓存优先：TTL 内直接返回现值（空列表也算已加载，避免 0 助手时反复打接口） */
  function ensure(force = false): Promise<Agent[]> {
    const fresh = loadedAt.value > 0 && Date.now() - loadedAt.value < LIST_TTL_MS
    if (!force && fresh) return Promise.resolve(agents.value)
    return refresh()
  }

  /** 生效助手 id 唯一口径：会话绑定优先；未绑定回落主助手 → 列表首个 → 空串 */
  function effectiveId(boundId: string | undefined | null): string {
    const b = String(boundId || '')
    // 绑定值只在「名册确实加载过且查无此人」时才作废 —— 助手被删后老会话还钉着它的 id，
    // 直接回读会让档案卡变成一张空卡（实测：绑 portest 的会话在 portest 删除后显示「未命名助手」）。
    // 后端不可达 / 名册尚未加载 (loadedAt=0) 时不凭空表判死刑，原样保留绑定值。
    const gone = loadedAt.value > 0 && !agents.value.some((a) => a.id === b)
    if (b && !gone) return b
    const primary = agents.value.find((a) => (a as { isPrimary?: boolean }).isPrimary) || agents.value[0]
    return primary?.id || ''
  }

  function byId(id: string): Agent | undefined {
    return agents.value.find((a) => a.id === id)
  }

  activeRefresh = refresh
  if (typeof window !== 'undefined' && !broadcastBound) {
    broadcastBound = true
    window.addEventListener('openaziya:agents-updated', () => { void activeRefresh?.() })
  }

  return { agents, chattableAgents, loadedAt, ensure, refresh, effectiveId, byId }
})
