// @ts-nocheck
// flow/workflow-storage.ts — vue-flow 工作流 服务端持久化
// 读盘唯一真相源: localStorage 通道 (saveToLocal/loadFromLocal) 退役——
// 双端 (Electron file:// 与浏览器 origin) 各持一份 LS = 应用壳与网页不一致的根因。
// 图/布局/暂存/界面态 唯一持久化 = POST/GET /api/workflow/default?page= (服务端盘上
// data/workflows/<page>.json)，且仅由用户显式保存触发（无自动保存）。
// vue-flow 文档格式 (version=2 直存, 不再转 LiteGraph):
// {
// nodes: [{ id, type, position, data, selected, ... }],
// edges: [{ id, source, target, sourceHandle, targetHandle, ... }]
// }
// 旧 LiteGraph 文档 (有 links 无 edges) 加载时仍走 expandWorkflow + litegraphToVueFlow 兼容读。

import { litegraphToVueFlow } from './core-converter.ts';
import { loadNodeDefs, isBlueprintUuid, getNodeDef } from './node-registry.ts';
import { embedLayout, extractLayout } from './core-serializer.ts';
// ③: 分组形状归一与后端读回共用同一份判据（lib/node-groups.ts 是唯一实现）
import { normalizeWorkflowGroups } from './node-groups.ts';
// C3: 注释对象与分组并列随文档往返（同一份归一判据）
import { normalizeWorkflowComments } from './node-comments.ts';
// F03: 画布视口（缩放/平移）随 uiState 落盘
import { sanitizeCanvasViewport } from './layout-keep-f03.ts';
// ③: 旧中文类型 id → 现英文 id 的唯一映射（前后端与门禁共读 lib/node-type-names.ts）
import { migrateNodeType, migrateGraphEdges } from './node-type-names.ts';
// 「忽略」判据只有一处（引擎那边读的是同一个函数）—— 存盘读写各自再判一次真值形状，
// 就是「切了没反应、刷新还没了」那个假开关的两个病灶之一。
import { isNodeBypassed, isNodeMuted } from './node-bypass.ts';
// 出口标记判据只有一处：存盘/读回/运行都读这同一份，形状分叉就是「设了出口刷新就没了」
import { isDisplayFlag } from './node-display-flag.ts';
// 「这一枚组开关管哪一组」的判据（与导入器、那块板共读一份）—— 存盘/读回两侧都用它，别各写一遍形状
import { matchSpecOf } from '../node-packages/bridge/core/bridge-group-switch-match.ts';
// 容器（子图）落盘。代理节点是**为那块屏算出来的**，不是数据 —— 写进文档就成了
// 第二份接口真相（而且下次载入会在顶层长出两块没人接的「连入/连出」）。
import { stripInterfaceView } from './node-subgraph-interface.ts';
// 蓝图引用的内容住在定义里、不在文档里 —— 载图这一处水合上去、保存这一处剥回来，
// 两个方向都走 blueprint-ref 那一份判据（机器面 run-surface 共读同一个函数）。
import { hydrateBlueprintRefs, stripBlueprintHydration } from './node-blueprint-ref.ts';
// 身份折（唯一名 + 唯一 id）的画布侧接口，判据本体在 lib/node-identity.ts
import { foldCanvasIdentity } from './node-graph-identity.ts';
import { expandWorkflow, loadBlueprintDefs, blueprintDefsError } from './node-blueprint-manager.ts';
import { logger } from './core-logger.ts';
import { useUiStore } from './ui-store.ts';

// S 批：REST 一律绝对地址（避免依赖 dev proxy，脱离 dev 时相对地址打 :5173 达 8787 后端失败）
import { getHttpBase } from './core-connection-config.ts';
const REST_BASE = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase();

/**
 * 当前工作流桶键（= tab 的 type）。真相源 = use-workflow-tabs 写入的 window.__NODE_PAGE；
 * 缺省 'chat' 为单页/启动前的兜底。stream-01 P4: 原先各处内联重复三元式（本文件两处 +
 * 画布运行 sessionId 需要同一口径），收成本函数唯一出口。
 */
export function currentPageKey(): string {
  return (typeof window !== 'undefined' && window.__NODE_PAGE) || 'chat'
}

// 死键区 alpha_vueflow_workflows（多工作流列表旧缓存）已删——
// save/loadWorkflowList 全库零调用者，列表真相源早已是 /api/workflow/list
// alpha_vueflow_workflow (LS 图缓存) 一并退役，启动链负责清除残留。


/**
 * 保存到服务端 (POST /api/workflow/default)
 *
 * v2: 直接存 vue-flow 格式 (version=2), 不再转 LiteGraph
 *   - nodes/edges 用 serializeNodes/serializeEdges 序列化
 *   - 蓝图容器节点 (type 是 UUID) 收集为 definitions.subgraphs 引用条目
 *   - 服务端自动压缩 definitions.subgraphs (只保留 id/name/version)
 *
 * @param {Array} nodes vue-flow nodes
 * @param {Array} edges vue-flow edges
 * @param {string} name 工作流名称
 * @returns {Promise<boolean>}
 */
export async function saveToServer(nodes, edges, name = '', layout = null, appLayout: unknown = undefined, groups: unknown = undefined, comments: unknown = undefined) {
  // 两次都带同一 baseVersion, 后到者被自己的服务端版本判 409 (实测「保存了却没存上」)。
  // 保存串行化: 后一个等前一个落定 (本地基线已随之更新) 再上送。
  const prev = _saveTail.catch(() => null);
  let release!: () => void;
  _saveTail = new Promise<void>((r) => { release = r; });
  await prev;
  try {
    return await doSaveToServer(nodes, edges, name, layout, appLayout, groups, comments);
  } finally {
    release();
  }
}

