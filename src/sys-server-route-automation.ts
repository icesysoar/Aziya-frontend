// @ts-nocheck
// T5 路由分片（右栏面板/数据集行/agents 域分发）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerAutomationRoutes(ctx) {
  const { method, path, q, json, res, req, AGENT_HOME_ROOT, GLOBAL_KB_ROOT, MAX_MEMORY_ENTRIES, MEDIA_ROOT, MEDIA_URL_PREFIX, agentConfigs, agentMetaOr404, agents, broadcastTakeover, channelTicker, channels, cleanupAgentFromChannels, deepMerge, handleAgentRoutes, handlePanelRoutes, isPlainObj, kbDocs, loadMemory, nextMemoryEntrySeq, normalizeMemoryEntry, persistAgentHome, persistAgents, persistMemory, takeovers, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {

  // ---- 右栏面板 (activities/todos/status) + Composer 桩路由 (拆至 mock/routes-panel.ts) ----
  if (handlePanelRoutes({ method, path, res, send, json })) return true

  // ---- 数据集行 (F4 数据源节点真实化) ----；GET /api/dataset/rows?dataset_id=xxx → 返回按 id 的模拟数据表 { dataset_id, rows, count }
  if (method === 'GET' && path === '/api/dataset/rows') {
    const datasetId = q.get('dataset_id') || 'default-dataset'
    const seed = [...String(datasetId)].reduce((a, c) => a + c.charCodeAt(0), 0)
    const rows = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      name: `数据行 ${i + 1}`,
      category: ['A', 'B', 'C', 'D', 'E'][(seed + i) % 5],
      value: (seed * (i + 1)) % 997,
      updated_at: new Date(Date.now() - i * 86400000).toISOString().slice(0, 10),
    }))
    return send(res, 200, { dataset_id: datasetId, rows, count: rows.length })
  }

  // ---- agents 域 + 模型目录 + 用户档案 + J4 演示数据 (拆至 mock/routes-agents.ts) ----
  if (handleAgentRoutes({ method, path, q, res, send, json, channels, agents, agentConfigs, channelTicker, takeovers, broadcastTakeover, kbDocs, MEDIA_ROOT, MEDIA_URL_PREFIX, AGENT_HOME_ROOT, GLOBAL_KB_ROOT, persistAgents, persistAgentHome, agentMetaOr404, deepMerge, isPlainObj, loadMemory, persistMemory, normalizeMemoryEntry, MAX_MEMORY_ENTRIES, nextMemoryEntrySeq, cleanupAgentFromChannels })) return true

  // ---- 用户记忆域（设置·记忆「记忆管理」；数据 .aziya/user-memory.json，自动归档读助手记忆）----

  // ---- 开发环境域（设置·开发环境「运行时扫描」；只读探测，不写任何账）----

  // ---- 工具执行 / LLM 调用 / Python / SSE 流式 / 助理级知识库兜底 (拆至 mock/routes-llm.ts) ----；接管 auto-mirror（P0）：工具通道要感知接管，才能把控制者的每次调用自动铺进对话框
  })()
  return r !== undefined || routeState.handled
}
