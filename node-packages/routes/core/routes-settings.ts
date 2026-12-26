// @ts-nocheck
/**
 * routes-settings.ts — 供应商探测/偏好 + 设置镜像文档 + Providers 接线 + OAuth/插件 路由
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 机械变换: return send( → return rsend(; 分支顶层裸 return (异步自发响应) → return true;
 * globalModels 的 `= { ...spread }` 重赋值 → mergeGlobalModels/Search 助手 (server.ts 侧);
 * probeProvider 提为模块级 (原 handle 内声明, 两个拆出函数共用)。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import pathMod from 'node:path'
import { providerModelsOf, normalizeProviderBaseUrl, carryAdvancedFields } from '../../llm/core/llm-provider-models.ts'
// P1-10 插件工具清单/安装声明（单一判据住 src/core-plugin-tools.ts）
import { normalizePluginTool, pluginToolDecls, pluginToolPublicList } from '../../../src/core-plugin-tools.ts'
// C1 Auto 选模档：summary 清单首位合成条目（形状见 llm-auto-model.ts 单一判据）
import { AUTO_PROVIDER_ID, autoModelProviderSummary } from '../../llm/core/llm-auto-model.ts'
// 五角色分工（2026-10-24）：归一只认五角色键，判据只住 lib/model-roles.ts
import { normalizeRoleMapping } from '../../llm/core/llm-model-roles.ts'
// 占位串的判据与生成同源（一处定义在 mock/api-credentials.ts）
import { API_KEY_MASK, isApiKeyMask } from '../../net/core/net-api-credentials.ts'
// WQ 看板快照落盘（/api/board-snapshots）：路径常量住 runtime-data 单点，HTTP 口在本文件（UI 状态域）
import { WQ_BRAIN_BOARD_SNAPSHOTS_DIR, ensureDir, safeSegment } from '../../../src/core-runtime-data.ts'
import { loadBoardSnapshot } from '../../../src/node-board-snapshots.ts'
import { loadUserSettings, mergeUserSettings, persistUserSettings } from '../../../src/core-settings-store.ts'
import { loadVersionsDoc, persistVersions, loadTemplatesDoc, persistTemplates, upsertTemplateById, deleteTemplateById } from '../../../src/wf-workflow-versions-store.ts'
import { loadWfTabsDoc, sanitizeWfTabsDoc, persistWfTabsDoc } from '../../../src/wf-tabs-store.ts'
// 路径闸（四级，吸收自 IcesyAgent path-guard）：文档落 settings/path-guard.json（名单在 user-layout.ts），
// 路径拼法走 settingsFile 单点；判据在 lib/path-guard.ts，这里只做文档读写。
import { PRIVATE_ROOT, settingsFile, isNode } from '../../../src/core-runtime-data.ts'
import { parsePathGuardPolicy } from '../../../src/core-path-guard.ts'
// 真实测活（复用模型发现逻辑；坏地址报错而非恒 ok，3s 超时）
  async function probeProvider(cfg) {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), 3000)
    try {
      if (cfg.api === 'ollama' || /11434/.test(cfg.base_url || '')) {
        const r = await fetch('http://localhost:11434/api/tags', { signal: ctrl.signal })
        if (!r.ok) throw new Error('Ollama 返回 HTTP ' + r.status)
        const j = await r.json()
        const models = (j.models || []).map((m) => m.name).filter(Boolean)
        return { ok: true, models: models.length }
      }
      const base = normalizeProviderBaseUrl(cfg.base_url)
      const headers = cfg.api_key ? { Authorization: 'Bearer ' + cfg.api_key } : {}
      let r = await fetch(base + '/models', { headers, signal: ctrl.signal })
      // 与 discoverProviderModels 同一条重试判据（基址已含版本段就不再补 /v1）—— 两处各写一份迟早漂移
      if (!r.ok && !/\/v\d+$/.test(base)) r = await fetch(base + '/v1/models', { headers, signal: ctrl.signal })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      const j = await r.json()
      // 目录有两种形状：OpenAI 兼容回 `{data:[...]}`，**llama.cpp 的 llama-server 回 `{models:[...]}`**。
      // 原实现只读 data ⇒ 对 llama.cpp 恒报「可用，模型数 0」，而那份目录其实是好的
      // （发现口 `discoverProviderModels` 早就两种都读，两边不一致就是这一格说假话的原因）。
      const models = (j.data || j.models || []).map((m) => (typeof m === 'string' ? m : m && (m.id || m.name))).filter(Boolean)
      return { ok: true, models: models.length }
    } finally {
      clearTimeout(t)
    }
  }

/**
 * 测活 / 拉取模型 的凭据合并 —— **一条规则：给了就用给的，没给就用盘上存着的那一份**。
 *
 * 为什么必须有这一处：摘要里的 `api_key` 是占位（`********`），编辑框从此不再水合它（见
 * `SettingsModal.ts` 的 loadKeyIntoDraft），于是「没重新粘贴密钥就点测活」会发一份**空** key 过来。
 * 原样拿去敲真端点就是 401，而人读到的却是「我的密钥坏了」。
 * 反过来，`/api/providers/fetch-models` 原实现是「存着的档里有 base_url 就**整份**用存的」——
 * 于是在编辑里改了 Base URL 再点「拉取模型」，拉的还是旧地址（另一半假读数）。
 * 两个洞同一个形状：按**字段**合，而不是整份二选一。
 *
 * 注意语义边界：空串在这里读作「这次没说」，**不是**「清空」。真要清空密钥走
 * `PUT /api/config`（那边显式收 `api_key`），所以这条合并永远不会替用户抹掉凭据。
 */
