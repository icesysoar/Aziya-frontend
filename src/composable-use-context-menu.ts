// @ts-nocheck
/* use-context-menu.ts — 画布三类右键菜单 (节点 / 连线 / 空白) 的构建与关闭；从 canvas-panel.ts 拆出（超行数文件治理，纯代码搬移不改行为）；菜单数据 = { x, y, items: [{label, action, submenu?, disabled?}] } 写入 contextMenu ref；渲染见 CanvasPanel render 内 renderMenuItems (menu-render.ts)；所有 setup 闭包符号经 deps 注入 (与 useDragAndKeys / useWorkflowPersistence 同法) */

import { DEFAULT_COLORS } from './node-groups.ts';
// 画布右键「形状」子菜单：与属性栏共用形状清单/真 outline/写口，构建逻辑是纯函数（可单测）
import { buildNodeShapeMenu } from './node-shape-menu.ts';
import { promoteWidgetToInput, revokePromotedInput, isPromotedInput } from './node-promote.ts';
import { createNodeInstance } from './node-registry.ts';
// 节点命名：右键「重命名」点名哪一颗（一格消息，输入框住在右侧面板）+ 新建那一颗的重名让位
import { requestNodeRename } from './dev-rename-request.ts';
import { claimNewNode } from './node-graph-identity.ts';
// 画布上一根线代表**一捆**（同源同目标同族只画一根，见 port-bus-fold.ts）：断那根线 = 断那一捆，否则断一条后另一条接管代表位、线又长回来（用户「要再断两次它才断」）
import { expandToBundle } from './node-port-bus-fold.ts';
// 落点换算已收归 CanvasPanel 注入的 flowPointAt（公式在 canvas-geometry.screenToFlow）；这里不再自己引那份只减硬编码偏移的老函数
import { clampMenuPosition } from './ui-menu-position.ts';
// 批量方向判据与节点浮窗菜单共读同一处（两份各自取反 = 一个入口说「忽略这 3 颗」而另一个；入口的行为是「2 颗忽略 1 颗取消」，那正是本文件旧 Bypass 那枚在混合选区下的形状）
import { batchNext } from './core-batch-state.ts';
// 「这颗是不是蓝图引用」的判据只有一份（blueprint-ref），菜单在这里问而不自己写组合。
import { isBlueprintRef, applyBlueprintVersionChoiceToNode } from './node-blueprint-ref.ts';
// 下钻参数由契约层一处构造（与双击那条同一个函数），这里不再自己拼 detail。
import { subgraphEnterDetail } from './node-subgraph-container.ts';
// 作者底座菜单（09 票第 5 步，用户定：不按模式筛全显示；点击走 invoke(word)→包 server.mjs）
import { listMenuContributions } from './node-mode-slots.ts';
import { contributionMenuItems } from './contribution-menu-items.ts';
import { invokeContribution } from './shell-contribution-invoke.ts';
// ②: 下钻里那条接口线的删除必须走同一个判据（与 Delete 键那条共读 onInterfaceDisconnect）；这里的 import 只为认「这条线是不是接口线」—— 真正的撤销在 subgraph-interface 那一处
import { isInterfaceNodeId, isLockedBlueprintRef, LOCKED_REF_EDIT_HINT } from './node-subgraph-interface.ts';
// ④：视频产物右键菜单 —— 产物地址/路径口径与板块共读同一处（comfyViewUrl），不抄第二份 :8188 直连。
import { comfyViewUrl, type ComfyImageRef } from '../node-packages/comfy/core/comfy-media-url.ts';
// 「添加图」那块空框的形状与色档轮转、以及「它套在谁家里」的判据都在 lib/node-groups.ts；一份（这里曾自带第二份色板，并把没归一的条目直接塞进数组）
import { makeGroup, groupParentId } from './node-groups.ts';
import { getHttpBase } from './core-connection-config.ts';
import { listNavBookmarks } from './node-nav-bookmarks.ts';
import { isDisplayFlag } from './node-display-flag.ts';
import { getCommand } from './shell-command-registry.ts';
import type { MenuEntry } from './ui-menu-schema.ts';
import { registerOverlay } from './ui-overlay-manager.ts';

/** 命令派生菜单项：带 commandId 便于验收命令来源 */
export type CommandMenuItem = MenuEntry & { commandId?: string };

/** 旧菜单措辞保留：仅 duplicate 的菜单短名与总表 label 不同 */
const MENU_COMMAND_NAME_ALIAS: Record<string, string> = { duplicate: '克隆' };

/** 从 SHELL_COMMANDS.label 派生菜单短名（去括注与「选中节点/节点」尾缀） */
export function commandMenuName(commandId: string): string {
  const cmd = getCommand(commandId);
  if (!cmd) return commandId;
  if (MENU_COMMAND_NAME_ALIAS[commandId]) return MENU_COMMAND_NAME_ALIAS[commandId];
  const base = cmd.label.replace(/（[^）]*）/g, '').replace(/\([^)]*\)/g, '').trim();
  return base.replace(/选中节点$/, '').replace(/节点$/, '') || cmd.id;
}