async function doSaveToServer(nodes, edges, name, layout, appLayout, groups, comments) {
  let echoPage = ''
  try {
    // vue-flow 格式直存 (version=2)
    const workflow = {
      version: 2,
      // 没给标题就**不上送这一格**（服务端 `if (w.name)` 才改）：一个函数不该替调用方表态标题，
      // 与下面 appLayout 那条「原默认 null 把服务端刷成 null」是同一族修法。
      // ⚠ 但这一改动**不是**任务 #19 的修复：2026-10-09 实测（把默认值去掉、重 build dist、界面 Ctrl+S 往返）
      // 标题仍然被刷成「默认工作流」⇒ 传进来的 `name` 本身就是那个默认名，源头在更上层
      // （`use-workflow-persistence.ts:168` 传的是 store 里的名字）。#19 仍待修，别把这条当已修。
      ...(name ? { name } : {}),
      savedAt: new Date().toISOString(),
      // 写侧也折一次（与上面 loadFromServer 读侧那一步成对，同一份判据、同一条声明序 ⇒ 同一个结果）：
      // 只在读侧兜的话，盘上永远停在同名那一版，而「直接读文档对账」的那几把锁每次都被绊红
      // （给类型名迁移写过的同一条理由，落在这一格上是：旧界面内存里是折之前的图，
      // 每次自动保存都把旧名原样写回盘上）。
      nodes: serializeNodes(foldCanvasIdentity(nodes).nodes),
      edges: serializeEdges(edges),
      // PM 四次驳回: 应用形态瓦片布局快照随工作流持久化
      // 八报审计根因①: 原默认 null → 右键保存/自愈 4 参调用把服务端 appLayout
      // 恒刷成 null (盘上实况: 全桶 null = 新开窗口必走默认布局)。
      // 现在 缺省=字段缺席(服务端保留), 显式传 null=有意清空(重置链路语义不变)。
      ...(appLayout !== undefined ? { appLayout: appLayout ?? null } : {}),
      // ③: 分组走同一条口径 —— 不掌握分组的那条保存路（tab 侧的一次性抢救）
      // 传 undefined = 字段缺席、服务端保留，而不是把别人框好的组刷成空。
      // 显式传 [] 才是「这一张图确实一个组都没有了」（用户把组全拆了又保存）。
      ...(groups !== undefined ? { groups: normalizeWorkflowGroups(groups) } : {}),
      // C3: 注释走与 groups 同一口径 —— undefined = 字段缺席（服务端保留），显式 [] = 这张图确实没注释了
      ...(comments !== undefined ? { comments: normalizeWorkflowComments(comments) } : {}),
    };
    // 暂存区/界面态从 ui-store 现值取 (显式保存时刻的画布上下文)
    try {
      const ui = useUiStore();
      workflow.stashed = Array.isArray(ui.stashedNodes) ? [...ui.stashedNodes] : null;
      workflow.uiState = { mode: ui.mode, subState: ui.subState ?? null, viewport: sanitizeCanvasViewport(ui.canvasViewport) };
    } catch (e) { logger.warn('WorkflowStorage', 'ui-store 快照取用失败 (不阻塞保存):', e); }
    const withLayout = embedLayout(workflow, layout);
    // 收集蓝图容器节点引用 (保留 definitions.subgraphs 供蓝图展开)
    const subgraphs = [];
    const seenIds = new Set();
    for (const n of nodes) {
      if (isBlueprintUuid(n.type) && n.data?.blueprintId) {
        if (!seenIds.has(n.data.blueprintId)) {
          subgraphs.push({
            id: n.data.blueprintId,
            name: n.data.blueprintName || '',
            version: 1,
          });
          seenIds.add(n.data.blueprintId);
        }
      }
    }
    if (subgraphs.length > 0) {
      workflow.definitions = { subgraphs };
    }
    const page = currentPageKey()
    // 标记本窗保存回声窗口（见 isLocalSaveEcho 注释）；成败都关窗，成功后留 3s 抑制期
    echoPage = page
    _saveEcho.set(page, { inflight: true, at: _saveEcho.get(page)?.at ?? 0 })
    // ui 四轮乐观锁: 带加载时的服务端版本, 版本不一致服务端 409 拒绝 (防旧窗口覆盖新数据)
    // 版本按 page 分桶记录 —— 原模块单例在切 tab 后仍携带上一桶的
    // baseVersion, 对新桶要么误 409 要么漏检。
    // ui 八报: 本桶无基线 (未经 loadFromServer, 如调试 API 直接保存) → 先拉一次版本,
    // 而不是让服务端以「保存缺少版本号」恒拒 (那条死路用户侧表现为「按保存必失败」)。
    let baseVersion = _serverVersions.get(page);
    if (baseVersion == null) baseVersion = await refreshServerVersion(page);
    if (baseVersion != null) withLayout.baseVersion = baseVersion;

    const postSave = () => fetch(`${REST_BASE}/api/workflow/default?page=` + encodeURIComponent(page), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withLayout),
    });
    let resp = await postSave();
    let rebased: { from: number | null; to: number; reason: string } | null = null;
    if (resp.status === 409) {
      // 乐观锁拒绝。原策略 = 不覆盖 + 提示「请刷新页面同步后再保存」—— 但本项目常态是
      // Electron 壳与浏览器同开、两扇窗共用同一桶, 实测刷新后仍 409 (另一扇窗又存了一次),
      // 本窗画布上的定稿 → 拉服务端最新版本重设本桶基线, 带新版本重试一次。
      const firstReason = await readRejectReason(resp);
      const latest = await refreshServerVersion(page);
      if (latest != null) {
        logger.warn('WorkflowStorage', `保存遇 409, 自动同步服务端版本 ${baseVersion ?? '?'} → ${latest} 后重试 (原拒绝: ${firstReason})`);
        withLayout.baseVersion = latest;
        resp = await postSave();
        if (resp.ok) rebased = { from: baseVersion ?? null, to: latest, reason: firstReason };
      } else {
        logger.warn('WorkflowStorage', '保存遇 409 且拉不到服务端最新版本, 保持拒绝:', firstReason);
      }
    }
    if (resp.status === 409) {
      // 重试仍被拒 (并发写入方在两次上送之间又保存了) → 不覆盖, 冒泡给应用层做可见反馈
      const reason = await readRejectReason(resp);
      console.warn('[WorkflowStorage] 保存被乐观锁拒绝 (自动同步重试后仍失败):', reason);
      logger.warn('WorkflowStorage', '保存被拒 (409): 服务端已被其他窗口修改, 本次未覆盖。', reason);
      // 冒泡给应用层做可见反馈 (原仅 console, 用户观感「保存了却没存上」)
      if (typeof window !== 'undefined') {
        try { window.dispatchEvent(new CustomEvent('alpha-workflow-save-rejected', { detail: { reason, page } })); } catch (e) { /* noop */ }
      }
      return false;
    }
    if (!resp.ok) {
      const err = await resp.text();
      console.warn('[WorkflowStorage] 服务端保存失败:', err);
      return false;
    }
    // 成功 → 服务端版本已递增, 同步本地记录
    let newVersion = null;
    try { newVersion = (await resp.json())?.version ?? null; } catch (e) { logger.warn('WorkflowStorage', '读取服务端版本号失败, 本地版本未同步:', e); }
    if (newVersion != null) _serverVersions.set(page, newVersion);
    logger.info('WorkflowStorage', '已保存到服务端 (vue-flow):', name,
      '节点:', workflow.nodes.length,
      '蓝图引用:', subgraphs.length,
      'version:', newVersion ?? '?');
    // 显式保存收口: 冒泡成功事件 → 顶栏 tab 消 `*` 并重建干净基线
    // (use-workflow-tabs 监听; 与 409 的 alpha-workflow-save-rejected 成对)
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('alpha-workflow-saved', { detail: { page, name } }));
        // 自动同步版本后覆盖了他窗更新 → 显式告知 (不静默吞掉别人的那一版)
        if (rebased) {
          window.dispatchEvent(new CustomEvent('alpha-workflow-save-rebased', {
            detail: { page, name, ...rebased, newVersion },
          }));
        }
      } catch (e) { /* noop */ }
    }
    return true;
  } catch (e) {
    console.warn('[WorkflowStorage] 服务端保存异常:', e);
    return false;
  } finally {
    const entry = _saveEcho.get(echoPage)
    if (entry) { entry.inflight = false; entry.at = Date.now() }
  }
}

