// @ts-nocheck
// 页面工作流存储（节点编辑器 page 隔离 + 画布落盘水合 + 默认播种）——自 server.ts 纯搬运拆出，行为零改动。
// global.__pageWorkflows 单例语义保持（多实例共享同一容器）；播种逻辑含空壳裁定前置 return 死代码存档，原样随迁。
import pathMod from 'node:path'
import { persistWorkflowsTo, loadWorkflowsFrom } from './wf-workflow-store.ts'
// 落点常量收口 runtime-data.ts（宪法 §4：data/ 路径只在一处定义）
import { WORKFLOWS_ROOT, LEGACY_WORKFLOWS_FILE } from './core-runtime-data.ts'
export function createPageWfStorage() {

// ---------- WebSocket ----------
// ---------- 节点编辑器 节点存储（模块级，供 handle 与 WS 执行器共用）----------
// 页面隔离的节点/工作流存储：每个页面（chat/channels/knowledge/desk/plugin/verify）各有独立工作流
if (!global.__pageWorkflows) { global.__pageWorkflows = {} }
const pageWorkflows = global.__pageWorkflows
function getPageWf(page) {
  if (!pageWorkflows[page]) pageWorkflows[page] = { nodes: new Map(), edges: new Map(), name: page + ' 工作流' }
  return pageWorkflows[page]
}
function pageOf(q) { return (q && q.get('page')) || 'chat' }

// platform-09: 画布工作流持久化 —— 此前 nodes/edges 只存内存, mock 重启即丢用户画布。
// 2026-09-20 (用户「每一个工作流都要存成文档的形式」): 存储逻辑抽到 workflow-store.ts
// (可单测层, 同 assets-store 模式) —— 每工作流一个文档 data/workflows/<page>.json,
// 首载自动迁移旧单包 workflows.json (改名 .migrated 备份), version 一并落盘。
// 所有图变更路由仍收口到 persistWorkflows()。（落点常量 WORKFLOWS_ROOT / LEGACY_WORKFLOWS_FILE 见 runtime-data.ts）
function persistWorkflows() {
  try {
    // 显式保存纪律 (任务#11) + 空壳裁定: 只落「盘上已定稿」的桶 (hasDoc = 曾显式保存
    // 或开机由盘灌入)。仅被打开/轮询过而从未保存的懒建桶不落盘 —— 否则布局通道一次
    // 轮询就把空桶写成文档, 节点库被 0 节点垃圾文档污染。
    const saved = {}
    for (const [page, wf] of Object.entries(pageWorkflows)) { if (wf.hasDoc) saved[page] = wf }
    persistWorkflowsTo(WORKFLOWS_ROOT, saved)
  } catch (e) { console.error('[mock] 工作流落盘失败:', String(e)) }
}
// Empty shell: load saved workflows only; never seed business documents.
try {
  loadWorkflowsFrom(WORKFLOWS_ROOT, LEGACY_WORKFLOWS_FILE, pageWorkflows, getPageWf,
    (m) => console.log('[mock]', m))
} catch (e) { console.error('[mock] 工作流加载失败:', String(e)) }

// 用前端提交的 vue-flow 图覆盖当前页工作流 (单一真相源: 画布状态 = 执行状态)
function applyGraphToWf(wf, nodes, edges) {
  wf.nodes.clear()
  for (const n of nodes || []) {
    if (!n || !n.id) continue
    wf.nodes.set(n.id, { id: n.id, type: n.type, position: n.position || { x: 0, y: 0 }, data: n.data || {} })
  }
  wf.edges.clear()
  for (const e of edges || []) {
    if (!e || !e.id) continue
    wf.edges.set(e.id, { id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null })
  }
}

// 各页面默认工作流：aziya 空壳裁定 —— 本壳不带任何工作流，禁止自动播种默认蓝图。
// 原 openaziya 的聊天链 / 群聊板块种子图已随节点包外置，不再在宿主留死代码存档。
function seedDefaultWorkflow(_page, _wf) {
  return
}
  return { pageWorkflows, getPageWf, pageOf, persistWorkflows, applyGraphToWf, WORKFLOWS_ROOT, seedDefaultWorkflow }
}
