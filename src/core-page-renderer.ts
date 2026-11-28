/**
 * page-renderer.ts — 节点图执行结果 → 可视化页面组件
 * ============================================================================
 * 把 executeGraph() 的 results (Map<nodeId, {port:value}>) 转换成页面区块列表,
 * 供 PageModeView.vue 渲染为可视化页面.
 *
 * 区块类型 (blockType):
 *   - 'display'    : Display 节点 / 聊天输出 → 内容展示区 (文本/markdown)
 *   - 'parameter'  : 参数节点 → 参数面板 (只读 key-value)
 *   - 'data'       : 数据源 / 数据节点 → 数据表格
 *   - 'chat'       : 聊天输出节点 → 聊天气泡
 *   - 'llm'        : LLM 调用 → AI 回复卡片
 *   - 'input'      : 用户输入节点 → 可编辑输入框 (页面模式下可交互)
 *   - 'log'        : 执行日志面板
 *
 * 每个区块结构:
 *   { id, blockType, title, nodeType, nodeId, value, meta }
 * ============================================================================
 */

import { getNodeDef, portZoneOf } from './node-registry.ts';
// nodes-52: UI 复合体节点常量迁 src/shared/ui-node-types.ts (ui-node-defs.ts 已退役)
import { hasAppShell, APPSHELL_TYPE } from './ui-node-types.ts';
// N2.1: 使用状态读能力包 usage.block (板块节点一次注册三处消费)
import { getNodeCapability } from './node-capability.ts';
// usage.block 的对话板块判据收在 chat 包内（README §2b：宿主不写节点类型名）。
import { isChatInputBlock, isChatTerminalBlock } from '../node-packages/chat/core/chat-node-lookup.ts';
// nodes-31 V1b-3d: hasBoardNodes 改判接口连线 (与连通性判定同源, 不另起一套)
// nodes-46: 判定收敛到 renderableBoardIds —— 已连通 ∪ 声明 usage.layout.standalone 的配置型板块
// nodes-66 V2: 模块由 board-layout.ts 收敛为 board-connectivity.ts (几何/栅格一族已退役)
import { renderableBoardIds } from './node-board-connectivity.ts';

// ─── 共享类型 (JS→TS 移植: 动态 node/edge/block 结构, 沿用宽松 any) ────────
type AnyNode = { id: string; type?: string; data?: Record<string, any>; [k: string]: any };
type AnyEdge = { source: string; target: string; [k: string]: any };
type ResultMap = Map<string, any>;
type AnyOpts = Record<string, any>;
interface PageBlock {
  id: string;
  nodeId: string;
  nodeType: string;
  blockType?: string;
  title?: string;
  value?: unknown;
  outputs?: Record<string, any>;
  widgetValues?: Record<string, any>;
  // nodes-31 V1b-3c: 板块数据端口输入值 (端口已接口接入才吊出, `{port: value}`);
  // 渲染器消费时优先端口输入, 未接通回落 widget/default (接口级, 无端口连线则该板块该项不生效)。
  portInputs?: Record<string, string>;
  meta: Record<string, any>;
  zone?: string;
  capability?: unknown;
  dataSource?: Record<string, any>;
  events?: unknown;
  style?: unknown;
  icon?: unknown;
  [k: string]: any;
}
const EMPTY_META = (): Record<string, any> => ({});

// ─── I2: 区块默认几何 / 布局 ────────────────────────────────────────────

// 各区块类型默认高度 (px), 用于自动排布。
// N2.6/nodes-25: 板块/面板节点高度不再硬编码于此 —— 由能力包 usage.layout.height 声明,
// autoLayout 从 block.capability 动态读取 (删任何节点文件夹零残留)。
const DEFAULT_BLOCK_HEIGHT: Record<string, number> = {
  'app-shell': 600,
  display: 200,
  chat: 200,
  llm: 200,
  data: 240,
  parameter: 80,
  input: 80,
  code: 220,
  merge: 80,
  foreach: 160,
  switch: 80,
  task: 80,
  log: 140,
  stats: 80,
  generic: 160,
};

// 自动排布: 竖向流 (y 累计), 默认占满宽度 (width=100 表示 100%)
// 板块/面板区块高度读能力包 usage.layout.height (删零残留), 兜底 DEFAULT_BLOCK_HEIGHT。
function defaultBlockHeight(b: PageBlock): number {
  const capHeight = (b.capability && (b.capability as any)?.usage?.layout?.height);
  if (typeof capHeight === 'number') return capHeight;
  return DEFAULT_BLOCK_HEIGHT[b.blockType || 'generic'] || DEFAULT_BLOCK_HEIGHT.generic;
}
function autoLayout(blocks: PageBlock[]): PageBlock[] {
  let y = 0;
  for (const b of blocks) {
    const h = defaultBlockHeight(b);
    b.x = 0;
    b.y = y;
    b.width = 100; // 百分比 (100% = 占满)
    b.height = h;
    y += h + 16; // 16px 间距
  }
  return blocks;
}

// 应用布局: 默认自动排布; 若 opts.layout 提供自定义 Map(id→{x,y,width,height}) 则覆盖
function applyLayout(blocks: PageBlock[], opts: AnyOpts = {}): PageBlock[] {
  autoLayout(blocks);
  const custom = opts.layout;
  if (custom && typeof custom === 'object') {
    for (const b of blocks) {
      const rect = custom[b.id];
      if (rect) {
        if (typeof rect.x === 'number') b.x = rect.x;
        if (typeof rect.y === 'number') b.y = rect.y;
        if (typeof rect.width === 'number') b.width = rect.width;
        if (typeof rect.height === 'number') b.height = rect.height;
      }
    }
  }
  // L1: 若指定布局模板, 在自定义布局之上再做模板化几何重排
  if (opts.layoutTemplate) applyLayoutTemplate(blocks, opts.layoutTemplate);
  return blocks;
}