// 它本质是「布局自动保存」，与显式保存纪律冲突 (且双端 LS/轮询互见造成不一致)。
// 布局现随图数据一并显式保存 (saveToServer 的 appLayout 形参)。服务端该端点保留兼容。

// ui 四轮乐观锁 + S2: 按 page 分桶记录各服务端工作流版本。
// 保存时带对应桶的 baseVersion 上送, 版本不一致服务端 409 拒绝 (防多窗口旧图覆盖新图)。
const _serverVersions = new Map<string, number>();

// 「自己这一笔保存的回声」窗口：后端保存成功后会向所有窗广播 workflow_doc_changed
// （by='人（画布保存）'），本窗也会收到。脏标记要到 HTTP 响应回来才清，广播先到就会被
// 当成"别人改了你的图"而弹 8s 警告 —— 实测按一次 Ctrl+S 必弹。这里记录本窗保存的在途/
// 刚成功状态，供 App 跳过自己这笔回声；真正他窗写入要么在保存前（409 自愈/拒绝）、
// 要么在 3s 窗口外，仍然会提醒。
const SAVE_ECHO_WINDOW_MS = 3000
const _saveEcho = new Map<string, { inflight: boolean; at: number }>()
/** 纯判据：这条回声记录是否仍应抑制（在途，或成功后 3s 内）。抽出来给回归测试用，行为不变。 */
export function isWithinSaveEchoWindow(s: { inflight?: boolean; at?: number } | undefined, now = Date.now()): boolean {
  if (!s) return false
  return !!s.inflight || now - (s.at ?? 0) < SAVE_ECHO_WINDOW_MS
}
export function isLocalSaveEcho(page: string, now = Date.now()): boolean {
  return isWithinSaveEchoWindow(_saveEcho.get(String(page || '')), now)
}

// ui 八报: 保存串行队列尾 (见 saveToServer 包装)
let _saveTail: Promise<void> = Promise.resolve();

async function readRejectReason(resp: Response): Promise<string> {
  try { return (await resp.json())?.reason || ''; } catch (e) {
    logger.warn('WorkflowStorage', '读取 409 拒绝原因失败 (resp.json 解析异常):', e);
    return '';
  }
}

/**
 * 拉取服务端当前桶版本并写回本地基线 (乐观锁自愈通道)。
 * 失败/无版本返回 null —— 调用侧据此保持原行为, 不伪造基线。
 */
export async function refreshServerVersion(page = currentPageKey()): Promise<number | null> {
  try {
    const resp = await fetch(`${REST_BASE}/api/workflow/default?page=` + encodeURIComponent(page));
    if (!resp.ok) return null;
    const data = await resp.json();
    const v = Number(data?.workflow?.version);
    if (!Number.isFinite(v)) return null;
    _serverVersions.set(page, v);
    return v;
  } catch (e) {
    logger.warn('WorkflowStorage', '拉取服务端工作流版本失败:', e);
    return null;
  }
}

/**
 * 从服务端加载 (GET /api/workflow/default)
 *
 * v2: 格式检测分流
 *   - vue-flow 格式 (有 edges 数组): 直接反序列化
 *   - LiteGraph 格式 (有 links 数组): 走老路径 expandWorkflow + litegraphToVueFlow
 *
 * @returns {Promise<Object|null>} { name, nodes, edges, version } 或 null
 */
