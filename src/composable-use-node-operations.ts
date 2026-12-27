// 覆盖: VueFlow 双向绑定回写 (onUpdateNodes/onUpdateEdges)；+ RightSidePanel 回调 (标题/widget/外观/关闭)；+ NodeTitleBar 回调 (折叠/删除/复制/设色/BYPASS)；依赖全部显式注入，不闭包 CanvasPanel 的其它 setup 状态

import { reactive, nextTick } from 'vue';
import { logger } from './core-logger.ts';
import { markStaleFrom } from './core-execution-status.ts';
import { nodeDataRev, bumpNodeDataRev } from './node-data-rev.ts';
// 节点命名的那一份判据（重名自动让尾号；用户 2026-10-09 第 11 条，2026-11-04 扩到手输那一路）
import { uniqueNodeTitle } from './node-title.ts';
import { nodeAbsoluteName, nodeDefaultName } from './node-content.ts';
// 画布身份折：让位按**屏上念的那一串**算、id 保证不撞（判据本体在 lib/node-identity.ts）
import { claimNewNode, takenCanvasNames } from './node-graph-identity.ts';
// 批量方向的那一份判据（浮窗菜单、右键菜单、组标题条那两颗钮也读这一份）
import { batchNext } from './core-batch-state.ts';
import { setNodeShapeData } from './node-shape-registry.ts';
import { applyAssetVariant, defaultAssetVariantRegistry } from './shell-asset-variants.ts';
import { findBlueprintVariantOfNode, applyBlueprintVariantToNode, blueprintVariantsOfNode } from './node-blueprint-ref.ts';