// ─── L1: 页面布局模板 (对话 / 仪表盘 / 表单) ────────────────────────────────
const LAYOUT_TEMPLATES: Record<string, { id: string; name: string; desc: string }> = {
  dialog: { id: 'dialog', name: '对话', desc: '侧栏 + 主区消息流 + 底部输入' },
  dashboard: { id: 'dashboard', name: '仪表盘', desc: '卡片网格, 区块自由排布' },
  form: { id: 'form', name: '表单', desc: '纵向字段 + 提交按钮' },
};

// 按模板类型对区块做几何重排 (自由布局)
function applyLayoutTemplate(blocks: any, template: string): any {
  if (!template || !LAYOUT_TEMPLATES[template]) return blocks;
  if (template === 'dashboard') {
    // 仪表盘: 两列网格, 横向等距
    const colW = 46, gap = 4; // 百分比
    blocks.forEach((b: any, i: any) => {
      const col = i % 2;
      b.x = (col === 0 ? 0 : colW + gap) * 9.6; // px (基于 ~960 画布)
      b.y = Math.floor(i / 2) * 220;
      b.width = 440;
      b.height = 200;
    });
  } else if (template === 'form') {
    // 表单: 纵向窄列居中
    blocks.forEach((b: any, i: any) => {
      b.x = 220;
      b.y = i * 100;
      b.width = 520;
      b.height = 80;
    });
  } else {
    // dialog: 全宽纵向 (默认自动流)
    autoLayout(blocks);
  }
  return blocks;
}

// ─── 对话工作流: 角色一律读能力包 chat 段 (自包含化: 本文件不再出现节点类型名) ───
function chatRoleOf(node: any): string {
  const t = node?.data?.nodeType || node?.type;
  return (getNodeCapability(t)?.chat as any)?.role || '';
}
function chatCapOf(node: any) {
  const t = node?.data?.nodeType || node?.type;
  return getNodeCapability(t)?.chat || null;
}

// ─── 能力包 widget 默认值合并 (nodes-50 配置型板块如 sidebar-right 默认开关 true, 未连线 widgetValues={} 时兜底) ───
function mergeWidgetDefaults(wv: Record<string, any> | undefined, cap: any): Record<string, any> {
  const defaults: Record<string, any> = cap?.data?.defaults || {};
  return { ...defaults, ...(wv || {}) };
}

// ─── 区块类型映射: 节点类型 → 区块类型 ──────────────────────────────────
// ⚠️ 只服务**没有能力包**的历史定义: 有包的节点区块类型读 cap.usage.block (唯一真相源),
//    所以入包节点不得再往这张表里加类型名 (自包含化门禁会拦)。
const NODE_TO_BLOCK: Record<string, string> = {
  'Display':     'display',
  'display':     'display',
  '显示':         'display',
  'Merge':       'merge',
  'ForEach':     'foreach',
  'Switch':      'switch',
  // 2026-09-24 旧文档兼容退役: 参数/数据源/Python/提交回测 + UI 复合体九件套 (AppShell/Sidebar/
  // NavItem/ChatWindow/MessageStream/Composer/InputBox/SendButton/AttachmentButton) 的区块映射
  // 随其执行器一并删去 —— 这些类型在 aziya 无节点包、无 /object_info 定义，只有导入旧文档才可能出现。
  // nodes-52: UI 复合体节点 (nodes/<slug>/node.json) → 使用态区块 = 节点类型本身,
  // 由各包 index.ts 注册的同名渲染器 (Board.vue) 承接, 不再落 CapabilityJsonFallback 兜底。
  'OverlayPanel':      'OverlayPanel',
};

// ─── 取节点第一个输出值 (通用 helper) ────────────────────────────────────

function firstOutput(outputs: Record<string, any> | null | undefined): any {
  if (!outputs || typeof outputs !== 'object') return undefined;
  const vals = Object.values(outputs).filter(v => v !== undefined && v !== null);
  return vals[0];
}

// Z3.4: 补齐区块 zone (缺省 main), 保证序列化/分区渲染有稳定字段
function finalizeZones(blocks: PageBlock[]): PageBlock[] {
  for (const b of blocks) if (!b.zone) b.zone = 'main';
  return blocks;
}

// L2: 计算区块数据源 (首个非空输出端口)
function dataSourceFor(nodeId: string, outputs: Record<string, any> | null | undefined): { nodeId: string; port: string } {
  if (!outputs || typeof outputs !== 'object') return { nodeId, port: '' };
  const entry = Object.entries(outputs).find(([, v]) => v !== undefined && v !== null);
  return { nodeId, port: entry ? entry[0] : '' };
}

