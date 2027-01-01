// @ts-nocheck
//；platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）；standalone/components/CanvasPanel.js —— vue-flow 画布面板 (Batch O - O5 + Batch P - P6 + Batch S - S1)；功能: 左侧节点库侧边栏 (按 category 分组, 24 个节点) · 中间 vue-flow 画布 · 右侧 RightSidePanel 属性面板 (P6, 对齐原版 ComfyUI)；· 拖拽节点到画布创建实例 · 节点连线 (带端口类型校验) · 选中节点后 Delete 键删除 · 缩放/平移 (vue-flow 默认)；· S1: 右键菜单 (节点操作 + 画布操作) + 快捷键 (Ctrl+C/V/A) · MiniMap (纯 SVG, 无新依赖, 180x120, 点击定位)

// H3: 跨图剪贴板 — module 级, 使不同画布实例 (跨图) 可相互粘贴
let _globalClipboard = null;

import { defineComponent, h, ref, reactive, computed, onMounted, onBeforeUnmount, nextTick, markRaw, watch } from 'vue';
import { VueFlow, useVueFlow, getConnectedEdges } from '@vue-flow/core';
import { loadAndRegisterAll, getNodeComponent, getNodesByCategory, getNodeDef, isBlueprintUuid, getContainerComponent, createNodeInstance } from './node-registry.ts';
import { claimNewNode } from './node-graph-identity.ts';
import { containerTypeKeysFrom } from './core-container-type.ts';
// 未装载节点包的节点 = 画布上不存在 (只隐形不删数据: 重新启用即原样回来)
import { isHiddenNodeType } from './sys-package-enablement.ts';
import { normalizeEdgesForNodes, handlePortNameOf } from './node-port-types.ts';
import { containerIfaceHandles } from './node-container-iface-ports.ts';
// 一捆电缆只画一根：那把尺住在 port-bus-fold.ts（与折叠判据同一处，不在这里再拼一遍字符串）
import { busEdgeKey, expandToBundle } from './node-port-bus-fold.ts';
// nodes-06-1: ComfyUI 七类媒体端口类型（扩展式注入共享 PORT_TYPES，零改 port-types.js）
import { registerComfyPortTypes } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts';
// V1 自动排版内核已随 autoLayout 迁至 use-auto-layout.ts
import { loadFromServer, currentPageKey } from './wf-workflow-storage.ts';
// 应用态板块写参数那条口的「本页有未保存改动」接线口（见 registerCanvasShell 下面那段）
import { setNodeParamDirtySink } from './node-param.ts';
// Q3 转换/反序列化 (litegraphToVueFlow / deserializeVueFlowWorkflow / expandWorkflow) 已迁至 use-litegraph-loader.ts
import { loadBlueprintDefs, blueprintDefsSnapshot } from './node-blueprint-manager.ts';
import { nodeInfoDataOfNode, openNodeInfo } from './node-info.ts';
// promote/revoke/isPromoted 已随右键菜单迁至 use-context-menu.ts；模板读写 (builtin/custom/instantiateAny) 已随 K5 迁至 use-templates.ts；ui-57 四次修正: Houdini 式曲率自定义边类型 (端口法线约束的三次贝塞尔 + 折线细分)
import { HoudiniEdge } from './node-houdini-edge.ts';
import { getMissingNodeComponent, MISSING_NODE_SENTINEL, parseMissingHandleId, reportMissingNodeType, type MissingNodePorts } from './node-error-card.ts';
import { HoudiniConnectionLine } from './node-houdini-connection-line.ts';
import { EDGE } from './node-plate-tokens.ts';
import { setColorBlindShapes } from './node-widget-renderers.ts';
import RightSidePanel from './ui-RightSidePanel.vue';
// 节点「独立页」（用户 2026-10-29）：内容不再跟节点一起原地展开/收起，改成单独一页；2026-11-29 用户令「一个东西不许做三遍」+「代码文件也统一」：内容(NodeContent)与页壳；(NodePagePanel)同住 node-content.ts 一个文件 —— 浮窗与 DockNodePanel(应用面板)；引用同一件，页眉口径、总线判据、正文渲染都只有这一份，改一处三处一起变
import { NodeContent, NodePagePanel } from './node-content.ts';
import NodeTitleBar from './node-title-bar.ts';
// Tab 节点菜单（Houdini Tab menu 形制）：列表/过滤/键盘导航住组件，建节点回传这里
import NodeTabMenu from './ui-tab-menu.ts';
import { useOverlayDismiss } from './ui-overlay-manager.ts';
import { FindDialog, QuickNavigate } from './ui-find-dialog.ts';
import { NodePalettes } from './ui-node-palettes.ts';
import { renameNodesBulk, isPatternQuery } from './node-batch-rename.ts';
import { multiInputAutoConnect } from './node-multi-connect.ts';
import { splitEdgeAt, dropOnEdge } from './node-wire-insert.ts';
import { addNavBookmark, listNavBookmarks, restoreNavBookmark } from './node-nav-bookmarks.ts';
import {
    paletteState, closePalettes, setDefaultShapeForType, setDefaultColorForType,
} from './node-shape-color-palettes.ts';
import WorkflowStartList from './ui-WorkflowStartList.vue';
import NodeLibraryPanel from './ui-NodeLibraryPanel.vue';
import HdaModuleStack from './ui-HdaModuleStack.vue';
import { blueprintAppPreviewOf } from './hda-module-appearance-preview.ts';
// 左栏只有一件：节点包管理页由 NodeLibraryPanel 自己挂，工作流库那件已退役；节点包热装卸管理面: 装卸按钮直连 window.__alphaNodeApi；QE1: 节点库按包分组徽标数据源
import { nodeRegistry } from './node-package-registry.ts';
import { groupByPackage } from './node-canvas.ts';
import { loadSettings, applySavedTheme } from './core-settings-core.ts';
// 「改设置当场生效」：设置面板保存走 alpha-settings-saved 总线，画布订阅它重读 settings。
import { subscribeSettingsSaved } from './core-settings-live.ts';
import GroupLayer, { createGroup } from '../node-packages/bridge/core/bridge-group-layer.ts';
// C3 注释对象：数据判据在 node-comments.ts 一份，渲染层由 CommentLayer 消费
import CommentLayer from './node-comment-layer.ts';
import { clampCommentAnchorToVisible, COMMENT_DEFAULT_W, makeComment } from './node-comments.ts';
// 套娃：父子这一维是几何现算的（判据住 lib/node-groups.ts 一份，画布不另算一遍）；这里只问两句要说给用户的话：新建这块框套进了谁、拆这块框时里面还剩几块子框
import { groupParentId, childGroupCount, collapsedHiddenNodeIds, shrinkGroupToFit } from './node-groups.ts';
// F03: 画布视口（缩放/平移）还原与回写
import { sanitizeCanvasViewport } from './layout-keep-f03.ts';
// J1+J3: 确认对话框 + 拾色器弹窗 (命令式调用组件)
import ConfirmDialog from './ui-ConfirmDialog.vue';
import ColorPickerModal, { pickColor } from './ui-ColorPickerModal.vue';
// HDA 1:1：Type Properties 窗口（Basic + Parameters；Apply/Accept = Save Node Type 并保持解锁）
import BlueprintTypeProperties from './ui-BlueprintTypeProperties.ts';
import { definitionFromContainer, blueprintRefNode, findBlueprintDef } from './node-blueprint-ref.ts';
import { applyTypePropertiesToNodeData } from './blueprint-type-properties.ts';
// W7.2 (platform-02-6): 坐标几何纯函数抽取
import { flowGridStyle, minimapClickToFlow, screenToFlow } from './node-canvas-geometry.ts';
// W7.3 (platform-02-7): 剪贴板序列化 + 快捷键表纯函数抽取；（剪贴板那两个纯函数只由 useDragAndKeys 调用 —— 这里不再引一遍，免得看着像第二份粘贴实现）
import { matchShortcut } from './node-canvas-keymap.ts';
import { rotateInputConnections } from './node-input-rotation.ts';
import { syncWireDotStore } from './node-wire-dots.ts';
import { portHandleId } from './node-port-types.ts';
// W7.4 (platform-02-8): 节点拖拽状态机抽取
import { startNodeDrag, readNodeDragPayload, allowNodeDrop } from './node-canvas-drag.ts';
import { useUiStore } from './ui-store.ts';
import { layoutTierOf } from './core-responsive.ts';
import { storeToRefs } from 'pinia';
// 连线被拒 toast 反馈已随 K4 迁至 use-connection-guard.ts
import { resolveConfig } from './core-connection-config.ts';
import { logger } from './core-logger.ts';
// S2.1: 右键菜单渲染纯函数抽取
import { renderMenuItems } from './ui-menu-render.ts';
// U1.1: 右键菜单位置夹紧纯函数抽取；clampMenuPosition 已随右键菜单迁至 use-context-menu.ts；P4: 多 tab 工作区 (System B) 状态组内聚抽取 (composable, 依赖显式注入)
import { useWorkspaceTabs } from './composable-use-workspace-tabs.ts';
// P4: 撤销/重做历史栈 (E2) 内聚抽取
import { useCanvasHistory } from './composable-use-canvas-history.ts';
// P4: MiniMap 组 (S1/ui-50) 内聚抽取
import { useMinimap } from './composable-use-minimap.ts';
// P4: 子图视图栈/下钻导航 (PB3/nodes-14 V4) 内聚抽取
import { useSubgraphNavigation } from './composable-use-subgraph-navigation.ts';
import { isInterfaceNodeId, SG_INPUT_NODE_TYPE, SG_OUTPUT_NODE_TYPE } from './node-subgraph-interface.ts';
// P4: 实例容器/子图转换组 (S4/PC4 / nodes-14 V4) 内聚抽取
import { useInstanceContainer } from './composable-use-instance-container.ts';
// P4: 工作流加载组 (Q2/Q3/Q4 / S2) 内聚抽取
import { useWorkflowLoader } from './composable-use-workflow-loader.ts';
// P4: 工作流持久化组 (文件级导出/导入 + 保存/另存/模板) 内聚抽取
import { useWorkflowPersistence } from './composable-use-workflow-persistence.ts';
// P4: 工作流运行组 (Q1 / S4 / nodes-13 / platform-05) 内聚抽取
import { useWorkflowRunner } from './composable-use-workflow-runner.ts';
// P4: 画布动作组 (A5 主菜单 / N7 工作流管理 / B-top-3 缩放) 内聚抽取；P4: 拖拽建节点 + 键盘快捷键 + 剪贴板/对齐分布 内聚抽取
import { useDragAndKeys } from './composable-use-drag-and-keys.ts';
// P4: 节点操作组 (VueFlow 双向绑定回写 + RightSidePanel/NodeTitleBar 回调) 内聚抽取
import { useNodeOperations } from './composable-use-node-operations.ts';
import { useCanvasActions } from './composable-use-canvas-actions.ts';
import { useContextMenu } from './composable-use-context-menu.ts';
// K4/K5/C4: 连线校验闸 / 模板预设 / 双击缩放 内聚抽取
import { useConnectionGuard } from './composable-use-connection-guard.ts';
import { useTemplates } from './composable-use-templates.ts';
import { usePaneZoom } from './composable-use-pane-zoom.ts';
// Q3 工作流加载 / 自动布局 内聚抽取
import { useLiteGraphLoader } from './composable-use-litegraph-loader.ts';
import { useAutoLayout } from './composable-use-auto-layout.ts';
// window 调试/测试 API 集中注册 (超行数文件治理, 纯搬移)
import { registerCanvasDebugApi } from './node-canvas-debug-api.ts';
import { docSave, docSaveAs, docOpen, docExport } from './doc-io-standard.ts';
import { downloadJson } from './wf-workflow-io.ts';
import { registerCanvasShell } from './node-canvas-shell.ts';
import { registerShellCanvasAutomationHost } from './shell-automation-runtime.ts';
import {
  addExecutionLog,
  nodeStatus, nodeErrorText, nodeRuntime,
} from './core-execution-status.ts';
// 小地图 Houdini 视觉风格与着色判据（开关控件仍走注册表唯一出口）
import { minimapNodePaint, HOUDINI_MINIMAP_STYLE } from './composable-use-minimap.ts';
// Houdini 21 Y 剪线 / J 顺次连线：按下即换光标 + 划过留跟手轨迹（光标图形与热点取自官方 cut.svg / stitch.svg）
import {
    wireCursorOf, wireGestureTrailPoints, HOUDINI_WIRE_GESTURE_STYLE, HOUDINI_STITCH_DOT_RADIUS_PX,
} from './houdini-wire-cursor.ts';
import { boxSelectCursorOf } from './houdini-box-select.ts';
import { controlOf } from './core-registry.ts';
const MinimapToggle = controlOf('toggle');

