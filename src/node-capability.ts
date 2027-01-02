/**
 * node-capability.ts — 节点能力包协议与注册表（nodes-02-1）：一次注册，三处消费。
 * registerNodeCapability({ type, canvas:{title,icon,category,color,widgets,ports}, app:{panel},
 * usage:{block,layout}, data:{defaults} })；画布读 cap.canvas、应用状态读 cap.app、使用状态读 cap.usage。
 * 四个板块节点（左/右/对话/输入栏）与逻辑层节点分层：板块是视图，逻辑节点是数据源。
 */
import { nodeAllowlist as allowList } from './core-runtime-data.ts'
/** 节点白名单（装机预览用）：判据只在一处 = runtime-data 的 `nodeAllowlist()`（env 走后端、preload 走渲染层）。
 *  null = 不设闸（今天的默认，全量注册）；`none` = 一个都不注册；逗号名单 = 名单外不注册（支持前缀）。 */
const NODE_ALLOW = allowList()
const nodeAllowed = (t: string) => NODE_ALLOW === null || NODE_ALLOW.some((a) => t === a || t.startsWith(a))
if (NODE_ALLOW && NODE_ALLOW.length) console.log(`[node-capability] 节点白名单已生效：${NODE_ALLOW.length} 条（名单外的类型不注册）`)
if (NODE_ALLOW && !NODE_ALLOW.length) console.log('[node-capability] 节点白名单 = none：一个类型都不注册（纯壳档）'
)
import { logger } from './core-logger.ts';
import { validateBoardCapability } from './node-def-schema.ts';
import { COMFY_SCALAR_TO_PORT } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts';
// 4/nodes-24: 触发节点包自装载。registerAllPackages 在注册表就绪后经惰性入口执行, 规避 ESM 循环。
// 包根已固化为 src/node-packages/ 单一目录 (原语 + 板块一 pass, 顺序由不动点重试解掉)。
import { registerAllPackages, syncHiddenNodeTypes, bundledTableAdopted } from '../node-packages/index.ts';
// 档位与「扫盘到没到」两处判断都取自宿主装载器那一份（`isExternalPackagesMode` 全仓只此一支判据）。
// 这一条边是安全的：node-package-host 只 `import type` 本目录的 node-package-usage，运行期不回头。
import { isExternalPackagesMode, packagesRegistered } from './node-package-host.ts';
// 板块节点可选声明 executor (执行语义), 注册能力包时联动注册到执行引擎。
import { setNodeExecutor } from './node-executors.ts';

/**
 * widget 声明词 → 端口类型（contract §13 词表）。
 * 壳把能力包的 widget 首元抄进 input_port_types 时，原来只认 ComfyUI 的大写标量，
 * `text`/`string` 这类合法 widget 词会原样落到端口表，被 K1 报
 * 「输入端口 panel_title 类型非法: text」。这里只做映射，不放宽端口校验、不改包。
 */
const WIDGET_TYPE_TO_PORT: Readonly<Record<string, string>> = {
  ...COMFY_SCALAR_TO_PORT,
  string: 'STRING', text: 'STRING', auto: 'STRING',
  multiline: 'STRING', area: 'STRING', code: 'STRING',
  int: 'INT', integer: 'INT', float: 'NUMBER', number: 'NUMBER', slider: 'NUMBER',
  combo: 'STRING', select: 'STRING',
  bool: 'BOOLEAN', boolean: 'BOOLEAN', toggle: 'BOOLEAN',
  color: 'STRING', file: 'STRING', 'model-select': 'STRING', search: 'STRING', 'vault-select': 'STRING',
  // C01 参数补齐五型：expression/color4/directory 值都是字符串；separator 纯排版（按 STRING 兜底）；
  // button 是触发动作（端口域合法类型 EVENT）
  expression: 'STRING', expr: 'STRING', color4: 'STRING', rgba: 'STRING', directory: 'STRING', dir: 'STRING',
  separator: 'STRING', button: 'EVENT',
}
function widgetTypeToPort(raw: string): string {
  return WIDGET_TYPE_TO_PORT[raw] ?? WIDGET_TYPE_TO_PORT[raw.toLowerCase()] ?? raw
}

