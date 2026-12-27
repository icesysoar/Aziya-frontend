// @ts-nocheck
/**
 * routes-workflow.ts — 节点编辑器域路由 (mock/server.ts handle 链拆出)
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 语义: 各 handle*Routes 命中并已发送响应时返回 true, 调用方 `if (...) return`;
 * 段内 `return send(...)` 一律转为 `return rsend(...)` (发送后返回 true)。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { listWorkflowDocs, renameWorkflowDoc, deleteWorkflowDoc, readWorkflowDoc, applyWfDoc, mergePreservedNodeData } from '../../../src/wf-workflow-store.ts'
// 恢复出厂：删盘文档后重跑包装载，包内 workflow 重播回来（宪法② 的「可恢复出厂」落点）
import { bootstrapNodePackages } from '../../../src/sys-node-package-bootstrap.ts'
// 导入工作流：三种导出形状归一 + 同名让位 + 与开机读盘同一条迁移/落盘链路（判据在 workflow-import.ts）
import { importWorkflowDoc } from '../../../src/wf-workflow-import.ts'
// ③: 分组归一判据共读 lib/node-groups.ts（前端保存侧与后端接收侧必须是同一份）
import { normalizeWorkflowGroups } from '../../../src/node-groups.ts'
// C3: 注释对象与分组共用「前端归一 + 后端同判据归一」的往返口径
import { normalizeWorkflowComments } from '../../../src/node-comments.ts'
// 旧类型名的迁移在读侧与**写侧**共读同一份判据（lib/node-type-names.ts），理由见下面那条注释
import { migrateGraphNodes, migrateGraphEdges } from '../../../src/node-type-names.ts'
// H6 V9: 写侧同一条自动升级判据（规范身份已登记 ⇒ 旧别名换规范名再落桶/落盘）
import { autoUpgradeH6LegacyDoc } from '../../../src/h6-auto-upgrade.ts'
// 蓝图定义的形状判据住在引擎侧那一份（写侧四个口与前端读侧共读，不许后端另存一份形状）
import { canonicalBlueprintDef, sanitizeBlueprintId } from '../../../src/node-blueprint-ref.ts'
// HDA 1:1: 类型版本段（typeVersion）参与 name_index 选高版（同名类型新旧并存时指向最新定义）
import { readBlueprintHdaMeta } from '../../../src/blueprint-hda.ts'
import { getWsNotifier } from '../../net/core/net-ws-server.ts'
/** 节点编辑器元路由: object_info / 蓝图 / 子图 / 工作流文档 / 队列·历史 / prompt 下线 */
export function handleWorkflowMetaRoutes(ctx) {
  const { method, path, q, json, res, send, objectInfoPayload, subgraphsStore, persistSubgraphs, WORKFLOWS_ROOT, pageWorkflows, getPageWf } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---- 节点编辑器 object_info ----
  if (method === 'GET' && path === '/object_info') {
    return rsend(res, 200, objectInfoPayload())
  }
  if (method === 'GET' && path === '/object_info_fallback.json') {
    return rsend(res, 200, objectInfoPayload())
  }
  // ---- 节点编辑器 蓝图定义 ----
  // 这条硬回 `[]` 而全仓零消费者 —— 拿空数组冒充「你没有蓝图」正是 记过的那类
  // 假成功（真数据源是下面的 /api/subgraph/defs，它同时回 defs 与 name_index）。
  if (method === 'GET' && path === '/api/blueprint_defs') {
    return rsend(res, 410, {
      ok: false,
      retired: '/api/blueprint_defs',
      use: '/api/subgraph/defs',
      error: '这条端点已退役：它一直硬回空数组，而真正的清单是 GET /api/subgraph/defs（含 name_index）',
    })
  }
  // ---- 节点编辑器 子图定义 (blueprint-manager 调用) ----
  // 用户保存的子图刷新即丢（静默数据丢失）。现在 save/sync=upsert、delete=删除、defs=回读。
  // 那一层壳、sync 存的是**没有壳**的里面那份，而读侧（下钻）取的是 `defs[id].nodes` ——
  // 于是无论谁写，读者有一半时候读到空。现在四个口共读 `canonicalBlueprintDef` 那一份判据，
  // 盘上恒为一份形状；旧档带壳也照样读得出来（读侧拆壳）。
  // 另一个真 bug 顺手一起收：save 不回 id，而创建口（`onConvertToSubgraph`）拿不到 uuid
  // 就抛「后端未返回子图 uuid」—— 这条链自 platform-09 起重一次败一次，所以那份档一直是 {}。
  if (method === 'GET' && path === '/api/subgraph/defs') {
    // 同一名字可能并存多个类型版本（Increase Major 产生新类型）：name_index 只指向 typeVersion 最高的那份，
    // 版本高的不容被低版本（或遍历顺序）盖掉。
    const nameIndex = {}
    const picked = {}
    for (const [k, raw] of Object.entries(subgraphsStore)) {
      const c = canonicalBlueprintDef(raw, k)
      if (!c) continue
      const tv = Number(readBlueprintHdaMeta(c).typeVersion) || 1
      const prev = picked[c.name]
      const better = !prev
        || tv > prev.tv
        || (tv === prev.tv && (Number(c.version) || 0) > (Number(prev.def.version) || 0))
      if (better) {
        picked[c.name] = { tv, def: c }
        nameIndex[c.name] = c.id
      }
    }
    return rsend(res, 200, { success: true, defs: subgraphsStore, name_index: nameIndex })
  }
  if (method === 'POST' && path === '/api/workflow/expand') {
    return rsend(res, 200, { success: true, prompt: {} })
  }
  if (method === 'POST' && path === '/api/workflow/compact') {
    return rsend(res, 200, { success: true, workflow: {} })
  }
  // 写侧两处（save/sync）共用的落库动作：一处定形状、一处落盘
  const upsertBlueprint = (wantedId, name, displayName, category, definition) => {
    const id = sanitizeBlueprintId(wantedId || name)
    const stored = canonicalBlueprintDef(definition, id)
    if (!stored) return { ok: false, error: '这份子图既没有节点也没有接口端口 —— 没有可存的蓝图内容' }
    const existing = subgraphsStore[id] ? canonicalBlueprintDef(subgraphsStore[id], id) : null
    const created = !existing
    subgraphsStore[id] = {
      ...stored,
      id,
      name: String(name || stored.name || displayName || id),
      display_name: String(displayName || stored.display_name || name || id),
      category: String(category || stored.category || '用户'),
      // 同名不同 id 的定义不算更新，算新建一份：悄悄覆盖别人正在用的蓝图就是把人解雇
      // HDA 1:1: 保存/同步不再自动 version+1 —— 版本只在显式升版（升次版/升主版）时前进；
      // 调用方传进来的 version 是权威值，没传就沿用库内已存的版本。
      version: Number(stored.version || 0) || Number(existing && existing.version || 0) || 1,
    }
    persistSubgraphs()
    return { ok: true, id, name: subgraphsStore[id].display_name, created }
  }
  if (method === 'POST' && path === '/api/subgraph/sync') {
    if (!json.definition) return rsend(res, 400, { success: false, error: '缺少 definition' })
    const key = json.id || json.name
    if (!key) return rsend(res, 400, { success: false, error: '缺少 id 或 name（要写回哪一份蓝图）' })
    // 先按 id，再按名字找已有那一份：老调用方（syncToBlueprints）只给名字
    let id = json.id || ''
    if (!id || !subgraphsStore[id]) {
      for (const [k, raw] of Object.entries(subgraphsStore)) {
        const c = canonicalBlueprintDef(raw, k)
        if (c && (c.id === String(key) || c.name === String(key) || c.display_name === String(key))) { id = k; break }
      }
    }
    const r = upsertBlueprint(id || key, json.name || key, json.display_name, json.category, json.definition)
    if (!r.ok) return rsend(res, 400, { success: false, error: r.error })
    return rsend(res, 200, { success: true, id: r.id, created: r.created })
  }
  if (method === 'POST' && path === '/api/subgraph/save') {
    if (!json.name || !json.subgraph) return rsend(res, 400, { success: false, error: '缺少 name 或 subgraph' })
    const r = upsertBlueprint(json.id, json.name, json.display_name, json.category, json.subgraph)
    if (!r.ok) return rsend(res, 400, { success: false, error: r.error })
    // uuid 是创建口原本就在等的键名（它拿不到就整条链报错）：与 id 同值一并回，别再让调用方猜
    return rsend(res, 200, { success: true, id: r.id, uuid: r.id, name: r.name, created: r.created })
  }
  if (method === 'DELETE' && path === '/api/subgraph/delete') {
    const key = json.id || json.name
    if (!key) return rsend(res, 400, { success: false, error: '缺少 id 或 name' })
    let hit = subgraphsStore[key] ? key : ''
    if (!hit) {
      for (const [k, raw] of Object.entries(subgraphsStore)) {
        const c = canonicalBlueprintDef(raw, k)
        if (c && (c.name === String(key) || c.display_name === String(key))) { hit = k; break }
      }
    }
    if (!hit) return rsend(res, 404, { success: false, error: '这份蓝图不在盘上（查过 id 与名字两种）: ' + String(key) })
    delete subgraphsStore[hit]
    persistSubgraphs()
    return rsend(res, 200, { success: true, id: hit, name: json.name || hit })
  }
  // ---- 节点编辑器 工作流存储 ----
  // 清单唯一真相源是 GET /api/workflows/index（listWorkflowDocs 现算），本条按 410 指路。
  if (method === 'GET' && path === '/api/workflows') {
    return rsend(res, 410, {
      ok: false,
      error: 'GET /api/workflows 已退役：它此前恒返回空数组，那不是「你没有工作流」',
      hint: '清单请用 GET /api/workflows/index（{ workflows: [...] }）',
    })
  }
  // aziya 新增: 工作流清单 — data/workflows/ 全部文档列表 (节点库「工作流」Tab 数据源)
  if (method === 'GET' && path === '/api/workflows/index') {
    return rsend(res, 200, { workflows: listWorkflowDocs(WORKFLOWS_ROOT) })
  }
  // aziya: 工作流重命名 — 只改 name 字段 (page/文件名不变, page 是打开 key)
  if (method === 'PUT' && path === '/api/workflows/rename') {
    const page = String((json && json.page) || '')
    const name = String((json && json.name) || '').trim()
    if (!page || !name) return rsend(res, 400, { ok: false, error: 'page 与 name 必填' })
    const ok = renameWorkflowDoc(WORKFLOWS_ROOT, page, name)
    return rsend(res, ok ? 200 : 400, ok ? { ok: true } : { ok: false, error: '工作流文档不存在: ' + page })
  }
  // aziya 空壳裁定: 删除工作流文档不设限 (任何页均可删, 无出厂预置保护) (query: ?page=)
  if (method === 'DELETE' && path === '/api/workflows/doc') {
    const page = String(q.get('page') || '')
    if (!page) return rsend(res, 400, { ok: false, error: 'page 必填' })
    const r = deleteWorkflowDoc(WORKFLOWS_ROOT, page)
    // 必须同步删内存桶: deleteWorkflowDoc 只 unlink 磁盘文件, pageWorkflows[page]
    // 仍在; 之后任何一次 persistWorkflows() 会遍历全桶重新落盘 → 「假删除」复发。
    if (r.ok) delete pageWorkflows[page]
    return rsend(res, r.ok ? 200 : 400, r)
  }
  // 恢复出厂（宪法②：节点包预置工作流不可删，但用户改坏后要能回到包内原版）：
  // 校验 systemDefault → 删盘上文档 → 重跑包装载让包内版本重播 → 灌回内存桶。body/query: page
  if (method === 'POST' && path === '/api/workflows/reset-package') {
    const page = String(json.page || q.get('page') || '')
    if (!page) return rsend(res, 400, { ok: false, error: 'page 必填' })
    const doc = readWorkflowDoc(WORKFLOWS_ROOT, page)
    if (!doc) return rsend(res, 404, { ok: false, error: '工作流文档不存在: ' + page })
    if (!doc.systemDefault) return rsend(res, 400, { ok: false, error: '只有节点包预置工作流（systemDefault）支持恢复出厂' })
    try { fs.unlinkSync(pathMod.join(WORKFLOWS_ROOT, page + '.json')) } catch (e) { return rsend(res, 500, { ok: false, error: e?.message || String(e) }) }
    delete pageWorkflows[page]
    const report = bootstrapNodePackages()
    const back = readWorkflowDoc(WORKFLOWS_ROOT, page)
    if (!back) return rsend(res, 500, { ok: false, error: '重播失败：包内已没有这张工作流（检查来源包是否还在）' })
    applyWfDoc(back, getPageWf)
    return rsend(res, 200, { ok: true, page, workflows: report.workflows })
  }
  // aziya: 读取单个工作流文档全文 (节点库「导出 (JSON)」消费, query: ?page=)
  if (method === 'GET' && path === '/api/workflows/doc') {
    const page = String(q.get('page') || '')
    if (!page) return rsend(res, 400, { ok: false, error: 'page 必填' })
    const doc = readWorkflowDoc(WORKFLOWS_ROOT, page)
    if (!doc) return rsend(res, 404, { ok: false, error: '工作流文档不存在: ' + page })
    return rsend(res, 200, doc)
  }
  // 导入工作流：把导出的 .json 落成一份**新**文档（同名让位，永不覆盖），并灌进内存桶，
  // 使导入后无需重启即可经 /api/workflow/default?page= 打开。body: { doc, filename }；
  // 也认「body 本身就是文档」的直投（curl / 脚本便利），判据与归一都在 workflow-import.ts。
  if (method === 'POST' && path === '/api/workflows/import') {
    const doc = (json && json.doc !== undefined) ? json.doc : json
    const filename = String((json && json.filename) || '')
    const r = importWorkflowDoc(WORKFLOWS_ROOT, pageWorkflows, doc, filename)
    if (r.ok) getWsNotifier().docChanged(r.page, 1, '人（导入工作流）')
    return rsend(res, r.ok ? 200 : 400, r)
  }
  if (method === 'POST' && path === '/api/workflows') {
    return rsend(res, 200, { ok: true, id: 'wf_' + Date.now() })
  }
  // 「工作流库永远空」的直接原因 —— 两个消费方读的就是这条，改 410 指路。
  if (method === 'GET' && path === '/api/workflow/list') {
    return rsend(res, 410, {
      ok: false,
      error: 'GET /api/workflow/list 已退役：它此前恒返回空数组，那不是「你没有工作流」',
      hint: '清单请用 GET /api/workflows/index；用户/预设之分在盘上不存在（data/workflows/ 单一真相源）',
    })
  }
  // ---- 节点编辑器 任务队列 ----
  if (method === 'GET' && path === '/api/queue') {
    return rsend(res, 200, { running: 0, pending: 0, completed: 0 })
  }
  // ---- 节点编辑器 历史 ----
  if (method === 'GET' && path === '/api/history') {
    return rsend(res, 200, [])
  }
  // ---------- 节点编辑器 节点存储（定义已提升至模块级，见文件底部 WS 之前）----------

  // ---- 节点编辑器 提交 prompt（platform-05: 人用路径的后端图执行入口 → 410 显式响应）----
  // 原裁定（用户 2026-09-09 拍板）：执行统一到前端 executeGraph。此前端图执行路径无消费方
  // （serializer.submitWorkflow 仅 window 调试挂载、lib/ws.ts ChatSocket 无 importer，详见卡内两面清单）。
  // 落点是通用面 src/mock/routes-run.ts 的 /api/run/workflow（装配在 src/mock/run-surface.ts）。
  // ⇒ 本条 410 **保持不变**：人用路径仍一律走前端 executeGraph，机器用路径不得借道本端点。
  if (method === 'POST' && path === '/api/prompt') {
    return rsend(res, 410, {
      ok: false,
      error: '后端图执行已下线（platform-05 双引擎统一）：请在浏览器内使用前端 executeGraph 执行工作流',
      hint: '机器调用面请用 POST /api/run/workflow（§2.7；边界由 tests/unit/mcp-run-surface.test.ts 锁定）',
    })
  }

  return false
}

