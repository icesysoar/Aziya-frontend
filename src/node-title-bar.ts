// @ts-nocheck
        //；节点选中浮窗：单选与组共用同心圆 + 外圈按钮的扇形菜单；多选走右键菜单（不摆环）；圆心 = 节点中心，盘/环/底座垫在节点与端口之下；节点环槽位（指南针角）45 display / 135 template / 225 lock / 270 info / 315 bypass，组模式 45 / 225 / 315；尺寸与几何真源见 FLAG_ACTS 与 node-ring-geometry.ts；v30（2026-11-29）：环上**只留四面旗**（bypass / lock / template / display）+ 信息格；点击只派发与牌面槽位同一个 window 事件 ⇒ 与牌面共用 CanvasPanel 的唯一写口

import { defineComponent, h, ref, computed, watch, onMounted, onBeforeUnmount, Teleport } from 'vue';
// 组的色板与 GroupLayer / CanvasPanel / lib 共读同一份 —— 本文件再抄一组就会有两套档位；⚠ 这个 import 是测试跑出来的：本文件带 `@ts-nocheck`，「用了符号没 import」类型闸根本；看不见（的 jobMark、的 isApiKeyMask 同一族），运行到展开色板那一步才炸
import { GROUP_COLORS, DEFAULT_COLORS } from './node-groups.ts';
// 扇形菜单悬停触发 + 持久环判据（1:1 抄 Houdini nodegraphdisplay.py / nodegraph.py / flags.html）
import { NODE_RING_HOVER_DELAY_MS, planRingHover, nodeHaloForNode, ringAllowedAtZoom } from './node-ring-hover.ts';
import { useOverlayDismiss } from './ui-overlay-manager.ts';
// 浮窗外圈几何（圆盘/紫芯/扇区带比例）唯一真源，数值来自 Houdini 21 原文与截图测量
import { RING_FLYOUT } from './node-ring-geometry.ts';
// 节点报错判据与信息格错误三角共用同一份（节点模式/应用模式/扇形菜单同源）
import { nodeHasErrorState } from './node-info.ts';
// 下钻视图里的接口伪节点（Sub-Network Input / Output #N）：特殊对象，不吃普通节点的扇形环（用户 2026-12-25）
import { isInterfaceNodeId } from './node-subgraph-interface.ts';
// 节点名显示口径（绝对英文名/自定义名）——扇形环打开时顶部幽灵层复用同一份判据
import { nodeDisplayNames } from './node-content.ts';
// 「这一型是产出端」的判据（terminalIdsOf）不住这一层了：收成 5 格扇形之后这一层没有 ▶；判据的两位消费者是节点右键「单独输出」与组标题条那颗运行钮。