// L3: 计算区块交互事件绑定 (输入框/按钮 → 触发节点重跑)
// 自包含化: 有包的节点经 usage.events 自声明 (见 node-packages/user-input);
// 下面的类型名字面量只服务**没有能力包**的历史定义, 不再覆盖已入包的节点。
function eventsFor(nodeType: string, nodeId: string, wv: Record<string, any>): Record<string, any> | undefined {
  const cap = getNodeCapability(nodeType);
  const declared: any = cap?.usage?.events;
  if (typeof declared === 'function') return declared(nodeId, wv);
  if (declared && typeof declared === 'object') return declared;
  if (nodeType === 'Input' || nodeType === '参数' || nodeType === 'Parameter') {
    return { onSubmit: { nodeId, port: 'VALUE', label: wv.buttonText || '提交' } };
  }
  if (nodeType === '按钮' || nodeType === 'Button' || nodeType === 'HTTP') {
    return { onClick: { nodeId, port: 'TRIGGER', label: wv.buttonText || '执行' } };
  }
  return undefined;
}

// nodes-31 V1b-3c: handle id 约定 "type:端口名:端口类型" (取名段 = index 1), 与 board-layout 一致。
function handlePortName(handle: unknown): string {
  if (!handle || typeof handle !== 'string') return '';
  const parts = handle.split(':');
  return parts.length >= 2 ? parts[1] : '';
}

// nodes-31 V1b-3c: 解析板块某数据端口 (ports.input 派生) 的上游源节点输出值。
// 规则: 存在一条边 target===nodeId 且 targetHandle 端口名===port → 取其源节点执行结果里第一个非空串值。
// 接口级: 无该端口连线 → 返回 '' (未接通则该板块该项不生效, 消费方回落 widget/default)。
function resolvePortInputValue(
  nodeId: string,
  port: string,
  nodes: AnyNode[] | null | undefined,
  results: ResultMap | null | undefined,
  edges: AnyEdge[] | null | undefined,
): string {
  for (const e of edges || []) {
    if (!e || e.target !== nodeId) continue;
    if (handlePortName(e.targetHandle) !== port) continue;
    const src = (nodes || []).find((n) => n.id === e.source);
    if (!src) continue;
    const out = results?.get(src.id) || {};
    for (const v of Object.values(out)) {
      if (v != null && (typeof v === 'string' || typeof v === 'number')) {
        const s = String(v);
        if (s.trim()) return s;
      }
    }
  }
  return '';
}

// nodes-02: 输入栏板块解析「发送目标」逻辑节点 (能力包 chat.role === 'input')。
// nodes-31 V1b-3d 收敛: 只认与输入栏节点**有接口连线**的锚点节点; 无连边 → 返回 ''
// (发送目标为空 = 输入栏不生效)。删掉旧兜底「退回图中第一个用户输入 / 返回自身」。
export function resolveSendTarget(nodeId: string, nodes: AnyNode[] | null | undefined, edges: AnyEdge[] | null | undefined): string {
  const linked = new Set<string>();
  for (const e of edges || []) {
    if (e.target === nodeId) linked.add(e.source);
    if (e.source === nodeId) linked.add(e.target);
  }
  for (const n of nodes || []) {
    if (chatRoleOf(n) === 'input' && linked.has(n.id)) return n.id;
  }
  return '';
}

// nodes-31 V1b-3d: 与对话栏**图可达**的节点集 —— 存在一条边路径即可 (经中间节点中转也算,
// 如默认链路 用户输入→chat-input→LLM→对话栏), 杜绝无连线时全量收集 (有接口口径)。
function reachableSet(fromId: string, edges: AnyEdge[] | null | undefined): Set<string> {
  const reached = new Set([fromId]);
  // 双向边可达: 沿边路径扩散 (忽略 handle, 只要节点间连通)
  const adj = new Map<string, string[]>();
  for (const e of edges || []) {
    if (!e || !e.source || !e.target) continue;
    if (!adj.has(e.source)) adj.set(e.source, []);
    if (!adj.has(e.target)) adj.set(e.target, []);
    adj.get(e.source)!.push(e.target);
    adj.get(e.target)!.push(e.source);
  }
  const queue = [fromId];
  while (queue.length) {
    const cur = queue.pop()!;
    for (const nb of adj.get(cur) || []) {
      if (reached.has(nb)) continue;
      reached.add(nb);
      queue.push(nb);
    }
  }
  return reached;
}
// nodes-02: 对话栏板块聚合消息流 (nodes-02-3)。
// 自包含化: 本函数只剩**通用驱动** —— 谁参与聚合、出什么气泡、什么算「模型已回复」
// 全部来自各节点能力包的 chat 段 (见 node-packages/{user-input,llm-call,chat-output})。
// 保留的三条宿主级规则 (与节点无关, 是聚合口径):
//   1. 图可达优先 (nodes-31 V1b-3d): 只收与对话栏有边路径的节点;
//   2. 孤儿兜底门禁 (ui-47): 主链已产出模型回复时**不**收不可达节点, 防串扰;
//   3. 时序 = 执行结果顺序 (results 插入序)。
export function collectBoardMessages(dialogNodeId: string, nodes: any, results: ResultMap | null | undefined, edges: AnyEdge[] | null | undefined): any[] {
  const linked = reachableSet(dialogNodeId, edges);
  const outputsOf = (n: any) => results?.get(n.id) || {};
  const wvOf = (n: any) => n?.data?.widgetValues || {};
  /** 该节点这次是否算「模型真实回复」 (包侧 replyProduced, 未声明 = 否) */
  const isReply = (n: any) => !!chatCapOf(n)?.replyProduced?.(outputsOf(n));

  // 规则 2 的判据: 主对话链上已有模型产出
  let mainChainHasReply = false;
  for (const node of nodes || []) {
    if (linked.has(node.id) && isReply(node)) { mainChainHasReply = true; break; }
  }

  const candidates = [];
  for (const node of nodes || []) {
    const chat = chatCapOf(node);
    if (!chat || typeof chat.bubble !== 'function') continue;
    if (linked.has(node.id)) { candidates.push(node); continue; }
    // 健壮回显 (2026-09-12): 节点有真实执行结果但不在 dialog 可达连通集 (图未连线/端口未接) 时,
    // 仍纳为气泡候选, 防止"后端已返回真实文本却不在对话栏显示"。判据用包侧 hasResult。
    if (!mainChainHasReply && results && results.has(node.id)
      && chat.hasResult?.({ node, outputs: outputsOf(node), widgetValues: wvOf(node) })) {
      candidates.push(node);
    }
  }
  // 按执行结果顺序排列, 保证消息时序
  const order = Array.from(results?.keys() || []);
  const sorted = candidates.sort((a, b) => {
    const ia = order.indexOf(a.id);
    const ib = order.indexOf(b.id);
    return (ia < 0 ? 9999 : ia) - (ib < 0 ? 9999 : ib);
  });
  // 生成气泡前预判: 是否已有模型真实回复 (透传型输出节点据此避免重复 assistant 气泡)
  const hasReply = candidates.some(isReply);
  const messages = [];
  for (const node of sorted) {
    const bubble = chatCapOf(node)?.bubble?.({
      node,
      outputs: outputsOf(node),
      widgetValues: wvOf(node),
      hasReply,
    });
    if (bubble) messages.push(bubble);
  }
  return messages;
}

