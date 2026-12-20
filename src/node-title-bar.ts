// @ts-nocheck
        //；节点选中浮窗：单选与组共用同心圆 + 外圈按钮的扇形菜单；多选走右键菜单（不摆环）；现行几何：圆心 = 节点中心，盘/环垫在节点与端口之下；槽位 45/135/225/315 四个角；（12/3/6/9 点留空），组模式取 45/225/270。尺寸判据见 FLAG_ACTS 与 fanGeom；v30（2026-11-29）：环上**只留四面旗**（bypass / lock / template / display）；点击只派发与牌面槽位同一个 window 事件 ⇒ 与牌面共用 CanvasPanel 的唯一写口

import { defineComponent, h, ref, computed, watch, onMounted, onBeforeUnmount, Teleport } from 'vue';
// 组的色板与 GroupLayer / CanvasPanel / lib 共读同一份 —— 本文件再抄一组就会有两套档位；⚠ 这个 import 是测试跑出来的：本文件带 `@ts-nocheck`，「用了符号没 import」类型闸根本；看不见（的 jobMark、的 isApiKeyMask 同一族），运行到展开色板那一步才炸
import { GROUP_COLORS, DEFAULT_COLORS } from './node-groups.ts';
// 扇形菜单悬停触发 + 持久环判据（1:1 抄 Houdini nodegraphdisplay.py / nodegraph.py / flags.html）
import { NODE_RING_HOVER_DELAY_MS, planRingHover, nodeHaloForNode, ringAllowedAtZoom } from './node-ring-hover.ts';
// 「这一型是产出端」的判据（terminalIdsOf）不住这一层了：收成 5 格扇形之后这一层没有 ▶；判据的两位消费者是节点右键「单独输出」与组标题条那颗运行钮（见下面 onResetNode 后那段）；进度读数：执行器经引擎的 ctx.reportProgress 写进 execution-status 的 nodeProgress
import { nodeProgress } from './core-execution-status.ts';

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
        'reset-node',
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
        // 持久环的主人：带蓝色显示旗的节点（Houdini 显示/渲染旗环常显，与悬停无关）
        const flaggedNode = computed(() => {
            for (const n of (props.nodes || [])) {
                const halo = nodeHaloForNode(n && n.data);
                if (halo.ring || halo.disc) return n;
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

        function getNodeColor(node) {
            if (!node) return '#5A5A5A';
            if (node.data?.color) return node.data.color;
            const def = getNodeDef(node);
            return def?.color || '#5A5A5A';
        }

        function getNodeName(node) {
            if (!node) return '';
            return node.data?.title || node.data?.nodeType || node.type || '节点';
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
        const ringTarget = computed(() => hoveredNode.value || selectedSingleNode.value);
        function onResetNode() {
            if (ringTarget.value) emit('reset-node', ringTarget.value.id);
        }
        // 多出来的都删掉」）以后，这一层再留一份 runTargets + onRunToNodes + 'run-to-nodes' 就是；一件没有生产者也没有消费者的皮肤（父侧监听同批删过）。判据本身还在两处真在跑：节点右键「单独输出」（useContextMenu）与组标题条那颗 ▶（GroupLayer 过 terminalIdsOf）
        /* 这颗钮自己的读数：整张图里**正在被上报进度**的那一颗；为什么不只看被选中的那几颗：复刻页一次 Queue Prompt 里，引擎只把「提交那一颗」（产出端）；标成 running，而 ComfyUI 那侧真的在算是链上的采样器 —— 进度帧里的 node 就是那颗的画布 id；（编译图的键 = 画布节点 id）。所以钮上得说得出「谁在算、算到第几步」；只报一个百分比会被读成「我按的这颗自己慢」；一个读数都没有 ⇒ null ⇒ 钮回到静止的三角：不摆 0%，也不摆一条永远转的假动画 */
        const runProgress = computed(() => {
            for (const n of (props.nodes || [])) {
                const id = String(n?.id ?? '');
                if (!id) continue;
                const p = nodeProgress.value.get(id);
                const max = Number(p && p.max) || 0;
                if (max <= 0) continue;
                const d = (n?.data || {}) as { title?: string; label?: string; nodeType?: string };
                return {
                    value: Math.max(0, Number(p.value) || 0),
                    max,
                    name: String(d.title || d.label || n?.type || d.nodeType || id),
                };
            }
            return null;
        });
        function pctOf(p: { value: number; max: number }): number {
            if (!p || !(p.max > 0)) return 0;
            return Math.max(0, Math.min(100, Math.round((p.value / p.max) * 100)));
        }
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
            if (id) return { kind: 'node', nodeId: String(id), ctrl: !!e.ctrlKey };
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
        // 2026-12-18 图标字形抄 Houdini 官方 help 截图 node_ring.jpg（.scratch/houdini-help/ 四张放大裁片）：
        // 忽略 = 下穿箭头（黄）、显示 = 眼睛（蓝）、锁定 = 挂锁（红）、模板 = T 恤（粉）
        const ICON_BYPASS = [
            h('line', { x1: '6', y1: '4.5', x2: '18', y2: '4.5' }),
            h('line', { x1: '12', y1: '4.5', x2: '12', y2: '18' }),
            h('path', { d: 'M6.5 12.5 12 18.5 17.5 12.5' }),
        ];
        // 槽 1 运行锁：挂锁。槽 2 静音（template）：T 恤。槽 3 输出（display）：眼睛。
        const ICON_LOCK = [
            h('rect', { x: '4.5', y: '10.5', width: '15', height: '10', rx: '2' }),
            h('path', { d: 'M8 10.5V7.5a4 4 0 0 1 8 0v3' }),
        ];
        const ICON_TEMPLATE = [
            h('path', { d: 'M8.5 3.5 3.5 8l3 3 2-1.5V20.5h9V9.5l2 1.5 3-3-5-4.5c-1 1.4-2.3 2-4 2s-3-.6-4-2Z' }),
        ];
        const ICON_DISPLAY = [
            h('path', { d: 'M2 12c3-5.5 6.8-7.5 10-7.5S19 6.5 22 12c-3 5.5-6.8 7.5-10 7.5S5 17.5 2 12Z' }),
            h('circle', { cx: '12', cy: '12', r: '3.5', fill: 'currentColor', stroke: 'none' }),
        ];
        // 第 5 格（v31 复位）：感叹号。Houdini 原版同位是**消息徽章**（GraphMessageBadgeDot；NodeGraphDark.inc:145 —— 节点带警告/错误时牌下挂「!」，点了看消息）；我们这边；消息/参数/状态的完整读数在**节点面板**里，所以这一格 = 打开这颗节点的面板
        const ICON_EXCLAIM = [
            h('circle', { cx: '12', cy: '12', r: '9' }),
            h('line', { x1: '12', y1: '7.5', x2: '12', y2: '13' }),
            h('line', { x1: '12', y1: '16.2', x2: '12', y2: '16.4' }),
        ];

        // ── 扇形槽位表（2026-12-18 对齐 Houdini 原版角度，源 = 官方 help node_ring.jpg + flags.txt）──
        // 原版：显示=右上 45°（蓝眼睛）/ 模板=右下 135°（粉 T 恤）/ 锁定=左下 225°（红挂锁）/
        // 信息=左 270°（i）/ 忽略=左上 315°（黄箭头）。旧版整组左右镜像（bypass45/lock135/template225/
        // display315）被实拍打回，本表已归位。⚠ 数组必须保持**顺时针**序：arcRanges 的邻距按数组
        // 顺序取（i-1/i+1），乱序会把宽距块切错。
        const FLAG_ACTS: Array<{ key: string; flag?: string; deg: number; title: string; icon: unknown[] }> = [
            { key: 'display', flag: 'display', deg: 45, title: '输出节点 (Display：跑图停在这颗)', icon: ICON_DISPLAY },
            { key: 'template', flag: 'muted', deg: 135, title: '静音 (Template：在图上但不参与计算)', icon: ICON_TEMPLATE },
            { key: 'lock', flag: 'locked', deg: 225, title: '运行锁 (Lock)', icon: ICON_LOCK },
            { key: 'page', deg: 270, title: '节点信息（打开这颗节点的面板）', icon: ICON_EXCLAIM },
            { key: 'bypass', flag: 'bypass', deg: 315, title: '忽略节点 (Bypass)', icon: ICON_BYPASS },
        ];
        // 槽位物理占位 = 中心角 ±22.5°（`radialmenu.py`：8 等分 45°，槽 k 顺时针 = 360 − 45k）。
        const FAN_SLOT_HALF_DEG = 22.5;   // 360 / 8 / 2
        /* 一串中心角 → 各自的连续弧段 [a1,a2]。**角度几何的唯一规则**：5 占 3 空之后（v15：45/135/225/270/315）邻距不再相等（45→135 差 90°、225→270 只差；45°），「中点切」会把宽距块切成 67.5°、窄距块 45° —— 实拍里「这两个的宽度不对」；就是它。规则改为：**槽宽 = min(邻距/2, 22.5°)** —— 邻距 ≥45° 时每块拿满 45° 栅格；宽（等宽，1:1 原版），邻距 <45° 才按中点缩（防重叠；组模式等非栅格排布仍适用）；⚠ 画扇形（fanLayer/assignArcs）只走这一个函数 ——；另算一遍就成第二份真相源（曾经就是这样：量余量用中点外扩、；画图用另一套，两边差 5°，余量把环带压成 21px 细缝；v28 起余量钳制已废；本函数只剩画图这一个消费者，规则仍只许这一处） */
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
         *  第 5 格（page，无 flag）不翻旗 —— 只开面板。 */
        function fanActions(node: any) {
            const data = (node && node.data) || {};
            return FLAG_ACTS.map((a) => {
                if (!a.flag) {
                    return {
                        key: a.key,
                        deg: a.deg,
                        icon: a.icon,
                        on: false,
                        title: a.title,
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

        // 几何取 Houdini 原文，不是估的（清单：.tmp/node-style-spec.md）：GraphFlyoutInnerRadiusScale: 0.7  ⇒ 环带内径 = 0.7 × 外径，永远占外侧 30%；槽位角度**由用户给定**，不再自己从 aliases 推：他给的是 180 / 220 / 270 三个；而原文网格是 45° 一格（180 / 225 / 270）。这处偏差我保留他的口径 ——；角度表是产品决定，几何（内径比例、环带厚）才归原文管；记一次教训：我先量了他的截图，被直接打回「你把它逆向过来啊」——；截图有抗锯齿/缩放/色值衰减，真值只在安装目录里

        const FLYOUT_INNER_SCALE = 0.7;   // GraphFlyoutInnerRadiusScale
        // 终裁 v4（比例锚选区宽）→ **v28 修订：同心圆**（吊坠废止）；v25.2「屏幕定值」被打回（缩小 zoom 后装饰相对节点巨大）；v26.1「基准值 × zoom」被打回（蓝图大卡选中时装饰停在 199px 被卡盖住）；圆心的同心圆，节点框压在圆上面）；⇒ ① 圆心 = 选区盒中心（v28 同心，见 fanGeom）；② 比例尺 s = 选区**宽度** / 217.5。217.5 = 参考档（用户认可的定档截图）；蓝图卡 290 逻辑宽 × 0.75 zoom 的屏幕宽 —— 该图里盘径 108 = 0.50×宽、；环外缘 199 = 0.92×宽，**两个圆都小于节点**，这就是要复刻的锚；选区宽已含 zoom ⇒ 滚轮缩放 1:1 跟节点缩（用户的 1:1 令照旧成立）
        const DISC_R_PX = 54;
        const RING_WIDTH_PX = 43.5;       // 蓝环厚（3.5 + 40，「厚度往内圈加40像素」）
        // v23.5（用户质问「为啥去除紫色层把粉色删了」）：紫色层 = **环与盘的重叠区；（半透明蓝压在粉上显紫）。粉盘恢复；环改为内缘离盘外缘 2px、43.5 厚全部朝外铺；—— 两环相切不相叠，紫色自然消失。「往内加粗」的旧语义（压进盘里）废止：那正是造出紫色的原因
        const RING_CLEARANCE_PX = 2;
        /* v28.2 按钮带与环外缘的间隙（× s）。**抄 Houdini 实物**（用户 2026-10-30 令；「它的那个扇形的大小还有距离，你可以直接抄一下」）：原图量得 块内缘/盘外缘；≈ 140/108 = 1.30 ⇒ ringOut(99.5) × 1.30 − 99.5 ≈ 30。（v28.1 的 18 是；按「刚让开瓦片半对角」定的，比对原版还是贴太近 */
        const BTN_GAP_PX = 30;
        /** v28.2 按钮带径向厚度（× s）。抄 Houdini：块外缘/内缘 ≈ 195/140 = 1.39
         *  ⇒ 带厚 = 0.39 × 内缘(129.3) ≈ 50。 */
        const FLYOUT_BAND_PX = 50;
        /* v28.3 外缘弧线（v28.2 画成整圈被用户对照原版打回：「它的只有在那些扇形按钮上；才有，扇形的圈是没有这条线的」）—— 灰线只贴每块自己的外缘、与块同起止；径向：中心线 = rOut + OFFSET（宽 WIDTH ⇒ 覆盖 [rOut, rOut+OFFSET+宽/2]；与块外缘相切）。原版激活时该段变亮蓝粗条 —— 亮态后面调 */
        const TRACK_OFFSET_PX = 2;
        const TRACK_WIDTH_PX = 4;
        /* 参考档选区宽：定档截图里蓝图卡 290 逻辑宽 × 0.75 zoom = 217.5 屏幕px；s = 选区宽 / 217.5 ⇒ 那张卡选中时 s=1（盘 108 / 环外缘 199 逐像素复刻）；任何节点任何 zoom 都是同一套比例（盘 0.50W / 环 0.92W，恒小于节点） */
        const REF_SELECT_W_PX = 217.5;

        // ── Houdini 原文的**绝对**尺寸（英寸 × 200 px/in @100% 缩放）────────────；0.9 英寸**，节点大小不参与（节点多大都画同一圈）。实测对不上就在这里 ——；我们 110px 的瓦片算出 rOut 只有 99px，Houdini 是 180px
        const INCH_PX = 200;                       // 200 px/in（由 0.45in ↔ 90px 互证）
        /* ⚠ 这里改过一次读法，记清楚为什么换成 90：`GraphFlyoutOuterRadius: 0.9` 若当成**半径** ⇒ 180px，是牌宽 110 的 1.6 倍、；节点占位半径（60px）的 3 倍 —— 环离牌边 100px 开外，用户 2026-10-30 按图指认；「环太大」（红箭头 3）。当成**直径** ⇒ 半径 0.45in = **90px**，与；`GraphMinFlyoutOuterRadiusInches: 0.45` 同值，且内径 0.7×90 = 63px 正好压在；节点半对角（57px）外侧 6px —— 这才是一圈「贴着节点」的 flyout 该有的样子 */
        const FLYOUT_OUTER_PX = 0.45 * INCH_PX;    // GraphFlyoutOuterRadius（按直径读 = 0.45in 半径）
        const FLYOUT_REGION_ALPHA = 0.8;           // GraphFlyoutRegionAlpha
        const FLYOUT_ICON_SCALE = 0.3;             // GraphFlyoutFlagIconScale（相对环带厚）
        /** v28.2 带厚真相源已上移到常量区（FLYOUT_BAND_PX = 50，抄 Houdini 外/内缘比）。 */

        /** 角度 → 内容的**唯一真相源是上面的 `FLAG_ACTS`**（v30：45 bypass / 135 lock /
         *  225 template / 315 display，四面旗取四个角）。这里只剩几何，不再抄一份角度。 */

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

        /* 环形几何 v28（同心圆 · 外圈按钮）：圆心 = **选区盒中心**（用户 2026-10-30；手绘定稿「节点需要位于中心」—— 粉盘与蓝环是以节点中心为圆心的同心圆；节点框与端口压在圆上面，层级由 v27.2 的垫底层保证）；半径 = 基准值 × s，s = 选区**宽度** / 217.5（见常量区终裁 v4）；选区宽已含 zoom ⇒ 滚轮缩放 1:1 跟节点缩；选区变宽（大卡/多选）装饰同步变大；扇形按钮带**整体在环外缘之外**：rIn = 环外缘 + BTN_GAP，rOut = rIn + 带厚；（带厚 = 原扇带 27，尺寸保持）—— 按钮不再叠在盘/环带里；⚠ **没有画布余量钳制**（v21 的「拖到边缘会缩小」用户口中就是「变形」；2026-10-30 明令不许）：撞到侧栏就让出界部分被 svg 裁掉，宁可裁不缩；盘/环尺寸只受下面的直径硬顶管（v27.2 用户令「直径不能超过节点的宽度」） */
        function geomFromBox(b: any) {
            // 有限性闸：盒缺格 / 非有限数一律不画。NaN 一旦进几何，sectorPath 与嵌套 svg 的；width/height/x/y 会落成非法值 —— 浏览器把非法宽高当 auto，槽位图标铺满全幅
            if (!b || ![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) return null;
            // ① 比例尺 s：节点**宽度** ÷ 参考档 217.5。下限 0.3；上限 4
            let s = Math.min(Math.max((b.maxX - b.minX) / REF_SELECT_W_PX, 0.3), 4);
            // ② 环外缘直径 = 2 × (DISC_R + CL + RW) × s 恒 ≤ 0.98 × 节点宽
            s = Math.min(s, ((b.maxX - b.minX) * 0.98) / (2 * (DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX)));
            // 整把扇形（含按钮带）不许大过视口短边
            const VIEWPORT_FIT = 0.9;
            const bandDiaAt = (k: number) => 2 * ((DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX + BTN_GAP_PX + FLYOUT_BAND_PX) * k);
            const fit = Math.min(window.innerWidth || 0, window.innerHeight || 0) * VIEWPORT_FIT;
            if (fit > 0) s = Math.min(s, fit / bandDiaAt(1));
            // ③ 同心圆心 = 盒中心。
            const cx = (b.minX + b.maxX) / 2;
            const cy = (b.minY + b.maxY) / 2;
            // ④ 按钮带：环外缘半径 = 盘半径 + 让位 + 环厚
            const ringOutR = (DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX) * s;
            const rIn = ringOutR + BTN_GAP_PX * s;
            const rOut = rIn + FLYOUT_BAND_PX * s;
            const band = rOut - rIn;
            return {
                cx, cy, rIn, rOut, band, s,
                rMid: (rIn + rOut) / 2,
                iconSize: Math.max(15 * s, Math.min(26 * s, band * 0.62)),
                alpha: FLYOUT_REGION_ALPHA,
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

        /** 一层扇形：按每项自己的弧段摆块，每块 = 环带扇形 + 外缘弧线 + 图标 + title。
         *  返回 { vnodes, pickerAnchor } —— 拾色器的锚点从色块那一路带出来（它画在环外）。 */
        function fanLayer(g, acts) {
            const vnodes = [];
            let pickerAnchor = null;
            assignArcs(acts);
            for (const act of acts) {
                const deg = act.deg;
                // 不是切向药丸 —— 昨天那版 rect 药丸（独立圆角块）被否了。`sectorPath` 本来；a1..a2 的弧段，两端各收 2.5° 留缝（45° 块 → 40° 块，图2 里块与块是分离的）；v28：g.rIn/rOut 已是**环外按钮带**（fanGeom 外移），块天然不叠盘/环；图标照旧钉在弧段角中点（arcRanges 以动作角为中心对称，(a1+a2)/2 === deg）；v28.1：端缝 GAP_DEG 8 → 2.5（用户实看「间距太大了，应该比较小」——；原 16° 大缝把 45° 块削到 29°，缩成五颗碎钮；现在缝 5°、块 40°；恢复 Houdini flyout 的连排观感）
                const GAP_DEG = 2.5;
                const d = sectorPath(g.cx, g.cy, g.rIn, g.rOut, act.a1 + GAP_DEG, act.a2 - GAP_DEG);
                // 扇形的圈是没有这条线的」）—— 灰线只贴**每块自己**的外缘，与块同起止；状态后面调；弧线住 <g> 里，亮态可用 `.sel-ring__slot--on` 选择器接管；径向只铺 [rOut, rOut + OFFSET + 宽/2]，与块相切不相叠；⚠ 色值按浅色画布取（Houdini 深底用 150 灰，我们浅底加深到 110 才可见）
                const rTrack = g.rOut + TRACK_OFFSET_PX * g.s;
                const [tx1, ty1] = polar(g.cx, g.cy, rTrack, act.a1 + GAP_DEG);
                const [tx2, ty2] = polar(g.cx, g.cy, rTrack, act.a2 - GAP_DEG);
                const trackD = `M${tx1.toFixed(2)} ${ty1.toFixed(2)}`
                    + ` A${rTrack.toFixed(2)} ${rTrack.toFixed(2)} 0 0 1 ${tx2.toFixed(2)} ${ty2.toFixed(2)}`;
                // 状态类挂在 <g> 上（不挂 path）：图标是 path 的兄弟，color 要从 <g> 继承下去
                const cls = ['sel-ring__slot'];
                if (act.danger) cls.push('sel-ring__slot--danger');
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
                    // 外缘弧线垫在扇块下面（后画者在上）
                    h('path', { class: 'sel-ring__track', d: trackD, fill: 'none', stroke: 'rgba(110,110,110,0.8)', 'stroke-width': TRACK_WIDTH_PX * g.s }),
                    h('path', { class: 'sel-ring__sector', d }),
                    icon(act.icon, Math.round(g.iconSize), ix - half, iy - half),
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

        /* 持久环（Houdini 显示/渲染旗环，2026-12-18 1:1 对齐）：
           - 以前这里画的是「选中装饰盘/环」并挂在 menuBox（选区）上；Houdini 源码/文档里
             **环属于旗标、不属于选中**：显示旗开 → 蓝环（GraphDisplayFlag #308DFF），
             渲染旗开 → 紫盘（GraphRenderFlag #A779FF）（network/flags.html；SOP 点显示旗两旗同开）。
           - 所以宿主改挂在带 display 位的节点上、常显（与悬停/选中无关）；位置仍量该节点 DOM 盒。
           - 扇形按钮（node ring）另由悬停 100ms 触发，见 setup 里的 hover 监听。 */
        function renderHalo() {
            const n = flaggedNode.value;
            if (!n) return null;
            const halo = nodeHaloForNode(n && n.data);
            if (!halo.ring && !halo.disc) return null;
            const target = decorTarget();
            if (!target) return null;
            const b = boxForNode(n);
            if (boxOffscreenOf(b)) return null;
            const g = geomFromBox(b);
            if (!g) return null;
            const rDisc = DISC_R_PX * g.s;
            const decor = [
                ...(halo.disc ? [h('path', { class: 'sel-ring__disc', d: discCirclePath(g.cx, g.cy, rDisc) })] : []),
                // 环宽必须 inline 且乘 s（CSS 里写不出 zoom）；键名 kebab 'stroke-width'（SVG 属性区分大小写）
                ...(halo.ring ? [h('circle', {
                    class: 'sel-ring__ring', cx: g.cx, cy: g.cy,
                    r: rDisc + (RING_WIDTH_PX / 2 + RING_CLEARANCE_PX) * g.s,
                    'stroke-width': RING_WIDTH_PX * g.s,
                })] : []),
            ];
            return h(Teleport, { to: target }, [
                h('div', { class: 'sel-decor-root', 'aria-hidden': 'true' }, [
                    h('svg', { class: 'sel-ring sel-decor' }, decor),
                ]),
            ]);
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
            // 拆层（v24 → v27.2）：粉盘/蓝环已搬进 .vue-flow 的垫底层（renderDecorRoot；由主 return 与本层同批渲染）；这里只剩扇形块 —— 交互主层只留要接点击的东西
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

        /** 合并节点：外圈由瓦片里的 .alpha-node__ring（merge-outer-ring 原版浮窗）负责；
         *  这里不再叠一套旧扇形（否则选中+悬停时两圈扇区/图标叠在同一位置）。
         *  判据取节点类型（vue-flow 根类名 vue-flow__node-合并 同源），不看皮肤/标题。 */
        function isMergeRingNode(n: any): boolean {
            if (!n) return false;
            if (n.type === '合并') return true;
            const d = n.data || {};
            return d.nodeType === '合并' || d.type === '合并';
        }
        return () => {
            // 持久环（显示/渲染旗）与悬停、选中都无关：每帧照画
            const haloVnode = renderHalo();
            // 扇形（node ring）：悬停 100ms / Ctrl 立即触发，只作用于 hoveredNode；组模式保留选区驱动
            const fanNode = fanOpen.value && hoveredNode.value && !isMergeRingNode(hoveredNode.value) ? hoveredNode.value : null;
            let fanVnode = null;
            if (groupMode.value && menuBox.value) {
                if (!boxOffscreen()) {
                    // 组模式：只给组自己的三个动作（改名/颜色/拆框），节点级批量项一概不出现
                    const g = props.group as { id: string; name: string; color: string };
                    // 组模式（2026-12-18）：Houdini 无分组环，按节点环同一套设计语言对齐 ——
                    // 同一 45° 角栅格（45/135/225/315 + 270 信息位），三个动作占 45/225/315 三角：
                    // 改名 45(右上)、颜色 225(左下，拾色器仍朝左弹)、拆框 315(左上，危险动作远离拾色器)。
                    // 旧位 270(左) 会跟节点环的信息位打架，且三点不匀称。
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
                fanVnode = h('div', { class: 'sel-menu-root' }, renderFan(acts1, { rows: [
                    { label: '图标', colors: DEFAULT_COLORS, onPick: (c) => onSetColor(c), active: (c) => curIconColor.value === c, clear: true },
                    { label: '节点', colors: DEFAULT_COLORS, onPick: (c) => onSetNodeBg(c), active: (c) => curBgColor.value === c, clear: true },
                ] }));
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
