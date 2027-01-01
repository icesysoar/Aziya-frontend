// @ts-nocheck
//；platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/* node-registry.js — vue-flow 节点定义加载器与组件注册表；从后端 /object_info 获取 ALPHA_NODES, 为每个节点类型创建 Vue 组件, 注册到 vue-flow 画布；节点类型: 通用节点 (6 个): 参数, Python, Switch, ForEach, Merge, Display · 原子节点 (18 个): 数据源, 提交回测, ... (node_defs/*.json) · 共 24 个；ALPHA_NODES 结构 (来自 /object_info)，每个类型名下带：input: { required: {...}, optional: {...} } · output: ["DATA"] · output_name: ["DATA"] · input_order: { required: [...], optional: [...] } ·；name, display_name, category, description, color, api_endpoint, exec_func ·；input_port_types: { dataset_id: "STRING", ... } · output_port_types: { DATA: "DATA" } · port_types: { 完整端口类型表 } */

import { defineComponent, h, ref, reactive, markRaw, computed } from 'vue';
import { useVueFlow } from '@vue-flow/core';
import { ZONES, defShowsInputHandle, familyOf, getPortCardinality, portHandleId, requiredPortMissing } from './node-port-types.ts';
// ④ 一族一颗点的位置尺（纯函数，只依赖 port-types）：把手全留、同族叠在同一格
import { portSlotPositions } from './node-port-family-slots.ts';
import { portAllowsMultiple } from './node-port-shape.ts';
import { countPortEdges } from './node-port-edge-count.ts';
import { isNodeBypassed } from './node-bypass.ts';
// 静音（别人那张图上带的 `mode:4`，导入时写成 `data.muted`）：引擎那一半在 node-bypass.ts 已生效；这三处挂类点是**屏上**那一半 —— 一颗亮着却不执行的颗，用户读到的就是「界面在说反话」；压暗复用忽略那一条现成的规则（所以静音也挂 `alpha-node--bypassed`），牌面文字由 CSS 里那条；组合选择器换成「静音」。**刻意不再写一套灰罩**：那条锁自己的验牙会被我多出来的 color-mix 弄红；详见 .aziya/tasks/board.md 的
import { isNodeMuted } from './node-bypass.ts';
// 节点图标色单一口径：用户选色 > 包声明色 > Houdini default.nodecolors 类型色 > CSS 中性灰；只写 --node-color，不碰板体 --node-bg（v25 素板裁定）
import { resolveNodeColor } from './node-type-color.ts';
import { dispatchNodeFlagToggle } from './node-flag-family-wiring.ts';
// 收起态瓦片：形状与旗标语义来自 Houdini 的外观蓝图（lib/node-tile.ts 只给判据，颜色在 CSS）；—— 瓦片拼装（renderNodeTile）已搬进 nodes/node-tile-view.ts 共享件，本文件只取件；助手活动可视链路（用户 2026-10-05）：机器面/接管助手正在操作本节点 → 标题高亮；状态源 = 后端 /api/run/activity 的前端单例轮询（composable 模块级单例，与 AppTopShell 同一份）；⚠️ 这里只接 `isNodeOperating(id)`（**按键粒度**），刻意不接那份整页状态 ref：卡片渲染函数读一个 ref 就等于给全部 N 张卡注册依赖，而那条轮询每 3 秒回一次 ——；换一次引用就是一次全画布重渲染（用户 2026-10-05 报「切工作流卡、顶部滑块卡、整体很卡」；的主因之一）。按键索引只有真变（换节点/收工）才惊动涉及的那一两张卡；顶栏那种**面板级**消费方（就一处 tab 列表）读整份 ref 才是正确用法，两者刻意分开
import { isNodeOperating } from '../node-packages/agent/core/composable-use-assistant-activity.ts';
import { applyH6AliasDeprecation } from './h6-canonical-alias.ts';
import { h6ShellAppearanceOf } from './h6-preset-appearance.ts';
// nodes-10: 可用性门求值核心 (TTL 缓存 + 抖动容错)
import { evaluateAvailability } from './core-availability.ts';
// 未注册类型统一走 Houdini 板形制的错误卡，不再落到 Vue Flow 默认白卡
import { getMissingNodeComponent } from './node-error-card.ts';
// 环境快照版本号: 消费方 (节点库角标) 靠它即时重探, 定义见 availability.ts
export { availabilityEpoch } from './core-availability.ts';

// ─── 区域枚举 (Z3 区域化端口协议, ZONES 来自 port-types.js) ─────────────；zone 决定端口贴在节点的哪条边, 以及连线时的跨区匹配规则；main    主内容区 (如聊天窗)            — 输入贴顶 / 输出贴底 (现状默认)；top     顶栏区                          — 贴顶边；left    左侧栏区                        — 贴左边；right   右侧栏区                        — 贴右边；bottom  底部输入区                      — 贴底边；overlay 浮窗/弹层区                    — 输入贴顶 / 输出贴底 (现状默认)

// 取端口所属 zone, 缺省 main. nodeDef.zones 是 { 端口名: zone } 映射；第三个参数 dir ('target' | 'source') 是给**同名又进又出**那一形准备的：`zones` 这张表按端口名记、不带方向（node-capability.ts 的 :313 写输入、；327 写输出，输出那趟跑在后面），所以一个名字既是进口又是出口时，表里只剩输出的那一条。ComfyUI 原版就是这样：`/object_info/SaveImage` 实测；`input.required.images = IMAGE` 且 `output_name = ["images"]` —— 进出同名同类型，不是我们自己发明的（2026-10-08 实拍）；后果是进口的 'top' 被出口 'bottom' 覆盖 ⇒ 两点都贴底边、且按 index/total 算出同一个 left 偏移，画布上叠成一枚 = 用户报的「接口反了」；判据只有一条，且只在「确实同名」时才让这条不可读的数据靠边站：回落到 'main'，而 main 对本仓默认方位的定义就是「输入贴顶 / 输出贴底」；（node-widget-renderers.ts:26-27，也就是用户说的上方输入、下方输出）。不改数据、不迁移任何 node.json
export function portZoneOf(nodeDef, portName, dir) {
  if (!nodeDef || !nodeDef.zones) return 'main';
  if (dir === 'target' && isSharedInOutPortName(nodeDef, portName)) return 'main';
  return nodeDef.zones[portName] || 'main';
}

/** 这个端口名是否同时出现在「进」与「出」的名单里（zones 表因此不可按名字反推方向） */
function isSharedInOutPortName(nodeDef, portName) {
  if (!nodeDef || !portName) return false;
  const io = nodeDef.input_order || {};
  const inNames = [].concat(io.required || [], io.optional || []);
  const outNames = Array.isArray(nodeDef.output_name) ? nodeDef.output_name : [];
  return inNames.includes(portName) && outNames.includes(portName);
}

/* 该输入条目要不要长把手 —— 直接复用 port-types 的同一判据，**不在此另写一份**：本文件用它决定渲染哪些把手，collectNodeHandleIds 用它决定发哪些 handle id；两边必须同进同退，否则指向已消失把手的旧边会被误判「已合法」而不去修；口径详见 port-types.ts:defShowsInputHandle（能力包只认 canvas.ports 声明的端口；配置项 model/temperature/show_* 渲染控件但不占接口；无 zones 的老式后端定义维持原行为） */
const inputShowsHandle = defShowsInputHandle;


// 读节点运行锁（isNodeLockedInline）已搬进 nodes/node-tile-view.ts —— 瓦片渲染抽成共享件；时一起走（renderCompactBar 与蓝图壳共读一份，不再各写一行；那边注释有搬家的原因）
/* 节点 → Board CapBlock 薄桥 (与 node-form.toNodeCapBlock 等价)；nodes-66: widgetValues 兜底合并 capability.data.defaults (与 page-renderer；mergeWidgetDefaults 同语义) —— 历史/种子节点 widgetValues={} 时右栏等配置板块；永远「暂无分区」。实例值覆盖默认值 */
function toNodeCapBlockInline(nodeId, blockType, nodeData) {
  const cap = getNodeCapability(String(blockType || ''));
  const defaults = (cap && cap.data && cap.data.defaults) || {};
  return {
    id: String(nodeId || ''),
    nodeId: String(nodeId || ''),
    blockType: String(blockType || ''),
    title: nodeData && nodeData.title != null ? String(nodeData.title) : '',
    widgetValues: { ...defaults, ...((nodeData && nodeData.widgetValues) || {}) },
  };
}

// ─── nodes-13: 应用形态 Board 渲染器异步解析 ──────────────────────────────；nodes-66 PM 十次迭代: 实现整体抽到 ./board-renderers.ts —— 节点态与应用态必须共用；同一条解板链路, 而实现若留在本文件, 内容组件 (node-content) 取用它就会与 node-registry；形成 ESM 环 (rollup 环内 TDZ 历史上两次造成白屏)；⚠️ 必须 import 后再 export (不能用 `export {} from` —— 那种写法不建立本地绑定；本文件后面 renderAppFormShell 调用处会拿到 undefined)
import { resolveBoardRenderers, getBoardRendererFromCache } from './node-board-renderers.ts';
export { resolveBoardRenderers, getBoardRendererFromCache };
// 节点内容统一组件 (nodes-66 PM 十次迭代 Part 1): 与 node-capability / widgets 同为 .ts 模块；→ 不拖入 .vue (node:test 直跑安全); 依赖单向 (node-content 不 import 本文件)；本文件把"节点定义查询 + widget 渲染器"注入给它 (依赖倒置), 于是两态的内容与配置控件；逐控件同源, 且不产生 ESM 环；⚠ `nodeDataRevMap` 不在这里取：那一份的真家在 `node-data-rev.ts` 这片叶子（下面 142 行那条 import）；两边都写就把同一个绑定声明了两次 ⇒ **模块解析当场 SyntaxError**（实测：`Identifier 'nodeDataRevMap'；has already been declared`），而 node 是"加载即报错"—— mock 后端起不动 ⇒ 前端拿不到工作流名单；界面读起来就是"所有工作流都空白"。2026-10-06 那次整合把两条 import 都留下了，就是这么坏的；这条由锁 `mock-real-boot.test.ts` 钉着（真起一个后端 + 应答 /api/agents），别再靠肉眼扫
import { setNodeContentHost, resolveNodeTitle, nodeDisplayNames, nodeDataRev } from './node-content.ts';
import { wireInputValues } from './core-wire-values.ts';