// nodes-02: 判断节点图是否为「板块/面板节点」流程 (4 板块 + N2.6 面板节点)
// nodes-31 V1b-3d 收敛「没连线也能跑」: 不再仅凭「类型存在性」判板块流程——
//   - 面板节点 (简介/技能面板/记忆面板/自动化配置): 无数据端口、不需连线, 是静态配置面板, 始终走节点图派生;
//   - 板块节点: 须**至少一个**板块「可渲染」(renderableBoardIds: 数据端口被接口接入, 或声明
//     usage.layout.standalone 的配置型板块如左右栏; nodes-46 与 AppShellView 同源, 不另起一套),
//     仅类型存在且既无连线也未声明 standalone 的图不再误判为板块流程。
import { getPanelNodeTypes } from './node-capability.ts';
// 2026-09-18 (nodes-66 实战): 能力包派生已惰性化 (rollup 环内 TDZ 规避), PANEL_SET 随之惰性
let _panelSet: Set<string> | null = null;
function panelSet(): Set<string> {
  if (!_panelSet) _panelSet = new Set(getPanelNodeTypes());
  return _panelSet;
}
export function hasBoardNodes(nodes: any, edges?: AnyEdge[] | null | undefined): boolean {
  if (!nodes || !nodes.length) return false;
  const byType = (n: any) => n?.data?.nodeType || n?.type || '';
  // 面板节点: 静态配置面板, 无端口/无需连线, 始终生效
  if (nodes.some((n: any) => panelSet().has(byType(n)))) return true;
  // 板块节点: 改判「可渲染」(数据端口被接口接入 ∪ 声明 standalone 的配置型板块)
  return renderableBoardIds(nodes, edges || []).size > 0;
}

// nodes-02: 构建板块节点区块 (无执行器 → 遍历 nodes 建块; 逻辑节点数据聚合进板块)
function buildBoardBlocks(nodes: AnyNode[], results: ResultMap | null | undefined, opts: AnyOpts = {}): PageBlock[] {
  const blocks: PageBlock[] = [];
  for (const node of nodes) {
    const nodeType = node.data?.nodeType || node.type;
    const cap = getNodeCapability(nodeType);
    if (!cap) continue;
    const def: any = getNodeDef(nodeType);
    // nodes-50 V2: widgetValues 合并 capability.data.defaults（sidebar-right 开关默认 true, 空 widgetValues 时兜底）
    const wv = mergeWidgetDefaults(node.data?.widgetValues, cap);
    // nodes-42: 从执行结果 map 取本节点 outputs (原硬编码 {} 导致所有 block 拿不到数据)
    const nodeResults = results instanceof Map ? results.get(node.id) : undefined;
    const usageBlock = (cap.usage && cap.usage.block) || nodeType;
    const canvasPorts = (cap.canvas && cap.canvas.ports) || {};
    const outList = (canvasPorts.output || {}) as Record<string, { type?: string; zone?: string }>;
    const outPort = Object.keys(outList)[0] || 'OUT';
    const block: PageBlock = {
      id: node.id,
      nodeId: node.id,
      nodeType,
      blockType: usageBlock,
      title: node.data?.label || def?.display_name || nodeType,
      value: '',
      outputs: nodeResults || {},
      widgetValues: wv,
      meta: EMPTY_META(),
      capability: cap,
      // nodes-44: node.data.zone override 优先 (PageLayoutEditor 改 zone 写回 node.data.zone)
      // ui-56: 端口 zone 回归画布几何语义(顶进底出), 使用态布局区域优先取 usage.layout.zone 声明,
      //        输出端口 zone 仅作旧数据兜底 —— 两语义解耦, sidebar 布局不受端口迁移影响。
      zone: node.data?.zone || (cap.usage?.layout as any)?.zone || (outList[outPort] || {}).zone || 'main',
      dataSource: { nodeId: node.id, port: outPort },
      style: node.data?.style || null,
      icon: node.data?.style?.icon || wv.icon || cap.canvas?.icon || null,
    };
    // nodes-31 V1b-3c: 板块数据端口输入吊出 (端口已接口接入 → 消费端口值; 未接通不吊出, 渲染器回落 widget)。
    const inputPortList = (canvasPorts.input || {}) as Record<string, { type?: string; zone?: string }>;
    for (const portName of Object.keys(inputPortList)) {
      const v = resolvePortInputValue(node.id, portName, nodes, results, opts.edges || []);
      if (v) {
        block.portInputs = block.portInputs || {};
        block.portInputs[portName] = v;
      }
    }
    if (isChatInputBlock(usageBlock)) {
      block.meta.sendTarget = resolveSendTarget(node.id, nodes, opts.edges || []);
    }
    if (isChatTerminalBlock(usageBlock)) {
      block.meta.messages = collectBoardMessages(node.id, nodes, results, opts.edges || []);
    }
    blocks.push(block);
  }

  // P15(节点): 不再追加「执行日志/执行统计」占位块 —— 它们是平台调试能力,
  // 不在用户功能版面 (应用/使用态均为节点图派生视图); 执行日志保留在节点编辑器 (CanvasPanel/LogPanel)。
  applyLayout(blocks, opts);
  blocks.forEach((b) => { b.meta.layout = { mode: opts.layout ? 'free' : 'auto' }; });
  return finalizeZones(blocks);
}