// ─── 对话聚合契约 (自包含化: 宿主不再按节点类型名分支) ─────────────────────
/** 一条聊天气泡 (对话栏/聊天窗口的消息项) */
export interface ChatBubble {
  role: string;
  content: string;
  nodeId?: string;
  [k: string]: unknown;
}

/** 包侧钩子入参: 一个节点在一次执行后的全部可见信息 */
export interface ChatNodeCtx {
  node: any;
  /** 该节点本次执行结果 (未执行 = {}) */
  outputs: Record<string, any>;
  /** 节点自身 widget 值 (刻意不合并 data.defaults —— 占位符判定要看用户真正填了什么) */
  widgetValues: Record<string, any>;
  /** 候选集中是否已有模型真实回复 (透传型输出节点据此避免重复气泡) */
  hasReply: boolean;
}

/**
 * 节点在「对话」语义中的角色声明 —— 宿主侧 (page-renderer 聚合气泡 / 输入栏解析发送目标 /
 * 画布运行回显) 从此只读这里, 不再出现节点类型名字面量。缺省 = 不参与对话。
 */
export interface ChatCapability {
  /** input = 用户输入锚点 (输入栏的发送目标); model = 模型产出; terminal = 对话终端输出 */
  role?: 'input' | 'model' | 'terminal';
  /** 画布运行后把该端口的字符串结果回显为节点 lastResult (仅 terminal 有意义) */
  echoPort?: string;
  /** 该节点是否已产出「模型真实回复」: 决定孤儿兜底门禁 + 透传节点去重 */
  replyProduced?: (outputs: Record<string, any>) => boolean;
  /** 未连线兜底准入: 该节点带真实结果时是否收为气泡候选 (主链已产出时宿主不再调用) */
  hasResult?: (ctx: Omit<ChatNodeCtx, 'hasReply'>) => boolean;
  /** 生成气泡; 返回 null = 本节点这次不出气泡 */
  bubble?: (ctx: ChatNodeCtx) => ChatBubble | null;
}

// ─── 能力包类型 ──────────────────────────────────────────────────────────
/** 节点能力包 (一次注册, 三处消费: 画布 canvas / 应用态 app / 使用态 usage / 数据 data) */
export interface BoardCapability {
  type: string;
  canvas?: {
    title?: string;
    icon?: string;
    category?: string;
    color?: string;
    description?: string;
    widgets?: Record<string, unknown>;
    ports?: {
      input?: Record<string, { type?: string; zone?: string; required?: boolean }>;
      output?: Record<string, { type?: string; zone?: string }>;
      tools?: Record<string, { type?: string; zone?: string }>;
      config?: Record<string, { type?: string; zone?: string }>;
    };
    /**
     * ：这一型是**产出端**（跑完它这一轮就有东西可看：成图 / 成视频 / 最终文本），
     * 选区浮窗因此给它一颗 ▶（ComfyUI 的 ExecuteButton 就是按 `OUTPUT_NODE` 筛选中项的，
     * 判据源同样是「契约自己声明」而不是按类型名猜）。
     * 刻意放在 `canvas` 而不是 node.json —— 它是**界面上的一个按钮该不该出现**这件事，
     * 不是数据契约；写进 node.json 就要动镜像对账（verify-canvas-mirror 逐键比 ports/widgets），
     * 而那个判据管的是端口，不是按钮。
     * 没声明的型由 `terminal-nodes.ts` 那条历史兜底继续认（撤掉兜底 = 一屏 ▶ 当场消失，
     * 那是另一种「改了但说不出」）。
     */
    terminal?: boolean;
    /**
     * 复合节点（Houdini HDA 对应物）：节点本身是一棵子图。
     * 画布按容器壳渲染（判据 data.subgraph），引擎递归执行；包侧不再声明普通 ports/widgets。
     */
    subgraph?: Record<string, unknown>;
  };
  app?: { panel?: unknown; [k: string]: unknown };
  // standalone = 声明「可独立渲染」(无需数据接口连线即参与应用态渲染, 如左右栏配置型板块)
  usage?: { block: string; layout?: { sizeKey?: string; dims?: string[]; zone?: string; strategy?: string; height?: number; width?: number; standalone?: boolean }; [k: string]: unknown };
  data?: { defaults?: Record<string, unknown> };
  /** 对话语义角色 (见 ChatCapability) —— 声明后本节点参与使用态消息聚合 */
  chat?: ChatCapability;
  /** 节点包自带的节点定义本体（NodeCodeSpec）：随节点定义下传，包卸载即清 */
  codeSpec?: unknown;
  /** 依赖外部资源时的可用性声明 (合成进 nodeDef.availability, 宿主不再内置类型名映射) */
  availability?: { check: string; reason: string };
  /** STRING/DATA sink 的泛型端口清单 (合成进 nodeDef.sink_generic, 原宿主 SINK_GENERIC_REGISTRY 表) */
  sinkGeneric?: string[];
  /** 退役标记：非空 ⇒ 这一型**不再出现在节点库**（`node-registry.getNodesByCategory` 那条 filters），
   *  但旧图照常加载、照常执行 —— 退役买的是"别让人再拖一颗新的进来"，不是"把别人的图弄坏"。
   *  值本身是给人看的退役理由（必须点名替代者），会随 nodeDef 带下去 (nodes-34 那一条机制)。 */
  deprecated?: string;
  /** nodes-11: 可选执行语义 —— 板块节点参与工作流时的执行器 (透传/副作用/数据转换) */
  executor?: (inputs: Record<string, unknown>, wv: Record<string, unknown>, ctx: unknown) => unknown;
  /** 端口属性流声明（透传到 nodeDef，见 node-port-attributes.ts）：输出端口字段表 / 输入端口消费清单 */
  port_attributes?: Record<string, Record<string, string>>;
  input_attributes?: Record<string, string[]>;
  [k: string]: unknown;
}