/** 节点 CRUD 域路由: nodes/edges / 工作流状态 / 默认工作流(乐观锁) / 布局通道 / 列表 / 节点类型 */
export function handleNodeCrudRoutes(ctx) {
  const { method, path, q, json, res, send, pageOf, getPageWf, persistWorkflows, seedDefaultWorkflow, alphaNodes } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---- 节点 CRUD API (按页面隔离, Map 存储) ----
  if (method === 'GET' && path === '/api/nodes') {
    const wf = getPageWf(pageOf(q))
    return rsend(res, 200, {
      nodes: Array.from(wf.nodes.values()),
      edges: Array.from(wf.edges.values()),
      workflowId: 'wf_' + pageOf(q),
      workflowName: wf.name,
      page: pageOf(q),
    })
  }
  if (method === 'POST' && path === '/api/nodes') {
    const wf = getPageWf(pageOf(q))
    const n = { id: 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), type: json.type || 'LLM调用', position: json.position || { x: 250, y: 200 }, data: json.data || {} }
    wf.nodes.set(n.id, n)
    persistWorkflows()
    return rsend(res, 200, { ok: true, node: n })
  }
  let nm
  if ((nm = path.match(/^\/api\/nodes\/([^/]+)$/))) {
    const nid = decodeURIComponent(nm[1])
    const wf = getPageWf(pageOf(q))
    if (method === 'PUT') {
      const node = wf.nodes.get(nid)
      if (!node) return rsend(res, 404, { error: 'node not found' })
      if (json.data) node.data = json.data
      if (json.position) node.position = json.position
      if (json.type) node.type = json.type
      persistWorkflows()
      return rsend(res, 200, { ok: true, node })
    }
    if (method === 'DELETE') {
      if (!wf.nodes.has(nid)) return rsend(res, 404, { error: 'node not found' })
      wf.nodes.delete(nid)
      // 清理关联 edges
      for (const [eid, e] of wf.edges) { if (e.source === nid || e.target === nid) wf.edges.delete(eid) }
      persistWorkflows()
      return rsend(res, 200, { ok: true })
    }
    if (method === 'GET') {
      const node = wf.nodes.get(nid)
      return rsend(res, 200, { node: node || null })
    }
  }
  // ---- 连线 CRUD ----
  if (method === 'POST' && path === '/api/edges') {
    const wf = getPageWf(pageOf(q))
    const e = { id: 'e_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8), source: json.source, sourceHandle: json.sourceHandle || null, target: json.target, targetHandle: json.targetHandle || null }
    wf.edges.set(e.id, e)
    persistWorkflows()
    return rsend(res, 200, { ok: true, edge: e })
  }
  if (method === 'DELETE' && path === '/api/edges' && q.get('id')) {
    const wf = getPageWf(pageOf(q))
    const eid = q.get('id')
    if (wf.edges.has(eid)) { wf.edges.delete(eid); persistWorkflows(); return rsend(res, 200, { ok: true }) }
    return rsend(res, 404, { error: 'edge not found' })
  }
  // ---- 工作流状态 (按页面隔离) ----
  if (method === 'GET' && path === '/api/workflow/state') {
    const wf = getPageWf(pageOf(q))
    return rsend(res, 200, { id: 'wf_' + pageOf(q), name: wf.name, page: pageOf(q), nodes: Object.fromEntries(wf.nodes), edges: Object.fromEntries(wf.edges) })
  }
  if (method === 'PUT' && path === '/api/workflow/state') {
    const wf = getPageWf(pageOf(q))
    if (json.nodes) { wf.nodes.clear(); for (const [k, v] of Object.entries(json.nodes)) wf.nodes.set(k, v) }
    if (json.edges) { wf.edges.clear(); for (const [k, v] of Object.entries(json.edges)) wf.edges.set(k, v) }
    if (json.name) wf.name = json.name
    persistWorkflows()
    return rsend(res, 200, { ok: true })
  }
  // ---- 服务端默认工作流 (CanvasPanel loadFromServer/saveToServer 使用, 按页面隔离) ----
  if (method === 'GET' && path === '/api/workflow/default') {
    const wf = getPageWf(pageOf(q))
    seedDefaultWorkflow(pageOf(q), wf)
    if (wf.version == null) wf.version = 2
    return rsend(res, 200, {
      success: true,
      workflow: {
        version: wf.version,
        name: wf.name,
        // 布局/暂存/界面态/保存时间是服务端文档的一部分, 原样带出
        appLayout: wf.appLayout ?? null,
        // 载图即带回布局通道 rev 基线 (客户端轮询起点)
        layoutRev: Number(wf.layoutRev) || 0,
        stashed: wf.stashed ?? null,
        uiState: wf.uiState ?? null,
        // ③: 分组随文档往返（没存过 = 空表，不是 null —— 客户端据此如实清画布）
        groups: Array.isArray(wf.groups) ? wf.groups : [],
        // C3: 注释对象随文档往返（同口径：没存过 = 空表）
        comments: Array.isArray(wf.comments) ? wf.comments : [],
        savedAt: wf.savedAt ?? null,
        // 空图裁决标记: true = 盘上确有本文档 (空 = 用户定稿/历史残留), false = 懒建空桶 (从未落盘)
        hasDoc: !!wf.hasDoc,
        nodes: Array.from(wf.nodes.values()).map((n) => ({ id: n.id, type: n.type, position: n.position, data: n.data })),
        edges: Array.from(wf.edges.values()).map((e) => ({ id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle })),
      },
    })
  }
  if (method === 'POST' && path === '/api/workflow/default') {
    const wf = getPageWf(pageOf(q))
    const w = json.workflow || json
    // ui 四轮乐观锁 (2026-09-15): 带 baseVersion 的保存若与服务端版本不一致 → 409 拒绝。
    // 保存不带版本号, 曾经的「管理通道直写」放行它们绕过锁, 定稿数据被反复覆盖。
    // 脚本/种子修正走 force: true (明确的管理动作)。
    if (!w.force) {
      if (w.baseVersion == null) {
        return rsend(res, 409, { success: false, reason: '保存缺少版本号 (旧客户端?)，已拒绝以防覆盖最新工作流。请刷新页面后重试' })
      }
      if (wf.version != null && Number(w.baseVersion) !== Number(wf.version)) {
        return rsend(res, 409, { success: false, reason: '服务端工作流已被其他窗口修改 (版本 ' + wf.version + ' > ' + w.baseVersion + ')，请刷新页面同步后再保存' })
      }
      // ui 十七轮 (用户「没点保存, 拖一个节点后所有节点都断了」): 拒绝「缺 edges 的残缺快照」。
      // S3 收紧: 原按 `length===0` 判定会误伤「连线合法减到 0」的显式保存;
      // 现只拒 **不带 edges 字段** 的提交 (自动路径的残缺快照), 空数组 = 用户显式清空, 放行。
      if (!Array.isArray(w.edges)) {
        return rsend(res, 409, { success: false, reason: '拒绝保存: 本次提交缺少连线数据 (残缺快照)。请在画布界面显式保存; 确需覆盖请携带 edges 数组' })
      }
    }
    if (Array.isArray(w.nodes)) {
      // 后端注记键(standalone)合并 —— 浏览器序列化白名单不含它 ⇒ 本次提交里必然缺席;
      // 旧节点取证必须在 clear() 之前(清完就无从合并), 缺席的注记键从盘上旧节点带回来
      // (appLayout/groups「缺字段不覆盖」同一条语义, 落到节点层)。
      const prevDataById = new Map(Array.from(wf.nodes.values()).map((n) => [n.id, n.data]))
      // 写侧也过一次读侧那份类型迁移。**为什么必须写在收口处而不是只在读侧兜**：
      // 合并掉一个类型之后，还在跑的旧界面（内存里是合并前那份图）每一次自动保存都会把旧名
      // 原样写回盘上 —— 实测 13:01:39 六张图被这样刷了一遍。只在读侧兜的话，磁盘永远停在旧世界：
      // 别人 clone 到的就是一张引用未注册类型的图（画布空白，那一族），而这台机器自己看着没事。
      // 迁移只在「这个名字确实是被登过的旧名」时动手，其余节点原样引用同一个对象（不重造、不复制）。
      const migrated = migrateGraphNodes(w.nodes)
      // H6 V9: 写侧同一条自动升级判据（规范身份已登记 ⇒ 旧别名换规范名再落桶/落盘）
      const h6Saved = autoUpgradeH6LegacyDoc({ nodes: migrated }, {})
      const migratedToStore: any[] = h6Saved.outcome.applied && Array.isArray(h6Saved.doc.nodes) ? (h6Saved.doc.nodes as any[]) : migrated
      wf.nodes.clear()
      for (const n of migratedToStore) wf.nodes.set(n.id, { id: n.id, type: n.type, position: n.position || { x: 0, y: 0 }, data: mergePreservedNodeData(n.data, prevDataById.get(n.id)) })
    }
    if (Array.isArray(w.edges)) {
      // 边也要过同一份迁移（把手里的**端口名**会随合并改名，见 LEGACY_PORT_NAMES_BY_TYPE）：
      // 只迁节点而留着旧把手，那条边就指在一口不存在的端口上 —— 画布上看着连着、执行时那一路是空的，
      // 而这一处是**写侧**：不迁就等于把旧把手重新落回盘上，下一次读的人拿到的还是坏边。
      const migratedEdges = migrateGraphEdges(Array.from(wf.nodes.values()), w.edges) || w.edges
      wf.edges.clear()
      for (const e of migratedEdges) wf.edges.set(e.id, { id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null })
    }
    if (w.name) wf.name = w.name
    // 客户端显式保存一并落盘 布局/暂存区/界面态/保存时间
    // （数据本地化 —— 布局不再是浏览器缓存独有, 清缓存后重开可从盘恢复）
    // 八报审计: appLayout 改「缺字段不覆盖」合并语义 —— 右键保存/自愈等不掌握
    // 布局的路径不再把服务端布局刷成 null; 显式清空仍传 null (重置链路不变)。
    if ('appLayout' in w) wf.appLayout = w.appLayout ?? null
    // ③: 分组走「缺字段不覆盖」同一条口径（不掌握分组的路径不许把它刷成空），
    // 带上来就过一份归一判据 —— 形状由 lib/node-groups.ts 单点定义，不在这里再写一份。
    if ('groups' in w) wf.groups = normalizeWorkflowGroups(w.groups)
    // C3: 注释走「缺字段不覆盖」同一条口径（不掌握注释的保存路径不许把它刷成空），
    // 带上来就过一份归一判据 —— 形状由 src/node-comments.ts 单点定义，这里不另写一份。
    if ('comments' in w) wf.comments = normalizeWorkflowComments(w.comments)
    wf.stashed = w.stashed ?? null
    wf.uiState = w.uiState ?? null
    wf.savedAt = w.savedAt || null
    wf.version = Number(wf.version || 2) + 1
    // 空壳裁定: seeded 旗标退役 —— 本项目无出厂预置页, 任何显式保存的工作流都可删除。
    wf.hasDoc = true // 显式保存即落盘, 空图也算「有文档定稿」(客户端 hasDoc 裁决用)
    persistWorkflows()
    // 助手远程操控：人保存成功也广播 doc_changed —— 其他窗口 / agent 才知道
    // 「盘上版本又进了」。只推「变了」信号（page/version/by），不新增第二份状态真相。
    getWsNotifier().docChanged(pageOf(q), wf.version, '人（画布保存）')
    return rsend(res, 200, { success: true, version: wf.version })
  }
  // ---- : 布局实时通道 (数据本地化: 布局不再只活各窗 localStorage) ----
  // 与图数据显式保存纪律解耦: 只写 appLayout (+暂存区 stashed) + layoutRev 计数,
  // **不 bump version** (乐观锁语义零扰动, V2 断言)。连续拖动态 = 最后写赢
  // (与 LS 时代同语义)。stashed 走「字段缺席不覆盖」口径 (同八报 appLayout)。
  if (method === 'GET' && path === '/api/workflow/layout') {
    const wf = getPageWf(pageOf(q))
    return rsend(res, 200, {
      ok: true,
      appLayout: wf.appLayout ?? null,
      stashed: Array.isArray(wf.stashed) ? wf.stashed : null,
      layoutRev: Number(wf.layoutRev) || 0,
    })
  }
  if (method === 'PUT' && path === '/api/workflow/layout') {
    const wf = getPageWf(pageOf(q))
    wf.appLayout = json.appLayout ?? null
    if ('stashed' in json) wf.stashed = Array.isArray(json.stashed) ? json.stashed : null
    wf.layoutRev = (Number(wf.layoutRev) || 0) + 1
    persistWorkflows()
    return rsend(res, 200, { ok: true, layoutRev: wf.layoutRev })
  }
  // ---- 工作流列表 ----
  if (method === 'GET' && path === '/api/workflows/list') {
    const page = pageOf(q)
    const wf = getPageWf(page)
    return rsend(res, 200, [{ id: 'wf_' + page, name: wf.name, page, createdAt: Date.now(), nodeCount: wf.nodes.size }])
  }
  if (method === 'POST' && path === '/api/workflows/list') {
    const wf = getPageWf(pageOf(q))
    wf.nodes.clear(); wf.edges.clear(); wf.name = json.name || '新工作流'
    persistWorkflows()
    return rsend(res, 200, { ok: true, workflow: { id: 'wf_' + pageOf(q), name: wf.name, nodeCount: 0 } })
  }
  // ---- 节点类型列表 ----
  if (method === 'GET' && path === '/api/node-types') {
    return rsend(res, 200, Object.keys(alphaNodes).map((name) => ({ name, display_name: alphaNodes[name].display_name, category: alphaNodes[name].category, color: alphaNodes[name].color, outputs: alphaNodes[name].output, inputs: [...Object.keys(alphaNodes[name].input?.required || {}), ...Object.keys(alphaNodes[name].input?.optional || {})] })))
  }

  return false
}