// ─── 格式化值为字符串 ────────────────────────────────────────────────────

function formatValue(val: any): any {
  if (val === undefined || val === null) return '(空)';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (Array.isArray(val)) return val.map(formatValue).join('\n');
  if (typeof val === 'object') {
    // 如果是 { rows, count } 形式, 返回表格行
    if (val.rows && Array.isArray(val.rows)) return val.rows;
    try { return JSON.stringify(val, null, 2); } catch { return String(val); }
  }
  return String(val);
}

// ─── 构建 App-shell 布局区块 ──────────────────────────────────────────

/**
 * 把含 AppShell 的节点图执行结果构建成单个 'app-shell' 区块
 * 输出结构化 UI 树 (sidebar.items / chatWindow.messages / composer.parts),
 * 供 AppShellView.vue 渲染为整页 Agent 应用.
 *
 * 同时收集对话子图的元数据 (inputNodeId, llmNodeId) 供 AppShellView 重跑子图.
 *
 * @param {Array} nodes        vue-flow 节点数组
 * @param {Map}   results      executeGraph 返回的 results Map
 * @param {Array} edges        vue-flow 边数组
 * @param {Object} opts        { logs, errors, duration, order }
 * @returns {Object} 单个 app-shell 区块
 */
function buildAppShell(nodes: any, results: ResultMap, edges: AnyEdge[], opts: AnyOpts = {}) {
  const nodeMap = new Map<string, AnyNode>(nodes.map((n: any) => [n.id, n]));

  // 找 AppShell 节点
  let appShellNode: any = null;
  let appShellOutput: any = null;
  for (const [nodeId, out] of results) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    const t = node.data?.nodeType || node.type;
    if (t === APPSHELL_TYPE) {
      appShellNode = node;
      appShellOutput = out.SHELL || out[Object.keys(out)[0]];
      break;
    }
  }

  // 兜底: AppShell 节点未执行成功 → 用 widget 值构建空骨架
  const shell = appShellOutput || {
    type: 'AppShell',
    title: appShellNode?.data?.widgetValues?.title || 'Agent App',
    sidebar: null,
    chatWindow: null,
    composer: null,
  };

  // 从 sidebar / chatWindow / composer 中提取结构化数据
  const sidebar = shell.sidebar || null;
  const chatWindow = shell.chatWindow || null;
  const composer = shell.composer || null;

  // 从 MessageStream 中提取消息列表 (注意 ChatWindow.messageStream 即 MessageStream.STREAM 输出对象)
  const messageStream = chatWindow?.messageStream || null;
  const initialMessages = messageStream?.messages || [];

  // 收集对话子图节点 id — 角色读能力包 chat.role (input / model / terminal)
  let inputNodeId: string | null = null;
  let llmNodeId: string | null = null;
  let outputNodeId: string | null = null;
  for (const node of nodes) {
    const role = chatRoleOf(node);
    if (role === 'input' && !inputNodeId) inputNodeId = node.id;
    else if (role === 'model' && !llmNodeId) llmNodeId = node.id;
    else if (role === 'terminal' && !outputNodeId) outputNodeId = node.id;
  }

  // 提取 Composer 部件
  const composerParts = composer?.parts || [];
  let inputBox: any = null, sendButton: any = null, attachButton: any = null;
  for (const p of composerParts) {
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'InputBox' && !inputBox) inputBox = p;
    else if (p.type === 'SendButton' && !sendButton) sendButton = p;
    else if (p.type === 'AttachmentButton' && !attachButton) attachButton = p;
  }
  // 兜底: 蓝图未连部件时用默认外观
  if (!inputBox)    inputBox    = { type: 'InputBox',    placeholder: composer?.placeholder || '发消息或创建任务，/ 调用指令，@ 文件或对话' };
  if (!sendButton)  sendButton  = { type: 'SendButton',  label: '发送', icon: '➤' };
  if (!attachButton) attachButton = { type: 'AttachmentButton', label: '附件', icon: '📎' };

  // 收集所有 NavItem 节点 id (供双向跳转)
  const navItemNodeIds = ((sidebar?.items) || []).map((item: any) => item?.nodeId).filter(Boolean);

  return {
    id: '__app_shell__',
    nodeId: '__app_shell__',
    nodeType: 'System',
    blockType: 'app-shell',
    title: shell.title || 'Agent App',
    value: '',
    outputs: {},
    widgetValues: {},
    meta: {
      appShellTitle: shell.title || 'Agent App',
      appShellNodeId: shell.nodeId || '',
      sidebarNodeId: sidebar?.nodeId || '',
      // 侧栏
      sidebarTitle: sidebar?.title || '导航',
      sidebarItems: sidebar?.items || [],
      navItemNodeIds,
      // 聊天窗
      chatWindowNodeId: chatWindow?.nodeId || '',
      chatWindowTitle: chatWindow?.title || '对话内容',
      msgStreamNodeId: messageStream?.nodeId || '',
      emptyText: messageStream?.emptyText || '开始与 Agent 对话',
      messages: initialMessages,
      // 输入区
      composerNodeId: composer?.nodeId || '',
      composerPlaceholder: composer?.placeholder || inputBox.placeholder,
      inputBox,
      sendButton,
      attachButton,
      inputBoxNodeId: inputBox?.nodeId || '',
      sendButtonNodeId: sendButton?.nodeId || '',
      attachButtonNodeId: attachButton?.nodeId || '',
      // 对话子图节点 id (供 AppShellView 重跑)
      inputNodeId,
      llmNodeId,
      outputNodeId,
      isAppShell: true,
    },
  };
}