export async function loadFromServer() {
  try {
    const page = currentPageKey()
    const resp = await fetch(`${REST_BASE}/api/workflow/default?page=` + encodeURIComponent(page));
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data.success) return null;
    const workflow = data.workflow;
    if (!workflow || !Array.isArray(workflow.nodes)) return null;

    // 格式检测: 有 edges 数组 = vue-flow (version=2); 有 links = LiteGraph (旧格式)
    const isVueFlow = Array.isArray(workflow.edges);

    if (isVueFlow) {
      // vue-flow 格式: 直接反序列化
      logger.info('WorkflowStorage', '已从服务端加载 (vue-flow):',
        workflow.nodes.length, '节点');
      // ui 四轮乐观锁 + S2: 版本按桶记录, 保存时以同桶 baseVersion 上送
      _serverVersions.set(page, workflow.version ?? null);
      // 文档里的蓝图引用只有 blueprintId，内容要在上屏之前从定义那一份水合上来。
      // 清单读不到时**不**当成「一张蓝图都没有」：引用节点会带着 bpDefsFailed 说话，
      // 因为「后端没答上」与「这份蓝图不存在」的下一步动作相反（前者重试/查后端，后者重存蓝图）。
      const loadedNodes = deserializeNodes(workflow.nodes);
      const bpDefs = await loadBlueprintDefs().then((r) => r.defs || {}).catch(() => ({}));
      let viewNodes = hydrateBlueprintRefs(loadedNodes, bpDefs);
      // 身份折（用户 2026-11-04：画布上每个名词都要唯一、每颗都要独立 id）：
      // 存量图里那批同名的（实测 17 张图 219 颗里 42 颗同名 = 大多是没写过 `data.title` 的
      // comfy 节点，屏上念的是定义名）在上屏之前按声明序补齐尾号；**空 id 的补号**。
      // 折在 hydrate 之后、deserializeEdges 之前 —— 边是按节点 id 认端点的。
      const folded = foldCanvasIdentity(viewNodes);
      if (folded.changed) {
        viewNodes = folded.nodes;
        logger.info('WorkflowStorage', '身份折：补尾号', folded.renamedTitles.length,
          '个 · 补空 id', folded.renamedIds.length, '个（判据幂等，下一次读零改动）');
      }
      // 写回盘上 —— 那不是"修好了一张图"，是把一张图改坏了还没人说。要重编由人裁。
      if (folded.idConflicts.length) {
        logger.warn('WorkflowStorage', '这张图有', folded.idConflicts.length,
          '个节点 id 撞号（未改动，边仍按原文归属）：', folded.idConflicts.slice(0, 5).join(', '));
      }
      if (blueprintDefsError()) {
        for (const n of viewNodes) {
          if (n && n.data && n.data.bpMissing) n.data.bpDefsFailed = blueprintDefsError();
        }
      }
      return {
        name: workflow.name || '服务端工作流',
        nodes: viewNodes,
        edges: deserializeEdges(workflow.edges, viewNodes),
        layout: extractLayout(workflow),
        appLayout: workflow.appLayout || null,
        layoutRev: Number(workflow.layoutRev) || 0,
        // 暂存区/界面态/保存时间随服务端文档往返
        stashed: Array.isArray(workflow.stashed) ? workflow.stashed : null,
        uiState: workflow.uiState && typeof workflow.uiState === 'object' ? workflow.uiState : null,
        // ③: 分组随图往返（服务端已归一；不是数组就是「这张图没有组」，回落空表）
        groups: Array.isArray(workflow.groups) ? workflow.groups : null,
        // C3: 注释随图往返（同上口径）
        comments: Array.isArray(workflow.comments) ? workflow.comments : null,
        savedAt: workflow.savedAt || null,
        hasDoc: workflow.hasDoc === true,
        version: workflow.version ?? null,
      };
    }

    // LiteGraph 格式: 走老路径 (expandWorkflow + litegraphToVueFlow)
    await loadNodeDefs();  // 确保节点定义就绪 (litegraphToVueFlow 依赖)
    const expanded = await expandWorkflow(workflow);
    // 蓝图清单递进去：文件自带的子图正文与库里同一份形状对上时，壳对回库里那一份
    const { defs } = await loadBlueprintDefs();
    const result = litegraphToVueFlow(expanded, undefined, defs);
    logger.info('WorkflowStorage', '已从服务端加载 (LiteGraph → vue-flow):',
      result.nodes?.length || 0, '节点');
    return {
      name: result.meta?.name || workflow.name || '服务端工作流',
      nodes: result.nodes,
      edges: result.edges,
    };
  } catch (e) {
    console.warn('[WorkflowStorage] 服务端加载异常:', e);
    return null;
  }
}

// ─── 序列化辅助 ──────────────────────────────────────

/**
 * 序列化节点 (只保留必要字段, 避免 Vue 代理对象)
 * R3: 保留蓝图容器节点字段 (blueprintId/blueprintName/locked/inputs/outputs)
 * 修复: 保存 width/height/color (用户手动调整的尺寸和颜色), 缺失会导致 reload 后丢失
 */
/**
 * 容器（实例子图）落盘前的归一 —— 唯一一份，读写两条路都从这里过。
 *
 * 三条判据，各挡一种真事故：
 *  ① 派生件不许进文档：下钻视图里那两块「连入 / 连出」是为那块屏算出来的，
 *     写进去下次载入会在**顶层**长出两块没人接的节点（第二份接口真相）。
 *  ② `links` 是内容段连线的真源；旧文档里那份 `edges` 别名一并收拢成一个键，
 *     不然「读 links 写 edges」会让下一次保存把内部连线整袋丢掉。
 *  ③ 形状不对 ⇒ 交回 null（= 这一格不写），并出一行声。
 *     拿 `{}` 冒充一份坏掉的子图 = 把「这份数据读不出」说成「这个容器是空的」，
 *     而这两件事的下一步动作相反（本仓那句「没查过」与「查过是空」同族）。
 */
/**
 * HDA 定义升级：容器实例读盘时把定义里**新声明**的接口口并进实例子图（只补缺，不改已有口）。
 * 判据只认注册表 def.subgraph.inputs/outputs（声明口）；普通容器没有定义模板 ⇒ 一字不动。
 * 没有这一步，包升级给 HDA 加了输入口（如 canonical 主对话的 SESSION），存量实例永远看不到那口，
 * 新数据流（会话列表选中 id → dsh.chat 取数）就接不进老图。
 */
export function syncDeclaredSubgraphPorts(sg, source) {
  let def = null
  if (source && typeof source === 'object') def = source
  else { try { def = getNodeDef(String(source || '')) } catch { def = null } }
  const tpl = def && def.subgraph
  if (!sg || !tpl || typeof tpl !== 'object') return sg
  for (const dir of ['inputs', 'outputs']) {
    const decl = Array.isArray(tpl[dir]) ? tpl[dir] : []
    if (!decl.length) continue
    const own = Array.isArray(sg[dir]) ? sg[dir] : []
    const have = new Set(own.map((p) => String(p?.id ?? p?.name ?? '').trim()))
    const added = []
    for (const p of decl) {
      if (!p || typeof p !== 'object') continue
      const id = String(p.id ?? p.name ?? '').trim()
      if (!id || have.has(id)) continue
      added.push(JSON.parse(JSON.stringify(p)))
      have.add(id)
    }
    if (added.length) sg[dir] = [...added, ...own]
  }
  return sg
}

