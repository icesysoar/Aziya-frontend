// @ts-nocheck
// standalone/components/group-layer.ts — 节点分组层（S5：Shift 多选 + 右键宽选成组）
// 功能：彩色分组矩形（节点下方）· 点标题条选中组内节点、拖动整组搬 · 右下角把手调大小 · 双击重命名 · 右键菜单。
// 为什么拆前后两层（用户三连报「组选不中/无菜单/不能调大小」）：vue-flow viewport z-index:4 铺满画布吃指针，
// 旧层 z1 收不到事件；矩形又不能抬到 4 以上（盖住节点）。后层 z3 画形状在节点底下，前层 z5 只有标题条/把手吃指针。
// 成员判据只有一份（lib/node-groups.ts:groupMemberIds），拖动/缩放后即时生效，不存第二份名单。

import { defineComponent, h, ref, computed, onUnmounted, watch } from 'vue';
// 右键菜单改用统一菜单渲染核心 (schema 见 menu-schema.ts)
import { renderMenuItems } from '../../../src/ui-menu-render.ts';
// ③: 分组的形状与「谁在里面」的判据只在 lib/node-groups.ts 一份（前后端共读）
// 套娃: 「拖这一块框要搬走哪些框 + 哪些节点」也在那一份里（父子是几何现算，不存 parentId）
import { groupMemberIds, groupHull, groupColorAt, groupDragSet, groupPaintOrder, childGroupCount, GROUP_COLORS, GROUP_HEADER_H, clampGroupSize } from '../../../src/node-groups.ts';
// 「整组忽略 / 整组运行」：批量方向与产出端判据都不在这里另写一份 ——
// 前者住 lib/batch-state.ts（节点浮窗菜单、右键菜单、这两颗钮共读同一个 batchNext），
// 后者住 workflow-engine/terminal-node.ts（「单独输出」那颗 ▶ 过的就是它）。
import { batchNext, batchAllOn } from '../../../src/core-batch-state.ts';
import { terminalIdsOf } from '../../../src/node-terminal-node.ts';

/**
 * 标题条的高度取自 lib 那一份（`GROUP_HEADER_H`）—— CSS 里刻意不写 height：
 * 两处各写一个数，就会有一个先改，表现是「看得见的条」与「抓得住、拖得动的条」不一样高。
 */
const HEADER_H = GROUP_HEADER_H;

function nextColor(index) {
    return groupColorAt(index);
}

