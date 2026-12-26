// @ts-nocheck
/**
 * flow/blueprint-manager.ts — 子图蓝图的加载/展开/压缩/同步，脱离 ComfyUI 运行时。
 * - loadBlueprintDefs ← /api/subgraph/defs；expandWorkflow 蓝图引用→完整定义（加载时）；
 *   compactWorkflow 反向（保存时）；syncToBlueprints 把解锁修改回写；remapSubgraphIds 防多蓝图 ID 冲突。
 * - 蓝图结构 definitions.subgraphs[0] = { id,name,version,state,inputNode,outputNode,inputs,outputs,nodes,links }；
 *   压缩引用只留 { id, name, version } 三格。
 */

// ─── 蓝图定义缓存 ──────────────────────────────────────────────────────
import { logger } from './core-logger.ts';

// S 批：REST 一律绝对地址（避免依赖 dev proxy，脱离 dev 时相对地址打 :5173 达 8787 后端失败）
import { getHttpBase } from './core-connection-config.ts';
import { SHELL_BLUEPRINT_NAMESPACE, blueprintInternalNameOf, compareBlueprintTypeVersions, hdaTypeRefOf, normalizeBlueprintNamespace, readBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts';
import { deleteHdaType, listHdaTypes, resolveHdaRef, upsertHdaType } from './hda-type-registry.ts';
import { canonicalBlueprintDef } from './node-blueprint-ref.ts';
import { currentBlueprintEntryOf, preferredBlueprintDefinitionId } from './blueprint-discovery.ts';
import { isShellBuiltinType } from './shell-builtin-defs.ts';
import { recoverMissingAssetDeps, type BlueprintDepRecoveryRow } from './blueprint-dep-recovery.ts';
import { nodeRegistry } from './node-package-registry.ts';
import { nodeGraph } from './node-graph.ts';
import { registeredNodeTypeIds } from './node-registry.ts';
const REST_BASE = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase();

let _blueprintDefs = null;      // { uuid: sg_def }
let _blueprintNameIndex = null; // { name: uuid }
let _loadingPromise = null;
// 「没读到」与「读到了、清单是空的」是两件事 —— 引用节点要能说得出是哪一种，
// 因为下一步动作相反（前者是查后端/重试，后者是「这份蓝图确实不在了，请重新存为蓝图」）。
let _lastLoadError = '';

/** 最近一次清单读取的失败原因；空串 = 这次读成功了（或还没读过）。 */
export function blueprintDefsError(): string {
  return _lastLoadError;
}

/** 当前内存里的蓝图定义快照（只读；给信息窗/帮助等同步读者用，缺省空表）。 */
export function blueprintDefsSnapshot(): Record<string, unknown> {
  return _blueprintDefs || {};
}

// ─── HDA 类型注册表桥接：蓝图定义即资产类型，文档侧只留引用 ────────────
/** 把一份蓝图定义登记/同步进 HDA 注册表（无 __hda 的旧定义按 user 归属回落）。 */
function syncHdaTypeFromDef(def) {
  const ref = hdaTypeRefOf(def || {});
  if (!ref) return null;
  return upsertHdaType({ id: ref.$hdaRef, version: ref.version, definition: def });
}

/** 从注册表找蓝图定义：认 id / 归属::名字 / 归属/名字 / 唯一名字，歧义不猜。 */
function registryBlueprintDef(idOrName) {
  const key = String(idOrName ?? '').trim();
  if (!key) return null;
  const types = listHdaTypes();
  const byId = types.filter((t) => t.id === key || (t.definition && t.definition.id === key));
  if (byId.length) return byId.length === 1 ? JSON.parse(JSON.stringify(byId[0].definition || {})) : null;
  const slash = key.indexOf('/');
  const wanted = slash > 0 ? normalizeBlueprintNamespace(key.slice(0, slash)) : '';
  const bare = slash > 0 ? key.slice(slash + 1) : key;
  const matches = types.filter((t) => (!wanted || t.namespace === wanted) && t.name === bare);
  return matches.length === 1 ? JSON.parse(JSON.stringify(matches[0].definition || {})) : null;
}

/**
 * 从后端加载蓝图定义 (双索引)
 * @param {boolean} forceRefresh 强制刷新缓存
 * @returns {Promise<{defs: Object, nameIndex: Object}>}
 */
export async function loadBlueprintDefs(forceRefresh = false) {
  if (_blueprintDefs && !forceRefresh) {
    return { defs: _blueprintDefs, nameIndex: _blueprintNameIndex };
  }
  if (_loadingPromise && !forceRefresh) {
    return _loadingPromise;
  }
  _loadingPromise = (async () => {
    try {
      const resp = await fetch(`${REST_BASE}/api/subgraph/defs`);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (!data.success) throw new Error(data.error || '加载蓝图失败');
      _blueprintDefs = data.defs || {};
      _blueprintNameIndex = data.name_index || {};
      for (const def of Object.values(_blueprintDefs)) syncHdaTypeFromDef(def);
      _lastLoadError = '';
      logger.info('[BlueprintManager] 加载蓝图定义:', Object.keys(_blueprintDefs).length, '个');
      return { defs: _blueprintDefs, nameIndex: _blueprintNameIndex };
    } catch (e) {
      logger.error('[BlueprintManager] 加载蓝图定义失败:', e);
      // 失败**不进缓存**（旧写法把 {} 存进 _blueprintDefs，于是后端抖一下之后
      // 每一页的蓝图引用都永久显示「没找到这份蓝图」，直到有人显式刷新）：
      // 保持 null 让下一个调用者自然重试。
      _blueprintDefs = null;
      _blueprintNameIndex = null;
      _lastLoadError = (e && e.message) ? String(e.message) : String(e);
      return { defs: {}, nameIndex: {} };
    } finally {
      _loadingPromise = null;
    }
  })();
  return _loadingPromise;
}

/**
 * 获取蓝图定义 (同步, 需先调用 loadBlueprintDefs)
 * @param {string} idOrName 蓝图 UUID 或名称
 * @returns {Object|null} 蓝图定义
 */
/**
 * 按名字/内部名找「当前生效版本」：资产库切换（useBlueprintDefinition 的 preferred）优先；
 * 没选过就返回 null，交回原 name_index / 注册表回落，不改变老缓存行为。
 */
function preferredBlueprintDefOf(idOrName) {
  if (!_blueprintDefs) return null;
  const key = String(idOrName ?? '').trim();
  if (!key) return null;
  const hits = [];
  for (const [k, raw] of Object.entries(_blueprintDefs)) {
    if (k === key) continue; // 精确 id 命中已由调用方先行返回
    const c = canonicalBlueprintDef(raw, k);
    if (!c) continue;
    const meta = readBlueprintHdaMeta(c);
    const stem = String(c.name || c.display_name || c.id || '').trim();
    if (!stem) continue;
    const internal = blueprintInternalNameOf(meta, stem);
    if (c.id === key || c.name === key || c.display_name === key || internal === key) {
      hits.push({ def: c, key: meta.namespace + '::' + stem });
    }
  }
  if (!hits.length) return null;
  // 同名多版本：只认同 namespace+干名 的会话偏好；不同归属同名不互相猜
  for (const h of hits) {
    const prefId = preferredBlueprintDefinitionId(h.key);
    if (!prefId) continue;
    const picked = hits.find((x) => x.def.id === prefId);
    if (picked) return picked.def;
  }
  return null;
}

export function getBlueprintDef(idOrName) {
  if (_blueprintDefs) {
    // 优先 UUID 精确匹配
    if (_blueprintDefs[idOrName]) return _blueprintDefs[idOrName];
    // 资产库/「使用这个定义」切过的生效版本优先于默认 name_index（画布与引用按名字解析时跟着所选那份走）
    const active = preferredBlueprintDefOf(idOrName);
    if (active) return active;
    // 名称兜底匹配
    const uuid = _blueprintNameIndex?.[idOrName];
    if (uuid && _blueprintDefs[uuid]) return _blueprintDefs[uuid];
  }
  // 缓存里没有就问 HDA 注册表：已登记的定义仍可解析（老缓存行为不变，仅多一条回落）
  return registryBlueprintDef(idOrName);
}

/**
 * 获取所有蓝图名称
 * @returns {string[]} 蓝图名称数组
 */
function getBlueprintNames() {
  if (!_blueprintNameIndex) return [];
  return Object.keys(_blueprintNameIndex);
}

// ─── Asset Manager 式资产库：来源查看 / 同名多版本切换 / 卸载本地副本 ─────

const ASSET_LIBRARY_LABELS = { user: '用户库', workflow: '工作流带入', builtin: '内置库' };

/** 内置资产判据：shell 归属、壳内置类型名，或定义元数据显式标了内置。内置只读不可卸载。 */
function isBuiltinBlueprintAsset(def, meta, stem) {
  const params = def && typeof def === 'object' && def.params && typeof def.params === 'object' ? def.params : {};
  const slot = params.__hda && typeof params.__hda === 'object' ? params.__hda : {};
  if (slot.builtin === true || slot.source === 'builtin' || slot.source === 'shell' || slot.origin === 'builtin') return true;
  const ns = String(meta?.namespace || '');
  if (ns === SHELL_BLUEPRINT_NAMESPACE || ns.startsWith(SHELL_BLUEPRINT_NAMESPACE + '.')) return true;
  return isShellBuiltinType(stem);
}

// 「已安装清单是否已被观测到」：启动早期/纯清单单测里两张注册表都还空时，不把「尚未装载任何包」
// 误判成「所有节点包都缺」；一旦观测到任一已安装包（或显式传入 installed），缺依赖判红即按真实集合生效。
let _assetDepInventorySeen = false;

/**
 * 当前已安装节点包的现算集合（包 id + 节点类型，含版本后缀原样；去版本由 recoverMissingAssetDeps 统一做）。
 * 唯一真相源（三处并集）：NodeRegistry（市场安装/卸载/启停）+ nodeGraph（磁盘/内建装载的常驻包）+
 * 壳节点定义表 `_nodesDef`（真实运行期画布/节点库读取的那张表，已按未装载节点包剪枝；G9 真机实测：
 * 仅读前两处时隔离实例清单为 0 条，缺依赖判定被 gate 关掉，所有蓝图误显示「可用」）。
 * 不缓存：每次刷新资产清单都重新取，因此卸载后立即缺、补齐后立即恢复，无需重启/重开图。
 */
function installedNodePackageInventory() {
  const out = new Set<string>();
  try {
    for (const p of nodeRegistry.listPackages()) {
      if (!p || p.enabled === false) continue;
      if (p.id) out.add(String(p.id));
      for (const t of (p.nodeTypes || [])) out.add(String(t));
    }
  } catch { /* 注册表未就绪按空清单处理 */ }
  try {
    for (const rec of nodeGraph.recordsLoaded()) {
      if (!rec || (rec.scope && rec.scope.disposed)) continue;
      if (rec.id) out.add(String(rec.id));
      const manifest = rec.manifest || {};
      for (const t of (Array.isArray(manifest.types) ? manifest.types : [])) out.add(String(t));
    }
  } catch { /* 图池未就绪按空清单处理 */ }
  try {
    for (const t of registeredNodeTypeIds()) out.add(String(t));
  } catch { /* 节点定义表未就绪按空清单处理 */ }
  if (out.size > 0) _assetDepInventorySeen = true;
  return out;
}

/**
 * 资产库清单（Asset Manager 式入口的数据判据）：
 * 每行给出名字、版本、来源库、内置/本地、可用状态与是否当前生效版本；
 * 同名多版本都列出并标出当前生效那份（由 useBlueprintDefinition 偏好决定，缺省最高 typeVersion）。
 * 票 04 / G9：接通资产级缺依赖恢复——按当前已安装节点包集合判定蓝图依赖（节点 type 引用 +
 * HDA dependencies，版本后缀不参与身份）；缺包时该行 available=false / status=不可用（标红态）/
 * availabilityReason 写明「缺少节点包：xxx、yyy」，补齐后下一次刷新即自动转回可用。
 * @param {Object} defs 蓝图定义表（/api/subgraph/defs 的 defs）
 * @param {Iterable<string>} [installed] 可选的已安装包/类型集合（测试或调用方显式传入；缺省现算）
 * @returns {Array<Object>}
 */
export function assetLibraryEntries(defs, installed = undefined) {
  const table = defs && typeof defs === 'object' && !Array.isArray(defs) ? defs : {};
  const explicitInstalled = installed !== undefined && installed !== null;
  const installedInventory = explicitInstalled ? installed : installedNodePackageInventory();
  const inventorySize = installedInventory instanceof Set
    ? installedInventory.size
    : (Array.isArray(installedInventory) ? installedInventory.length : 1);
  const gateDeps = explicitInstalled || inventorySize > 0 || _assetDepInventorySeen;
  const recovery = gateDeps ? recoverMissingAssetDeps(table, installedInventory) : null;
  const rawRows = [];
  const groupCount = new Map();
  for (const [k, raw] of Object.entries(table)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const canonical = canonicalBlueprintDef(raw, k);
    const base = canonical || raw;
    const meta = readBlueprintHdaMeta(base);
    const id = String(base.id || raw.id || k || '').trim();
    const stem = String(base.name || base.display_name || raw.name || id).trim();
    if (!id || !stem) continue;
    const label = String(base.display_name || raw.display_name || stem);
    const builtin = isBuiltinBlueprintAsset(base, meta, stem);
    const source = builtin ? 'builtin' : (meta.source === 'workflow' ? 'workflow' : 'user');
    const groupKey = meta.namespace + '::' + stem;
    groupCount.set(groupKey, (groupCount.get(groupKey) || 0) + 1);
    const depRow = recovery ? (recovery.byKey[k] as BlueprintDepRecoveryRow | undefined) : null;
    const available = depRow ? depRow.available : !!canonical;
    const availabilityReason = depRow
      ? depRow.reason
      : (canonical ? '' : '定义缺少节点与接口内容，无法展开');
    rawRows.push({
      id,
      name: label,
      stem,
      label,
      internalName: blueprintInternalNameOf(meta, stem),
      namespace: meta.namespace,
      category: String(base.category || raw.category || '用户'),
      version: Number(base.version || raw.version || 1) || 1,
      assetVersion: meta.assetVersion,
      typeVersion: meta.typeVersion,
      source,
      library: ASSET_LIBRARY_LABELS[source],
      libraryLabel: ASSET_LIBRARY_LABELS[source] + ' · ' + meta.namespace,
      builtin,
      local: !builtin,
      uninstallable: !builtin,
      available,
      status: available ? '可用' : '不可用',
      availabilityReason,
      missingDeps: depRow ? depRow.missing : [],
      missingPackages: depRow ? depRow.missingPackages : [],
      recoveryReason: depRow ? depRow.recoveryReason : (available ? '依赖齐全' : ''),
      openable: available,
      openNotice: depRow ? depRow.openNotice : (available ? '' : '无法打开蓝图「' + label + '」：定义缺少节点与接口内容'),
      isActive: false,
      key: groupKey,
      versionCount: 0,
    });
  }
  const rows = rawRows.map((row) => {
    const cur = currentBlueprintEntryOf(row.id, table);
    return {
      ...row,
      isActive: !!(cur && cur.id === row.id),
      versionCount: groupCount.get(row.key) || 1,
    };
  });
  return rows.sort((a, b) =>
    a.stem.localeCompare(b.stem, 'zh-CN')
    || compareBlueprintTypeVersions(b.typeVersion, a.typeVersion)
    || (b.version - a.version)
    || String(a.id).localeCompare(String(b.id)));
}

/**
 * 卸载本地副本：仅本地来源可卸载；内置资产直接拒绝。
 * 走后端 /api/subgraph/delete（按 id 精确删这份，不连带同名其它版本）并刷新蓝图缓存。
 * @returns {Promise<{ok: boolean, id?: string, name?: string, reason?: string, error?: string}>}
 */
export async function uninstallAssetLibraryEntry(idOrName, defs) {
  const key = String(idOrName ?? '').trim();
  if (!key) return { ok: false, reason: 'not-found', error: '缺少要卸载的资产 id' };
  const table = defs && typeof defs === 'object' && !Array.isArray(defs) ? defs : (_blueprintDefs || {});
  const entry = assetLibraryEntries(table).find((e) => e.id === key || e.key === key || e.internalName === key) || null;
  if (!entry) return { ok: false, reason: 'not-found', error: '资产不在清单里：' + key };
  if (entry.builtin) return { ok: false, reason: 'builtin', error: '内置资产不可卸载：' + entry.name };
  try {
    await deleteSubgraph(entry.id);
    return { ok: true, id: entry.id, name: entry.name };
  } catch (e) {
    return { ok: false, reason: 'error', error: (e && e.message) ? String(e.message) : String(e) };
  }
}

// ─── 工作流展开: 蓝图引用 → 完整定义 ──────────────────────────────────

/**
 * 展开工作流中的蓝图引用（完整定义替换引用）：UUID 优先、名称兜底；始终用最新蓝图替换；
 * 调用 remapSubgraphIds 防 ID 冲突；补全 inputNode/outputNode.bounding。
 * useServerExpand=true 时走后端 /api/workflow/expand（默认前端本地展开）。
 */
export async function expandWorkflow(workflow, useServerExpand = false) {
  if (!workflow || !workflow.definitions || !workflow.definitions.subgraphs) {
    return workflow;
  }

  // 后端展开 (更可靠, 处理了边缘情况)
  if (useServerExpand) {
    try {
      const resp = await fetch(`${REST_BASE}/api/workflow/expand`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow }),
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (data.success) return data.workflow;
      logger.warn('[BlueprintManager] 后端展开失败, 回退到前端:', data.error);
    } catch (e) {
      logger.warn('[BlueprintManager] 后端展开异常, 回退到前端:', e);
    }
  }

  // 前端本地展开
  await loadBlueprintDefs();
  const subgraphs = workflow.definitions.subgraphs;
  let nextId = (workflow.last_node_id || 100) + 100;

  for (let i = 0; i < subgraphs.length; i++) {
    const sg = subgraphs[i];
    const refEntry = !!(sg && typeof sg === 'object' && typeof sg.$hdaRef === 'string');
    // 检测是否是压缩引用 (只有 id/name/version) 或 HDA 文档引用 ($hdaRef)
    const isCompact = !sg.nodes && !sg.state;
    if (!isCompact && !refEntry) continue;

    // 查找蓝图定义：HDA 引用先查注册表；旧紧凑引用沿用 id/名字查（缓存缺时同样回落注册表）
    let def = null;
    if (refEntry) {
      const hit = resolveHdaRef(sg);
      def = hit.ok ? hit.definition : null;
    }
    if (!def) def = getBlueprintDef(sg.id) || getBlueprintDef(sg.name);
    if (!def) {
      logger.warn('[BlueprintManager] 未找到蓝图定义:', sg.id || sg.$hdaRef, sg.name);
      continue;
    }

    // 深拷贝蓝图定义
    const fullDef = JSON.parse(JSON.stringify(def));
    if (!fullDef.id) fullDef.id = sg.id || fullDef.name || sg.$hdaRef;
    // 重映射 ID 避免冲突
    remapSubgraphIds(fullDef, nextId);
    nextId += (fullDef.state?.lastNodeId || 100) + 50;

    // 替换压缩引用
    subgraphs[i] = fullDef;

    // 同步更新主图中容器节点的 type (若蓝图 ID 变了)
    const refId = sg.id || (refEntry ? (def.id || fullDef.id) : '');
    if (refId && workflow.nodes) {
      for (const node of workflow.nodes) {
        if (node.type === refId) {
          node.type = fullDef.id;
        }
      }
    }
  }

  return workflow;
}