function normalizeSubgraphForSave(sg, nodeId) {
  if (!sg || typeof sg !== 'object' || Array.isArray(sg)) return null;
  const rawNodes = Array.isArray(sg.nodes) ? sg.nodes : null;
  const rawLinks = Array.isArray(sg.links) ? sg.links : (Array.isArray(sg.edges) ? sg.edges : null);
  if (!rawNodes || !rawLinks || !Array.isArray(sg.inputs) || !Array.isArray(sg.outputs)) {
    logger.warn('WorkflowStorage', `容器 ${nodeId} 的 data.subgraph 形状不对（要 nodes/links/inputs/outputs 四个数组），这一格不写盘`);
    return null;
  }
  const content = stripInterfaceView(rawNodes, rawLinks);
  const out = {
    name: typeof sg.name === 'string' ? sg.name : undefined,
    version: Number.isFinite(sg.version) ? sg.version : 1,
    inputs: sg.inputs.map((i) => ({ ...i })),
    outputs: sg.outputs.map((o) => ({ ...o })),
    nodes: content.nodes,
    links: content.edges,
    // 「存上了但打开是空的」，框不带上就是「在里面打了组、存盘重进，框没了」。
    // 归一仍走页面那一份判据（坏条目跳过、重名去重），不在这里再写一遍形状。
    groups: normalizeWorkflowGroups(sg.groups),
    comments: normalizeWorkflowComments(sg.comments),
  };
  if (typeof sg.id === 'string' && sg.id) out.id = sg.id;
  return out;
}