// ─── 能力包注册表 ─────────────────────────────────────────────────────────
/** type → capability */
const _capabilities = new Map<string, BoardCapability>();
// type → 注销钩子集 (N7.2: 让 node-registry/renderers 可级联清理各自数据, 三处全清)
const _disposeHooks = new Map<string, Set<() => void>>();

/** 注销某能力包时执行其全部清理钩子 (dsh ctx.effect 语义的跨模块落地) */
function runDisposeHooks(type: string) {
  const hooks = _disposeHooks.get(type);
  if (!hooks) return;
  hooks.forEach((fn) => {
    try { fn(); } catch (e) { logger.warn('NodeCapability', `注销钩子执行失败 [${type}]:`, e); }
  });
  _disposeHooks.delete(type);
}

/**
 * 注册一个节点能力包, 返回 disposer (注销函数)。
 * - N7.2 强校验 (fail-fast): 缺 canvas/app/usage/data 必填段直接抛错;
 * - 重复注册同 type: logger.warn 告警 + 覆盖;
 * - 返回值从 boolean 升级为 disposer `() => void` (对标 dsh event-registry)。
 * @param {{type:string, canvas?:object, app?:object, usage?:object, data?:object}} cap
 * @returns {false | (() => void)} 无效返回 false; 成功返回 disposer
 */
export function registerNodeCapability(cap: BoardCapability): false | (() => void) {
  if (!nodeAllowed(String(cap.type))) return false
  if (!cap || typeof cap !== 'object' || !cap.type) {
    logger.warn('NodeCapability', 'registerNodeCapability 参数不合法: 缺少 type');
    return false;
  }
  const check = validateBoardCapability(cap);
  if (!check.valid) {
    throw new Error(`NodeCapability schema 校验失败 [${cap.type}]: ${check.errors.join('; ')}`);
  }
  // 契约 v1: 端口 zone 违规告警 (warnings 级, 不阻断; ui-56 迁移后升级 fail-fast)
  if (check.warnings && check.warnings.length) {
    for (const w of check.warnings) logger.warn('NodeCapability', `[${cap.type}] ${w}`);
  }
  const duplicated = _capabilities.has(cap.type);
  _capabilities.set(cap.type, cap);
  _registryRev++;
  if (duplicated) {
    logger.warn('NodeCapability', `重复注册覆盖能力包: ${cap.type}`);
  }
  // 板块声明 executor → 联动注册到执行引擎 (执行图可跑含板块节点的数据流)
  if (typeof cap.executor === 'function') {
    setNodeExecutor(cap.type, cap.executor);
    // 级联注销: 能力包卸载时同步移除执行器, 避免幽灵 executor
    if (!onCapabilityDisposed(cap.type, () => {
      try { setNodeExecutor(cap.type, undefined as never); } catch { /* 注销容错 */ }
    })) {
      logger.warn('NodeCapability', `executor 注销钩子注册失败 [${cap.type}]`);
    }
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    _capabilities.delete(cap.type);
    _registryRev++;
    runDisposeHooks(cap.type);
    logger.info('NodeCapability', '注销能力包:', cap.type);
  };
}