// ─── 工作流压缩: 完整定义 → 蓝图引用 ──────────────────────────────────

/**
 * 压缩工作流中的蓝图定义 (只保留 id/name/version)
 *
 * @param {Object} workflow LiteGraph 工作流 JSON
 * @param {boolean} useServerCompact 是否用后端 /api/workflow/compact
 * @returns {Promise<Object>} 压缩后的工作流
 */
export async function compactWorkflow(workflow, useServerCompact = false) {
  if (!workflow || !workflow.definitions || !workflow.definitions.subgraphs) {
    return workflow;
  }

  // 后端压缩
  if (useServerCompact) {
    try {
      const resp = await fetch(`${REST_BASE}/api/workflow/compact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflow }),
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      if (data.success) return data.workflow;
    } catch (e) {
      logger.warn('[BlueprintManager] 后端压缩失败, 回退到前端:', e);
    }
  }

  // 前端本地压缩
  await loadBlueprintDefs();
  const subgraphs = workflow.definitions.subgraphs;

  for (let i = 0; i < subgraphs.length; i++) {
    const sg = subgraphs[i];
    // 检测是否是完整定义 (有 nodes)
    if (!sg.nodes) continue;

    // 查找蓝图定义
    const def = getBlueprintDef(sg.id) || getBlueprintDef(sg.name);
    if (!def) continue;
    syncHdaTypeFromDef(def);

    // 压缩: 只保留 id/name/version（文档里只留引用，不带定义正文）
    subgraphs[i] = {
      id: def.id,
      name: def.name,
      version: def.version || 1,
    };
  }

  return workflow;
}

// ─── 蓝图同步: 解锁的修改回写蓝图文件 ──────────────────────────────────

/**
 * 将解锁的子图修改同步回蓝图文件：遍历 definitions.subgraphs，未锁（_alpha_locked 假）的
 * POST /api/subgraph/sync，锁定的跳过。@returns 同步的蓝图数量
 */
export async function syncToBlueprints(workflow, lockStates = {}) {
  if (!workflow || !workflow.definitions || !workflow.definitions.subgraphs) {
    return 0;
  }

  let syncCount = 0;
  const subgraphs = workflow.definitions.subgraphs;

  for (let i = 0; i < subgraphs.length; i++) {
    const sg = subgraphs[i];
    if (!sg.nodes) continue;  // 跳过压缩引用

    // 检查锁定状态 (通过容器节点 ID 查找)
    const containerNode = workflow.nodes?.find(n => n.type === sg.id);
    const nodeId = containerNode?.id ? String(containerNode.id) : null;
    const isLocked = nodeId ? (lockStates[nodeId] !== false) : true;  // 默认锁定

    if (isLocked) {
      continue;  // 锁定的不同步
    }

    try {
      // 来源标记（SPEC §4.6）：工作流文档里自带的子图正文（无显式 __hda.source）落库时记为「工作流带入」；
      // 已带显式来源（用户库蓝图）保持原样，不被工作流回写改来源。
      const rawSlot = (sg && typeof sg === 'object' && sg.params && typeof sg.params === 'object')
        ? (sg.params as Record<string, unknown>).__hda
        : null;
      const hadSource = !!(rawSlot && typeof rawSlot === 'object'
        && ((rawSlot as Record<string, unknown>).source === 'user' || (rawSlot as Record<string, unknown>).source === 'workflow'));
      const defToSync = hadSource
        ? sg
        : withBlueprintHdaMeta(sg as Record<string, unknown>, { ...readBlueprintHdaMeta(sg), source: 'workflow' });
      const resp = await fetch(`${REST_BASE}/api/subgraph/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: sg.name,
          definition: defToSync,
        }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.success) {
          subgraphs[i] = defToSync;
          syncHdaTypeFromDef(defToSync);
          syncCount++;
          logger.info('[BlueprintManager] 同步蓝图成功:', sg.name);
        }
      }
    } catch (e) {
      logger.error('[BlueprintManager] 同步蓝图失败:', sg.name, e);
    }
  }

  return syncCount;
}