export function serializeNodes(nodes) {
  // 蓝图引用在**上屏时**才被水合出定义的内容（hydrateBlueprintRefs），存盘必须剥回去 ——
  // 留着就是「每页各存一份定义」，改了别处不跟着变，正好是他这句「像 Houdini 的 HDA」的反面。
  // 剥这件事写在存盘形状的唯一口里，而不是散在四条保存路径上（右键保存 / 另存 / 导出 / 自愈）。
  nodes = stripBlueprintHydration(nodes);
  return nodes.map(n => {
    const d = n.data || {};
    const out = {
      id: n.id,
      type: n.type,
      position: { x: n.position?.x || 0, y: n.position?.y || 0 },
      data: {
        nodeType: d.nodeType || n.type,
        title: d.title,
        widgetValues: d.widgetValues ? { ...d.widgetValues } : {},
        status: d.status || 'idle',
        progress: d.progress || null,
        collapsed: !!d.collapsed,
      },
      selected: !!n.selected,
    };
    // 旧文档里遗留的 form 字段读取方为零（isComposeNode 已删），惰性无害，不必迁移剥除。
    // 保存用户手动调整的尺寸 (useNodeResize 写入 data.width/height)
    if (d.width !== undefined && d.width > 0) out.data.width = d.width;
    if (d.height !== undefined && d.height > 0) out.data.height = d.height;
    // 「这个尺寸是用户真拖出来的」那一维必须跟着存 —— 不存的话刷新后回到 ui-52 的下限档，
    // 他拖好的尺寸又缩回去（等于治了一遍没治完）。只认 true：没拖过的节点不写这个键，
    // 存量文档形状一字不变（与上面 data.bypass 同一条口径）。
    if (d.sized === true) out.data.sized = true;
    // 双击最大化的恢复锚点 (再次双击还原用; 恢复后即清除)
    if (d.preMaxRect) out.data.preMaxRect = d.preMaxRect;
    // 保存用户自定义颜色 (NodeTitleBar 颜色标记, type-encoding 类型色覆盖)
    if (d.color) out.data.color = d.color;
    // H6 V9: 背景色/形状/实例参数界面 + 规范身份标记随文档往返（白名单缺一格 = 升级后的
    // 老图一保存就丢预设「工作流/旧执行兼容」—— 升级写回与画布保存必须是同一份真相）
    if (d.bgColor) out.data.bgColor = d.bgColor;
    if (d.backgroundColor) out.data.backgroundColor = d.backgroundColor;
    if (d.iconColor) out.data.iconColor = d.iconColor;
    if (typeof d.shape === 'string' && d.shape) out.data.shape = d.shape;
    if (d.parmInterface && typeof d.parmInterface === 'object') out.data.parmInterface = JSON.parse(JSON.stringify(d.parmInterface));
    for (const k of ['h6LegacyAlias', 'h6Canonical', 'h6PresetId']) {
      if (typeof d[k] === 'string' && d[k]) out.data[k] = d[k];
    }
    // M4-c：纯展示 HDA 容器（面板只读输入口渲染，自身不 cook）开关必须落盘：
    // 白名单缺这一格，刷新后看板又回退旧别名执行器（重复读盘 + 假报错，性能回退）。
    if (d.h6BoardOnly === true) out.data.h6BoardOnly = true;
    // DIY 板源选择：canonical 升级节点可显式插回 h6LegacyAlias 对应的包自带板（如三视图 1:1 板）
    if (d.h6BoardSource === 'legacy') out.data.h6BoardSource = 'legacy';
    if (d.h6UpgradeVersion !== undefined && d.h6UpgradeVersion !== null) out.data.h6UpgradeVersion = d.h6UpgradeVersion;
    // T6/T8：循环协议声明（`loopProtocol: 'decision'`）是节点「我是环的一部分」的结构判据，也是
    // 受控执行进程识别决策循环节点的唯一依据（worker 不载节点定义表）。读写两侧白名单漏掉它 ⇒
    // 存盘/载回后决策循环退化成普通容器子图（只跑 1 轮、不走判停/中断/预算协议）。
    if (typeof d.loopProtocol === 'string' && d.loopProtocol) out.data.loopProtocol = d.loopProtocol;
    // M4-a：资产版本（`assetVersion`）记的是「这张图当年用的是哪一版资产」；与 loopProtocol 同理是身份信息：漏掉它，资产升版后旧图就再也认不出自己原本的版本。
    if (typeof d.assetVersion === 'string' && d.assetVersion) out.data.assetVersion = d.assetVersion;
    // M4-b/M4-d：变体来源随图走，刷新后属性栏仍显示当前预设。
    if (typeof d.variantId === 'string' && d.variantId) out.data.variantId = d.variantId;
    // 外观描述符必须落盘：白名单是逐键制，没这一格 = 「屏上改了、保存即丢」。
    // 读侧（patchNodeData / update-node-meta）已认 data 顶层 blockAppearance，写侧同闸放行；
    // 描述符是嵌套对象，JSON 深拷贝斩断与画布现值的引用共享（与 parmInterface 同口径）。
    if (d.blockAppearance && typeof d.blockAppearance === 'object') out.data.blockAppearance = JSON.parse(JSON.stringify(d.blockAppearance));
    if (d.diyAppearance && typeof d.diyAppearance === 'object') out.data.diyAppearance = JSON.parse(JSON.stringify(d.diyAppearance));
    // 「忽略」必须落盘：白名单没这一项时，用户在画布上忽略掉的那颗一刷新就回来了，
    // 而引擎读的是同一份 data.bypass ⇒ 不落盘 = 这个开关只管当前这一次运行。
    // 只在真被忽略时写这个键（没忽略不写 false），存量文档形状不变。
    if (isNodeBypassed(n)) out.data.bypass = true;
    // 静音那一维也必须落盘：读侧是白名单制，没列进来就是「存不下」——
    // 症状是别人那张图里静音的三颗，我们导进来一保存就全部活过来，
    // 于是「两张图行为不一样」在导入之后又被持久化制造出来一遍（修的是导入那一半）。
    if (isNodeMuted(n)) out.data.muted = true;
    // 出口标记必须落盘：白名单没这一项时，用户设的出口一刷新就没了，「跑图停在这颗」变回全图跑
    if (isDisplayFlag(n)) out.data.display = true;
    // 组开关那条「管哪一组」必须落盘：这一格是**白名单制**，没列进来的键刷新就没了，
    // 症状不是报错而是「导进来的四枚各管一组，刷新后四枚都管全部」——屏上改了、文档里没留。
    const gsSave = matchSpecOf(d.groupSwitch ?? d.properties);
    if (gsSave) out.data.groupSwitch = gsSave;
    // 蓝图容器节点字段 (仅蓝图节点有这些字段)
    if (d.blueprintId) {
      out.data.blueprintId = d.blueprintId;
      out.data.blueprintName = d.blueprintName;
      out.data.locked = d.locked !== false;
      out.data.inputs = Array.isArray(d.inputs) ? d.inputs.map(i => ({ ...i })) : [];
      out.data.outputs = Array.isArray(d.outputs) ? d.outputs.map(o => ({ ...o })) : [];
      // 票 07：版本、面板定义与旧版快照随图走，换机器打开不依赖原图那一份缓存。
      if (d.bpVersion != null) out.data.bpVersion = d.bpVersion;
      if (d.bpParams && typeof d.bpParams === 'object') out.data.bpParams = JSON.parse(JSON.stringify(d.bpParams));
      if (d.bpDefaults && typeof d.bpDefaults === 'object') out.data.bpDefaults = JSON.parse(JSON.stringify(d.bpDefaults));
      if (d.bpPinned && typeof d.bpPinned === 'object') out.data.bpPinned = JSON.parse(JSON.stringify(d.bpPinned));
      if (d.bpUpgrade && typeof d.bpUpgrade === 'object') out.data.bpUpgrade = JSON.parse(JSON.stringify(d.bpUpgrade));
      if (d.bpRolledBack === true) out.data.bpRolledBack = true;
      if (typeof d.bpAssetVersion === 'string' && d.bpAssetVersion) out.data.bpAssetVersion = d.bpAssetVersion;
      if (typeof d.bpNamespace === 'string' && d.bpNamespace) out.data.bpNamespace = d.bpNamespace;
      if (typeof d.bpVariantAssetVersion === 'string' && d.bpVariantAssetVersion) out.data.bpVariantAssetVersion = d.bpVariantAssetVersion;
      if (Array.isArray(d.bpHistory)) out.data.bpHistory = JSON.parse(JSON.stringify(d.bpHistory));
    }
    // 实例子图（容器节点的全部内容段 + 接口段）必须落盘。
    // 时把 `data.subgraph` 整袋丢掉：画布上那颗壳还在、里面那些节点刷新后没了。
    // 与上面 `data.bypass`、的 `standalone` 是同一条病：界面上存在 ≠ 文档里有，
    // 而用户按的是同一个「保存」。
    // 只在真有子图时写（没容器不写 null）⇒ 存量文档形状一字不变。
    if (d.subgraph && typeof d.subgraph === 'object' && !Array.isArray(d.subgraph)) {
      const sg = normalizeSubgraphForSave(d.subgraph, n.id);
      if (sg) {
        out.data.subgraph = sg;
        // 壳上的把手清单 = 接口段的同一份数据（读回时两处都要有，缺一处容器就长不出端口）。
        out.data.inputs = sg.inputs.map((i) => ({ ...i }));
        out.data.outputs = sg.outputs.map((o) => ({ ...o }));
        if (d.label) out.data.label = d.label;
        if (d.blueprintName) out.data.blueprintName = d.blueprintName;
        out.data.locked = d.locked !== false;
      }
    }
    // 参数节点 widget 元信息
    if (d.widgetMeta) out.data.widgetMeta = d.widgetMeta;
    return out;
  });
}

// ─── N7.1: 面板节点类型迁移（旧名 → 前端能力包唯一定义源类型）──────────
// 后端 4 面板节点已改名 data-profile/data-memory/data-skill/data-automation，
// 前端能力包（'简介' 等中文 type）成为板块节点唯一定义源。存量蓝图加载时把
// 旧后端中文名一次性归一为前端能力包中文 type（node.type 与 node.data.nodeType
// 两处同步），保证画布/应用/使用三态消费恢复。
const LEGACY_BOARD_PANEL_MAP = {
  '简介': '简介',
  '记忆面板': '记忆面板',
  '技能面板': '技能面板',
  '自动化配置': '自动化配置',
};

/**
 * 迁移旧版面板节点类型（防同一节点 type 与 nodeType 读取歧义）。
 * @param {string|null} type
 * @param {string|null} nodeType
 * @returns {{type: string|null, nodeType: string|null}}
 */