// 属性栏/参数区也要说得出「这格被外壳接管了」—— 接管判据只有一份（subgraph-interface；的 widgetTakeover，经 store 接上响应式），这里只是把它递给 node-content，不在那边重算一遍
let takeoverDegraded = false;
const assetVariantRegistry = defaultAssetVariantRegistry();
setNodeContentHost({
  getNodeDef,
  createWidget,
  // 2026-10-26 统一接管：配置表单（无 usage.block 的节点在应用态走它）的连线判据也走；同一份共享索引 —— 与画布 isWidgetConnected 同一条真相，不再「应用态恒没连」
  isWidgetConnected: (nodeId, widgetName) => {
    try {
      return countPortEdges((useUiStore().edges || []) as unknown[], nodeId, widgetName, 'target') > 0;
    } catch (e) {
      // 无活动 pinia（进程内直跑/单测）⇒ 视作未连线，不假装接管（与 takeoverOf 同一退法）
      return false;
    }
  },
  // 蓝图壳判定递给 node-content（图标键只在 node-icon-key.ts 定义一处；画布瓦片靠宿主递 iconOverride、其余几处靠这一格 —— 两边必须指向同一枚立方体）
  isBlueprintType: (type) => isBlueprintUuid(String(type || '')),
  // Board 只读输入口：边表是当前画布真相，上游值取最近一次出口值（含能力包实时发布的出口值）
  inputsOf: (nodeId) => {
    try {
      return wireInputValues(String(nodeId || ''), useUiStore().edges || [], (sourceId) => outputsOf(sourceId));
    } catch (e) {
      return {};
    }
  },
  takeoverOf: (nodeId, name) => {
    try {
      return useCanvasNavigationStore().widgetTakeoverOf(nodeId, name);
    } catch (e) {
      // 没有活动 pinia（进程内直跑、非组件上下文）⇒ 退成「不在任何子图里」，不是报错也不是假接管
      if (!takeoverDegraded) {
        takeoverDegraded = true;
        logger.info('node-registry', '拿不到子图导航 store，属性栏的接管标记这一轮不显示:', e);
      }
      return null;
    }
  },
  // M4-b：属性栏按资产类型列变体；套用时原地写回真相源并 bump，画布/面板同帧跟上
  variantsOf: (node) => {
    const type = String(node?.type || (node?.data as any)?.nodeType || '')
    if (!type) return []
    return assetVariantRegistry.list(type, (node?.data as any)?.assetVersion)
  },
  applyVariant: (node, variantId) => {
    const id = String(node?.id || '')
    const type = String(node?.type || (node?.data as any)?.nodeType || '')
    if (!id || !type) return
    const variant = assetVariantRegistry.get(type, variantId, (node?.data as any)?.assetVersion)
    if (!variant) return
    try {
      const target = (useUiStore().nodes || []).find((n: any) => String(n.id) === id) as any
      if (!target) return
      const next = applyAssetVariant(target, variant)
      if (!target.data) target.data = {}
      Object.assign(target.data, next.data)
      bumpNodeDataRev(id)
    } catch (e) {
      logger.warn('node-registry', '套用资产变体失败:', id, variantId, e)
    }
  },
});

import { nodeStatus, nodeProgress, nodeErrorText, outputsOf } from './core-execution-status.ts';
// 2026-10-05 助手远程操控：节点级「谁在操作」高亮（WS node_agent_op → agent-op-status.ts）
import { agentOps } from '../node-packages/agent/core/agent-op-status.ts';
// 2026-10-05 性能收口：卡片按节点读 data 修订号（写哪颗只有那颗重 diff，不再 O(N)）
import { nodeDataRevMap, bumpNodeDataRev } from './node-data-rev.ts';
import { applyAssetVariant, defaultAssetVariantRegistry } from './shell-asset-variants.ts';
// G2: 运行时注入插件节点的执行器 (D2 提供 setNodeExecutor)
import { setNodeExecutor, NODE_EXECUTORS } from './node-executors.ts';
// G2: 从已 definePlugin 的插件注册表中读取节点定义并合并到节点库
import { listPlugins } from './core-plugin-sdk.ts';
import BlueprintContainerNode from './node-blueprint-container-node.ts';
// 共享瓦片（renderCompactBar 与蓝图壳同一颗瓦片）：isNodeLocked 也从那儿来（原 isNodeLockedInline）。
import { renderNodeTile, isNodeLocked } from './node-tile-view.ts';
import { multiInputRailHandleStyle, multiInputRailCurvePath } from './node-multi-input-rail.ts';
// 子图下钻视图里的「连入 / 连出」两块（派生件，不进文档）
import SubgraphIONode from './node-subgraph-io-node.ts';
import { useCanvasNavigationStore } from './node-canvas-navigation.ts';
import { SG_INPUT_NODE_TYPE, SG_OUTPUT_NODE_TYPE } from './node-subgraph-interface.ts';
import { useNodeResize } from './composable-use-node-resize.ts';
// nodes-13: 双形态读/薄桥 内联实现, 见 createNodeComponent；(原注「node-registry 不能 import .ts 模块」已失效 —— TS 化 + Node 26 strip-types 后；本文件已静态 import 多个 .ts 模块, 见上行 useNodeResize / 下行 widgets)；ui-57-1: 尺寸链唯一实现（替代本文件内自写的 `Number(props.data.width) > 0` 判空）
import { resolveDeclaredSize } from './node-size.ts';
// nodes-13 V1: 应用形态就地渲染复用使用态渲染器 (capability-renderers)；⚠️ 不能顶层静态 import —— capability-renderers.ts 内联 import 了 8 个 Board.vue；顶层静态依赖会让纯 Node(node:test)/vite 两条路径都拖入 .vue 解析 (Node 不认 .vue → ERR_UNKNOWN_FILE_EXTENSION)；因此改在渲染到 app 形态时异步 import() + ref 持有组件 (vite 能解析 .vue; node:test 顶层不触发动态加载)；自定义 widget 控件 (修复 combo 点击冲突 + slider 样式对齐设计稿)；超行数文件治理: 端口/图标/widget VNode 渲染助手拆至 node-widget-renderers.ts (单向依赖, 无环)
import { createWidget, createHandle, createWidgetHandle, portLeft } from './node-widget-renderers.ts';
// 端口带角度锚点（Houdini NodeShapes inputs/outputs）：2026-12-18 用户拍板全形状启用
//（形状取 data.shape 覆写或类型查表）；N>M 沿模板压缩、无表形状回标准模板，见 anchorForPort v2。
import { shapeForNodeType } from './node-shape-registry.ts';
import { anchorForPort, anchorHandleStyle } from './node-port-anchors.ts';
// 第③笔：节点详细说明的问号悬浮件。文案唯一取法住 node-help.ts（一片叶子，零 import）；瓦片上那枚「?」（与 +/∨ 两颗圆钮）已随 2026-10-30 用户红叉令整枚退役 —— 内容入口是**双击瓦片；（判据与去向记在 `nodes/node-tile-view.ts:107-109`）。连带两枚 import 一起摘掉：恒瓦片换代后这文件里既没有那颗问号的挂载点，也没有取说明函数的调用点（现读各只剩 import 行）；留着就是"声明还挂在已拆掉的那个宿主上"，下一个人会照注释以为画布标题栏还有一枚问号；详细说明这一件本身没退役：它仍由属性栏/配置表单那一头挂（`node-content.ts:374`）；取法仍是同一份 `node-help.ts:helpTextOf` —— 一头挂，就不会出现两边各写一份迟早漂开；nodes-52/nodes-53: UI 复合体 / PB1 / 自动化动作 / consumer 四套集中定义已全部迁至；nodes/<slug>/node.json (经 /object_info 装配) —— 顶层不再有任何 mergeXxxNodeDefs；N2.1: 节点能力包 (一次注册三处消费) — 画布渲染读 cap.canvas
import { mergeNodeCapabilities, getNodeCapability, capabilityToNodeDef, layoutOf, listNodeCapabilities, syncBackendVisibility } from './node-capability.ts';
import { setRegistrationProbe } from './node-package.ts';
// 未装载节点包 ⇒ 其节点类型整套隐形 (表由 src/node-packages/index.ts 每次池变化后重算推入)
import { isHiddenNodeType, hiddenNodeTypes } from './sys-package-enablement.ts';
import { logger } from './core-logger.ts';
import { useToastStore } from './ui-toast.ts';
// 2026-09-13 (编辑态节点可交互): app 形态就地 Board 需拿到 isRunning 以对齐应用态禁用发送钮
import { useUiStore } from './ui-store.ts';
// K1: 节点定义 schema 校验
import { validateNodeDefs } from './node-def-schema.ts';
// D4: 节点场合分层（geo 对象容器 / SOP 子网算子 / 其它场合）
import { NODE_CONTEXTS, contextOfNodeType, isNodeContext, registerNodeContext } from './node-context.ts';
// 壳内置通用节点 (合并/循环/分裂): 定义住 core-nodes.ts, 每次加载合并进 _nodesDef (执行器已在 NODE_EXECUTORS)
import { nodeDefs as coreNodeDefs } from './core-nodes.ts';
// D3: geo 容器执行器注册（定义随 core-nodes 合并进 _nodesDef，执行器随模块加载进 NODE_EXECUTORS）
import { registerGeoContainerExecutor } from './geo-container-node.ts';
// S 批：REST 一律绝对地址（避免依赖 dev proxy，脱离 dev 时相对地址打 :5173 达 8787 后端失败）
import { getHttpBase } from './core-connection-config.ts';
// 图像产物条（nodeOutputRefs/renderNodeOutputStrip）已随 2026-10-30「恒瓦片」裁定退役；（Board/独立页自己的产物区还活着）—— 识别口径仍归 lib/comfy-output-refs.ts，消费方在那里
const REST_BASE = (typeof process !== 'undefined' && process.env && process.env.ALPHA_REST_BASE) || getHttpBase();