export default defineComponent({
    name: 'CanvasPanel',
    setup() {
        const ui = useUiStore();
        // 多端适配（批次 1）：<1024 档左右栏默认收起、展开时浮层覆盖画布（见 node-cap-board-skin.css）
        const narrowMq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            ? window.matchMedia('(max-width: 1023px)')
            : null;
        const narrowViewport = ref(narrowMq ? narrowMq.matches : (typeof window !== 'undefined' && layoutTierOf(window.innerWidth) !== 'wide'));
// 无障碍：端口按数据类型形状区分（色盲友好）。widget-renderers 是纯叶子模块（不碰 store）；故由这里（持 store）把开关置给它；开关变了同步，createHandle/createWidgetHandle 读模块态
setColorBlindShapes(ui.colorBlindShapes);
watch(() => ui.colorBlindShapes, (v) => setColorBlindShapes(v));
        const nodes = ref([]);
        // v27.3 选中身份版本号：选区一变就自增，作为 prop 喂给 NodeTitleBar；为什么需要它：`update:nodes` 事件在「纯选中切换」时并不发（见下方；onSelectionChange 的镜像注），nodes[].selected 的响应式通知也不可靠 ——；浮窗的 menuBox 依赖链在热切换（已选中 A → 点 B）上整条沉默，几何冻结在；上一选区（2026-10-30 浏览器实测：切卡后 discD/gap 全是瓦片旧值）；版本号走 props 这条最硬的路：bump ⇒ 本组件重渲染 ⇒ prop 变 ⇒ 浮窗重渲染
        const selectionRev = ref(0);
        const edges = ref([]);
        const byCategory = ref({});
        // QE1: 节点所属包映射 (nodeType -> 包名) — 供节点库按包徽标
        const pkgOfNode = computed(() => {
            const defs = nodeDefs.value || {};
            const { byPackage } = groupByPackage({ nodeDefs: defs, listPackages: nodeRegistry.listPackages() });
            const map = {};
            for (const g of byPackage) {
                for (const t of g.nodeTypes) {
                    map[t] = g.name;
                    // 别名：display_name/name 也可能被节点库作条目 key 使用，一并映射
                    const d = defs[t];
                    if (d) {
                        if (d.display_name) map[d.display_name] = g.name;
                        if (d.name) map[d.name] = g.name;
                    }
                }
            }
            return map;
        });
        const loading = ref(true);
        const error = ref(null);
        const staticNodeTypes = ref({});   // /object_info 注册的节点组件

        // 连线颜色 = 源节点类型色 (设计稿 connection-standard.html) —— 该规则已随；「两条路边」问题一并迁到 ./houdini-edge.ts 渲染时决定, 此处不再持有第二份；styledEdges: map 产生新数组, 需缓存稳定引用避免 vue-flow edges watch 递归；原实现用 map 后新对象做引用比较 (arr.every((e,i)=>_cache[i]===e)) —— map 每次必生成新对象；故比较恒 false → 缓存永不命中 → 每帧重算产生新引用数组 → vue-flow watch:edges → render → 再重算 → 无限递归；(表现为 "Maximum recursive updates exceeded in component <CanvasPanel>", 6bef606 因此未真正生效)；修复: 以【源数组 edges.value 的引用】判定缓存命中, 源未变则返回稳定缓存
        let _edgesSrc = null;
        let _styledNodesSrc = null;
        let _styledDefsSrc = null;
        // nodes-66 真机修复 (2026-09-19 用户报「节点态接口和连线全都看不见」):；应用/编排形态与连线档位**必须**是缓存 key 的一部分 —— 见 styledEdges 内注释
        let _styledAppFormSrc = null;
        let _styledEdgeModeSrc = null;
        let _styledCutKeySrc = '';
        let _styledEdgesCache = null;
        let _normalizeLogged = false;
        // ui-57 六次修正: nodeDefs 提前声明 —— styledEdges 的缓存 key 需把它纳入依赖 (见下)；原声明位置在本 computed 之后 (199 行), computed 体惰性求值虽不会 TDZ, 但提前可消除隐患
        const nodeDefs = ref({});
        const styledEdges = computed(() => {
            const src = edges.value;
            const nodesSrc = nodes.value;
            const defsSrc = nodeDefs.value;
            // nodes-66 真机修复 (2026-09-19): 形态与档位必须在**缓存短路之前**读取并纳入 key；症状 (用户报「节点态原有节点的接口跟连接线消失了」)：编排态下接口在 (54/54 可见)；但连线 path computed opacity = 0.04、8 条边全挂 alpha-edge--hidden = 应用态形态；根因：下方 `appHidden = appCanvasActive.value` 原本写在缓存命中判定**之后**；而缓存 key 只有 (edges 引用, nodes 引用, nodeDefs 引用) 三项；本项目首屏可能直接落**应用态**（工作流存档携带 ui.subState='app'，App.vue；applyGraphSideEffects 恢复）→ 首次求值即算出 hidden 边并缓存；用户切回编排态时；appCanvasActive 变化确实触发了重算，但 edges/nodes/nodeDefs 三引用均未变；→ 直接命中缓存早退，返回的仍是应用态那份 hidden 边 → **编排态连线永久不可见**；修法：缓存 key 纳入 (appCanvasActive, edgeDisplayMode)；两值为原始值类型，比较廉价
            const isAppForm = appCanvasActive.value;
            const edgeMode = ui.edgeDisplayMode;
            const cutKey = wireCutHighlight.value.join(',');
            if (_styledEdgesCache && src === _edgesSrc && nodesSrc === _styledNodesSrc && defsSrc === _styledDefsSrc
                && isAppForm === _styledAppFormSrc && edgeMode === _styledEdgeModeSrc && cutKey === _styledCutKeySrc) {
                return _styledEdgesCache;
            }
            // ui-57 六次修正 (用户「连接线没有对齐到接口上而是链接在文字上」): **把节点定义纳入缓存 key** —— 缓存 key 已纳入 nodeDefs 依赖 (见上方；注释), 此处不再需要额外探针。normalizeEdgesForNodes 依赖 getNodeDef(node.type), 而 node-registry 的 getNodeDef 在 `_nodesDef` 未加载时；返回 null → collectNodeHandleIds 返回空集 → 该节点**跳过修复**。旧缓存 key 只有 (edges 引用, nodes 引用): 若首次求值时定义尚未就绪；(组件挂载前的 render), 就缓存了一份「未修复」的边; 之后定义就绪但 edges/nodes 引用未变 → **永久命中缓存 → 永不修复** → vue-flow 按；sourceHandle 在 handleBounds 找不到把手 → 端点画到节点边界/中心 = 用户看到的「线接在文字上而不是接口上」(实测 e4:；targetHandle=type:messages:JSON 在 chat-dialog 上不存在, 应被归一为 type:messages:STRING, 却始终未修)；读取 nodeDefs.value 既是缓存 key 的一部分, 也建立响应式依赖 → 定义到位后自动重算一次。(缓存短路已上移到本 computed 开头 —— 那里同时；纳入 appCanvasActive / edgeDisplayMode, 见上方 nodes-66 真机修复注释。此处不再重复判定。)；nodes-27 V1: 渲染前把边的 handle id 归一到「节点当前真实渲染的把手」—— vue-flow 按 edge.sourceHandle/targetHandle 在 handleBounds 里；找同 id 把手, 找不到就把连线端点画到节点中心 (「连线乱接穿节点中心」的根因: 蓝图容器旧两段格式 type:TYPE / 折叠容器 _collapsed_；存档旧格式端口名失配)。单点收口在 styledEdges: 服务端/本地/模板/工作区切换/撤销/子图所有入口统一覆盖
            let list = src;
            try {
                const r = normalizeEdgesForNodes(src, nodesSrc, getNodeDef);
                if (r.repaired > 0) {
                    list = r.edges;
                    if (!_normalizeLogged) {
                        logger.info('[CanvasPanel] 连线 handle 归一修复', r.repaired, '处 (端点吸附到真实端口把手)');
                        _normalizeLogged = true;
                    }
                }
            } catch (e) {
                // ui-57 六次修正: 原为静默 catch —— 归一抛错会让**全部**边跳过修复 (repaired 恒 0)；且无任何现场线索。改为显式告警 (仍不阻断渲染)
                logger.warn('[CanvasPanel] 连线 handle 归一失败 (本次不修复, 端点可能落到节点边界):', e);
            }
            _edgesSrc = src;
            _styledNodesSrc = nodesSrc;
            _styledDefsSrc = defsSrc;
            _styledNodesSrc = nodesSrc;
            // nodes-66 真机修复: 形态/档位一并入缓存 key (与开头短路判定同源, 缺一即回到「切态后；仍然命中旧形态缓存」的旧病)
            _styledAppFormSrc = isAppForm;
            _styledEdgeModeSrc = edgeMode;
            _styledCutKeySrc = cutKey;
            const cutTargetSet = new Set(wireCutHighlight.value);
            // nodes-13 §1.4 连线三档呈现: fade 淡化(默认) / clear 清晰; hover 时任意档位临时完全显形 (CSS .alpha-edge--hover-hidden)；nodes-66 复验 (P1-1): 应用形态 (使用中 / 编辑·应用) 连线**默认淡化** ——；成品页面不该有清晰连线; 三档 V 快捷键仍只在编排态生效 (不覆盖用户编排偏好)
            const fade = !isAppForm && edgeMode === 'fade';
            // nodes-66 PM 四次驳回 (2026-09-19): 应用形态连线**隐藏**（不可感知 opacity≤0.05）；编排态保留三档 V 快捷键语义。CSS: .alpha-edge--hidden .vue-flow__edge-path { opacity: .04 }
            const appHidden = isAppForm;
            // 总线折叠（用户 2026-11-03 规则 a：节点上面那一捆是**一根电缆**，外部连过来一次；就等于这一族全连过来了，不该为了"宽度"和"高度"各拉一根线）；判据只有一条：**同一对节点 + 同一个大类 ⇒ 只画一根**；⚠ 这里只改画法，一条边都不删 —— positive/negative 是两条真边（删一条就是把执行改坏）；而它们的端点本来就落在同一颗族点上（把手按 (zone, family) 叠位）；所以"叠着画的两根"与"画一根"在屏上是同一个形状；把后那几根标 hidden 只是不再重画
            const busSeen = new Set<string>();
            // （2026-11-22 用户裁定：一颗端口恒一颗点，多线端点汇同一颗点 ——；散点锚槽预分配随散点样式退役，这里回到只判总线折叠。）
            _styledEdgesCache = list.map(e => {
                // 连线**颜色/线型不在此决定** —— 见 ./houdini-edge.ts 的 HoudiniEdge。原因: 边进 vue-flow store 有两条路 (本 prop / NodeEditorShell；的 flow.setEdges), 后者绕过这里并由 defaultEdgeOptions 补灰色 → 切页签加载的图整片变灰 (2026-09-24 用户报「所有连线都变成灰色」)；渲染时定样式则两条路不可能分叉。这里只保留**形态类** (应用态 hidden / 编排态 fade) 与线型归一；nodes-13 缺陷②: Vue Flow 只读 edge.class (vue-flow-core.mjs 对 edge.class 拼接 class), 不读 className —— 原来设 className 导致；alpha-edge--fade 永不上 DOM, 淡化档无效。改为挂到 edge.class; 保留原样式类 (若有) 一并并入；nodes-66 真机修复 (2026-09-19, 用户报「节点态原有节点的接口跟连接线消失了」): **形态类必须先剥离再重建** —— 形态只有两个来源；(应用态 hidden / 编排态 fade), 任何"读了旧值再拼接"的写法都会让旧形态**不可逆地累积**在 class 字符串里 (真机 CDP 实测累积链:；应用态 `--hidden` → 切编排态 `--hidden` 洗不掉 → 改 fade 档 `--fade --hidden` → 应用↔节点 两套各两份)。由于 .alpha-edge--hidden；把 path 压到 opacity .04 且选择器命中即在, hidden 一残留 **编排态连线就永久不可见**, 且每次切态字符串翻倍增长；根因是"形态类被写进了边数据本身"(经 VueFlow store / 历史快照 / 存档往返等外部路径回流, 单一入口无法穷举封堵) —— 故此处按；白名单式重建**兜底: 先滤掉全部历史形态类, 再由当前 (appCanvasActive, edgeDisplayMode) 唯一决定
                const rawCls = e.className || e.class || '';
                const cls = rawCls
                    .split(/\s+/)
                    .filter(c => c && c !== 'alpha-edge--hidden' && c !== 'alpha-edge--fade')
                    .join(' ');
                const mergedCls = [
                    ...(appHidden ? ['alpha-edge--hidden'] : fade ? ['alpha-edge--fade'] : []),
                    ...(cutTargetSet.has(String(e.id)) ? ['alpha-edge--cut-target'] : []),
                    ...(cls ? cls.split(/\s+/).filter((c) => c !== 'alpha-edge--cut-target') : []),
                ].join(' ');
                // ui-57 四次修正: 线型单点收口在 styledEdges —— 存档/模板/后端数据里的边可能带；历史的 type ('smoothstep'/'default') 或完全没有 type, 若只靠 defaultEdgeOptions；则「显式带旧 type 的边」会绕过新线型 (用户看到的仍是旧曲率)；故此处**强制归一**为 'houdini': 默认边型的唯一真相源 = 这里 + defaultEdgeOptions
                const busKey = busEdgeKey(e);
                const busDup = busSeen.has(busKey);
                if (!busDup) busSeen.add(busKey);
                return { ...e, type: 'houdini', class: mergedCls, hidden: busDup || e.hidden === true };
            });
            return _styledEdgesCache;
        });
        // nodeTypes 是 computed: 在静态节点类型基础上, 动态补充蓝图 UUID 类型；(蓝图容器节点的 type 是动态 UUID, 不在 /object_info 中, 需运行时注册)；注意: 必须保证内容不变时返回【同一对象引用】, 否则 vue-flow 对 nodeTypes prop 做 watch；每次重算新引用会触发它内部 store 更新 → 再 render → 再重算 → 无限递归；(表现为 "Maximum recursive updates exceeded in component <CanvasPanel>")
        let _nodeTypesSnapshot = null;
        const nodeTypes = computed(() => {
            const t = Object.assign({}, staticNodeTypes.value);
            for (const n of nodes.value) {
                if (isBlueprintUuid(n.type) && !t[n.type]) {
                    t[n.type] = getNodeComponent(n.type);
                }
            }
            // 带 `data.subgraph` 的能力节点（auto.retry / auto.if / auto.foreach 这一族）走容器渲染器；判据在 node-registry.containerTypeKeysFrom 一处（画布与锁共读）。不换的后果是实测到的：这三颗在画布上**一格把手都长不出来**（0 个 .vue-flow__handle），用户既接不了线也进不去重试体；而「接口上输入下输出」与「用户可调整性强」正是这一族必须满足的那两条
            for (const key of containerTypeKeysFrom(nodes.value)) {
                t[key] = getContainerComponent();
            }
            // 未注册 / 包加载失败的类型一律挂 Houdini 错误板（复用正常板形制 + 标准端口），
            // 绝不让 vue-flow 退回默认白卡（--vf-node-bg:#fff）。
            t[MISSING_NODE_SENTINEL] ||= getMissingNodeComponent(MISSING_NODE_SENTINEL);
            const missingTypes = new Set();
            for (const n of nodes.value) {
                const nt = String(n.type || '');
                const isSentinel = nt === MISSING_NODE_SENTINEL;
                const realType = String(n.data?.nodeType || nt);
                if (!nt) continue;
                if (isSentinel || !t[nt]) {
                    missingTypes.add(nt);
                    reportMissingNodeType(realType, n.data);
                }
            }
            // 从已有连线还原缺失节点的真实端口（"type:名:类型"）：这样旧边不会脱靶，
            // 端口的画法与位置仍由 createHandle + R12 端口数学统一给出，不另造一套把手。
            const missingPorts = new Map<string, MissingNodePorts>();
            if (missingTypes.size) {
                const nodeTypeById = new Map(nodes.value.map((n) => [String(n.id), String(n.type || '')]));
                const addPort = (nodeId: unknown, handleId: unknown, dir: 'inputs' | 'outputs') => {
                    const nt = nodeTypeById.get(String(nodeId));
                    if (!nt || !missingTypes.has(nt)) return;
                    const p = parseMissingHandleId(handleId);
                    if (!p) return;
                    const bucket = missingPorts.get(nt) || { inputs: [], outputs: [] };
                    if (!bucket[dir].some((x) => x.name === p.name && x.portType === p.portType)) bucket[dir].push(p);
                    missingPorts.set(nt, bucket);
                };
                for (const e of edges.value) {
                    addPort(e.target, e.targetHandle, 'inputs');
                    addPort(e.source, e.sourceHandle, 'outputs');
                }
            }
            const missingKey = [...missingTypes].sort().map((nt) => {
                const p = missingPorts.get(nt);
                const sig = (list: { name: string; portType: string }[]) => list.map((x) => `${x.name}:${x.portType}`).join(',');
                return nt + ':' + (p ? sig(p.inputs) + '>' + sig(p.outputs) : '');
            }).join('|');
            for (const nt of missingTypes) {
                const n = nodes.value.find((x) => String(x.type || '') === nt);
                const realType = String(n?.data?.nodeType || nt);
                t[nt] = getMissingNodeComponent(realType, missingPorts.get(nt));
            }
            const key = Object.keys(t).sort().join('|') + '::' + nodes.value.length + '::' + missingKey;
            if (_nodeTypesSnapshot && _nodeTypesSnapshot.key === key) {
                return _nodeTypesSnapshot.value; // 内容未变 → 返回稳定引用, 避免 vue-flow watch 递归
            }
            _nodeTypesSnapshot = { key, value: t };
            return t;
        });
        // ui-57 四次修正: Houdini 曲率自定义边类型注册表；用 markRaw + module 级常量, 保证引用稳定 (vue-flow 对 edgeTypes 做 watch, 变引用会触发递归)
        const houdiniEdgeTypes = markRaw({ houdini: markRaw(HoudiniEdge) });
        // ui-57 六次修正: nodeDefs 已提前到 styledEdges 之前声明 (缓存 key 需要它)。
        const showRightPanel = ref(!narrowViewport.value);   // A1: 默认展开右侧属性面板 (ui-20: 去顶栏后左右栏例常驻; <1024 默认收起)
        // 工作流名 + 状态显示 (Q1/Q2 接入)
        const workflowName = ref('默认工作流'); // 占位串与保存路径共用同一份口径，见 useWorkflowPersistence 的 UNTITLED_WORKFLOW_NAME
        const statusMsg = ref('');           // 操作结果文字 (保存/加载/运行)
        const statusKind = ref('idle');      // 'idle' | 'info' | 'success' | 'error'
        // stream-01 P2: 运行锁收口到 ui-store 单一来源 —— 原本地 ref 与 App.vue 的 ui.isRunning；不同源，导致「聊天发送」与「画布运行」可同时跑，各自覆盖全局 executionResults；必须经 storeToRefs 取: setup store 上 `ui.isRunning` 是**已解包的布尔值**；直接赋值给本地名会让 `isRunning.value = true` 在严格模式下抛；"Cannot create property 'value' on boolean 'false'" —— 运行按钮一点就废
        const { isRunning } = storeToRefs(ui); // 运行中锁按钮 (仍与 App.vue 同源)
        let statusTimer = null;

        // S4: 运行模式菜单 + 队列面板
        const runMode = ref('normal');       // 'normal' | 'fast' | 'debug' | 'selected'
        const showRunModeMenu = ref(false);
        const queuePanelOpen = ref(false);   // N12: 任务队列下拉浮层展开/收起
        const queueDrawerTab = ref('active'); // N12: 下拉浮层初始 tab: 'active' | 'failed' (N11: 移除 history)
        const RUN_MODES = [
            { value: 'normal',  label: '正常执行',    desc: '执行整个工作流' },
            { value: 'fast',    label: '快速执行',    desc: '跳过已缓存节点' },
            { value: 'debug',   label: '调试执行',    desc: '逐步执行并输出日志' },
            { value: 'selected', label: '跑到选中', desc: '执行选中节点及其全部上游' },
        ];

        // P4: 多 tab 工作区 (System B) —— 已抽取为 composable, 见 ./use-workspace-tabs.ts；依赖显式注入 (nodes/edges/workflowName/batchUpdate/setStatus); 解构名与原先一致 → 下方代码零改动
        const {
            workspaces, activeWorkspaceId, editingTabId, editingTabName,
            markDirty, clearDirty, saveActiveWorkspace, switchWorkspace,
            addWorkspace, startRenameTab, commitRenameTab, closeWorkspace,
        } = useWorkspaceTabs({ nodes, edges, workflowName, batchUpdate, setStatus });

        // S5: 左侧面板切换 (节点库 / 工作流文件)
        const leftPanelMode = ref('nodes'); // 左栏当前页: 'nodes' | 'blueprints' | 'workflows' | 'packages'
        const showLeftPanel = ref(!narrowViewport.value);   // A2: 默认展开左侧节点库 (ui-20: 去顶栏后左右栏例常驻; <1024 默认收起)
        // 跨档切换：进窄屏收起左右栏，回桌面档恢复默认展开（用户可随时用顶栏钮再切换）
        function applyNarrowViewport() {
            const narrow = !!(narrowMq && narrowMq.matches);
            if (narrow === narrowViewport.value) return;
            narrowViewport.value = narrow;
            showLeftPanel.value = !narrow;
            showRightPanel.value = !narrow;
        }
        // nodes-66 复验 (P1-1/P1-4/P2-3): 应用形态画布语义 ——；appCanvasActive = 使用中 / 编辑·应用 (画布承载真实 UI)
        const appCanvasActive = computed(() => ui.mode === 'use' || (ui.mode === 'edit' && ui.subState === 'app'));
        // nodes-66 PM 四次驳回 (2026-09-19): 应用形态（含编辑·应用）**整体锁定视口与节点几何** ——；视口禁滚轮缩放/平移，节点禁拖拽（布局调整一律走 AppLayoutChrome 的分割条/tab 拖拽；只写 store.appLayout，绝不写回节点几何）。仅编排态保留 vue-flow 原生编辑
        const appCanvasLocked = appCanvasActive;
        // nodes-66 方案 B (2026-09-19 用户拍板): 瓦片 displayNodes override 已退役 ——；应用态由 app-dock/AppDockLayout.vue (dockview-vue) 承载, 本画布在应用态；v-show 隐藏**不卸载**, 内部 store 全程只见编排几何, 切回编排态零残留

        // S5: 工作区 "图形/应用" 下拉菜单 (顶部工作流 tab 旁)
        const showWorkspaceTypeMenu = ref(false);

        // B-top-2: 图形渲染模式 (经典/现代) — 持久化到 localStorage('render-mode')
        const renderMode = ref(localStorage.getItem('render-mode') || 'modern');
        const showRenderModeMenu = ref(false);
        function setRenderMode(mode) {
            renderMode.value = mode;
            localStorage.setItem('render-mode', mode);
            showRenderModeMenu.value = false;
        }

        // S5: 设置弹窗 (AA1.2 已单例化到 App.vue, 此处仅保留主题读取)
        const settings = ref(loadSettings());
        // 「改设置当场生效」：订阅设置保存总线，收到就重读整份设置写回同一 ref
        // （ref 更新 → 本渲染函数里所有 settings.value.* 当场重算；appCanvasLocked 等无关项不受影响）。
        // setup 期就订阅（不等 onMounted），确保任何时序下保存事件都不漏；退订在 onBeforeUnmount。
        let unsubscribeSettingsSaved: (() => void) | null = null;

        // A6/E4: 控制说明角标状态 (V/H/Q 切换)
        const showLinks = ref(true);       // V 连线显示
        const flippedH = ref(false);       // H 水平翻转
        // 这里曾有 `const muted = ref(false) // Q 静音` —— 它写的 data.muted 全仓没人读；那枚开关跟着一起没了（快捷键现在走 onToggleBypass 那一个真写口，方向由 batchNext 给；不需要本地那一份"整批开还是整批关"的翻转状态：本地翻转就是「按两次看哪一边」那种病）

        // A5: 顶部菜单全展开状态（Esc / 点击外部关闭用；运行条已移除，无展开入口）
        const showFullMenu = ref(false);

        // nodes-13 §1.4: 连线三档循环 (V 快捷键): 隐藏 → 淡化(fade, 默认) → 清晰(clear) → 隐藏…；淡化/清晰仅改呈现样式 (opacity/class), 不增删连线数据 (L3 红线); 隐藏档才置 edges.hidden
        const EDGE_STAGES = ['hide', 'fade', 'clear'];
        let _edgeStageIdx = 0;
        function onToggleLinks() {
            _edgeStageIdx = (_edgeStageIdx + 1) % EDGE_STAGES.length;
            const stage = EDGE_STAGES[_edgeStageIdx];
            if (stage === 'hide') {
                edges.value = edges.value.map(e => ({ ...e, hidden: true }));
                showLinks.value = false;
            } else {
                edges.value = edges.value.map(e => ({ ...e, hidden: false }));
                showLinks.value = true;
                ui.setEdgeDisplayMode(stage === 'clear' ? 'clear' : 'fade');
            }
            setStatus(stage === 'hide' ? '连线已隐藏' : stage === 'clear' ? '连线已清晰' : '连线已淡化', 'info');
        }
        function onToggleFlipH() {
            const selected = nodes.value.filter(n => n.selected);
            if (selected.length === 0) { setStatus('请先选中节点', 'error'); return; }
            flippedH.value = !flippedH.value;
            nodes.value = nodes.value.map(n => n.selected
                ? { ...n, data: { ...n.data, flippedH: flippedH.value } }
                : n);
            setStatus('已水平翻转 ' + selected.length + ' 节点', 'info');
        }
        function onToggleBypassViaKey() {
            const selected = nodes.value.filter(n => n.selected);
            if (selected.length === 0) { setStatus('请先选中节点', 'error'); return; }
            // 这一枚此前写的是 `data.muted` —— 全仓没有任何人读它（引擎不读、存盘不收、画布不画）；于是 m / q 按下去**什么都不会发生**，而快捷键面板上写着「静音 / 取消静音」：那就是 治过的那个假开关，从右键菜单赶走后又在快捷键里留了一份；现在它落进本应用真有的那一态（忽略 = 这一轮不执行、接线跨过）；方向**不在这里判** —— 那一个写口里有一份（lib/batch-state:batchNext 就住在它里面）；画布再算一次就是「两份判据早晚一边松一边紧」（node-groups-persist 那条锁钉的正是这一条）；写口把落到哪一边回出来，这句才说得出「已忽略」还是「已取消忽略」；刻意**不**新造「静音」那一态：ComfyUI 的 mute 与 bypass 是两个 mode（NEVER / BYPASS；现读 E:\comfyui-fe 的 useSelectedNodeActions.ts:31-34），而我们的引擎只实现了；「跨过」这一种 —— 摆一个只改数据没人执行的第二态，就是同一个病换个名字
            const ids = selected.map((n) => String(n.id));
            const applied = onToggleBypass(ids);
            setStatus(applied
                ? `已忽略 ${ids.length} 颗（这一轮不执行，接线跨过它们）`
                : `已取消忽略 ${ids.length} 颗`, 'info');
        }

        // AA1.2: 设置弹窗已单例化到 App.vue（NodeEditorShell 的 ⚙ 经 alpha-open-settings 事件驱动 App 单例）；本组件不再持有本地 SettingsModal 实例及配套开合/更新逻辑

        // S5 → ③: 节点分组的真相源搬到 ui-store（与 nodes/edges/appLayout 同一域）；搬的理由不是洁癖：分组建在画布本地 ref 里 ⇒ tab 的 liveGraph()/载图快照看不见它；「建了组、点了保存、重开没有」就是这么发生的，而且连未保存的星都不亮；画布仍只读这一个 computed；写经 addGroup/updateGroup/removeGroup（形状在那一侧归一）
        const groups = computed(() => ui.groups);
        // C3: 注释对象的真相源同样在 ui-store（与 groups 并列），画布只读这一份
        const comments = computed(() => ui.comments || []);

        function createGroupFromSelection() {
            const picked = nodes.value.filter(n => n.selected);
            // 下钻视图里那两块「连入 / 连出」是**派生件**（位置由内容包围盒现算，下次进去会重算）；把它们圈进矩形里 = 存下一块与内容无关的框，重进时里面没人（① 同款空框；只是这次是自己在里面打组打出来的）。所以先摘掉它们，再按剩下的人数判
            const selected = picked.filter(n => !isInterfaceNodeId(n.id));
            const dropped = picked.length - selected.length;
            if (selected.length < 2) {
                setStatus(dropped
                    ? `连入 / 连出那两块是接口视图，不能圈进分组 —— 摘掉它们之后只剩 ${selected.length} 颗，分组至少要 2 颗`
                    : '请至少选中 2 个节点进行分组', 'error');
                return;
            }
            const g = createGroup(selected, groups.value);
            if (g) {
                ui.addGroup(g);
                // 套娃要说出来：用户看不到「父框」这一格（它是算出来的），只看得见拖外层时；内层跟着走 —— 那一步之前先让他知道这块新框落在谁家里
                const pid = groupParentId(groups.value.filter((x) => x.id !== g.id), g);
                const parent = pid ? groups.value.find((x) => x.id === pid) : null;
                setStatus('已创建分组: ' + g.name + ' (' + selected.length + ' 节点)'
                    + (parent ? ` · 套在「${parent.name}」里，拖那一层会带着它走` : ''), 'success');
            } else {
                // 正常选区不会走到这里（groupHull 走 nodeBox，尺寸没量到也有兜底 W/H，≥2 个真实节点必出框）；但真走到了要说出来 —— 沉默失败正是用户报的那个「点了没反应」的形状（§1.6）
                setStatus('没能算出分组框（选中节点的坐标不可用），请重试或重新框选', 'error');
            }
        }

        /* 点标题条 = 选中的是**这一块框自己**，不是框里每颗节点（用户 2026-10-02：「现在选中后变成了全选所有的节点…你要学一下 ComfyUI」）；所以这里只记一个 id，**一个字都不碰 nodes** —— 拖动时「搬谁」由 GroupLayer；按当下几何现算着报过来（onMoveNodesInGroup），与选中态是两件事；派生而不是存？存了确实要负责在所有清选区的路径上跟着清，但那是可以列全的：点空白 / 点节点 / 框选变化 / 取消分组 / 切图换标签，五条都在下面接了；反过来「靠节点的 selected 派生组选中」就是本次这条 bug 的本身，不能再用 */
        const selectedGroupId = ref('');
        const selectedGroup = computed(() =>
            groups.value.find((g) => g.id === selectedGroupId.value) || null);

        function onSelectGroup(groupId) {
            selectedGroupId.value = String(groupId || '');
        }
        function clearGroupSelection() {
            if (selectedGroupId.value) selectedGroupId.value = '';
        }

        // 改名只有一个弹窗落点：双击标题条、右键「重命名」、顶部菜单「重命名」三条路都到这里。
        function onRenameGroup(groupId) {
            const g = groups.value.find((x) => x.id === groupId);
            if (!g) return;
            const name = window.prompt('请输入组名称:', g.name || '未命名组');
            if (name === null) return;                 // 取消 = 什么都没发生
            const next = String(name).trim();
            if (!next) {                               // 空白名不许静默保留旧名 —— 那会让人以为改成了空
                setStatus('组名不能为空，已保留原名「' + g.name + '」', 'error');
                return;
            }
            ui.updateGroup(groupId, { name: next });
            setStatus('已改名为「' + next + '」', 'success');
        }

        function onMoveNodesInGroup(updates) {
            nodes.value = nodes.value.map(n => {
                const upd = updates[n.id];
                if (!upd) return n;
                return { ...n, position: { x: upd.x, y: upd.y } };
            });
        }

        // ③: 拖动分组时矩形必须跟着走（GroupLayer 现算成员后随动 emit 过来）；旧形状只动节点、框原地不动 —— 那份原地不动的框一旦落盘，重开看到的就是空框
        function onGroupBoundsUpdate(groupId, patch) {
            ui.updateGroup(groupId, patch);
        }

        function onUngroup(groupId) {
            const existed = groups.value.some(x => x.id === groupId);
            if (!existed) return;
            ui.removeGroup(groupId);
            // 选中的那块框被拆了，选区必须一起清掉 —— 留着就是「顶部菜单还在，而它指的组没了」
            if (selectedGroupId.value === groupId) selectedGroupId.value = '';
            // 拆的只是这一层：里面的子框本来就是各自独立的一块矩形（父子是算出来的，没有要断的链）；所以它们照旧在画布上 —— 不说这一句，用户会以为子框跟着没了
            const kids = childGroupCount(groups.value, groupId);
            setStatus(kids
                ? `已取消这一层分组（里面的 ${kids} 块子框照旧，它们现在自己是一层）`
                : '已取消分组', 'info');
        }

        // 组颜色此前没有任何入口（用户 2026-10-02「这个没办法改颜色」）：色板住 lib/node-groups.ts 一份，这里只做「把选中的色写回这一块矩形」
        function onRecolorGroup(groupId, color) {
            ui.updateGroup(groupId, { color });
        }


        function setStatus(msg, kind = 'info') {
            statusMsg.value = msg;
            statusKind.value = kind;
            if (statusTimer) clearTimeout(statusTimer);
            statusTimer = setTimeout(() => { statusMsg.value = ''; statusKind.value = 'idle'; }, 4000);
        }

        // ─── S1: 右键菜单 + 剪贴板 ─────────────────────────────────────；contextMenu: null 或 { x, y, items: [{label, action, submenu?, disabled?}] }
        const contextMenu = ref(null);
        // 节点名行内改名浮框（单击瓦片名字弹在锚点位置；唯一输入框）
        const inlineRename = ref<any>(null);
        // 剪贴板: 内存中的节点副本 (Ctrl+C/V) — 跨图共享见 module 级 _globalClipboard

        // P4: 撤销/重做历史栈 (E2) —— 已抽取为 composable, 见 ./use-canvas-history.ts
        const { pushHistory, onUndo, onRedo } = useCanvasHistory({ nodes, edges, setStatus });

        // P4: MiniMap (S1/ui-50) —— 已抽取为 composable, 见 ./use-minimap.ts；useVueFlow(FLOW_ID) 在 composable 内仍处于 setup 同步上下文; 解构名与原先一致 → 下方代码与 render 零改动
        const {
            FLOW_ID, flowInstance, flowSetCenter, flowVueFlowRef, flowZoomIn, flowZoomOut, flowFitView,
            flowViewport, MINIMAP_W, MINIMAP_H, MINIMAP_PAD,
            minimapOptions, minimapVisible, minimapFlash, minimapDragging, minimapSettingsOpen,
            nodeBounds, minimapTransform, viewportRect, minimapViewportDraw, minimapZoomPct,
            onMinimapClick, minimapCollapse, minimapExpand, onMinimapDblClick,
            onMinimapPointerDown, onMinimapPointerMove, onMinimapPointerUp, onMinimapPointerCancel,
            toggleMinimapOption, toggleMinimapSettings, onMinimapZoomIn, onMinimapZoomOut, onMinimapFitView, onMinimapWheel,
        } = useMinimap({ nodes, edges });

        // ─── : 鼠标当前落在画布的哪一处 ────────────────────────────；为什么要自己记着：键盘那一刻（Ctrl+V / Ctrl+X）的事件里不带坐标，想知道「鼠标现在在哪」；只能提前在 pointermove 上记 —— 用户要的「粘贴/拖出跟着鼠标落下」全靠这一格；刻意用**非响应式**的普通对象而不是 ref：每次 pointermove 都写 ref 会让订阅它的整屏重渲染；而「节点一多就卡」正是这一类放大器（鼠标每划一下 = 一轮全量 diff）
        const lastCanvasPointer = { x: 0, y: 0, seen: false };
        function rememberCanvasPointer(e: any) {
            if (!e) return;
            lastCanvasPointer.x = e.clientX;
            lastCanvasPointer.y = e.clientY;
            lastCanvasPointer.seen = true;
        }
        /* 屏幕(client)坐标 → 流坐标。公式只有一份（canvas-geometry.screenToFlow）；容器 rect 取 vue-flow 自己的那个 ref —— 与库内 screenToFlowCoordinate 读的是同一个 rect；不另找一层壳去量（外层壳与 .vue-flow 之间哪天多了 padding，两份就会差出那一截） */
        function flowPointAt(clientX: number, clientY: number) {
            const rect = flowVueFlowRef?.value?.getBoundingClientRect?.() ?? null;
            return screenToFlow(clientX, clientY, rect, flowViewport.value);
        }
        /** 鼠标当前所在的流坐标；从没在画布上动过回 null（粘贴退回 30px 级联，不假装知道位置） */
        function pointerAnchor() {
            return lastCanvasPointer.seen ? flowPointAt(lastCanvasPointer.x, lastCanvasPointer.y) : null;
        }

        // ─── Tab 节点菜单（Houdini Tab menu 形制，2026-11-21 一期）──────────────；按 Tab 弹出搜索面板，选中一项就地建节点。开启动作经 keymap('openTabMenu') →；useDragAndKeys 分发回这里；菜单打开时会先关掉右键菜单，避免两层浮层叠着；建节点走 createNodeInstance + claimNewNode —— 与拖出/克隆同一条身份判据
        const tabMenuOpen = ref(false);
        // Houdini Find / Quick Navigate 浮层（S1）：命令总表 → window 事件 → 这里开合；判据在 node-find.ts
        const findOpen = ref(false);
        const findInitialText = ref('');
        const findStepSignal = ref(0);
        const quickNavOpen = ref(false);
        function onPaletteSetShape(nodeId: string, shape: string, makeDefault: boolean) {
            const target = (nodes.value as any[]).find((n: any) => String(n.id) === String(nodeId));
            if (!target) { setStatus('请先选中一个节点再选形状', 'warn'); return; }
            if (makeDefault) {
                setDefaultShapeForType(String(target.type || ''), shape);
                nodes.value = (nodes.value as any[]).map((n: any) => String(n.type || '') === String(target.type || '')
                    ? { ...n, data: { ...n.data, shape } } : n);
                setStatus('已把同类型默认形状设为 ' + shape, 'info');
            } else {
                nodes.value = (nodes.value as any[]).map((n: any) => String(n.id) === String(target.id)
                    ? { ...n, data: { ...n.data, shape } } : n);
                setStatus('已设置节点形状：' + shape, 'info');
            }
        }
        function onPaletteSetColor(nodeId: string, color: string, makeDefault: boolean) {
            const target = (nodes.value as any[]).find((n: any) => String(n.id) === String(nodeId));
            if (!target) { setStatus('请先选中一个节点再选颜色', 'warn'); return; }
            const apply = (n: any) => {
                const data = { ...n.data };
                if (color) data.color = color; else delete data.color;
                return { ...n, data };
            };
            if (makeDefault) {
                setDefaultColorForType(String(target.type || ''), color);
                nodes.value = (nodes.value as any[]).map((n: any) => String(n.type || '') === String(target.type || '') ? apply(n) : n);
                setStatus('已把同类型默认颜色设为 ' + (color || '默认'), 'info');
            } else {
                nodes.value = (nodes.value as any[]).map((n: any) => String(n.id) === String(target.id) ? apply(n) : n);
                setStatus('已设置节点颜色：' + (color || '默认'), 'info');
            }
        }
        function onFindBulkRename(detail: any) {
            const find = String(detail?.find || '');
            const rep = String(detail?.replace ?? '');
            if (!find) { setStatus('批量改名：请先在 Find 里输入要匹配的名字或模式', 'warn'); return; }
            const usePattern = detail?.pattern === true || isPatternQuery(find);
            const res = renameNodesBulk(nodes.value as any[], {
                find, replace: rep, pattern: usePattern, ignoreCase: detail?.ignoreCase === true,
            });
            nodes.value = res.nodes as any;
            setStatus(res.renamed ? '已批量改名 ' + res.renamed + ' 个节点' : '没有节点名匹配「' + find + '」', res.renamed ? 'success' : 'info');
        }
        const wiring = ref(false)
        const connectorMenu = ref<any>(null)
        // 端口菜单：外点 / Esc / 新菜单互斥统一走壳浮层管理器（此前没有任何外点关闭）
        useOverlayDismiss({
            id: 'connector-menu',
            kind: 'menu',
            active: () => !!connectorMenu.value,
            root: () => document.querySelector('[data-overlay="connector-menu"]'),
            onDismiss: () => { connectorMenu.value = null },
        })
        function onConnectorMenu(e: any) {
            const d = e?.detail || {};
            const nodeId = String(d.nodeId || '')
            if (!nodeId) return
            const node = (nodes.value as any[]).find((n: any) => String(n.id) === nodeId)
            if (!node) return
            const ports: Array<{ id: string; dir: 'in' | 'out'; label: string }> = []
            try {
                const host = document.querySelector('.vue-flow__node[data-id="' + nodeId.replace(/"/g, '\\"') + '"]')
                host?.querySelectorAll('.vue-flow__handle').forEach((el) => {
                    const id = el.getAttribute('data-handleid') || el.getAttribute('data-handle-id') || el.getAttribute('data-handle') || el.getAttribute('data-id') || ''
                    if (!id) return
                    const cls = el.getAttribute('class') || ''
                    const dir: 'in' | 'out' = /source/.test(cls) ? 'out' : 'in'
                    const lp = id.split(':'); ports.push({ id, dir, label: (lp.length > 1 ? lp[1] : lp[0]) || id })
                })
            } catch { /* ignore */ }
            connectorMenu.value = { nodeId, x: Number(d.x || 0), y: Number(d.y || 0), title: String(node.data?.title || node.data?.name || node.type || nodeId), ports }
            setStatus('端口菜单：点一个输入/输出口开始接线（Alt+LMB 节点）', 'info')
        }
        function pickConnectorPort(port: { id: string; dir: 'in' | 'out'; label: string }) {
            const menu = connectorMenu.value
            if (!menu) return
            const host = document.querySelector('.vue-flow__node[data-id="' + String(menu.nodeId).replace(/"/g, '\\"') + '"]')
            let target: Element | null = null
            host?.querySelectorAll('.vue-flow__handle').forEach((el) => {
                const id = el.getAttribute('data-handleid') || el.getAttribute('data-handle-id') || el.getAttribute('data-handle') || el.getAttribute('data-id') || ''
                if (id === port.id) target = el
            })
            if (target) {
                const r = (target as Element).getBoundingClientRect()
                const opts = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, buttons: 1 }
                try {
                    ;(target as Element).dispatchEvent(new PointerEvent('pointerdown', opts as any))
                    ;(target as Element).dispatchEvent(new MouseEvent('mousedown', opts as any))
                    setStatus((port.dir === 'out' ? '从输出口「' : '从输入口「') + port.label + '」开始拉线，拖到目标端口松开即可', 'info')
                } catch {
                    setStatus('这个端口当前拿不到把手位置', 'warn')
                }
            } else {
                setStatus('端口「' + port.label + '」当前不在画布上', 'warn')
            }
            connectorMenu.value = null
        }
        function onConnectorMenuClose() { connectorMenu.value = null }
        function onNodeDragStop(params: any) {
            const nodeId = String(params?.node?.id || '')
            if (!nodeId) return
            const ev = params?.event
            const hasEv = ev && typeof ev.clientX === 'number' && (ev.clientX || ev.clientY)
            const cx = hasEv ? ev.clientX : lastCanvasPointer.x
            const cy = hasEv ? ev.clientY : lastCanvasPointer.y
            if (!cx && !cy) return
            const pt = flowPointAt(cx, cy)
            const polys: Array<{ id: string; points: Array<[number, number]> }> = []
            try {
                document.querySelectorAll('.vue-flow__edge[data-id]').forEach((el) => {
                    const id = el.getAttribute('data-id') || ''
                    const pathEl = el.querySelector('.vue-flow__edge-path') as SVGPathElement | null
                    if (!id || !pathEl || typeof pathEl.getTotalLength !== 'function') return
                    const len = pathEl.getTotalLength()
                    if (!(len > 0)) return
                    const pts: Array<[number, number]> = []
                    for (let i = 0; i <= 16; i++) { const p = pathEl.getPointAtLength((len * i) / 16); pts.push([p.x, p.y]) }
                    polys.push({ id, points: pts })
                })
            } catch { return }
            if (!polys.length) return
            const zoom = Number(flowViewport.value?.zoom) || 1
            const hit = dropOnEdge(polys, pt, { maxDistance: 18 / zoom })
            if (!hit) return
            const edge = (edges.value as any[]).find((ed: any) => String(ed.id) === String(hit))
            if (!edge || String(edge.source) === nodeId || String(edge.target) === nodeId) return
            edges.value = splitEdgeAt(edges.value as any[], hit, nodeId)
            pushHistory()
            setStatus('已把节点插进连线中（原连线自动拆成两段）', 'info')
        }
        function onNavBookmarkAdd() {
            const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 }
            const bm = addNavBookmark('书签 ' + (listNavBookmarks().length + 1), { x: vp.x, y: vp.y, zoom: vp.zoom })
            setStatus('已保存网络位置书签：' + bm.name, 'info')
            return bm
        }
        function onNavBookmarkRestore(e: any) {
            const id = String(e?.detail?.id || '')
            const bm = restoreNavBookmark(id)
            if (!bm) { setStatus('找不到这个位置书签', 'warn'); return }
            try { flowInstance?.setViewport?.({ x: bm.x, y: bm.y, zoom: bm.zoom }) } catch { /* ignore */ }
            setStatus('已跳到书签：' + bm.name, 'info')
        }
        function selectAndRevealNode(nodeId: string) {
            const id = String(nodeId || '');
            if (!id) return;
            nodes.value = (nodes.value as any[]).map((n: any) => ({ ...n, selected: String(n.id) === id }));
            const n = (nodes.value as any[]).find((x: any) => String(x.id) === id);
            if (!n) return;
            const x = Number(n.position?.x || 0) + 100;
            const y = Number(n.position?.y || 0) + 40;
            try {
                if (typeof flowSetCenter === 'function') flowSetCenter(x, y, { zoom: flowViewport.value?.zoom || 1, duration: 150 });
                else if (typeof flowFitView === 'function') flowFitView({ nodes: [{ id }], duration: 150, maxZoom: 1.4 });
            } catch { /* 视口没准备好就只选中 */ }
            setStatus('已定位节点：' + String(n.data?.title || n.data?.name || id), 'info');
        }
        function onOpenFindEvent(e: any) {
            findInitialText.value = String(e?.detail?.text || '');
            quickNavOpen.value = false;
            findOpen.value = true;
        }
        function onFindNextEvent() {
            findOpen.value = true;
            quickNavOpen.value = false;
            findStepSignal.value += 1;
        }
        function onFindPrevEvent() {
            findOpen.value = true;
            quickNavOpen.value = false;
            findStepSignal.value -= 1;
        }
        function onOpenQuickNavEvent() {
            findOpen.value = false;
            quickNavOpen.value = true;
        }
        function onCloseFindOverlays() {
            findOpen.value = false;
            quickNavOpen.value = false;
        }
        function newCommentId(): string {
            const taken = new Set((ui.comments || []).map((c: any) => String(c && c.id)));
            let id = 'comment_' + Date.now();
            let n = 2;
            while (taken.has(id)) id = 'comment_' + Date.now() + '_' + (n++);
            return id;
        }
        function onCreateStickyNote() {
            const anchor = (typeof pointerAnchor === 'function' && pointerAnchor()) || { x: 120, y: 120 };
            // Houdini 按鼠标位置放便签；Aziya 的右/左参数栏会盖住画布一段，鼠标落在栏上方时
            // 整张便签会藏到栏底下（右键菜单、最小化按钮都点不到）——把新建落点夹进可见画布
            const flowRect = flowVueFlowRef?.value?.getBoundingClientRect?.() ?? null;
            let visible = flowRect ? { left: flowRect.left, top: flowRect.top, right: flowRect.right, bottom: flowRect.bottom } : null;
            if (visible) {
                for (const el of document.querySelectorAll('.az-side--right, .right-side-panel, .az-side--left, .left-side-panel')) {
                    const b = el.getBoundingClientRect();
                    if (b.width <= 0 || b.height <= 0) continue;
                    if (b.left > visible.left && b.left < visible.right) visible.right = b.left;
                    else if (b.right > visible.left && b.right < visible.right) visible.left = b.right;
                    if (b.top > visible.top && b.top < visible.bottom) visible.bottom = b.top;
                    else if (b.bottom > visible.top && b.bottom < visible.bottom) visible.top = b.bottom;
                }
            }
            let safe = clampCommentAnchorToVisible(anchor, flowViewport.value, flowRect, visible);
            // 第二道保险：不管侧栏多宽、视口怎么缩放，直接问浏览器「便签标题条中心点是不是露在画布上」；
            // 被右栏/浮层盖住就往左挪，直到真能点中（第一道用矩形求交，遇到侧栏与画布边界相切等情形会漏）
            if (flowRect && typeof document.elementFromPoint === 'function') {
                const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 };
                const z = Number(vp.zoom) > 0 ? Number(vp.zoom) : 1;
                const vx = Number(vp.x) || 0;
                const vy = Number(vp.y) || 0;
                const visibleAt = (a: { x: number; y: number }) => {
                    const sx = flowRect.left + vx + (a.x + COMMENT_DEFAULT_W / 2) * z;
                    const sy = flowRect.top + vy + (a.y + 14) * z;
                    const hit = document.elementFromPoint(sx, sy) as Element | null;
                    return !!hit && !!hit.closest?.('.vue-flow__pane, .alpha-comment-layer, .vue-flow__node');
                };
                for (let i = 0; i < 40 && !visibleAt(safe); i++) {
                    safe = { x: safe.x - 60, y: safe.y };
                }
            }
            const id = newCommentId();
            ui.addComment(makeComment(id, '', safe));
            setStatus('已添加便签（右键改字号/底色，拖标题条移动）', 'info');
        }
        function onCreateNetworkBox() {
            const manipulated = (nodes.value as any[]).filter((n: any) => n.selected && !isInterfaceNodeId(String(n.id)));
            if (manipulated.length < 1) { setStatus('请先选中节点再添加网络框（Shift+O）', 'warn'); return; }
            const g = createGroup(manipulated, groups.value);
            if (!g) { setStatus('没能算出网络框范围，请重试', 'warn'); return; }
            ui.addGroup(g);
            setStatus('已创建网络框：' + g.name + '（' + manipulated.length + ' 节点）', 'info');
        }
        function minimizeHit(group) {
            const selectedNodes = (nodes.value as any[]).filter((n: any) => n.selected);
            if (String(group.id) === String(selectedGroupId.value)) return true;
            if (!selectedNodes.length && !selectedGroupId.value) return true;
            return selectedNodes.some((n: any) => n.position && n.position.x >= group.x && n.position.x <= group.x + group.width && n.position.y >= group.y && n.position.y <= group.y + group.height);
        }
        function commentHit(c) {
            const selectedNodes = (nodes.value as any[]).filter((n: any) => n.selected);
            if (!selectedNodes.length && !selectedGroupId.value) return true;
            return selectedNodes.some((n: any) => n.position && n.position.x >= c.x && n.position.x <= c.x + c.width && n.position.y >= c.y && n.position.y <= c.y + c.height);
        }
        function onMinimizeItems() {
            const touched: string[] = [];
            for (const gg of groups.value as any[]) {
                if (minimizeHit(gg) && !gg.minimized) { ui.updateGroup(gg.id, { minimized: true }); touched.push(gg.id); }
            }
            for (const c of (ui.comments || []) as any[]) {
                if (commentHit(c) && !c.minimized) { ui.updateComment(c.id, { minimized: true }); touched.push(c.id); }
            }
            setStatus(touched.length ? '已最小化 ' + touched.length + ' 项（Shift+K 还原）' : '请先选中要最小化的便签或网络框', 'info');
        }
        function onRestoreItems() {
            let n = 0;
            for (const gg of groups.value as any[]) { if (gg.minimized && minimizeHit(gg)) { ui.updateGroup(gg.id, { minimized: false }); n++; } }
            for (const c of (ui.comments || []) as any[]) { if (c.minimized && commentHit(c)) { ui.updateComment(c.id, { minimized: false }); n++; } }
            setStatus(n ? '已还原 ' + n + ' 项' : '没有可还原的便签或网络框', 'info');
        }
        function onShrinkBox() {
            const selectedIds = new Set((nodes.value as any[]).filter((n: any) => n.selected).map((n: any) => String(n.id)));
            const targets = (groups.value as any[]).filter((g: any) => String(g.id) === String(selectedGroupId.value)
                || (selectedIds.size > 0 && shrinkGroupToFit(g, nodes.value) !== null));
            let n = 0;
            for (const g of targets) {
                const rect = shrinkGroupToFit(g, nodes.value);
                if (!rect) continue;
                ui.updateGroup(g.id, rect);
                n++;
            }
            setStatus(n ? '已把 ' + n + ' 块网络框收缩到内容（Shift+M）' : '请先选中一个网络框（或框内节点）再收缩', 'warn');
        }
        // 蓝图定义表给 Tab 菜单做 HDA 发现（按分类、默认最高版、可切显示全部、按内部名与 Label 搜索）
        const tabMenuBlueprintDefs = ref<Record<string, any>>({});
        function refreshTabMenuBlueprints() {
            loadBlueprintDefs(true)
                .then((r: any) => { tabMenuBlueprintDefs.value = (r && r.defs) || {}; })
                .catch((e: any) => logger.warn('[CanvasPanel] 蓝图清单刷新失败:', e));
        }
        function openTabMenu() {
            if (contextMenu.value) contextMenu.value = null;
            tabMenuOpen.value = true;
            refreshTabMenuBlueprints();
        }
        function closeTabMenu() { tabMenuOpen.value = false; }
        function onTabMenuPick(payload: any) {
            tabMenuOpen.value = false;
            if (!payload) return;
            // 组件契约（ui-tab-menu）：回传 { kind?, name, x, y } —— x/y 是「按 Tab 那一刻」；的锚点 = pointerAnchor() 的**流坐标**（组件打开时一次性捕获，菜单打开后；鼠标移动不影响落点，Houdini 语义）。锚点缺失（-1 = 键盘党没动过鼠标）；退回 pointerAnchor。此前按字符串收导致 createNodeInstance 收到整个对象；→ 画布上出现「未知 [object Object]」（2026-11-21 实测修复）
            const name = typeof payload === 'string' ? payload : payload.name;
            if (!name) return;
            const p = (typeof payload.x === 'number' && payload.x >= 0)
                ? { x: payload.x, y: payload.y }
                : (pointerAnchor() || { x: 200, y: 200 });
            // HDA 发现：Tab 菜单选中蓝图 → 摆一颗引用（只带 blueprintId），造壳与调试口/拖出同一处 blueprintRefNode
            if (payload.kind === 'blueprint') {
                const addRef = (defs: Record<string, any>) => {
                    const def = findBlueprintDef(defs, name);
                    if (!def) { logger.warn('[CanvasPanel] Tab 菜单没找到蓝图:', String(name)); return; }
                    const node = blueprintRefNode(def, p);
                    (nodes.value as any[]).push(claimNewNode(node as any, nodes.value as any[]));
                };
                if (Object.keys(tabMenuBlueprintDefs.value).length) { addRef(tabMenuBlueprintDefs.value); return; }
                loadBlueprintDefs().then((r: any) => { const defs = (r && r.defs) || {}; if (Object.keys(defs).length) tabMenuBlueprintDefs.value = defs; addRef(defs); }).catch((e: any) => logger.warn('[CanvasPanel] 蓝图定义加载失败:', e));
                return;
            }
            const node = createNodeInstance(name, p);
            if (!node) return;
            (nodes.value as any[]).push(claimNewNode(node as any, nodes.value as any[]));
        }

        // ui-78: 属性面板选中态真相源 = vue-flow store (nodes.selected 回写可能失步)；vue-flow 维护内部 graph store 的 selected, 并不总触发 update:nodes 回写 nodes.value；RightPanel 读 nodes[].selected 会取到旧选中 → 「画布高亮对话栏、属性栏却显示输入栏」；这里以 flow.getSelectedNodes (computed) 为唯一真相源, 反向同步 nodes.value.selected；原地改 selected + 仅在真的变化时替换数组引用: 既保证面板感知, 又不会与 onUpdateNodes 互刷；触发器 = 选中 id 集合签名 (稳定字符串): 仅真实选中变化才进入回调, 避免每帧空跑
        watch(
            () => (flowInstance?.getSelectedNodes?.value ?? []).map((n: any) => n.id).sort().join(','),
            (sig) => {
                const ids = new Set(sig ? sig.split(',').filter(Boolean) : []);
                let changed = false;
                for (const n of nodes.value as any[]) {
                    const on = ids.has(n.id);
                    if (!!n.selected !== on) { n.selected = on; changed = true; }
                }
                if (changed) nodes.value = [...(nodes.value as any[])];
            },
        );

        // Q3: LiteGraph/vue-flow 工作流加载 —— 纯搬移至 use-litegraph-loader.ts
        const { loadLiteGraphWorkflow } = useLiteGraphLoader({
            nodes, edges, workflowName, nodeDefs, batchUpdate, setStatus, clearDirty,
        });

        // nodes-66 方案 B (2026-09-19): 旧「渲染残留清洗」「编排几何重置(orchReset)」；两个补丁 watch 已随瓦片 override 路线退役 —— 应用态不再喂任何 override 给；VueFlow, 内部 store 无瓦片残留可洗; 重排入口随 AppLayoutChrome 一并删除

        // 跟踪 nodes/edges 变化, 标记当前工作区为已修改 (用于显示未保存星号)；用 deep watch 捕获: 节点位置/尺寸/widget 值/颜色 变化, 连线增删等；跳过初始加载 (loading 阶段) 触发的变化, 避免加载完成就显示星号
        let _dirtyWatchActive = false;
        /* 「这张图动过没有」的**窄依赖**（2026-10-29 性能）；从前这两条 watch 都是 `{ deep: true }` 直接盯着 vue-flow 的 GraphNode 数组 ——；而一颗 GraphNode 身上挂着 handleBounds 那种深嵌套对象 ⇒ **拖一颗节点时每一帧都要；把整张图深遍历一遍**。Profiler 实测（47 颗 / 57 条边那一页，拖 120 帧）：traverse 7.4s + get 3.5s + track 1.2s + ownKeys 1.1s ≈ 采样 30 秒里的 13.6 秒；而真正画东西的渲染只占小头；拆成三条窄的：位置签名（只读 id/x/y/w/h）+ data（小对象，仍深看）+ 边结构；位置一变不再触发深遍历 —— 落点与「未保存的星」一个字不改 */
        const graphTouchSig = computed(() => nodes.value.map((n) => {
            const p = (n as { position?: { x?: number; y?: number } }).position || {};
            const d = (n as { dimensions?: { width?: number; height?: number } }).dimensions || {};
            return `${n.id}@${Math.round(Number(p.x) || 0)},${Math.round(Number(p.y) || 0)}`
                + `~${Math.round(Number(d.width) || 0)}x${Math.round(Number(d.height) || 0)}`
                // 选中态也在那一份回写里（projectGraphForStore 的 selected 一格）⇒ 签名带上它；否则「只改了选中」的那一下不会同步给 store
                + ((n as { selected?: boolean }).selected ? ':sel' : '');
        }).join('|') + '#' + edges.value.map((e) => e.id).join(','));
        // 批量操作抑制标志: switchWorkspace/addWorkspace/loadXxx 期间不标记 dirty；修复 bug: 加载/切换后 clearDirty() 被 watch 在 nextTick 覆盖, 导致星号永不消失
        let _dirtyWatchSuppress = 0;
        const onGraphTouched = () => {
            if (!_dirtyWatchActive) return;
            if (_dirtyWatchSuppress > 0) return;
            markDirty();
        };
        watch(graphTouchSig, onGraphTouched);
        // 第二格：控件值那类改动（属性栏写 widgetValues、改标题、换色）都落在 data 里 —— 小对象，深看它。
        watch(() => nodes.value.map((n) => n.data), onGraphTouched, { deep: true });
        // 第三格：边的结构（加删/方向/动画/呈现类），按串看，不深看边对象。
        watch(() => edges.value.map((e) => `${e.id}:${e.source}>${e.target}:${e.animated ? 1 : 0}:${String(e.className || e.class || '')}`), onGraphTouched);

        // 实时同步当前画布图到全局 (聊天发送时携带 → 后端直接执行画布工作流, 无需点「运行」)；同一处再回写 ui-store —— 这是「节点位置/配置存了不生效」的根修 (2026-09-24): tab 级显式保存 (use-workflow-tabs.liveGraph) 取的是；ui.nodes/ui.edges，而载图时 NodeEditorShell 只 ui.setGraph(文档原对象) 一次；vue-flow 的 setNodes 会把节点**包装成自己的 GraphNode**；此后拖拽只动 GraphNode.position、属性栏只动 GraphNode.data，那份文档对象永远停在载图时的值 → 用户摆好位置按 Ctrl+S（顶栏保存/右键保存；是同一通道）存了多次、星号也清了，写盘的却仍是旧坐标 → 刷新「全部变回原样」。仓内原本只有 canvas→window.__NODE_GRAPH 的同步，没有任何；canvas→ui-store 回写 (NodeEditorShell:77 注释说的「watch flow.nodes 会自动回写」在代码里不存在)；⚠️ 只写内存 store，**不写服务端** —— 外观自动保存是 616 行注释里已根除的翻旧账来源；⚠️ 必须投影：GraphNode 含 handleBounds/parent 等循环引用，直接塞进 store 会让 liveGraph 的 JSON clone 抛错并返回 null = 保存写出空图；data 保持**同引用**，这样属性栏写的 widgetValues 也一并跟上 (与位置同一类丢失)
        function projectGraphForStore() {
            // 在子图里时，屏上那几颗**不是**这张图 —— 它们是某颗容器的内容段；直接把屏上的图写进 ui-store，会让「未保存的星」、tab 快照与「保存」三处都读到；里面那几颗，用户按一次保存就把整页换成子图（一次双击 = 一次删页）；所以这里问一句「这张图现在该怎么存」：在子图里 ⇒ 先把这一屏写回那颗容器；再交回顶层那份；不在子图里 ⇒ 交回 null，行为与原来逐字相同
            const storable = storableGraph();
            const srcNodes = storable ? storable.nodes : nodes.value;
            const srcEdges = storable ? storable.edges : edges.value;
            return {
                nodes: srcNodes.map((n: any) => ({
                    id: n.id, type: n.type, position: { x: n.position?.x ?? 0, y: n.position?.y ?? 0 },
                    data: n.data, selected: !!n.selected,
                })),
                edges: srcEdges.map((e: any) => ({
                    id: e.id, source: e.source, target: e.target,
                    sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null,
                    animated: !!e.animated,
                    // 线上的路由点住这里；不带上它，加了点一保存就回到直线。
                    ...(e.data !== undefined ? { data: e.data } : {}),
                })),
            };
        }
        const writeBackGraph = () => {
            // 路由点的渲染镜像跟着边走：加载/撤销/切图/改点都从这里同步一次。
            syncWireDotStore(edges.value as any[]);
            try {
                window.__NODE_GRAPH = {
                    nodes: JSON.parse(JSON.stringify(nodes.value.map(n => ({
                        id: n.id, type: n.type, position: n.position, data: n.data,
                    })))),
                    edges: JSON.parse(JSON.stringify(edges.value.map(e => ({
                        id: e.id, source: e.source, target: e.target,
                        sourceHandle: e.sourceHandle || null, targetHandle: e.targetHandle || null,
                        ...(e.data !== undefined ? { data: e.data } : {}),
                    })))),
                };
                window.__NODE_GRAPH_AT = Date.now();
            } catch (e) {
                logger.warn('[CanvasPanel] 同步画布图失败:', e);
            }
            try {
                const g = projectGraphForStore();
                ui.setGraph(g.nodes as never[], g.edges as never[]);
            } catch (e) {
                logger.warn('[CanvasPanel] 回写 ui-store 失败 (保存将读到旧图):', e);
            }
        };
        watch(graphTouchSig, writeBackGraph);
        watch(() => nodes.value.map((n) => n.data), writeBackGraph, { deep: true });
        watch(() => edges.value.map((e) => `${e.id}:${e.source}>${e.target}:${e.animated ? 1 : 0}`), writeBackGraph);

        // ─── ui 六轮 (2026-09-15 用户定标): 工作流保存 = 纯手动 ────────────────────；原 platform-14 的「画布外观自动保存」(deep watch → 2.5s debounce → 双写本地+服务端)；已删除。自动保存是「节点/工作流总是回到旧版」的根源: 页面从旧缓存恢复后, 自动保存；把旧图写回服务端, 覆盖最新数据 (多窗口下互相翻旧账)；现行保存体系 (全部用户显式触发):；· Ctrl+S / 右键「保存工作流」 → onSave (双写本地+服务端)；· 右键「导出文档 / 导入文档」 → workflow-io 文件通道；加载恢复优先级: 服务端优先, localStorage 仅作服务端不可达时的兜底；批量操作期间抑制 dirty watch (用于切换/新建/加载工作区)；fn 同步执行期间 watch 被抑制, nextTick 后恢复 (跳过本次批量赋值触发的 watch 回调)
        function batchUpdate(fn) {
            _dirtyWatchSuppress++;
            try {
                fn();
            } finally {
                nextTick(() => { _dirtyWatchSuppress--; });
            }
        }

        // P4: 子图视图栈/下钻导航 (PB3 / nodes-14 V4) —— 已抽取为 composable, 见 ./use-subgraph-navigation.ts；window 事件监听仍在 setup 同步上下文中注册; _subgraphCleanups 暴露给 onBeforeUnmount; 解构名与原先一致 → 面包屑 render 零改动
        const {
            _subgraphStack, rootName, _subgraphCleanups,
            loadSubgraph, restoreTop, loadInstanceSubgraph, commitInstanceEdit,
            enterSubgraphFromEvent, exitSubgraphFromEvent,
            inHdaBlueprint, moduleMode, hdaCanvasView, setHdaCanvasView, moduleChain, moduleCatalog, moduleIssues, modulePreview, blueprintSelfNode,
            usableModules, addModuleAt, moveModuleTo, removeModuleById,
            storableGraph,
            onInterfaceConnect, onInterfaceDisconnect, onInterfaceRename, onInterfaceAdd,
        } = useSubgraphNavigation({
            nodes, edges, workflowName, batchUpdate, setStatus,
            // ①: 分组矩形是**按图**的东西 —— 下钻换上这一层那份、退出换回外面那份；不接这一对，就是用户实拍里那四块空框与「在里面移动、外面也跟着动」
            readGroups: () => ui.groups,
            writeGroups: (list) => ui.setGroups(list),
            // 接口段换了一格 ⇒ 请 vue-flow 重测这几颗的把手坐标；库里那份缓存只在节点盒子尺寸变化时自己重算（ResizeObserver 那一条）；而壳的宽是人定的、加一格不改盒子 —— 不喊这一声，线就停在旧坐标上（用户那句"连线错位"）
            remeasure: (ids: string[]) => {
                try { (flowInstance as any)?.updateNodeInternals?.(ids); } catch (e) { logger.warn('画布', '把手坐标重测没跑成', e) }
            },
            // 进出子图各记各的视口：退出时把外层缩放/平移原样恢复，外层节点不会因为里层的视口而看着「飞到特别远」
            readViewport: () => {
                const v = flowViewport?.value;
                return v ? { x: v.x, y: v.y, zoom: v.zoom } : null;
            },
            writeViewport: (vp: { x: number; y: number; zoom: number }) => {
                try { (flowInstance as any)?.setViewport?.(vp); } catch (e) { logger.warn('画布', '恢复视口失败', e) }
            },
        });
        /** 蓝图自有属性主体：内层无选中时取当前下钻的 HDA 容器节点；外层单选 HDA 节点时取它自己 */
        const blueprintSelf = computed(() => {
            const inner = inHdaBlueprint.value ? blueprintSelfNode.value : null;
            const outer = (nodes.value || []).filter((n: any) => n.selected);
            const node = inner || (outer.length === 1 && outer[0]?.data?.subgraph ? outer[0] : null);
            if (!node) return null;
            return { node, appPreview: blueprintAppPreviewOf(node) };
        });
        // 加载节点定义
        /* 拉取/重建节点定义与组件表。启动时由 onMounted 调一次；节点包热装卸后由 NodePackagesPanel 经 window.__canvasReloadNodeDefs 再调 ——；_nodesDef 只在 loadAndRegisterAll 里整体重建, 不重跑就会「包已卸、库仍列」 */
        async function reloadNodeDefs(force = true) {
            // forceRefresh=true: 池状态变了要整体重建 _nodesDef —— 走缓存会让已卸载的包仍列在库里；冷启动传 false: 此刻池子还没被谁动过，强制刷新只会把 /object_info 与整套合并跑第二遍；（实测每次开机两次 /object_info、约 400 条「能力包覆盖同名节点定义」告警）
            const result = await loadAndRegisterAll(force);
            byCategory.value = result.byCategory;
            nodeDefs.value = result.nodeDefs || {};
            // 注册所有节点组件
            const types = {};
            for (const nodeType of result.nodeTypes) {
                types[nodeType] = getNodeComponent(nodeType);
            }
            // nodes-14 V4: 实例型容器 type='容器' 用 BlueprintContainerNode 渲染 (不在 /object_info, 显式补)
            types['容器'] ||= getNodeComponent('容器');
            // 下钻视图里的两块接口同理 —— 它们不是能力包型，没有 def，不显式补就退成；「只有标签的一块壳」（未注册型在 vue-flow 里的表现，本仓为这一族付过几次学费）
            types[SG_INPUT_NODE_TYPE] ||= getNodeComponent(SG_INPUT_NODE_TYPE);
            types[SG_OUTPUT_NODE_TYPE] ||= getNodeComponent(SG_OUTPUT_NODE_TYPE);
            staticNodeTypes.value = types;
            applyPackageVisibility();
            return result;
        }

        /* 画布上「谁该隐形」的**唯一**一次推导，两个来源：① 被卸/被禁的节点包（原有那一档）；② 折叠着的分组 —— 用户 2026-10-29「组……而且不能折叠」，折叠的语义是他自己拍的；「一起藏起来」：屏上只留标题条，里面的节点先不画；vue-flow 原生 `hidden`：不渲染，连线随任一端自动隐去（所以边的这一头什么都不必做）；只改呈现、不动文档 —— serializeNodes 不落 hidden 字段，所以每次载图都要重新推导；重新启用包 / 展开组之后节点原样回来，用户数据不会因为「看不见」而少一颗；顺手把隐掉那几颗的 selected 摘了：留着一颗选中却看不见，顶部菜单会写着；「1 个节点」而屏上什么都没有（§1.6 那个形状），悬浮工具条也会钉在一个空白坐标上；判定含 n.data.nodeType: 实例型容器 (type='容器') 的真实类型藏在这里 */
        function applyPackageVisibility() {
            const folded = collapsedHiddenNodeIds(groups.value, nodes.value);
            let changed = 0;
            batchUpdate(() => {
                for (const n of nodes.value) {
                    const hide =
                        isHiddenNodeType(n.type) ||
                        (!!n.data?.nodeType && isHiddenNodeType(n.data.nodeType)) ||
                        folded.has(String(n.id));
                    if (!!n.hidden !== hide) {
                        n.hidden = hide;
                        changed++;
                    }
                    if (hide && n.selected) n.selected = false;
                }
            });
            if (changed > 0) logger.info('[CanvasPanel] 按节点包装载态与折叠组隐形/复原节点:', changed);
            return changed;
        }

        // 换图/切工作流/下钻子图都会整体替换节点集 → 重新推导一次可见性
        watch(() => nodes.value.map((n) => n.id).join('|'), () => {
            nextTick(() => applyPackageVisibility());
        });
        // 折叠/展开、以及矩形与成员几何任何一动（折叠态下拖动整组会把里面的节点一起搬走）；→ 再推导一次。这一条挂的是**签名**而不是 groups 的引用：折叠一按必须当场见效；而拖节点时不必每帧都重算一遍整屏
        watch(
            () => `${groups.value.filter((g) => g && g.collapsed).map((g) => g.id).join(',')}#${nodes.value.length}`,
            () => { applyPackageVisibility(); },
        );

        onMounted(async () => {
            try {
                narrowMq?.addEventListener?.('change', applyNarrowViewport);
                // S5 / E5：应用用户主题设置；★ 2026-10-07 修「画布不跟随主题」（用户实拍：切深色后画布底色仍是浅白）：`applyCustomTheme` 把 `--bg-color` 等写进 **`:root` 内联 style；（SettingsModal.vue:181 起），内联样式优先级**高于一切样式表** ⇒；一旦用过 custom 主题，切回 dark/warm-paper 时 `var(--bg-color)` 仍拿到；custom 的 `#ffffff`，画布就是一片浅色，跟不上主题；这里原来**只写不清**（两个 if 都是 `theme === 'custom'`，没有 else）⇒；清除那一步只在设置面板自己那条路上跑（SettingsModal.vue:277-278）；从设置页直接切皮肤、或重启后直接深色，都绕过了它；2026-10-07 那次的修法是「if/else 成对」；2026-10-20 又量到它的下一半：画布自己判 settings.theme 永远认不出「用户存下来的皮肤」（它的 id 不在 theme 那一格里）；于是刷新时走 else 把已存皮肤的颜色清掉。改成只调统一入口 applySavedTheme()
                applySavedTheme();
                // nodes-06-1: 启动时注入 ComfyUI 七类媒体端口类型（注册后 getPortColor/getPortShape/连线校验即时生效）
                registerComfyPortTypes();
                const result = await reloadNodeDefs(false);
                loading.value = false;
                logger.info('[CanvasPanel] 加载完成, 节点数:', result.nodeTypes.length);

                // 自动加载工作流: 服务端盘上文档唯一读源 (按页面隔离; 2026-09-22 读盘唯一真相源；—— localStorage 兜底通道退役, 服务端不可达即保持空白, 不复活第二真相)；画布已由 tab 域喂入图 (alpha-load-graph / 脏快照) 时不再重读盘覆盖 ——；否则重挂载会把「未保存带 *」的画布冲回盘上定稿；⚠️ 这个守卫的前提是「ui.nodes 非空 ⇒ 画布也已吃到这张图」，而 alpha-load-graph；是在 App/tab 侧派发、本组件 onMounted 里才注册监听的 —— 事件早于监听即整张图丢失：store 有图、画布空白、vue-flow 的把手注册表空 → 用户看到的正是「一个个接口都连不上」；故分三档：画布有图=跳过；画布空而 store 有图=从 store 补喂 (不读盘，冲不掉未保存)；两边都空=读盘定稿
                const canvasHasGraph = Array.isArray(nodes.value) && nodes.value.length > 0;
                const storeHasGraph = Array.isArray(ui.nodes) && ui.nodes.length > 0;
                if (canvasHasGraph) {
                    logger.info('[CanvasPanel] 画布已有活图 (tab 域喂入), 跳过挂载载图');
                } else if (storeHasGraph) {
                    // 同引用赋值: NodeEditorShell 的 flow→ui 回写有「引用相同即跳过」的防递归闸；拷一份反而立刻触发一次多余回写
                    nodes.value = ui.nodes as any;
                    edges.value = (Array.isArray(ui.edges) ? ui.edges : []) as any;
                    logger.info('[CanvasPanel] 画布空白但 ui-store 已有图 (喂图事件早于挂载) → 从 store 补喂:', nodes.value.length + ' 节点');
                } else {
                    try {
                        const serverData = await loadFromServer();
                        if (serverData && serverData.nodes.length > 0) {
                            nodes.value = serverData.nodes;
                            edges.value = serverData.edges || [];
                            workflowName.value = serverData.name || '服务端工作流';
                            // nodes-66 PM 四次驳回: 载图后恢复应用形态瓦片布局快照；S1/S2: 服务端文档现已含 appLayout (显式保存落盘) →；「画布存储恒不新于 WfGraph 通道、仅空时填补」的排序补丁取消:；服务端有值即权威值, 直接采用; 无值 (旧文档/从未显式保存) 不动现有布局
                            if (serverData.appLayout) ui.setAppLayout(serverData.appLayout);
                            if (Array.isArray(serverData.stashed)) ui.setStashedNodes(serverData.stashed);
                            // ③: 分组随图一并回来（盘上无此字段 = 这张图确实没分过组）
                            if (Array.isArray(serverData.groups)) ui.setGroups(serverData.groups);
                            // C3: 注释随图一并回来（盘上无此字段 = 这张图确实没有注释）
                            if (Array.isArray(serverData.comments)) ui.setComments(serverData.comments);
                            // F03: 重载后缩放还原 —— 盘上 uiState.viewport 是上次保存时的视口
                            const savedVp = sanitizeCanvasViewport((serverData.uiState as { viewport?: unknown } | null)?.viewport);
                            if (savedVp) {
                                ui.setCanvasViewport(savedVp);
                                nextTick(() => { try { (flowInstance as any)?.setViewport?.(savedVp); } catch (e) { logger.warn('画布', '恢复视口失败', e); } });
                            }
                            const defaultWs = workspaces.value.find(w => w.id === 'ws_default');
                            if (defaultWs) {
                                defaultWs.nodes = serverData.nodes;
                                defaultWs.edges = serverData.edges || [];
                                defaultWs.name = serverData.name || '服务端工作流';
                            }
                            logger.info('[CanvasPanel] 已从服务端加载:', serverData.name, serverData.nodes.length + ' 节点');
                        }
                    } catch (e) {
                        logger.warn('[CanvasPanel] 服务端加载失败:', e);
                    }
                    // 空壳裁定: 服务端无数据 (空档/不可达) = 空白画布, 不灌任何预置图；(原 nodes-26「打开即应用态」预置随预置蓝图一并退役)
                }

                // 首屏图里若已带路由点，先喂给渲染镜像（writeBackGraph 的 watch 可能还没跑）
                syncWireDotStore(edges.value as any[]);
                // 调试/测试 API + 临时测试钩子 —— 纯搬移至 canvas-debug-api.ts (onMounted 内注册一次)
                registerCanvasDebugApi({
                    nodes, edges,
                    loadLiteGraphWorkflow, onRun, onSave, onLoad,
                    leftPanelMode, showLeftPanel, showRightPanel,
                    queueDrawerTab, queuePanelOpen,
                    onPaneContextMenu,
                    flowInstance, flowViewport, minimapVisible,
                    reloadNodeDefs,
                });

                // 画布侧能力登记（app_* 工具面的执行面，2026-10-04）：把「改节点 widget 值」这条**唯一写通道**交给壳层（App.vue 装宿主时取走）；走 useNodeOperations.onUpdateWidget → patchNodeData —— 与属性面板同一条路；为什么不直接在工具里改 nodes：那份写通道会绕过 patchNodeData；且与属性面板形成两份实现必然漂移（这是本页既有铁律的同一条纪律）；同时把工作区脏标记也一并交出去：B 方案闸门（「人正在编辑时 Agent 不能改」）；的判据必须是**本页这份** isDirty —— 它由上面的 deep watch 维护；覆盖 widget 值变化。壳层另找一份判据就等于有了第二真相源
                registerCanvasShell({
                    isWorkspaceDirty: () => {
                        try {
                            const ws = workspaces.value.find((w) => w.id === activeWorkspaceId.value);
                            return ws?.isDirty === true;
                        } catch { return true; }
                    },
                    updateWidget: (nodeId: string, key: string, value: unknown) => onUpdateWidget(nodeId, key, value),
                    nodeCount: () => nodes.value.length,
                    edgeCount: () => edges.value.length,
                });
                registerShellCanvasAutomationHost({
                    snapshot: () => ({
                        workflow: workflowName.value,
                        page: String(window.__NODE_PAGE || ''),
                        dirty: workspaces.value.find((w) => w.id === activeWorkspaceId.value)?.isDirty === true,
                        nodes: nodes.value as never[],
                        edges: edges.value as never[],
                    }),
                    catalog: (query = '') => {
                        const needle = query.trim().toLowerCase();
                        const out: any[] = [];
                        for (const [category, group] of Object.entries(getNodesByCategory() as Record<string, { defs: Record<string, any> }>)) {
                            for (const [type, def] of Object.entries(group.defs || {})) {
                                const title = String(def.display_name || def.name || type);
                                if (needle && !`${type} ${title} ${category}`.toLowerCase().includes(needle)) continue;
                                const inputTypes = def.input_port_types || {};
                                const outputTypes = def.output_port_types || {};
                                out.push({
                                    type,
                                    title,
                                    category,
                                    inputs: [
                                        ...Object.keys(def.input?.required || {}).map((name) => ({ name, type: inputTypes[name], required: true })),
                                        ...Object.keys(def.input?.optional || {}).map((name) => ({ name, type: inputTypes[name], required: false })),
                                    ],
                                    outputs: (def.output_name || []).map((name: string) => ({ name, type: outputTypes[name] })),
                                    widgets: def.input?.required || {},
                                });
                            }
                        }
                        return out;
                    },
                    addNode: ({ type, x, y, widgets }) => {
                        const node = createNodeInstance(type, { x: x ?? 200, y: y ?? 150 });
                        if (!node) throw new Error(`节点类型不存在：${type}`);
                        if (widgets) node.data = { ...(node.data || {}), widgetValues: { ...((node.data?.widgetValues || {}) as object), ...widgets } };
                        const claimed = claimNewNode(node, nodes.value as never[]);
                        nodes.value = [...nodes.value, claimed] as never[];
                        pushHistory();
                        return String(claimed.id);
                    },
                    updateNode: ({ nodeId, widgets, position, boardOnly }) => {
                        const node = nodes.value.find((item) => item.id === nodeId);
                        if (!node) throw new Error(`找不到节点：${nodeId}`);
                        if (widgets) for (const [key, value] of Object.entries(widgets)) onUpdateWidget(nodeId, key, value);
                        if (position || typeof boardOnly === 'boolean') nodes.value = nodes.value.map((item) => item.id === nodeId
                            ? { ...item, ...(position ? { position } : {}), ...(typeof boardOnly === 'boolean' ? { data: { ...(item.data || {}), h6BoardOnly: boardOnly } } : {}) }
                            : item) as never[];
                        pushHistory();
                    },
                    removeNode: (nodeId) => {
                        if (!nodes.value.some((item) => item.id === nodeId)) throw new Error(`找不到节点：${nodeId}`);
                        nodes.value = nodes.value.filter((item) => item.id !== nodeId) as never[];
                        edges.value = edges.value.filter((edge) => edge.source !== nodeId && edge.target !== nodeId) as never[];
                        pushHistory();
                    },
                    // 禁用 = data.bypass=true（引擎短路进边到出边，数据与边都不删）；必须重造数组保 vue-flow 响应
                    setNodeEnabled: ({ nodeId, enabled }) => {
                        const node = nodes.value.find((item) => item.id === nodeId);
                        if (!node) throw new Error(`找不到节点：${nodeId}`);
                        nodes.value = nodes.value.map((item) => item.id === nodeId ? { ...item, data: { ...(item.data || {}), bypass: !enabled } } : item) as never[];
                        pushHistory();
                    },
                    // 端口真相：把内部 handle（type:端口名:端口类型）原样交出来 —— Agent 连线就照抄这里，不用猜格式
                    portsOf: ({ nodeId, type }) => {
                        const node = nodeId ? nodes.value.find((item) => item.id === nodeId) : undefined;
                        const nodeType = String(node?.type || type || '');
                        if (!nodeType) throw new Error('nodeId 与 type 至少给一个，且 nodeId 必须在当前画布上');
                        const def = getNodeDef(nodeType);
                        if (!def) throw new Error(`节点类型不存在：${nodeType}`);
                        const outputs = (def.output_name || []).map((name: string) => {
                            const ptype = String(def.output_port_types?.[name] || 'STRING');
                            return { name, portType: ptype, handle: `type:${name}:${ptype}` };
                        });
                        const required = Object.keys(def.input?.required || {});
                        const optional = Object.keys(def.input?.optional || {});
                        const inputs = [...required, ...optional].map((name) => {
                            const ptype = String(def.input_port_types?.[name] || 'STRING');
                            return { name, portType: ptype, required: required.includes(name), handle: `type:${name}:${ptype}` };
                        });
                        // 容器实例接口段并入（端口真源=data.subgraph，与图契约 portsFor 同源）；def 端口优先
                        const ifaceIn = containerIfaceHandles(node, 'inputs').filter((h) => !inputs.some((p) => p.handle === h)).map((h) => ({ name: h.split(':')[1], portType: h.split(':')[2], required: false, handle: h }));
                        const ifaceOut = containerIfaceHandles(node, 'outputs').filter((h) => !outputs.some((p) => p.handle === h)).map((h) => ({ name: h.split(':')[1], portType: h.split(':')[2], handle: h }));
                        return { id: node ? String(node.id) : null, type: nodeType, outputs: [...outputs, ...ifaceOut], inputs: [...inputs, ...ifaceIn] };
                    },
                    connect: ({ source, target, sourceHandle, targetHandle }) => {
                        const sourceNode = nodes.value.find((item) => item.id === source);
                        const targetNode = nodes.value.find((item) => item.id === target);
                        if (!sourceNode || !targetNode) throw new Error(`连线端点不存在：${!sourceNode ? source : target}`);
                        const sourceDef = getNodeDef(sourceNode.type);
                        const targetDef = getNodeDef(targetNode.type);
                        // 容器接口段并入可用把手（三段格式，图契约 portsFor 同源；def 端口优先）
                        const sourceHandles = [...new Set([
                            ...(sourceDef?.output_name || []).map((name: string) => `type:${name}:${sourceDef?.output_port_types?.[name] || 'STRING'}`),
                            ...containerIfaceHandles(sourceNode, 'outputs'),
                        ])];
                        const targetNames = [...Object.keys(targetDef?.input?.required || {}), ...Object.keys(targetDef?.input?.optional || {})];
                        const targetHandles = [...new Set([
                            ...targetNames.map((name) => `type:${name}:${targetDef?.input_port_types?.[name] || 'STRING'}`),
                            ...containerIfaceHandles(targetNode, 'inputs'),
                        ])];
                        // handle 支持两种写法：完整 type:名:类型，或裸端口名（按名字解析）；都不中就把可用的全列出来
                        const resolveOne = (given: string | undefined, available: string[], kind: string): string => {
                            if (!given) return '';
                            if (available.includes(given)) return given;
                            const byName = available.find((h) => h.split(':')[1] === given);
                            if (byName) return byName;
                            throw new Error(`${kind} 不在可用端口里：${given}。可用：${available.join('、') || '（无）'}`);
                        };
                        const resolvedSourceHandle = resolveOne(sourceHandle, sourceHandles, 'sourceHandle') || (sourceHandles.length === 1 ? sourceHandles[0] : '');
                        const resolvedTargetHandle = resolveOne(targetHandle, targetHandles, 'targetHandle') || (targetHandles.length === 1 ? targetHandles[0] : '');
                        if (!resolvedSourceHandle || !resolvedTargetHandle) throw new Error(`多个端口时必须显式给 handle。source 可用：${sourceHandles.join('、') || '（无）'}；target 可用：${targetHandles.join('、') || '（无）'}`);
                        // 同两端同端口只允许一条边：已存在就幂等返回原 id，不再造重复边（自动化反复重试不会污染图）
                        const existing = edges.value.find((edge) => edge.source === source && edge.target === target && edge.sourceHandle === resolvedSourceHandle && edge.targetHandle === resolvedTargetHandle);
                        if (existing) return String(existing.id);
                        // 自动化连线口与拖拽共用同一把闸（judgeConnection）：类型/泛型/zone/契约/基数/环全部照判，
                        // 拒绝时把原因写状态栏并原样抛回给调用方（此前此处直连 onConnect，绕过了整道连线校验）。
                        const verdict = judgeConnection({ source, target, sourceHandle: resolvedSourceHandle, targetHandle: resolvedTargetHandle });
                        if (!verdict.ok) {
                            const reason = verdict.reason || '连线被拒绝';
                            setStatus(reason, 'error');
                            throw new Error(`连线被拒绝：${reason}`);
                        }
                        const edgeId = String(onConnect({ source, target, sourceHandle: resolvedSourceHandle, targetHandle: resolvedTargetHandle }));
                        pushHistory();
                        return edgeId;
                    },
                    disconnect: (edgeId) => {
                        if (!edges.value.some((edge) => edge.id === edgeId)) throw new Error(`找不到连线：${edgeId}`);
                        edges.value = edges.value.filter((edge) => edge.id !== edgeId) as never[];
                        pushHistory();
                    },
                    run: ({ targetIds }) => onRun(targetIds?.length ? { targetIds } : undefined),
                    save: () => onSave(),
                    undo: () => onUndo(),
                    redo: () => onRedo(),
                });

                // 应用态板块（文件列表 / 阅读文档 / Base / 关系图谱）写参数走的是；`workflow-engine/node-param.ts` → `ui.nodes` 那一侧，上面那个 deep watch 看不见 ⇒；用户设完视图/筛选/切档没有任何「未保存」提示，刷新就全回默认（2026-10-10 实拍四条同根）；把本页这一份 markDirty 交出去 —— 脏判据仍只有 workspaces.isDirty 一处，不另造第二份
                setNodeParamDirtySink(markDirty);

                // A5: 点击外部关闭旧主菜单展开态（保留 ref 兼容快捷键 Esc）
                document.addEventListener('click', () => {
                    if (showFullMenu.value) showFullMenu.value = false;
                });

                // 初始化完成, 激活 dirty watch (此后的 nodes/edges 变化才会标记未保存)；用 nextTick 等待当前同步赋值完成后再激活, 避免初始化赋值触发星号
                nextTick(() => { _dirtyWatchActive = true; });

                // Q4: 后台预加载蓝图定义 (不阻塞画布初始化)
                loadBlueprintDefs().then((r: any) => { tabMenuBlueprintDefs.value = (r && r.defs) || {}; }).catch(e => logger.warn('[CanvasPanel] 蓝图预加载失败:', e));

                // S2: 后台预加载工作流列表 (供"加载"按钮弹出菜单用)
                _preloadWorkflowList();

            } catch (e) {
                error.value = e.message || String(e);
                loading.value = false;
                logger.error('[CanvasPanel] 加载失败:', e);
            }
        });


        // ─── ui 六轮: 文件级保存/导出/导入 (用户标准: 保存 = 用户手动, 像其他文件一样) ───；实现见 use-workflow-persistence.ts (P4 拆分)
        const {
            // 保存级（服务端落盘）；文件级另存/打开/导出由下方统一走 doc-io-standard
            onSave: onSavePersistence,
            onSaveAs,
            onRenameWorkflow,
        } = useWorkflowPersistence({
            nodes,
            edges,
            workflowName,
            ui,
            setStatus,
            clearDirty,
            markDirty,
            workspaces,
            activeWorkspaceId,
            // 「这张图现在该怎么存」的唯一判据在导航那一处 —— 保存 / 另存 / 导出三条路；共用它，不在每个保存口各问一遍「现在是不是在子图里」（那会长出第二份判断；早晚一边记得一边忘）
            storable: storableGraph,
            // 保存前同步画布 → ui-store：异步 watch 未 flush 时 storableGraph() 会读到落后一两帧的 ui.edges
            // （shell_batch 连续连线紧跟 shell_save 曾丢两条边，2027-01-01 真机实测）
            syncGraph: writeBackGraph,
        });

        // A4: 文档 IO 统一标准入口（保存前预序列化；服务端落盘仍由 persistence 执行）
        const currentDocView = () => storableGraph?.() || { nodes: nodes.value, edges: edges.value, name: workflowName.value };
        async function onSave() {
            writeBackGraph();
            const view = currentDocView();
            if (view.nodes.length > 0) docSave(view.nodes, view.edges, null);
            return onSavePersistence();
        }
        // A4: 另存为文件走 docSaveAs（文件名/内容与旧实现等价，内容带格式版本）
        function onSaveAsFile() {
            const view = currentDocView();
            const base = (view.name || workflowName.value || '工作流').replace(/[\\/:*?"<>|]/g, '_');
            const out = docSaveAs(view.nodes, view.edges, null, base + '.json');
            downloadJson(out.filename, out.content);
            setStatus('已导出工作流文件: ' + out.filename, 'success');
        }
        // A4: 打开文档先经 docOpen 校验格式版本，合法文件仍交原导入桥落成新文档
        function onImportWorkflow() {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json,application/json';
            input.multiple = true;
            input.onchange = async () => {
                const files = Array.from(input.files || []);
                if (!files.length) return;
                const accepted: File[] = [];
                for (const f of files) {
                    let text = '';
                    try { text = await f.text(); } catch (e) { setStatus('读取文件失败: ' + f.name, 'error'); continue; }
                    const r = docOpen(text);
                    if (r.ok) { accepted.push(f); continue; }
                    // 旧嵌套信封 { workflow: {...} } 兼容交回原导入桥
                    let nested = false;
                    try { const o = JSON.parse(text); nested = !!(o && o.workflow && Array.isArray(o.workflow.nodes)); } catch { /* 非法 JSON 由 docOpen 报错 */ }
                    if (nested) { accepted.push(f); continue; }
                    setStatus('导入失败 (' + f.name + '): ' + (r.error || '未知错误'), 'error');
                }
                if (!accepted.length) return;
                // 与「拖文件进画布」同一条桥：App.vue 落新文档 + 自动开 tab + toast（同名让位）
                window.dispatchEvent(new CustomEvent('openaziya:import-workflow-files', { detail: { files: accepted } }));
            };
            input.click();
        }

        // 自动布局 —— 纯搬移至 use-auto-layout.ts (fitView 同上口径: 延迟求值保持搬移前语义)
        const { autoLayout } = useAutoLayout({
            nodes, edges, flowViewport, setStatus,
            fitView: (opts) => flowFitView?.(opts),
        });




        // 设置保存 → 画布本地副本同步（当前会话立即生效，无需重开壳）
        unsubscribeSettingsSaved = subscribeSettingsSaved(settings, () => loadSettings());

        onMounted(() => {
            // S1 修复: 使用 capture 阶段监听, 确保在 vue-flow 内部 keydown 处理之前拦截；vue-flow 会处理 Delete/Backspace 等键, capture 阶段让我们优先处理选中节点的删除/复制/粘贴
            document.addEventListener('keydown', onKeyDown, true);
            // 节点独立页外点关闭（capture mousedown，判据见 onPageOutsideDown）
            document.addEventListener('mousedown', onPageOutsideDown, true);
            // Houdini 画过去手势（capture）：Y/J 的键抬起 + 鼠标轨迹；Alt+点线/点也走这一条。
            document.addEventListener('keyup', onKeyUp, true);
            // capture pointer：pointerdown 先于 vue-flow pane 的选框监听，Y/J/S 互斥在此生效
            document.addEventListener('pointerdown', onWireGestureDown, true);
            document.addEventListener('pointerdown', onInlineRenameOutside, true);
            document.addEventListener('pointermove', onWireGestureMove, true);
            document.addEventListener('pointerup', onWireGestureUp, true);
            // N7: 侧栏"工作流"子菜单通过 window CustomEvent 桥接调用工作流操作
            window.addEventListener('alpha-workflow-action', onWorkflowAction);
            // 恒瓦片（2026-10-30）：瓦片双击的独立页入口走全局事件桥（node-registry 渲染层；拿不到本组件 ref，与 node-content.ts 的 window 桥同一先例）；扇形 270° 走 props；回调 onOpenNodePage，两个入口同一落点 openNodePage
            window.addEventListener('alpha-node-page-open', onNodePageOpenEvent);
            // R1：非报错节点中键信息窗（叶子瓦片 → 画布面板事件桥，与 alpha-node-page-open 同一先例）
            window.addEventListener('alpha-node-info-open', onNodeInfoOpenEvent);
            // Houdini 式旗标槽点击（2026-11-18）：瓦片斜切块 → onToggleNodeFlag 唯一写口；与 alpha-node-page-open 同一事件桥先例（渲染层拿不到本组件 ref）
            window.addEventListener('alpha-node-flag-toggle', onNodeFlagToggleEvent);
            window.addEventListener('alpha-node-title-commit', onNodeTitleCommitEvent);
            window.addEventListener('alpha-node-name-edit', onNodeNameEditEvent);
            window.addEventListener('alpha-open-find', onOpenFindEvent);
            window.addEventListener('alpha-find-next', onFindNextEvent);
            window.addEventListener('alpha-find-prev', onFindPrevEvent);
            window.addEventListener('alpha-open-quick-navigate', onOpenQuickNavEvent);
            window.addEventListener('alpha-create-sticky-note', onCreateStickyNote);
            window.addEventListener('alpha-create-network-box', onCreateNetworkBox);
            window.addEventListener('alpha-minimize-items', onMinimizeItems);
            window.addEventListener('alpha-restore-items', onRestoreItems);
            window.addEventListener('alpha-shrink-box', onShrinkBox);
            window.addEventListener('alpha-connector-menu', onConnectorMenu);
            window.addEventListener('alpha-nav-bookmark-add', onNavBookmarkAdd);
            window.addEventListener('alpha-nav-bookmark-restore', onNavBookmarkRestore);
            window.addEventListener('alpha-close-find-overlays', onCloseFindOverlays);
            // AA1.2: alpha-open-settings 改由 App.vue 单例监听, CanvasPanel 不再持有；PA4: 日志系统初始化 — 级别受 Settings (ui.logLevel) 驱动, 并挂接 UI 日志面板 sink
            logger.setLevel(ui.logLevel || 'debug');
            // PA4 那条 consoleLogs 死流已并入统一日志：scope 进 type，与提示/节点执行同一条流
            logger.addSink((entry) => addExecutionLog({
              nodeId: null, type: entry.scope || 'canvas', level: entry.level, message: entry.message,
            }));
        });
        onBeforeUnmount(() => {
            narrowMq?.removeEventListener?.('change', applyNarrowViewport);
            if (unsubscribeSettingsSaved) { unsubscribeSettingsSaved(); unsubscribeSettingsSaved = null; }
            registerShellCanvasAutomationHost(null);
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('mousedown', onPageOutsideDown, true);
            document.removeEventListener('keyup', onKeyUp, true);
            document.removeEventListener('pointerdown', onWireGestureDown, true);
            document.removeEventListener('pointerdown', onInlineRenameOutside, true);
            document.removeEventListener('pointermove', onWireGestureMove, true);
            document.removeEventListener('pointerup', onWireGestureUp, true);
            window.removeEventListener('alpha-workflow-action', onWorkflowAction);
            window.removeEventListener('alpha-node-page-open', onNodePageOpenEvent);
            window.removeEventListener('alpha-node-info-open', onNodeInfoOpenEvent);
            window.removeEventListener('alpha-node-flag-toggle', onNodeFlagToggleEvent);
            window.removeEventListener('alpha-node-title-commit', onNodeTitleCommitEvent);
            window.removeEventListener('alpha-node-name-edit', onNodeNameEditEvent);
            window.removeEventListener('alpha-open-find', onOpenFindEvent);
            window.removeEventListener('alpha-find-next', onFindNextEvent);
            window.removeEventListener('alpha-find-prev', onFindPrevEvent);
            window.removeEventListener('alpha-open-quick-navigate', onOpenQuickNavEvent);
            window.removeEventListener('alpha-create-sticky-note', onCreateStickyNote);
            window.removeEventListener('alpha-create-network-box', onCreateNetworkBox);
            window.removeEventListener('alpha-minimize-items', onMinimizeItems);
            window.removeEventListener('alpha-restore-items', onRestoreItems);
            window.removeEventListener('alpha-shrink-box', onShrinkBox);
            window.removeEventListener('alpha-connector-menu', onConnectorMenu);
            window.removeEventListener('alpha-nav-bookmark-add', onNavBookmarkAdd);
            window.removeEventListener('alpha-nav-bookmark-restore', onNavBookmarkRestore);
            window.removeEventListener('alpha-close-find-overlays', onCloseFindOverlays);
            // AA1.2: alpha-open-settings 监听已随本地实例移除
            // PB3: 移除子图事件监听
            _subgraphCleanups.forEach(fn => { try { fn() } catch (_) {} });
        });



        // 连接节点
        function onConnect(params) {
            // 下钻视图里连到「连入 / 连出」块 = 编辑容器接口段（参数提升 / 记内部落点）；这条线**不进内容段**：它是接口段的派生形状，存两份就早晚打脸（重进时按接口段重算；用户看到的线与刚拖出来的那条可能不是同一根 —— 那时没人说得清谁是真的）
            if (_subgraphStack.value.length && (isInterfaceNodeId(params?.source) || isInterfaceNodeId(params?.target))) {
                onInterfaceConnect(params);
                return;
            }
            const edgeId = 'e_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
            // 必须**整体换新数组**: styledEdges 的缓存短路比的是数组引用 (见 165 行起)；而 vue-flow 的 setEdges 监视的是「引用 + length」。push() 两者都不变 →；新边进了数据却永远进不了渲染 = 拖出一条预览线、松手就消失 (用户「连线连不上」)；仓内其余边写入 (撤销/加载/切工作区/回写) 全是 `edges.value = ...`，此处此前是唯一例外
            edges.value = [
                ...edges.value,
                {
                    id: edgeId,
                    source: params.source,
                    target: params.target,
                    sourceHandle: params.sourceHandle,
                    targetHandle: params.targetHandle,
                    // 不写 animated: 落盘文档里的边只有 {id,source,target,sourceHandle,targetHandle}；这里多塞 animated=true 会让刚拖出来的线跑马虚线、存盘重载后变实线；= 用户报的「有时实线有时虚线 / 一条一条的」
                },
            ];
            logger.info('[CanvasPanel] 连接:', params.source, '→', params.target);
            // 多选自动接多头（S7）：拖一根线进多输入口时，其余选中节点自动接到剩余空闲输入口
            try {
                const targetId = String(params.target || '');
                const srcId = String(params.source || '');
                const selectedOthers = (nodes.value as any[])
                    .filter((n: any) => n.selected && String(n.id) !== srcId && String(n.id) !== targetId)
                    .map((n: any) => String(n.id));
                if (selectedOthers.length > 0 && targetId) {
                    const host = document.querySelector('.vue-flow__node[data-id="' + targetId.replace(/"/g, '\\"') + '"]');
                    const handles: string[] = [];
                    let multiAllowed = false;
                    host?.querySelectorAll('.vue-flow__handle').forEach((el) => {
                        const cls = el.getAttribute('class') || '';
                        if (/source/.test(cls)) return;
                        if (/multi-rail/.test(cls)) multiAllowed = true;
                        const id = el.getAttribute('data-handleid') || el.getAttribute('data-handle-id') || el.getAttribute('data-handle') || el.getAttribute('data-id') || '';
                        if (id && !handles.includes(id)) handles.push(id);
                    });
                    let next = edges.value as any[];
                    let added = 0;
                    if (handles.length > 1) {
                        const before = next.length;
                        next = multiInputAutoConnect([srcId, ...selectedOthers], targetId, handles, next as any[], (sid, tid, handle) => {
                            if (sid === srcId) return null;
                            return { id: 'e_' + Date.now() + '_m' + (added++), source: sid, sourceHandle: null, target: tid, targetHandle: handle };
                        }) as any[];
                        added = next.length - before;
                    } else if (handles.length === 1 && multiAllowed) {
                        for (const sid of selectedOthers) {
                            if (next.some((e: any) => String(e.source) === sid && String(e.target) === targetId && String(e.targetHandle || '') === handles[0])) continue;
                            next = [...next, { id: 'e_' + Date.now() + '_m' + (added++), source: sid, sourceHandle: null, target: targetId, targetHandle: handles[0] }];
                        }
                    }
                    if (added > 0) {
                        edges.value = next;
                        setStatus('多选自动接多头：已连上 ' + added + ' 条', 'info');
                    }
                }
            } catch { /* 多选自动接多头失败不影响刚连的那条线 */ }
            return edgeId;
        }

        /* ⑤ 二级扇形上那一格的「右键断开」。写口与右键菜单**同一条**（同一把 pushHistory、；同一个接口段特例），不新开第二条删边的路 —— ② 那条教训就在这一族里：下钻视图里线是接口段的派生形状，裸 filter 只把它从屏上摘掉，下次派生又长回来；★ 默认只断**这一个口**（`opts.bundle` 才是"断这一捆"）：用户在扇形/参数行上点的是"断开这一口的线"，按捆扩会把同源同族另一行也一起断掉；（2026-11-04 复盘：一条写口背了两种意图）；★ 认口名、不认把手全串：盘上同一个个口有 `type:width:INT` 与 `type:width:NUMBER`；两种写法（PortBusPanel 的 edgeByPortName 记过实测），按全串比会"右键没反应" */
        function disconnectPortAt(nodeId: string, handleId: string, opts?: { bundle?: boolean }) {
            const name = handlePortNameOf(String(handleId ?? '')) || String(handleId ?? '');
            const samePort = (h: unknown) => {
                const s = String(h ?? '');
                return s === String(handleId ?? '') || (!!name && handlePortNameOf(s) === name);
            };
            const doomed = edges.value.filter((ed: any) =>
                (String(ed.target) === String(nodeId) && samePort(ed.targetHandle))
                || (String(ed.source) === String(nodeId) && samePort(ed.sourceHandle)));
            if (!doomed.length) {
                setStatus('这个口上没有线可断', 'warn');
                return;
            }
            // 画布上那根线画的是**一捆**（同源同目标同族只画一根），所以"点那根线来断"必须按捆断；否则断一条后另一条接管了代表位，线又长回来（用户：「要再断两次它才断」）；这个选择由调用方给（画布 = true，属性栏/扇形 = false），不在这条写口里替人猜
            const bundle = opts?.bundle === true ? expandToBundle(edges.value as any[], doomed as any[]) : doomed;
            let next = edges.value;
            const handled: any[] = [];
            for (const ed of bundle) {
                if (isInterfaceNodeId(ed.source) || isInterfaceNodeId(ed.target)) {
                    if (onInterfaceDisconnect(ed)) { handled.push(ed); continue; }
                }
                next = next.filter(x => x.id !== ed.id);
                handled.push(ed);
            }
            edges.value = next;
            pushHistory();
            setStatus('已断开 ' + handled.length + ' 条连线', 'info');
        }

        // （旧的两块聚合「连入 / 连出」占位块之上那套「拖到块身就长一格」已随占位块一起退役：
        //  接口数量只跟接口段里的实际端口走；新接口走 Houdini 式右键新增伪节点，见 onInterfaceAdd。）

        // ─── Q1: 运行工作流 ────────────────────────────────────────────；实现见 use-workflow-runner.ts (P4 拆分); runAbortController 已收进该 composable 闭包
        const {
            setAllNodesLockedLocal,
            onRun,
            getRunModeLabel,
            onRunModeChange,
            onCancelRun,
        } = useWorkflowRunner({
            nodes,
            edges,
            isRunning,
            runMode,
            showRunModeMenu,
            queuePanelOpen,
            queueDrawerTab,
            setStatus,
            RUN_MODES,
        });

        // ComfyUI 队列浮层已随运行条移除；旧 'viewQueue' 动作只回一句提示，不复活队列
        function onToggleQueue() {
            setStatus('任务队列浮层已随运行条移除，运行结果请查看日志窗', 'info');
        }

        // ─── Q2/Q3/Q4: 加载工作流 (弹出菜单选择) ───────────────────────；S2 修复: 加载按钮改为弹出菜单, 列出所有可用工作流；实现见 use-workflow-loader.ts (P4 拆分)
        const {
            workflowList,
            _preloadWorkflowList,
            onLoad,
                        _loadFromServerDefault,
        } = useWorkflowLoader({
            nodes,
            edges,
            workflowName,
            batchUpdate,
            setStatus,
            clearDirty,
            // nodes-66 V2: setPageLayout 注入已退役 (应用形态 = 画布, 无独立页面布局)。
            contextMenu,
            // useContextMenu 锚点在文件后部 (依赖 composable 解构), 此处惰性包装避开 TDZ
            closeContextMenu: (...a) => closeContextMenu(...a),
            openContextMenu: (...a) => openContextMenu(...a),
            // 装载体检（wireAudit）按节点定义判必连口 —— 定义读取口只有 registry 一处
            getNodeDef,
            // M3-a 资产版本别名表同步源（画布已持有的 nodeDefs ref）
            assetDefs: () => nodeDefs.value || {},
            loadLiteGraphWorkflow,
        });

        // ─── 重置画布 / A5 主菜单 / N7 工作流管理 / B-top-3 缩放 ──────；实现见 use-canvas-actions.ts (P4 拆分)
        const {
            onReset,
            onExportApi,
            onRefreshNodes,
            onClear,
            onLoadDefault,
            onResetView,
            onDuplicateWorkflow,
            onWorkflowAction: onCanvasWorkflowAction,
            onZoomIn,
            onZoomOut,
            onViewQueue,
            onClipspace,
        } = useCanvasActions({
            nodes,
            edges,
            workflowName,
            setStatus,
            ui,
            staticNodeTypes,
            flowFitView,
            flowViewport,
            flowInstance,
            onToggleQueue,
            // ⚠️ 历史遗留: CanvasPanel 内 _clipboard **从未声明** (真实变量是 _globalClipboard)；故读取它恒抛 ReferenceError —— onClipspace 与 copySelection 的 log 行一直因此抛错；为守零行为变化纪律, 此处原样保留 (延迟求值)。修复另开卡
            getClipboard: () => _clipboard,
            loadFromServerDefault: _loadFromServerDefault,
            onRenameWorkflow,
            onSave,
            onSaveAs,
            // 与保存/导出共读导航那一处的「这张图现在该怎么存」（不在这里重判一遍）
            storable: storableGraph,
        });

        // A4: 导出走 docExport（输出带 formatVersion/app），侧栏事件同走此口
        function onExportWorkflow() {
            const view = currentDocView();
            if (view.nodes.length === 0) {
                setStatus('画布为空, 无可导出', 'error');
                return;
            }
            const filename = (view.name || 'workflow') + '.json';
            downloadJson(filename, docExport(view.nodes, view.edges, null, { name: view.name }));
            setStatus('已导出工作流: ' + filename, 'success');
        }
        function onWorkflowAction(e) {
            if (e?.detail === 'export') { onExportWorkflow(); return; }
            return onCanvasWorkflowAction(e);
        }


        // P4: 节点操作组 (VueFlow 双向绑定回写 + RightSidePanel/NodeTitleBar 回调) 内聚抽取
        const {
            onUpdateNodes,
            onUpdateEdges,
            onUpdateNodeTitle,
            onUpdateWidget,
            onApplyAssetVariant,
            onUpdateNodeStyle,
            onUpdateNodeMeta,
            onClosePanel,
            onDuplicateNodes,
            onSetNodeColor,
            onSetNodeBgColor,
            onSetNodeShape,
            onToggleBypass,
            onToggleNodeFlag,
            onFreezeNode,
            onUnfreezeNode,
        } = useNodeOperations({
            nodes,
            edges,
            showRightPanel,
            flowInstance,
        });

        // nodes-66 方案 B: guardedOnUpdateNodes 回写守护已退役 —— 应用态画布整体；v-show 隐藏且不再喂 override, `nodes:` prop 恒为编排真源, 回写即编排回写

        // Shift+R 旋转输入连接（Houdini nodegraphutils.rotateInputs）：写口只此一处。
        // 输入口有序表取 def.input_order（required+optional，跳过 _ 内部字段），与 createNodeComponent
        // 的 allInputs / connect 的 targetHandles 同一套顺序 + portHandleId 构造器（判据不留两份）。
        function onRotateInputConnections() {
            const selected = nodes.value.filter((n: any) => n.selected);
            if (selected.length === 0) { setStatus('请先选中节点再旋转输入连接', 'warn'); return; }
            let changed = 0;
            const next = edges.value.map((e: any) => ({ ...e }));
            for (const node of selected) {
                const def = getNodeDef(node.type);
                if (!def) continue;
                const types = def.input_port_types || {};
                const order = def.input_order || { required: [], optional: [] };
                const names = [...(order.required || Object.keys(def.input?.required || {})),
                               ...(order.optional || Object.keys(def.input?.optional || {}))]
                    .filter((name: string) => !name.startsWith('_'));
                const handles = names.map((name: string) => portHandleId(name, types[name]));
                const rotated = rotateInputConnections(node.id, next, handles);
                if (rotated !== next) { changed++; next.splice(0, next.length, ...rotated); }
            }
            if (!changed) { setStatus('无可旋转的输入连接（需 ≥2 条入线）', 'info'); return; }
            edges.value = next;
            pushHistory();
            setStatus('已旋转 ' + changed + ' 个节点的输入连接', 'info');
        }

        // P4: 拖拽建节点 + 键盘快捷键 + 剪贴板/对齐分布 内聚抽取；⚠️ 锚点刻意放最后: onKeyDown 依赖 onDuplicateNodes/onSave/onRun/onClear 等由其它；composable 以 const 解构产出的符号, 必须等它们声明完才能传入 (否则 TDZ)；本组函数的引用点 (render props / onMounted 回调 / 菜单 action 箭头函数) 都是运行时才求值, 故安全
        const {
            wireCursorMode,
            gestureTrail,
            gestureTrailMode,
            boxSelectRect,
            boxSelectMode,
            boxSelectArmed,
            layoutArmed,
            wireCutHighlight,
            wireJoinHighlight,
            onDragStart,
            onDrop,
            onDragOver,
            onKeyDown,
            onKeyUp,
            onWireGestureDown,
            onWireGestureMove,
            onWireGestureUp,
            copySelection,
            cutSelection,
            pasteClipboard,
            pasteAtPointer,
            getSelectedNodes,
            alignSelection,
            distributeHorizontally,
            commandHandlers,
        } = useDragAndKeys({
            nodes,
            edges,
            setStatus,
            pushHistory,
            onUndo,
            onRedo,
            onDuplicateNodes,
            onSave,
            onLoad,
            onExportApi,
            onRun,
            onCancelRun,
            onExportWorkflow,
            onResetView,
            onClear,
            onToggleBypassViaKey,
            onToggleFlipH,
            onToggleWireValues: () => ui.toggleWireValues(),
            onRotateInputConnections,
            // Houdini 手势三件：连接闸定义在这一段之后，传函数壳避开 TDZ。
            getNodeDef,
            canConnect: (p: any) => alphaIsValidConnectionSilent(p),
            onConnect,
            autoLayout,
            createGroupFromSelection,
            // 下钻里删掉一条接口线 = 撤销那一格的提升/落点（判据在 subgraph-interface）
            onInterfaceDisconnect,
            flowViewport,
            flowInstance,
            // 落点换算与鼠标当前位置（公式在 canvas-geometry，rect 与视口在这里取）
            flowPointAt,
            pointerAnchor,
            // Tab 节点菜单：开启动作住这里（ref 与渲染在本文件，分发见 keymap 'openTabMenu'）
            openTabMenu,
            contextMenu,
            showFullMenu,
            isRunning,
            queuePanelOpen,
            queueDrawerTab,
            // 剪贴板: module 级 _globalClipboard 无法 import, 以 getter/setter 注入
            getClipboard: () => _globalClipboard,
            setClipboard: (v) => { _globalClipboard = v; },
            isCanvasLocked: () => appCanvasLocked.value,
            isWiring: () => wiring.value,
        });

        const {
            onConvertToSubgraph,
            onCreateInstanceContainer,
            // 蓝图引用的四个动作（解锁/写回定义/重载/解包）
            onUpdateBlueprint,
            onReloadFromBlueprint,
            onUnbundle,
            onExplodeContainer,
            onToggleBlueprintLock,
            onSaveNodeType,
            onMatchCurrentDefinition,
            onIncreaseMinorVersion,
            onIncreaseMajorVersion,
            onSaveBlueprintAs,
            onOpenTypeProperties,
        } = useInstanceContainer({
            nodes,
            edges,
            batchUpdate,
            setStatus,
            // ①: 收纳时把「整框都在选中里」的分组搬进子图并从页面上撤掉；（留着就是一块谁都不圈的空框 —— 用户实拍里那块绿框）
            readGroups: () => ui.groups,
            dropGroups: (ids) => { for (const id of ids) ui.removeGroup(id); },
        });

        // HDA 1:1 · Type Properties 窗口状态：由右键 Type Properties… 派发事件打开
        const typePropsTarget = ref<{ nodeId: string; blueprintId: string } | null>(null);
        const typePropsDef = computed<any>(() => {
            const t = typePropsTarget.value;
            if (!t) return null;
            const node: any = nodes.value.find((n: any) => String(n?.id) === String(t.nodeId));
            if (!node?.data) return null;
            return definitionFromContainer(node, t.blueprintId)
                || (node.data.bpLatest && typeof node.data.bpLatest === 'object' ? node.data.bpLatest : null);
        });
        async function applyTypePropertiesDef(newDef: any) {
            const t = typePropsTarget.value;
            if (!t) return false;
            const node: any = nodes.value.find((n: any) => String(n?.id) === String(t.nodeId));
            if (!node?.data) { setStatus('Type Properties 的目标节点已经不在了', 'warn'); return false; }
            if (!newDef || typeof newDef !== 'object') return false;
            batchUpdate(() => { applyTypePropertiesToNodeData(node.data, newDef); });
            return await onSaveNodeType(node);
        }
        const _onOpenTypePropsEvent = (e: any) => {
            const d = (e && e.detail) || {};
            if (!d.nodeId) return;
            typePropsTarget.value = { nodeId: String(d.nodeId), blueprintId: String(d.blueprintId || '') };
        };
        onMounted(() => { window.addEventListener('aziya-open-type-properties', _onOpenTypePropsEvent); });
        onBeforeUnmount(() => { window.removeEventListener('aziya-open-type-properties', _onOpenTypePropsEvent); });

        // B5: 重置节点 (清除 color/bypass/collapsed/muted/flippedH 等覆盖状态, widgetValues 回默认)
        function onResetNode(nodeId) {
            const node = nodes.value.find(n => n.id === nodeId);
            if (!node) return;
            const def = nodeDefs.value[node.type];
            const defaultWidgets = def?.input?.required
                ? Object.fromEntries(Object.entries(def.input.required).map(([k, v]) => [k, Array.isArray(v) ? v[0]?.default : v?.default]))
                : {};
            nodes.value = nodes.value.map(n => {
                if (n.id !== nodeId) return n;
                const newData = { ...n.data };
                delete newData.color;
                delete newData.bypass;
                delete newData.collapsed;
                delete newData.muted;
                delete newData.flippedH;
                // widgetValues 重置为节点定义默认值
                newData.widgetValues = { ...defaultWidgets };
                return { ...n, data: newData };
            });
            setStatus('已重置节点: ' + (node.data?.title || node.type), 'success');
            logger.info('[CanvasPanel] Reset 节点:', nodeId);
        }

        // ── 节点独立页（用户 2026-10-29 第 4 条）──────────────────────────────；「展开后内容独立成页…不再和原来的内容一起展开或收起」⇒ 内容不挂在节点上；而是由这里承载一整页。页里是**同一个** NodeContent（与使用态的 DockNodePanel；同源），节点被删/被改时它跟着变，因为它读的是同一份 nodes
        const nodePageId = ref<string | null>(null);
        const nodePageErrorInfo = ref<any>(null);
        const nodePageNode = computed(() => {
            const id = nodePageId.value;
            if (!id) return null;
            return (nodes.value || []).find((n) => String(n.id) === id) || null;
        });
        /** 「W 那格已有内容就忽略、克隆一份新的」——页也一样：已开着就重开这一页（id 不变、内容取最新） */
        function onOpenNodePage(id, info?: any) {
            if (!id) return;
            nodePageErrorInfo.value = info || null;
            nodePageId.value = null;
            nextTick(() => { nodePageId.value = String(id); });
        }
        // 恒瓦片（2026-10-30）：瓦片双击/红三角的独立页入口（node-registry / node-tile-view 经 window 事件桥上来）；
        // 点红三角时 detail.info 带完整 Node Info，应用面板据此渲染报错内容而非空白卡
        function onNodePageOpenEvent(e) {
            const id = e && e.detail && e.detail.nodeId;
            if (id) onOpenNodePage(id, e.detail.info);
        }
        // 瓦片名字单击 → 行内改名浮框（Houdini：在名字原位改；输入框只这一处）
        function onNodeNameEditEvent(e) {
            const d = e && e.detail;
            if (!d || !d.nodeId) return;
            const r = d.rect || {};
            inlineRename.value = {
                nodeId: String(d.nodeId),
                draft: String(d.title ?? ''),
                origTitle: String(d.title ?? ''),
                left: Number(r.left) || 120,
                top: Number(r.top) || 120,
                width: Math.max(140, Math.round(Number(r.width) || 120) + 80),
                height: Math.max(16, Number(r.height) || 18),
            };
            nextTick(() => {
                const el = document.querySelector('.alpha-node__inline-rename-input') as HTMLInputElement | null;
                el?.focus();
                el?.select();
            });
        }
        function commitInlineRename() {
            const cur = inlineRename.value;
            if (!cur) return;
            inlineRename.value = null;
            const v = String(cur.draft ?? '').trim();
            const node = (nodes.value || []).find((n) => String(n?.id) === String(cur.nodeId));
            const curTitle = node ? String(node?.data?.title ?? '').trim() : '';
            if (!v) { if (curTitle) onUpdateNodeTitle(cur.nodeId, ''); return; }
            if (v === String(cur.origTitle ?? '')) return;
            const final = onUpdateNodeTitle(cur.nodeId, v);
            if (final) setStatus('已重命名为「' + final + '」', 'success');
        }
        function cancelInlineRename() { inlineRename.value = null; }
        // 改名框外点即收（画布 pointerdown 常 preventDefault，blur 不一定来 —— 必须 capture 兜底）
        function onInlineRenameOutside(e: Event) {
            if (!inlineRename.value) return;
            const t = e.target as Element | null;
            if (t && t.closest && t.closest('.alpha-node__inline-rename-input')) return;
            commitInlineRename();
        }
        // 瓦片名字单击行内改名（2026-12-27 Houdini 口径）：提交经事件桥进唯一写口 onUpdateNodeTitle
        function onNodeTitleCommitEvent(e) {
            const d = e && e.detail;
            if (!d || !d.nodeId) return;
            const final = onUpdateNodeTitle(String(d.nodeId), String(d.title ?? ''));
            if (final) setStatus('已重命名为「' + final + '」', 'success');
        }
        // R1 / G2：非报错节点 MMB → Houdini Node Info（松手关；Ctrl+MMB 固定）。
        // 瓦片只带 nodeId/锚点/是否固定走事件桥；定义来源要读蓝图定义表，这层能从管理器同步取快照。
        function onNodeInfoOpenEvent(e) {
            const d = e && e.detail;
            if (!d || !d.nodeId) return;
            const id = String(d.nodeId);
            const node = (nodes.value || []).find((n) => String(n && n.id) === id);
            if (!node) return;
            const anchor = d.anchor && d.anchor.nodeType === 1 ? d.anchor : null;
            if (!anchor) return;
            const data = nodeInfoDataOfNode(node, blueprintDefsSnapshot());
            if (!data) return;
            openNodeInfo(anchor, data, { pinned: d.pinned === true });
        }
        // Houdini 式旗标槽点击（2026-11-18）：瓦片斜切块上来翻 bypass/locked/muted；走 onToggleNodeFlag 唯一写口（新数组引用 ⇒ vue-flow 重渲染，与右键菜单同一口径）；`softlock`（2026-11-29）= sop.json 槽 1 的第二旗（secondaryflag K）：同一格上「锁定」之外；还挂着「软锁」，本仓语义 = data.frozen（结果定在节点上、不再跟上游）。它不能走；onToggleNodeFlag —— 冻结要有快照（data.frozenResults），否则引擎那条判据不成立、；环却亮着，屏上等于撒谎。所以这里转去与右键菜单同一对 onFreezeNode/onUnfreezeNode
        function onNodeFlagToggleEvent(e) {
            const d = e && e.detail;
            if (!d || !d.nodeId) return;
            const id = String(d.nodeId);
            // 槽 3 display = Houdini 的显示旗（「看这一颗的输出」）。2026-11-29 用户实拍；「最右边那个蓝色的按钮按不下去」—— 旧落点是一次性 onRun，跑完屏上什么都不留；与「按了没反应」不可区分。现在它翻的是**可保存的 data.display**：点上常亮蓝色，跑图时以它当终点（见 useWorkflowRunner.onRun 的默认 targetIds）
            if (d.flag === 'display') {
                const on = onToggleNodeFlag(id, 'display');
                setStatus(on ? '已设为输出节点（跑图跑到这一颗为止）' : '已取消输出节点标记', 'info');
                return;
            }
            if (d.flag === 'softlock') {
                const node = nodes.value.find((n) => n.id === id);
                if (!node) return;
                if (node.data && node.data.frozen) {
                    onUnfreezeNode(id);
                    setStatus('已解冻（恢复跟随上游）', 'info');
                    return;
                }
                const r = ui.executionResults;
                const snap = (r && typeof r.get === 'function') ? r.get(id) : (r && r[id]);
                if (onFreezeNode(id, (snap && typeof snap === 'object') ? snap : null)) setStatus('已冻结（用定在节点上的结果）', 'info');
                else setStatus('这颗还没有运行结果，先跑一次再冻结', 'warn');
                return;
            }
            onToggleNodeFlag(id, d.flag);
        }
        // 节点独立页外点关闭（2026-10-30 用户裁定「点菜单外自然消失，不用点关闭」）：capture 阶段 mousedown —— 节点卡 / 控件 / 右栏自带的 stopPropagation 会把冒泡 click；吃掉（实测点画布右中不关、右下角才关），capture 收得到每一次按下；QueueDrawer N12 同款判法：按下的目标不在页面里就关；页内按下（含从页内拖出去松开）不关；打开页面的那一下不会误关：扇形块 click 时 nodePageId 还没置上（onOpenNodePage 走 nextTick）
        function onPageOutsideDown(e) {
            if (!nodePageId.value) return;
            const page = document.querySelector('.alpha-node-page');
            if (page && e.target instanceof Node && !page.contains(e.target)) nodePageId.value = null;
        }
        // 节点被删掉时页面自己收掉，不留一个指向空气的壳
        watch(nodes, () => {
            if (nodePageId.value && !nodePageNode.value) nodePageId.value = null;
        });

        // P4: 右键菜单三件套 (节点/连线/空白) 内聚抽取 —— 依赖本 setup 内全部解构完成, 锚点放最后
        const {
            closeContextMenu,
            openContextMenu,
            onNodeContextMenu,
            onEdgeContextMenu,
            onPaneContextMenu,
        } = useContextMenu({
            nodes,
            edges,
            groups,
            byCategory,
            workflowList,
            // 「添加图」那块空框也走 store 那一个会归一的写口（旧写法自己拼形状、；还自带一份色板 —— 塞进 computed 背后那个数组看着成了，其实绕开了 normalize）
            addGroup: (g) => ui.addGroup(g),
            // C3: 右键「添加注释」走 store 写口（形状在 node-comments.ts 一处）
            addComment: (pos) => {
                const taken = new Set((ui.comments || []).map((c) => c.id));
                let id = 'comment_' + Date.now();
                let n = 2;
                while (taken.has(id)) id = 'comment_' + Date.now() + '_' + (n++);
                ui.addComment(makeComment(id, '', { x: pos.x, y: pos.y }));
                setStatus('已添加注释（双击编辑文字）', 'info');
            },
            contextMenu,
            setStatus,
            pushHistory,
            onSetNodeColor,
            // 画布右键「形状」与属性栏形状面板共用一个写口（都落 data.shape，不各写一份）
            onSetNodeShape,
            onResetNode,
            onDuplicateNodes,
            // 忽略/折叠走 useNodeOperations 那一个写口（产新数组引用 ⇒ 画布上那颗；「已忽略」的虚线与角标跟得上）；单独输出走与浮窗那颗 ▶ 同一个运行口
            onToggleBypass,
            // 牌上其余三面旗（锁定 / 静音 / 输出节点）与瓦片槽位同一个写口（2026-11-29）：右键、牌面、浮窗三条入口不许各改一份数据 —— 那正是「按左边和按右边不一样」
            onToggleNodeFlag,
            // 浮窗环收成四面旗后，「展开＝打开独立页」的唯一入口搬进菜单
            onOpenNodePage,
            // Houdini 式冻结（2026-11-18）：快照从运行结果唯一真相源 ui.executionResults 取。
            onFreezeNode,
            onUnfreezeNode,
            getLastResults: (id) => {
                const r = ui.executionResults;
                const v = (r && typeof r.get === 'function') ? r.get(id) : (r && r[id]);
                return (v && typeof v === 'object') ? v : null;
            },
            onRun,
            onConvertToSubgraph,
            onCreateInstanceContainer,
            // 引用节点右键那四件事的落点（判据在 useContextMenu 里问 isBlueprintRef 一处）
            onUpdateBlueprint,
            onReloadFromBlueprint,
            onUnbundle,
            onExplodeContainer,
            onToggleBlueprintLock,
            onSaveNodeType,
            onMatchCurrentDefinition,
            onIncreaseMinorVersion,
            onIncreaseMajorVersion,
            onSaveBlueprintAs,
            onOpenTypeProperties,
            enterSubgraphFromEvent,
            // ②: 右键「断开连线」那条此前是裸 filter —— 下钻里断一条接口线走的必须是；与 Delete 键同一个判据（applyInterfaceDisconnect），否则接口段里的落点还在；那一行下次派生又长回来 = 他这句「断掉之后不会自动减少回去」
            onInterfaceDisconnect,
            // Houdini 式新增接口：下钻里右键画布摆一块新的 `Sub-Network Input / Output #N` 伪节点
            onInterfaceAdd,
            inSubgraph: () => _subgraphStack.value.length > 0,
            createGroupFromSelection,
            alignSelection,
            distributeHorizontally,
            autoLayout,
            commandHandlers,
            pasteClipboard,
            // 右键菜单那三条入口与快捷键共用同一批实现（粘贴落在鼠标处、复制、剪切）
            pasteAtPointer,
            copySelection,
            cutSelection,
            flowPointAt,
            getClipboard: () => _globalClipboard,
            onSave,
            onSaveAsFile,
            onExportWorkflow,
            onImportWorkflow,
        });

        // K4: 端口连接校验闸 —— 纯搬移至 use-connection-guard.ts
        const { alphaIsValidConnection, alphaIsValidConnectionSilent, judgeConnection } = useConnectionGuard({ nodes, edges, setStatus });

        // K5: 节点模板与预设 —— 纯搬移至 use-templates.ts
        const {
            templates,
            applyTemplateToCanvas,
            saveNodeAsTemplate,
        } = useTemplates({ nodes, edges, flowInstance, setStatus });

        // C4: 双击画布空白放大 —— 纯搬移至 use-pane-zoom.ts
        const { onPaneClick: onPaneClickZoom } = usePaneZoom({
            appCanvasActive,
            flowViewport,
            flowVueFlowRef,
            flowInstance,
            setStatus,
        });
        // 点空白 = 谁都没选中 ⇒ 组的选区也必须一起退掉（只清节点不清组，顶部菜单会一直；指向一块谁都不选的框，右键菜单与它说的就不是同一件事了）
        function onPaneClick(e) {
            clearGroupSelection();
            return onPaneClickZoom && onPaneClickZoom(e);
        }

        /** 收起左栏。页**留在原来那一页**：整栏现在只有一件、页签常驻，
         *  重开时不会把人关在一个没有出口的子面板里（旧三件时代那条归位理由已不成立）。 */
        function collapseLeftPanel() {
            showLeftPanel.value = false;
        }

        return () => {
            if (loading.value) {
                return h('div', { style: 'padding:40px;text-align:center;color:var(--an-muted-foreground);font-size:13px' }, '加载节点定义中...');
            }
            if (error.value) {
                return h('div', { style: 'padding:40px;color:var(--destructive-background);font-size:13px' }, '加载失败: ' + error.value);
            }

            // render 内禁止副作用调用: 原此处 logger.info(...) 每次渲染都执行；会经 Logger sinks 产生响应式通知 → 触发回写 → render 再重入 → 无限循环；(Maximum recursive updates, __r 从 render 里暴涨到 700+ 而数据层计数全低)
            try {
            return h('div', {
                class: 'alpha-canvas-panel-root',
                style: 'position:relative;display:flex;width:100%;height:100%;overflow:hidden',
            }, [
                // 窄屏抽屉遮罩（批次 1）：左右栏浮层打开时点空白处收起两栏；桌面档不渲染
                (narrowViewport.value && (showLeftPanel.value || showRightPanel.value))
                    ? h('div', {
                        class: 'canvas-narrow-scrim',
                        onClick: () => { showLeftPanel.value = false; showRightPanel.value = false; },
                    })
                    : null,
                // 左侧: 节点模式**唯一**的那一栏 (A2: 默认隐藏, 由左栏图标切换)；nodes-66 复验 (P2-3): 应用形态收起编排 chrome —— 左栏不渲染；四页（节点 / 蓝图 / 工作流 / 节点包）都在这一件里换，不再整件换掉
                (showLeftPanel.value && !appCanvasActive.value)
                    ? h(NodeLibraryPanel, {
                        byCategory: byCategory.value,
                        nodeDefs: nodeDefs.value,
                        // HDA 蓝图内：仅模块栈档把「全部节点」筛成可用模块；连线图档 null = 完整节点库
                        allowedNodeTypes: hdaCanvasView.value === 'stack' ? usableModules().map((m) => m.id) : null,
                        onDragStart: onDragStart,
                        templates: templates.value,
                        onApplyTemplate: applyTemplateToCanvas,
                        onSaveAsTemplate: saveNodeAsTemplate,
                        pkgOfNode: pkgOfNode.value,
                        mode: leftPanelMode.value,
                        'onUpdate:mode': (m) => { leftPanelMode.value = m; },
                        onClose: collapseLeftPanel,
                    })
                    : null,

                // 中间: 顶部信息条 + 画布 (垂直布局)
                h('div', {
                    style: 'flex:1;display:flex;flex-direction:column;background:var(--bg-color);min-width:0',
                }, [
                    // ui-20/用户口径: 画布第二条顶栏整行去掉 (工作流 tabs/运行/面板切换全删)；左右栏(节点库·工作流库 / 属性)例常驻默认展开; 实现与顶栏 AppTopShell tabs 对齐；仅保留子图返回面包屑导航 (双击蓝图节点后显示)
                    h('div', { class: 'alpha-workspace-header' }, [
                        // PB3: 子图面包屑返回栏 (双击蓝图节点后显示, 支持返回嵌套层级)；2026-10-29 重做（用户：「这些界面需要重新设计 UI」）：从「图钉 + 返回钮 + 路径」；三件挤一条，改成**一条可点的路径**：[图标] 顶层 › 子图 1 › 子图 2 ⟨↥ 返回⟩；三处改动各自对应的毛病：① 「正在编辑子图」5 个字删掉 —— 层图标 + 画布内描边已经在说同一件事；而这条横幅横跨全宽，那 5 个字是整条里最贵的位置；② 路径从「只能读」改成**每一级可点**（以前只有「← 返回上层」，三层嵌套要点三下）；逐层 exit 而不是一步清栈：每一层都要走自己的写回（那条多层写回）；③ 返回钮挪到右端：往前读在左上、退回在右上，右侧那片空白也收掉了
                        _subgraphStack.value.length > 0
                            ? h('div', { class: 'alpha-subgraph-crumbs', style: 'flex:1 1 auto;width:auto;min-width:0' }, [
                                // 2026-12-26 Houdini Network Path 条（用户：「返回的样式也尽量按照原版去做对应」）：
                                // 左端是回上一层的箭头钮，后面是「每级带小图标 + 名字」的路径；当前层亮字、上层可点；
                                // 原版右端没有胶囊「返回」按钮，这里也不放了（U 键与点击路径层级都能返回）
                                h('button', {
                                    type: 'button',
                                    class: 'alpha-subgraph-back',
                                    title: '返回上一层（U）',
                                    'aria-label': '返回上一层',
                                    onClick: () => exitSubgraphFromEvent(),
                                }, [
                                    h('svg', {
                                        viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
                                        'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
                                    }, [
                                        h('path', { d: 'M8 13V3.5' }),
                                        h('path', { d: 'M3.8 7.7L8 3.5l4.2 4.2' }),
                                    ]),
                                ]),
                                h('div', { class: 'alpha-subgraph-path' }, [
                                    // 根（工作流）：和下面每一级同形制——小图标 + 名字
                                    h('button', {
                                        type: 'button',
                                        class: 'alpha-subgraph-up alpha-subgraph-up--root',
                                        title: '回到顶层画布',
                                        onClick: () => {
                                            let guard = 64;
                                            while (_subgraphStack.value.length > 0 && guard-- > 0) exitSubgraphFromEvent();
                                        },
                                    }, [
                                        h('svg', {
                                            class: 'alpha-subgraph-nodeicon', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
                                            'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
                                        }, [
                                            h('rect', { x: '1.5', y: '1.5', width: '13', height: '13', rx: '1.5' }),
                                            h('path', { d: 'M1.5 6h13' }),
                                            h('path', { d: 'M6 14.5V6' }),
                                        ]),
                                        h('span', { class: 'alpha-subgraph-name' }, [rootName.value]),
                                    ]),
                                    ..._subgraphStack.value.map((s, i) => {
                                        const last = i === _subgraphStack.value.length - 1;
                                        const icon = h('svg', {
                                            class: 'alpha-subgraph-nodeicon', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
                                            'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
                                        }, [
                                            h('path', { d: 'M1.5 4.5a1 1 0 0 1 1-1h3.2L7.3 5h6.2a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z' }),
                                        ]);
                                        const name = h('span', { class: 'alpha-subgraph-name' }, [s.name]);
                                        return h('span', { class: 'alpha-subgraph-crumb' }, [
                                            h('span', { class: 'alpha-subgraph-sep', 'aria-hidden': 'true' }, ['›']),
                                            last
                                                ? h('span', { class: 'alpha-subgraph-cur', 'aria-current': 'true' }, [icon, name])
                                                : h('button', {
                                                    type: 'button',
                                                    class: 'alpha-subgraph-up',
                                                    title: `回到「${s.name}」这一层`,
                                                    onClick: () => {
                                                        let guard = 64;
                                                        while (_subgraphStack.value.length > i + 1 && guard-- > 0) exitSubgraphFromEvent();
                                                    },
                                                }, [icon, name]),
                                        ]);
                                    }),
                                ]),
                              ])
                            : null,
                        // HDA 蓝图画布二选一视图切换（连线图 / 模块栈）；仅 HDA 层出现，非蓝图行为不动
                        inHdaBlueprint.value
                            ? h('div', {
                                class: 'alpha-hda-canvas-view-switch',
                                'data-hda-canvas-view': hdaCanvasView.value,
                                style: 'display:flex;align-items:center;gap:2px;flex:0 0 auto;margin-left:auto;height:32px;padding:0 6px;background:var(--an-card);border-bottom:1px solid var(--an-border)',
                            }, [
                                ...([
                                    ['graph', '连线图'],
                                    ['stack', '模块栈'],
                                ] as const).map(([v, label]) => h('button', {
                                    key: v,
                                    type: 'button',
                                    class: 'alpha-subgraph-up' + (hdaCanvasView.value === v ? ' alpha-workspace-toggle-panel--active' : ''),
                                    'data-hda-canvas-view': v,
                                    'aria-pressed': hdaCanvasView.value === v ? 'true' : 'false',
                                    title: v === 'graph' ? '连线图（HDA 默认视图）' : '模块栈（单列模块顺序）',
                                    style: 'height:22px;padding:0 8px;border:1px solid ' + (hdaCanvasView.value === v ? 'var(--an-primary)' : 'transparent') + ';background:' + (hdaCanvasView.value === v ? 'var(--an-primary-bg)' : 'transparent') + ';color:' + (hdaCanvasView.value === v ? 'var(--an-primary)' : 'var(--an-muted-foreground)') + ';font:var(--an-font-caption);cursor:pointer',
                                    onClick: () => setHdaCanvasView(v),
                                }, [label])),
                            ])
                            : null,
                        // Houdini 标准：画布上没有全局运行按钮；触发在节点右键「算到这里」与 Ctrl+Enter（算到显示旗）
                    ]),
                    (hdaCanvasView.value === 'stack' && moduleChain.value)
                        ? h(HdaModuleStack, {
                            chain: moduleChain.value,
                            modules: moduleCatalog.value as any,
                            issues: moduleIssues.value,
                            onAddModule: (id: string, index?: number) => addModuleAt(id, index),
                            onMoveModule: (from: number, to: number) => moveModuleTo(from, to),
                            onRemoveModule: (idOrIndex: number | string) => removeModuleById(idOrIndex),
                        })
                        : h('div', {
                        // nodes-66 PM 七次驳回 三: 应用态(编辑/使用)挂 np-canvas--app 类；→ alpha-node-layout-fix.css 据此隐藏 .vue-flow__handle（编排态保留）
                        class: (appCanvasActive.value ? 'np-canvas np-canvas--app' : 'np-canvas')
                            // 在子图里（2026-10-29 用户裁定）：画布内嵌一圈蓝图色描边 —— 横幅之外的；第二处「你在子图里」的空间提示，且随视口滚动/缩放永远在场
                            + (_subgraphStack.value.length > 0 ? ' np-canvas--in-subgraph' : '')
                            // Houdini Y/J 上膛：整棵子树换官方剪刀/针线光标
                            + (wireCursorMode.value ? ' is-wire-armed' : '')
                            // Houdini S 锁框：换官方 white*.svg 选择光标
                            + (boxSelectArmed.value ? ' is-box-armed' : '')
                            + (layoutArmed.value ? ' is-layout-armed' : ''),
                        style: 'flex:1;min-width:0;min-height:0;position:relative;background:var(--bg-color)'
                            + (wireCursorMode.value ? ';--an-wire-cursor:' + wireCursorOf(wireCursorMode.value) : '')
                            + (boxSelectArmed.value ? ';--an-box-cursor:' + boxSelectCursorOf(boxSelectMode.value) : ''),
                        'data-render-mode': renderMode.value,
                        onDrop: onDrop,
                        onDragover: onDragOver,
                        // 记鼠标当前位置（Ctrl+V / 右键粘贴的落点）。写的是非响应式对象；每次 move 只改三个字段，不触发任何重渲染
                        onPointermove: rememberCanvasPointer,
                    }, [
                        // W1-③ 首启: 空白画布上直接给出「有什么、哪条能跑」的可用清单；(不是营销页; 点一条走 openaziya:open-workflow 同一条打开路)
                        (nodes.value.length === 0 && !appCanvasActive.value && _subgraphStack.value.length === 0)
                            ? h(WorkflowStartList, { activePage: currentPageKey() })
                            : null,
                        h(VueFlow, {
                            id: FLOW_ID,
                            nodes: nodes.value,
                            edges: styledEdges.value,
                            nodeTypes: nodeTypes.value,
                            edgeTypes: houdiniEdgeTypes,
                            // nodes-66 PM 七次驳回: 应用态禁 fitViewOnInit —— 重载恢复应用态时；fitView 等节点载入后才跑, 时序竞态会覆盖 Chrome 的 1200ms 归位；(真机实测 zoom 0.39/2.17 缩略图, 瓦片 screenX 换算全失真)；应用态视口恒 {0,0,1} (Chrome normalizeAppViewport 负责)
                            // F03: 盘上存过视口（ui.canvasViewport）时不让 fitViewOnInit 抢回全览，否则缩放重载后必被覆盖
                            fitViewOnInit: !appCanvasActive.value && !ui.canvasViewport,
                            minZoom: 0.2,          // C3: 对齐原版缩放范围
                            maxZoom: 2.5,
                            snapToGrid: settings.value.snapToGrid !== false,
                            snapGrid: [20, 20],
                            // Houdini 连线只看端口方向：输出(底) → 输入(顶)。vue-flow 默认 connectionMode 是 loose，
                            // 会把「拖到下方节点」吸到最近的一颗把手（可能又是输出口）→ 建出反向/同向的怪边（用户报「只能连到下方节点的输出，连不上输入」）。
                            // strict 后：从输出起手只能落输入，从输入起手也只能落输出（方向由 vue-flow 归一）。
                            connectionMode: 'strict',
                            isValidConnection: alphaIsValidConnection,
                            // 连线线型：几何**只能是** 端口 →[90°圆弧 R]→ 长直线 →[90°圆弧 R]→ 端口 —— 要的是「圆角 + 直线」，不是连续曲率曲线；实现见 ./houdini-edge.ts（自实现 **2 拐角**版本；vue-flow 的 smoothstep 在两端 y 相近时会产生 4 个拐角，与 Houdini；不符，故不直接用）。cornerRadius **不许改小**：拐角是半径 20.5px 的精确 90° 圆弧，8px 视觉上「拐得不够」；端口处**无直线；导引段**（offset = 0，圆弧切点就是端口与水平段的起点），竖直落差恰好 = R，中间线 y = (p0.y + p3.y)/2、中间段是纯直线；⚠️ 勿回退为贝塞尔/连续曲率：BezierEdge 控制点 = 0.5 × 两点距离、随距离变化 ⇒ 相邻节点弯得陡、跨节点弯得缓，整条线处处；在弯（「曲率不一致」那种画法用户已明确否定）。⚠️ 线型参数**全部收敛在边实现内部**：此处不传 pathOptions，半径；导引段 / 退化阈值都是 houdini-edge.ts 里的**全局常量**，对每一条边、每一个节点一视同仁，不随节点类型或距离做每处配置
                            defaultEdgeOptions: {
                                type: 'houdini',
                                style: {
                                    stroke: 'var(--an-text-faint)',
                                    strokeWidth: EDGE.WIDTH,
                                    strokeLinecap: 'round',
                                    strokeLinejoin: 'round',
                                },
                            },
                            // 拖拽连线预览走 connection-line 插槽（HoudiniConnectionLine），与边同一套 getHoudiniPath 几何；
                            // Vue Flow 不认 'houdini' 线型名，传 connectionLineType 会落到 else 分支画直线。
                            // E3 → : 框选改到**左键直接拖**（用户报「框选多个节点的功能也缺少」），分工取 ComfyUI 原样：左键拖空白 = 框选，中/右键拖空白 = 平移，滚轮 = 缩放；⚠ 这两个参数是一对，**panOnDrag 里绝不能再留 0** —— vue-flow 的 d3Zoom.filter 有一条「让位给选框」的判据：shouldSelectOnDrag && panOnDrag.includes(0) && eventButton === 0 → return false；而 **WheelEvent 继承 MouseEvent，它的 button 就是 0** ⇒ 上一版 [0,1,2] + selectionKeyCode:true 的实测后果是**滚轮缩放整条；被这条挡死**（用户 2026-10-02 报的那条「滚轮缩放全部失效」就是这个因，不是超时/设置）。取 [1,2] 之后这条判据不再命中，滚轮走；d3 的 zoom 分支；左键平移则确实没有了 —— 那是 vue-flow 的硬约束（同一个键不能既是平移又是选框），平移改由中/右键承担，右键点击；不拖动仍然弹空白菜单（isRightClickPan 认 [1,2] 含 2）。左键拖**节点**仍然是移动节点：那条走节点自己的指针处理，不经过这个 filter；空格+左键平移在这版本里也不成立（同一条 !includes(eventButton) && mousedown 挡掉）—— 上一版注释里那句是我说错的，就地订正而不是留着骗下一个人；应用形态（使用中 / 编辑·应用）panOnDrag=false 且 elementsSelectable=false ⇒ 既不平移也不框选，视口整体锁定的既有口径一字未动；(nodes-66 复验 P1-2/P1-4 + PM 四次驳回: 使用中锁定画布 —— 禁平移/禁滚轮缩放/禁双击缩放; 布局调整只经分割条/tab 拖拽 AppLayoutChrome)
                            panOnDrag: appCanvasLocked.value ? false : [1, 2],
                            zoomOnScroll: !appCanvasLocked.value,
                            zoomOnDoubleClick: !appCanvasLocked.value,
                            // Houdini 21 框选由本仓 BoxPickHandler 状态机全权接管（capture pointerdown，
                            // 见 composable-use-drag-and-keys.ts）：关掉 vue-flow 默认蓝虚线选框，
                            // 才能做到 GraphPickFill 双层浅灰实线 + 拖中预选 + Shift/Ctrl/Shift+Ctrl +
                            // S 锁框 + Y/J/A 状态互斥。panOnDrag 仍保持 [1,2] 以免滚轮缩放被 d3 filter 挡死。
                            selectionKeyCode: null,
                            selectionMode: 'partial',      // 节点部分在框内即选中
                            multiSelectionKeyCode: 'Shift',  // Shift+点击 = 加选；Ctrl+点击 = 减选（由本仓状态机接管）
                            // E3: 滚轮行为 (PM §2.2) — 默认 'pan' (滚轮平移, Ctrl+滚轮缩放), 可在设置中切换；nodes-66 复验: 使用中滚轮/触控缩放平移全禁
                            panOnScroll: !appCanvasLocked.value && settings.value.wheelBehavior !== 'zoom',
                            zoomActivationKeyCode: appCanvasLocked.value ? null : (settings.value.wheelBehavior === 'zoom' ? null : 'Control'),  // vue-flow 新版仅接受 string|null
                            deleteKeyCode: null,          // 禁用 vue-flow 默认 Delete (我们自定义处理)
                            // 连线断开: 允许拖拽端点重连 + 点击选中后 Delete 删除
                            edgesUpdatable: !appCanvasActive.value,
                            edgeUpdaterRadius: 12,        // 端点拖拽响应半径 (光标靠近端点 12px 即可拖)
                            elementsSelectable: !appCanvasActive.value,
                            // nodes-66 PM 四次驳回 (2026-09-19): 应用形态（含编辑·应用）禁拖/禁连 ——；布局调整规范化走 AppLayoutChrome 分割条/tab 拖拽只写 appLayout；节点几何真源绝不被应用态拖拽污染。编排态才解锁自由调整
                            nodesDraggable: !appCanvasActive.value,
                            nodesConnectable: !appCanvasActive.value,
                            // nodes-66 PM 三次驳回 P0-1 (2026-09-18): 使用态节点内容交互失效根修；真机取证 (CDP): 使用态 elementsSelectable:false + nodesDraggable:false →；vue-flow NodeWrapper hasPointerEvents(=selectable||draggable||nodeClick 监听) = false；→ 节点壳内联 pointer-events:none 整链继承 → 聊天输入/发送/会话列表按钮全死；挂 no-op nodeClick 监听 → hasPointerEvents 恒 true → 节点壳 pe:all 恢复内容交互；几何锁仍由 nodesDraggable/nodesConnectable/panOnDrag/zoom 闸门承担 (不改锁定语义)；使用态点击节点: elementsSelectable=false 不产生选中, no-op 无副作用；现在它多担一件事：点了节点，选区就是节点 ⇒ 组的选区必须一起清掉；否则顶部菜单会继续指向上一块框（那是一条没人选着而界面还在说的选区）
                            onNodeClick: () => { clearGroupSelection(); },
                            // 框选 / 点选造成的选区变化同样让位给节点；v27.3 选中镜像（2026-10-30 浏览器实测坐实的冻结根因）：`update:nodes` 事件在「纯选中切换」时并不发 —— 冷选中恰好；伴随 dimensions 上报才捎带一道，所以「刷新后点一颗」一直是好的；而「已选中 A → 点 B」没有事件 ⇒ nodes[].selected 不更新 ⇒；NodeTitleBar 的 menuBox（依赖 selected）不重算 ⇒ 浮窗整层；冻结在 A 的几何上（实测：切卡后 discD/gap 全是上一选区旧值）；⚠ 本版 @vue-flow/core 的 hooks 表里**没有 selectionChange；（dist 的 createHooks 全表实测无此钩子）——先前挂的；onSelectionChange 是死接线，从未触发过。选中变化以；{ type:'selection', id, selected } 的 GraphChange 流进；nodesChange（addSelectedNodes / elementSelectionHandler 都；trigger 它，框选/点选/去选全走这条路）；这里过滤 selection 类 change，把选中身份显式写回 nodes.value；的节点对象（ref 深层 reactive，写入即触发 menuBox 重算）；并 bump selectionRev 强制浮窗重渲染（几何从 DOM 实时读；跑一次就对）。幂等镜像：值来自 vue-flow 自己的选区事件；写回不产生语义分叉
                            onNodesChange: (changes) => {
                                const sel = (changes || []).filter((c) => c.type === 'selection');
                                if (!sel.length) return;
                                for (const c of sel) {
                                    const n = (nodes.value as any[]).find((x) => x.id === c.id);
                                    if (n && !!n.selected !== !!c.selected) n.selected = !!c.selected;
                                }
                                if (sel.some((c) => c.selected)) clearGroupSelection();
                                // v27.3：无论镜像写没写出变化，选区身份已变 —— 必 bump（见上方 selectionRev 注）
                                selectionRev.value++;
                            },
                            onConnect: onConnect,
                            onConnectStart: () => { wiring.value = true },
                            onConnectEnd: () => { wiring.value = false },
                            onNodeDragStop: onNodeDragStop,
                            onNodeContextMenu: onNodeContextMenu,
                            onEdgeContextMenu: onEdgeContextMenu,
                            onPaneContextMenu: onPaneContextMenu,
                            onPaneClick: onPaneClick,           // C4: 双击画布空白放大 1.5×
                            'onUpdate:nodes': onUpdateNodes,
                            'onUpdate:edges': onUpdateEdges,
                            onViewportChange: (vp) => { flowViewport.value = { x: vp.x, y: vp.y, zoom: vp.zoom }; ui.setCanvasViewport(flowViewport.value); },
                            style: 'width:100%;height:100%',
                        }, {
                            default: () => [
                                // 点阵住画布坐标系：间距/点径/原点由 viewport 换算（判据一处 flowGridStyle）；不然缩放平移时它一动不动 —— 他实拍的那句「跟壁纸一样」就是这一条
                                settings.value.showGrid !== false
                                    ? h('div', { class: 'alpha-flow-grid', style: flowGridStyle(flowViewport.value) })
                                    : null,
                                h(GroupLayer, {
                                    groups: groups.value,
                                    nodes: nodes.value,
                                    viewport: flowViewport.value,
                                    // 选中的是这一块框自己（不是框里每颗节点）⇒ 只交一个 id 下去
                                    selectedGroupId: selectedGroupId.value,
                                    // 使用中/应用形态：组框只读。同一枚现成判据（:359），不另立口径 ——；那三条 vue-flow 开关（可拖/可选/可连）关不掉组框自己的三枚入口；（mousedown 选中+整组搬走、双击改名、右键菜单）与尺寸把手；于是「运行中把一整组连人带框拖走」以前是从这里滑出去的
                                    interactive: !appCanvasActive.value,
                                    onSelectGroup: onSelectGroup,
                                    onMoveNodes: onMoveNodesInGroup,
                                    onUpdateGroup: onGroupBoundsUpdate,
                                    onRenameGroup: onRenameGroup,
                                    onRecolorGroup: onRecolorGroup,
                                    onUngroup: onUngroup,
                                    // 「整组忽略 / 整组运行」：两颗钮只报意图与**算好的方向**；写一律走节点那一个产新数组引用的写口、跑一律走那一个运行口 ——；组自己开第二条路就是「同一件事两种结果」（同一条判据）
                                    onToggleGroupBypass: (_gid, ids, next) => onToggleBypass(ids, next),
                                    onRunGroup: (_gid, ids) => onRun({ targetIds: ids }),
                                    // 折叠：写口照旧只有 ui.updateGroup 那一个（矩形与成员一个字都不动）；可见性由上面那条 watch 现推 —— 组自己开第二条写路就是第二种结果
                                    onToggleGroupCollapse: (gid, next) => ui.updateGroup(gid, { collapsed: next }),
                                }),
                                // C3 注释层：世界坐标便签卡片（与 GroupLayer 同一套 viewport 变换）
                                h(CommentLayer, {
                                    comments: comments.value,
                                    viewport: flowViewport.value,
                                    interactive: !appCanvasActive.value,
                                    onMoveComment: (id: string, x: number, y: number) => ui.updateComment(id, { x, y }),
                                    onResizeComment: (id: string, width: number, height: number) => ui.updateComment(id, { width, height }),
                                    onEditComment: (id: string, text: string) => ui.updateComment(id, { text }),
                                    onRemoveComment: (id: string) => ui.removeComment(id),
                                    onUpdateComment: (id: string, patch: Record<string, unknown>) => ui.updateComment(id, patch),
                                }),
                            ],
                            'connection-line': (p) => h(HoudiniConnectionLine, p),
                        }),
                        // aziya 空壳裁定: 画布空态引导卡片 ("画布空白"/打开节点库/套用模板按钮) 整体移除；空白工作流 = 纯空白画布, 不显示任何引导内容
                        nodes.value.length === 0 ? null : null,
                        // S4: 浮动状态提示 (从顶部 header 移到底部居中, 不占用工具栏空间)
                        statusMsg.value ? h('div', {
                            class: 'alpha-status-toast alpha-status-toast--' + statusKind.value,
                            style: 'position:absolute;bottom:16px;left:50%;transform:translateX(-50%);zIndex:200;pointerEvents:none;',
                        }, statusMsg.value) : null,
                        // 节点名行内改名输入框（fixed 锚定在名字矩形上；单击名字触发）
                        inlineRename.value ? h('input', {
                            class: 'alpha-node__inline-rename-input',
                            value: inlineRename.value.draft,
                            'aria-label': '节点名称',
                            style: {
                                position: 'fixed',
                                left: inlineRename.value.left + 'px',
                                top: inlineRename.value.top + 'px',
                                width: inlineRename.value.width + 'px',
                                height: inlineRename.value.height + 'px',
                                zIndex: 10060,
                            },
                            onInput: (e: Event) => { if (inlineRename.value) inlineRename.value.draft = (e.target as HTMLInputElement).value; },
                            onKeydown: (e: KeyboardEvent) => {
                                if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); commitInlineRename(); }
                                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelInlineRename(); }
                            },
                            onBlur: commitInlineRename,
                            onClick: (e: Event) => e.stopPropagation(),
                            onDblclick: (e: Event) => e.stopPropagation(),
                            onMousedown: (e: Event) => e.stopPropagation(),
                            onPointerdown: (e: Event) => e.stopPropagation(),
                        }) : null,
                        // S1: 右键菜单浮层
                        contextMenu.value ? h('div', {
                            class: 'alpha-context-menu',
                            'data-overlay': 'canvas-context',
                            style: {
                                position: 'fixed',
                                left: contextMenu.value.x + 'px',
                                top: contextMenu.value.y + 'px',
                            },
                            onClick: (e) => e.stopPropagation(),
                            onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
                        }, renderMenuItems(contextMenu.value.items, closeContextMenu)) : null,
                        connectorMenu.value ? h('div', {
                            class: 'alpha-connector-menu',
                            'data-overlay': 'connector-menu',
                            style: 'position:fixed;left:' + connectorMenu.value.x + 'px;top:' + connectorMenu.value.y + 'px;z-index:var(--an-z-popover, 10050);background:var(--an-panel,#1e1e22);border:1px solid var(--an-border,#3a3a40);border-radius:4px;padding:4px;min-width:140px;font-size:12px;',
                            onClick: (e: MouseEvent) => e.stopPropagation(),
                        }, [
                            h('div', { style: 'opacity:.7;padding:2px 4px;' }, connectorMenu.value.title + ' 端口'),
                            ...(connectorMenu.value.ports.length
                                ? connectorMenu.value.ports.map((p: any) => h('button', {
                                    class: 'alpha-connector-menu__item',
                                    style: 'display:block;width:100%;text-align:left;padding:3px 6px;background:transparent;border:0;color:inherit;cursor:pointer;',
                                    onClick: (e: MouseEvent) => { e.stopPropagation(); pickConnectorPort(p) },
                                }, (p.dir === 'out' ? '输出 ' : '输入 ') + p.label))
                                : [h('div', { style: 'opacity:.6;padding:2px 4px;' }, '这个节点没有可列出的端口')]),
                            h('button', {
                                class: 'alpha-connector-menu__close',
                                style: 'display:block;width:100%;text-align:left;padding:3px 6px;background:transparent;border:0;color:inherit;opacity:.7;cursor:pointer;',
                                onClick: (e: MouseEvent) => { e.stopPropagation(); onConnectorMenuClose() },
                            }, '关闭'),
                        ]) : null,
                        // Tab 节点菜单浮层（Houdini Tab menu）：搜索面板就地建节点，锚点 = 按 Tab 那刻的鼠标
                        h(NodeTabMenu, {
                            open: tabMenuOpen.value,
                            nodeDefs: nodeDefs.value,
                            byCategory: byCategory.value,
                            blueprintDefs: tabMenuBlueprintDefs.value,
                            anchor: pointerAnchor,
                            onPick: onTabMenuPick,
                            onClose: closeTabMenu,
                        }),
                        h(NodePalettes, {
                            selectedId: String(((nodes.value as any[]).find((n: any) => n.selected) || {}).id || ''),
                            onSetShape: onPaletteSetShape,
                            onSetColor: onPaletteSetColor,
                            onClose: closePalettes,
                        }),
                        h(FindDialog, {
                            open: findOpen.value,
                            nodes: nodes.value,
                            initialText: findInitialText.value,
                            stepSignal: findStepSignal.value,
                            onPick: (id: string) => { selectAndRevealNode(id) },
                            onBulkRename: onFindBulkRename,
                            onClose: () => { findOpen.value = false },
                        }),
                        h(QuickNavigate, {
                            open: quickNavOpen.value,
                            nodes: nodes.value,
                            onPick: (id: string) => { quickNavOpen.value = false; selectAndRevealNode(id) },
                            onClose: () => { quickNavOpen.value = false },
                        }),
                        // S4: 节点上方悬浮操作菜单 (选中单节点时显示)；⚠ 独立页打开时**整块不画**：扇形是「对画布上这颗节点」的浮窗；页已经把它的内容接管了。之前照画的结果是扇形（z 10001）压在；页（z 9000）正中间 —— 底下的节点被页盖住，扇形却飘在页上
                        nodePageNode.value ? null : h(NodeTitleBar, {
                            nodes: nodes.value,
                            nodeDefs: nodeDefs.value,
                            viewport: flowViewport.value,
                            // Houdini Show Ring 档位 + 阈值（设置页 → 画布 → 浮窗；缺省 always 保持现网行为）
                            ringShow: settings.value.ringShow || 'always',
                            ringShowBelow: settings.value.ringShowBelow ?? 1,
                            // v27.3 选中身份版本号：读 .value 注册进本渲染的依赖 —— bump 即重渲染；浮窗的 menuBox 顶部也读它（选中一变 ⇒ 盒与几何整体重算）
                            selectionRev: selectionRev.value,
                            // 组也是一种选区：把「此刻被选中的那块框」交给同一个浮窗菜单；而不是让它去把框里的节点标成选中（用户 2026-10-02 的纠正）
                            group: selectedGroup.value,
                            onRenameGroup: onRenameGroup,
                            onRecolorGroup: onRecolorGroup,
                            onUngroup: onUngroup,
                            // v11：扇形五个槽（忽略 / 子图 / 独立页 / 重置 / 调色）。折叠、删除、；存为蓝图、单独输出、改名、克隆**不从扇形发** —— 克隆 2026-10-30 被；用户令换成忽略（45°）；克隆仍走右键菜单与 Ctrl+D，这里不再递监听
                            onSetNodeColor: onSetNodeColor,
                            onSetNodeBg: onSetNodeBgColor,
                            onResetNode: onResetNode,
                            // 扇形 270° 二层「打开独立页」（用户 2026-10-29 第 4 条）
                            onOpenNodePage: onOpenNodePage,
                            // 扇形 45°「转换为实例子图」（2026-10-30）：与右键菜单同一条路
                            onConvertInstance: (id) => { if (id) onCreateInstanceContainer(id); },
                            // 扇形 45°「忽略节点」（2026-10-30 用户令顶替克隆）：唯一写口仍是；useNodeOperations.onToggleBypass（产出新数组引用 ⇒ 已忽略虚线才刷新）；方向由扇形那侧 batchNext 算好显式传入，两边不说两种话
                            onToggleBypass: (ids, state) => { if (Array.isArray(ids) && ids.length) onToggleBypass(ids, state); },
                        }),

                        // 节点独立页：内容单独成页，不跟节点一起原地展开/收起；2026-11-29 用户令「一个东西不许做三遍」：壳收进 node-page-panel.ts；（标题头 + 总线排 + NodeContent 正文），浮窗/应用面板(DockNodePanel)；引用同一件 —— 页眉文案、总线判据、正文渲染都只有这一份；总线排的门不变：应用/使用中不给三条写口（2026-11-03 用户令）；PortBusPanel 自己「没写口就整块不摆」
                        nodePageNode.value ? h(NodePagePanel, {
                            node: nodePageNode.value,
                            errorInfo: nodePageErrorInfo.value,
                            nodeDefs: nodeDefs.value,
                            nodes: nodes.value,
                            edges: edges.value,
                            ...(appCanvasActive.value ? {} : {
                                connectPort: onConnect,
                                canConnectPort: alphaIsValidConnection,
                                canConnectPortSilent: alphaIsValidConnectionSilent,
                                disconnectPort: disconnectPortAt,
                            }),
                        }) : null,

                        // Houdini 视觉风格小地图：180 宽 = 顶条 + 地图(180×120) + 底条；板靠 1px 亮板缘立起来、无投影、极小圆角；视口框为主色细线 + 主色淡染；交互与五项开关保持原样。设置弹层住在卡片**外面**（卡片 overflow:hidden，住里面会被裁掉）
                        (minimapSettingsOpen.value && minimapVisible.value && ui.mode !== 'use' && nodes.value.length > 0) ? h('div', {
                            class: 'alpha-minimap__settings',
                            style: 'position:absolute;right:12px;bottom:190px;zIndex:51;display:flex;flex-direction:column;gap:6px;padding:8px 10px;background:var(--an-card);border:' + HOUDINI_MINIMAP_STYLE.panel.border + ';border-radius:' + HOUDINI_MINIMAP_STYLE.panel.borderRadius + ';box-shadow:none;',
                            onClick: (e) => e.stopPropagation(),
                            onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
                        }, [
                            h('div', { style: 'font:var(--an-font-caption);color:var(--an-muted-foreground, #8e8e93);user-select:none;' }, '小地图显示'),
                            ...[
                                ['nodeColors', '节点类型色'],
                                ['showConnections', '显示连线'],
                                ['showGroups', '显示分组'],
                                ['renderBypass', '绕过状态'],
                                ['renderError', '错误状态'],
                            ].map(([key, label]) => h('div', {
                                key,
                                style: 'display:flex;align-items:center;gap:8px;',
                            }, [
                                h(MinimapToggle, {
                                    modelValue: minimapOptions.value[key] ? 'true' : 'false',
                                    'onUpdate:modelValue': () => toggleMinimapOption(key),
                                }),
                                h('span', { style: 'font:var(--an-font-body);color:var(--an-card-foreground, #f5f5f7);user-select:none;' }, label),
                            ])),
                        ]) : null,
                        (minimapVisible.value && ui.mode !== 'use' && nodes.value.length > 0) ? h('div', {
                            class: 'alpha-minimap',
                            style: {
                                position: 'absolute',
                                right: '12px',
                                bottom: '12px',
                                zIndex: 50,
                                pointerEvents: 'auto',
                                ...HOUDINI_MINIMAP_STYLE.panel,
                                overflow: 'hidden',
                                display: 'flex',
                                flexDirection: 'column',
                                width: MINIMAP_W + 'px',
                            },
                            onClick: (e) => e.stopPropagation(),
                            onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
                        }, [
                            // 顶条 —— Houdini pane 语言：单色图标、暗一档标签、细分割线，去掉彩色 logo 描边
                            h('div', {
                                class: 'alpha-minimap__header',
                                style: 'display:flex;align-items:center;gap:6px;padding:4px 8px;border-bottom:' + HOUDINI_MINIMAP_STYLE.divider + ';',
                            }, [
                                h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, style: 'color:var(--an-muted-foreground);flex-shrink:0;' }, [
                                    h('path', { d: 'M1 4l4-2 4 2 4-2 2 1v10l-2 1-4-2-4 2-4-2V4z' }),
                                    h('path', { d: 'M5 2v10M9 4v10' }),
                                ]),
                                h('span', { style: 'flex:1;font-size:var(--an-text-xs);line-height:1;color:var(--an-muted-foreground);user-select:none;' }, '小地图'),
                                // 齿轮 = 五项显示开关的弹层入口
                                h('button', {
                                    title: '小地图显示设置',
                                    'aria-label': '小地图显示设置',
                                    'aria-expanded': minimapSettingsOpen.value ? 'true' : 'false',
                                    style: 'display:flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;border-radius:var(--an-radius-2xs);background:transparent;color:' + (minimapSettingsOpen.value ? 'var(--an-primary)' : 'var(--an-muted-foreground)') + ';cursor:pointer;',
                                    onClick: (e) => { e.stopPropagation(); toggleMinimapSettings(); },
                                }, [h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }, [
                                    h('circle', { cx: 8, cy: 8, r: 2.5 }),
                                    h('path', { d: 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4' }),
                                ])]),
                                h('button', {
                                    title: '最小化',
                                    style: 'display:flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;border-radius:var(--an-radius-2xs);background:transparent;color:var(--an-muted-foreground);cursor:pointer;',
                                    onClick: (e) => { e.stopPropagation(); minimapCollapse(); },
                                }, [h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 2 }, [h('path', { d: 'M4 8h8' })])]),
                            ]),
                            // 地图 SVG (含 flash 覆盖层)
                            h('div', { style: 'position:relative;width:' + MINIMAP_W + 'px;height:' + MINIMAP_H + 'px;' }, [
                                (() => {
                                    const t = minimapTransform.value;
                                    // ComfyUI MinimapDataSource 用 layout map 一次建索引；旧版每条连线；nodes.find 两遍 = O(E×N)，几百节点时小地图一帧就是几万次比较
                                    const byId = new Map(nodes.value.map(n => [n.id, n]));
                                    return h('svg', {
                                        width: MINIMAP_W,
                                        height: MINIMAP_H,
                                        style: 'display:block;cursor:' + (minimapDragging.value ? 'grabbing' : 'grab') + ';touch-action:none;',
                                        // ComfyUI useMinimapInteraction：按住拖拽连续平移 + 指针捕获；滚轮以指针处世界坐标为锚缩放。单击跳转由 pointerdown 一并承担
                                        onPointerdown: onMinimapPointerDown,
                                        onPointermove: onMinimapPointerMove,
                                        onPointerup: onMinimapPointerUp,
                                        onPointercancel: onMinimapPointerCancel,
                                        onDblclick: onMinimapDblClick,
                                        onWheel: onMinimapWheel,
                                    }, [
                                        // 节点与连线整体 transform (背景由容器 div 提供, 不再画 rect)
                                        h('g', {
                                            transform: `translate(${t.offsetX.toFixed(2)}, ${t.offsetY.toFixed(2)}) scale(${t.scale.toFixed(4)})`,
                                        }, [
                                            // 分组背板（ComfyUI 绘制顺序 groups → links → nodes；showGroups 开关真生效）
                                            minimapOptions.value.showGroups ? (groups.value || []).map(g => h('rect', {
                                                key: 'mm-g-' + g.id,
                                                x: g.x, y: g.y,
                                                width: Math.max(2, g.width || 0),
                                                height: Math.max(2, g.height || 0),
                                                fill: minimapOptions.value.nodeColors && g.color ? g.color : 'var(--an-primary, #2d9089)',
                                                'fill-opacity': 0.16,
                                                stroke: g.color || 'var(--an-primary, #2d9089)',
                                                'stroke-opacity': 0.45,
                                                'stroke-width': 1 / Math.max(t.scale, 0.001),
                                                rx: 4 / Math.max(t.scale, 0.001),
                                            })) : null,
                                            // 连接线 (ui-50: 主色调 tint)
                                            minimapOptions.value.showConnections ? edges.value.map(e => {
                                                const src = byId.get(e.source);
                                                const tgt = byId.get(e.target);
                                                if (!src || !tgt) return null;
                                                const x1 = (src.position?.x || 0) + (src.dimensions?.width || src.width || 200) / 2;
                                                const y1 = (src.position?.y || 0) + (src.dimensions?.height || src.height || 80) / 2;
                                                const x2 = (tgt.position?.x || 0) + (tgt.dimensions?.width || tgt.width || 200) / 2;
                                                const y2 = (tgt.position?.y || 0) + (tgt.dimensions?.height || tgt.height || 80) / 2;
                                                return h('line', {
                                                    key: e.id,
                                                    x1, y1, x2, y2,
                                                    stroke: HOUDINI_MINIMAP_STYLE.wire.stroke,
                                                    'stroke-opacity': HOUDINI_MINIMAP_STYLE.wire.strokeOpacity,
                                                    'stroke-width': 1 / Math.max(t.scale, 0.001),
                                                });
                                            }) : null,
                                            // 节点 rect 列表 —— 着色走 minimapNodePaint（ComfyUI 同款优先级：bypass 紫 > 类型色 > 主色；描边 error 红 > running 主色 > finished 绿 > 选中提亮）；⚠️ SVG 属性必须用 kebab-case（'fill-opacity'/'stroke-width'）；Vue h() 只对 SVG 认识 kebab-case；camelCase（fillOpacity/strokeWidth）；会被当普通 DOM prop 静默丢弃 → 描边/缩略图填满不透明 → 小地图糊成一坨色块；（此前的「小地图重叠/纯色块/无连线」根因即此，非布局算法问题）
                                            ...nodes.value.map(n => {
                                                const x = n.position?.x || 0;
                                                const y = n.position?.y || 0;
                                                const w = n.dimensions?.width || n.width || 200;
                                                const nh = n.dimensions?.height || n.height || 80;
                                                const st = nodeStatus.value?.[n.id];
                                                const paint = minimapNodePaint({
                                                    bypass: !!n.data?.bypass,
                                                    selected: !!n.selected,
                                                    running: st === 'running',
                                                    finished: st === 'done',
                                                    error: st === 'error' || !!nodeErrorText.value?.[n.id],
                                                    typeColor: n.data?.color || nodeDefs.value?.[n.type]?.color || null,
                                                }, minimapOptions.value);
                                                return h('rect', {
                                                    key: n.id,
                                                    x,
                                                    y,
                                                    width: Math.max(2, w),
                                                    height: Math.max(2, nh),
                                                    fill: paint.fill,
                                                    'fill-opacity': paint.fillOpacity,
                                                    stroke: paint.stroke,
                                                    'stroke-opacity': paint.strokeOpacity,
                                                    'stroke-width': (n.selected ? 1.5 : 1) / Math.max(t.scale, 0.001),
                                                    rx: 2 / Math.max(t.scale, 0.001),
                                                });
                                            }),
                                        ]),
                                        // 视口框 —— Houdini GraphOverview：单色细描边 + 主色淡染，无四角把手；最小 6×6 钳制保可见
                                        minimapViewportDraw.value ? h('rect', {
                                            x: minimapViewportDraw.value.x,
                                            y: minimapViewportDraw.value.y,
                                            width: Math.max(1, minimapViewportDraw.value.w),
                                            height: Math.max(1, minimapViewportDraw.value.h),
                                            fill: HOUDINI_MINIMAP_STYLE.viewport.fill,
                                            stroke: HOUDINI_MINIMAP_STYLE.viewport.stroke,
                                            'stroke-width': HOUDINI_MINIMAP_STYLE.viewport.strokeWidth,
                                            rx: 1,
                                            style: 'will-change: transform;',
                                        }) : null,
                                    ]);
                                })(),
                                // 点击瞬态高亮覆盖层 (ui-50 点击反馈, 主色 tint)
                                minimapFlash.value ? h('div', {
                                    style: 'position:absolute;inset:0;background:var(--an-primary-tint);pointer-events:none;transition:opacity 0.18s ease;',
                                }) : null,
                            ]),
                            // 底条 —— Houdini pane 语言：细分割线 + 单色缩放读数与图标按钮
                            h('div', {
                                class: 'alpha-minimap__toolbar',
                                style: 'display:flex;align-items:center;gap:2px;padding:3px 6px;border-top:' + HOUDINI_MINIMAP_STYLE.divider + ';',
                            }, [
                                h('span', { style: 'flex:1;font-size:var(--an-text-xs);line-height:1;color:var(--an-muted-foreground);font-variant-numeric:tabular-nums;user-select:none;' }, minimapZoomPct.value),
                                ...[
                                    { title: '缩小', d: 'M2 7h10', onClick: onMinimapZoomOut },
                                    { title: '放大', d: 'M7 2v10M2 7h10', onClick: onMinimapZoomIn },
                                    { title: '适配画布', d: 'M2 4V2h2M10 2h2v2M12 10v2h-2M4 12H2v-2M4 4l6 6M10 4L4 10', onClick: onMinimapFitView, wide: true },
                                ].map((b) => h('button', {
                                    key: b.title,
                                    title: b.title,
                                    style: 'display:flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:none;border-radius:var(--an-radius-2xs);background:transparent;color:var(--an-muted-foreground);cursor:pointer;',
                                    onClick: (e) => { e.stopPropagation(); b.onClick(); },
                                }, [h('svg', { width: 12, height: 12, viewBox: '0 0 14 14', fill: 'none', stroke: 'currentColor', 'stroke-width': b.wide ? 1.5 : 2 }, [h('path', { d: b.d })])])),
                            ]),
                        ]) : null,
                        // 最小化态 28×28 仅图标按钮 —— Houdini 板缘 + 单色图标
                        (!minimapVisible.value && nodes.value.length > 0) ? h('button', {
                            class: 'alpha-minimap__mini',
                            title: '展开小地图',
                            style: 'position:absolute;right:12px;bottom:12px;zIndex:50;display:flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:' + HOUDINI_MINIMAP_STYLE.panel.border + ';border-radius:' + HOUDINI_MINIMAP_STYLE.panel.borderRadius + ';background:var(--an-card);color:var(--an-muted-foreground);cursor:pointer;',
                            onClick: (e) => { e.stopPropagation(); minimapExpand(); },
                            onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
                        }, [h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }, [
                            h('path', { d: 'M1 4l4-2 4 2 4-2 2 1v10l-2 1-4-2-4 2-4-2V4z' }),
                            h('path', { d: 'M5 2v10M9 4v10' }),
                        ])]) : null,
                    ]),
                ]),

                // 右侧: 属性面板 (Batch P - P6, 对齐原版 RightSidePanel)；nodes-66 复验 (PM 驳回修复): 应用形态 (含编辑·应用) 收起 ——；属性面板挤掉 320px 画布宽, 编辑·应用铺满写回会污染使用态布局
                (showRightPanel.value && !appCanvasActive.value)
                    ? h(RightSidePanel, {
                        nodes: nodes.value,
                        nodeDefs: nodeDefs.value,
                        // 蓝图自有属性：外层选中 HDA / 内层无选中时显示该 HDA 的外观预览 + 参数/信息/设置
                        blueprintSelf: blueprintSelf.value,
                        appPreview: blueprintSelf.value?.appPreview ?? modulePreview.value,
                        renderAppBlock: (_block: { type?: string }, p: Record<string, unknown>) =>
                            h(NodeContent, { node: p.node as any, preview: true }),
                        onUpdateNodeTitle: (id: string, t: string) => {
                            // 手输的名字撞了会被让位（判据在 useNodeOperations 那一条口里）；落下来的那串与人打的那串不一样时**必须当场说**——"我写的是这个而它显示另一个"；是这一族里最难查的一种假读数
                            const done = onUpdateNodeTitle(id, t);
                            if (t && done && done !== t) setStatus('「' + t + '」图上已经有了，落成「' + done + '」', 'warn');
                            return done;
                        },
                        onUpdateWidget: onUpdateWidget,
                        // M4-b：资产变体套用走同一条 patchNodeData 写通道
                        onApplyVariant: onApplyAssetVariant,
                        onUpdateNodeStyle: onUpdateNodeStyle,
                        // 齿轮菜单：参数界面备用参数 / 删除脚本 -> data.spareParams / data.deleteScript
                        onUpdateNodeMeta: onUpdateNodeMeta,

                        // 2026-10-16 属性栏 ComfyUI 化: 设置页两枚真写口 —— 颜色/忽略都走；useNodeOperations 既有实现（与节点浮窗同一落点，不新开写路径）
                        onUpdateNodeColor: onSetNodeColor,
                        // 双层颜色菜单第二排（2026-10-29 用户裁定）：属性栏「节点整体颜色」；→ data.bgColor，与画布浮窗那颗「节点」排同一落点（onSetNodeBgColor）
                        onUpdateNodeBg: onSetNodeBgColor,
                        // 属性栏形状面板（Houdini 图3）：→ data.shape，与浮窗设色同一条新引用写口（onSetNodeShape）
                        onUpdateNodeShape: onSetNodeShape,
                        onToggleNodeBypass: onToggleBypass,
                        // 头部那颗 × 的落点：与左栏收起同一语义（顶栏开关之外的第二个出口）
                        onClose: () => { showRightPanel.value = false; },
                        // ⑤ 二级扇形的三条口子全部**接画布现成的那一条**：起线走 onConnect、；能不能起走 alphaIsValidConnection（与拖拽同一把闸）、断开走 disconnectPortAt；（与右键菜单同一把 pushHistory + 同一个接口段特例）；面板里不拼边、不复判规则 —— 两份判据一漂，用户看到的就是；「面板说能连、拖上去没反应」，而没人说得清是哪一份错；⚠ 名字不带 `on` 前缀：h() 里 `onXxx` 会被当成**事件监听**落进 attrs；声明成 prop 也取不到（面板那侧 props.connectPort 恒 undefined ⇒ 这排点不摆）
                        connectPort: onConnect,
                        canConnectPort: alphaIsValidConnection,
                        canConnectPortSilent: alphaIsValidConnectionSilent,
                        disconnectPort: disconnectPortAt,
                    })
                    : null,
                // HDA 1:1 · Type Properties 窗口（右键实例打开；Apply/Accept 落库）
                (typePropsTarget.value && typePropsDef.value)
                    ? h(BlueprintTypeProperties, {
                        open: true,
                        definition: typePropsDef.value,
                        onApply: (d: any) => { void applyTypePropertiesDef(d); },
                        onClose: () => { typePropsTarget.value = null; },
                    })
                    : null,
                // S5: 设置弹窗（AA1.2 已单例化到 App.vue, 此处不再渲染本地实例）；J1: 确认对话框 (命令式, 全局单例)
                h(ConfirmDialog),
                // J3: 拾色器弹窗 (命令式, 全局单例)；画布上那颗点 = **大电缆**，只表示这一族进出有线；接线不落在它上面；（用户 2026-11-03 纠正：「节点上的那条线是大电缆，你接线的时候还需要接大电缆吗？不需要的」）；整条连线只在属性栏里完成：从输入/输出拖出扇形 → 线从扇形中心出来 → 落点也只能是属性栏里的行
                h(ColorPickerModal),
                // Houdini 21 BoxPickHandler 框选：GraphPickFill 0.9 0.9 0.9 双层（fill .3 / outline .8）实线
                boxSelectRect.value
                    ? h('div', {
                        class: 'houdini-box-select',
                        style: `left:${boxSelectRect.value.x}px;top:${boxSelectRect.value.y}px;`
                            + `width:${boxSelectRect.value.width}px;height:${boxSelectRect.value.height}px`,
                    })
                    : null,
                // Houdini Y/J 划线轨迹（nodegraphstates.py:415-417 / :666-667）：4px 实线 + 命中高亮
                (gestureTrail.value.length >= 2 && gestureTrailMode.value)
                    ? h('svg', {
                        class: 'alpha-wire-gesture-trail',
                        style: 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;zIndex:var(--an-z-popover-shield, 10040)',
                    }, [
                        h('polyline', {
                            points: wireGestureTrailPoints(gestureTrail.value),
                            fill: 'none',
                            stroke: HOUDINI_WIRE_GESTURE_STYLE[gestureTrailMode.value].stroke,
                            'stroke-width': HOUDINI_WIRE_GESTURE_STYLE[gestureTrailMode.value].width,
                            ...(HOUDINI_WIRE_GESTURE_STYLE[gestureTrailMode.value].dash
                                ? { 'stroke-dasharray': HOUDINI_WIRE_GESTURE_STYLE[gestureTrailMode.value].dash }
                                : {}),
                            'stroke-linecap': 'square',
                        }),
                        ...(gestureTrailMode.value === 'join'
                            ? wireJoinHighlight.value.map((d) => h('circle', {
                                cx: d.x, cy: d.y, r: HOUDINI_STITCH_DOT_RADIUS_PX,
                                fill: 'var(--an-wire-stitch)',
                            }))
                            : []),
                    ])
                    : null,
            ]);
            } catch (renderErr) {
                logger.error('[CanvasPanel] render 异常:', renderErr);
                return h('div', { style: 'padding:40px;color:var(--destructive-background);font-size:13px' },
                    'render 异常: ' + (renderErr && renderErr.message ? renderErr.message : String(renderErr)));
            }
        };
    },
});