/**
 * 注销一个能力包 (等价触发其 disposer)。未注册返回 false。
 * @param {string} type
 * @returns {boolean}
 */
export function unregisterNodeCapability(type: string): boolean {
  if (!type || !_capabilities.has(type)) return false;
  _capabilities.delete(type);
  _registryRev++;
  runDisposeHooks(type);
  logger.info('NodeCapability', '注销能力包:', type);
  return true;
}

/**
 * 注册能力包注销回调 (供 node-registry/renderers/PageLayoutEditor 等跨模块级联清理)。
 * @param {string} type
 * @param {Function} fn
 * @returns {boolean}
 */
function onCapabilityDisposed(type: string, fn: () => void): boolean {
  if (!type || typeof fn !== 'function' || !_capabilities.has(type)) return false;
  if (!_disposeHooks.has(type)) _disposeHooks.set(type, new Set());
  _disposeHooks.get(type)!.add(fn);
  return true;
}

// createCapabilityScope 已收敛为单一真相源 (见 ./capability-scope.ts 叶子模块)。
export { createCapabilityScope } from './core-capability-scope.ts'
/** 取指定类型的节点能力包 (未注册返回 null) */
export function getNodeCapability(type: string | null | undefined): BoardCapability | null {
  loadBoardCapabilities();
  if (!type) return null;
  return _capabilities.get(type) || null;
}

/** 判断某类型是否已注册能力包 */
export function hasNodeCapability(type: string): boolean {
  loadBoardCapabilities();
  return _capabilities.has(type);
}

/** 列出已注册能力包的节点类型 */
export function listNodeCapabilities(): string[] {
  loadBoardCapabilities();
  return [..._capabilities.keys()];
}

/** 注册表是否已定盘（外置档=包注册完成 / bundled=包表已交）：未定盘前 hasBoard 类判据不可信 */
export function boardCapabilitiesReady(): boolean {
  loadBoardCapabilities();
  return _boardsLoaded;
}

/** 注册表修订号：任何注册/注销都 +1 —— 注册表不是响应式数据源，消费方（如应用态 allNodes）拿它当轮询比对键做失效 */
let _registryRev = 0;
export function capabilityRegistryRev(): number {
  return _registryRev;
}

/** 取能力包的 app 段 (应用状态面板描述, 未注册返回 null) */
function capabilityAppFor(type: string) {
  const cap = getNodeCapability(type);
  return cap && cap.app ? cap.app : null;
}

/**
 * 取能力包的 usage 段 (使用状态区块渲染标识, 未注册返回 null) */
function capabilityUsageFor(type: string) {
  const cap = getNodeCapability(type);
  return cap && cap.usage ? cap.usage : null;
}

/**
 * nodes-02-5: 节点替换协议 — 把画布中某个板块节点换成另一能力包节点。
 * 直接改写 node.type / node.data (widgetValues 重置为新手型默认值), 供应用状态替换板块用。
 * @param {Array} nodes 画布节点数组
 * @param {string} nodeId 目标节点 id
 * @param {string} newType 目标能力包类型 (未注册返回 false)
 * @returns {boolean}
 */
function replaceBoardNode(nodes: any[] | null | undefined, nodeId: string, newType: string): boolean {
  const cap = getNodeCapability(newType);
  if (!cap) return false;
  const node = (nodes || []).find((n) => n.id === nodeId);
  if (!node) return false;
  node.type = newType;
  node.data = node.data || {};
  node.data.nodeType = newType;
  node.data.label = (cap.canvas && cap.canvas.title) || newType;
  node.data.widgetValues = { ...((cap.data && cap.data.defaults) || {}) };
  return true;
}

// ─── 能力包 → 节点定义 (画布渲染读 cap.canvas) ──────────────────────────