export function migrateLegacyPanelNode(type, nodeType) {
  // ③: 中文类型 id → 英文 id 的迁移**接在这同一条通道上**，不另造第二份读侧机制 ——
  // 本函数已经是「盘上旧 type / data.nodeType 进画布前的唯一归一点」，再造一处就是
  // 两个地方都会漂（§0 硬规则 2）。查不到就原样返回，由注册表去报「未注册类型」。
  const t0 = migrateNodeType(type);
  const n0 = migrateNodeType(nodeType);
  return {
    type: LEGACY_BOARD_PANEL_MAP[t0] ?? t0,
    nodeType: LEGACY_BOARD_PANEL_MAP[n0] ?? n0,
  };
}

/**
 * 反序列化节点 (恢复响应式 widgetValues)
 * R3: 恢复蓝图容器节点字段
 * 修复: 恢复 width/height/color, 让 reload 后保持用户调整的状态
 * N7.1: 加载时对旧版面板节点类型做一次性迁移归一 (node.type + node.data.nodeType)
 */
export function deserializeNodes(nodes) {
  return nodes.map(n => {
    const d = n.data || {};
    const { type, nodeType } = migrateLegacyPanelNode(n.type, d.nodeType || n.type);
    // ui 九报 (2026-09-24「保存了却没存上」第二半): 旧契约把盘上取值挪进
    // _savedWidgetValues, 等 legacy 节点组件 setup 时合并 —— 但入包节点 (Board) 没有那段
    // setup, 且 NodeEditorShell 的 flow→ui 回写会把 widgetValues 的 null 洗成 {} (setup 的
    // `if (!widgetValues)` 从此不成立)。实况 = 值已写进 data/workflows/*.json, 刷新后
    // 画布/执行链读到的全是空 (实测 LLM调用 的 provider/model)。
    // 现: 盘上取值直接落位 widgetValues (所有读取方同源可见), _savedWidgetValues 仍带上,
    // 只作为 legacy setup「补齐后加入的 widget 默认值」的依据。
    const savedWv = (d.widgetValues && typeof d.widgetValues === 'object') ? { ...d.widgetValues } : null;
    const out = {
      id: n.id,
      type,
      position: { x: n.position?.x || 0, y: n.position?.y || 0 },
      data: {
        nodeType,
        title: d.title,
        widgetValues: savedWv,
        ...(savedWv ? { _savedWidgetValues: savedWv } : {}),
        status: d.status || 'idle',
        progress: d.progress || null,
        collapsed: !!d.collapsed,
      },
      selected: false,
    };
    // 恢复尺寸 (useNodeResize 会读取 data.width/height 作为初始尺寸)
    if (d.width !== undefined && d.width > 0) out.data.width = d.width;
    if (d.height !== undefined && d.height > 0) out.data.height = d.height;
    // 恢复「用户真拖过」那一维 —— 判据与存盘侧同一个（只认 true），两边不一致就是
    // 「存得下、读不回」，那是 为 bypass 记过的同一族
    if (d.sized === true) out.data.sized = true;
    // 恢复用户自定义颜色
    if (d.color) out.data.color = d.color;
    // H6 V9: 与存盘侧同一份外观/H6 身份字段往返（存得下、读不回 = 升级后的老图下次保存漂成默认预设）
    if (d.bgColor) out.data.bgColor = d.bgColor;
    if (d.backgroundColor) out.data.backgroundColor = d.backgroundColor;
    if (d.iconColor) out.data.iconColor = d.iconColor;
    if (typeof d.shape === 'string' && d.shape) out.data.shape = d.shape;
    if (d.parmInterface && typeof d.parmInterface === 'object') out.data.parmInterface = JSON.parse(JSON.stringify(d.parmInterface));
    for (const k of ['h6LegacyAlias', 'h6Canonical', 'h6PresetId']) {
      if (typeof d[k] === 'string' && d[k]) out.data[k] = d[k];
    }
    // M4-c：纯展示 HDA 容器（面板只读输入口渲染，自身不 cook）开关必须落盘：
    // 白名单缺这一格，刷新后看板又回退旧别名执行器（重复读盘 + 假报错，性能回退）。
    if (d.h6BoardOnly === true) out.data.h6BoardOnly = true;
    // DIY 板源选择：canonical 升级节点可显式插回 h6LegacyAlias 对应的包自带板（如三视图 1:1 板）
    if (d.h6BoardSource === 'legacy') out.data.h6BoardSource = 'legacy';
    if (d.h6UpgradeVersion !== undefined && d.h6UpgradeVersion !== null) out.data.h6UpgradeVersion = d.h6UpgradeVersion;
    // T6/T8：循环协议声明随文档读回（见写侧同名字段注释）—— 丢了它，受控进程里的决策循环
    // 就按普通容器子图只跑一轮，判停/中断/预算全部失效。
    if (typeof d.loopProtocol === 'string' && d.loopProtocol) out.data.loopProtocol = d.loopProtocol;
    // M4-a：资产版本随文档读回（见写侧同名字段注释）—— 丢了它，资产升版后旧图认不出原版本。
    if (typeof d.assetVersion === 'string' && d.assetVersion) out.data.assetVersion = d.assetVersion;
    if (typeof d.variantId === 'string' && d.variantId) out.data.variantId = d.variantId;
    // 外观描述符随文档读回（与写侧同一道闸）：缺这一格 = 「存得下、读不回」，重载后
    // density/text/element 全回默认；描述符是嵌套对象，JSON 深拷贝斩断引用共享（与 parmInterface 同口径）。
    if (d.blockAppearance && typeof d.blockAppearance === 'object') out.data.blockAppearance = JSON.parse(JSON.stringify(d.blockAppearance));
    if (d.diyAppearance && typeof d.diyAppearance === 'object') out.data.diyAppearance = JSON.parse(JSON.stringify(d.diyAppearance));
    // 恢复「忽略」—— 判据与存盘那一侧同一个函数，两边形状不一致就是「存得下、读不回」。
    if (isNodeBypassed({ data: d })) out.data.bypass = true;
    // 与上面存盘那一侧同一个判据（`isNodeMuted` 只有一处定义）：判据不同形就是「存得下、读不回」
    if (isNodeMuted({ data: d })) out.data.muted = true;
    // 出口读回：与写侧同一个判据；缺这半边就是「存得下、读不回」，刷新后出口消失
    if (isDisplayFlag({ data: d })) out.data.display = true;
    // 与存盘那一侧同一个判据（两份 `matchSpecOf` 都来自 group-switch-match.ts）：
    // 「存得下、读不回」= 界面上看着对，刷新后四枚开关又都管全部（真浏览器抓到的就是这条）
    const gsLoad = matchSpecOf(d.groupSwitch ?? d.properties);
    if (gsLoad) out.data.groupSwitch = gsLoad;
    // 恢复蓝图容器节点字段
    if (d.blueprintId) {
      out.data.blueprintId = d.blueprintId;
      out.data.blueprintName = d.blueprintName;
      out.data.locked = d.locked !== false;
      out.data.inputs = Array.isArray(d.inputs) ? d.inputs.map(i => ({ ...i })) : [];
      out.data.outputs = Array.isArray(d.outputs) ? d.outputs.map(o => ({ ...o })) : [];
      // 票 07：版本与参数定义随文档读回；水合层据此决定提示升级还是沿用旧快照。
      if (d.bpVersion != null) out.data.bpVersion = d.bpVersion;
      if (d.bpParams && typeof d.bpParams === 'object') out.data.bpParams = JSON.parse(JSON.stringify(d.bpParams));
      if (d.bpDefaults && typeof d.bpDefaults === 'object') out.data.bpDefaults = JSON.parse(JSON.stringify(d.bpDefaults));
      if (d.bpPinned && typeof d.bpPinned === 'object') out.data.bpPinned = JSON.parse(JSON.stringify(d.bpPinned));
      if (d.bpRolledBack === true) out.data.bpRolledBack = true;
      if (typeof d.bpAssetVersion === 'string' && d.bpAssetVersion) out.data.bpAssetVersion = d.bpAssetVersion;
      if (typeof d.bpNamespace === 'string' && d.bpNamespace) out.data.bpNamespace = d.bpNamespace;
      if (typeof d.bpVariantAssetVersion === 'string' && d.bpVariantAssetVersion) out.data.bpVariantAssetVersion = d.bpVariantAssetVersion;
      if (Array.isArray(d.bpHistory)) out.data.bpHistory = JSON.parse(JSON.stringify(d.bpHistory));
    }
    // 实例子图读回 —— 判据与写侧同一个函数（两侧各写一遍形状，早晚一边存得下、
    // 一边读不回，那就是「保存成功而刷新变空」那一族）。
    // 壳上的 inputs/outputs 一律**取自 subgraph**，不读文档里那两个旧键：两处一旦分叉，
    // 画布上就会出现「把手与接口段说的是两件事」（连线接得上而执行读不到）。
    if (d.subgraph && typeof d.subgraph === 'object' && !Array.isArray(d.subgraph)) {
      const sg = normalizeSubgraphForSave(d.subgraph, n.id);
      if (sg) {
        syncDeclaredSubgraphPorts(sg, nodeType);
        out.data.subgraph = sg;
        out.data.inputs = sg.inputs.map((i) => ({ ...i }));
        out.data.outputs = sg.outputs.map((o) => ({ ...o }));
        if (d.label) out.data.label = d.label;
        if (d.blueprintName) out.data.blueprintName = d.blueprintName;
        out.data.locked = d.locked !== false;
      }
    }
    // 恢复参数节点 widget 元信息
    if (d.widgetMeta) out.data.widgetMeta = d.widgetMeta;
    // 透传执行结果回显 (聊天输出节点显示工作流执行内容)
    if (d.lastResult !== undefined) out.data.lastResult = d.lastResult;
    return out;
  });
}