// 登记对账探针 (决议 #3): 每个包 apply 前后取能力表键集合差 = 它实际贡献的**节点类型名**；与 manifest.types 不平即拒绝装载。只取能力表、不取使用态渲染器表 —— 渲染器键 (usage.block)；是板块内部标识，节点库隐形只认类型名，把渲染器键也要求进清单属于凭空加契约；挂在 node-registry 而非 node-package —— 后者 import 注册表会接上 node-capability →；node-packages/index → node-graph → node-package 的回边
setRegistrationProbe(() => listNodeCapabilities());
registerGeoContainerExecutor(); // D3: geo 容器执行器注册（idempotent；与 core-nodes 的 def 合并配对）

// ─── 自定义组件映射 (优先级高于默认组件工厂) ──────────────────────────；2026-09-24 旧文档兼容退役: 参数(ParameterNode) / Python(PythonNode) 两个特例组件随其执行器删去；使用 markRaw 包装避免 Vue 对组件做无用的响应式代理 (vue-flow 要求)
const _customComponents = {
  // nodes-14 V4: 实例型容器 (节点 data.subgraph 即实例子图, 复用 BlueprintContainerNode 壳渲染 + 双击下钻)
  '容器': markRaw(BlueprintContainerNode),
  // 子图下钻里的两块接口（同一组件两种方位，靠 data.dir 分）；它们不是能力包类型、没有 node.json，所以只在这张组件表里出现；节点库列不出来是刻意的；—— 用户不该能从库里拖一颗「连入」出来（那东西只有在下钻视图里、由接口段派生才有意义）
  [SG_INPUT_NODE_TYPE]: markRaw(SubgraphIONode),
  [SG_OUTPUT_NODE_TYPE]: markRaw(SubgraphIONode),
};

// 蓝图容器节点 (Q4): 用于 type 为蓝图 UUID 的节点, 单例组件
const _blueprintComponent = markRaw(BlueprintContainerNode);

/* 容器渲染器（画布上唯一那一份「壳 + 顶边入 / 底边出 + 双击下钻」的形状）；为什么要把组件本身交出去：`getNodeComponent(type)` 只拿得到类型名，而「这颗节点是不是容器」；判的是**节点数据**（`data.subgraph`）—— 那个判断只能由拿着图的那一层（CanvasPanel 的 nodeTypes）做；它需要的是组件，不是又一个类型键。`auto.retry` / `auto.if` / `auto.foreach` 这一族；就是这么从「普通能力卡」换成容器壳的：不换的话壳上一格把手都长不出来，用户接不了线也进不去重试体 */
export function getContainerComponent() {
  return _blueprintComponent;
}

/* 判断节点类型名是否是蓝图 UUID (与 alpha_nodes.py validate_prompt 一致)；显式规则: 严格匹配 UUID 格式 (8-4-4-4-12 十六进制), 不再按长度/连字符猜测；避免把「长得像的串」误判为蓝图 (反例: 非 hex 的 36 位 4 连字符串)；@param {string} nodeType；@returns {boolean} */
const BLUEPRINT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isBlueprintUuid(nodeType) {
  if (!nodeType || typeof nodeType !== 'string') return false;
  return BLUEPRINT_UUID_RE.test(nodeType);
}

// ─── 节点组件缓存 ───────────────────────────────────────────────────────
const _componentCache = new Map();  // nodeType -> Vue Component

// ─── 节点定义缓存 ───────────────────────────────────────────────────────
let _nodesDef = null;  // /object_info 返回的完整定义

// G2: 已注册插件的节点类型记录 (pluginId -> [nodeType,...])，用于注销时精准清理
const _pluginNodes = new Map();
// T6.1: 任意 UI 区块=节点 注册通道 — 符号 type → { component, label, category, inputPorts, outputPorts, color }
const _uiBlocks = new Map();

/* G2: 判断某节点类型是否已注册（供插件 manifest 冲突检测）；@param {string} type；@returns {boolean} */
export function hasNodeType(type) {
  return !!(type && _nodesDef && _nodesDef[type]);
}

/** 已注册（可用）节点类型快照：与 hasNodeType / getNodeDef 同一份 _nodesDef（已按未装载节点包剪枝）。
 *  资产级缺依赖判定（G9）按它现算「装了什么类型」——不能只读 NodeRegistry，真实运行期节点类型主要以本表为准。 */
export function registeredNodeTypeIds(): string[] {
  return _nodesDef ? Object.keys(_nodesDef) : [];
}

// ─── nodes-53: normalizeLegacyNodeDef 已退役 ──────────────────────────────；该运行时补丁 (ui 九轮) 的存在理由 = 四套集中定义用 ComfyUI 风格 `widget_values`；(consumer-nodes / pb1-node-defs / automation-node-defs / ui-node-defs)；nodes-52 + nodes-53 把四套全部迁成 nodes/<slug>/node.json 标准契约后, 全库已无；widget_values 风格定义 → 补丁零命中, 整体删除 (回归守卫: tests/unit/node-standard-unify.test.ts)

/* G2: 把已 definePlugin 的插件节点定义并入 _nodesDef，并用 setNodeExecutor 注册执行器；若 _nodesDef 尚未加载（null），则跳过（待 loadNodeDefs 后由 mergePluginNodes 合并）；@param {object} plugin { id, nodes:[{type,def,executor}] }；@returns {string[]} 实际并入的节点类型列表 */
export function registerPluginNodes(plugin) {
  if (!plugin || !Array.isArray(plugin.nodes)) return [];
  if (!_nodesDef) return []; // 尚未加载基础定义，稍后由 mergePluginNodes 处理
  const merged = [];
  for (const n of plugin.nodes) {
    if (!n || !n.type) continue;
    _nodesDef[n.type] = n.def;
    syncNodeContext(n.type, n.def);
    if (typeof n.executor === 'function') {
      setNodeExecutor(n.type, n.executor);
    }
    _componentCache.delete(n.type); // 失效缓存，下次 getNodeComponent 重建
    merged.push(n.type);
  }
  _pluginNodes.set(plugin.id, merged);
  logger.info('NodeRegistry', '插件注册:', plugin.id, '节点', merged.join(', '));
  return merged;
}

/* G2: 注销插件节点（启停中的「停」）；@param {string} pluginId */
export function unregisterPluginNodes(pluginId) {
  const types = _pluginNodes.get(pluginId);
  if (!types) return;
  for (const t of types) {
    if (_nodesDef) delete _nodesDef[t];
    delete NODE_EXECUTORS[t];
    _componentCache.delete(t);
  }
  _pluginNodes.delete(pluginId);
  logger.info('NodeRegistry', '插件注销:', pluginId);
}

/* G2: 合并所有已 definePlugin 的插件节点（在 loadNodeDefs 之后调用） */
function mergePluginNodes() {
  if (!_nodesDef) return;
  for (const plugin of listPlugins()) {
    registerPluginNodes(plugin);
  }
}

// ─── T6.1: 任意 UI 区块 = 节点（注册通道）─────────────────────────────
/* 把任意 UI（Vue 组件）注册为画布上可拖拽、可连线的节点：注入节点定义(→ 节点库/palette + getNodeDef/getNodesByCategory) +；绑定自定义组件(→ _customComponents 高优先级渲染)；注册可先于 /object_info 加载（挂起，loadNodeDefs 后由 applyUiBlocks 合并）；@param {string} type 节点类型名（画布上唯一）；@param {{component:Object, label?:string, category?:string, description?:string, inputPorts?:string[], outputPorts?:string[], color?:string}} block；@returns {boolean} */
export function registerUiBlock(type, block) {
  if (!type || !block || !block.component) {
    console.warn('[NodeRegistry] registerUiBlock 参数不合法:', type);
    return false;
  }
  _uiBlocks.set(type, block);
  applyUiBlock(type, block); // _nodesDef 未就绪时 applyUiBlock 内自动跳过，待 loadNodeDefs 合并
  logger.info('NodeRegistry', 'UI 区块注册为节点:', type, block.label || '');
  return true;
}

/** 注销已注册的 UI 区块节点 */
export function unregisterUiBlock(type) {
  if (!_uiBlocks.delete(type)) return false;
  if (_nodesDef) delete _nodesDef[type];
  delete _customComponents[type];
  _componentCache.delete(type);
  return true;
}

/** 列出已注册的 UI 区块节点（供 UI 侧展示/清点） */
export function listUiBlocks() {
  return [..._uiBlocks.entries()].map(([type, b]) => ({
    type,
    label: b.label || type,
    category: b.category || 'UI 区块',
  }));
}

/** 把单个 UI 区块注入 _nodesDef + _customComponents（画布渲染/库可见） */
function applyUiBlock(type, block) {
  if (!_nodesDef) return; // 定义未加载，注册挂起，loadNodeDefs 后由 applyUiBlocks 统一合并
  const inputs = (block.inputPorts || []).map((p) => [p, { type: 'STRING' }]);
  const outputs = (block.outputPorts || []).map((p) => [p, { type: 'STRING' }]);
  _nodesDef[type] = {
    name: type,
    display_name: block.label || type,
    category: block.category || 'UI 区块',
    description: block.description || '',
    color: block.color || '#2d9089',
    input: { required: Object.fromEntries(inputs) },
    output: { required: Object.fromEntries(outputs) },
    input_order: { required: block.inputPorts || [] },
    output_order: block.outputPorts || [],
  };
  _customComponents[type] = markRaw(block.component);
  _componentCache.delete(type);
}

/** loadNodeDefs 之后调用：把挂起/已注册的 UI 区块全部合并进节点定义 */
function applyUiBlocks() {
  if (!_nodesDef) return;
  for (const [type, block] of _uiBlocks) applyUiBlock(type, block);
}


/* 按「未装载节点包」剪枝节点定义字典：被卸载/禁用的包，其节点在界面上必须**不存在** ——；节点库不列、属性面板无从取定义。既剪 /object_info 端上来的 (node.json 在盘上，后端照样喂)；也剪能力包合并进来的；同时删组件缓存：`_componentCache` 不清的话，画布上已放置的节点仍拿旧组件渲染；就是用户看到的「卸了还显示之前的节点」；@returns 本次剪除的类型数 */
export function pruneHiddenNodePackages(nodesDef) {
  if (!nodesDef || typeof nodesDef !== 'object') return 0;
  const hidden = hiddenNodeTypes();
  if (hidden.length === 0) return 0;
  let pruned = 0;
  for (const type of Object.keys(nodesDef)) {
    if (!isHiddenNodeType(type)) continue;
    delete nodesDef[type];
    _componentCache.delete(type);
    pruned++;
  }
  if (pruned > 0) logger.info('NodeRegistry', `按未装载节点包剪除 ${pruned} 个节点定义 (库与画布同时隐形)`);
  return pruned;
}