// ─── ID 重映射 (避免多蓝图冲突) ────────────────────────────────────────

/**
 * 给子图内所有节点/连线分配全局唯一 ID，并清理悬空引用。
 * 重映射范围：nodes[].id、links[].id/origin_id/target_id、nodes[].inputs[].link、
 * nodes[].outputs[].links[]、sg.inputs[]/outputs[] 的 link/linkIds。
 * @returns { nodeIdMap, linkIdMap }
 */
export function remapSubgraphIds(sg, startId) {
  const nodeIdMap = new Map();  // oldId → newId
  const linkIdMap = new Map();  // oldLinkId → newLinkId
  let nextNodeId = startId;
  let nextLinkId = startId + 10000;  // link ID 和 node ID 分开计数

  // 1. 重映射节点 ID
  if (sg.nodes) {
    for (const node of sg.nodes) {
      const oldId = node.id;
      const newId = nextNodeId++;
      nodeIdMap.set(oldId, newId);
      node.id = newId;
    }
  }

  // 2. 重映射连线 ID
  if (sg.links) {
    for (const link of sg.links) {
      // 兼容数组格式和对象格式
      let oldLinkId, oldOriginId, oldTargetId;
      if (Array.isArray(link)) {
        oldLinkId = link[0];
        oldOriginId = link[1];
        oldTargetId = link[3];
      } else {
        oldLinkId = link.id;
        oldOriginId = link.origin_id;
        oldTargetId = link.target_id;
      }

      // 跳过虚拟节点 (-10 inputNode, -20 outputNode) 的重映射
      const newOriginId = oldOriginId === -10 ? -10 : (nodeIdMap.get(oldOriginId) || oldOriginId);
      const newTargetId = oldTargetId === -20 ? -20 : (nodeIdMap.get(oldTargetId) || oldTargetId);

      // 跳过悬空引用 (origin 或 target 不在映射中且不是虚拟节点)
      if (oldOriginId !== -10 && !nodeIdMap.has(oldOriginId)) continue;
      if (oldTargetId !== -20 && !nodeIdMap.has(oldTargetId)) continue;

      const newLinkId = nextLinkId++;
      linkIdMap.set(oldLinkId, newLinkId);

      if (Array.isArray(link)) {
        link[0] = newLinkId;
        link[1] = newOriginId;
        link[3] = newTargetId;
      } else {
        link.id = newLinkId;
        link.origin_id = newOriginId;
        link.target_id = newTargetId;
      }
    }
  }

  // 3. 更新节点的 inputs[].link 和 outputs[].links
  if (sg.nodes) {
    for (const node of sg.nodes) {
      if (node.inputs) {
        for (const inp of node.inputs) {
          if (inp.link != null) {
            inp.link = linkIdMap.get(inp.link) || null;
          }
        }
      }
      if (node.outputs) {
        for (const out of node.outputs) {
          if (out.links && Array.isArray(out.links)) {
            out.links = out.links
              .map(l => linkIdMap.get(l))
              .filter(l => l != null);
          }
        }
      }
    }
  }

  // 4. 更新子图 inputs[].linkIds 和 outputs[].linkIds
  if (sg.inputs) {
    for (const inp of sg.inputs) {
      if (inp.linkIds && Array.isArray(inp.linkIds)) {
        inp.linkIds = inp.linkIds
          .map(l => linkIdMap.get(l))
          .filter(l => l != null);
      }
      if (inp.link != null) {
        inp.link = linkIdMap.get(inp.link) || null;
      }
    }
  }
  if (sg.outputs) {
    for (const out of sg.outputs) {
      if (out.linkIds && Array.isArray(out.linkIds)) {
        out.linkIds = out.linkIds
          .map(l => linkIdMap.get(l))
          .filter(l => l != null);
      }
      if (out.links && Array.isArray(out.links)) {
        out.links = out.links
          .map(l => linkIdMap.get(l))
          .filter(l => l != null);
      }
    }
  }

  // 5. 更新 state
  if (sg.state) {
    sg.state.lastNodeId = nextNodeId - 1;
    sg.state.lastLinkId = nextLinkId - 1;
  }

  return { nodeIdMap, linkIdMap };
}