/**
 * 序列化边
 */
function serializeEdges(edges) {
  return edges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle || null,
    targetHandle: e.targetHandle || null,
    animated: !!e.animated,
  }));
}

/**
 * 反序列化边
 */
function deserializeEdges(edges, migratedNodes) {
  const base = edges.map(e => ({
    id: e.id || 'e_' + Date.now() + '_' + Math.random(),
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle || null,
    targetHandle: e.targetHandle || null,
    // 缺省必须与 serializeEdges 的 `!!e.animated` **同向** (缺省 false)。此前这里是
    // `e.animated !== false` = 字段缺失即 true → 同一份文档存盘后是实线、重新加载就变
    // 跑马虚线 (用户报「有时实线有时虚线」的成因)。
    animated: e.animated === true,
  }));
  // 合并案的第二半：节点的**类型**由上面 deserializeNodes 迁了，而把手里还带着旧端口名
  // （`qwen21/output-image` 的 `image`/`IMAGE` → 储存图片的 `images`/`images_out`）。
  // 不跟着改，那条边就落在一口不存在的端口上：画布上看着连着、执行时那一路是空的。
  return migrateGraphEdges(migratedNodes || [], base) ?? base;
}

/**
 * 反序列化 vue-flow 格式工作流 (供 CanvasPanel 加载模板用)
 * @param {Object} workflow vue-flow 格式工作流 {version, name, nodes, edges}
 * @returns {Object} { name, nodes, edges }
 */
export function deserializeVueFlowWorkflow(workflow) {
  const nodes = deserializeNodes(workflow.nodes || []);
  return {
    name: workflow.name || '工作流',
    nodes,
    edges: deserializeEdges(workflow.edges || [], nodes),
  };
}

/**
 * 检测工作流格式
 * @param {Object} workflow 工作流对象
 * @returns {string} 'vue-flow' | 'litegraph' | 'unknown'
 */
export function detectWorkflowFormat(workflow) {
  if (!workflow || !Array.isArray(workflow.nodes)) return 'unknown';
  if (Array.isArray(workflow.edges)) return 'vue-flow';
  if (Array.isArray(workflow.links)) return 'litegraph';
  return 'unknown';
}

// ─── 暴露调试 API ────────────────────────────────────
if (typeof window !== 'undefined') {
  window.AlphaWorkflowStorage = {
    saveToServer,
    loadFromServer,
    refreshServerVersion,
    serverVersions: _serverVersions,
  };
}