/**
 * 把能力包的 canvas 段转换为 ALPHA_NODES 风格节点定义,
 * 使 node-registry 的通用组件工厂 (createNodeComponent) 能直接渲染画布节点。
 * data.defaults 作为默认 widget 值的单一真相源, 合并进 widget meta.default。
 * @param {string} type
 * @param {object} cap
 * @returns {object|null} 节点定义 (结构对齐 /object_info)
 */
export function capabilityToNodeDef(type: string, cap: BoardCapability): Record<string, unknown> | null {
  if (!type || !cap) return null;
  const canvas = (cap.canvas || {}) as Record<string, any>;
  const widgets: Record<string, any> = canvas.widgets || {};
  const ports: Record<string, any> = canvas.ports || {};
  // §11 P6：端口可声明 required: true（必连，Houdini opmininputs）—— required 端口仍走 optional 管道
  // （画布渲染/把手 id 不变），但 meta 带 must_wire: true，由 checkRequiredInputs / requiredPortMissing /
  // wireAudit 共同消费（同一格，不另发明字段）。
  const inputs: Record<string, { type?: string; zone?: string; required?: boolean }> = ports.input || {};
  const outputs: Record<string, { type?: string; zone?: string }> = ports.output || {};
  const defaults = (cap.data && cap.data.defaults) || {};

  const required: Record<string, unknown> = {};
  const optional: Record<string, unknown> = {};
  const inputOrder: { required: string[]; optional: string[] } = { required: [], optional: [] };
  const inputPortTypes: Record<string, string> = {};
  const zones: Record<string, string> = {};

  // widgets → input.required (画布上可见控件)
  for (const [name, w] of Object.entries(widgets)) {
    if (!Array.isArray(w) || w.length < 1) continue;
    const meta = { ...(w[1] || {}) };
    if (defaults[name] !== undefined) meta.default = defaults[name];
    required[name] = [w[0], meta];
    inputOrder.required.push(name);
    // 端口类型表只收字符串。combo 的 widget 首元**按渲染契约就是选项数组**
    // (node-widget-renderers.ts:418 起：数组首元 → ProviderModelSelect / allow_custom datalist /
    // AnSelect；字符串首元 + widget_type=combo → 降级文本框)。
    // 原先把 w[0] 原样抄进 input_port_types ⇒ K1 报「输入端口 model 类型非法: gpt-4o,…」，
    // 而这个「非法」其实是合法写法被合成到了错误的表里 —— 修合成，不修节点包。
    // 同一条尺子也要量标量档：`FLOAT` 是**控件档**（渲染器认它），端口域里没有这一格
    // （合法域 = node-def-schema.ts 的 EXTRA_VALID_PORTS，只有 NUMBER）。实测第二起：
    // `wq/data-source` 的 min_coverage ⇒ 整包 K1 不过 ⇒ 那颗节点整套从画布隐形（与 comfyui
    inputPortTypes[name] = typeof w[0] === 'string' && w[0] ? widgetTypeToPort(w[0]) : 'STRING';
  }

  // ports.input → input.optional (纯端口, 不渲染控件, widget_type: none)
  for (const [name, p] of Object.entries(inputs)) {
    // 六次修正 (用户「连接线没有对齐到接口上而是链接在文字上」): 数组**第 0 项必须用端口真实类型**。
    // 此处原来硬编码 'STRING', 与下一行的 input_port_types 取真实类型 (`p.type`) 不一致, 造成
    // 「定义推导的 handle id」与「组件实际渲染的 handle id」不同源:
    // · 渲染端 createHandle 用 `inp.type` (= 本数组第 0 项) → 拼出 `type:messages:STRING`
    // · collectNodeHandleIds 用 `input_port_types[name]` → 推出 `type:messages:JSON`
    // 于是 handle 归一 (normalizeEdgesForNodes) 对边上的 `type:messages:JSON` 判定「已合法」
    // (ids.has 命中) 而跳过修复; 但 DOM 上根本没有该把手 → vue-flow 按 handleBounds 找不到
    // → 端点被画到节点边界/中心 = 用户看到的「线接在文字上而不是接口上」。
    // 实测证据: chat-dialog 的 messages 端口声明 type='JSON', 归一后 e4 的 targetHandle
    // (`type:messages:JSON`) 未被修正, 端点落在节点顶边中点 (flow 583.5,400 = 节点 x+宽/2)。
    const portType = (p && p.type) || 'STRING';
    // zones 与 input_port_types 一律按端口声明记录 —— zones 因此就是「该节点的真接口清单」
    // (生成器同口径: zones 只描述端口，widget 不占把手)。node-registry 据此决定要不要长把手。
    inputPortTypes[name] = portType;
    if (p && p.zone) zones[name] = p.zone;
    // 同名既在 widgets 又在 ports.input (如 LLM调用.user_prompt、聊天输出.text) 时条目只留一份:
    // widgets 侧已写进 input.required 并带 widget_type (决定渲染成什么控件)，端口留痕已在上面记完，
    // 控件行照常长把手。早先两处各写一份 ⇒ 同一节点出现两个同名把手 (实测 LLM调用 两个
    // user_prompt、聊天输出 两个 text)，handleBounds 查找歧义化 ⇒ ui-57 那一族「线接在文字上」。
    if (required[name]) continue;
    const portMeta: Record<string, unknown> = { default: '', widget_type: 'none' };
    if (p && p.required === true) portMeta.must_wire = true;
    optional[name] = [portType, portMeta];
    inputOrder.optional.push(name);
  }

  const outputNames = Object.keys(outputs);
  const outputPortTypes: Record<string, string> = {};
  for (const n of outputNames) {
    outputPortTypes[n] = (outputs[n] && outputs[n].type) || 'STRING';
    if (outputs[n] && outputs[n].zone) zones[n] = outputs[n].zone;
  }

  return {
    name: type,
    display_name: canvas.title || type,
    category: canvas.category || '板块',
    description: canvas.description || '',
    color: canvas.color || '#2D9089',
    icon: canvas.icon || null,
    input: { required, optional },
    output: outputNames.map((n) => outputPortTypes[n]),
    output_name: outputNames,
    input_order: inputOrder,
    input_port_types: inputPortTypes,
    output_port_types: outputPortTypes,
    zones,
    // 自包含化: 包声明的外部依赖可用性与 sink 泛型端口随定义带下去
    // (node-registry.applyNodeAvailability 读 def.availability; port-types 读 def.sink_generic)
    ...(cap.availability ? { availability: cap.availability } : {}),
    ...(Array.isArray(cap.sinkGeneric) ? { sink_generic: cap.sinkGeneric } : {}),
    ...(cap.deprecated ? { deprecated: cap.deprecated } : {}),
    // 包声明的参数界面布局（registerNode 的 parmInterface）：随定义带下去，属性栏/节点页/应用面板共读
    ...(cap.parmInterface ? { parmInterface: cap.parmInterface } : {}),
    // 端口属性流声明（port_attributes / input_attributes）：随定义带下去，引擎输入边界 projectNodeInputs 消费
    ...(cap.port_attributes ? { port_attributes: cap.port_attributes } : {}),
    ...(cap.input_attributes ? { input_attributes: cap.input_attributes } : {}),
    // 包声明的节点定义本体（codeSpec）：执行/外观按同一份定义驱动，壳不内置
    ...(cap.codeSpec ? { codeSpec: cap.codeSpec } : {}),
    // 画布渲染（node-registry.renderCompactBar）据此把同组前缀的多个入口折成一个组口。
    ...(cap.group_ports ? { group_ports: cap.group_ports } : {}),
    // 复合节点：子图随定义带下去，createNodeInstance 会把它落到 data.subgraph
    ...(canvas.subgraph ? { subgraph: canvas.subgraph } : {}),
  };
}