/* 加载节点定义 (fetch /object_info)；@param {boolean} forceRefresh 强制刷新缓存；@returns {Promise<Object>} ALPHA_NODES 字典 */
let _nodesDefInflight = null;

export function loadNodeDefs(forceRefresh = false) {
  if (_nodesDef && !forceRefresh) {
    // 命中缓存也要重剪: 禁用集可能在缓存建立之后才变 (面板卸包 → 用户再点「刷新节点定义」)
    pruneHiddenNodePackages(_nodesDef);
    return Promise.resolve(_nodesDef);
  }
  // 在途去重: 缓存要到 await 之后才落，所以首屏多个消费方并发进来时全都没命中 ——；实测一次加载发两次 /object_info、并把 mergeNodeCapabilities 跑两遍（约 400 条；「能力包覆盖同名节点定义」告警 + 两次整包 JSON 解析）。forceRefresh 是刻意刷新，不并流
  if (!forceRefresh && _nodesDefInflight) return _nodesDefInflight;
  const p = loadNodeDefsNow(forceRefresh).finally(() => {
    if (_nodesDefInflight === p) _nodesDefInflight = null;
  });
  if (!forceRefresh) _nodesDefInflight = p;
  return p;
}

// I 批（2026-11-05 用户裁定）：复刻族同 comfyClass 的「同一类型只在一处暴露」——主 krea2r，副 qwen21r 隐出库；两包类型 id 带族前缀，注册表键本就不冲突；重复只发生在节点库列表。deprecated 在全仓唯一的运行期；消费点就是 getNodesByCategory 那条 continue（nodes-34）：画布既有节点（组件预创建不筛）、；getNodeDef（执行/导出/属性栏不筛）全不受影响，pack 内 node.json/executor 零改动；⚠ Label 刻意**不在**表内：盘上工作流仍有 qwen21r/Label 实例在用（replica-duplicate-exposure.test.ts；的盘扫格钉着现读数），口径是「有 1 颗在用就不隐」。收敛表扩容时先看那条锁
const REPLICA_DUPLICATE_EXPOSURE: Array<[string, string]> = [
  ['qwen21r/PreviewImage', 'krea2r/PreviewImage'],
  ['qwen21r/AIO_Preprocessor', 'krea2r/AIO_Preprocessor'],
]
function markReplicaDuplicateExposure(nodesDef: Record<string, any>): void {
  for (const [secondary, primary] of REPLICA_DUPLICATE_EXPOSURE) {
    if (!nodesDef[primary] || !nodesDef[secondary] || nodesDef[secondary].deprecated) continue
    nodesDef[secondary].deprecated = `已由 ${primary} 收敛暴露（同 comfyClass 只在一处列出，I 批裁定）；本型画布/执行/导出不受影响`
  }
}

/** 把壳内置通用节点 (core-nodes) 的定义合并进 _nodesDef；已存在的同名类型不覆盖 (包/能力包可遮蔽内置) */
function mergeCoreNodes(nodesDef) {
  if (!nodesDef || typeof nodesDef !== 'object') return;
  for (const [type, def] of Object.entries(coreNodeDefs || {})) {
    if (nodesDef[type]) continue; // 已有定义优先 (能力包/插件可覆盖内置)
    nodesDef[type] = def;
  }
}
async function loadNodeDefsNow(forceRefresh = false) {
  try {
    const resp = await fetch(`${REST_BASE}/object_info`);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    _nodesDef = await resp.json();
    logger.info('NodeRegistry', '加载节点定义成功, 共', Object.keys(_nodesDef).length, '个节点');
    // 合并前端内置 UI/布局/组件节点定义 (AppShell/Sidebar/NavItem/...)；让通用组件工厂也能为 UI 节点创建 vue-flow 组件
    try {
      applyUiBlocks(); // T6.1: 合并任意 UI 区块=节点
      mergeNodeCapabilities(_nodesDef); // N2.1: 合并能力包节点 (4 板块) 的 canvas 定义
      mergeCoreNodes(_nodesDef); // 壳内置通用节点 (合并/循环/分裂)
      syncNodeContexts(_nodesDef); // D4: 同步节点定义自带 context 到场合表
      applyNodeAvailability(_nodesDef); // nodes-10: 登记可用性声明 (nodeDef.availability / 内置映射)
      normalizeNodeCategories(_nodesDef); // nodes-34: 统一分类词表归一 (数据源级)
      // 先按「哪颗节点有包可归」重算兜底包与隐形表，再剪 —— 顺序反了剪的就是上一轮的账
      syncBackendVisibility(_nodesDef);
      pruneHiddenNodePackages(_nodesDef); // 未装载节点包 ⇒ 它的节点在此彻底消失 (库/画布同一判定源)
      markReplicaDuplicateExposure(_nodesDef); // I 批: 复刻族重复暴露收敛 (库不列副方, 见 REPLICA_DUPLICATE_EXPOSURE)
      applyH6AliasDeprecation(_nodesDef); // H6 V2: 24 旧 type 标 deprecated 隐藏新建菜单，旧图 def 与执行不变
      // K1: 校验 node-def schema, 非法定义打印告警 (不阻断)
      const v = validateNodeDefs(_nodesDef);
      if (!v.valid) {
        console.warn('[NodeRegistry] 存在非法节点定义:', v.errors.map(e => `${e.nodeType}: ${e.errors.join('; ')}`));
      } else {
        logger.info('NodeRegistry', '节点定义 schema 校验通过 (' + Object.keys(_nodesDef).length + ' 个)');
      }
    } catch (e) { console.warn('[NodeRegistry] 本地节点定义合并失败:', e); }
    return _nodesDef;
  } catch (e) {
    console.warn('[NodeRegistry] /object_info 加载失败, 尝试本地兜底:', e.message);
    // B1 S1: 本地兜底 — 读静态 fallback JSON (含参数/Python 两节点, 足以让画布挂载)
    try {
      const fb = await fetch('/object_info_fallback.json');
      if (fb.ok) {
        _nodesDef = await fb.json();
        console.warn('[NodeRegistry] 已降级到本地兜底定义, 共', Object.keys(_nodesDef).length, '个节点 (功能受限)');
        // 兜底场景下也合并 UI 节点定义, 让 AppShell 蓝图可用
        try {
          applyUiBlocks(); // T6.1: 兜底场景也合并任意 UI 区块=节点
          mergeNodeCapabilities(_nodesDef); // N2.1: 兜底场景也合并能力包节点
          mergeCoreNodes(_nodesDef); // 兜底场景同口径合并壳内置通用节点
          syncNodeContexts(_nodesDef); // D4: 兜底场景同口径同步场合表
          applyNodeAvailability(_nodesDef); // nodes-10: 兜底场景也登记可用性声明 (对齐主路径)
          normalizeNodeCategories(_nodesDef); // nodes-34: 兜底场景同样归一分类
          pruneHiddenNodePackages(_nodesDef); // 兜底场景同口径剪枝
          markReplicaDuplicateExposure(_nodesDef); // I 批: 兜底场景同口径收敛
          validateNodeDefs(_nodesDef);
        } catch (e2) { console.warn('[NodeRegistry] 本地节点定义合并失败 (兜底):', e2); }
        return _nodesDef;
      }
    } catch (e2) {
      console.error('[NodeRegistry] 本地兜底也失败:', e2);
    }
    throw e;
  }
}

// ─── nodes-34: 统一分类词表 — 归一化各注册源 category ─────────────────────；各来源原始分类 (后端 node.json / 能力包 / pb1 / consumer / UI 区块 / UI 复合体)；存在「界面 / UI / UI 区块 / 面板 / 板块 / 原语」多词并存, 归一为规范值；让节点库分类收敛、本项目板块/面板节点醒目、原语独立成类
const CATEGORY_ALIAS = {
  界面: '板块',
  UI: '板块',
  'UI 区块': '板块',
  面板: '板块',
  板块: '板块',
  原语: '原语',
  知识: '知识库',
  知识库: '知识库',
};

/** 归一单个分类词 (未命中映射则原样返回; 空值回落「其他」) */
export function normalizeCategory(cat) {
  if (!cat) return '其他';
  return CATEGORY_ALIAS[cat] || cat;
}

/** 数据源级归一: 遍历改写 _nodesDef 中每个定义的 category (非仅显示层) */
function normalizeNodeCategories(nodesDef) {
  if (!nodesDef || typeof nodesDef !== 'object') return;
  for (const name of Object.keys(nodesDef)) {
    const def = nodesDef[name];
    if (def && typeof def === 'object' && def.category) {
      def.category = normalizeCategory(def.category);
    }
  }
}

/** D4: 登记节点定义自带的 context 字段（与内置归属冲突时告警不阻断） */
function syncNodeContext(type, def) {
  if (!def || typeof def !== 'object' || !isNodeContext(def.context)) return;
  try {
    registerNodeContext(type, def.context);
  } catch (e) {
    logger.warn('NodeRegistry', '节点场合归属冲突:', e instanceof Error ? e.message : String(e));
  }
}

/** D4: 合并完成后同步整表 context 字段 */
function syncNodeContexts(nodesDef) {
  if (!nodesDef || typeof nodesDef !== 'object') return;
  for (const [type, def] of Object.entries(nodesDef)) syncNodeContext(type, def);
}

/** D4: 取节点场合（def.context 声明优先，未标注按 node-context 默认归类派生） */
export function getNodeContext(type) {
  const t = String(type ?? '').trim();
  const def = _nodesDef && _nodesDef[t];
  if (def && typeof def === 'object' && isNodeContext(def.context)) return def.context;
  return contextOfNodeType(t);
}

/** D4: 按场合过滤节点库（跳过 deprecated，形状同 getNodesByCategory 单组 { names, defs }） */
export function getNodesByContext(ctx) {
  const result: { names: string[]; defs: Record<string, any> } = { names: [], defs: {} };
  if (!isNodeContext(ctx) || !_nodesDef) return result;
  for (const [name, def] of Object.entries(_nodesDef)) {
    if (def?.deprecated) continue;
    if (getNodeContext(name) !== ctx) continue;
    result.names.push(name);
    result.defs[name] = def;
  }
  return result;
}