export function useNodeOperations({
    nodes,
    edges,
    showRightPanel,
    flowInstance,
}: {
    nodes: any;
    edges: any;
    showRightPanel: any;
    flowInstance?: any;
}) {
    // vue-flow store 取用 (注入形态 = useVueFlow() store 本体, 兼容 ref 包装)
    function getVF() {
        const fi = flowInstance as any
        if (!fi) return null
        const vf = typeof fi.findNode === 'function' ? fi : fi.value
        return vf && typeof vf.findNode === 'function' ? vf : null
    }

    // 面板回写: 改 store 节点 data 后 bump 信号 —— vue-flow 对 node.data；无深响应, 卡片渲染订阅信号才能感知「组件外」写入；(右栏「改了节点不动」根因; 信号定义见 node-data-rev.ts)；性能收口：按节点 bump（nodeDataRevMap）—— 写哪颗只有那颗卡片重 diff；全局 nodeDataRev 仍保留 bump（RightPanel 等面板级消费方读它，单组件成本可忽略）
    function patchNodeData(nodeId: string, mutate: (data: any) => void) {
        const vf = getVF();
        const node = (vf ? vf.findNode(nodeId) : null)
            || nodes.value.find((n: any) => n.id === nodeId);
        if (!node) return null;
        if (!node.data) node.data = {};
        mutate(node.data);
        const nextData = { ...node.data };
        if (vf && typeof vf.updateNodeData === 'function') vf.updateNodeData(nodeId, nextData, { replace: true });
        const local = nodes.value.find((n: any) => n.id === nodeId);
        if (local && local !== node) local.data = nextData;
        bumpNodeDataRev(nodeId);
        nodeDataRev.value++;
        return node;
    }

    // VueFlow 双向绑定: 同步内部节点/边状态回 ref；VueFlow 的 parseNode 会创建内部节点对象, selected 等属性更新在内部对象上；必须通过 update:nodes 事件同步回我们的 nodes ref, NodeTitleBar 才能感知选中状态
    function onUpdateNodes(newNodes: any) {
        // 保留 data 引用 (widgetValues 等响应式对象不变)；去重: VueFlow 每次回写新外层数组引用, 若不判等直接赋值；nodes/:edges → styledEdges/nodeTypes → :nodeTypes/:edges prop 新引用 → watch → 再回写 → 无限递归；(Maximum recursive updates)。仅当节点真变化才替换, 破 v-model 自反馈环
        if (newNodes === nodes.value) return;
        if (nodes.value.length === newNodes.length && nodes.value.every((n: any, i: number) => n === newNodes[i])) return;
        nodes.value = newNodes;
    }
    function onUpdateEdges(newEdges: any) {
        if (newEdges === edges.value) return;
        if (edges.value.length === newEdges.length && edges.value.every((e: any, i: number) => e === newEdges[i])) return;
        edges.value = newEdges;
    }

    // RightSidePanel 回调: 更新节点标题。**手输的名字也要唯一**（用户 2026-11-04 推翻了；`node-title.ts` 末尾那条「人亲手输入的名字一律照原样收」）：撞了就给**输入的这一个**补尾号；图上别的一颗都不动。返回值 = 真正落下来的那一串，调用方拿它决定要不要出声；（"我写的是这个而它显示另一个"必须有话说，不然就是假控件）。空串 = 清掉自定义名、回定义名
    function onUpdateNodeTitle(nodeId: string, newTitle: string): string {
        const want = String(newTitle ?? '').trim();
        const final = want ? uniqueNodeTitle(takenCanvasNames(nodes.value as any[], nodeId), want) : '';
        const before = nodes.value.find((n: any) => String(n.id) === String(nodeId));
        const base = before ? (nodeDefaultName(before as any) || nodeAbsoluteName(before as any)) : '';
        patchNodeData(nodeId, (d) => { d.title = final; d.renamed = !!final && final !== base; });
        logger.info('[CanvasPanel] 更新节点标题:', nodeId, want, final !== want ? '→ 让位为 ' + final : '');
        return final;
    }

    // RightSidePanel 回调: 更新 widget 值 (整体换新引用, 保证下游 computed 感知)
    function onUpdateWidget(nodeId: string, widgetName: string, value: any) {
        const vf = getVF();
        const node = (vf ? vf.findNode(nodeId) : null) || nodes.value.find((n: any) => n.id === nodeId);
        const prev = node?.data?.widgetValues?.[widgetName];
        patchNodeData(nodeId, (d) => {
            d.widgetValues = { ...(d.widgetValues || {}), [widgetName]: value };
        });
        // 值没变不标脏：同一值重复回写不该把跑好的节点打回「待重算」
        if (JSON.stringify(prev) === JSON.stringify(value)) return;
        // 写通道同一条：参数变 ⇒ 这颗和下游变「待重算」（判据在 core-execution-status.markStaleFrom 一处）
        markStaleFrom(nodeId, Array.isArray(edges) ? edges : (edges?.value || []));
    }

    // M4-b：资产变体整组套用（与 onUpdateWidget 同一条 patchNodeData 写通道，一次写齐参数与变体来源）
    function onApplyAssetVariant(nodeId: string, variantId: string) {
        const vf = getVF();
        const node = (vf ? vf.findNode(nodeId) : null) || nodes.value.find((n: any) => n.id === nodeId);
        if (!node) return false;
        const bpVariant = blueprintVariantsOfNode(node).length ? findBlueprintVariantOfNode(node, variantId) : null;
        const variant = bpVariant || defaultAssetVariantRegistry().get(String(node.type || node.data?.nodeType || ''), variantId, node.data?.assetVersion);
        if (!variant) return false;
        const next = bpVariant ? applyBlueprintVariantToNode(node, bpVariant) : applyAssetVariant(node, variant as import('./shell-asset-variants.ts').AssetVariant);
        patchNodeData(nodeId, (d) => { Object.assign(d, next.data); });
        markStaleFrom(nodeId, Array.isArray(edges) ? edges : (edges?.value || []));
        return true;
    }

    // 1/Z6.2: 更新节点外观 (node.data.style)
    function onUpdateNodeStyle(nodeId: string, stylePatch: any) {
        patchNodeData(nodeId, (d) => {
            d.style = { ...(d.style || {}), ...stylePatch };
        });
        logger.info('[CanvasPanel] 更新节点外观:', nodeId, stylePatch);
    }

    // RightSidePanel 回调: 节点 data 整块补丁（齿轮菜单：参数界面备用参数 / 删除脚本）
    function onUpdateNodeMeta(nodeId: string, patch: Record<string, unknown>) {
        if (!nodeId || !patch || typeof patch !== 'object') return;
        patchNodeData(nodeId, (d) => { Object.assign(d, patch); });
        logger.info('[CanvasPanel] 更新节点元数据:', nodeId, Object.keys(patch).join(','));
    }

    // RightSidePanel 回调: 关闭面板
    function onClosePanel() {
        showRightPanel.value = false;
    }

    // NodeTitleBar 回调: 删除节点 (按 ID 数组)
    function onDeleteNodes(nodeIds: string[]) {
        const idSet = new Set(nodeIds);
        nodes.value = nodes.value.filter((n: any) => !idSet.has(n.id));
        edges.value = edges.value.filter((e: any) => !idSet.has(e.source) && !idSet.has(e.target));
    }

    // NodeTitleBar 回调: 复制节点
    function onDuplicateNodes(nodeIds: string[]) {
        // 修正（克隆件永远堆在画布左上角）：这里读的是 `src.position[0]/[1]`；而全仓库节点的 position 是 **{x, y}**（createNodeInstance / alignSelection；NodeTitleBar 包围盒都是这个形状）⇒ 两个下标恒为 undefined ⇒ `|| 0` ⇒ 每一份克隆；都落在 (30,30)。界面上读出来就是「Ctrl+D 之后节点凭空出现在左上角，还一个个叠着」；两种形状都收（老数据里万一存过数组的），但以对象形状为准
        const posOf = (p: any) => {
            if (Array.isArray(p)) return { x: Number(p[0]) || 0, y: Number(p[1]) || 0 };
            return { x: Number(p?.x) || 0, y: Number(p?.y) || 0 };
        };
        const newIds: string[] = [];
        for (const nid of nodeIds) {
            const src = nodes.value.find((n: any) => n.id === nid);
            if (!src) continue;
            // 深拷贝节点 (含 data), 偏移 30px —— 每一份克隆自带一份**新对象**的参数；与原件零共享（这条不许退化成浅拷贝：JSON 深拷贝在这里是唯一防线）
            const clonedData = JSON.parse(JSON.stringify(src.data || {}));
            clonedData.widgetValues = reactive(clonedData.widgetValues || {});
            const base = posOf(src.position);
            const newNode = {
                id: (src.type || 'node') + '_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
                type: src.type,
                position: { x: base.x + 30, y: base.y + 30 },
                data: clonedData,
                // 克隆出来的那一份才是用户接下来要动的东西：选中权交给新件、旧件交出去；与「粘贴」同一个口径（pasteClipboard 也是取消旧选中、选中新件）——；一边选中新件一边不选中，就是同一个「造出一批新节点」的动作给两种手感
                selected: true,
            };
            // 让位 + 取号一次办完（判据在 `graph-identity.ts` 一处，与拖出/粘贴/右键添加同一条）：名字按**屏上此刻念的那一串**让，不是按类型串让 —— 后者会把；`comfyui-nodes/load-image 2` 这种串念在屏上，而用户看到的是「加载图像」
            claimNewNode(newNode, nodes.value as any[]);
            nodes.value.push(newNode);
            newIds.push(newNode.id);
        }
        // 旧的让位：不然选区里同时有原件与克隆件，接下来按一下 Delete 会连原件一起删掉。
        if (newIds.length) {
            const fresh = new Set(newIds);
            nodes.value = nodes.value.map((n: any) => (fresh.has(n.id) ? n : (n.selected ? { ...n, selected: false } : n)));
        }
    }

    // 设置节点自定义颜色 (必须返回新数组触发 vue-flow 重渲染)；color 传 null = 清掉自定义色（双层拾色板那颗「恢复默认」格），回到类型默认色
    function onSetNodeColor(nodeId: string, color: string | null) {
        nodes.value = nodes.value.map((n: any) => {
            if (n.id !== nodeId) return n;
            const data = { ...n.data };
            if (color) data.color = color;
            else delete data.color;
            return { ...n, data };
        });
        logger.info('[CanvasPanel] 节点颜色设置:', nodeId, color);
    }

    // 用户手动选节点形状（属性栏「设置」页形状面板，Houdini 图3）：落 data.shape，走与设色同一条新引用口径；null = 清掉覆写回到类型默认形状。数据落点抽在 node-shape-registry.setNodeShapeData（有单测），这里只负责取 nodes 引用
    function onSetNodeShape(nodeId: string, shape: string | null) {
        nodes.value = setNodeShapeData(nodes.value, nodeId, shape)
        // 2026-12-18 用户实拍「改形状后线端点错位、要切页面再点回来才刷新」：
        // 形状一换端口锚点/数量就变，但 vue-flow 的 handleBounds 缓存只在节点盒子尺寸
        // 变化时自测（ResizeObserver），只改 data.shape 不触发 → 线停在旧坐标。等 DOM
        // 按新形状渲染后显式重测这一颗，端点当场跟上，无需切走再回来（同子图换接口的口径）。
        const vf = getVF();
        if (vf && typeof vf.updateNodeInternals === 'function') {
            nextTick(() => {
                try { vf.updateNodeInternals([nodeId]); }
                catch (e) { logger.warn('[CanvasPanel] 形状变更后把手重测没跑成', e); }
            });
        }
        logger.info('[CanvasPanel] 节点形状设置:', nodeId, shape);
    }

    // 与第一排（图标/端口点色）分开落：普通节点卡片与蓝图外壳各有一处 CSS 消费 --node-bg；null = 清掉，回到默认皮肤；同样必须新数组引用触发 vue-flow 重渲染（与上面同一口径）
    function onSetNodeBgColor(nodeId: string, color: string | null) {
        nodes.value = nodes.value.map((n: any) => {
            if (n.id !== nodeId) return n;
            const data = { ...n.data };
            if (color) data.bgColor = color;
            else delete data.bgColor;
            return { ...n, data };
        });
        logger.info('[CanvasPanel] 节点整体色设置:', nodeId, color);
    }

    // 切换 BYPASS 模式 (忽略节点)。接受单个 id 或一批 id（框选后整批操作）；与折叠那一颗同一口径：调用方给了显式目标值就照它刷，这里不再各自判方向；引擎侧读的是 node.data.bypass（applyBypass），所以这一格**必须**是新数组引用 ——；vue-flow 按数组引用重渲染，就地改 data 会让画布上的「已忽略」变灰状态不刷新
    function onToggleBypass(nodeId: string | string[], state?: boolean): boolean {
        const ids = new Set(Array.isArray(nodeId) ? nodeId : [nodeId]);
        if (ids.size === 0) return false;
        // 改判这条的**内容**（要防的事一字未松，还是「不许有第二份方向判据」）：旧默认是逐颗各自取反 —— 单颗等价，但快捷键那条路不走菜单，混合选区按一次就刷成；现在默认由叶子那份 batchNext 给：单颗的行为一字不变，混合选区整批「把这件事做完」
        const next = state === undefined
            ? batchNext(nodes.value.filter((n: any) => ids.has(n.id)), 'bypass')
            : state;
        nodes.value = nodes.value.map((n: any) => {
            if (!ids.has(n.id)) return n;
            return { ...n, data: { ...n.data, bypass: next } };
        });
        logger.info('[CanvasPanel] BYPASS 切换:', [...ids].join(', '), next);
        return next;
    }

    // snapshot 由调用方从 ui.executionResults 取这颗的上一轮结果（plain object）；data.frozenResults 存进工作流 JSON ⇒ 文件变大，与 Houdini 冻结同原理；新数组引用口径与 onToggleBypass 一致（vue-flow 才重渲染）
    function onFreezeNode(nodeId: string, snapshot: Record<string, unknown> | null): boolean {
        const has = snapshot && typeof snapshot === 'object' && Object.keys(snapshot).length > 0;
        if (!has) return false;
        nodes.value = nodes.value.map((n: any) => {
            if (n.id !== nodeId) return n;
            return { ...n, data: { ...n.data, frozen: true, frozenResults: { ...snapshot } } };
        });
        logger.info('[CanvasPanel] 节点冻结:', nodeId, Object.keys(snapshot!).length, '个口');
        return true;
    }
    function onUnfreezeNode(nodeId: string): boolean {
        nodes.value = nodes.value.map((n: any) => {
            if (n.id !== nodeId) return n;
            const data = { ...n.data };
            delete data.frozen;
            delete data.frozenResults;
            return { ...n, data };
        });
        logger.info('[CanvasPanel] 节点解冻:', nodeId);
        return true;
    }

    // 牌上四块斜切槽（bypass/lock/template/display）各自可点，点一下翻对应状态；与 onToggleBypass 同一口径（新数组引用 ⇒ vue-flow 重渲染），同一份判据不另立；display（2026-11-29 改）：不再是「运行态」那一格，而是**可保存的输出节点标记；（Houdini display flag 的同义：网络里「看这一颗的输出」）。它必须能落盘、能熄灭；否则用户点完屏上什么都不留 —— 那正是「假功能」的定义；⚠ display 是**互斥**的：Houdini 一个网络只认一颗输出节点，所以点亮一颗时；把别的 display 位一起清掉（不做多输出节点那种半成品语义）
    function onToggleNodeFlag(nodeId: string, flag: 'bypass' | 'locked' | 'muted' | 'display' | 'render' | 'selectableTemplate' | 'template'): boolean {
        const target = nodes.value.find((n: any) => n.id === nodeId);
        if (!target) return false;
        const next = !target.data?.[flag];
        nodes.value = nodes.value.map((n: any) => {
            const isTarget = n.id === nodeId;
            const data = { ...n.data };
            if (flag === 'display' && next && !isTarget && data.display) delete data.display;
            if (isTarget) {
                if (next) data[flag] = true;
                else delete data[flag];
            }
            return { ...n, data };
        });
        logger.info('[CanvasPanel] 旗标切换:', nodeId, flag, next);
        return next;
    }

    return {
        onUpdateNodes,
        onUpdateEdges,
        onUpdateNodeTitle,
        onUpdateWidget,
        onApplyAssetVariant,
        onUpdateNodeStyle,
        onUpdateNodeMeta,
        onClosePanel,
        onDeleteNodes,
        onDuplicateNodes,
        onSetNodeColor,
        onSetNodeBgColor,
        onSetNodeShape,
        onToggleBypass,
        onToggleNodeFlag,
        onFreezeNode,
        onUnfreezeNode,
    };
}