/**
 * 把全部已注册能力包的 canvas 段合并进节点定义字典 (_nodesDef)。
 * 在 node-registry loadNodeDefs() 成功后调用, 与 mergeUiNodeDefs 同模式。
 * N7.1: 能力包优先覆盖 + 冲突显式告警(不再静默跳过) —— 能力包是板块节点唯一定义源。
 * @param {object} nodesDef ALPHA_NODES 字典 (会被原地修改)
 * @returns {number} 实际合并(含覆盖)的数量
 */
export function mergeNodeCapabilities(nodesDef: Record<string, unknown>): number {
  if (!nodesDef || typeof nodesDef !== 'object') return 0;
  let merged = 0;
  const overridden: string[] = [];
  for (const [type, cap] of _capabilities) {
    const existed = !!nodesDef[type];
    const def = capabilityToNodeDef(type, cap);
    if (def) {
      nodesDef[type] = def;
      merged++;
      if (existed) overridden.push(type);
    }
  }
  /* 一次合并就覆盖 ~400 个同名定义，逐条 warn 会把开机时的控制台整个刷满
     （2026-10-13 端到端读数：一次加载 196 条 warning 全挂在这一句上，
     结果是"真该看见的那条报错"埋在几百行噪音里）。
     覆盖这件事照报（N7.1 那条"不再静默跳过"没撤回），只是报成一列名字 + 前六个样本。 */
  if (overridden.length > 0) {
    logger.warn('NodeCapability', `能力包覆盖同名节点定义 ${overridden.length} 个 (后端/网关定义已被能力包接管)，样本: ${overridden.slice(0, 6).join(', ')}${overridden.length > 6 ? ' …' : ''}`);
    logger.info('NodeCapability', `合并能力包节点: ${merged} (其中覆盖同名 ${overridden.length})`);
  }
  return merged;
}