export function resolveProbeCreds(stored, json, defaults = {}) {
  const pick = (draft, saved, fb) => {
    const d = typeof draft === 'string' ? draft.trim() : ''
    // 占位不是值：把它当「没说」处理，回落到存着的那一份（而不是拿 8 个星号去敲端点）
    if (d && !isApiKeyMask(d)) return d
    const s = typeof saved === 'string' ? saved.trim() : ''
    return s || fb || ''
  }
  const id = pick(json && (json.id || json.name), stored && stored.id, '')
  const api = pick(json && json.api, stored && stored.api, defaults.api || '')
  const base_url = pick(json && json.base_url, stored && stored.base_url, '')
  const api_key = pick(json && json.api_key, stored && stored.api_key, '')
  const auth_type = pick(json && json.auth_type, stored && stored.auth_type, defaults.auth_type || 'api-key')
  const draftHeaders = json && json.headers && Object.keys(json.headers).length ? json.headers : null
  const headers = draftHeaders || (stored && stored.headers) || {}
  return { id, api, base_url, api_key, auth_type, headers }
}

/** 供应商测活 / 模型发现 / 全局模型偏好; 命中返回 true */
export function handleProviderProbeRoutes(ctx) {
  const { method, path, res, send, json, providersStore, globalModels, discoverProviderModels, persistGlobalModels, mergeGlobalModels, mergeGlobalModelsSearch } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  if (method === 'POST' && path === '/api/providers/test') {
    const p = providersStore[(json && (json.id || json.name)) || ''] || null
    probeProvider(resolveProbeCreds(p, json, { api: 'ollama', auth_type: 'optional' }))
      .then((r) => send(res, 200, r))
      .catch((e) => send(res, 200, { ok: false, error: (e && e.message) || 'probe failed' }))
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }
  if (method === 'POST' && path === '/api/providers/fetch-models') {
    const name = (json && json.name) || ''
    // 统一走通用发现（学 dsh LlmModelDiscoveryRequest 语义——未保存的草稿 provider
    // 也可凭 base_url+api_key 直连探询，不必先落盘）；Ollama 在 discoverProviderModels 内分流原生发现。
    // 合并口径与 /test **同一个函数**（见模块级 resolveProbeCreds）—— 原实现这里整份优先用
    // 存着的档、那里只认 `json.id`（而界面发的是 `name`，于是这条从来不成立），两边各写一套且都不对：
    discoverProviderModels(resolveProbeCreds(providersStore[name] || null, json))
      .then((d) => {
        if (d.error) return rsend(res, 200, { models: [], error: d.error })
        return rsend(res, 200, { models: d.models })
      })
      .catch(() => send(res, 200, { models: [] }))
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }
  if (method === 'PUT' && path === '/api/preferences/models') {
    if (json && json.models) mergeGlobalModels(json.models)
    if (json && json.search) mergeGlobalModelsSearch(json.search)
    persistGlobalModels()
    return rsend(res, 200, { ok: true })
  }
  if (method === 'GET' && path === '/api/preferences/models') {
    return rsend(res, 200, { models: globalModels })
  }

  return false
}