/** D4: 按场合校验节点放置（不合法时 error 含类型、期望场合、实际场合） */
export function validateNodeInContext(type, ctx) {
  const t = String(type ?? '').trim();
  const actual = getNodeContext(t);
  if (!isNodeContext(ctx)) {
    return {
      ok: false,
      error: `节点类型 ${t || '(空)'} 的期望场合非法：${String(ctx ?? '')}（实际场合：${actual}，允许 ${NODE_CONTEXTS.join('/')}）`,
      type: t,
      expectedContext: null,
      actualContext: actual,
    };
  }
  if (actual !== ctx) {
    return {
      ok: false,
      error: `节点类型 ${t || '(空)'} 不属于场合 ${ctx}（期望场合：${ctx}，实际场合：${actual}）`,
      type: t,
      expectedContext: ctx,
      actualContext: actual,
    };
  }
  return { ok: true, type: t, expectedContext: ctx, actualContext: actual };
}

/* 获取所有节点类型名 (按 category 分组)；nodes-02-5: 过滤已弃用 UI 节点 (NavItem 等收编进板块, 从节点库隐藏)；nodes-12: 返回 { category: { names: string[], defs: Record<string, object> } }；— names 保持原 string[] 语义（NodeLibraryPanel 等既有消费方零改动）；— defs 附带节点定义对象（nodes-10 可用性门展示"不可用原因"的数据源）；nodes-34: 弃用判定改走 def.deprecated 标记；分类经 CATEGORY_ALIAS 归一收敛；@returns {Object} { "通用": { names: ["参数", "Python"], defs: { "参数": {...} } }, ... } */
export function getNodesByCategory() {
  if (!_nodesDef) return {};
  const result = {};
  for (const [name, def] of Object.entries(_nodesDef)) {
    if (def?.deprecated) continue; // 弃用节点 (def 层标记, nodes-34) 不出现在节点库
    const cat = normalizeCategory(def.category);
    if (!result[cat]) result[cat] = { names: [], defs: {} };
    result[cat].names.push(name);
    result[cat].defs[name] = def;
  }
  return result;
}

/* 获取单个节点定义；@param {string} nodeType 节点类型名；@returns {Object|null} */
export function getNodeDef(nodeType) {
  if (!_nodesDef) return null;
  if (_nodesDef[nodeType]) return _nodesDef[nodeType];
  // N2.1: 能力包节点兜底 — _nodesDef 未合并前也能拿到 canvas 定义 (合并后命中上一分支)
  const cap = getNodeCapability(nodeType);
  if (cap) return capabilityToNodeDef(nodeType, cap);
  return null;
}

// ─── nodes-10: 节点包可用性门 ──────────────────────────────────────────────；type -> availability 声明 (唯一来源 = 节点包自身: nodeDef.availability ←；capability.availability，见 node-capability.capabilityToNodeDef。宿主不再内置类型名表)
const _availabilityDecls = new Map();
// type -> 最近一次求值结果 (供同步读取, 避免渲染阻塞)
const _availabilityResults = new Map();

/** 登记某节点的可用性声明 (merge 阶段调用) */
function setNodeAvailability(type, decl) {
  if (decl && typeof decl === 'object' && decl.check) _availabilityDecls.set(type, decl);
  else _availabilityDecls.delete(type);
}

/** 把节点定义里的 availability 登记进可用性注册表 */
export function applyNodeAvailability(defs) {
  for (const [type, def] of Object.entries(defs || {})) {
    const decl = def && def.availability;
    if (decl) setNodeAvailability(type, decl);
  }
}

/** 同步读取最近一次求值结果 (渲染用; 无则 null, 调用方按"未探测"处理) */
export function getAvailabilityResult(type) {
  return _availabilityResults.get(type) || null;
}

/* 异步求值某节点可用性 (带 TTL 缓存 + 抖动容错, 见 availability.js)；未声明 availability 的节点视为始终可用；@returns {Promise<{declared:boolean, available:boolean, state:string, reason:string|null, checkedAt:number, lastOkAt:number|null}>} */
export async function getAvailability(type) {
  const decl = _availabilityDecls.get(type);
  if (!decl) return { declared: false, available: true, state: 'available', reason: null, checkedAt: Date.now(), lastOkAt: null };
  const r = await evaluateAvailability(decl);
  _availabilityResults.set(type, r);
  return { declared: true, ...r };
}

// ─── Vue 组件工厂 ───────────────────────────────────────────────────────

/* 为指定节点类型创建 Vue 组件；@param {string} nodeType 节点类型名；@returns {Object} Vue 组件定义对象 */
export function getNodeComponent(nodeType) {
  if (_componentCache.has(nodeType)) {
    return _componentCache.get(nodeType);
  }
  // 优先使用自定义组件 (参数/Python 等通用节点)
  if (_customComponents[nodeType]) {
    const comp = _customComponents[nodeType];
    _componentCache.set(nodeType, comp);
    return comp;
  }
  // 蓝图容器节点 (Q4): type 是蓝图 UUID 时使用 BlueprintContainerNode
  if (isBlueprintUuid(nodeType)) {
    _componentCache.set(nodeType, _blueprintComponent);
    return _blueprintComponent;
  }
  const def = getNodeDef(nodeType);
  if (!def) {
    return createFallbackComponent(nodeType);
  }
  const comp = markRaw(createNodeComponent(def));
  _componentCache.set(nodeType, comp);
  return comp;
}