export default defineComponent({
    name: 'NodeFloatingMenu',
    props: {
        nodes: { type: Array, default: () => [] },
        nodeDefs: { type: Object, default: () => ({}) },
        viewport: { type: Object, default: () => ({ x: 0, y: 0, zoom: 1 }) },
        // Houdini Show Ring 档位：always / atOrBelow / never；atOrBelow 时 zoom <= ringShowBelow 才弹环。
        // 缺省 always 保持现网行为（5 个交互缺口里 Show Ring 阈值这一条补上，默认档不变）。
        // 设置面板的 renderSelect 会把 value String 化，故放宽为 Number|String，闸内 Number() 归一。
        ringShow: { type: String, default: 'always' },
        ringShowBelow: { type: [Number, String], default: 1 },
        /* v27.3 选中身份版本号（CanvasPanel 的 onSelectionChange 每次 bump）；为什么必须要有：`update:nodes` 事件在「纯选中切换」时并不发；nodes[].selected 的响应式通知在热切换（已选中 A → 点 B）上整条沉默 ——；没有它，menuBox 与扇形/装饰几何全部冻结在上一选区（2026-10-30 浏览器实测）；menuBox 顶部 void 读它注册依赖：选中一变 ⇒ 盒与几何整体重算 */
        selectionRev: { type: Number, default: 0 },
        /* 此刻被选中的**分组**（没有就是 null）；组是一种独立的选区，不是「组里那些节点的别名」—— 用户 2026-10-02 原话：「现在选中后变成了全选所有的节点，应该不是这样子的。你要学一下 ComfyUI」；所以这块菜单在组模式下只给组自己的三个动作，节点级批量项一概不出现 */
        group: { type: Object, default: null },
    },
    emits: [
        // v11：只留**扇形真会发**的那几条。v10 之前这里还挂着 update-node-title；toggle-collapse / delete-nodes / duplicate-nodes / toggle-bypass；convert-to-subgraph / run-to-nodes —— 六项动作删掉后一条都不会再 emit；声明留着就是「没有生产者的皮肤」（父组件那侧也一并删了监听）
        'set-node-color',
        // 与第一排（图标/端口色 data.color）分开落，普通节点与蓝图外壳各自消费。
        'set-node-bg',
        'open-node-page',
        // 与右键菜单同一条路（useInstanceContainer.onCreateInstanceContainer）。
        'convert-instance',
        // 方向判据 batchNext 与右键菜单同源（lib/batch-state.ts 那一份）；克隆退回；右键菜单 / Ctrl+D（useNodeOperations.onDuplicateNodes 路线不变）；⚠ v30 起本组件不再 emit 'toggle-bypass'：环上四面旗统一走；`alpha-node-flag-toggle` 事件桥（与牌面槽位同一条路），批量忽略只剩右键菜单一个入口
        'toggle-bypass',
        // 组模式三项 —— 与组自己的右键菜单、双击标题条同一个落点（改名 / 上色 / 拆框）
        'rename-group',
        'recolor-group',
        'ungroup',
    ],
    setup(props, { emit }) {
        const selectedNodes = computed(() => props.nodes.filter(n => n.selected));
        const selectedSingleNode = computed(() => selectedNodes.value.length === 1 ? selectedNodes.value[0] : null);
        // 批量动作的作用域：整个选区的 id（单选时就是那一颗，形状与多选同一条路）。
        const selectedIds = computed(() => selectedNodes.value.map(n => n.id));
        const showColorPicker = ref(false);
        // 扇形环的色板：点环外/画布别处、Esc、或打开别的菜单时收起（与全壳浮层同一关闭口径）。
        useOverlayDismiss({
            id: 'ring-color-picker',
            kind: 'palette',
            active: () => showColorPicker.value,
            root: () => document.querySelector('.sel-ring__picker'),
            trigger: () => document.querySelector('.sel-menu-root'),
            onDismiss: () => { showColorPicker.value = false; },
        });
        // ── 扇形菜单（Houdini node ring）交互状态 ─────────────────────────────
        // 指针悬停节点 → 记 hoverId；100ms 后才把 fanOpen 置 true（Houdini PendingDecorateAction 0.1s）；
        // Ctrl 立即显示；指针在环/扇形上保持；离开到背景关。与选中无关（选中不再负责弹菜单）。
        const hoverNodeId = ref<string | null>(null);
        const fanOpen = ref(false);
        let hoverTimer: ReturnType<typeof setTimeout> | null = null;
        // Show Ring 闸：viewport.zoom 与档位合成一个只读 gate，喂给 planRingHover 第三参。
        // 档位值只在此归一（判据不留两份）；非法 zoom 回 1，与 viewport 缺省一致。
        const ringGateRef = computed(() => {
            const mode = props.ringShow === 'never' || props.ringShow === 'atOrBelow' ? props.ringShow : 'always';
            const z = Number(props.viewport && (props.viewport as any).zoom);
            return { mode, threshold: Number(props.ringShowBelow) || 1, zoom: Number.isFinite(z) && z > 0 ? z : 1 };
        });
        const hoveredNode = computed(() => {
            const id = hoverNodeId.value;
            if (!id) return null;
            return (props.nodes || []).find((n) => String(n?.id) === String(id)) || null;
        });
        // 持久环的主人：带蓝色显示旗的节点（Houdini 显示/渲染旗环常显，与悬停无关）。
        // 2026-12-27 用户裁定：HDA 与普通节点同一套扇形环（HDA 只是能装更多内容）；
        // 只有接口伪节点（Sub-Network Input/Output #N）是特殊对象，不画
        const flaggedNode = computed(() => {
            for (const n of (props.nodes || [])) {
                if (isInterfaceNodeId(n && n.id)) continue;
                const halo = nodeHaloForNode(n && n.data);
                if (halo.disc) return n;
            }
            return null;
        });
        // 换选区就把色板收起来 —— 上一颗节点开着色板换到下一颗，色板会指向错的节点。
        watch(selectedIds, () => { showColorPicker.value = false; });
        // zoom 变化要重新判闸：放大越过 Show Ring Below 时环必须当场收（不等下一次 mousemove）。
        // 只在闸关闭时收；闸仍允许时什么都不做（否则正常缩放会把正开着的环误关）。
        // 复用 onRingMove 的同一判据（判据不留两份）——传空 target 伪事件走 other/闸关闭分支。
        watch(() => ringGateRef.value.zoom, () => {
            const g = ringGateRef.value;
            if (!ringAllowedAtZoom(g, g.zoom)) onRingMove({ target: null, ctrlKey: false } as unknown as MouseEvent);
        });
        // 选区只会有一个主人：一旦有节点被选中，菜单就交回节点（CanvasPanel 那侧同时清掉；selectedGroupId，两处判据读的是同一份 nodes.selected）
        const groupMode = computed(() => !!props.group && selectedNodes.value.length === 0);

        // ── 落定校验（v7.1 起）───────────────────────────────────────────────；环的位置在渲染那一刻从 menuBox 现量取，但渲染可能；发生在「拖拽途中 / 展开动画中」—— DOM 还在飞，量到的是中途值，而之后；未必再有任何响应式变化触发重渲染（E2E 实证：盘冻结在拖拽途中位置 44px）；办法：每次渲染后下一帧重算一次几何，key 变了才补一次重渲染；稳定即停
        const renderTick = ref(0);
        let lastLayoutKey = '';
        let settlePending = false;
        function scheduleSettleCheck() {
            // 一帧只许挂一枚：渲染途中反复 schedule 会把 rAF 队列堆成几十枚；每枚都读几何、都可能 bump，落定校验自己变成抖动源
            if (settlePending) return;
            settlePending = true;
            requestAnimationFrame(() => {
                settlePending = false;
                const g = fanGeom();
                if (!g) return;
                const key = `${Math.round(g.cx)},${Math.round(g.cy)},${Math.round(g.rIn)},${Math.round(g.rOut)}`;
                if (key !== lastLayoutKey) {
                    lastLayoutKey = key;
                    renderTick.value++;
                }
            });
        }


        function getNodeDef(node) {
            if (!node) return null;
            return props.nodeDefs[node.type] || null;
        }

        function getNodeWidth(node) {
            if (!node) return 180;
            return node.dimensions?.width || node.data?.width || node.data?.initialWidth || 180;
        }

        // 兜底盒的高与宽同一族读法（dimensions 真身优先）；80 与 CanvasPanel 连线锚点；那条算式同一个兜底数，不另立一档
        function getNodeHeight(node) {
            if (!node) return 80;
            return node.dimensions?.height || node.data?.height || node.height || 80;
        }

        // 扇形动作的作用者：悬停中的节点优先（Houdini node ring 跟着指针所指节点走），退回单选（组/遗留调用）
        const ringTarget = computed(() => {
            const t = hoveredNode.value || selectedSingleNode.value;
            if (t && isInterfaceNodeId(t.id)) return null;
            return t;
        });
        function onSetColor(color) {
            if (ringTarget.value) emit('set-node-color', ringTarget.value.id, color ?? null);
            showColorPicker.value = false;
        }
        // 第二排：节点整体色。null = 清掉自定义色，回到默认皮肤（画板上的「无色」格）。
        function onSetNodeBg(color) {
            if (ringTarget.value) emit('set-node-bg', ringTarget.value.id, color ?? null);
            showColorPicker.value = false;
        }
        /** 当前环上节点的两路颜色读数（点亮「正在用的那格」用；没有目标就都不亮） */
        const curIconColor = computed(() => (ringTarget.value?.data?.color || null) as string | null);
        const curBgColor = computed(() => (ringTarget.value?.data?.bgColor || null) as string | null);

        // ── Houdini node ring 悬停接线 ─────────────────────────────────────────
        // 事件源：document mousemove（节点/扇形/背景）；判据全在纯函数 planRingHover 里。
        // 环已打开时，指针从节点走到按钮带要穿过两者之间的空隙 —— 把「已悬停节点中心 → rOut」
        // 的圆域也算作 fan（保持不关），否则 100ms 打开的环一移向按钮就关，点不到。
        function ringHoverInput(e: MouseEvent): any {
            const t = e.target as Element | null;
            if (t && t.closest && t.closest('.sel-menu-root, .sel-decor-root')) return { kind: 'fan' };
            const nodeEl = t && t.closest ? t.closest('.vue-flow__node') : null;
            const id = nodeEl ? nodeEl.getAttribute('data-id') : null;
            if (id) return isInterfaceNodeId(id) ? { kind: 'other' } : { kind: 'node', nodeId: String(id), ctrl: !!e.ctrlKey };
            if (fanOpen.value && hoveredNode.value) {
                const pane = document.querySelector('.vue-flow__pane');
                const b = boxForNode(hoveredNode.value);
                const g = geomFromBox(b);
                if (pane && pane.getBoundingClientRect && g) {
                    const pr = pane.getBoundingClientRect();
                    const x = e.clientX - pr.left, y = e.clientY - pr.top;
                    if (Math.hypot(x - g.cx, y - g.cy) <= g.rOut + 6) return { kind: 'fan' };
                }
            }
            return { kind: 'other' };
        }
        function onRingMove(e: MouseEvent) {
            const cur = { hoverId: hoverNodeId.value, open: fanOpen.value };
            const ringGate = ringGateRef.value;
            const plan = planRingHover(cur, ringHoverInput(e), ringGate);
            // zoom 越过阈值：计划要求收环时连计时器一起清，避免计时器到点又把环弹回来
            if (!ringAllowedAtZoom(ringGate, ringGate.zoom) && hoverTimer) {
                clearTimeout(hoverTimer);
                hoverTimer = null;
            }
            const next = plan.state;
            const changed = next !== cur;
            if (hoverTimer && (plan.timer === 'start' || changed)) {
                clearTimeout(hoverTimer);
                hoverTimer = null;
            }
            hoverNodeId.value = next.hoverId;
            fanOpen.value = next.open;
            if (plan.timer === 'start') {
                const wantId = next.hoverId;
                hoverTimer = setTimeout(() => {
                    hoverTimer = null;
                    if (hoverNodeId.value === wantId) fanOpen.value = true;
                }, NODE_RING_HOVER_DELAY_MS);
            }
        }
        function onRingLeave() {
            if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
            hoverNodeId.value = null;
            fanOpen.value = false;
            showColorPicker.value = false;
        }
        // 其他弹层一开，环就收（Houdini：同一时刻只有一个弹层，用户 2026-12-18 裁定）。
        // 右键菜单 / 画布 / 节点的 contextmenu 都会冒泡到 document，挂这里最省事也最全。
        function onOtherMenuOpened() {
            if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
            hoverNodeId.value = null;
            fanOpen.value = false;
            showColorPicker.value = false;
        }
        onMounted(() => {
            document.addEventListener('mousemove', onRingMove);
            document.addEventListener('mouseleave', onRingLeave);
            document.addEventListener('contextmenu', onOtherMenuOpened);
        });
        onBeforeUnmount(() => {
            document.removeEventListener('mousemove', onRingMove);
            document.removeEventListener('mouseleave', onRingLeave);
            document.removeEventListener('contextmenu', onOtherMenuOpened);
            if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
        });

        // 选区包围盒（屏幕坐标）：环的圆心与半径都从这里出。
        /* 浮层那一条的高度（横条时代的遗留量）；⚠ 2026-11-02 搬运单元 B 时，这一枚定义被我随冲突块一起丢了，但下面 `menuBox`；的两句 `... - MENU_H - 8` 还在用它 ⇒ 渲染函数直接 `MENU_H is not defined`；你屏上看到的正是那颗「主视图渲染出错」。定义补回、用法不动：环形菜单时代 `menuBox` 只剩**数据盒**这一职（组与 DOM 量不到时兜底）；它的 top 仍要给一条横条留位，所以这个数还是 42 */
        const MENU_H = 42;
        const menuBox = computed(() => {
            // v27.3：选中身份变 ⇒ 盒必须重算。`update:nodes` 在纯选中切换时不发、；selected 的响应式通知在热切换（已选中 A → 点 B）上整条沉默 —— 这里；void 读版本号 prop 注册依赖：CanvasPanel 每次 onSelectionChange bump；⇒ 本 computed 整体重算 ⇒ 渲染重跑，几何从 DOM 实时读，跑一次就对
            void props.selectionRev;
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            const zoom = vp.zoom || 1;
            // 兜底盒必须是**真盒**（minX/minY/maxX/maxY，本地系 = flow×zoom + vp，与；而 domSelectBox 在 DOM 还没贴上 .selected 的那一拍（多选→再选另一颗的热切换）；拿它当盒用 ⇒ maxX/minX 读成 undefined ⇒ 整把扇形几何 NaN ⇒ 嵌套 svg 的；width/height/x/y 落成非法值被浏览器当 auto ⇒ 槽位图标铺满全幅（用户实拍的巨幅怪图标）
            const toLocal = (x: number, y: number, w: number, h: number) => ({
                minX: x * zoom + (vp.x || 0),
                minY: y * zoom + (vp.y || 0),
                maxX: (x + w) * zoom + (vp.x || 0),
                maxY: (y + h) * zoom + (vp.y || 0),
            });
            if (groupMode.value) {
                const g = props.group as { x: number; y: number; width: number; height: number };
                const box = toLocal(g.x || 0, g.y || 0, g.width || 0, g.height || 0);
                return { ...box, left: (box.minX + box.maxX) / 2, top: box.minY - MENU_H - 8 };
            }
            const list = selectedNodes.value;
            if (list.length === 0) return null;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const n of list) {
                const x = n.position?.x || 0;
                const y = n.position?.y || 0;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x + getNodeWidth(n) > maxX) maxX = x + getNodeWidth(n);
                if (y + getNodeHeight(n) > maxY) maxY = y + getNodeHeight(n);
            }
            const box = toLocal(minX, minY, maxX - minX, maxY - minY);
            return { ...box, left: (box.minX + box.maxX) / 2, top: box.minY - MENU_H - 8 };
        });

        /* 画布可视区（**本地坐标**）。本组件所有 left/top 都是「画布容器本地系」——；menuBox = flow*zoom + vp.x，原点 = pane 左上；按钮挂在 .sel-menu-root；（absolute inset:0，覆盖 pane 同一块）。而 getBoundingClientRect 量出来；是 client 系 —— 两系之间横着 pane 的偏移（实测 np-canvas 在 (240,48)）；不转系的话右钳恒不咬合（本地 x 上限 1040，钳到 client 1276 等于没钳）；环形菜单照样钻进右侧属性面板 —— 2026-10-28 穿模实证的真正根因；边界来源：pane rect 为本地原点基准；右侧属性面板是浮在画布上的覆盖层；可见画布右界 = 面板左缘；另带回小地图 .alpha-minimap 左/上界（本地系）；调用方对落入其范围的元素做避让。pane 取不到再退根容器 / 整窗 */
        function canvasBounds() {
            const mmEl = document.querySelector('.alpha-minimap');
            const mmR = mmEl && mmEl.getBoundingClientRect ? mmEl.getBoundingClientRect() : null;
            const pane = document.querySelector('.vue-flow__pane');
            if (pane && pane.getBoundingClientRect) {
                const pr = pane.getBoundingClientRect();
                const bx = pr.left, by = pr.top;
                const out = {
                    left: 0, right: pr.right - bx, top: 0, bottom: pr.bottom - by,
                    mmLeft: mmR ? mmR.left - bx : 0, mmTop: mmR ? mmR.top - by : 0,
                };
                const rsp = document.querySelector('.right-side-panel');
                if (rsp && rsp.getBoundingClientRect) {
                    const rr = rsp.getBoundingClientRect();
                    const rl = rr.left - bx;
                    if (rl > out.left && rl < out.right) out.right = rl;
                }
                return out;
            }
            const el = document.querySelector('.vue-flow');
            if (el && el.getBoundingClientRect) {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    return {
                        left: 0, right: r.right - r.left, top: 0, bottom: r.bottom - r.top,
                        mmLeft: mmR ? mmR.left - r.left : 0, mmTop: mmR ? mmR.top - r.top : 0,
                    };
                }
            }
            // ⚠ 不许拿本菜单自己的根（.sel-menu-root）当边界：它是 inset:0 的覆盖层；量它等于「菜单用自己的盒判自己该不该隐藏」—— 量到 0×0（jsdom / 首帧未布局）
            return { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight, mmLeft: 0, mmTop: 0 };
        }
        /** 盒是否完全滚出画布可视区（留 48px 余量）—— 出界即隐的判据 */
        function boxOffscreenOf(b: any) {
            if (!b) return true;
            const bd = canvasBounds();
            const M = 48;
            return b.maxX < bd.left - M || b.minX > bd.right + M || b.maxY < bd.top - M || b.minY > bd.bottom + M;
        }
        function boxOffscreen() { return boxOffscreenOf(menuBox.value); }

        // 通用 SVG 图标工厂。给 x/y 就是**内嵌** svg（画在环形槽位里，由 x/y 摆位）；不给就是独立一份 —— 圆钮 / 工具条 / 环形槽位共读同一份 paths
        function icon(paths, size = 16, x = null, y = null) {
            const p = {
                width: String(size), height: String(size), viewBox: '0 0 24 24',
                fill: 'none', stroke: 'currentColor',
                'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            };
            if (x !== null) { p.x = String(x); p.y = String(y); }
            return h('svg', p, paths);
        }
        // 旧「内置图标三条」随 v30 环收成四面旗退役：重置 / 颜色 / 展开页三格已并入右键菜单；留在这里就是没有生产者的皮肤（本项目 §0 硬规则：删动作要连图标一起删）
        // 2026-12-21 按原版截图重画五枚图标（实心/粗线字形，颜色由 CSS 的 --an-ring-icon-* 令牌定）：
        // 忽略 = 黄粗下箭头 / 显示 = 蓝眼 / 信息 = 白粗 i / 锁定 = 浅蓝雪花 / 模板 = 淡紫 T 恤
        const ICON_BYPASS = [
            h('line', { x1: '5', y1: '4.5', x2: '19', y2: '4.5', 'stroke-width': '3' }),
            h('line', { x1: '12', y1: '4.5', x2: '12', y2: '19.5', 'stroke-width': '3' }),
            h('path', { d: 'M6 13.5 12 19.5 18 13.5', 'stroke-width': '3' }),
        ];
        const ICON_DISPLAY = [
            h('path', { d: 'M2 12c3-5.5 6.8-7.5 10-7.5S19 6.5 22 12c-3 5.5-6.8 7.5-10 7.5S5 17.5 2 12Z', 'stroke-width': '2.2' }),
            h('circle', { cx: '12', cy: '12', r: '3.6', fill: 'currentColor', stroke: 'none' }),
        ];
        // 信息：粗体 i（圆点 + 竖干 + 底座）
        const ICON_INFO = [
            h('circle', { cx: '12', cy: '5.8', r: '2', fill: 'currentColor', stroke: 'none' }),
            h('path', { d: 'M10 10h4.2v8h2.6v2.4H7.2V18h2.8v-5.6H8V10z', fill: 'currentColor', stroke: 'none' }),
        ];
        // 节点报错时信息格换成 Houdini 原版三角感叹号（实拍：左槽红底 + 三角）
        const ICON_ERROR_TRI = [
            h('path', { d: 'M12 3 22.5 20.5H1.5L12 3Z', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linejoin': 'round' }),
            h('rect', { x: '11', y: '9', width: '2', height: '5.8', rx: '0.6', fill: 'currentColor', stroke: 'none' }),
            h('rect', { x: '11', y: '16.4', width: '2', height: '2', rx: '0.5', fill: 'currentColor', stroke: 'none' }),
        ];
        // 锁：雪花（六向辐条 + 每向 ±50° 短叉）
        const ICON_LOCK = [
            h('path', { d: 'M12 12L21.00 12.00M17.20 12.00L19.26 14.45M17.20 12.00L19.26 9.55M12 12L16.50 19.79M14.60 16.50L13.51 19.51M14.60 16.50L17.75 17.06M12 12L7.50 19.79M9.40 16.50L6.25 17.06M9.40 16.50L10.49 19.51M12 12L3.00 12.00M6.80 12.00L4.74 9.55M6.80 12.00L4.74 14.45M12 12L7.50 4.21M9.40 7.50L10.49 4.49M9.40 7.50L6.25 6.94M12 12L16.50 4.21M14.60 7.50L17.75 6.94M14.60 7.50L13.51 4.49', 'stroke-width': '1.8' }),
        ];
        // 模板：T 恤（实心）+ 中缝浅色梯纹
        const ICON_TEMPLATE = [
            h('path', { d: 'M8.5 3.5 3.5 8l3 3 2-1.5V20.5h9V9.5l2 1.5 3-3-5-4.5c-1 1.4-2.3 2-4 2s-3-.6-4-2Z', fill: 'currentColor', stroke: 'none' }),
            h('rect', { class: 'sel-ring__icon-spine', x: '11', y: '12.2', width: '2', height: '8.3', stroke: 'none' }),
            ...[12.2, 13.7, 15.2, 16.7, 18.2].map((y) => h('rect', {
                x: '11', y: String(y), width: '2', height: '0.7', fill: 'currentColor', stroke: 'none',
            })),
        ];

        // ── 扇形槽位表（2026-12-21 按原版截图核对；角度 = 正北起顺时针的指南针角）──
        // 原版：显示=右上 45°（蓝眼）/ 模板=右下 135°（淡紫 T 恤）/ 锁定=左下 225°（浅蓝雪花）/
        // 信息=左 270°（白 i）/ 忽略=左上 315°（黄箭头）。⚠ 数组必须保持**顺时针**序：
        // arcRanges 的邻距按数组顺序取（i-1/i+1），乱序会把宽距块切错。
        const FLAG_ACTS: Array<{ key: string; flag?: string; deg: number; title: string; icon: unknown[] }> = [
            { key: 'display', flag: 'display', deg: 45, title: '输出节点 (Display：跑图停在这颗)', icon: ICON_DISPLAY },
            { key: 'template', flag: 'muted', deg: 135, title: '静音 (Template：在图上但不参与计算)', icon: ICON_TEMPLATE },
            { key: 'lock', flag: 'locked', deg: 225, title: '运行锁 (Lock)', icon: ICON_LOCK },
            { key: 'info', deg: 270, title: '节点信息（打开这颗节点的面板）', icon: ICON_INFO },
            { key: 'bypass', flag: 'bypass', deg: 315, title: '忽略节点 (Bypass)', icon: ICON_BYPASS },
        ];
        // 槽位物理占位 = 中心角 ±22.5°（`radialmenu.py`：8 等分 45°，槽 k 顺时针 = 360 − 45k）。
        const FAN_SLOT_HALF_DEG = 22.5;   // 360 / 8 / 2
        /* 一串中心角 → 各自的连续弧段 [a1,a2]。规则：槽宽 = min(邻距/2, 22.5°) ——
           邻距 ≥45° 时每块拿满 45° 栅格（节点环 45/135/225/270/315 全是 45° 块，
           两端各收 2.5° 留缝 → 40° 扇区）；邻距 <45° 才按中点缩（组模式等非栅格排布仍适用）。
           ⚠ 画扇形（fanLayer/assignArcs）只走这一个函数 —— 另算一遍就成第二份真相源。 */
        function arcRanges(degs: number[]): Array<[number, number]> {
            const n = degs.length, out: Array<[number, number]> = [];
            const HALF = (i: number, j: number) => {
                // 环形邻距：i 与 j 的顺时针间隔（处理 315 → 45 跨 0 的那对）
                const d = ((degs[j] - degs[i]) % 360 + 360) % 360;
                return Math.min(d / 2, FAN_SLOT_HALF_DEG);
            };
            for (let i = 0; i < n; i++) {
                const cur = degs[i];
                out.push([cur - HALF(i, (i - 1 + n) % n), cur + HALF(i, (i + 1) % n)]);
            }
            return out;
        }

        /** 槽位 → 动作。四面旗恒存在（单选才摆环）；点亮态读节点自己的数据位。
         *  信息格（info，无 flag）不翻旗 —— 只开面板。 */
        function fanActions(node: any) {
            const data = (node && node.data) || {};
            const type = String(node?.type || '');
            const defs = (props.nodeDefs || {}) as Record<string, unknown>;
            const hasDefs = Object.keys(defs).length > 0;
            const missingType = hasDefs && !!type && type !== '__unknown__'
                && !data.blueprintId && !data.blueprintName && !data.subgraph && !defs[type];
            const infoErr = nodeHasErrorState(node, missingType);
            return FLAG_ACTS.map((a) => {
                if (!a.flag) {
                    return {
                        key: a.key,
                        deg: a.deg,
                        icon: infoErr ? ICON_ERROR_TRI : a.icon,
                        danger: infoErr,
                        on: false,
                        title: infoErr ? '节点有错误（打开这颗节点的面板查看）' : a.title,
                        // 与右键菜单 / 双击瓦片同一个落点：CanvasPanel 的 onOpenNodePage；（组件 emits 里 'open-node-page' 一直挂着，父组件也一直在传）
                        fn: () => { if (node) emit('open-node-page', node.id); },
                    };
                }
                // display 与 status=running 共用槽 3，但环上只反映**用户标的那一位**：「正在跑」是过程，环上的亮块要说的是「我把输出定在这里」
                const on = a.key === 'display' ? !!data.display : !!data[a.flag];
                return {
                    key: a.key,
                    deg: a.deg,
                    icon: a.icon,
                    on,
                    title: a.title + (on ? ' · 再点一次关闭' : ' · 点击开启'),
                    // ⚠ 与牌面槽位**同一个**事件桥：两条入口最终都进 CanvasPanel 的；onNodeFlagToggleEvent → onToggleNodeFlag（唯一写口）；环这边自己调 emit 或自己改 data 就是第二条真相 —— 用户要的；「两边效果一样」靠的是共用一条实现，不是靠两处写得像
                    fn: () => {
                        if (!node) return;
                        window.dispatchEvent(new CustomEvent('alpha-node-flag-toggle', {
                            detail: { nodeId: String(node.id), flag: a.flag },
                        }));
                    },
                };
            });
        }

        /* 几何比例一律来自 node-ring-geometry.ts（Houdini 21 GraphFlyout 原文 + 原版截图测量）：
           - 浮窗扇区带：内径 0.63W、外径 0.9W、指示条 0.032W、图标中心 0.765W（W = 牌宽）；
           - 底座（圆盘/紫芯/灰帽/灰点）也读同一份比例，画在垫底层。
           比例尺 s = 选区宽 / 217.5：任何节点、任何 zoom 都是同一套比例（1:1 跟节点缩放）。 */
        const REF_SELECT_W_PX = 217.5;
        // 持久显示盘（原版：显示旗开的节点常显圆盘 + 紫芯；与浮窗底座同一颗盘）。
        // 半径锚在盘外缘：从 RING_FLYOUT.discRadius（0.497W）派生，禁止写死像素数。
        const DISC_R_PX = RING_FLYOUT.discRadius * REF_SELECT_W_PX;

        /** 角度 → 内容的**唯一真相源是上面的 `FLAG_ACTS`**（2026-12-21 原版指南针角：45 display /
         *  135 template / 225 lock / 270 info / 315 bypass）。这里只剩几何，不再抄一份角度。 */

        /* 盒测量（DOM 实测优先）：悬停环画在**被悬停的那颗节点**上（Houdini node ring 跟着鼠标所指节点走，
           不是只看选中）；组模式仍量组框数据盒。DOM 取不到（竞态/未布局）退回该节点数据盒。 */
        function findNodeEl(id: string | null | undefined): Element | null {
            if (!id) return null;
            const els = document.querySelectorAll('.vue-flow__node');
            for (const el of els) {
                if (el.getAttribute('data-id') === String(id)) return el;
            }
            return null;
        }
        function dataBoxForNode(n: any) {
            if (!n) return null;
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            const zoom = vp.zoom || 1;
            const x = n.position?.x || 0;
            const y = n.position?.y || 0;
            const w = getNodeWidth(n);
            const h = getNodeHeight(n);
            return {
                minX: x * zoom + (vp.x || 0),
                minY: y * zoom + (vp.y || 0),
                maxX: (x + w) * zoom + (vp.x || 0),
                maxY: (y + h) * zoom + (vp.y || 0),
            };
        }
        function domBoxForNode(id: string | null | undefined) {
            const pane = document.querySelector('.vue-flow__pane');
            const el = findNodeEl(id);
            if (!pane || !pane.getBoundingClientRect || !el || !el.getBoundingClientRect) return null;
            const p = pane.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            return { minX: r.left - p.left, minY: r.top - p.top, maxX: r.right - p.left, maxY: r.bottom - p.top };
        }
        function boxForNode(n: any) {
            return domBoxForNode(n?.id) || dataBoxForNode(n);
        }
        function domSelectBox() {
            if (groupMode.value) return menuBox.value;
            const n = hoveredNode.value;
            if (!n) return menuBox.value;
            return boxForNode(n) || menuBox.value;
        }

        /* 环形几何（同心圆 · 外圈按钮）：圆心 = 节点/选区盒中心；比例尺 s = 选区宽度 / 217.5
           （选区宽已含 zoom ⇒ 滚轮缩放 1:1 跟节点缩）；扇区带与底座比例全来自 node-ring-geometry.ts
           （内径 0.63W / 外径 0.9W / 指示条 0.032W / 图标中心 0.765W）。⚠ 没有画布余量钳制
           （拖到边缘宁可裁掉一角也不缩小变形）；只有视口短边硬顶（整把扇形不超过视口 90%）。 */
        function geomFromBox(b: any) {
            // 有限性闸：盒缺格 / 非有限数一律不画。NaN 一旦进几何，sectorPath 与嵌套 svg 的；width/height/x/y 会落成非法值 —— 浏览器把非法宽高当 auto，槽位图标铺满全幅
            if (!b || ![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) return null;
            // ① 比例尺 s：节点**宽度** ÷ 参考档 217.5。下限 0.3；上限 4
            let s = Math.min(Math.max((b.maxX - b.minX) / REF_SELECT_W_PX, 0.3), 4);
            // ② 圆盘（浮窗底座 / 持久环共用）外缘不许大过节点宽。
            // ⚠ 2026-12-21：盘外缘即止（只按 DISC_R_PX 钳制），不再把旧描边环宽/间隙算进分母。
            s = Math.min(s, ((b.maxX - b.minX) * 0.98) / (2 * DISC_R_PX));
            // 整把扇形（含按钮带）不许大过视口短边：外缘直径 = 2 × outerRadius × 217.5 × s
            const VIEWPORT_FIT = 0.9;
            const fit = Math.min(window.innerWidth || 0, window.innerHeight || 0) * VIEWPORT_FIT;
            const fullDiaAt = (k: number) => 2 * RING_FLYOUT.outerRadius * REF_SELECT_W_PX * k;
            if (fit > 0) s = Math.min(s, fit / fullDiaAt(1));
            // ③ 同心圆心 = 盒中心。
            const cx = (b.minX + b.maxX) / 2;
            const cy = (b.minY + b.maxY) / 2;
            // ④ 扇区带 / 底座：比例来自 node-ring-geometry.ts（牌宽 = 1 单位）
            const unit = REF_SELECT_W_PX * s;
            const rIn = RING_FLYOUT.innerRadius * unit;
            const rOut = RING_FLYOUT.outerRadius * unit;
            const band = rOut - rIn;
            return {
                cx, cy, rIn, rOut, band, s, unit,
                strip: RING_FLYOUT.stripWidth * unit,
                rMid: (rIn + rOut) / 2,
                iconSize: RING_FLYOUT.iconSize * unit,
            };
        }
        function fanGeom() {
            // ⚠ 先读一次数据盒（menuBox）：domSelectBox 走 DOM 不带响应式依赖；不读它的话渲染会丢掉「节点位置/视口变了 ⇒ 重渲染」的触发链；拖拽时装饰滞留在旧位置（数据盒是那条链的注册点）
            const dataBox = menuBox.value;
            const b = domSelectBox();
            void dataBox;
            return geomFromBox(b);
        }

        /** 极坐标 → 本地系：deg = 自正北起顺时针的角度 */
        function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
            const rad = (deg - 90) * Math.PI / 180;
            return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
        }

        /* 圆环扇形（**陡角**）。这一条是查原文查出来的，不是拍的：`NodeGraphCommon.inc` 里 flyout 一族只有 半径 / 混合 / 图标尺度 / 透明度；没有任何 flyout 圆角键**；唯一那颗 `GraphItemCornerRadius: 0.1`（:96）是；节点牌**（GraphItem = 节点）的圆角 —— 我已经拿它去圆过节点瓦片，不能；再借给扇区用一次。无键 ⇒ 取默认 0 ⇒ 相邻两块的径向边**正好重合**；三块连成一条连续环带、中间只隔一条 1px 分隔线（这才是 flyout 的样子）；⚠ 曾按 20px 圆角画过一版：fillet 把 54px 环带吃掉 40px，相邻块之间；只剩 14px 接触面，屏上是三个互不相连的深色块 + 大缺口（2026-10-29 实测） */
        function sectorPath(cx: number, cy: number, rIn: number, rOut: number, a1: number, a2: number) {
            const f = (v: number) => v.toFixed(2);
            const P = (r: number, a: number) => { const t = (a - 90) * Math.PI / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
            const [x1, y1] = P(rOut, a1), [x2, y2] = P(rOut, a2), [x3, y3] = P(rIn, a2), [x4, y4] = P(rIn, a1);
            // ⚠ SVG path 的分隔符只有空白与逗号：坐标后多带一个 `;` 会让整条 d 从那里；变成非法数据 —— 元素照样在 DOM 里（d 用正则也能读出半径），但**一个像素都不会画**；就因为这个分号白屏了一整轮：量 DOM 全绿、截图全空
            return `M${f(x1)} ${f(y1)} A${f(rOut)} ${f(rOut)} 0 0 1 ${f(x2)} ${f(y2)}`
                + ` L${f(x3)} ${f(y3)} A${f(rIn)} ${f(rIn)} 0 0 0 ${f(x4)} ${f(y4)} Z`;
        }

        /** 把弧段贴到每个动作上（规则只在 `arcRanges` 一处）。 */
        function assignArcs(acts) {
            const rs = arcRanges(acts.map((a) => a.deg));
            for (let i = 0; i < acts.length; i++) { acts[i].a1 = rs[i][0]; acts[i].a2 = rs[i][1]; }
            return acts;
        }

        /** 一层扇形：按每项自己的弧段摆块，每块 = 扇区 + 外缘指示条 + 图标 + title。
         *  返回 { vnodes, pickerAnchor } —— 拾色器的锚点从色块那一路带出来（它画在环外）。 */
        function fanLayer(g, acts) {
            const vnodes = [];
            let pickerAnchor = null;
            assignArcs(acts);
            for (const act of acts) {
                const deg = act.deg;
                // 不是切向药丸 —— 昨天那版 rect 药丸（独立圆角块）被否了。`sectorPath` 本来；a1..a2 的弧段，两端各收 2.5° 留缝（45° 块 → 40° 块，图2 里块与块是分离的）；v28：g.rIn/rOut 已是**环外按钮带**（fanGeom 外移），块天然不叠盘/环；图标照旧钉在弧段角中点（arcRanges 以动作角为中心对称，(a1+a2)/2 === deg）；v28.1：端缝 GAP_DEG 8 → 2.5（用户实看「间距太大了，应该比较小」——；原 16° 大缝把 45° 块削到 29°，缩成五颗碎钮；现在缝 5°、块 40°；恢复 Houdini flyout 的连排观感）
                const GAP_DEG = 2.5;
                const a1 = act.a1 + GAP_DEG, a2 = act.a2 - GAP_DEG;
                const isInfo = act.key === 'info';
                // 外缘指示条：占扇区最外一圈（厚 strip）；信息格没有条、整块同色
                const fillOut = isInfo ? g.rOut : g.rOut - g.strip;
                const d = sectorPath(g.cx, g.cy, g.rIn, fillOut, a1, a2);
                const stripD = isInfo ? null : sectorPath(g.cx, g.cy, g.rOut - g.strip, g.rOut, a1, a2);
                // 状态类挂在 <g> 上（不挂 path）：图标是 path 的兄弟，color 要从 <g> 继承下去
                const cls = ['sel-ring__slot'];
                if (act.danger) cls.push('sel-ring__slot--danger');
                if (isInfo) cls.push('sel-ring__slot--info');
                if (act.on || (act.key === 'color' && showColorPicker.value)) cls.push('sel-ring__slot--on');
                const [ix, iy] = polar(g.cx, g.cy, g.rMid, deg);
                const half = g.iconSize / 2;
                vnodes.push(h('g', {
                    class: cls.join(' '),
                    'data-key': act.key,
                    onClick: (e) => { e.stopPropagation(); act.fn(); },
                    onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
                }, [
                    // 原生 tooltip：块里塞不下文字，说明只能挂 title（SVG 认它）
                    h('title', {}, act.title || ''),
                    h('path', { class: 'sel-ring__sector', d }),
                    stripD ? h('path', { class: 'sel-ring__strip', d: stripD }) : null,
                    h('g', { class: 'sel-ring__icon' }, [icon(act.icon, Math.round(g.iconSize), ix - half, iy - half)]),
                ]));
                if (act.key === 'color') {
                    // 拾色器锚 = 按钮带外 12px（参考档基准，随比例尺 s 同步缩放）
                    const [ax, ay] = polar(g.cx, g.cy, g.rOut + 12 * g.s, deg);
                    pickerAnchor = { ax, ay, cx: g.cx };
                }
            }
            return { vnodes, pickerAnchor };
        }

        /* 粉盘圆路径：实心圆。2026-10-30 起不再挖孔 —— 装饰整层垫在节点下面；（v27.2 起靠 DOM 搬家保证：盘/环住 `.vue-flow` 的垫底层，z 低于节点视口；节点与接口自动亮在盘/环之上 —— 不再依赖 z 数值跨上下文较劲） */
        function discCirclePath(cx: number, cy: number, r: number): string {
            return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
        }

        /* 装饰层落点（v27.2 层级修复）：`.vue-flow` 元素本体 —— 2026-10-30 用户令；「粉色的圆跟蓝色的圆把节点和节点接口都挡住了，应该放在节点和节点接口的最下面」；层叠结构实测坐实根因：`.vue-flow` 自带 `z-index:0`（独立层叠上下文），节点；的 z 10002 全部困在它里面；而菜单层 `.sel-menu-root` 是它的兄弟、z 10001；—— 上下文内 z 再高也压不住上下文外的 10001 ⇒ 盘/环永远盖在一切节点上；修法：装饰圆 **Teleport 进 `.vue-flow`**（z 2）：高于点阵网格(0)、低于分组；背板(3)与节点视口(4) —— 节点、端口、连线、分组框全部亮在圆上面 */
        function decorTarget(): Element | null {
            return document.querySelector('.vue-flow');
        }

        /* 浮窗底座（原版选中/悬停时绕牌的那一圈底：圆盘 + 紫芯）。
           画在垫底层（.sel-decor-root，z 2），节点牌压在底座上面；扇区仍在交互主层。
           注意：灰帽/灰点是节点自身的输入长条与输出点（接口），不在这里画，否则会和
           长条接口/输出端口叠成两个。 */
        function flyoutBase(g) {
            const u = g.unit;
            return [
                h('circle', { class: 'sel-ring__base-disc', cx: g.cx, cy: g.cy, r: RING_FLYOUT.discRadius * u }),
                h('circle', { class: 'sel-ring__base-core', cx: g.cx, cy: g.cy, r: RING_FLYOUT.coreRadius * u }),
            ];
        }

        /* 持久显示盘（原版显示旗开：节点周围常显圆盘 + 紫芯，2026-12-21 去掉多余的亮蓝描边环）：
           - 与 hover 浮窗底座同一颗盘（GraphDisplayHighlight 0.5 + GraphRenderHighlight 0.4），
             不再另套一圈 #308DFF 描边（那是旗标小旗的颜色，不是盘边框）。
           - 节点环浮窗（悬停/选中时那圈底 + 扇区）由同一垫底层画底座；两者同一个节点时
             底座接替持久盘（不重复画）。
           - 扇形按钮由悬停 100ms 触发，见 setup 里的 hover 监听。 */
        function renderHalo() {
            const target = decorTarget();
            if (!target) return null;
            const flyNode = !groupMode.value && fanOpen.value && hoveredNode.value ? hoveredNode.value : null;
            const haloNode = flaggedNode.value;
            const sameNode = (a, b) => !!(a && b) && String(a.id) === String(b.id);
            const decor = [];
            if (haloNode && !sameNode(haloNode, flyNode)) {
                const halo = nodeHaloForNode(haloNode && haloNode.data);
                if (halo.disc) {
                    const b = boxForNode(haloNode);
                    const g = b && !boxOffscreenOf(b) ? geomFromBox(b) : null;
                    if (g) {
                        const rDisc = DISC_R_PX * g.s;
                        decor.push(h('path', { class: 'sel-ring__disc', d: discCirclePath(g.cx, g.cy, rDisc) }));
                        // 渲染旗紫芯（GraphRenderHighlight）：与浮窗底座同一颗圆，同色同透明
                        decor.push(h('circle', { class: 'sel-ring__base-core', cx: g.cx, cy: g.cy, r: RING_FLYOUT.coreRadius * g.unit }));
                    }
                }
            }
            if (flyNode) {
                const b = boxForNode(flyNode);
                const g = b && !boxOffscreenOf(b) ? geomFromBox(b) : null;
                if (g) decor.push(...flyoutBase(g));
            }
            if (!decor.length) return null;
            return h(Teleport, { to: target }, [
                h('div', { class: 'sel-decor-root', 'aria-hidden': 'true' }, [
                    h('svg', { class: 'sel-ring sel-decor' }, decor),
                ]),
            ]);
        }

        /* 扇形环打开时把节点右侧名字抬到最顶层（2026-12-27 用户：文字不能被扇区遮住，也不遮住对应节点文字）：
           环层在 .sel-menu-root（z 10001），节点在 .vue-flow 内有自己的层叠上下文，CSS 无法把名字捞出；
           这里在扇区之后重绘一份同名文字层（位置按节点盒 + zoom 算），原瓦片名用 :has 隐藏，点击幽灵仍可改名。 */
        function ringNameGhosts() {
            const zoom = Number(props.viewport && (props.viewport as any).zoom) || 1;
            const out = [];
            for (const n of (props.nodes || [])) {
                if (!n || isInterfaceNodeId(n.id)) continue;
                if ((n as any).hidden) continue;
                const b = domBoxForNode(n.id) || dataBoxForNode(n);
                if (!b || !Number.isFinite(b.maxX)) continue;
                const names = nodeDisplayNames({ id: n.id, type: n.type || n.data?.nodeType, data: n.data } as any);
                if (!names.title) continue;
                const onClick = (e: MouseEvent) => {
                    e.stopPropagation();
                    e.preventDefault();
                    const root = e.currentTarget as HTMLElement | null;
                    const anchor = (root && root.querySelector ? root.querySelector('.sel-name-ghost__main') : null) as HTMLElement | null;
                    const r = (anchor || root)?.getBoundingClientRect?.();
                    if (!r) return;
                    window.dispatchEvent(new CustomEvent('alpha-node-name-edit', {
                        detail: { nodeId: String(n.id), title: names.title, rect: { left: r.left, top: r.top, width: r.width, height: r.height } },
                    }));
                };
                out.push(h('div', {
                    key: String(n.id),
                    class: ['sel-name-ghost', names.original ? 'has-orig' : ''],
                    style: {
                        left: (b.maxX + 7 * zoom) + 'px',
                        top: ((b.minY + b.maxY) / 2) + 'px',
                        transform: `translateY(-50%) scale(${zoom})`,
                    },
                    onClick,
                }, names.original
                    ? [h('span', { class: 'sel-name-ghost__orig' }, names.original), h('span', { class: 'sel-name-ghost__main' }, names.title)]
                    : [h('span', { class: 'sel-name-ghost__main' }, names.title)]));
            }
            return out.length ? h('div', { class: 'sel-name-ghosts' }, out) : null;
        }

        function renderFan(acts, picker) {
            const g1 = fanGeom();
            if (!g1) return null;
            const l1 = fanLayer(g1, acts);
            const svgRoot = (vnodes, extra) => h('svg', {
                class: extra ? 'sel-ring ' + extra : 'sel-ring',
                onClick: (e) => e.stopPropagation(),
                onContextmenu: (e) => { e.preventDefault(); e.stopPropagation(); },
            }, vnodes);
            // 拆层：底座（圆盘/紫芯/灰帽/灰点）与持久环已搬进 .vue-flow 的垫底层（renderHalo，由主 return 同批渲染）；这里只剩扇形块 —— 交互主层只留要接点击的东西
            const kids = [svgRoot(l1.vnodes, null)];
            const anchor = l1.pickerAnchor;

            if (anchor && showColorPicker.value) {
                const toRight = anchor.ax >= anchor.cx;   // 色块在中心右侧 ⇒ 色板朝右弹，反之朝左
                kids.push(h('div', {
                    class: 'sel-ring__picker',
                    style: {
                        left: anchor.ax + 'px', top: anchor.ay + 'px',
                        transform: toRight ? 'translate(0, -50%)' : 'translate(-100%, -50%)',
                    },
                    onClick: (e) => e.stopPropagation(),
                }, [pickerEl(picker)]));
            }
            return kids;
        }

        /* 拾色器（挂在颜色钮的 relative 包裹里，弹向左侧画布 —— 右侧是节点）；单排与双层共用这一个出口（第二份拾色器 = 两处样式迟早漂）：· { colors, onPick } —— 单排（组模式沿用原样）；· { rows: [{ label, colors, onPick, active?, clear? }] } —— 双层（节点模式）：每排带头（哪一排管什么，不靠猜）、正在用的那格点亮、排尾一颗「恢复默认」；清色格（onPick(null)）—— 上了色也要回得去，不然试一次颜色就永远锁死 */
        function pickerEl(spec) {
            if (!showColorPicker.value) return null;
            const rows = spec.rows ?? [{ colors: spec.colors, onPick: spec.onPick }];
            const swatchEl = (c, onPick, active) => h('div', {
                key: c,
                class: ['sel-toolbar__color-swatch', { 'is-active': !!active }],
                style: { background: c },
                title: c,
                onClick: (e) => { e.stopPropagation(); onPick(c); showColorPicker.value = false; },
            });
            const clearEl = (onPick) => h('div', {
                class: 'sel-toolbar__color-swatch sel-toolbar__color-swatch--clear',
                title: '恢复默认（清掉自定义色）',
                onClick: (e) => { e.stopPropagation(); onPick(null); showColorPicker.value = false; },
            });
            return h('div', { class: ['sel-toolbar__color-picker', spec.rows ? 'sel-toolbar__color-picker--two' : null] },
                rows.map((row, i) => h('div', { key: row.label || String(i), class: 'sel-toolbar__color-row' }, [
                    row.label ? h('span', { class: 'sel-toolbar__color-row-label' }, row.label) : null,
                    ...row.colors.map(c => swatchEl(c, row.onPick, row.active ? row.active(c) : false)),
                    row.clear ? clearEl(row.onPick) : null,
                ])));
        }

        return () => {
            // 持久环（显示/渲染旗）与浮窗底座（悬停/选中）：每帧照画
            const haloVnode = renderHalo();
            // 扇形（node ring）：悬停 100ms / Ctrl 立即触发，只作用于 hoveredNode；组模式保留选区驱动
            const fanNode = fanOpen.value && hoveredNode.value ? hoveredNode.value : null;
            let fanVnode = null;
            if (groupMode.value && menuBox.value) {
                if (!boxOffscreen()) {
                    // 组模式：只给组自己的三个动作（改名/颜色/拆框），节点级批量项一概不出现
                    const g = props.group as { id: string; name: string; color: string };
                    // 组模式（2026-12-18）：Houdini 无分组环，按节点环同一套设计语言对齐 ——
                    // 同一 45° 角栅格，三个动作占 45/225/315 三角：
                    // 改名 45(右上)、颜色 225(左下，拾色器仍朝左弹)、拆框 315(左上，危险动作远离拾色器)。
                    const acts = [
                        { key: 'rename', deg: 45, title: `重命名分组「${g.name}」`, fn: () => emit('rename-group', g.id), icon: [
                            h('path', { d: 'M12 20h9' }),
                            h('path', { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }),
                        ] },
                        { key: 'color', deg: 225, title: `分组颜色: ${g.color}`, fn: () => { showColorPicker.value = !showColorPicker.value; }, icon: [
                            h('circle', { cx: '12', cy: '12', r: '10' }),
                            h('circle', { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' }),
                        ] },
                        { key: 'ungroup', deg: 315, title: `取消分组「${g.name}」（只拆框，框里的节点一个都不动）`, fn: () => emit('ungroup', g.id), danger: true, icon: [
                            h('path', { d: 'M3 3h18v18H3z' }),
                            h('path', { d: 'M9 3v18' }),
                            h('path', { d: 'M3 15l18-6' }),
                        ] },
                    ];
                    fanVnode = h('div', { class: 'sel-menu-root' },
                        renderFan(acts, { colors: GROUP_COLORS, onPick: (c) => emit('recolor-group', g.id, c) }));
                }
            } else if (fanNode && !boxOffscreenOf(boxForNode(fanNode))) {
                const acts1 = fanActions(fanNode);
                fanVnode = h('div', { class: 'sel-menu-root' }, [
                    renderFan(acts1, { rows: [
                        { label: '图标', colors: DEFAULT_COLORS, onPick: (c) => onSetColor(c), active: (c) => curIconColor.value === c, clear: true },
                        { label: '节点', colors: DEFAULT_COLORS, onPick: (c) => onSetNodeBg(c), active: (c) => curBgColor.value === c, clear: true },
                    ] }),
                    ringNameGhosts(),
                ]);
            }
            // 落定校验：建立 renderTick 依赖 + 下一帧重算几何（见 scheduleSettleCheck 注）
            void renderTick.value;
            if (fanVnode) scheduleSettleCheck();
            if (!haloVnode && !fanVnode) return null;
            // 持久环 Teleport 进 .vue-flow 垫底层；扇形在交互主层（z 10001）
            return [haloVnode, fanVnode];
        };
    },
});