// ─── 板块/面板节点能力包 (N7.4: 定义与注册已拆分至 boards/<id>/) ──────────
// 能力包不再内联于此, 由 boards/*/index.ts (index.ts 定义+自注册 + Board.vue 使用态渲染)
// 经 src/node-packages/index.ts 的 import.meta.glob 自装载后统一进入注册表;
// 下方两常量从注册表按 canvas.category 派生, 保持对存量消费方与单测的兼容导出。

/** 从注册表按 canvas.category 派生能力包字典 ({ type -> cap }) */
function capabilitiesByCategory(category: string): Record<string, BoardCapability> {
  const out: Record<string, BoardCapability> = {};
  for (const type of listNodeCapabilities()) {
    const cap = getNodeCapability(type);
    if (cap && cap.canvas && cap.canvas.category === category) out[type] = cap;
  }
  return out;
}

// 板块/面板插件自装载注册。
// 顶层立即调用在 rollup 循环 (node-capability → nodes/index →
// nodes/<id>/index → registerNodeCapability → node-capability) 拼接顺序翻转时, 访问
// nodes/index 尚未初始化的 boardModules 表 → "Cannot access before initialization" TDZ 白屏。
// 已对原语装载做过同款惰性化; 此处对齐: 首次消费时装载 (彼时循环已解开), 幂等。
let _loadedBoards = 0;
let _boardsLoaded = false;
/** 正在装配中（重入闸）。⚠ 这一格不能省：包体自己的 apply 会反过来叫到本函数，
 *  少了重入闸就是 loadBoardCapabilities → registerAllPackages → 包体 → loadBoardCapabilities → …
 *  一路展开到「Maximum call stack size exceeded」，每一枚包都被跳过（2026-10-21 用户实拍那一屏）。*/
let _boardsLoading = false;
export function loadBoardCapabilities(): number {
  if (_boardsLoading) return _loadedBoards; // 装配过程中的重入：直接回当前读数，绝不再展开一层
  if (!_boardsLoaded) {
    _boardsLoading = true;
    let n = 0;
    try {
      // ⚠ 只有真装到东西才敢落闩。编译期包表是 main.ts 在 boot 里 `await import('bundled-registry')`
      // 才交给池子的，而本函数在 main.ts 的**静态 import 图**上就被叫到（node-editor/log-ui-block.ts 的模块体）
      // —— 那一刻表还是空的。旧写法先落闩再注册 ⇒ 空表被永久锁死，屏上每一块应用形态板都退化成 JSON 兜底
      // 「表到没到」按档位各问每一路自己的口：外置档问扫盘（编译期那张在打包产物里是**无条件**求值的，
      // 拿它当依据就会抢先落闩、把盘上那一张永远挡在门外 —— 量到的正是这一格）。
      const settled = isExternalPackagesMode() ? packagesRegistered() : bundledTableAdopted();
      n = settled ? registerAllPackages() : 0;
      // 装到东西 ⇒ 落闩；一张空表但包表已经交过来（外置档 = 本来就该 0 枚）也落闩，免得每个消费方都重跑一遍。
      // 只有「表还没交过来」那一段不落闩 —— 下一次叫到再试。
      if (n > 0 || settled) {
        _boardsLoaded = true;
        _loadedBoards = n;
        if (n > 0) logger.info('NodeCapability', `节点包自装载注册: ${n} 个`);
      }
    } finally {
      _boardsLoading = false;
    }
  }
  return _loadedBoards;
}