/* 创建节点 Vue 组件 (核心实现)；@param {Object} nodeDef 节点定义 (来自 /object_info)；@returns {Object} Vue 组件 */
function createNodeComponent(nodeDef) {
  const inputOrder = nodeDef.input_order || { required: [] };
  const inputPortTypes = nodeDef.input_port_types || {};
  const outputPortTypes = nodeDef.output_port_types || {};
  const color = nodeDef.color || '#2d9089';
  const nodeName = nodeDef.name || nodeDef.display_name || 'Unknown';
  // N2.1: 能力包节点可显式指定类型图标 (canvas.icon), 否则按节点名映射
  const iconKey = nodeDef.icon || null;
  // 输出端口标签 (footer 显示, 取第一个输出端口名或节点类型简称)
  const outputLabel = (nodeDef.output_order && nodeDef.output_order[0])
    ? nodeDef.output_order[0].toUpperCase()
    : nodeName.slice(0, 6).toUpperCase();

  // 收集所有输入端口 (required + optional, 跳过 _ 开头的内部字段)；2026-09-27 把手类型段修复：每条 entry 必须带 `type`（= def.input_port_types，与；collectNodeHandleIds / 编排形态 createHandle 同源）。此前不带 type，应用形态壳与；收起条回落 `inp.type || 'STRING'` ⇒ **非 STRING 端口的把手 id 恒为 type:名:STRING**；而边按真实类型存（type:DOCS:KbDoc）→ vue-flow 在 handleBounds 找不到 ⇒ 端点落到；节点边界（知识库图三条链边全脱靶即此因；用户「连线没有接到接口上」的根因之一）
  const allInputs = [];
  if (nodeDef.input) {
    if (nodeDef.input.required) {
      for (const name of (inputOrder.required || Object.keys(nodeDef.input.required))) {
        if (name.startsWith('_')) continue;  // 内部字段 (如 _dynamic_inputs, _value_type)
        allInputs.push({ name, widget: nodeDef.input.required[name], required: true, type: inputPortTypes[name] || 'STRING' });
      }
    }
    if (nodeDef.input.optional) {
      for (const name of (inputOrder.optional || Object.keys(nodeDef.input.optional))) {
        if (name.startsWith('_')) continue;
        allInputs.push({ name, widget: nodeDef.input.optional[name], required: false, type: inputPortTypes[name] || 'STRING' });
      }
    }
  }

  // 收集所有输出端口
  const outputNames = nodeDef.output_name || nodeDef.output || [];
  const outputTypes = nodeDef.output || [];
  const allOutputs = outputNames.map((name, i) => ({
    name,
    type: outputTypes[i] || 'STRING',
  }));

  return defineComponent({
    name: 'Node_' + nodeName,
    props: ['id', 'data', 'selected'],  // vue-flow 注入
    setup(props) {
      const nodeRef = ref(null);
      const { sizeStyle, renderResizeHandle } = useNodeResize(props, nodeRef);
      // nodes-29: 异步 Board renderer 就绪信号。异步回调里 bump props.data.__appRenderTick 无响应性订阅；(render 不读该键 → 不重渲染), 必须用 setup 级响应式 ref 并在 render 中读取才能触发 diff
      const appRenderTick = ref(0);

      // 初始化 data (节点状态: widget 值 + 运行状态)；ui 九报: 载盘现把存盘取值直接落进 widgetValues (入包节点无本 setup, 旧「null +；_savedWidgetValues 待合并」契约对它们永不兑现)。故本块改为「有 _savedWidgetValues；待补齐 或 widgetValues 尚不存在」时执行, 且只填**缺失**的键 —— 已有取值优先
      const saved = props.data?._savedWidgetValues;
      const pendingMerge = saved && typeof saved === 'object';
      if (!props.data.widgetValues || pendingMerge) {
        const initValues = { ...(props.data.widgetValues && typeof props.data.widgetValues === 'object' ? props.data.widgetValues : {}) };
        for (const inp of allInputs) {
          if (initValues[inp.name] !== undefined) continue;
          // widget 格式: [类型或选项数组, { default: "..." }]
          const widget = inp.widget;
          if (Array.isArray(widget) && widget.length >= 2) {
            const meta = widget[1];
            if (meta && meta.default !== undefined) {
              initValues[inp.name] = String(meta.default);
            } else {
              initValues[inp.name] = '';
            }
          }
        }
        // 合并已保存的 widgetValues (来自 loadFromServer) —— 同样只补未持有的键
        if (pendingMerge) {
          for (const k in saved) {
            if (initValues[k] === undefined) initValues[k] = saved[k];
          }
          delete props.data._savedWidgetValues;
        }
        // 用 reactive 替换, 触发响应式
        if (!props.data) {
          // vue-flow 要求 data 是对象, 这里防御性处理
        } else {
          props.data.widgetValues = reactive(initValues);
          // 运行状态: idle/running/success/failed (默认 idle, 不显示)
          if (!props.data.status) props.data.status = 'idle';
          // 进度: { current, total } 或 null
          if (!props.data.progress) props.data.progress = null;
          // 折叠状态 (与原版 LiteGraph 一致, 默认展开)
          if (props.data.collapsed === undefined) props.data.collapsed = false;
        }
      }
      // Z3.1: 写入端口 zone 映射, 供连线 zone 校验 (Z3.3) 从 node.data.portMeta 读取；nodes-27: 移出 widgetValues 初始化分支 —— 旧存档节点已有 widgetValues 时整块跳过；portMeta 缺失 → zoneOfHandle 全部回落 main, 跨区连线校验失效 (非法连线被放行)
      if (props.data && !props.data.portMeta) {
        const pm = {};
        for (const inp of allInputs) pm[inp.name] = portZoneOf(nodeDef, inp.name);
        for (const out of allOutputs) pm[out.name] = portZoneOf(nodeDef, out.name);
        props.data.portMeta = pm;
      }

      // 2026-10-30 恒瓦片：旧「展开/收起」语义退役，瓦片双击与扇形 270° 同一出口 ——；打开节点独立页（CanvasPanel 监听 alpha-node-page-open 桥；与 node-content.ts 的；window 事件桥同一先例，节点渲染层拿不到 CanvasPanel 的 ref，只能走全局事件）
      function openNodePageFromTile() {
        window.dispatchEvent(new CustomEvent('alpha-node-page-open', { detail: { nodeId: props.id } }));
      }

      // Houdini 式旗标槽点击（2026-11-18 用户「四个边的按钮都能按功能去点击」）：与 openNodePageFromTile 同一先例 —— 节点渲染层拿不到 CanvasPanel 的 ref，走 window 事件桥；slot → 旗标映射照 Houdini NodeShapeFlags/sop.json：0 bypass / 1 lock(+secondary K 软锁)；2 template(mute) / 3 display。**四槽全部可点**，且四槽都翻可保存的数据位；（bypass / locked / muted / display，2026-11-29：display 从「跑一下」改成输出节点标记）；槽 1 的第二旗（软锁 K）落在这里：Shift+点击槽 1 = 冻结/解冻（`softlock` 交给；CanvasPanel 走 onFreezeNode 那一对写口，它会顺带把快照定进 data.frozenResults）
      function toggleFlagFromTile(slot: number, e?: MouseEvent) {
        // 显示层（node-tile-view）与此派发同读一张族表：普通节点与缺节点错误板共用同一派发口
        dispatchNodeFlagToggle(props.id, nodeName, slot, !!(e && e.shiftKey));
      }

      // nodes-13 V4: 运行锁派生 (锁时隐藏端口/几何把手 + widget 只读)；拖动/resize 禁用归 CanvasPanel 层节点属性 (见画布 node:interaction), 此处只管节点内 UI 反馈
      const derivedLock = computed(() => isNodeLocked(props.data));

      // 使用 useVueFlow 获取 edges, 用于判断 widget handle 是否已连接；注意: useVueFlow 必须在 setup 顶层调用
      let getEdges = null;
      // 票04：Houdini merge 白框要列输入源节点名 —— 与边表同源读 vue-flow 的 nodes（同一份响应式，不另存状态）
      let getNodes = () => [];
      try {
        const flow = useVueFlow();
        getEdges = () => flow.edges.value;
        getNodes = () => flow.nodes.value;
      } catch (e) {
        // 如果不在 VueFlow 上下文中, 跳过连接状态检测
        getEdges = () => [];
        getNodes = () => [];
      }
      // 2026-09-13 (编辑态节点可交互): app 形态就地 Board 对齐应用态 → 发送钮运行中禁用
      const uiInst = useUiStore();
      // 正在下钻编辑哪一颗容器 → 内部那一格是不是被壳端口接管；在渲染函数里读（不是 setup 里一次性算）：接口段是活引用，浮窗菜单「暴露参数」改了它；下钻视图里的接管态要当场跟着变
      const navStore = useCanvasNavigationStore();
      function takeoverOf(widgetName) {
        return navStore.widgetTakeoverOf(props.id, widgetName);
      }

      // 判断 widget input slot 是否已连接（把手 id 归一 2026-09-27：主形态 = 'type:名:类型'；与 createWidgetHandle 新 id 同源；历史文档里的 'widget:名' 一并认，旧边照常显示已连接态）；2026-10-05 性能收口第二层（用户裁定继续优化）：本节点全部端口的连接数收进**一个；按节点签名 computed** —— 边表 ref 只在这里被读取/追踪一次。原先每个端口渲染各调；handleEdgeCount → 每次都读 flow.edges.value ⇒ 任何一颗节点连/拆一根线，全部 N 颗；节点的渲染都重跑（O(N) 放大器之二）。现在边表变化时各节点只重算这个 computed；（共享索引查表 O(端口数)），**端口连接数没变的节点不重渲染**（Vue computed 结果；不变则下游渲染 effect 跳过）。countPortEdges 共享索引继续承担 O(边数) 建表；同引用稳定化的记忆格（放 setup 闭包：跨重算保留；放 computed 内每次重置就失去意义）
      let lastCounts: Map<string, number> | null = null;
      const portShapeSig = computed(() => {
        const edges = getEdges();
        const counts = new Map<string, number>();
        for (const inp of allInputs) {
          counts.set(`t\u0000${inp.name}`, countPortEdges(edges, props.id, inp.name, 'target'));
        }
        for (const out of allOutputs) {
          counts.set(`s\u0000${out.name}`, countPortEdges(edges, props.id, out.name, 'source'));
        }
        // 同引用稳定化：computed 以**引用相等**判定「结果没变」—— 每次返回新 Map 会让下游；渲染永远重跑。逐键比较，全等则返回上一次的同一个 Map 引用 ⇒ 端口连接数没变的；节点渲染 effect 直接跳过（这就是本层优化的全部意义）
        if (lastCounts && lastCounts.size === counts.size) {
          let same = true;
          for (const [k, v] of counts) {
            if (lastCounts.get(k) !== v) { same = false; break; }
          }
          if (same) return lastCounts;
        }
        lastCounts = counts;
        return counts;
      });
      function handleEdgeCount(nodeId, portName, dir) {
        if (!portName) return 0;
        // 全部调用点都用 props.id（port-shape.test 锁定）；防御性兜底：陌生 nodeId 直查共享索引
        if (String(nodeId) !== String(props.id)) {
          return countPortEdges(getEdges(), nodeId, portName, dir);
        }
        return portShapeSig.value.get(`${dir === 'source' ? 's' : 't'}\u0000${portName}`) || 0;
      }
      function isWidgetConnected(nodeId, widgetName) {
        return handleEdgeCount(nodeId, widgetName, 'target') > 0;
      }
      /* ：这个端口的形状输入（喂 createHandle / createWidgetHandle 的第 8 参）；在渲染函数里读 `flow.edges.value` ⇒ vue-flow 的 edges 是响应式的，接上一条线；这个节点就重渲染、胶囊当场变长 —— 不需要额外订阅，也不需要谁手动刷新；（`isWidgetConnected` 一直就是这么工作的，本处沿用同一条已验证的力学。） */
      function shapeOf(nodeId, portName, dir, def) {
        const count = handleEdgeCount(nodeId, portName, dir);
        return {
          allowsMultiple: portAllowsMultiple(dir, getPortCardinality(def, portName)),
          count,
          // 接线标准呈现（2026-11-21 goal 重放）：必连输入没接线 → 画布红环；（判据一处真相源 requiredPortMissing；消费链 = 执行闸 checkRequiredInputs）
          missing: dir === 'target' && requiredPortMissing(def, portName, count),
        };
      }

      return () => {
        // 节点类型色 (test: nodes-13 P0 TDZ 修复 —— 上移声明到 app 分支之前, 供 renderAppFormShell 使用)
        // 2026-12-16 接 211 条 Houdini 类型色：包没声明色时按类型兜底（node-type-color.ts）；只影响 --node-color，板体素板不动
        const nodeColor = resolveNodeColor({ declaredColor: props.data?.color, defColor: color, type: nodeName });
        // ui-57 十一次修正: 节点显示标题 = 属性栏「标题」配置 (widgetValues.title, 非空时)；否则回退类型名 —— 属性栏与节点显示保持一致 (chat-dialog 等能力包节点有 title widget)；nodes-66 PM 十次迭代 Part 1: 改为**共享口径** resolveNodeTitle —— 与应用态 dockview；面板标题同源, 否则节点态露出内部 type (chat-dialog) 而应用态是中文名 (对话栏)；两态"内容没对上"的可见根因之一即此
        const names = nodeDisplayNames({ id: props.id, type: nodeName, data: props.data });
        const titleText = names.title;
        // nodes-29: 读取异步 renderer 就绪信号 (订阅依赖), 就绪后自动重渲染, 无需用户手动折叠
        void appRenderTick.value;
        // 右栏面板等「组件外」写入 node.data 后的刷新信号 (vue-flow 对 data 无深响应)；2026-10-05 性能收口：读**本节点自己的**修订号（nodeDataRevMap，按键粒度）——；全局 ref 会让任何一颗节点的写入触发全部 N 张卡重 diff（O(N)/键入帧）
        void nodeDataRevMap.get(String(props.id));
        // 2026-10-30 用户裁定「彻底淘汰展开态/形态切换」：画布节点恒为瓦片（36px 条）；看内容/改参数一律走感叹号独立页（CanvasPanel alpha-node-page）；renderAppFormShell（Board 就地大卡）与图元大卡随本裁定退役 —— 需要回看时去 git 历史
        const cap0 = getNodeCapability(nodeName);
        const blockType0 = cap0 && cap0.usage ? cap0.usage.block : null;
        return renderCompactBar(nodeName, blockType0, nodeDef, props, nodeColor, allInputs, allOutputs, {
          nodeRef, sizeStyle, renderResizeHandle, locked: derivedLock.value,
          onExpand: openNodePageFromTile, onFlagClick: toggleFlagFromTile, status: props.data.status || 'idle',
          displayTitle: titleText,
          origName: names.original,
          // 瓦片也是节点 —— 形状判据从同一个闭包递过去，不在那侧另数一遍 edges
          shapeOf: (name, dir, def) => shapeOf(props.id, name, dir, def),
          // 票04：renderCompactBar 是模块级函数，拿不到 setup 闭包里的 getEdges/getNodes —— 必须以 opts 递进去
          graphOf: () => ({ edges: getEdges(), nodes: getNodes() }),
        });
      };
    },
  });
}