function formatKeyName(key: string): string {
  if (key === ' ') return 'Space';
  if (key === 'delete') return 'Delete';
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** 从命令主键位派生菜单快捷键提示（与现有菜单同格式：Ctrl+C / Delete / Ctrl+Shift+L） */
export function commandShortcutHint(commandId: string): string {
  const cmd = getCommand(commandId);
  if (!cmd) return '';
  const parts: string[] = [];
  if (cmd.key.mod === 'ctrl') parts.push('Ctrl');
  if (cmd.key.shift === true) parts.push('Shift');
  parts.push(formatKeyName(cmd.key.key));
  return parts.join('+');
}

function commandLabel(commandId: string, opts: { count?: number; multi?: boolean; hint?: boolean } = {}): string {
  const name = commandMenuName(commandId);
  const countPart = opts.multi && opts.count ? ` (${opts.count})` : '';
  const hint = opts.hint === false ? '' : commandShortcutHint(commandId);
  return name + countPart + (hint ? ` (${hint})` : '');
}

export type CommandMenuScene =
  | 'node-clipboard'
  | 'node-duplicate'
  | 'node-group'
  | 'pane-group'
  | 'pane-paste'
  | 'pane-auto-layout';

export interface CommandMenuBuildContext {
  selectedCount?: number;
  multi?: boolean;
  nodeCount?: number;
  clipboard?: unknown;
  onCopy?: () => void;
  onCut?: () => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
  onCreateGroupFromSelection?: () => void;
  onCreateInstanceContainer?: () => void;
  onPasteAtPointer?: () => void;
  onAutoLayout?: () => void;
  onAutoLayoutSelected?: () => void;
}

/** 纯函数：按场景从 SHELL_COMMANDS 生成右键菜单命令条目（顺序/分组/disabled 与改前一致） */
export function buildCommandMenuItems(scene: CommandMenuScene, ctx: CommandMenuBuildContext = {}): CommandMenuItem[] {
  const count = ctx.selectedCount || 0;
  const multi = !!ctx.multi || count > 1;
  const call = (fn?: () => void) => fn || (() => {});
  switch (scene) {
    case 'node-clipboard':
      return [
        { commandId: 'copy', label: commandLabel('copy', { count, multi }), action: call(ctx.onCopy), disabled: count === 0 },
        { commandId: 'cut', label: commandLabel('cut', { count, multi }), action: call(ctx.onCut), disabled: count === 0 },
        { commandId: 'deleteSelected', label: commandLabel('deleteSelected', { count, multi }), action: call(ctx.onDelete), disabled: count === 0 },
      ];
    case 'node-duplicate':
      return [
        { commandId: 'duplicate', label: commandLabel('duplicate', { count, multi }), action: call(ctx.onDuplicate), disabled: count === 0 },
      ];
    case 'node-group':
      return multi
        ? [{ commandId: 'group', label: `${commandMenuName('group')}（把选中的 ${count} 颗圈起来）`, action: call(ctx.onCreateGroupFromSelection) }]
        : [{ label: '转换为实例子图（只收进本页）', action: call(ctx.onCreateInstanceContainer) }];
    case 'pane-group':
      if (count < 2) return [];
      return [{ commandId: 'group', label: `${commandMenuName('group')}（把选中的 ${count} 颗圈起来）`, action: call(ctx.onCreateGroupFromSelection) }];
    case 'pane-paste':
      return [{ commandId: 'paste', label: commandLabel('paste'), action: call(ctx.onPasteAtPointer), disabled: !ctx.clipboard }];
    case 'pane-auto-layout':
      return [
        { commandId: 'autoLayoutSelected', label: commandLabel('autoLayoutSelected'), action: call(ctx.onAutoLayoutSelected), disabled: (ctx.nodeCount || 0) === 0 },
        { commandId: 'autoLayout', label: commandLabel('autoLayout'), action: call(ctx.onAutoLayout), disabled: (ctx.nodeCount || 0) === 0 },
      ];
    default:
      return [];
  }
}

/* ④：从节点 widgetValues.last_video 归一出产物引用（Board.vue / StepBoard.vue 同款三态：裸文件名字符串 / {filename,subfolder,type} 对象）。没有产物 → null（菜单就不挂产物项；不摆一个点开没反应的假项） */
function nodeProductRef(node) {
  const lv = node?.data?.widgetValues?.last_video;
  if (!lv) return null;
  if (typeof lv === 'string') return lv ? { filename: lv, type: 'output' } : null;
  const filename = String(lv.filename || '');
  if (!filename) return null;
  return { filename, subfolder: String(lv.subfolder || ''), type: String(lv.type || 'output') };
}

/** 产物在 ComfyUI output/ 里的展示路径（与 StepBoard.sourcePath 同一算法）。 */
function nodeProductPath(ref) {
  const sub = ref.subfolder ? String(ref.subfolder).replace(/\/+$/, '') + '/' : '';
  return `output/${sub}${ref.filename}`;
}

export function useContextMenu(deps) {
  const {
    nodes, edges, groups, byCategory, contextMenu,
    setStatus, pushHistory,
    // 建框只有 ui.addGroup 那一个写口（它会过 normalizeWorkflowGroups）
    addGroup,
    // C3: 添加注释（写口 = ui.addComment，形状在 src/node-comments.ts 一份）
    addComment,
    onSetNodeColor, onSetNodeShape, onResetNode, onDuplicateNodes,
    onConvertToSubgraph, onCreateInstanceContainer,
    // 蓝图引用的动作（HDA 1:1：允许编辑/匹配当前定义/保存节点类型/升版/另存/解包）—— 落点都在 useInstanceContainer
    onUpdateBlueprint, onReloadFromBlueprint, onUnbundle, onExplodeContainer, onToggleBlueprintLock,
    onSaveNodeType, onMatchCurrentDefinition, onIncreaseMinorVersion, onIncreaseMajorVersion,
    onSaveBlueprintAs, onOpenTypeProperties,
    // 忽略/折叠的**唯一写口**在 useNodeOperations（那里产出新数组引用 ⇒ vue-flow 才重渲染；画布上那颗「已忽略」的虚线才会跟上）；这里不再自己 n.data.x = !n.data.x 就地改
    onToggleBypass,
    // 牌上另外三面旗（静音 / 锁定 / 输出节点）与瓦片槽位、浮窗环**同一个写口**：三条入口各写一份就地改数据，就是「按左边和按右边结果不一样」的来源（用户 2026-11-29 的原话）
    onToggleNodeFlag,
    // 「展开＝打开这颗的独立页」原来只在浮窗环上（270°）。环收成四面旗之后这条动作；只能住进右键菜单，否则删环＝删功能
    onOpenNodePage,
    // snapshot 由 getLastResults 从 ui.executionResults 取（运行结果唯一真相源，nodes-73 B1）。
    onFreezeNode, onUnfreezeNode, getLastResults,
    // Houdini 节点级 cook 的右键入口 = 与 Ctrl+Enter / 显示旗同一个运行口（目标 ∪ 全部祖先）。
    onRun,
    enterSubgraphFromEvent, createGroupFromSelection,
    // ②: 断开一条**接口线**的撤销口（与 Delete 键那条同一个函数，判据不留两份）
    onInterfaceDisconnect,
    // Houdini 式新增接口（下钻里右键空白）：摆一块新的 `Sub-Network Input / Output #N` 伪节点；
    // inSubgraph 判「现在是不是在子图里面」，不在里面不出现这两项
    onInterfaceAdd, inSubgraph,
    alignSelection, distributeHorizontally, autoLayout, commandHandlers,
    // 粘贴要有落点（鼠标那一处），复制/剪切要有入口 —— 三条都复用 useDragAndKeys 的实现；flowPointAt 是那一份唯一的屏幕→流换算（CanvasPanel 提供，因为 rect 与视口在它手上）
    pasteClipboard, pasteAtPointer, copySelection, cutSelection, flowPointAt, getClipboard,
    onSave, onSaveAsFile, onExportWorkflow, onImportWorkflow,
  } = deps;

        // 右键菜单的关闭与互斥统一走壳浮层管理器（ui-overlay-manager）：
        // 外部 pointerdown / contextmenu / Esc / 新菜单打开都在那一处结算；
        // 旧的 document click + once 会被节点/画布的 stopPropagation 拦掉，菜单就永久残留。
        let disposeCtxOverlay: (() => void) | null = null;
        function closeContextMenu() {
            contextMenu.value = null;
            if (disposeCtxOverlay) { const d = disposeCtxOverlay; disposeCtxOverlay = null; d(); }
        }
        function openContextMenu(x: number, y: number, items: any[]) {
            if (disposeCtxOverlay) { const d = disposeCtxOverlay; disposeCtxOverlay = null; d(); }
            contextMenu.value = { x, y, items };
            disposeCtxOverlay = registerOverlay({
                id: 'canvas-context-menu',
                kind: 'menu',
                root: () => document.querySelector('[data-overlay="canvas-context"]'),
                onDismiss: () => {
                    contextMenu.value = null;
                    disposeCtxOverlay = null;
                },
            });
        }

        // 菜单越界翻转定位；估算菜单尺寸 (min-width 180, 单项高度 ~28px, 分隔线 9px)；若右溢出则左翻 (x - menuW), 若下溢出则上翻 (y - menuH)；clampMenuPosition 已抽至 ./menu-position.ts (import)

        // 顺序: 删除 / 颜色▸ / 形状▸ / 转子图 / Bypass / 克隆 / Reset（折叠/切换形态已随恒瓦片退役）；vue-flow nodeContextMenu 事件参数: { event, node }
        function onNodeContextMenu(params) {
            const e = params.event;
            const node = params.node;
            e.preventDefault();
            e.stopPropagation();
            // 确保节点被选中 (如果没有多选, 单选该节点)
            const selectedCount = nodes.value.filter(n => n.selected).length;
            if (selectedCount <= 1) {
                nodes.value = nodes.value.map(n => ({ ...n, selected: n.id === node.id }));
            }
            const selectedNodes = nodes.value.filter(n => n.selected);
            const multi = selectedNodes.length > 1;
            const selectedIds = selectedNodes.map(n => n.id);
            // 这两枚的方向都走 lib/batch-state.ts 那一个函数（整批都开着才关，混合一律开）；与节点上方浮窗菜单完全同一个判据 —— 旧的 `allBypass ? ... : ...` + 循环里逐颗取反；在混合选区下会做出「菜单写着 Bypass、实际有的被忽略有的被取消忽略」
            const nextBypass = batchNext(selectedNodes, 'bypass');

            // 颜色子菜单 - Houdini 36 色板（DEFAULT_COLORS 单一真相源）+ 清除颜色
            const colorSubmenu = [
                ...DEFAULT_COLORS.map(c => ({
                    label: c,
                    color: c,
                    action: () => {
                        for (const n of selectedNodes) {
                            onSetNodeColor(n.id, c);
                        }
                        setStatus('已设置 ' + selectedNodes.length + ' 个节点颜色: ' + c, 'success');
                    },
                })),
                null,
                {
                    label: '清除颜色',
                    action: () => {
                        for (const n of selectedNodes) {
                            onSetNodeColor(n.id, undefined);
                        }
                        setStatus('已清除 ' + selectedNodes.length + ' 个节点颜色', 'info');
                    },
                    disabled: !selectedNodes.some(n => n.data?.color),
                },
            ];

            // 形状子菜单 - 与属性栏同一份 36 形状 / Houdini 真 outline / data.shape 写口（图3）
            const shapeMenuItem = buildNodeShapeMenu(selectedNodes, onSetNodeShape);

            // /V3: 参数提升子菜单 (仅单实例容器) —— 暴露内部 widget 为壳输入 / 取消暴露(断边+提示)
            const isSingleContainer = !multi && !!node && !!node.data?.subgraph;
            const subNodes = isSingleContainer ? (node.data.subgraph.nodes || []) : [];
            // 暴露子菜单: 列出容器内部节点所有 widget 键 (尚未提升的)
            const exposeSubmenu = [];
            for (const sn of subNodes) {
                const wv = sn?.data?.widgetValues;
                if (!wv || typeof wv !== 'object') continue;
                for (const wk of Object.keys(wv)) {
                    const already = (node.data.subgraph.inputs || []).some(i => i?.promotedFrom?.nodeId === String(sn.id) && i?.promotedFrom?.widgetKey === wk);
                    if (already) continue;
                    exposeSubmenu.push({
                        label: (sn.data?.label || sn.data?.title || sn.type || sn.id) + ' → ' + wk,
                        action: () => {
                            // 锁定的引用上，暴露参数改的是**接口段**（住在共享定义里）；写进这一页的水合副本等于没写 —— 保存剥掉、刷新回定义；与下钻里那三条同一道闸、同一句拒因（subgraph-interface 一处出口）
                            if (isLockedBlueprintRef(node, isBlueprintRef)) { setStatus(LOCKED_REF_EDIT_HINT, 'warn'); return; }
                            const sub = node.data.subgraph;
                            const r = promoteWidgetToInput(sub.inputs, { nodeId: String(sn.id), widgetKey: wk, label: wk, type: 'STRING' });
                            if (r.added) {
                                node.data.subgraph.inputs = r.inputs;
                                node.data.inputs = r.inputs; // 壳端口渲染与契约层保持同引用
                                setStatus('已暴露「' + wk + '」为壳输入端口', 'success');
                            } else {
                                setStatus('该参数已暴露', 'info');
                            }
                        },
                    });
                }
            }
            if (!exposeSubmenu.length) {
                exposeSubmenu.push({ label: '（无内部可暴露参数）', disabled: true });
            }
            // 取消暴露子菜单: 列出当前已提升端口, 取消 → 移除端口 + 断掉该 Handle 上的连线 + 提示 (禁静默丢数据)
            const revokeSubmenu = [];
            const promotedPorts = isSingleContainer ? (node.data.subgraph.inputs || []).filter(p => isPromotedInput(p)) : [];
            for (const pp of promotedPorts) {
                revokeSubmenu.push({
                    label: pp.label + ' (' + pp.promotedFrom.widgetKey + ')',
                    action: () => {
                        // 与上面「暴露参数」同一道闸（撤一格改的也是接口段 = 共享定义那一身）
                        if (isLockedBlueprintRef(node, isBlueprintRef)) { setStatus(LOCKED_REF_EDIT_HINT, 'warn'); return; }
                        const sub = node.data.subgraph;
                        const r = revokePromotedInput(sub.inputs, pp.id);
                        node.data.subgraph.inputs = r.inputs;
                        node.data.inputs = r.inputs;
                        // 断开该 Handle 上已挂的外连线 (revoked 端口 id = handle id)
                        let cut = 0;
                        const residualEdges = edges.value.filter(ed => {
                            const hits = (ed.source === node.id && ed.sourceHandle === pp.id) || (ed.target === node.id && ed.targetHandle === pp.id);
                            if (hits) cut++;
                            return !hits;
                        });
                        if (cut) {
                            edges.value = residualEdges;
                            setStatus('已取消暴露「' + pp.label + '」并断开 ' + cut + ' 条连线', 'warn');
                        } else {
                            setStatus('已取消暴露「' + pp.label + '」', 'info');
                        }
                    },
                });
            }

            // ④：产物右键菜单 —— 只在「单选 + 这颗节点确实有产物（widgetValues.last_video）」时出现；四项各管一件事：打开看 / 复制路径 / 重新归档 / 清除。多选不挂（产物是逐节点的，批量清除；反而危险）。清除必须走 nodes.value.map 产出**新引用**：上面选区归一时已把 node 换成新对象；直接改事件带来的旧 node 引用不会上屏（这是本文件其余写口都用 map 的同一原因）
            const productRef = !multi ? nodeProductRef(node) : null;
            const productItems = [];
            if (productRef) {
                const productUrl = comfyViewUrl(productRef);
                const productPath = nodeProductPath(productRef);
                productItems.push(
                    {
                        label: '在浏览器中打开产物',
                        action: () => {
                            try { window.open(productUrl, '_blank', 'noopener'); }
                            catch { setStatus('打开产物失败', 'error'); }
                        },
                    },
                    {
                        label: '复制保存路径',
                        action: async () => {
                            try {
                                await navigator.clipboard.writeText(productPath);
                                setStatus('已复制保存路径：' + productPath, 'success');
                            } catch {
                                setStatus('复制失败（剪贴板不可用，请手动复制：' + productPath + '）', 'error');
                            }
                        },
                    },
                    {
                        label: '重新归档到输出目录',
                        action: async () => {
                            try {
                                setStatus('归档中…', 'info');
                                const res = await fetch(`${getHttpBase().replace(/\/+$/, '')}/api/media/outputs/collect`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ saveRef: productRef }),
                                });
                                const j = await res.json().catch(() => null);
                                if (j && j.ok && j.path) setStatus('已归档：' + j.path, 'success');
                                else setStatus('归档未完成：' + ((j && j.error) || ('HTTP ' + res.status)), 'error');
                            } catch (e) {
                                setStatus('归档失败：' + ((e && e.message) || String(e)), 'error');
                            }
                        },
                    },
                    {
                        label: '清除节点上的产物',
                        action: () => {
                            nodes.value = nodes.value.map((n) => (n.id === node.id
                                ? { ...n, data: { ...n.data, widgetValues: { ...(n.data.widgetValues || {}), last_video: '', last_at: '' } } }
                                : n));
                            setStatus('已清除该节点上显示的产物', 'info');
                        },
                    },
                    null, // 与通用项之间一条分隔线
                );
            }

            const items = [
                // 复用 enterSubgraphFromEvent 下钻协议 (快照/栈/写回), 与容器双击行为一致；detail 由契约层那一份构造给（subgraphEnterDetail）—— 旧写法在这里自己拼；而它漏了 blueprintId/locked，于是水合过的引用从右键进来会被当成实例：退出时写进 data.subgraph、存盘又被剥掉 = 改十分钟一句不说地没了
                ...(isSingleContainer ? [{
                    label: '进入子图编辑',
                    action: () => {
                      const detail = subgraphEnterDetail(node);
                      if (!detail) { setStatus('这颗容器没有可进的内容（引用还没水合上来，或它不是子图）', 'warn'); return; }
                      enterSubgraphFromEvent(detail);
                    },
                }] : []),
                ...(!isSingleContainer && node.data?.blueprintId ? [{
                    label: '进入蓝图编辑',
                    action: () => enterSubgraphFromEvent({ uuid: node.data.blueprintId, name: node.data.blueprintName || node.data.blueprintId }),
                }] : []),
                ...productItems,
                // 只能背快捷键。两条都走 useDragAndKeys 那两个函数（与 Ctrl+C / Ctrl+X 同一个写口）——；剪切里面那条「接口派生件删不掉、该拆的是那根线」的判据只有一份，不在这里重拼
                ...buildCommandMenuItems('node-clipboard', {
                    selectedCount: selectedNodes.length,
                    multi,
                    onCopy: () => copySelection(),
                    onCut: () => cutSelection(),
                    onDelete: () => {
                        const ids = new Set(selectedNodes.map(n => n.id));
                        nodes.value = nodes.value.filter(n => !ids.has(n.id));
                        edges.value = edges.value.filter(ed => !ids.has(ed.source) && !ids.has(ed.target));
                        setStatus('已删除 ' + selectedNodes.length + ' 个节点', 'success');
                    },
                }),
                {
                    label: '颜色',
                    submenu: colorSubmenu,
                },
                shapeMenuItem,
                {
                  // 存成**共享蓝图定义**（Houdini 的 HDA 那一步）—— 收纳 + POST 定义 +；原位摆一颗引用；引用在文档里只带 blueprintId，内容住在定义那一份；所以别处也能摆、改定义会一起变。单选多选都成立（harvest 就是按选区收）
                  label: `存为蓝图（${multi ? '选中的 ' + selectedNodes.length + ' 颗' : '这颗'}）`,
                  action: () => { onConvertToSubgraph(multi ? undefined : node.id); },
                },
                // 打组 = 画一个圈住这几颗的矩形（成员按几何现算，不产生新节点）；与「存为蓝图」是两件不同的事，措辞各说各的（§1.6）；单选那一支原来写着「转换为子图」而它做的是"把内容收进本页这颗节点"；现在库里那条真叫存为蓝图，所以这一支把落点写在名字里（两条不再共用一个名头）
                ...buildCommandMenuItems('node-group', {
                    selectedCount: selectedNodes.length,
                    multi,
                    onCreateGroupFromSelection: () => createGroupFromSelection(),
                    onCreateInstanceContainer: () => onCreateInstanceContainer(node.id),
                }),
                // 一排「点了没反应」的灰项 —— 直接**不出现**（条件 spread），菜单只剩；当下真可用的动作，不再用 disabled 假控件占行
                ...(isSingleContainer ? [{
                    label: '暴露内部参数',
                    submenu: exposeSubmenu,
                }] : []),
                // 引用节点才有的动作（Houdini HDA 术语，SPEC §4.7）；对本页实例出现就是假控件 —— 所以按 isBlueprintRef 那一份判据筛，不在此处重写
                ...(isBlueprintRef(node) ? [
                    node?.data?.locked
                        ? { label: 'Allow Editing of Contents（允许编辑内容）', action: () => onToggleBlueprintLock(node) }
                        : { label: '锁定（Lock Type）', action: () => onToggleBlueprintLock(node) },
                    { label: 'Match Current Definition（丢弃未保存改动并回锁）', action: () => onMatchCurrentDefinition?.(node) },
                    { label: 'Save Node Type（保存到蓝图库）', action: () => onSaveNodeType?.(node) },
                    { label: 'Type Properties…（类型属性）', action: () => onOpenTypeProperties?.(node) },
                    { label: 'Increase Minor Version（兼容升级）', action: () => onIncreaseMinorVersion?.(node) },
                    { label: 'Increase Major Version（破坏性改版）', action: () => onIncreaseMajorVersion?.(node) },
                    { label: 'Save As…（另存为新蓝图）', action: () => onSaveBlueprintAs?.(node) },
                    ...(node?.data?.bpUpgrade ? [
                        {
                            label: `升级到 v${node.data.bpUpgrade.to}（${node.data.bpUpgrade.changes.join('；')}）`,
                            action: () => {
                                const r = applyBlueprintVersionChoiceToNode(node, 'upgrade', node.data.bpLatest);
                                setStatus(r.note, r.ok ? 'success' : 'warn');
                            },
                        },
                        ...(node?.data?.bpPinned ? [{
                            label: `回退到 v${node.data.bpUpgrade.from}（只读旧版快照）`,
                            action: () => {
                                const r = applyBlueprintVersionChoiceToNode(node, 'rollback');
                                setStatus(r.note, r.ok ? 'success' : 'warn');
                            },
                        }] : []),
                    ] : []),
                    ...(Array.isArray(node?.data?.bpHistory) ? (node.data.bpHistory as Array<Record<string, unknown>>)
                        .filter((h) => String(h?.assetVersion || '')
                            && Number(h?.version) !== Number(node?.data?.bpVersion)
                            && Number(h?.version) !== Number(node?.data?.bpUpgrade?.from))
                        .map((h) => ({
                            label: `回退到 ${h.assetVersion}（历史版本 v${h.version}，只读）`,
                            action: () => {
                                const r = applyBlueprintVersionChoiceToNode(node, 'rollback', null, String(h.assetVersion));
                                setStatus(r.note, r.ok ? 'success' : 'warn');
                            },
                        })) : []),
                    ...(node?.data?.bpRolledBack && node?.data?.bpLatest ? [{
                        label: `回到最新版 v${node.data.bpLatest.version || '?'}`,
                        action: () => {
                            const r = applyBlueprintVersionChoiceToNode(node, 'upgrade', node.data.bpLatest);
                            setStatus(r.note, r.ok ? 'success' : 'warn');
                        },
                    }] : []),
                    { label: '解包成本页实例（脱离蓝图，只改本页）', action: () => onUnbundle(node) },
                ] : []),
                ...(isSingleContainer ? [{
                    // 引用与本页实例都能解散，两件不同的事措辞各说各的：解包 = 还是这一颗、只是脱离蓝图；解散 = 壳没了、里面那几颗回到这一页（判据在 subgraph-explode 一处）
                    label: isBlueprintRef(node) ? '解散这个蓝图（里面的节点放回这一页，蓝图本身还在库里）' : '解散这个子图（里面的节点放回这一页）',
                    action: () => onExplodeContainer(node),
                }] : []),
                ...(isSingleContainer && promotedPorts.length ? [{
                    label: '取消暴露参数',
                    submenu: revokeSubmenu,
                }] : []),
                {
                    // Houdini 节点级 cook：右键「算到这里」→ 目标 ∪ 全部祖先；与显示旗/Ctrl+Enter 共用 onRun 同一个执行口，不另立机制
                    label: '算到这里' + (multi ? ` (${selectedNodes.length} 颗及其上游)` : '（连同它的上游）'),
                    action: () => onRun({ targetIds: selectedIds }),
                    disabled: selectedNodes.length === 0,
                },
                {
                    // 措辞按**要点下去会做什么**说，而不是按现在的状态猜：整批已忽略才写「取消」；混合选区写「忽略这 N 颗」并带上数量 —— 旧写法在混合时会让菜单说「Bypass」；而实际把其中一颗的忽略**关掉**了
                    label: (nextBypass ? '忽略' : '取消忽略') + (multi ? ` (${selectedNodes.length})` : ' (Bypass)'),
                    action: () => onToggleBypass(selectedIds, nextBypass),
                    disabled: selectedNodes.length === 0,
                },
                // 瓦片牌上另外三面旗（sop.json 槽 1 / 槽 2 / 槽 3）。它们此前只长在牌上；右键菜单里没有对应项 —— 于是「圆盘上的按钮」和「右键的功能」像两套东西；2026-11-29 起三条入口（牌面槽位 / 浮窗环 / 右键菜单）共用 onToggleNodeFlag；这一个写口：按哪边，结果逐字节一样
                {
                    label: (selectedNodes[0]?.data?.locked ? '解锁（运行锁）' : '锁定（运行锁 Lock）'),
                    action: () => { for (const id of selectedIds) onToggleNodeFlag(id, 'locked'); },
                    disabled: selectedNodes.length === 0,
                },
                {
                    label: (selectedNodes[0]?.data?.muted ? '取消静音' : '静音（在图上但不参与计算 Template）'),
                    action: () => { for (const id of selectedIds) onToggleNodeFlag(id, 'muted'); },
                    disabled: selectedNodes.length === 0,
                },
                {
                    // display 是互斥的（一个网络只认一颗输出节点）—— 多选时只认第一颗；靠 disabled 说清楚，不让「点一下静默丢一半」发生
                    label: (isDisplayFlag(selectedNodes[0]) ? '取消输出节点' : '设为输出节点（Display：跑图停在这颗）'),
                    action: () => { if (selectedNodes[0]) onToggleNodeFlag(selectedNodes[0].id, 'display'); },
                    disabled: selectedNodes.length !== 1,
                },
                {
                    // Houdini 式冻结：冻结后这颗不再执行，直接用定在节点上的上一轮结果快照；（快照存进工作流 JSON ⇒ 文件变大，与 Houdini 同原理）。单颗才给点 ——；快照是逐颗的，批量冻结没有清晰语义
                    label: (selectedNodes[0]?.data?.frozen ? '解冻（恢复跟随上游）' : '冻结（把上次结果定在这颗节点上）'),
                    action: () => {
                        const id = selectedNodes[0].id;
                        if (selectedNodes[0]?.data?.frozen) onUnfreezeNode(id);
                        else onFreezeNode(id, getLastResults(id));
                    },
                    disabled: selectedNodes.length !== 1,
                },
                {
                    // 「展开」这颗节点的内容页（原先只有浮窗环 270° 那一格）：环改成四面旗之后；它是唯一入口，所以搬进菜单 —— 删环不许删功能
                    label: '打开节点页（在画布左侧展开内容）',
                    action: () => { if (selectedNodes[0]) onOpenNodePage(selectedNodes[0].id); },
                    disabled: selectedNodes.length !== 1,
                },
                {
                    // 这里**不另造一个输入框**：改名那一格只住在右侧面板标题栏（`RightPanel` 的；`startEditTitle`，与「双击标题编辑」同一个入口、同一个写口 `update-node-title`）；这一颗只负责"点名要改哪一颗"，剩下的走的是已经存在的那条路 ——；两处各做一个输入框，迟早一边能改一边改不动（§0 硬规则 2）
                    label: '重命名' + (selectedNodes.length === 1 ? '' : ` (${selectedNodes.length} 颗，只能改一颗)`),
                    action: () => { if (selectedNodes.length === 1) requestNodeRename(selectedNodes[0].id); },
                    disabled: selectedNodes.length !== 1,
                },
                ...buildCommandMenuItems('node-duplicate', {
                    selectedCount: selectedNodes.length,
                    multi,
                    onDuplicate: () => onDuplicateNodes(selectedNodes.map(n => n.id)),
                }),
                {
                    // 三件事 —— 颜色、忽略态、参数全回默认，菜单文字就该这么说。
                    label: '重置（颜色/忽略/参数回默认）',
                    action: () => {
                        for (const n of selectedNodes) {
                            onResetNode(n.id);
                        }
                    },
                    disabled: selectedNodes.length === 0,
                },
            ];
            // 越界翻转                ];
            // 作者底座：包在 node.custom 等槽位贡献的动作/子菜单/链接，按当前节点类型追加（不按模式筛，全显示）。
            // 点击经 invokeContribution(word,{nodeId}) → 后端转交包 server.mjs 的 invoke(route)；失败用状态条说人话，不静默。
            const contributed = contributionMenuItems(
                listMenuContributions(), 'node', selectedNodes[0]?.type,
                (word, payload) => { void invokeContribution(word, payload).then((r) => { if (!r.ok) setStatus?.(`菜单动作失败：${r.error || word}`); }); },
                selectedNodes[0]?.id ?? null,
            );
            items.push(...contributed);
            // 越界翻转定位
            const pos = clampMenuPosition(e.clientX, e.clientY);
            openContextMenu(pos.x, pos.y, items);
        }

        // 连线右键菜单 — 断开连线 / 选中 / 信息；vue-flow edgeContextMenu 事件参数: { event, edge }
        function onEdgeContextMenu(params) {
            const e = params.event;
            const edge = params.edge;
            e.preventDefault();
            e.stopPropagation();
            // 选中该连线 (单选)
            edges.value = edges.value.map(ed => ({ ...ed, selected: ed.id === edge.id }));
            // 查找连线的源/目标节点名 (用于菜单显示)
            const srcNode = nodes.value.find(n => n.id === edge.source);
            const tgtNode = nodes.value.find(n => n.id === edge.target);
            const srcLabel = srcNode?.data?.title || srcNode?.data?.label || edge.source;
            const tgtLabel = tgtNode?.data?.title || tgtNode?.data?.label || edge.target;
            const pos = { x: e.clientX, y: e.clientY };
            const edgeItems = [
                    {
                        label: '断开连线 (' + commandShortcutHint('deleteSelected') + ')',
                        action: () => {
                            // ②: 下钻视图里这条线是**接口段的派生形状**（连入/连出 ↔ 内部那一格）；裸 filter 只把它从屏上摘掉，接口段里的落点还在 ⇒ 下一次派生它又长回来；用户读到的就是「断掉之后接口不会减少回去」（他这句点名的那一条）；走与 Delete 键同一个撤销口：两头都没线的那一格会被真的撤掉
                            const touchesInterface = isInterfaceNodeId(edge.source) || isInterfaceNodeId(edge.target);
                            if (touchesInterface && typeof onInterfaceDisconnect === 'function' && onInterfaceDisconnect(edge)) {
                                pushHistory();
                                setStatus('已断开连线: ' + srcLabel + ' → ' + tgtLabel, 'info');
                                return;
                            }
                            const bundle = expandToBundle(edges.value as any[], [edge] as any[]) as any[];
                            const doomedIds = new Set(bundle.map(x => x.id));
                            edges.value = edges.value.filter(ed => !doomedIds.has(ed.id));
                            pushHistory();
                            setStatus('已断开 ' + bundle.length + ' 条连线: ' + srcLabel + ' → ' + tgtLabel, 'info');
                        },
                    },
                    {
                        label: '选中两端节点',
                        action: () => {
                            nodes.value = nodes.value.map(n => ({ ...n, selected: n.id === edge.source || n.id === edge.target }));
                            setStatus('已选中连线两端: ' + srcLabel + ' / ' + tgtLabel, 'info');
                        },
                    },
                    {
                        label: '只断开这一条',
                        action: () => {
                            const before = edges.value.length;
                            edges.value = edges.value.filter(ed => ed.id !== edge.id);
                            pushHistory();
                            setStatus((before > edges.value.length ? '已断开单条连线: ' : '该连线已不存在: ') + srcLabel + ' → ' + tgtLabel, 'info');
                        },
                    },
                    // （「选中连线」已删 —— 右键那一刻本函数就已单选这条线（上方 L451）；这个项是同一件事的第二颗按钮；「连线信息」只回显一遍句柄名，无操作
                ];
            openContextMenu(pos.x, pos.y, edgeItems);
        }

        // vue-flow paneContextMenu 事件参数: { event }
        function onPaneContextMenu(params) {
            const e = params.event || params;
            e.preventDefault();
            e.stopPropagation();
            const position = screenToCanvasPos(e.clientX, e.clientY);
            // 框选之后右键落在空白上时，选区就是这次菜单的作用域（不选就没有选区级条目）
            const paneSelected = nodes.value.filter(n => n.selected);

            // 1. 添加节点 ▸ (按 category 分组多级子菜单)；此处仍按旧数组结构 names.map 消费 → TypeError: names.map is not a function →；右键菜单构建即崩 → 画布空白右键菜单完全弹不出 (NodeLibraryPanel 已适配, 此处漏改)
            const addItems = [];
            for (const [cat, entry] of Object.entries(byCategory.value)) {
                const names = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.names) ? entry.names : []);
                if (names.length === 0) continue;
                addItems.push({
                    label: cat + ' (' + names.length + ')',
                    submenu: names.map(name => ({
                        label: name,
                        action: () => {
                            const node = createNodeInstance(name, position);
                            // 右键「添加节点」与拖出/克隆/粘贴同一条身份判据（一处实现，见 graph-identity.ts）
                            if (node) nodes.value.push(claimNewNode(node, nodes.value as any[]));
                        },
                    })),
                });
            }

            function onAddGroup() {
                // 这块空框改走 lib 那一份构造函数 + store 那一个写口；旧写法在这里自带一组 GROUP_COLORS（全仓第二份色板）、写进一格没人读的；`nodeIds`（③ 已经把它从判据里拆掉），并且绕开归一直接 push 到；computed 背后的数组 —— 三处都是「一份事实两处定义」的的形状
                const idx = groups.value.length;
                const g = makeGroup(
                    'group_' + Date.now(),
                    '组 ' + (idx + 1),
                    { x: position.x, y: position.y, width: 240, height: 120 },
                    idx,
                );
                addGroup(g);
                // 空框也算父子（判据只看几何）：套在谁家里要说出来，不然下一次拖外层时；「它怎么也跟着走」会变成一件没人解释过的事
                const pid = groupParentId(groups.value.filter((x) => x.id !== g.id), g);
                const parent = pid ? groups.value.find((x) => x.id === pid) : null;
                setStatus('已添加分组框' + (parent ? ` · 套在「${parent.name}」里` : ''), 'info');
            }

            // 统一实现见上方 autoLayout() —— 拓扑分层 + DOM 实测边缘装箱。

            // POST /api/workflow/save、「节点模板」子菜单调 GET /api/workflow/template/<名> ——；两条路由服务端从未实现 (实测 404)，点了只会静默失败；节点级模板另有可用实现: 节点库右键「保存为模板」→ saveNodeAsTemplate()

            const layoutSubmenu = [
                { label: '左对齐', action: () => { alignSelection('left'); pushHistory(); } },
                { label: '水平居中', action: () => { alignSelection('hcenter'); pushHistory(); } },
                { label: '右对齐', action: () => { alignSelection('right'); pushHistory(); } },
                { label: '顶对齐', action: () => { alignSelection('top'); pushHistory(); } },
                { label: '垂直居中', action: () => { alignSelection('vcenter'); pushHistory(); } },
                { label: '底对齐', action: () => { alignSelection('bottom'); pushHistory(); } },
                null,
                { label: '水平等距分布', action: () => { distributeHorizontally(); pushHistory(); } },
                { label: commandMenuName('autoLayout'), action: () => { (commandHandlers?.autoLayout || autoLayout)(); } },
            ];
            const items = [
                // 框选之后最常见的右键落点其实在这片**空白**上（框里框外都有节点时，指针；右键菜单没有补全」。选中的节点存在时把选区级动作挂在最前面，与节点右键、浮窗；菜单同一个写口同一个判据，不再另算一遍
                ...(paneSelected.length ? [
                    {
                        label: `算到这里（选中的 ${paneSelected.length} 颗及其上游）`,
                        action: () => onRun({ targetIds: paneSelected.map(n => n.id) }),
                    },
                    {
                        label: (batchNext(paneSelected, 'bypass') ? '忽略' : '取消忽略') + `（选中的 ${paneSelected.length} 颗）`,
                        action: () => onToggleBypass(paneSelected.map(n => n.id), batchNext(paneSelected, 'bypass')),
                    },
                    // 空框，nodeIds 为空），把选中节点圈成组的那条只藏在节点右键里那个「转换为子图」的；误名下 ⇒ 用户「多选后的右键菜单没有…被区分了」。这里按选区真数补一条显式入口；与节点菜单、createGroupFromSelection 同一个写口（≥2 才成立，不足由它如实拒）
                    ...buildCommandMenuItems('pane-group', {
                        selectedCount: paneSelected.length,
                        multi: true,
                        onCreateGroupFromSelection: () => createGroupFromSelection(),
                    }),
                    null,
                ] : []),
                // （空白右键的「打组」第二份已删 —— 选中 ≥2 颗时上面那个选区块里已经
                // Houdini 式新增接口：只在子图里面出现，摆一块新的伪节点，再拉线到内部节点
                ...(typeof inSubgraph === 'function' && inSubgraph() && typeof onInterfaceAdd === 'function' ? [
                    { label: '新增输入接口 (Sub-Network Input)', action: () => onInterfaceAdd('in') },
                    { label: '新增输出接口 (Sub-Network Output)', action: () => onInterfaceAdd('out') },
                    null,
                ] : []),
                { label: '添加节点', submenu: addItems, disabled: addItems.length === 0 },
                { label: '添加图', action: onAddGroup },
                // C3: 注释入口与「添加图」并列，落点就是右键那一点（画布世界坐标）
                ...(typeof addComment === 'function' ? [{ label: '添加注释', action: () => addComment(position) }] : []),
                // 贴在离手很远的地方。现在落在鼠标那一处（与 Ctrl+V 同一个函数、同一个判据）。
                ...buildCommandMenuItems('pane-paste', {
                    clipboard: getClipboard(),
                    onPasteAtPointer: () => pasteAtPointer(),
                }),
                // Houdini 21 排版入口与 L / Shift+L 同一处理器（分支树算法，见 houdini-node-layout.ts）
                ...buildCommandMenuItems('pane-auto-layout', {
                    nodeCount: nodes.value.length,
                    onAutoLayout: () => { (commandHandlers?.autoLayout || autoLayout)(); },
                    onAutoLayoutSelected: () => { commandHandlers?.autoLayoutSelected?.(); },
                }),
                { label: '对齐与布局 ▸', submenu: layoutSubmenu, disabled: false },
                { label: '位置书签', submenu: [
                    { label: '保存当前位置为书签', action: () => { window.dispatchEvent(new CustomEvent('alpha-nav-bookmark-add')); } },
                    ...listNavBookmarks().map(b => ({ label: '跳到：' + b.name, action: () => { window.dispatchEvent(new CustomEvent('alpha-nav-bookmark-restore', { detail: { id: b.id } })); } })),
                ] },
                // （节点没有展开态了，这两个动作没有可作用的对象）。
                null,
                // ui 六轮: 自动保存已删, 本项曾为保存主入口；→ use-workflow-tabs.onSaveWorkflow)，画布空白右键不再挂「保存工作流」；两处入口并存时用户分不清哪个才是真上盘 (实测即「保存的东西好像不一样」)；Ctrl+S 仍走同一 onSaveWorkflow，不作为菜单项出现
                { label: '另存为 (导出文件)', action: () => { onSaveAsFile(); } },
                { label: '导出文档 (JSON)', action: () => { onExportWorkflow(); } },
                { label: '导入文档 (JSON)', action: () => { onImportWorkflow(); } },
            ];
            // 越界翻转定位 (6 项菜单)
            const pos = clampMenuPosition(e.clientX, e.clientY, 6);
            openContextMenu(pos.x, pos.y, items);
        }

        // 屏幕坐标 → 画布流坐标：交给 CanvasPanel 注入的 flowPointAt，公式只在 canvas-geometry.screenToFlow。
        function screenToCanvasPos(clientX, clientY) {
            return flowPointAt(clientX, clientY);
        }

  return {
    closeContextMenu,
    openContextMenu,
    onNodeContextMenu,
    onEdgeContextMenu,
    onPaneContextMenu,
    screenToCanvasPos,
  };
}