// ─── 子图保存 (用户自建) ───────────────────────────────────────────────

/**
 * 保存子图为新蓝图
 * @param {Object} sgDef 子图定义 { nodes, links, inputNode, outputNode, inputs, outputs }
 * @param {Object} meta { name, display_name, category }
 * @returns {Promise<Object>} { success, name, uuid, file }
 */
export async function saveSubgraph(sgDef, meta) {
  // 来源标记：调用方显式给 user / workflow 时写进定义的 __hda.source（缺省保持定义自带值）
  const wantSource = meta && (meta.source === 'user' || meta.source === 'workflow') ? meta.source : '';
  const defToSave = wantSource && sgDef && typeof sgDef === 'object'
    ? withBlueprintHdaMeta(sgDef as Record<string, unknown>, { ...readBlueprintHdaMeta(sgDef), source: wantSource })
    : sgDef;
  const resp = await fetch(`${REST_BASE}/api/subgraph/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      // 显式 id（如破坏性改版生成的新类型 id）必须传：后端按它落库，不然会被按名字重切一份 id
      ...((defToSave && typeof defToSave === 'object' && (defToSave as Record<string, unknown>).id) ? { id: (defToSave as Record<string, unknown>).id } : {}),
      name: meta.name,
      display_name: meta.display_name || meta.name,
      category: meta.category || '用户',
      subgraph: defToSave,
    }),
  });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  if (!data.success) throw new Error(data.error || '保存子图失败');

  // 新蓝图登记进 HDA 注册表（返回 id/名字优先，缺了用提交的定义回落）
  syncHdaTypeFromDef({
    ...(defToSave && typeof defToSave === 'object' ? defToSave : {}),
    id: data.id || data.uuid || (defToSave && defToSave.id) || meta?.name,
    name: data.name || (defToSave && defToSave.name) || meta?.name,
    display_name: data.display_name || meta?.display_name || meta?.name || (defToSave && defToSave.name),
  });

  // 刷新蓝图缓存
  await loadBlueprintDefs(true);
  return data;
}

/**
 * 把一份内容写回**已存在**的那份蓝图定义（「更新蓝图」那一步的唯一口）。
 * 刻意与 saveSubgraph 分开：save 是新建（后端会 mint id），sync 是指名写回 ——
 * 拿 save 去"更新"就会长出第二份同名蓝图，用户下次搜到两个而哪一个都是猜。
 * @param {string} idOrName 蓝图 id 或名字（后端两条都认，认不出就回 created:true）
 * @param {string} name 显示名
 * @param {Object} def 定义（inputs/outputs/nodes/links 那份，与实例子图同形）
 */
export async function syncBlueprint(idOrName, name, def) {
  const resp = await fetch(`${REST_BASE}/api/subgraph/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: idOrName, name: name || idOrName, definition: def }),
  });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  if (!data.success) throw new Error(data.error || '写回蓝图失败');
  // 写回后的定义同步进 HDA 注册表：引用方解析立刻拿新内容（版本只增不退）
  const writtenDef = { ...(def && typeof def === 'object' ? def : {}) };
  if (!writtenDef.id) writtenDef.id = data.id || data.uuid || idOrName;
  if (!writtenDef.name) writtenDef.name = name || idOrName;
  if (!writtenDef.display_name) writtenDef.display_name = name || writtenDef.name;
  syncHdaTypeFromDef(writtenDef);
  // 定义换过内容就必须让清单重取一次，否则这一页之外的那些页面下次载入仍用水合到的旧版
  await loadBlueprintDefs(true);
  return data;
}