// ─── 主函数: 构建页面区块 ────────────────────────────────────────────────

/**
 * 将执行结果转换为页面区块列表
 * 优先级:
 *   1. app-shell 布局 — 节点图含 AppShell 时, 构建分层 UI 树, 输出单个 app-shell 区块
  *   2. 通用块         — 逐节点生成区块
 * @param {Array} nodes        vue-flow 节点数组
 * @param {Map}   results      executeGraph 返回的 results Map
 * @param {Object} opts        { logs: string[], errors: [], duration: number, edges, order, layout: { [blockId]: {x,y,width,height} } }
 * @returns {Array} 区块数组, 顺序 = 节点在 results 中的出现顺序
 */
export function buildPageBlocks(nodes: any, results: ResultMap, opts: AnyOpts = {}): PageBlock[] {
  const blocks: PageBlock[] = [];
  const nodeMap = new Map<string, AnyNode>(nodes.map((n: any) => [n.id, n]));

  // ─── 1. App-shell 优先: 整页 Agent 应用布局 ─────────────────────
  if (hasAppShell(nodes)) {
    blocks.push(buildAppShell(nodes, results, opts.edges || [], opts));

    // 追加执行日志 (折叠展示)
    if (opts.logs && opts.logs.length > 0) {
      blocks.push({
        id: '__execution_log__',
        nodeId: '__execution_log__',
        nodeType: 'System',
        blockType: 'log',
        title: '执行日志',
        value: opts.logs.join('\n'),
        meta: {
          logs: opts.logs,
          errors: opts.errors || [],
          duration: opts.duration || 0,
        },
      });
    }

    // 追加执行统计
    blocks.push({
      id: '__execution_stats__',
      nodeId: '__execution_stats__',
      nodeType: 'System',
      blockType: 'stats',
      title: '执行统计',
      value: '',
      meta: {
        totalNodes: results.size,
        errors: opts.errors || [],
        duration: opts.duration || 0,
        nodeCount: nodes.length,
      },
    });

    applyLayout(blocks, opts);
    blocks.forEach(b => { b.meta.layout = { mode: opts.layout ? 'free' : 'auto' }; });
    return finalizeZones(blocks);
  }

  // ─── 1.5 板块节点流程 (nodes-02): 4 板块独立渲染, 优先于对话工作流 ──
  if (hasBoardNodes(nodes, opts.edges)) {
    return buildBoardBlocks(nodes, results, opts);
  }

  // ─── 通用模式: 逐节点生成区块 ─────────────────────────────────
  // 遍历 results, 为每个有输出的节点生成区块
  for (const [nodeId, outputs] of results) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;

    const nodeType: string = node.data?.nodeType || node.type || 'Unknown';
    const def: any = getNodeDef(nodeType);
    // N2.1: 能力包节点 → 使用状态区块类型读 cap.usage.block, 并挂 capability 供应用/使用渲染读取
    const capability = getNodeCapability(nodeType);
    const blockType: string = (capability && capability.usage && capability.usage.block) || NODE_TO_BLOCK[nodeType] || 'generic';
    const title = node.data?.label || def?.display_name || nodeType;
    // nodes-50 V2: 通用模式也合并 capability.data.defaults
    const wv: Record<string, any> = mergeWidgetDefaults(node.data?.widgetValues, capability);

    const block: PageBlock = {
      id: nodeId,
      nodeId,
      nodeType,
      blockType,
      title,
      value: firstOutput(outputs),
      outputs,
      widgetValues: wv,
      meta: EMPTY_META(),
      // N2.1: 挂能力包引用 (应用状态读 cap.app / 使用状态读 cap.usage), 无则 null
      capability: capability || null,
      // Z3.4: 区块所属区域 (继承来源节点输出端口 zone, 缺省 main)
      zone: portZoneOf(def, Object.keys(outputs)[0], 'source') || 'main',
      // L2: 区块数据源绑定 (来源节点 + 输出端口), 重跑后据此刷新
      dataSource: dataSourceFor(nodeId, outputs),
      // L3: 交互事件绑定 (按钮/输入 → 触发节点重跑)
      events: eventsFor(nodeType, nodeId, wv),
      // Z6.2: 节点外观 (颜色/图标/标题/尺寸) 继承到区块
      style: node.data?.style || null,
      icon: node.data?.style?.icon || wv.icon || def?.icon || null,
    };

    // ─── nodes-14 V5: meta 钩子化 ─────────────────────────────────────────
    // 板块节点经能力包 usage.computeMeta(ctx) 注入 meta (chat-input/chat-dialog 等),
    // 消灭按 blockType 名硬编码特例 (P3: 节点文件夹之外不再按 type 分支)。
    // ctx.helpers 提供聚合辅助 (仅本页实现, 注入给钩子, 避免板块文件夹 import 本文件成环)。
    const usageMetaHook: any = capability && capability.usage ? (capability.usage as any).computeMeta : null;
    if (typeof usageMetaHook === 'function') {
      usageMetaHook({
        nodeId,
        nodes,
        edges: opts.edges || [],
        results,
        block,
        helpers: { collectBoardMessages, resolveSendTarget, formatValue },
      })
    }

    // ─── 按区块类型补充 meta ──────────────────────────────────────
    switch (blockType) {
      case 'display':
        block.meta.formatted = formatValue(block.value);
        break;
      case 'chat':
        block.meta.formatted = formatValue(block.value);
        block.meta.isAI = false;
        break;
      case 'llm':
        block.meta.formatted = formatValue(outputs.RESPONSE || block.value);
        block.meta.model = wv.model || 'gpt-4o';
        block.meta.isAI = true;
        break;
      case 'parameter':
        block.meta.key = wv.type || 'value';
        block.meta.value = wv.value;
        block.meta.formatted = formatValue(wv.value);
        break;
      case 'data':
        block.meta.data = outputs.DATA || block.value;
        if (block.meta.data && block.meta.data.rows) {
          block.meta.rows = block.meta.data.rows;
          block.meta.count = block.meta.data.count || block.meta.data.rows.length;
          block.meta.datasetId = block.meta.data.dataset_id;
        }
        break;
      case 'input':
        block.meta.placeholder = wv.placeholder || '请输入...';
        block.meta.formatted = formatValue(block.value || wv.placeholder);
        break;
      case 'code':
        block.meta.code = wv.code || '';
        block.meta.formatted = formatValue(outputs.RESULT || block.value);
        break;
      case 'merge':
        block.meta.formatted = formatValue(outputs.MERGED || block.value);
        break;
      case 'foreach':
        block.meta.items = outputs.ITEM || [];
        block.meta.count = outputs.COUNT || 0;
        break;
      case 'task':
        block.meta.taskId = outputs.TASK_ID || '';
        break;
      default:
        block.meta.formatted = formatValue(block.value);
    }

    blocks.push(block);
  }

  // ─── Z4.4: 浮窗节点 → overlay 浮层区块 (无输出也渲染, 连线即出现) ─────
  const _existingNodeIds = new Set(blocks.map(b => b.nodeId));
  for (const node of nodes) {
    const nodeType = node.data?.nodeType || node.type;
    if (nodeType !== 'OverlayPanel') continue;
    if (_existingNodeIds.has(node.id)) continue;
    const def: any = getNodeDef(nodeType);
    const wv = node.data?.widgetValues || {};
    blocks.push({
      id: node.id,
      nodeId: node.id,
      nodeType,
      blockType: 'overlay',
      title: wv.title || def?.display_name || '浮窗',
      value: wv.content || '',
      widgetValues: wv,
      meta: {},
      zone: 'overlay',
      events: eventsFor(nodeType, node.id, wv),
      // Z6.2: 外观继承
      style: node.data?.style || null,
      icon: node.data?.style?.icon || wv.icon || null,
    });
  }

  // ─── 追加执行日志区块 ──────────────────────────────────────────
  if (opts.logs && opts.logs.length > 0) {
    blocks.push({
      id: '__execution_log__',
      nodeId: '__execution_log__',
      nodeType: 'System',
      blockType: 'log',
      title: '执行日志',
      value: opts.logs.join('\n'),
      meta: {
        logs: opts.logs,
        errors: opts.errors || [],
        duration: opts.duration || 0,
      },
    });
  }

  // ─── 追加执行统计区块 ──────────────────────────────────────────
  blocks.push({
    id: '__execution_stats__',
    nodeId: '__execution_stats__',
    nodeType: 'System',
    blockType: 'stats',
    title: '执行统计',
    value: '',
    meta: {
      totalNodes: results.size,
      errors: opts.errors || [],
      duration: opts.duration || 0,
      nodeCount: nodes.length,
    },
  });

  applyLayout(blocks, opts);
  blocks.forEach(b => { b.meta.layout = { mode: opts.layout ? 'free' : 'auto' }; });
  return finalizeZones(blocks);
}