/**
 * ：拉到后端定义表之后重算「兜底包」并刷一遍隐形表。
 * 必须在 `pruneHiddenNodePackages` **之前**叫 —— 剪枝吃的是这张表，先算后剪才对得上账。
 * 走这一层桥接而不是让 node-registry 直接 import 包池：循环依赖那格与上面
 * `registerAllPackages` 同一口径（惰性入口）。
 */
export function syncBackendVisibility(defs: Record<string, { category?: unknown }> | null): number {
  return syncHiddenNodeTypes(defs).length;
}

/** 4 板块节点能力包 (category=板块: 输入栏/对话栏/左侧栏/右侧栏) — 惰性派生 (同上 TDZ 规避) */
let _boardCaps: Record<string, BoardCapability> | null = null;
function getBoardNodeCapabilities(): Record<string, BoardCapability> {
  if (!_boardCaps) { loadBoardCapabilities(); _boardCaps = capabilitiesByCategory('板块'); }
  return _boardCaps;
}
/** N2.6 面板节点能力包 (category=面板: 简介/技能面板/记忆面板/自动化配置) — 惰性派生 */
let _panelCaps: Record<string, BoardCapability> | null = null;
function getPanelNodeCapabilities(): Record<string, BoardCapability> {
  if (!_panelCaps) { loadBoardCapabilities(); _panelCaps = capabilitiesByCategory('面板'); }
  return _panelCaps;
}

// ─── N7.5: 布局声明段表驱动 (boardSizeKey 三处 switch 的单一实现) ────────
// usage.layout 声明: { sizeKey, dims[], zone, strategy }
// 三处 Vue (PageModeView/PageLayoutEditor/AppShellView) 尺寸键均改读此, 消灭 switch。

/** 取能力包 usage.layout (未注册/未声明 → 空对象) */
export function layoutOf(type: string | null | undefined): { sizeKey?: string; dims?: string[]; zone?: string; strategy?: string; standalone?: boolean; width?: number; height?: number } {
  const cap = getNodeCapability(type);
  return (cap && cap.usage && cap.usage.layout) || {};
}

/** 板块区块默认 grid-area (zone 声明) */
export function zoneAreaOfType(blockType: string | null | undefined): string {
  return String(layoutOf(blockType).zone || '');
}

/** 4 板块节点类型 (供应用状态替换板块的选择列表) — 惰性派生 (同上 TDZ 规避) */
function getBoardNodeTypes(): string[] { return Object.keys(getBoardNodeCapabilities()); }
/** N2.6: 面板节点类型 (技能/记忆/简介/自动化) — 惰性派生 */
export function getPanelNodeTypes(): string[] { return Object.keys(getPanelNodeCapabilities()); }

// ─── 暴露调试 API ────────────────────────────────────────────────────────
declare global {
  interface Window {
    AlphaNodeCapability?: Record<string, unknown>;
    /** nodes-37: type → 可读包名 (ContextPanel 显示「使用节点包」用), 未注册回退 type 本身 */
    __NODE_PKG_NAME?: (type: string) => string;
  }
}
if (typeof window !== 'undefined') {
  // 修复 ContextPanel.__NODE_PKG_NAME 从未赋值 → 包名恒显示「内置/未分组」
  window.__NODE_PKG_NAME = (type: string): string => {
    const cap = getNodeCapability(type);
    if (cap && cap.canvas && cap.canvas.title) return cap.canvas.title;
    return type || '未分组';
  };
  window.AlphaNodeCapability = {
    registerNodeCapability,
    getNodeCapability,
    hasNodeCapability,
    listNodeCapabilities,
    capabilityAppFor,
    capabilityUsageFor,
    replaceBoardNode,
    get BOARD_NODE_TYPES() { return getBoardNodeTypes(); },
    capabilityToNodeDef,
    mergeNodeCapabilities,
    get BOARD_NODE_CAPABILITIES() { return getBoardNodeCapabilities(); },
  };
}
