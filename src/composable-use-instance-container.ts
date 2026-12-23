// saveSubgraph / logger 直接 import；解构名与原先一致 → onNodeContextMenu 与 NodeTitleBar 零改动。
// 修"创建口"三条断链（用户口径：要 Houdini HDA 那样的子工作流）：
// ① /api/subgraph/save 只回 {success,name} 而这里等 saved.uuid ⇒ 每次转换都抛且一字节没落盘（.aziya/subgraphs.json 一直是 {}）；后端已补 id/uuid。
// ② 旧引用 {type:'__blueprint__:'+id,...} 是空壳，isBlueprintUuid 只认真 UUID ⇒ 画布上连组件都找不到；现统一 `'容器'` + data.blueprintId。
// ③「存为蓝图」与「转成本页实例」原来各写收纳逻辑（一份带接口重映射一份不带）⇒ 现共读 harvest() 一处。
import type { Ref } from 'vue';
// 分组归属的判据只有一份（几何现算），收纳这里问它「这块框里的人是不是全在我选中的这批里」，
// 以及「套在里面的子框有哪几块」（groupFrameIds —— 搬父框必须连着搬它们）。
import { groupMemberIds, groupFrameIds } from './node-groups.ts';
import { saveSubgraph, syncBlueprint, loadBlueprintDefs } from './node-blueprint-manager.ts';
// 票 07：存成蓝图那一刻就把参数面板规格与版本封进定义，换机器只剩一份数据可搬。
import { sealBlueprintDef, writeBackBlueprintVersion, blueprintVersionDiff } from './node-blueprint-versioning.ts';
import { initialBlueprintHdaMeta, sealBlueprintHdaDef, readBlueprintHdaMeta, withBlueprintHdaMeta } from './blueprint-hda.ts';
// 「解散这个蓝图/子图」：摊平那一步的判据是纯函数（外面那些边怎么改写、哪些线无处可落），
// 放在这里就变成"读了源码说接了参数" —— 它要能被真数据喂进来证伪。
import { explodeContainer } from './node-subgraph-explode.ts';
// 壳的身份（唯一名 + 唯一 id）与拖出/克隆/粘贴同一条判据
import { claimNewNode } from './node-graph-identity.ts';
import {
  blueprintRefData,
  definitionFromContainer,
  findBlueprintDef,
  isBlueprintRef,
  unbundledContainerData,
} from './node-blueprint-ref.ts';
import { logger } from './core-logger.ts';

export interface InstanceContainerDeps {
    /** 画布节点 —— 收纳后整体替换 */
    nodes: Ref<any[]>;
    /** 画布连线 —— 收纳后整体替换 (外部边重连到容器端口) */
    edges: Ref<any[]>;
    /** 批量更新包装: 抑制 dirty watch */
    batchUpdate: (fn: () => void) => void;
    /** 状态条提示 */
    setStatus: (msg: string, kind?: string) => void;
    /**
     * 分组矩形（①）：收纳时把「整框都在选中里」的那几块搬进子图，其余从页面上撤掉。
     *
     * 为什么必须处理：把一组节点收进容器之后，原来圈着它们的那块矩形就变成一块**空框**
     * （里面的人已经进容器了，而矩形还留在页面上）—— 用户实拍里那块绿色的空框就是这个。
     * 更糟的是矩形此前是整页一份：下钻进去还看得见它、在里面拖它写回的也是外面那份。
     */
    readGroups?: () => unknown[];
    dropGroups?: (ids: string[]) => void;
}

/** 收纳出来的那份「候选容器」：内容与接口都算好了，只差决定它落成本页实例还是存成蓝图 */
interface Harvested {
    baseName: string;
    containerId: string;
    position: { x: number; y: number };
    /** 内容段 + 接口段（与蓝图定义同形，见 blueprint-ref 头注 ①） */
    subgraph: Record<string, unknown>;
    keepNodes: any[];
    keepEdges: any[];
    count: number;
    /** 整框都在选中里的分组矩形：搬进子图（①） */
    carriedGroupIds: string[];
}