export default defineComponent({
    name: 'GroupLayer',
    props: {
        groups: { type: Array, default: () => [] },
        nodes: { type: Array, default: () => [] },
        viewport: { type: Object, default: () => ({ x: 0, y: 0, zoom: 1 }), },
        /** 此刻被选中的**组**的 id（组是选区本身，不是「组里那些节点各自被选中」）*/
        selectedGroupId: { type: String, default: '' },
        /**
         * 这一块组框吃不吃交互。默认 true（编辑态一切照旧）。
         * 使用中/应用形态下画布给的现成判据是 `appCanvasActive`（CanvasPanel:359），
         * 那一档里 `nodesDraggable` / `elementsSelectable` / `nodesConnectable` 三条都已关 ——
         * 唯独组框这条是自己那三枚 handler（mousedown 选中+整组搬走、双击改名、右键菜单），
         * 不吃 vue-flow 那三个开关，于是「使用中点一下组框就能把整组连人带框搬走」从这三条锁的底下滑出去了。
         * 这里只做一件事：把入口关掉，**画面上仍照原样画**（框、组名、计数、旗标都不动）。
         */
        interactive: { type: Boolean, default: true },
    },
    emits: ['select-group', 'move-nodes', 'rename-group', 'recolor-group', 'ungroup', 'update-group',
        // 「我们的打组里面缺少整组忽略的功能可以在我画红框那里加一个按钮，然后加一个整组运行的按钮」）
        'toggle-group-bypass', 'run-group',
        'toggle-group-collapse'],
    setup(props, { emit }) {
        const dragState = ref(null);
        const contextMenu = ref(null);

        const transformStyle = computed(() => {
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            return {
                transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`,
                transformOrigin: '0 0',
            };
        });

        function getNodeById(id) {
            return props.nodes.find(n => n.id === id);
        }

        /**
         * 「这一块框是不是被选中」= 它自己是选区（`selectedGroupId`），**不是**组内节点的
         * `selected` 标志。用户 2026-10-02 的原话：「现在选中后变成了全选所有的节点，应该不是
         * 这样子的。你要学一下 ComfyUI」—— 前一夜我把落点做成了「点标题条 = 把框里每颗节点都
         * 标成选中」，于是每颗节点各自戴上选中环、顶部菜单写着「15 个节点」，那是把一件
         * 「选中了一个组」的事渲染成「选中了十五个节点」（§1.6 的反面：界面说的话与做的事不同）。
         * ComfyUI 的形状是：组的选区就是组自己；拖动标题条照样把里面的节点一起搬走
         * （用户上一轮明确要求「只要节点在框内，就受组控制」），但那些节点并不因此被选中。
         */
        /**
         * 拖动期间的**冻结成员**（2026-10-29 性能）：一帧 200ms 里有一块是组几何 ——
         * `groupMemberIds` 对每块框把 47 颗节点的中心都算一遍，5 块框 × 每帧 = 一帧几百次 nodeBox。
         * 归属判据仍然只有 lib/node-groups.ts 那一份；这里缓存的是「这次手势开始时算出来的那份」，
         * 手势一结束就清（松手后第一次渲染立刻按新位置重算）。拖组时也一样：矩形与成员一起走，
         * 冻结的名单就是这次要搬的那批人 —— 正是拖动开始时算出来的，不会错。
         */
        const draggingNow = computed(() => (props.nodes as Array<{ dragging?: boolean }>).some((n) => !!n && n.dragging))
        let frozenMembers: Map<string, string[]> | null = null
        watch(draggingNow, (on) => { if (!on) frozenMembers = null })
        function membersOf(group) {
            if (draggingNow.value) {
                frozenMembers = frozenMembers || new Map()
                const hit = frozenMembers.get(group.id)
                if (hit) return hit
                const ids = groupMemberIds(props.nodes, group)
                frozenMembers.set(group.id, ids)
                return ids
            }
            frozenMembers = null
            return groupMemberIds(props.nodes, group)
        }

        function isActive(group) {
            return !!props.selectedGroupId && group.id === props.selectedGroupId;
        }

        function styleOf(group, color) {
            return {
                left: group.x + 'px',
                top: group.y + 'px',
                width: group.width + 'px',
                // 折叠 = 只画标题条那一条。**数据里的矩形一格不动**：成员是几何现算的，
                // 真把矩形收薄「谁在里面」就当场改答案，展开时人会掉出去。
                height: (group.collapsed || group.minimized ? HEADER_H : group.height) + 'px',
                '--group-color': color,
            };
        }

        function onGroupMouseDown(e, group) {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            // 成员 = 这块矩形现在框住了谁（几何现算，不是建组那一刻的名单）。
            // 这份名单**只用于「拖这一组要搬走谁」**，不写进任何节点的 selected ——
            // 选区是这一块框自己（见 isActive 上方那段）。
            // 一次算出「要搬走的框 + 要搬走的节点」—— 被这块框套住的那些子框
            // 连带它们自己的节点都在名单里，所以拖外层时内层不再原地不动（那句「套娃不生效」）。
            const set = groupDragSet(props.groups, props.nodes, group.id);
            const memberIds = set.nodeIds;
            emit('select-group', group.id, memberIds);
            // 开始拖动：节点与矩形都按「起点 + 位移」算，拖动期间的重渲染不会累加误差
            const startX = e.clientX;
            const startY = e.clientY;
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            const zoom = vp.zoom || 1;
            const initialPositions = {};
            for (const nid of memberIds) {
                const n = getNodeById(nid);
                if (n) initialPositions[nid] = { x: n.position?.x || 0, y: n.position?.y || 0 };
            }
            const initialFrames = [];
            for (const fid of set.frameIds) {
                const g = props.groups.find((x) => x && x.id === fid);
                if (g) initialFrames.push({ id: fid, x: g.x, y: g.y });
            }
            dragState.value = {
                groupId: group.id,
                startX,
                startY,
                zoom,
                initialPositions,
                initialBounds: { x: group.x, y: group.y },
                initialFrames,
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp, { once: true });
        }

        // 浏览器的 mousemove 大约 100 次/秒，而屏幕只有 ~60 帧 ⇒ 每个事件都 emit 就是把每帧的
        // 工作白做 1.7 遍：move-nodes 要重建整条 nodes 数组、update-group 要重建 groups，
        // 两边各自拖着 vue-flow / pinia 把全部节点重新同步一次。48 节点的图上就是那一下的顿。
        // 形状：**事件只记最新坐标，真正 emit 一帧一次**；松手时立刻补最后一次 ——
        // 那一下不落地，框与节点就会停在差几个像素的位置上（那是另一种「拖不动」）。
        // jsdom 也提供 rAF，所以「五次事件只 emit 一次」这条是能在锁里数出来的（见 ⑦ 组）。
        let rafId = 0;
        let lastEvent = null;
        function scheduleFlush() {
            if (rafId) return;
            rafId = requestAnimationFrame(() => {
                rafId = 0;
                const e = lastEvent;
                lastEvent = null;
                if (!e) return;
                if (dragState.value) applyDrag(e);
                if (resizeState) applyResize(e);
            });
        }
        function cancelFlush() {
            if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        }

        /** 位移 = 「起点 + 屏幕差 ÷ zoom」；节点与矩形读同一个数，两份各算迟早差一帧 */
        function applyDrag(e) {
            const ds = dragState.value;
            if (!ds) return;
            const dx = (e.clientX - ds.startX) / ds.zoom;
            const dy = (e.clientY - ds.startY) / ds.zoom;
            const updates = {};
            for (const nid of Object.keys(ds.initialPositions)) {
                const pos = ds.initialPositions[nid];
                updates[nid] = { x: pos.x + dx, y: pos.y + dy };
            }
            emit('move-nodes', updates);
            // 矩形必须跟着走：旧形状只动节点，拖一次就变成「框还在、里面没人」，
            // 而那份框一旦落盘，重开看到的还是一个空框（用户读成「分组丢了」）。
            // 被套住的子框一起走 —— 只发自己那一块，就是「外层拖了、内层留在原地」。
            const frames = ds.initialFrames && ds.initialFrames.length
                ? ds.initialFrames
                : [{ id: ds.groupId, x: ds.initialBounds.x, y: ds.initialBounds.y }];
            for (const f of frames) {
                emit('update-group', f.id, { x: f.x + dx, y: f.y + dy });
            }
        }

        function onMouseMove(e) {
            if (!dragState.value && !resizeState) return;
            lastEvent = { clientX: e.clientX, clientY: e.clientY };
            scheduleFlush();
        }

        function onMouseUp() {
            // 松手这一下必须立刻落地（等下一帧就会差几个像素 —— 那是另一种「拖不动」）
            cancelFlush();
            const e = lastEvent;
            lastEvent = null;
            if (e && dragState.value) applyDrag(e);
            if (e && resizeState) applyResize(e);
            dragState.value = null;
            resizeState = null;
            document.removeEventListener('mousemove', onMouseMove);
        }

        // 把手只有右下角一颗，动作与 ComfyUI 一致：拖它 = 只改这块矩形的宽高，
        // 组里的节点**一个都不动** —— 归属由几何现算，放大就把新框住的节点收进来，
        // 缩小就把掉出去的松开。这里不许出现「顺手搬节点」，那是把一件事做成两件。
        let resizeState = null;
        function onResizeMouseDown(e, group) {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            resizeState = {
                groupId: group.id,
                startX: e.clientX,
                startY: e.clientY,
                zoom: vp.zoom || 1,
                width: group.width,
                height: group.height,
            };
            // 与拖动共用同一条 mousemove/mouseup 与同一份每帧合并 —— 两条路各一套计时器
            // 迟早一边合并一边不合并（那 1.7 倍的白做就从这条缝里回来）。
            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp, { once: true });
        }
        function applyResize(e) {
            const rs = resizeState;
            if (!rs) return;
            const size = clampGroupSize(
                rs.width + (e.clientX - rs.startX) / rs.zoom,
                rs.height + (e.clientY - rs.startY) / rs.zoom,
            );
            emit('update-group', rs.groupId, size);
        }

        /**
         * 双击改名：这里**不弹输入框**，只把意图报出去。
         * 弹窗与写回只住 CanvasPanel 一处（顶部菜单的重命名、右键的重命名、双击三条路都走
         * 同一个 handler）—— 各弹各的就会有一个入口忘记清空白名、或忘记过那道名字判据。
         */
        function onGroupDblClick(e, group) {
            e.stopPropagation();
            emit('rename-group', group.id);
        }

        function onGroupContextMenu(e, group) {
            e.preventDefault();
            e.stopPropagation();
            contextMenu.value = {
                x: e.clientX,
                y: e.clientY,
                group,
            };
            // 菜单开着的时候，点哪儿都该收起来（画布上别的右键会自己重开，那也先算「关掉了旧的」）。
            // 不挂这一条的表现就是用户说的那句：「点开后会卡死在那里，而且它上面的其他点击操作
            // 全部都是无效的」。
            document.addEventListener('pointerdown', onOutsidePointer, true);
            document.addEventListener('keydown', onMenuKey, true);
        }

        function onOutsidePointer(e) {
            const host = e && e.target;
            if (host && host.closest && host.closest('.alpha-context-menu')) return;   // 点菜单自己不算
            closeContextMenu();
        }

        function onMenuKey(e) {
            if (e && (e.key === 'Escape' || e.key === 'Esc')) closeContextMenu();
        }

        function closeContextMenu() {
            contextMenu.value = null;
            document.removeEventListener('pointerdown', onOutsidePointer, true);
            document.removeEventListener('keydown', onMenuKey, true);
        }

        /** 后层：只有可见矩形（画在节点底下，不吃指针） */
        function renderBody(group, idx, active) {
            const color = group.color || nextColor(idx);
            return h('div', {
                key: 'body-' + group.id,
                class: ['alpha-group', active ? 'is-active' : '', group.collapsed ? 'is-collapsed' : '', group.minimized ? 'is-minimized' : ''].filter(Boolean),
                style: styleOf(group, color),
            });
        }

        /** 前层：透明的定位盒 + 吃得动指针的标题条与把手（排在节点之上，不然点不到） */
        function renderChrome(group, idx, active) {
            const color = group.color || nextColor(idx);
            const folded = !!group.collapsed;
            const minimized = !!group.minimized;
            const memberNodes = membersOf(group)
                .map((id) => getNodeById(id))
                .filter((n) => !!n);
            const count = memberNodes.length;
            const kids = childGroupCount(props.groups, group.id);
            return h('div', {
                key: 'zone-' + group.id,
                class: ['alpha-group__zone', active ? 'is-active' : '', folded ? 'is-collapsed' : '', minimized ? 'is-minimized' : ''].filter(Boolean),
                style: styleOf(group, color),
            }, [
                h('div', {
                    class: 'alpha-group__header',
                    // 标题条落在矩形顶部那圈留白里：高度取自 lib 的最小高，两处不各写一个数
                    style: { height: HEADER_H + 'px' },
                    title: (count
                        ? `组「${group.name || '未命名组'}」· 框里 ${count} 个节点`
                          + (props.interactive ? '（点它选中这一块框，按住拖 = 整组搬走，双击改名）' : '（使用中：这一组只读）')
                        : `组「${group.name || '未命名组'}」· 这块框里现在没有节点（拖动它或调大它才会有）`)
                        // 套娃那句要说在前面：不说的话，拖一次才发现还带着别人走
                        + (kids ? ` · 里面还套着 ${kids} 块子框，拖这一层会带着它们一起走` : '')
                        // 折叠着的时候里面那几颗只是**屏上藏了**，不是不在这组里 —— 不说这一句，
                        // 用户看到的就是「一折叠，框里的数字还在数我看不见的东西」
                        + (folded && count ? ` · 折叠着：那 ${count} 颗只是先藏起来，一格都没离开这张图` : ''),
                    // 三枚入口一起吃 `interactive`（不吃的后果见上面那条 prop 的注释：使用中能整组搬走）。
                    // 用条件展开而不是"进函数再 return"：不绑事件 = 连 pointer 光标都不该给，
                    // 摆一个按下去什么都不会发生的把手就是假控件（本仓那条同一口径）。
                    ...(props.interactive ? {
                        onMousedown: (e) => onGroupMouseDown(e, group),
                        onDblclick: (e) => onGroupDblClick(e, group),
                        onContextmenu: (e) => onGroupContextMenu(e, group),
                    } : {}),
                }, [
                    h('span', { class: 'alpha-group__title' }, group.name || '未命名组'),
                    h('span', { class: 'alpha-group__count' }, count ? String(count) : '空'),
                    // 两颗钮（用户指着红框要的那一格）：
                    // · 方向判据不在这份组件里写第二遍 —— batchNext 与节点浮窗/右键菜单同一个函数；
                    // · 空框时两颗都**不出现**（摆一颗按下去什么都不会发生的钮 = 假控件，
                    // 而「这块框是空的」那件事上面那枚计数已经说了）；
                    // · mousedown 一律不吃到标题条 —— 否则点钮的那一下会顺手把整组拖走。
                    ...(props.interactive && count ? [renderGroupActions(group, memberNodes, count)] : []),
                    // 排在最右；它只改「画不画」，矩形与成员名单一个字都不动。
                    // 使用中不给（`interactive=false`）：不给入口就不画这颗钮 —— 与本文件上面那两句
                    // 「摆一颗按下去什么都不会发生的钮 = 假控件」是同一条口径，不是把它 disable 了留着。
                    props.interactive ? h('button', {
                        class: ['alpha-group__btn', 'alpha-group__btn--min'].filter(Boolean),
                        type: 'button',
                        title: minimized ? '还原这块框' : '最小化这块框（只留标题条）',
                        onMousedown: (e) => { e.stopPropagation(); },
                        onClick: (e) => { e.stopPropagation(); emit('update-group', group.id, { minimized: !minimized }); },
                    }, minimized ? '+' : '−') : null,
                    props.interactive ? h('button', {
                        class: ['alpha-group__btn', 'alpha-group__btn--collapse'].filter(Boolean),
                        type: 'button',
                        'aria-expanded': folded ? 'false' : 'true',
                        title: folded
                            ? (count ? `展开这一组：把藏起来的 ${count} 颗画回屏上` : '展开这一组')
                            : (count ? `折叠这一组：屏上只留这一条，里面的 ${count} 颗先藏起来（仍在图里，整图运行照旧算它们）` : '折叠这一组：只留这一条'),
                        onMousedown: (e) => { e.stopPropagation(); },
                        onClick: (e) => { e.stopPropagation(); emit('toggle-group-collapse', group.id, !folded); },
                    }, folded ? '▸' : '▾') : null,
                ]),
                // 折叠着没有身体可缩 ⇒ 那枚把手不画（摆一颗拖了什么都不会变的把手 = 假控件）
                // 使用中同样不给：能拖出尺寸变化 = 能改版面，与上面那三枚入口是一件事。
                props.interactive && !folded ? h('div', {
                    class: 'alpha-group__resize',
                    title: '拖动调整这块框的大小（框里的节点跟着框的归属走）',
                    onMousedown: (e) => onResizeMouseDown(e, group),
                    onContextmenu: (e) => onGroupContextMenu(e, group),
                }) : null,
            ]);
        }

        /**
         * 「整组忽略 / 整组运行」那一对钮。
         * 运行那颗的终点集合走 terminalIdsOf（与节点浮窗 ▶ 同一个判据）：框里混着过程节点时，
         * 按下去跑的是那几颗产出端与它们的祖先，不是「把框里每颗再跑一遍」。
         */
        function renderGroupActions(group, memberNodes, count) {
            const ids = memberNodes.map((n) => String(n.id));
            const nextBypass = batchNext(memberNodes, 'bypass');
            const allOn = batchAllOn(memberNodes, 'bypass');
            const runIds = terminalIdsOf(memberNodes);
            const stop = (e) => { e.stopPropagation(); };
            return h('span', { class: 'alpha-group__actions', onMousedown: stop }, [
                h('button', {
                    class: ['alpha-group__btn', 'alpha-group__btn--bypass', allOn ? 'is-on' : null].filter(Boolean),
                    type: 'button',
                    title: allOn
                        ? `取消忽略：这块框里的 ${count} 颗都恢复执行`
                        : `整组忽略：这一轮不执行框里的 ${count} 颗，接线跨过它们（下游仍拿得到真上游的值）。`
                          + (nextBypass ? '' : '（部分已经忽略着，再点一次会整组恢复）'),
                    onClick: (e) => { stop(e); emit('toggle-group-bypass', group.id, ids, nextBypass); },
                }, allOn ? '取消忽略' : '忽略'),
                h('button', {
                    class: ['alpha-group__btn', 'alpha-group__btn--run', runIds.length ? null : 'is-off'].filter(Boolean),
                    type: 'button',
                    disabled: runIds.length === 0,
                    title: runIds.length
                        ? `整组运行：只跑框里那 ${runIds.length} 颗产出端与它们各自的祖先（共 ${count} 颗里其余的过程节点不单独跑）`
                        : '这块框里没有产出端节点（存图 / 出文 / 主流程那一类），跑它没有终点 —— 先把产出端拖进框里',
                    onClick: (e) => { stop(e); if (runIds.length) emit('run-group', group.id, runIds); },
                }, '▶ 运行'),
            ]);
        }

        function renderContextMenu() {
            if (!contextMenu.value) return null;
            const g = contextMenu.value.group;
            // 菜单项走统一 schema, 渲染复用 menu-render.js (与 CanvasPanel/顶栏同一套)
            const items = [
                { label: '重命名', action: () => onGroupDblClick({ stopPropagation: () => {} }, g) },
                // 档位取 lib 里那一份配色表，不在这里另抄一组。
                {
                    label: '组颜色',
                    submenu: GROUP_COLORS.map(c => ({
                        label: c,
                        color: c,
                        action: () => emit('recolor-group', g.id, c),
                    })),
                },
                null, // 分隔线
                // 折叠与那枚钮同一个 emit、同一个写口 —— 两条路做出不同的事就是「同一件事两种结果」
                {
                    label: g.collapsed ? '展开这一组' : '折叠这一组',
                    action: () => emit('toggle-group-collapse', g.id, !g.collapsed),
                },
                { label: '取消分组', danger: true, action: () => emit('ungroup', g.id) },
            ];
            return h('div', {
                class: 'alpha-context-menu',
                style: {
                    position: 'fixed',
                    left: contextMenu.value.x + 'px',
                    top: contextMenu.value.y + 'px',
                    zIndex: 10000,
                    // **必须显式吃指针**：本组件挂在 `.alpha-group-layer`（`pointer-events:none`，
                    // 为了让点击穿到节点上）里面，而 CSS 的 pointer-events 是继承的 ——
                    // 不写这一行，菜单在真浏览器里就是一块看得见、点不动的浮层。
                    // jsdom 不做命中测试，所以这条只有他实测得出来（我 ⑦ 组里那两条「点色板
                    // 出 recolor-group」的用例在 jsdom 里一直是绿的，正是这个盲区）。
                    pointerEvents: 'auto',
                },
                onClick: (e) => e.stopPropagation(),
                onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
            }, renderMenuItems(items, closeContextMenu));
        }

        // 组件被换图/切标签拆掉时，挂在 document 上的三条监听必须走同一个收口路径 ——
        // 留着就是「画布已经换了一张图，而它还在响应我在全局按下的鼠标」。
        onUnmounted(() => {
            closeContextMenu();
            cancelFlush();
            document.removeEventListener('mousemove', onMouseMove);
            dragState.value = null;
            resizeState = null;
        });

        return () => {
            /**
             * 画序按面积（大块先画、小块后画 ⇒ 内层框压在父框之上，标题条才抓得住），
             * 但**色档仍按它在数据里原本的位次** —— 重排只为层叠，不该顺手给谁换个颜色。
             * 两层共用这一份（两遍映射迟早一边一个顺序：看得见的那层压着、抓得住的那层在下面）。
             */
            const painted = groupPaintOrder(props.groups).map((g) => ({
                g,
                idx: props.groups.findIndex((x) => x && x.id === g.id),
            }));
            return h('div', { class: 'alpha-group-layer' }, [
                // 前后两层共用同一个视口变换（两份 transform 算式迟早漂移 → 一次算好交两边）
                h('div', {
                    class: 'alpha-group-layer__back',
                    style: transformStyle.value,
                }, painted.map(({ g, idx }) => renderBody(g, idx, isActive(g)))),
                h('div', {
                    class: 'alpha-group-layer__front',
                    style: transformStyle.value,
                }, painted.map(({ g, idx }) => renderChrome(g, idx, isActive(g)))),
                renderContextMenu(),
            ]);
        };
    },
});

/**
 * 由选中的节点建一个分组框。
 * ③: 这里**不再存 nodeIds** —— 「组里有谁」由矩形与节点几何现算
 * （判据 lib/node-groups.ts:groupMemberIds）。存名单就是第二份真相：拖动节点、
 * 删除节点、导入换图都只动名单一边，实测表现是「框还在、里面没人」而界面说不出。
 */
export function createGroup(selectedNodes, existingGroups = []) {
    const box = groupHull(selectedNodes || []);
    if (!box) return null;
    return {
        id: 'group_' + Date.now(),
        name: '组 ' + (existingGroups.length + 1),
        color: nextColor(existingGroups.length),
        ...box,
    };
}