/** user-settings / ui-state / 版本历史 / 自定义模板 / wf-tabs 镜像文档; 命中返回 true */
export function handleMirrorRoutes(ctx) {
  const { method, path, res, send, json, USER_SETTINGS_FILE, UI_STATE_FILE, WF_VERSIONS_FILE, CUSTOM_TEMPLATES_FILE, WF_TABS_FILE } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---------- ：设置中枢（localStorage 键无损镜像 → settings/user-settings.json）----------
  // 每次直读盘 = 盘上即真相源（低频小文档，无并发用户，不做内存缓存层）
  if (method === 'GET' && path === '/api/user-settings') {
    return rsend(res, 200, loadUserSettings(USER_SETTINGS_FILE))
  }
  if (method === 'PUT' && path === '/api/user-settings') {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return rsend(res, 400, { error: 'body 须为 {键:值} 对象' })
    const next = mergeUserSettings(loadUserSettings(USER_SETTINGS_FILE), json)
    persistUserSettings(USER_SETTINGS_FILE, next)
    return rsend(res, 200, next)
  }

  // ---------- 路径闸（四级，2026-10-24 吸收自 IcesyAgent path-guard）----------
  // GET 返回归一后的策略（含解析丢弃计数）；PUT 全量覆盖（zones 少，不值得做增删口）。
  // 消费方 = fs 工具面（fs-common.assertPathGuard，经 setPathGuardLoader 注册的加载器读这份档）。
  if (path === '/api/path-guard') {
    const file = settingsFile(PRIVATE_ROOT, 'path-guard.json')
    if (method === 'GET') {
      let raw: unknown = null
      try { raw = JSON.parse(fs.readFileSync(file, 'utf-8')) } catch { /* 无档 = 未配置 */ }
      const { policy, dropped } = parsePathGuardPolicy(raw)
      return rsend(res, 200, { ok: true, file: isNode ? file : '', policy, dropped })
    }
    if (method === 'PUT') {
      if (!json || typeof json !== 'object' || Array.isArray(json)) return rsend(res, 400, { error: 'body 须为 {defaultLevel, zones[]} 对象' })
      const { policy, dropped } = parsePathGuardPolicy(json)
      const dir = pathMod.dirname(file)
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
      fs.writeFileSync(tmp, JSON.stringify(policy, null, 2))
      fs.renameSync(tmp, file)
      return rsend(res, 200, { ok: true, policy, dropped, ...(dropped ? { warn: `${dropped} 条坏区域被丢弃` } : {}) })
    }
  }

  // ---------- ：界面杂项镜像（→ settings/ui-state.json，同 user-settings 一套通用函数，仅文档不同路径）----------
  if (method === 'GET' && path === '/api/ui-state') {
    return rsend(res, 200, loadUserSettings(UI_STATE_FILE))
  }
  if (method === 'PUT' && path === '/api/ui-state') {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return rsend(res, 400, { error: 'body 须为 {键:值} 对象' })
    const next = mergeUserSettings(loadUserSettings(UI_STATE_FILE), json)
    persistUserSettings(UI_STATE_FILE, next)
    return rsend(res, 200, next)
  }

  // 本质是「看板 UI 状态持久化」，HTTP 口归设置/UI 状态域 —— §2.7 WQ 域专属端点数冻结只许减，
  // 不为 UI 口开例外（原 /api/wq/board-snapshots 会被 mcp-run-surface 的现算闸顶到 23>22）。
  // 落盘仍在 WQ 域的盘上家 .aziya/wq-brain/board-snapshots/<nodeId>.json：打开 Board 即显示
  // 上次运行内容，运行只是更新；内容与上次相同**不重写**（mtime 不动）；tmp+rename 原子写防半份 JSON。
  // 单端点两动作：action = 'load' | 'save'。
  if (method === 'POST' && path === '/api/board-snapshots') {
    const body = (json || {}) as Record<string, unknown>
    const action = String(body.action || 'load')
    const nodeId = safeSegment(String(body.node_id || ''))
    if (!nodeId || nodeId === 'default') return rsend(res, 400, { ok: false, error: 'node_id 必填（safeSegment 化后非空）' })
    const file = pathMod.join(WQ_BRAIN_BOARD_SNAPSHOTS_DIR, `${nodeId}.json`)
    if (action === 'load') {
      // 无快照不是错误：第一次打开本来就没有（共用实现见 board-snapshots.ts）
      const snap = loadBoardSnapshot(nodeId)
      return rsend(res, 200, { ok: true, node_id: nodeId, snapshot: snap })
    }
    const doc = {
      node_id: nodeId,
      block_type: String(body.block_type || ''),
      saved_at: String(body.saved_at || new Date().toISOString()),
      outputs: body.outputs && typeof body.outputs === 'object' ? body.outputs : {},
    }
    try {
      ensureDir(WQ_BRAIN_BOARD_SNAPSHOTS_DIR)
      // 判等不重写：旧档已有且内容一致（比对 outputs 与 block_type，saved_at 不比——
      // 前端只在内容变化时才发 save，这里双保险，mtime 不动）
      try {
        const old = JSON.parse(fs.readFileSync(file, 'utf-8'))
        if (old && JSON.stringify({ block_type: old.block_type, outputs: old.outputs }) === JSON.stringify({ block_type: doc.block_type, outputs: doc.outputs })) {
          return rsend(res, 200, { ok: true, node_id: nodeId, unchanged: true, saved_at: old.saved_at })
        }
      } catch { /* 无旧档 / 旧档坏 ⇒ 直接写新 */ }
      const tmp = `${file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1), 'utf-8')
      fs.renameSync(tmp, file)
      return rsend(res, 200, { ok: true, node_id: nodeId, unchanged: false, saved_at: doc.saved_at })
    } catch (e) {
      return rsend(res, 500, { ok: false, error: `快照写盘失败：${e instanceof Error ? e.message : String(e)}` })
    }
  }

  // ---------- ：工作流版本历史 + 自定义模板（→ settings/workflow-versions.json / settings/custom-templates.json）----------
  // 版本 = 整表替换（客户端单一写者，versions.value 本就整体序列化）；模板 = 按 id 服务端增删（防 read-all-write-all 丢项）。
  if (method === 'GET' && path === '/api/workflow-versions') {
    return rsend(res, 200, loadVersionsDoc(WF_VERSIONS_FILE))
  }
  if (method === 'PUT' && path === '/api/workflow-versions') {
    if (!Array.isArray(json)) return rsend(res, 400, { error: 'body 须为版本数组（整表替换）' })
    persistVersions(WF_VERSIONS_FILE, json)
    return rsend(res, 200, { ok: true, count: json.length })
  }
  if (method === 'GET' && path === '/api/custom-templates') {
    return rsend(res, 200, loadTemplatesDoc(CUSTOM_TEMPLATES_FILE))
  }
  if (method === 'POST' && path === '/api/custom-templates') {
    if (!json || typeof json !== 'object' || Array.isArray(json) || typeof json.id !== 'string' || !json.id)
      return rsend(res, 400, { error: 'body 须为含字符串 id 的模板对象' })
    const list = upsertTemplateById(loadTemplatesDoc(CUSTOM_TEMPLATES_FILE), json)
    persistTemplates(CUSTOM_TEMPLATES_FILE, list)
    return rsend(res, 200, { ok: true, count: list.length })
  }
  if (method === 'DELETE' && path.startsWith('/api/custom-templates/')) {
    const id = decodeURIComponent(path.slice('/api/custom-templates/'.length))
    if (!id) return rsend(res, 400, { error: '缺模板 id' })
    const { list, removed } = deleteTemplateById(loadTemplatesDoc(CUSTOM_TEMPLATES_FILE), id)
    persistTemplates(CUSTOM_TEMPLATES_FILE, list)
    return rsend(res, 200, { ok: true, removed, count: list.length })
  }

  // ---------- （Phase B）：工作流 tab 清单 + 激活页 → settings/wf-tabs.json ----------
  // 合一文档整表 PUT（App.vue 单一写者）；GET 无档返回 200 null =「盘上无此域」，客户端迁移分支接手
  if (method === 'GET' && path === '/api/wf-tabs') {
    return rsend(res, 200, loadWfTabsDoc(WF_TABS_FILE))
  }
  if (method === 'PUT' && path === '/api/wf-tabs') {
    const doc = sanitizeWfTabsDoc(json)
    if (!doc) return rsend(res, 400, { error: 'body 须为 {tabs:[{type,label,kind?}],active} 且 tabs 非空' })
    persistWfTabsDoc(WF_TABS_FILE, doc)
    return rsend(res, 200, doc)
  }

  return false
}

/** 模型行落盘前只做形状归一：保留用户填的 context / maxOutput 等附加键（不做白名单裁切），剔除无 id 的坏行 */
function sanitizeProviderModels(input) {
  if (!Array.isArray(input)) return []
  const out = []
  for (const raw of input) {
    if (typeof raw === 'string') { const id = raw.trim(); if (id) out.push(id); continue }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const id = String(raw.id ?? '').trim()
    if (!id) continue
    out.push({ ...raw, id, name: String(raw.name ?? '').trim() || id })
  }
  return out
}

/** providers summary / api-key / discovered / models PUT / 配置保存 PUT /api/config / health / usage / 五角色; 命中返回 true
 *  （`/api/default-model` 那两个口已整枚撤除 —— 第十一步） */
export function handleProvidersWiringRoutes(ctx) {
  const { method, path, res, send, json, providersStore, providersRevision, discoverProviderModels, buildProviderSummary, providerTemplates, defaultModel, persistDefaultModel, persistProviders, deletedProviderIds, invalidateDiscovery, clearContextLimitCache, getProvidersRevision } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }
  const currentRevision = () => (typeof getProvidersRevision === 'function' ? getProvidersRevision() : providersRevision)
  let ms

  // ---------- 配置读取（GET /api/config）：只读摘要，api_key 一律走占位（maskApiKey）不吐明文 ----------
  if (method === 'GET' && path === '/api/config') {
    const providers = Object.fromEntries(Object.entries(providersStore).map(([id, p]) => [id, buildProviderSummary(p)]))
    return rsend(res, 200, { ok: true, revision: currentRevision(), providers })
  }

  // ---------- 配置保存（PUT /api/config）：设置 → 模型 的提供方增删改 ----------
  // body: { providers: { [id]: patch | null } }；null = 删除；patch 里省略的字段保留原值。
  // api_key 省略 = 本次不改密钥；收到摘要占位（********）时绝不覆盖真密钥，只回 warnings。
  if (method === 'PUT' && path === '/api/config') {
    const body = json && typeof json === 'object' && !Array.isArray(json) ? json : null
    const rawProviders = body && body.providers
    if (!body || !rawProviders || typeof rawProviders !== 'object' || Array.isArray(rawProviders)) {
      return rsend(res, 400, { ok: false, error: 'body 须为 { providers: { [id]: 配置对象 | null } }' })
    }
    if (body.expectedRevision !== undefined) {
      const want = Number(body.expectedRevision)
      if (Number.isFinite(want) && want !== currentRevision()) {
        return rsend(res, 409, { ok: false, error: `配置已被修改（期望 revision ${want}，当前 ${currentRevision()}），请刷新后重试`, revision: currentRevision() })
      }
    }
    const entries = Object.entries(rawProviders)
    const forbiddenIds = new Set(['__proto__', 'prototype', 'constructor'])
    // 先整批校验再落任何变更：一次 PUT 里有一条坏数据就整批 400，不留半截写入
    for (const [id, patch] of entries) {
      if (!id || forbiddenIds.has(id) || id.length > 128) return rsend(res, 400, { ok: false, error: `提供方 id 非法：${id}` })
      if (patch === null) continue
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        return rsend(res, 400, { ok: false, error: `提供方「${id}」的配置须为对象或 null` })
      }
      if (patch.display_name !== undefined && !String(patch.display_name ?? '').trim()) {
        return rsend(res, 400, { ok: false, error: `提供方「${id}」的 display_name 不能为空` })
      }
    }
    const warnings = []
    for (const [id, patch] of entries) {
      if (patch === null) {
        delete providersStore[id]
        if (deletedProviderIds && typeof deletedProviderIds.add === 'function') deletedProviderIds.add(id)
        if (typeof invalidateDiscovery === 'function') invalidateDiscovery(id)
        continue
      }
      if (!providersStore[id]) {
        providersStore[id] = {
          id, display_name: id, base_url: '', api: 'openai-chat', api_key: '', headers: {}, models: [],
          custom_models: [], models_disabled: [], type: 'api-key', auth_type: 'api-key',
          supports_oauth: false, can_delete: true, custom: true, scope: 'online', enabled: true,
        }
      }
      const cur = providersStore[id]
      cur.id = id
      if (patch.display_name !== undefined) cur.display_name = String(patch.display_name).trim()
      if (patch.base_url !== undefined) cur.base_url = normalizeProviderBaseUrl(patch.base_url)
      if (patch.api !== undefined) { const v = String(patch.api ?? '').trim(); if (v) cur.api = v }
      if (patch.auth_type !== undefined) { const v = String(patch.auth_type ?? '').trim(); if (v) cur.auth_type = v }
      if (patch.type !== undefined) { const v = String(patch.type ?? '').trim(); if (v) cur.type = v }
      if (patch.scope !== undefined) cur.scope = patch.scope === 'local' ? 'local' : 'online'
      if (patch.enabled !== undefined) cur.enabled = patch.enabled !== false
      if (patch.custom !== undefined) cur.custom = patch.custom === true
      if (patch.supports_oauth !== undefined) cur.supports_oauth = patch.supports_oauth === true
      if (patch.can_delete !== undefined) cur.can_delete = patch.can_delete !== false
      if (patch.headers !== undefined) {
        const headers = {}
        if (patch.headers && typeof patch.headers === 'object' && !Array.isArray(patch.headers)) {
          for (const [k, v] of Object.entries(patch.headers)) if (v !== undefined && v !== null) headers[k] = String(v)
        }
        cur.headers = headers
      }
      if (patch.models !== undefined) cur.models = sanitizeProviderModels(patch.models)
      if (patch.custom_models !== undefined) cur.custom_models = sanitizeProviderModels(patch.custom_models)
      if (patch.models_disabled !== undefined) {
        cur.models_disabled = Array.isArray(patch.models_disabled)
          ? patch.models_disabled.filter((x) => typeof x === 'string' && x.trim() !== '')
          : []
      }
      if (patch.api_key !== undefined) {
        if (isApiKeyMask(patch.api_key)) {
          warnings.push(`提供方「${cur.display_name || id}」的 api_key 是摘要占位（${API_KEY_MASK}），已忽略本次提交，保留原密钥`)
        } else {
          cur.api_key = String(patch.api_key ?? '').trim()
        }
      }
      // 保存即从 _deleted 撤销（删掉模板后重新加回来能落盘）
      if (deletedProviderIds && typeof deletedProviderIds.delete === 'function') deletedProviderIds.delete(id)
      // 地址 / 密钥 / 协议可能变了 ⇒ 60s 发现缓存作废，下一拍 summary 现查
      if (typeof invalidateDiscovery === 'function') invalidateDiscovery(id)
    }
    if (typeof persistProviders === 'function') persistProviders()
    if (typeof clearContextLimitCache === 'function') clearContextLimitCache()
    return rsend(res, 200, { ok: true, revision: currentRevision(), ...(warnings.length ? { warnings } : {}) })
  }

  // ---------- 供应商 / 模型（ProvidersTab 真实接线）----------
  if (method === 'GET' && path === '/api/providers/summary') {
    // 全 provider 统一 advisory 发现（学 dsh——成功=发现目录+custom_models 并入去重；
    // 失败=内置目录回退 + error 诊断文案；本地 Ollama 走原生发现）。响应带 revision 供并发写防护。
    // 另带 `templates` —— providerPresets 从此只是「添加提供方 · 从模板」那张表，
    // 不再开机自动灌进 providersStore（那 6 行对没配密钥的人是演示清单，而删除它们的路本来是断的）。
    Promise.all(Object.keys(providersStore).map((id) => discoverProviderModels(providersStore[id]).then((d) => [id, d]).catch(() => [id, null])))
      .then((results) => {
        const dmap = Object.fromEntries(results)
        // C1：Auto 合成条目置顶（不是真实提供方，不出现在设置编辑列表；模型下拉照常消费）
        const out = { [AUTO_PROVIDER_ID]: autoModelProviderSummary() }
        for (const [id, p] of Object.entries(providersStore)) {
          const summary = buildProviderSummary(p)
          const d = dmap[id]
          if (d) {
            summary.discovered = !d.error && d.models.length > 0
            summary.error = d.error || null
            if (summary.discovered) {
              const have = new Set(d.models.map((m) => m.id))
              const extra = (p.custom_models || [])
                .map((m) => (typeof m === 'string' ? { id: m, name: m } : m))
                .filter((m) => m && m.id && !have.has(m.id))
              const fresh = [...d.models, ...extra]
              // 本地 llama.cpp 那台一次只服务一颗 ⇒ 实时发现永远只回 1 条。整段覆盖会把
              // 这一位改成并入：盘上那份才是「能选哪些」的真相源，发现的这条只是「此刻在跑哪颗」。
              // 名册就是「能选哪些」的唯一真相源；有勾选时发现不再并入（多选）。
              const ourLlamaBase = String(p.base_url || '').includes('/api/llama/p/')
              const base = ourLlamaBase ? ((summary.models as Array<{ id?: string } | string>) || []) : []
              const mergedRows = ourLlamaBase
                // 内置 llama.cpp：base 就是「勾选收敛后的名册」（多选）。发现回来的 fresh 是
                // 同一份全量名册 —— 并回来会把用户的勾选击穿成全量，所以有勾选时**不并**；
                // 「此刻在跑哪颗」由 discovered 标志表达，不靠往清单里塞行。
                ? (base.length ? base : fresh)
                : fresh
              // 发现回来的行只有 `{id,name}` ⇒ 用户填过的「上下文窗口 / 最大输出」必须按 id 搬回来。
              // 不搬的后果是双份的：设置页那一格永远显示空白（看着像没保存），
              summary.models = carryAdvancedFields(mergedRows, [
                ...(((p as { models?: unknown[] }).models || []) as never[]),
                ...(((p as { custom_models?: unknown[] }).custom_models || []) as never[]),
              ])
            }
          } else {
            summary.discovered = false
            summary.error = null
          }
          out[id] = summary
        }
        return rsend(res, 200, { providers: out, templates: providerTemplates(), revision: currentRevision() })
      })
      .catch(() => send(res, 200, { providers: { [AUTO_PROVIDER_ID]: autoModelProviderSummary(), ...Object.fromEntries(Object.entries(providersStore).map(([id, p]) => [id, buildProviderSummary(p)])) }, templates: providerTemplates(), revision: currentRevision() }))
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }
  // 原来这里是 GET/PUT `/api/default-model` 两个口 + 前端那一行「默认模型」。撤的依据不是"用不上"，
  // 是它冒充过一次全局第一顺位：没点名的调用先读它、读不到才去探测，而用户要的是「跟会话当前那颗」——
  // 那件事由调用方自己把模型带进来，不该由一份全局缺省替他决定。
  // ⚠ 盘上那份 `default-model.json` **不删**：五角色的表就住在同一个文件的 `roles` 格里（下面在读）。
  // ⚠ 那两个口也不留着当"没人用的兼容口"：留着一个能写 provider/model 的写口，
  // 下一个人写进去就再没人读 —— 那是把假开关留在屏后的标准做法（本仓有账）。

  // ---------- 五角色分工（2026-10-24 吸收收尾，判据 lib/model-roles.ts）----------
  // GET 全量读；PUT 全量覆盖（5 格小表不值得逐格口）。某一格空着 = 跟会话当前那颗，不猜。
  if (method === 'GET' && path === '/api/model-roles') {
    return rsend(res, 200, { ok: true, roles: defaultModel.roles || {} })
  }
  if (method === 'PUT' && path === '/api/model-roles') {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return rsend(res, 400, { error: 'body 须为 {roles:{chat|tool|macro|vision|intake: 模型名}} 对象' })
    defaultModel.roles = normalizeRoleMapping(json.roles)
    persistDefaultModel()
    return rsend(res, 200, { ok: true, roles: defaultModel.roles })
  }

  if ((ms = path.match(/^\/api\/providers\/([^/]+)\/api-key$/))) {
    const id = decodeURIComponent(ms[1])
    const p = providersStore[id]
    if (method === 'GET') return rsend(res, 200, { api_key: (p && p.api_key) || '' })
  }
  if ((ms = path.match(/^\/api\/providers\/([^/]+)\/discovered-models$/))) {
    const id = decodeURIComponent(ms[1])
    if (method === 'GET') {
      const p = providersStore[id]
      // 拿演示名冒充「这个提供方有这些模型」。现在如实：没有这个人就说没有这个人。
      // 清单口径走 lib/providers.ts 的 providerModelsOf（合并两个来源 + 扣掉永久隐藏的那几条），
      // 与三处前端下拉、画布下拉同一个函数 —— 全仓只此一份实现。
      if (!p) return rsend(res, 404, { ok: false, error: `提供方「${id}」不存在`, models: [] })
      return rsend(res, 200, { ok: true, models: providerModelsOf(p) })
    }
  }
  if ((ms = path.match(/^\/api\/providers\/([^/]+)\/models\/([^/]+)$/))) {
    const id = decodeURIComponent(ms[1])
    const mid = decodeURIComponent(ms[2])
    if (method === 'PUT') {
      const p = providersStore[id]
      if (p) {
        const i = p.models.findIndex((m) => (typeof m === 'string' ? m === mid : m.id === mid))
        const entry = json && json.name ? { id: mid, name: json.name, ...json } : (typeof mid === 'string' ? mid : mid)
        if (i >= 0) p.models[i] = entry; else p.models.push(entry)
      }
      return rsend(res, 200, { ok: true })
    }
  }
  if (method === 'POST' && path === '/api/models/health') {
    // 真实探测本机 Ollama（仅探 11434，不依赖外部密钥）
    probeProvider({ api: 'ollama', base_url: 'http://localhost:11434/v1' })
      .then((r) => send(res, 200, r))
      .catch((e) => send(res, 200, { ok: false, error: (e && e.message) || 'ollama unreachable' }))
    return true // 已异步自发响应 (原裸 return 终止 handle)
  }
  if (method === 'GET' && path === '/api/usage/llm') {
    return rsend(res, 200, { entries: [] })
  }

  return false
}

/** OAuth 模拟 + 已安装/市场插件; 命中返回 true */
export function handleOauthPluginRoutes(ctx) {
  const { method, path, res, send, json, installedPlugins, marketplacePlugins, persistPlugins, mcpState, mcpManager } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }
  let ms

  // ---------- OAuth（模拟）----------
  if (method === 'POST' && path === '/api/auth/oauth/start') {
    return rsend(res, 200, { sessionId: 'sess_' + crypto.randomBytes(4).toString('hex'), instructions: '请在浏览器中完成授权（模拟环境无需真实登录），然后点击完成。', polling: true })
  }
  if ((ms = path.match(/^\/api\/auth\/oauth\/poll\/([^/]+)$/))) {
    if (method === 'GET') return rsend(res, 200, { status: 'done' })
  }
  if (method === 'POST' && path === '/api/auth/oauth/callback') {
    return rsend(res, 200, { ok: true })
  }
  if (method === 'POST' && path === '/api/auth/oauth/logout') {
    return rsend(res, 200, { ok: true })
  }

  // ───────────────── 插件：已安装（：清单+市场单文档 data/memory-state/plugins.json）─────────────────
  if (method === 'GET' && path === '/api/plugins') {
    return rsend(res, 200, installedPlugins)
  }
  // P1-10：插件工具发现（只列已启用已加载且声明了有效 HTTP 传输的工具）
  if (method === 'GET' && path === '/api/plugins/tools') {
    return rsend(res, 200, pluginToolPublicList(installedPlugins))
  }
  // P1-10 MCP 刷新：主动重连配置里变更/新增的 stdio 服务器并返回最新状态
  if (method === 'POST' && path === '/api/mcp/refresh' && mcpManager && typeof mcpManager.refresh === 'function') {
    mcpManager.refresh().then(({ enabled, servers }) => rsend(res, 200, { enabled, servers, tools: mcpManager.getPublicTools() }))
      .catch((e: unknown) => rsend(res, 200, { enabled: true, servers: [], error: e instanceof Error ? e.message : String(e) }))
    return true
  }
  // P1-10 MCP：有连接池时按 mcp.json 懒握手（initialize → tools/list），返回真实 connected/error/disabled 状态
  if (mcpManager && typeof mcpManager.ensureConnected === 'function' && method === 'GET'
    && (path === '/api/mcp/servers' || path === '/api/mcp' || path === '/api/mcp/tools')) {
    mcpManager.ensureConnected().then(({ enabled, servers }) => {
      if (path === '/api/mcp') return rsend(res, 200, { enabled, servers })
      if (path === '/api/mcp/servers') return rsend(res, 200, servers)
      return rsend(res, 200, mcpManager.getPublicTools())
    }).catch((e: unknown) => {
      const msg = e instanceof Error ? e.message : String(e)
      if (path === '/api/mcp/tools') return rsend(res, 200, [])
      if (path === '/api/mcp/servers') return rsend(res, 200, [])
      return rsend(res, 200, { enabled: true, servers: [], error: msg })
    })
    return true
  }
  // 降级读侧（无连接池的测试/裁剪环境）：读 memory-state/mcp.json 清单，未接线状态如实标 not-wired / available:false
  if (method === 'GET' && (path === '/api/mcp/servers' || path === '/api/mcp' || path === '/api/mcp/tools')) {
    const rawState = typeof mcpState === 'function' ? mcpState() : { enabled: true, servers: [] }
    const enabledGlobal = rawState?.enabled !== false
    const servers = (Array.isArray(rawState?.servers) ? rawState.servers : []).map((s) => {
      const sv = s && typeof s === 'object' ? s as Record<string, unknown> : {}
      return {
        id: String(sv.id || sv.name || ''),
        name: String(sv.name || sv.id || ''),
        enabled: enabledGlobal && sv.enabled !== false,
        // 真实 MCP 客户端未接线：status 恒为 not-wired（文件里的 running 仅供旧面板展示，不据此宣称可调用）
        status: 'not-wired',
        transport: sv.transport ? String(sv.transport) : (sv.command ? 'stdio' : ''),
        tools: Array.isArray(sv.tools)
          ? (sv.tools as unknown[]).map((t) => typeof t === 'string' ? t : String((t as Record<string, unknown>)?.name || '')).filter(Boolean)
          : [],
      }
    })
    if (path === '/api/mcp') return rsend(res, 200, { enabled: enabledGlobal, servers })
    if (path === '/api/mcp/servers') return rsend(res, 200, servers)
    const tools: Array<{ name: string; server: string; available: boolean }> = []
    for (const s of servers) {
      for (const name of s.tools) tools.push({ name, server: s.name, available: false })
    }
    return rsend(res, 200, tools)
  }
  {
    const m = path.match(/^\/api\/plugins\/([^/]+)\/enabled$/)
    if (m && method === 'PUT') {
      const p = installedPlugins.find((x) => x.id === m[1])
      if (p) { p.enabled = !!json.enabled; p.status = json.enabled ? 'loaded' : 'disabled'; persistPlugins() }
      return rsend(res, 200, { ok: true, plugin: p || null })
    }
  }
  {
    const m = path.match(/^\/api\/plugins\/([^/]+)$/)
    if (m && method === 'DELETE') {
      const i = installedPlugins.findIndex((x) => x.id === m[1])
      if (i >= 0) { installedPlugins.splice(i, 1); persistPlugins() }
      return rsend(res, 200, { ok: true })
    }
  }
  if (method === 'POST' && path === '/api/plugins/install') {
    const body = json && typeof json === 'object' ? json as Record<string, unknown> : {}
    const pathText = String(body.path || body.file || 'local-plugin')
    const fallbackName = pathText.split(/[\\/]/).pop()!.replace(/\.(skill|json)$/i, '') || 'local-plugin'
    const name = String(body.name || fallbackName).trim() || fallbackName
    // 工具声明来源：body.tools 优先；其次 path 指向的 JSON 清单文件（仅 .json，上限 1MB）
    let rawTools: unknown[] = Array.isArray(body.tools) ? body.tools : []
    if (!rawTools.length && /\.json$/i.test(pathText)) {
      try {
        const stat = fs.statSync(pathText)
        if (stat.isFile() && stat.size <= 1024 * 1024) {
          const manifest = JSON.parse(fs.readFileSync(pathText, 'utf8')) as Record<string, unknown>
          if (Array.isArray(manifest.tools)) rawTools = manifest.tools
        }
      } catch { /* 非 JSON/不可读按无工具处理 */ }
    }
    const normalized = rawTools.map((t) => normalizePluginTool(t, { id: name, name })).filter(Boolean)
    const plugin: Record<string, unknown> = {
      id: name, name, version: String(body.version || '0.1.0'), description: String(body.description || '本地安装的插件'),
      status: 'loaded', source: 'community', trust: 'full-access', contributions: [], enabled: true,
      tools: normalized.map((d) => ({
        name: d!.name, description: d!.description, parameters: d!.parameters,
        dangerous: d!.dangerous, readOnly: d!.readOnly, timeoutMs: d!.timeoutMs, transport: d!.transport,
      })),
    }
    const existing = installedPlugins.findIndex((x) => x.id === name)
    if (existing >= 0) installedPlugins[existing] = plugin
    else installedPlugins.push(plugin)
    persistPlugins()
    return rsend(res, 200, { ok: true, id: name, tools: normalized.map((d) => d!.name) })
  }
  if (method === 'GET' && path === '/api/plugins/diagnostics') {
    return rsend(res, 200, installedPlugins.map((p) => {
      const contribs = Array.isArray(p.contributions) ? p.contributions as Array<Record<string, unknown>> : []
      return {
        id: p.id, name: p.name, status: p.status,
        routes: p.status === 'loaded' ? contribs.filter((c) => c && c.type === 'route').length : 0,
        tools: p.status === 'loaded' ? pluginToolDecls([p]).length : 0,
        commands: p.status === 'loaded' ? contribs.filter((c) => c && c.type === 'command').length : 0,
      }
    }))
  }
  if (method === 'PUT' && path === '/api/plugins/settings') {
    return rsend(res, 200, { ok: true })
  }

  // ───────────────── 插件：市场（与已安装清单同文档，重启后 installed 状态不丢）─────────────────
  if (method === 'GET' && path === '/api/plugins/marketplace') {
    return rsend(res, 200, { source: 'community', plugins: marketplacePlugins, warnings: [] })
  }
  {
    const m = path.match(/^\/api\/plugins\/marketplace\/([^/]+)\/readme$/)
    if (m && method === 'GET') {
      const p = marketplacePlugins.find((x) => x.id === m[1])
      const readme = p
        ? `# ${p.name}\n\n${p.description}\n\n## 功能\n- 由 ${p.publisher} 维护\n- 版本 ${p.version}\n- 权限等级：${p.trust === 'full-access' ? '完全访问' : '受限访问'}\n\n## 使用方法\n安装后在设置或对话中启用即可。`
        : '# 未找到'
      return rsend(res, 200, { markdown: readme })
    }
  }
  {
    const m = path.match(/^\/api\/plugins\/marketplace\/([^/]+)\/install$/)
    if (m && method === 'POST') {
      const p = marketplacePlugins.find((x) => x.id === m[1])
      if (p) { p.installed = true; p.installedVersion = p.latestVersion; persistPlugins() }
      return rsend(res, 200, { ok: true, plugin: p || null })
    }
  }

  return false
}