export function useInstanceContainer(deps: InstanceContainerDeps) {
    const { nodes, edges, batchUpdate, setStatus } = deps;
    const readGroups = deps.readGroups;
    const dropGroups = deps.dropGroups;

    /**
     * 把「选中这几颗 + 它们之间的线」收成一颗容器该带的数据（接口端口按外部线现算）。
     * 两处调用者共读这一份，差别只在最后一步：本页存内容 vs 存成共享蓝图。
     */
    function harvest(nodeId?: string): Harvested | null {
        const selected = nodes.value.filter((n: any) => n.selected || (nodeId && n.id === nodeId));
        if (!selected.length) {
            setStatus('请先选中要收纳为子图的节点', 'warn');
            return null;
        }
        const selectedIds = new Set(selected.map((n: any) => n.id));
        const internalEdges = edges.value.filter((e: any) => selectedIds.has(e.source) && selectedIds.has(e.target));
        const baseName = selected[0]?.data?.label || ('子图_' + selected.length + '节点');
        const anchor = selected[0];
        const containerId = 'cont_' + Date.now().toString(36);
        const containerInputs: any[] = [];   // 外部 → 选中: 容器输入端口 { id, label, type, from }
        const containerOutputs: any[] = [];  // 选中 → 外部: 容器输出端口 { id, label, type, from }
        // 缺陷修复: 转换后原选中节点 id 消失, 「一端在选中集」的外部边若原样保留
        // → 指向不存在的节点 id → Vue Flow 报 "Edge source or target is missing" 且静默丢连线。
        // 这里把这些边重连到容器节点, 并为容器补对应接口端口 (输入/输出), 保持外部连线不丢失。
        // 端口必须记住**它接的是内部哪一个节点的哪一个把手**（`from`）。
        // 旧形状只按把手名去重（pid = e.targetHandle），于是「两颗内部节点都收 type:TEXT:STRING」
        // 会被并成一个壳端口、两根外部线重连到同一个把手 —— 转换那一刻就分不出谁是谁了，
        // 下钻里的连入块也画不出第二根线（这不是显示问题，是转换把连线关系弄丢了）。
        const portKey = (nid: unknown, handle: unknown) => `${String(nid ?? '')}|${String(handle ?? '')}`;
        const inByPort = new Map<string, string>();
        const outByPort = new Map<string, string>();
        const mintPortId = (handle: string, taken: Array<{ id?: unknown }>) => {
            const base = handle || 'port';
            let id = base;
            let n = 1;
            while (taken.some((p) => String(p?.id ?? '') === id)) id = `${base}_${n++}`;
            return id;
        };
        const keepEdges = edges.value
            .filter((e: any) => !(selectedIds.has(e.source) && selectedIds.has(e.target))) // 内部边已移入子图
            .map((e: any) => {
                if (selectedIds.has(e.target)) {
                    // 外部 → 选中: 一个「内部落点」一个壳端口（同名把手不同节点 = 两个端口）
                    const key = portKey(e.target, e.targetHandle);
                    let pid = inByPort.get(key);
                    if (!pid) {
                        pid = mintPortId(String(e.targetHandle || 'in'), containerInputs);
                        containerInputs.push({ id: pid, label: String(e.targetHandle || ('输入' + (containerInputs.length + 1))), type: 'STRING', linkIds: [], from: { nodeId: String(e.target), handle: String(e.targetHandle ?? '') } });
                        inByPort.set(key, pid);
                    }
                    return { ...e, target: containerId, targetHandle: pid };
                }
                if (selectedIds.has(e.source)) {
                    // 选中 → 外部: 同理记 from（连出块这一头才知道要交回的是哪一颗的哪个出口）
                    const key = portKey(e.source, e.sourceHandle);
                    let pid = outByPort.get(key);
                    if (!pid) {
                        pid = mintPortId(String(e.sourceHandle || 'out'), containerOutputs);
                        containerOutputs.push({ id: pid, label: String(e.sourceHandle || ('输出' + (containerOutputs.length + 1))), type: 'STRING', links: [], from: { nodeId: String(e.source), handle: String(e.sourceHandle ?? '') } });
                        outByPort.set(key, pid);
                    }
                    return { ...e, source: containerId, sourceHandle: pid };
                }
                return e; // 两端都在容器外 → 原样保留
            });
        const keepNodes = nodes.value.filter((n: any) => !selectedIds.has(n.id) && n.id !== containerId);
        // 分组矩形跟着它圈的人走（①）。判据只有「整框都在选中里」这一种才搬：
        // · 整框都在 ⇒ 这块框说的是这一层里的事，搬进子图，页面上撤掉（留着就是一块空框）；
        // · 只圈到一部分 ⇒ 留在页面上是对的（容器就站在原来那批人的位置上，几何现算的成员
        // 判据会自己把它改成"框里还剩谁"），不替用户删掉他还有一半在用的框；
        // · 本来就空的框 ⇒ 与这次收纳无关，一字不动。
        const all = Array.isArray(readGroups?.()) ? readGroups!() : [];
        const picked = new Set<string>();
        for (const g of all) {
            const members = groupMemberIds(nodes.value, g as never);
            if (!members.length) continue;
            if (members.every((id) => selectedIds.has(id))) {
                picked.add(String((g as { id?: unknown }).id ?? ''));
            }
        }
        // 套娃：搬走一块框时，套在它下面的子框（以及子框的子框）一起走 ——
        // 留下一块「父框不见了」的子框，就是用户实拍里那种没人认领的空框。
        // 子孙名单的判据不在这里再写一遍（lib/node-groups.ts:groupFrameIds 一份）。
        const expanded = new Set<string>();
        for (const id of picked) for (const fid of groupFrameIds(all, id)) expanded.add(fid);
        const carried: unknown[] = [];
        const carriedGroupIds: string[] = [];
        for (const g of all) {
            const id = String((g as { id?: unknown }).id ?? '');
            if (!id || !expanded.has(id)) continue;
            carried.push(g);
            carriedGroupIds.push(id);
        }
        return {
            baseName,
            containerId,
            position: { x: anchor?.position?.x || 0, y: anchor?.position?.y || 0 },
            subgraph: {
                id: 'sub_' + Date.now().toString(36),
                name: baseName,
                version: 1,
                inputs: containerInputs,
                outputs: containerOutputs,
                nodes: JSON.parse(JSON.stringify(selected)),
                links: JSON.parse(JSON.stringify(internalEdges)),
                groups: JSON.parse(JSON.stringify(carried)),
            },
            keepNodes,
            keepEdges,
            count: selected.length,
            carriedGroupIds,
        };
    }

    /** 转成本页的实例子图（内容住在这颗节点里，不入蓝图库）—— 语义与 nodes-14 V4 一字未改 */
    function onCreateInstanceContainer(nodeId?: string) {
        const h = harvest(nodeId);
        if (!h) return;
        const containerNode = {
            id: h.containerId,
            type: '容器',
            position: h.position,
            data: {
                nodeType: '容器',
                blueprintName: h.baseName,
                label: h.baseName,
                collapsed: false,
                inputs: (h.subgraph.inputs as unknown[]),
                outputs: (h.subgraph.outputs as unknown[]),
                widgetValues: null,
                subgraph: h.subgraph,
            },
        };
        batchUpdate(() => {
            // 壳也是"造出一颗新节点"：与拖出/克隆/粘贴同一条身份判据（唯一名 + 唯一 id，
            // 判据在 graph-identity.ts 一处）。正常图里 id 不撞 ⇒ 原样交回；真撞了才重编后一颗。
            nodes.value = [...h.keepNodes, claimNewNode(containerNode, h.keepNodes as never[])];
            edges.value = h.keepEdges;
        });
        // 搬进子图的那几块框要从页面上撤掉（留着就是一块谁都不圈的绿框 —— 用户实拍里那块）
        if (h.carriedGroupIds.length) dropGroups?.(h.carriedGroupIds);
        setStatus('已转换为实例子图: ' + h.baseName + ` (${h.count} 节点)`
            + (h.carriedGroupIds.length ? `，连同 ${h.carriedGroupIds.length} 块分组一起搬进去了` : '')
            + ', 双击可下钻编辑', 'success');
        logger.info('CanvasPanel', '转换为实例子图:', h.baseName, 'node=', containerNode.id);
    }

    /**
     * 存为蓝图（HDA 那条）：收纳 → POST 定义 → 原位摆一颗**引用**（文档里只带 blueprintId）。
     * 失败就说失败并把这一轮画布原样留着 —— 旧写法是"先改画布再等后端"，后端一抛，
     * 那几颗节点已经从屏上消失了而蓝图没存上（一次点击 = 一次丢节点）。
     */
    async function onConvertToSubgraph(nodeId?: string) {
        const h = harvest(nodeId);
        if (!h) return;
        const sealed = sealBlueprintDef(withBlueprintHdaMeta({ ...h.subgraph, name: h.baseName, version: 1 }, initialBlueprintHdaMeta('user', '1.0.0')));
        let saved: any = null;
        try {
            saved = await saveSubgraph(sealed, { name: h.baseName, display_name: h.baseName, category: '用户' });
        } catch (e: any) {
            setStatus('存为蓝图失败，画布没动: ' + (e?.message || e), 'error');
            logger.error('CanvasPanel', '存为蓝图失败:', h.baseName, e);
            return;
        }
        const id = saved?.id || saved?.uuid;
        if (!id) {
            setStatus('存为蓝图失败，画布没动: 后端没回这份蓝图的 id', 'error');
            logger.error('CanvasPanel', '存为蓝图缺 id:', h.baseName, saved);
            return;
        }
        const refNode = {
            id: h.containerId,
            type: '容器',
            position: h.position,
            data: blueprintRefData({
                ...sealed,
                id: String(id),
                name: h.baseName,
                display_name: h.baseName,
                category: '用户',
            } as any),
        };
        batchUpdate(() => {
            // 与上面实例子图那一条同一个口子：壳的名字要唯一（同一份蓝图存两次 ⇒ 屏上两行同名）。
            nodes.value = [...h.keepNodes, claimNewNode(refNode, h.keepNodes as never[])];
            edges.value = h.keepEdges;
        });
        if (h.carriedGroupIds.length) dropGroups?.(h.carriedGroupIds);
        setStatus(`已存为蓝图「${h.baseName}」(${h.count} 节点)`
            + (h.carriedGroupIds.length ? `，连同 ${h.carriedGroupIds.length} 块分组一起搬进去了` : '')
            + ' —— 节点库里能搜到它，这一颗是它的引用', 'success');
        logger.info('CanvasPanel', '存为蓝图:', h.baseName, 'id=', id);
    }

    /**
     * 「更新蓝图」：把这一颗（实例子图或已解锁的引用）的内容写回它对应的那份定义。
     * 认不出是哪份蓝图就直说，不新建一份同名的（同名两份 = 用户下次搜到两个，选哪个都是猜）。
     */
    async function onUpdateBlueprint(containerNode: any) {
        const data = containerNode?.data;
        if (!data) return false;
        const def = definitionFromContainer(containerNode, String(data.blueprintId || data.blueprintName || ''));
        const id = String(data.blueprintId || '');
        const name = String(data.blueprintName || def?.name || '');
        if (!def) {
            setStatus('这颗节点身上没有子图内容，写不回蓝图', 'warn');
            return false;
        }
        if (!id && !name) {
            setStatus('没有「要写回哪一份蓝图」的凭据 —— 它不是蓝图引用，也没有名字', 'warn');
            return false;
        }
        const sealed = sealBlueprintDef(def);
        const diff = blueprintVersionDiff(def, sealed);
        const breaking = diff.changes.some((c) => c.startsWith('移除参数：') || c.startsWith('移除输入口：') || c.startsWith('移除输出口：'));
        const written = sealBlueprintHdaDef(def, sealed, { breaking });
        try {
            const r = await syncBlueprint(id || name, name, written);
            const wb = writeBackBlueprintVersion(data, written);
            setStatus(`已把改动写回蓝图「${(r && r.name) || name || id}」v${data.bpVersion} —— ${wb.note}`, 'success');
            logger.info('CanvasPanel', '更新蓝图:', name || id, 'id=', r?.id || id);
            return true;
        } catch (e: any) {
            setStatus('写回蓝图失败: ' + (e?.message || e), 'error');
            logger.error('CanvasPanel', '写回蓝图失败:', name || id, e);
            return false;
        }
    }

    /**
     * 「从蓝图重载」：丢掉这一颗身上本地那份内容，回到定义那一份。
     * 找不到定义要说找不到 —— 「我没找到」与「定义里确实没有东西」的下一步动作相反。
     */
    async function onReloadFromBlueprint(containerNode: any) {
        const data = containerNode?.data;
        const id = String(data?.blueprintId || data?.blueprintName || '');
        if (!id) { setStatus('这颗不是蓝图引用，没有可重载的定义', 'warn'); return false }
        let defs: Record<string, unknown> = {};
        try {
            defs = (await (import('./node-blueprint-manager.ts')).then((m) => m.loadBlueprintDefs(true))).defs || {};
        } catch (e: any) {
            setStatus('取蓝图清单失败: ' + (e?.message || e), 'error');
            return false;
        }
        const def = findBlueprintDef(defs, id);
        if (!def) { setStatus('没找到这份蓝图: ' + id + '（可能被删了或换了名字）', 'error'); return false }
        batchUpdate(() => {
            const hit = nodes.value.find((n: any) => n.id === containerNode.id);
            if (!hit) return;
            hit.data = {
                ...hit.data,
                inputs: JSON.parse(JSON.stringify(def.inputs)),
                outputs: JSON.parse(JSON.stringify(def.outputs)),
                subgraph: JSON.parse(JSON.stringify(def)),
                bpVersion: def.version,
                bpParams: def.params ? JSON.parse(JSON.stringify(def.params)) : undefined,
                bpDefaults: def.defaults ? JSON.parse(JSON.stringify(def.defaults)) : undefined,
                bpAssetVersion: readBlueprintHdaMeta(def).assetVersion,
                bpNamespace: readBlueprintHdaMeta(def).namespace,
                bpHistory: readBlueprintHdaMeta(def).history,
                bpUpgrade: null,
            };
        });
        setStatus(`已从蓝图「${def.display_name || def.name}」重载（定义 version ${def.version}）`, 'success');
        return true;
    }

    /** 「解包成本页实例」：脱离蓝图，内容留在这颗节点上（Houdini 的 make editable 那一步） */
    function onUnbundle(containerNode: any) {
        const data = containerNode?.data;
        if (!isBlueprintRef(containerNode)) { setStatus('这颗已经是本页自己的实例了', 'info'); return false }
        // 没有内容段就**不办这件事**：旧写法照样跑下去 ⇒ 摘掉 blueprintId、塞一份 {} 进去、
        // 再说一句「已解包成本页实例」—— 用户得到一颗既不是引用也没有内容的空壳，
        // 而那句成功话把他唯一能回去的路（从蓝图重载）也标成了已完成。
        // 为什么现在可能没内容：引用落盘只留 blueprintId（stripBlueprintHydration），内容靠载图时
        // 水合；之前新建的那颗当场没有内容，旧构建里点这一件就会撞上。
        if (!data?.subgraph || !Array.isArray(data.subgraph.nodes) || !data.subgraph.nodes.length) {
            setStatus('这颗壳手上没有内容段，解包会摊出一颗空壳 —— 先右键「从蓝图重载」把定义水合上来，再解包', 'error');
            logger.warn('CanvasPanel', '解包被拒：没有内容段', String(containerNode?.id ?? ''));
            return false;
        }
        const sub = JSON.parse(JSON.stringify(data.subgraph));
        batchUpdate(() => {
            const hit = nodes.value.find((n: any) => n.id === containerNode.id);
            if (!hit) return;
            hit.data = { ...unbundledContainerData({ ...data, subgraph: sub }), subgraph: sub };
        });
        setStatus('已解包成本页实例：改动只在这颗身上，与蓝图无关了', 'success');
        return true;
    }

    /**
     * 「解散这个蓝图 / 子图」：把内容段里那几颗**摊回这一页**，壳从此不存在。
     * 与上一件分清（界面措辞也按这两句说）：解包 = 还是这一颗，只是脱离蓝图；解散 = 壳没了，
     * 里面的人回到页面，接在壳上的线跟着改写到真正那两颗上（判据在 subgraph-explode 一处）。
     * 蓝图定义不动 —— 解散的是这一页的这颗引用，别处照用。
     */
    function onExplodeContainer(containerNode: any) {
        const r = explodeContainer({
            container: containerNode,
            pageNodes: nodes.value as never[],
            pageEdges: edges.value as never[],
        });
        if (!r.ok) {
            // 摊不出去时画布一个字都不动（旧写法那种"先改再报错"= 一次点击丢几颗节点，见本文件头注①）
            setStatus('没能解散：' + r.reason, 'error');
            logger.warn('CanvasPanel', '解散被拒:', String(containerNode?.id ?? ''), r.reason);
            return false;
        }
        batchUpdate(() => {
            nodes.value = r.nodes as never;
            edges.value = r.edges as never;
        });
        const tail = r.unrouted.length
            ? `；${r.unrouted.length} 根接在参数格上的线没有落点，已剔除（${r.unrouted.map((u) => u.label).join('、')}）—— 那几格是里面那颗的可填字段，不是插座`
            : '';
        const dup = r.skipped.length ? `；${r.skipped.length} 颗与页上重名，没搬（${r.skipped.join('、')}）` : '';
        // 里面那几块**分组框**这一版不跟着摊出来（`r.groups` 算好了但这里不写）：页上的框有自己的
        // id 与几何判据（lib/node-groups.ts 一处），搬出来要先定"撞了算谁的"，那是另一张卡的事。
        // 在这里不说 = 他摆的框凭空消失；说出来 = 他知道下一步要自己重打（本仓那条老规矩：
        // 做不到的那半句必须自己讲，不许静默）。
        const box = r.groups.length ? `；里面那 ${r.groups.length} 块分组框暂时留在原处（这一版不搬，要搬得先定框 id 撞车算谁的）` : '';
        setStatus(`已解散：${r.moved} 颗回到这一页，蓝图本身还在库里${tail}${dup}${box}`, 'success');
        logger.info('CanvasPanel', '解散子图/蓝图:', String(containerNode?.id ?? ''), `${r.moved} 颗`, `剔线 ${r.unrouted.length}`, `跳过 ${r.skipped.length}`);
        return true;
    }

    /** 锁定/解锁一份引用 —— 解锁的落点是「改动可以写回共享定义」，措辞按这件事说 */
    function onToggleBlueprintLock(containerNode: any) {
        const hit = nodes.value.find((n: any) => n.id === containerNode.id);
        if (!hit || !isBlueprintRef(hit)) { setStatus('只有蓝图引用才有锁定这一说', 'info'); return false }
        const next = !hit.data.locked;
        batchUpdate(() => { hit.data.locked = next });
        setStatus(next
            ? '已锁定这份引用：双击进去只看得見内容，改动不会写回蓝图'
            : '已解锁：在这颗引用里改完退出，改动会写回那份共享蓝图（用它的页面一起变）', next ? 'info' : 'warn');
        return true;
    }

    return {
        onConvertToSubgraph,
        onCreateInstanceContainer,
        onUpdateBlueprint,
        onReloadFromBlueprint,
        onUnbundle,
        onExplodeContainer,
        onToggleBlueprintLock,
    };
}
