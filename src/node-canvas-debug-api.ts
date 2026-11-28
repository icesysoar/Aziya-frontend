// @ts-nocheck
/**
 * canvas-debug-api.ts — 画布 window 调试/测试 API + 临时测试钩子集中注册
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 在 onMounted 内调用一次; 所有跨区符号经 deps 惰性求值, 注册时机与语义与拆出前一致。
 */
import { createNodeInstance } from './node-registry.ts';
// : 「把蓝图摆到画布上」走的是引用，不是 createNodeInstance —— 引用节点没有 node.json 契约，
// 走那条路只会拿到 fallback 组件（一颗说不出自己是什么的壳）。形状判据共读 blueprint-ref 那一份。
import { blueprintRefNode, findBlueprintDef } from './node-blueprint-ref.ts';
import { loadBlueprintDefs } from './node-blueprint-manager.ts';
import { logger } from './core-logger.ts';
// 加节点那两口的身份判据（与界面拖出/克隆/粘贴同一条，判据本体在 lib/node-identity.ts）
import { claimNewNode } from './node-graph-identity.ts';

export function registerCanvasDebugApi(d) {
                // 暴露测试 API
                window.__canvasAddNode = (nodeType, x = 200, y = 150) => {
                    const node = createNodeInstance(nodeType, { x, y });
                    if (node) {
                        // 调试口与界面那一路必须同一条身份判据 —— 绕过它 = 测试走的是一条
                        // 生产上不存在的路（屏上会多出同名同 id 的两颗，而探针读不出来）。
                        d.nodes.value.push(claimNewNode(node, d.nodes.value as never[]));
                        return node.id;
                    }
                    return null;
                };
                /**
                 * 蓝图 Tab 的「添加到画布」落点：摆一颗**引用**（文档里只带 blueprintId）。
                 * 取不到定义时返回 null 并说一句找不到 —— 静默不响就是「点了没反应」，
                 * 而那一格在节点库里是真存在的一颗东西。
                 */
                window.__canvasAddBlueprint = async (idOrName, x = 200, y = 150) => {
                    const { defs } = await loadBlueprintDefs();
                    const def = findBlueprintDef(defs, idOrName);
                    if (!def) {
                        logger.info('canvas-debug', '没找到这份蓝图:', String(idOrName));
                        return null;
                    }
                    // : 造壳只有一处（blueprint-ref 的 blueprintRefNode）—— 库里右键这一条与
                    // 从库里**拖**出来那一条（useDragAndKeys.onDrop）必须交回同一份形状，
                    // 两处各拼 `type/data/position` 就是"同一件事两种形状"那一族。
                    const node = blueprintRefNode(def, { x, y });
                    d.nodes.value.push(claimNewNode(node, d.nodes.value as never[]));
                    return node.id;
                };
                // Q3/Q4 调试 API: 加载 LiteGraph 工作流 (含蓝图展开)
                window.__loadLiteGraphWorkflow = (...a) => d.loadLiteGraphWorkflow(...a);
                window.__canvasRun = (...a) => d.onRun(...a);
                window.__canvasSave = (...a) => d.onSave(...a);
                window.__canvasLoad = (...a) => d.onLoad(...a);

                // O2: 按模式 toggle (第二次点击同模式 → 收拢面板)
                window.__canvasToggleLeftPanelByMode = (mode) => {
                    if (d.leftPanelMode.value === mode && d.showLeftPanel.value) {
                        d.showLeftPanel.value = false;  // 同模式已开 → 收拢
                    } else {
                        d.leftPanelMode.value = mode;
                        d.showLeftPanel.value = true;   // 切模式或打开
                    }
                };
                // ui-20: 顶栏「收起/展开左栏」全局开关 (供 App.vue 分派: 节点态控制画布左栏)
                window.__canvasToggleLeftPanel = () => { d.showLeftPanel.value = !d.showLeftPanel.value; };
                // 节点包热装卸后重建节点定义 (NodePackagesPanel 装卸成功即调, 让节点库即时跟进)
                window.__canvasReloadNodeDefs = async () => { await d.reloadNodeDefs(); };
                // ui-20: 顶栏「收起/展开右栏」全局开关 (节点态 = 右侧属性面板)
                window.__canvasToggleRightPanel = () => { d.showRightPanel.value = !d.showRightPanel.value; };
                // A3+D4: 暴露 QueueDrawer 开关给外部调用 (N11: 不再由"历史"项调用, 保留通用 API)
                window.__canvasOpenQueueDrawer = (tab) => {
                    d.queueDrawerTab.value = tab || 'active';
                    d.queuePanelOpen.value = true;
                };
                // B3: 调试用 - 直接在屏幕坐标 (x, y) 触发画布右键菜单
                window.__canvasShowPaneMenu = (clientX, clientY) => {
                    d.onPaneContextMenu({ event: { preventDefault() {}, stopPropagation() {}, clientX, clientY } });
                };
                // 调试用 - 取消选中所有节点
                window.__canvasDeselectAll = () => {
                    d.nodes.value = d.nodes.value.map(n => ({ ...n, selected: false }));
                };
                // B-top 验证 API: 获取节点列表 + 设置缩放
                window.__canvasGetNodes = () => d.nodes.value;
                window.__canvasGetEdges = () => d.edges.value;
                window.__canvasSetZoom = (z) => {
                    try { d.flowInstance.setViewport({ x: 0, y: 0, zoom: z }); }
                    catch(e) { logger.warn('[__canvasSetZoom]', e); }
                };
                window.__canvasGetZoom = () => {
                    try { return d.flowViewport.value?.zoom || 1; }
                    catch(e) { return 1; }
                };
                // AA1.2: 设置弹窗开关钩子随本地实例删除（单例到 App.vue）；设置入口走 NodeEditorShell ⚙ → alpha-open-settings
                // K2: MiniMap 显隐控制
                window.__canvasToggleMinimap = () => { d.minimapVisible.value = !d.minimapVisible.value; };
                window.__canvasShowMinimap = () => { d.minimapVisible.value = true; };
                window.__canvasHideMinimap = () => { d.minimapVisible.value = false; };
}