/**
 * 删除子图蓝图
 * @param {string} name 蓝图名称
 * @returns {Promise<Object>} { success, name }
 */
export async function deleteSubgraph(name) {
  const resp = await fetch(`${REST_BASE}/api/subgraph/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const data = await resp.json();
  if (!data.success) throw new Error(data.error || '删除子图失败');

  // 刷新蓝图缓存
  await loadBlueprintDefs(true);
  // 注册表同步移除；仍被文档/实例引用则按删除保护保留并告警
  for (const t of listHdaTypes()) {
    if (t.name !== name && String((t.definition && t.definition.id) || '') !== name) continue;
    const r = deleteHdaType(t.id);
    if (!r.ok && r.reason === 'in-use') logger.warn('[BlueprintManager] 蓝图仍被引用，注册表保留:', t.id, r.owners);
  }
  return data;
}

// ─── 暴露调试 API ──────────────────────────────────────────────────────
if (typeof window !== 'undefined') {
  window.AlphaBlueprintManager = {
    loadBlueprintDefs,
    getBlueprintDef,
    getBlueprintNames,
    expandWorkflow,
    compactWorkflow,
    syncToBlueprints,
    remapSubgraphIds,
    saveSubgraph,
    deleteSubgraph,
    assetLibraryEntries,
    uninstallAssetLibraryEntry,
  };
}