// ─── 2026-10-05 助手远程操控：三形态共用的「谁在操作」判据与角标（单一实现，防三处漂移）───；数据源 = WS node_agent_op 帧（agent-op-status.ts，10s TTL 兜底自清）。交叉验证抓到的坑：高亮最初只挂了编排卡 —— 而应用形态才是板块节点的默认形态，等于「最常用的形态看不见谁在操作」
function agentOpOf(props: { id?: string }): { agentId?: string; op?: string; page?: string; tone?: number | null } | null {
  return agentOps.value.get(String(props?.id || '')) || null
}


/* nodes-28: 应用形态节点「最小化成条」——36px 紧凑条渲染。对齐设计稿 collapsed-form.html:；尺寸 150x36 / 圆角 8px / 14px 类型图标 + 13px 节点名 / 端口 10px 圆点 (输入顶部边缘, 输出底部边缘)；与 nodes-13 关系: 收紧条是「应用形态」的子状态 (data.collapsed), 不是第三种形态; 编排形态不受影响；收起态保留节点交互 (选中/拖动/连线由 vue-flow handle 驱动), 标题栏「+」一键展开回 Board；@param {string} nodeName 节点显示名 · @param {string} blockType 能力包 usage.block · @param {Object} nodeDef 节点定义 (取 icon 键)；@param {Object} props vue-flow 注入的 { id, data } · @param {string} nodeColor 节点类型色；@param {Array} allInputs 输入端口定义 · @param {Array} allOutputs 输出端口定义；@param {Object} opts { nodeRef, sizeStyle, renderResizeHandle, locked, onExpand, status } · @returns {Object} VNode */
/* 节点整体色（双层颜色菜单第二排，2026-10-29 用户裁定）：`data.bgColor` 只在用户真给过才落；`--node-bg`，CSS 侧用 `[data-bg]` 选择器消费 —— 没给过就是默认皮肤，不能让混色悄悄改变底色；三处渲染根（编排卡 / 应用大卡 / 收起条）共用这一份，谁也不许自己再写一遍判据 */
function nodeBgStyle(data: any): Record<string, string> {
  const bg = data?.bgColor ? String(data.bgColor) : '';
  return bg ? { '--node-bg': bg, 'data-bg': '1' } : {};
}

// 收起态瓦片（renderNodeTile）已搬进 nodes/node-tile-view.ts —— 蓝图壳（v29「瓦片 + 下巴」）；也要同一颗瓦片，而它不能反 import node-registry（C-07 循环账不许添）⇒ 抽成共享叶子模块；普通节点与蓝图壳共读一份。本文件经下方 import 取件，形状/旗标/提示文案都随那一份

/* Houdini 式组口折叠（2026-11-17）：按节点定义的 group_ports 声明，把共享组前缀的多个入口；折成一个组口代表（组名 + 组类型），顶边只占一格；展开/提交仍按组内逐口走；纯函数：不碰渲染，可单测。没有声明 group_ports 的输入完全不受影响（零风险）；设计：docs/design/group-port-folding-20261117.md */
export function groupSlotPlan(shownIn: any[], gpDecl: any): { slots: any[]; slotKeyOf: Map<string, string> } {
  const slotKeyOf = new Map<string, string>()
  const inputs = Array.isArray(shownIn) ? shownIn : []
  if (!gpDecl || typeof gpDecl !== 'object') {
    for (const inp of inputs) slotKeyOf.set(String(inp.name), String(inp.name))
    return { slots: inputs, slotKeyOf }
  }
  const folded: any[] = []
  const consumed = new Set<string>()
  for (const [gName, gCfg] of Object.entries(gpDecl) as Array<[string, any]>) {
    const prefix = String(gCfg?.prefix || '')
    if (!prefix) continue
    const members = inputs.filter((inp: any) => !consumed.has(inp.name) && String(inp.name || '').startsWith(prefix))
    if (members.length >= 2) {
      members.forEach((m: any) => { consumed.add(m.name); slotKeyOf.set(String(m.name), gName) })
      folded.push({ name: gName, type: (gCfg as any).type || 'STRING', __group: true, __count: members.length })
    }
  }
  inputs.forEach((inp: any) => {
    if (!consumed.has(inp.name)) { slotKeyOf.set(String(inp.name), String(inp.name)); folded.push(inp) }
  })
  return { slots: folded.length ? folded : inputs, slotKeyOf }
}

export function foldShownByGroupPorts(shownIn: any[], gpDecl: any): any[] {
  return groupSlotPlan(shownIn, gpDecl).slots
}