// ─── 渲染区块为 HTML 字符串 (供非 Vue 场景或 SSR 用) ────────────────────

/**
 * 把单个区块渲染为 HTML 字符串
 * @param {Object} block buildPageBlocks 返回的区块
 * @returns {string} HTML
 */
export function renderBlockToHTML(block: any) {
  const esc = (s: any) => String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const fmt = formatValue(block.value);

  switch (block.blockType) {
    case 'display':
    case 'chat':
      return `<div class="pm-block pm-block--display">
        <div class="pm-block__title">${esc(block.title)}</div>
        <div class="pm-block__content">${esc(fmt).replace(/\n/g, '<br/>')}</div>
      </div>`;

    case 'llm':
      return `<div class="pm-block pm-block--llm">
        <div class="pm-block__title">AI · ${esc(block.meta.model || '')}</div>
        <div class="pm-block__content">${esc(block.meta.formatted || '').replace(/\n/g, '<br/>')}</div>
      </div>`;

    case 'parameter':
      return `<div class="pm-block pm-block--parameter">
        <div class="pm-block__title">${esc(block.title)}</div>
        <div class="pm-block__content">
          <span class="pm-key">${esc(block.meta.key)}</span>
          <span class="pm-sep">=</span>
          <span class="pm-val">${esc(block.meta.formatted || '')}</span>
        </div>
      </div>`;

    case 'data': {
      const rows = block.meta.rows || [];
      const headers = rows[0] ? Object.keys(rows[0]) : [];
      const th = headers.map(h => `<th>${esc(h)}</th>`).join('');
      const trs = rows.map((r: any) =>
        `<tr>${headers.map(h => `<td>${esc(r[h] !== undefined ? r[h] : '')}</td>`).join('')}</tr>`
      ).join('');
      return `<div class="pm-block pm-block--data">
        <div class="pm-block__title">${esc(block.title)} ${block.meta.count ? `(${block.meta.count} 行)` : ''}</div>
        <table class="pm-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>
      </div>`;
    }

    case 'input':
      return `<div class="pm-block pm-block--input">
        <div class="pm-block__title">${esc(block.title)}</div>
        <input class="pm-input" placeholder="${esc(block.meta.placeholder || '')}" value="${esc(block.meta.formatted || '')}" />
      </div>`;

    case 'code':
      return `<div class="pm-block pm-block--code">
        <div class="pm-block__title">${esc(block.title)}</div>
        <pre class="pm-code">${esc(block.meta.code)}</pre>
        <div class="pm-block__result">${esc(block.meta.formatted || '')}</div>
      </div>`;

    case 'log': {
      const lines = (block.meta.logs || []).map((l: any) => `<div class="pm-log-line">${esc(l)}</div>`).join('');
      return `<div class="pm-block pm-block--log">
        <div class="pm-block__title">${esc(block.title)}</div>
        <div class="pm-log">${lines}</div>
      </div>`;
    }

    case 'stats': {
      const errs = block.meta.errors || [];
      return `<div class="pm-block pm-block--stats">
        <div class="pm-block__title">${esc(block.title)}</div>
        <div class="pm-stats">
          <span>节点 ${block.meta.totalNodes}/${block.meta.nodeCount}</span>
          <span>错误 ${errs.length}</span>
          <span>耗时 ${block.meta.duration.toFixed(1)}ms</span>
        </div>
      </div>`;
    }

    default:
      return `<div class="pm-block pm-block--generic">
        <div class="pm-block__title">${esc(block.title)}</div>
        <div class="pm-block__content">${esc(fmt).replace(/\n/g, '<br/>')}</div>
      </div>`;
  }
}

// ─── L4: 多页面应用 — 按出口节点分组生成多个页面 ─────────────────────────────
// 出口节点: 无出边的「显示类」节点 (Display / AppShell / 数据源等)，或能力包声明
// chat.role='terminal' 的对话终端 (入包节点不再往这张类型名表里加)。
const EXIT_TYPES = new Set(['Display', 'AppShell', '数据源', '数据分析', '日志', 'Log']);

export function buildPages(nodes: any, results: ResultMap, opts: AnyOpts = {}): any[] {
  const all = buildPageBlocks(nodes, results, opts);
  const nodeMap = new Map<string, AnyNode>(nodes.map((n: any) => [n.id, n]));
  // 找出口: 有输出 + 无出边 + 显示类
  const outSources = new Set((opts.edges || []).map((e: any) => e.source));
  const exits = [...results.keys()].filter(id => {
    const n = nodeMap.get(id);
    if (!n) return false;
    if (outSources.has(id)) return false;
    const type = n.data?.nodeType || n.type || '';
    return EXIT_TYPES.has(type) || chatRoleOf(n) === 'terminal'
      || type.includes('Display') || type.includes('输出');
  });

  // 单出口或无出口 → 单页
  if (exits.length <= 1) {
    return [{ id: 'page-1', name: '页面 1', blocks: all }];
  }

  // 多出口 → 每出口一页 (含其上游子图区块)
  return exits.map((exId, i) => {
    const subIds = new Set([exId]);
    const q = [exId];
    while (q.length) {
      const id = q.shift();
      for (const e of opts.edges || []) {
        if (e.target === id && !subIds.has(e.source)) { subIds.add(e.source); q.push(e.source); }
      }
    }
    const subNodes = nodes.filter((n: any) => subIds.has(n.id));
    const subResults = new Map([...results.entries()].filter(([id]) => subIds.has(id)));
    const subEdges = (opts.edges || []).filter((e: any) => subIds.has(e.source) && subIds.has(e.target));
    const blocks = buildPageBlocks(subNodes, subResults, { ...opts, edges: subEdges });
    const name = (nodeMap.get(exId)?.data?.label) || nodeMap.get(exId)?.data?.nodeType || `页面 ${i + 1}`;
    return { id: `page-${i + 1}`, name: String(name), blocks };
  });
}

// ─── 暴露调试 API ────────────────────────────────────────────────────────

if (typeof window !== 'undefined') {
  (window as any).AlphaPageRenderer = {
    buildPageBlocks,
    buildPages,
    buildAppShell,
    renderBlockToHTML,
    formatValue,
    NODE_TO_BLOCK,
  };
}