export function renderCompactBar(nodeName, blockType, nodeDef, props, nodeColor, allInputs, allOutputs, opts) {
  // 同 renderAppFormShell —— shapeOf 缺席就退回改动前的圆点形状
  const { nodeRef = { value: null }, sizeStyle = { value: {} }, locked = false, onExpand = () => {}, displayTitle = nodeName, origName = '', shapeOf = null, onFlagClick = null } = opts || {};
  // 端口锚点（Houdini NodeShapes inputs/outputs）：2026-12-18 用户拍板**全形状启用**
  // （旧锚点白名单退役）—— 上下边端口一律按锚点落位：N≤M 居中采样、N>M 沿模板
  // 插值压缩、无表形状（cop/shop/vop）回标准模板（anchorForPort v2 三条例定）；
  // 形状 = data.shape 覆写优先，否则按 type id 查表。
  const _data = (props && props.data) || {};
  const _shapeName = shapeForNodeType(nodeName, _data.shape || h6ShellAppearanceOf(nodeName, _data)?.shape);
  // 输入端口默认隐藏 (悬停/已连接才显示), 输出端口沿底部边缘；④ 一族一颗点（用户 2026-11-03 拍定，接口封顶 4）；★ 只改**位置**，一个把手都不删：vue-flow 按 handleBounds 里的 id 找边的端点；少一个把手 = 那条线的头扎回节点中心（port-types.ts:380 记过那一族，用户原话；「连线没有接到接口上」）。所以同族的真实把手全部留着、叠在同一格上；★ 分组只吃**真的会画出来的**那些口：inputShowsHandle 滤掉的配置项不占接口；把它们算进分组会让格位整体错位一格（少画一颗、每颗偏一点，比不并更难查）；Houdini 式组口折叠（2026-11-17）：节点定义带 group_ports 时，把共享组前缀的多个入口；折成一个组口代表（组名 + 组类型），顶边只占一格；展开/提交仍按组内逐口走；没有声明 group_ports 的节点完全不受影响（零风险）。设计：docs/design/group-port-folding-20261117.md
  const gpDecl = nodeDef && nodeDef.group_ports;
  // 修复（2026-11-17）：c568cff69 组口折叠改动引用了 shownIn，却把折叠前的那行声明一起删了 ——；整个应用态画布当场 ReferenceError（renderCompactBar 的 shownIn is not defined）；这行是折叠逻辑的输入本身（真的会画出来的那些口），不是遗留死码；按折叠前的原样补回
  const shownIn = allInputs.filter((inp: any) => inputShowsHandle(nodeDef, inp.name));
  // 组口折叠（#9）：位置尺按折叠后的槽位算（一组只占一格），但真实 handle 一颗不删 ——
  // 组内所有真实把手叠在同一组槽位上，存量边按原 handleId 仍能精确找到端点；
  // 组名用一颗 pointer-events:none 的占位 span 叠在同格，不注册成 vue-flow Handle，不污染 handleBounds。
  const { slots: inSlots, slotKeyOf } = groupSlotPlan(shownIn, gpDecl);
  const slotByKey = new Map<string, any>(inSlots.map((s: any) => [String(s.name), s]));
  const slotIndexOf = new Map<string, number>(inSlots.map((s: any, i: number) => [String(s.name), i]));
  const slotZoneOf = (s: any): string => {
    if (!s.__group) return portZoneOf(nodeDef, s.name, 'target');
    const firstMember = shownIn.find((inp: any) => slotKeyOf.get(String(inp.name)) === s.name);
    return portZoneOf(nodeDef, firstMember ? firstMember.name : s.name, 'target');
  };
  const inPos = portSlotPositions(inSlots.map((s: any) => {
    const t = String(s.type || 'STRING');
    return { label: String(s.name), type: t, handleId: portHandleId(String(s.name), t), zone: slotZoneOf(s) };
  }));
  const outPos = portSlotPositions((allOutputs || []).map((out: any) => {
    const t = String(out.type || 'STRING');
    return { label: String(out.name), type: t, handleId: portHandleId(String(out.name), t), zone: portZoneOf(nodeDef, out.name, 'source') };
  }));
  const groupBadges: Array<{ anchored: boolean; vn: any }> = [];
  for (const s of inSlots) {
    if (!s.__group) continue;
    const slotT = String(s.type || 'STRING');
    const p = inPos.get(portHandleId(String(s.name), slotT));
    const bIdx = p ? p.slot : (slotIndexOf.get(String(s.name)) || 0);
    const bTotal = p ? p.slots : inSlots.length;
    const bZone = p ? p.zone : slotZoneOf(s);
    const bAnchor = (bZone === 'left' || bZone === 'right') ? null : anchorForPort(_shapeName, 'input', bIdx, bTotal);
    const bOffset: Record<string, string> = bAnchor
      ? anchorHandleStyle(bAnchor)
      : ((bZone === 'left' || bZone === 'right') ? { top: portLeft(bIdx, bTotal) } : { left: portLeft(bIdx, bTotal) });
    const bSideClass = (bZone === 'left') ? 'vue-flow__handle-left' : (bZone === 'bottom' ? 'vue-flow__handle-bottom' : 'vue-flow__handle-top');
    groupBadges.push({
      anchored: !!bAnchor,
      vn: h('span', {
        class: ['alpha-node__handle', 'alpha-node__handle--target', 'alpha-node__handle--group', 'vue-flow__handle', bSideClass],
        'data-label': String(s.name),
        'data-porttype': slotT,
        'aria-hidden': 'true',
        style: { position: 'absolute', ...bOffset, pointerEvents: 'none', ...(bAnchor ? {} : { transform: 'translate(-50%, -50%)' }) },
      }),
    });
  }
  const inPortItems = shownIn.map((inp: any) => {
    const t = String(inp.type || 'STRING');
    const slotKey = slotKeyOf.get(String(inp.name)) || String(inp.name);
    const slotItem = slotByKey.get(slotKey) || inp;
    const p = inPos.get(portHandleId(String(slotItem.name), String(slotItem.type || 'STRING')));
    // 折叠后同组的真实把手共用组槽位的序号与锚点，保证像素级叠在同一格
    const _idx = p ? p.slot : (slotIndexOf.get(slotKey) ?? 0);
    const _total = p ? p.slots : inSlots.length;
    const _zone = p ? p.zone : portZoneOf(nodeDef, inp.name, 'target');
    // 锚点只服务上下边（左右边 zone 的把手吃 top/left 双轴会跟锚点坐标系冲突），
    // 与 createHandle 内的 anchorOnTB 守卫同一判据，覆层分流以这里为准。
    const _anchor = (_zone === 'left' || _zone === 'right') ? null : anchorForPort(_shapeName, 'input', _idx, _total);
    // 票05：multi-input 输入口（port_cardinality: multiple）不是一颗圆点，而是一颗横跨牌顶的长条；
    // 拖线落点可在这条长条任意处，各入线端点由边组件按连接顺序分布（node-multi-input-rail.ts）。
    // 续票：长条随形状输入锚点弧弯曲/拉直——可见曲线画在 handle 内 svg（viewBox 0 0 100 100），
    // handle 盒按弧包围带定位（CSS 变量 --an-rail-*）；命中仍是整条 handle 盒。
    const _railStyle = (_zone === 'left' || _zone === 'right')
      ? null
      : (getPortCardinality(nodeDef, inp.name) === 'multiple' ? multiInputRailHandleStyle(_shapeName) : null);
    const _railPath = _railStyle ? multiInputRailCurvePath(_shapeName) : null;
    return { anchored: !!_anchor, vn: createHandle('target', inp.name, t, _idx, _total, '', _zone,
      shapeOf && shapeOf(inp.name, 'target', nodeDef),
      _anchor,
      _railStyle ? {
        className: 'alpha-node__handle--multi-rail',
        style: { ..._railStyle },
        children: _railPath
          ? [h('svg', { class: 'an-rail-curve', viewBox: '0 0 100 100', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [h('path', { d: _railPath })])]
          : undefined,
      } : undefined) };
  }).filter(Boolean);
  const outPortItems = (allOutputs || []).map((out: any, idx: number) => {
    const t = String(out.type || 'STRING');
    const p = outPos.get(portHandleId(String(out.name), t));
    const _idx = p ? p.slot : idx;
    const _total = p ? p.slots : (allOutputs || []).length;
    const _zone = portZoneOf(nodeDef, out.name, 'source');
    const _anchor = (_zone === 'left' || _zone === 'right') ? null : anchorForPort(_shapeName, 'output', _idx, _total);
    // 2026-12-21 统一接口标准：输出点与输入点同一套 .alpha-node__handle 外观（GraphConnector 灰 + 接口直径令牌），
    // 不再按「是否多输入节点」分支、也不按端口类型着色（颜色/尺寸/位置全由令牌与形状锚点决定）。
    return { anchored: !!_anchor, vn: createHandle('source', out.name, t, _idx, _total, '', _zone,
      shapeOf && shapeOf(out.name, 'source', nodeDef),
      _anchor) };
  });
  // 带锚点的把手搬进等比覆层：锚点是 uniform 牌坐标（x∈0..1、y∈0..0.3），百分比基准必须
  // 是「与牌 SVG 同比例的盒子」而不是节点根（节点根高随内容变，y 百分比会漂）。
  // 覆层 aspect-ratio 1/0.3 + width:100%（CSS），与牌的 meet 绘制盒同位同比例（2026-12-18）。
  const anchoredGroupBadges = groupBadges.filter((x) => x.anchored).map((x) => x.vn);
  const nonAnchoredGroupBadges = groupBadges.filter((x) => !x.anchored).map((x) => x.vn);
  const anchoredPorts = [...inPortItems, ...outPortItems].filter((x) => x.anchored).map((x) => x.vn);
  const inPorts = [...inPortItems.filter((x) => !x.anchored).map((x) => x.vn), ...nonAnchoredGroupBadges];
  const outPorts = outPortItems.filter((x) => !x.anchored).map((x) => x.vn);
  return h('div', {
    ref: nodeRef,
    // ②: 收起条也要跟着状态亮 —— 三形态（编排卡 / 应用大卡 / 收起条）同一判据。
    class: ['alpha-node', 'alpha-node--data', 'alpha-node--app-form', 'alpha-node--compact', { 'alpha-node--selected': !!props.selected, 'alpha-node--bypassed': isNodeBypassed(props), 'alpha-node--muted': isNodeMuted(props), 'alpha-node--frozen': !!(props.data && (props.data as Record<string, unknown>).frozen), 'alpha-node--running': nodeStatus.value.get(props.id) === 'running', 'alpha-node--done': nodeStatus.value.get(props.id) === 'done', 'alpha-node--error': nodeStatus.value.get(props.id) === 'error', 'alpha-node--agent-op': !!agentOpOf(props), 'alpha-node--assistant-operating': isNodeOperating(props.id) }],
    'data-tk-tone': agentOpOf(props)?.tone || undefined,
    // 形状标记挂根节点：CSS 用 [data-shape] 撤掉矩形底板/圆角/矩形环，本体改由瓦片 SVG 的真 outline 画（用户 2026-12-18「外形还是方的」）
    'data-shape': _shapeName,
    style: [{ '--node-color': nodeColor }, nodeBgStyle(props.data), sizeStyle.value],
    // ui-57: 不再给整个板体挂原生 title —— 与 CSS 的端口悬停提示 (::after data-label)；叠加会形成双层 tooltip。内容入口 = 双击瓦片开独立页（2026-10-30 恒瓦片裁定）
    'aria-label': nodeName + '（双击打开节点页）',
  }, [
    // 端口放在节点根上（不是瓦片里）：handle 的百分比基准是最近的定位祖先；挪进瓦片就换成瓦片的 padding box —— 端口会跟着瓦片内边距漂
    ...(locked ? [] : inPorts),
    renderNodeTile(nodeName, nodeDef, props, {
      displayTitle,
      origName,
      shapeName: _shapeName,
      onToggle: onExpand,
      onFlagClick,
    }),
    ...(locked ? [] : outPorts),
    // 带锚点的把手住等比覆层（锚点 y 是牌外坐标，必须以牌比例盒为基准，见上注）
    ...(locked || (!anchoredPorts.length && !anchoredGroupBadges.length) ? [] : [h('div', { class: 'alpha-node__port-anchors' }, [...anchoredPorts, ...anchoredGroupBadges])]),
  ]);
}




/* 兜底组件 (节点定义缺失时)：与画布 nodeTypes 共用同一份 Houdini 错误卡 */
function createFallbackComponent(nodeType) {
  return getMissingNodeComponent(nodeType);
}

// ─── 批量注册 ───────────────────────────────────────────────────────────

/* 加载节点定义并预创建所有组件；@param {boolean} forceRefresh；@returns {Promise<Object>} { nodeTypes: string[], components: Map, byCategory: Object, nodeDefs: Object } */
export async function loadAndRegisterAll(forceRefresh = false) {
  await loadNodeDefs(forceRefresh);
  // G2: 合并已注册插件的节点定义与执行器到节点库
  mergePluginNodes();
  const byCategory = getNodesByCategory();
  const nodeTypes = Object.keys(_nodesDef);
  // 预创建所有组件
  for (const nodeType of nodeTypes) {
    getNodeComponent(nodeType);
  }
  logger.info('NodeRegistry', '注册完成, 共', nodeTypes.length, '个节点组件');
  return {
    nodeTypes,
    components: _componentCache,
    byCategory,
    nodeDefs: _nodesDef,  // 暴露完整节点定义, 供 RightSidePanel 使用
  };
}

// ─── 创建 vue-flow 节点配置 ─────────────────────────────────────────────

/* 为 vue-flow 创建一个节点实例配置；@param {string} nodeType 节点类型名；@param {Object} position { x, y }；@returns {Object} vue-flow 节点配置 { id, type, position, data } */
export function createNodeInstance(nodeType, position) {
  const def = getNodeDef(nodeType);
  if (!def) {
    // 未知类型不静默丢弃：保留节点实例，渲染为写明原因的 Houdini 错误卡（不落默认白卡）
    logger.warn('NodeRegistry', '未知节点类型, 创建错误卡实例:', nodeType);
    const id = nodeType + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    return {
      id,
      // 保留真实类型名：概览/属性栏/日志都认得出是哪颗节点；画布 nodeTypes 会为它挂错误卡
      type: String(nodeType),
      position: position || { x: 0, y: 0 },
      data: { nodeType, unknown: true, label: '节点加载失败: ' + nodeType },
    };
  }
  const id = nodeType + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
  const subgraph = (def as { subgraph?: Record<string, unknown> }).subgraph;
  return {
    id,
    type: nodeType,  // vue-flow 会用这个 type 查找注册的组件
    position,
    data: {
      nodeType,
      widgetValues: null,  // 组件 setup 时初始化
      label: def.display_name || def.name || nodeType,
      // 复合节点：把子图落到 data.subgraph，并搬出接口段到 data.inputs / data.outputs。
      // 深拷贝，避免不同实例共享同一份子图对象（用户在一张图里拖两颗同型复合节点，
      // 改一颗不能改到另一颗）。画布靠 containerTypeKeysFrom 看到 data.subgraph 就按容器壳渲染。
      ...(subgraph && typeof subgraph === 'object' ? {
        subgraph: JSON.parse(JSON.stringify(subgraph)),
        inputs: JSON.parse(JSON.stringify((subgraph as { inputs?: unknown[] }).inputs || [])),
        outputs: JSON.parse(JSON.stringify((subgraph as { outputs?: unknown[] }).outputs || [])),
      } : {}),
    },
  };
}
