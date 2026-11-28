// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// standalone/components/NodeTitleBar.js
// ============================================================================
// 节点选中浮窗菜单 v27（2026-10-30「挂底吊坠 · 下半圆 5 槽」）—— 一个形态，处处如此：
//   · 收起瓦片 / 展开板 / 多选 / 组 → **同一扇形**，圆心 = 选区底边正下方
//     （用户 2026-10-30：「圆是在节点的底部的，而且大小小于整个节点」——
//     盘径 = 0.50 × 选区宽、环外缘 = 0.92 × 选区宽，整套装饰挂在节点底下，与节点零重叠）。
//   · v27.2（同日）层级与直径双修：① 粉盘/蓝环拆进 `.vue-flow` 里的 `.sel-decor-root`
//     （z 2：高于点阵网格(0)、低于分组背板(3)与节点视口(4)）—— 旧版整个菜单层
//     z 10001 压在 `.vue-flow`（z 0 层叠上下文）之上，盘/环把一切节点与端口盖在下面
//     （用户 2026-10-30 令「应该放在节点和节点接口的最下面」；层叠结构实测坐实：
//     selected 节点的 z 10002 困在视口上下文里，跟 10001 比是跨上下文的假赢）；
//     ② 环外缘**直径**恒 ≤ 0.98 × 选区宽（fanGeom 直径硬顶）—— s 托底/钳制再怎么
//     抬也不许顶穿节点宽度（用户令「最大的部分不能超过节点的宽度」）。
//   · **槽位固定 5 格**（用户 2026-10-29：「就 5 个槽，多出来的都删掉」）。角度只在
//     `FAN_SLOTS` 里写一次：90° 忽略 / 135° 子图 / 180° 重置 / 225° 调色 / 270° 独立页，
//     全部落在**下半圆**（吊坠在节点底下，上半圆空着 —— 块再也不会压到节点与端口）。
//     几何取 Houdini 原文（`GraphFlyoutInnerRadiusScale: 0.7` ⇒ 环带恒占外侧 30%）。
//   · 270° 那格是「独立页」，单击直达（2026-10-30 用户裁定「直接在左边显示展开的内容」），
//     不再经二层确认块；270° = 正左，守着「感叹号在左边」的旧令。
//   · v10 之前 `buildActions()` 产出的另外六项（单独输出 / 克隆 / 折叠 / 忽略 / 存为蓝图 /
//     删除）从头到尾**没被任何槽位消费** —— 环形菜单改成扇形后它们就再没上过屏。用户上面那句
//     「多出来的都删掉」就是删它们：功能一个不少（右键菜单里都在），只是不再在扇形里留残影。
//   · 前几版（贴角弧 / 楔形扇 / 圆钮扇 / 双排格 / 半圆 / 挂底小盘 / 侧翼竖条 / 8 等分整圈）
//     全是手估的形，用户 2026-10-29 逐条推翻；现按他给的角度表 + 原文几何落。
//   · **v28（同日「同心圆 · 外圈按钮」）**：用户手绘定稿 ——
//     ① 粉盘/蓝环改为以**节点中心**为圆心的同心圆（挂底吊坠废止，PENDANT_GAP_PX 退役；
//     节点框与端口压在圆上，层级维持 v27.2 的垫底层不变）；
//     ② 扇形按钮整体**外移到环外缘之外**（径向从 环外缘 99.5s + 间隙 起，不再叠在盘/环带里）；
//     ③ **余量钳制整段删除** —— v21 的「拖到边缘会缩小」用户口中就是「变形」，不许：
//     撞到侧栏就让出界部分被 svg 裁掉，宁可裁不缩（盘/环尺寸只受 v27.2 直径硬顶管）；
//     ④ 五槽改占钟表 8 格中的 5 格：**12 / 3 / 6 点必须空**，按钮 = 45(1:30) /
//     135(4:30) / 225(7:30) / 270(9:00 正左) / 315(10:30)——顺时针循环序与 v27 一致
//     （忽略→子图→重置→颜色→独立页），「独立页」仍守 270° 正左（「感叹号在左边」旧令）；
//     组模式三动作同盘取 45 / 225 / 270。
//   · **v28.1（同日实看三连修，蓝图卡适配先搁置——用户裁定蓝图要重做，不值得适配）**：
//     ① 块间缝 16° → 5°（GAP_DEG 8→2.5，「间距太大了」）；② 按钮带加厚 27 → 36
//     （「扇形部分的宽度太小了」）；③ 按钮带外移 gap 6 → 18（同心几何下块内角压住
//     瓦片半对角线，「有一点点挡住了我们的节点」——推导见 BTN_GAP_PX 注）。
//   · **v28.2（同日「抄 Houdini 实物」定稿）**：用户贴来原版截图令「扇形的大小还有
//     距离，直接抄一下」——按图量得比例照搬：① 块内缘 = 盘外缘 × 1.30（gap 18→30）、
//     ② 带厚 = 内缘 × 0.39（36→50）；③ **外缘弧线**：灰色细弧只贴每块自己的外缘、
//     与块同起止（v28.2 首版画成整圈被用户对照原版打回：「扇形的圈是没有这条线的」），
//     块激活态变亮蓝粗条 —— 亮态后续再调；
//     ④ 本套样式即**锁定基准**（用户令「把这一个锁定下来，后面所有选中的节点都按照
//     你这一个的样式来」）—— 单选与组共用这一层。
//   · **2026-11-04 多选不再摆这一层**（用户：「多选的时候，不要用圆盘的那个菜单，可以
//     试试右键的那种菜单，不然会很奇怪」）：多选选区的宽盒按 `s` 把整把撑大（:555 实拍
//     满屏一个巨幅图标），而这一档只剩「忽略」「颜色」两格（另三格标了 single），两格
//     右键菜单都有 —— 撤的是这一层，不是动作。锁 `selection-flyout-scope.test.ts`。
// ============================================================================

import { defineComponent, h, ref, computed, watch, Teleport } from 'vue';
// 组的色板与 GroupLayer / CanvasPanel / lib 共读同一份 —— 本文件再抄一组就会有两套档位。
// ⚠ 这个 import 是测试跑出来的：本文件带 `@ts-nocheck`，「用了符号没 import」类型闸根本
//   看不见（的 jobMark、的 isApiKeyMask 同一族），运行到展开色板那一步才炸。
import { GROUP_COLORS, DEFAULT_COLORS } from './node-groups.ts';
// 「这一型是产出端」的判据（terminalIdsOf）不住这一层了：收成 5 格扇形之后这一层没有 ▶，
// 判据的两位消费者是节点右键「单独输出」与组标题条那颗运行钮（见下面 onResetNode 后那段）。
// 进度读数：执行器经引擎的 ctx.reportProgress 写进 execution-status 的 nodeProgress（）。
import { nodeProgress } from './core-execution-status.ts';
import { batchNext } from './core-batch-state.ts'
// 与原版 ComfyUI 接近的默认调色板 (12 色) — 设计稿 sel-toolbar__color-swatch 4×3 网格
// （定义已上移 lib/node-groups.ts：属性栏设置页等消费方共读一份，2026-10-16）;

export default defineComponent({
    name: 'NodeFloatingMenu',
    props: {
        nodes: { type: Array, default: () => [] },
        nodeDefs: { type: Object, default: () => ({}) },
        viewport: { type: Object, default: () => ({ x: 0, y: 0, zoom: 1 }) },
        /**
         * v27.3 选中身份版本号（CanvasPanel 的 onSelectionChange 每次 bump）。
         * 为什么必须要有：`update:nodes` 事件在「纯选中切换」时并不发，
         * nodes[].selected 的响应式通知在热切换（已选中 A → 点 B）上整条沉默 ——
         * 没有它，menuBox 与扇形/装饰几何全部冻结在上一选区（2026-10-30 浏览器实测）。
         * menuBox 顶部 void 读它注册依赖：选中一变 ⇒ 盒与几何整体重算。
         */
        selectionRev: { type: Number, default: 0 },
        /**
         * 此刻被选中的**分组**（没有就是 null）。
         * 组是一种独立的选区，不是「组里那些节点的别名」—— 用户 2026-10-02 原话：
         * 「现在选中后变成了全选所有的节点，应该不是这样子的。你要学一下 ComfyUI」。
         * 所以这块菜单在组模式下只给组自己的三个动作，节点级批量项一概不出现。
         */
        group: { type: Object, default: null },
    },
    emits: [
        // v11：只留**扇形真会发**的那几条。v10 之前这里还挂着 update-node-title /
        // toggle-collapse / delete-nodes / duplicate-nodes / toggle-bypass /
        // convert-to-subgraph / run-to-nodes —— 六项动作删掉后一条都不会再 emit，
        // 声明留着就是「没有生产者的皮肤」（父组件那侧也一并删了监听）。
        'set-node-color',
        // 双层颜色菜单第二排（2026-10-29 用户裁定）：节点**整体**色 —— data.bgColor。
        // 与第一排（图标/端口色 data.color）分开落，普通节点与蓝图外壳各自消费。
        'set-node-bg',
        'reset-node',
        // 扇形 270° 「独立页」（用户 2026-10-29）：节点内容单独成页，不跟节点一起展开/收起。
        'open-node-page',
        // 扇形 45° 「转换为实例子图」（2026-10-30 用户令「还有一个是转换成子图的」）：
        // 与右键菜单同一条路（useInstanceContainer.onCreateInstanceContainer）。
        'convert-instance',
        // 扇形 45° 「忽略节点」（2026-10-30 用户令「这个改成忽略节点啊」，顶替克隆）：
        // 方向判据 batchNext 与右键菜单同源（lib/batch-state.ts 那一份）；克隆退回
        // 右键菜单 / Ctrl+D（useNodeOperations.onDuplicateNodes 路线不变）。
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
        // 换选区就把色板收起来 —— 上一颗节点开着色板换到下一颗，色板会指向错的节点。
        watch(selectedIds, () => { showColorPicker.value = false; });
        // 选区只会有一个主人：一旦有节点被选中，菜单就交回节点（CanvasPanel 那侧同时清掉
        // selectedGroupId，两处判据读的是同一份 nodes.selected）。
        const groupMode = computed(() => !!props.group && selectedNodes.value.length === 0);

        // ── 落定校验（v7.1 起）───────────────────────────────────────────────
        // 环的位置在渲染那一刻从 menuBox 现量取，但渲染可能
        // 发生在「拖拽途中 / 展开动画中」—— DOM 还在飞，量到的是中途值，而之后
        // 未必再有任何响应式变化触发重渲染（E2E 实证：盘冻结在拖拽途中位置 44px）。
        // 办法：每次渲染后下一帧重算一次几何，key 变了才补一次重渲染；稳定即停。
        const renderTick = ref(0);
        let lastLayoutKey = '';
        let settlePending = false;
        function scheduleSettleCheck() {
            // 一帧只许挂一枚：渲染途中反复 schedule 会把 rAF 队列堆成几十枚，
            // 每枚都读几何、都可能 bump，落定校验自己变成抖动源。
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

        // 兜底盒的高与宽同一族读法（dimensions 真身优先）；80 与 CanvasPanel 连线锚点
        // 那条算式同一个兜底数，不另立一档。
        function getNodeHeight(node) {
            if (!node) return 80;
            return node.dimensions?.height || node.data?.height || node.height || 80;
        }

        function onResetNode() {
            if (selectedSingleNode.value) emit('reset-node', selectedSingleNode.value.id);
        }
        // 「单独输出」那颗 ▶ **不住这一层**：2026-10-29 用户把浮窗收成 5 格扇形（「就 5 个槽，
        // 多出来的都删掉」）以后，这一层再留一份 runTargets + onRunToNodes + 'run-to-nodes' 就是
        // 一件没有生产者也没有消费者的皮肤（父侧监听同批删过）。判据本身还在两处真在跑：
        // 节点右键「单独输出」（useContextMenu）与组标题条那颗 ▶（GroupLayer 过 terminalIdsOf）。
        /**
         * 这颗钮自己的读数：整张图里**正在被上报进度**的那一颗。
         * 为什么不只看被选中的那几颗：复刻页一次 Queue Prompt 里，引擎只把「提交那一颗」（产出端）
         * 标成 running，而 ComfyUI 那侧真的在算是链上的采样器 —— 进度帧里的 node 就是那颗的画布 id
         * （编译图的键 = 画布节点 id）。所以钮上得说得出「谁在算、算到第几步」，
         * 只报一个百分比会被读成「我按的这颗自己慢」。
         * 一个读数都没有 ⇒ null ⇒ 钮回到静止的三角：不摆 0%，也不摆一条永远转的假动画。
         */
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
            if (selectedSingleNode.value) emit('set-node-color', selectedSingleNode.value.id, color ?? null);
            showColorPicker.value = false;
        }
        // 第二排：节点整体色。null = 清掉自定义色，回到默认皮肤（画板上的「无色」格）。
        function onSetNodeBg(color) {
            if (selectedSingleNode.value) emit('set-node-bg', selectedSingleNode.value.id, color ?? null);
            showColorPicker.value = false;
        }
        /** 当前单选节点的两路颜色读数（点亮「正在用的那格」用；没有单选就都不亮） */
        const curIconColor = computed(() => (selectedSingleNode.value?.data?.color || null) as string | null);
        const curBgColor = computed(() => (selectedSingleNode.value?.data?.bgColor || null) as string | null);

        // 选区包围盒（屏幕坐标）：环的圆心与半径都从这里出。
        /**
         * 浮层那一条的高度（横条时代的遗留量）。
         * ⚠ 2026-11-02 搬运单元 B 时，这一枚定义被我随冲突块一起丢了，但下面 `menuBox`
         * 的两句 `... - MENU_H - 8` 还在用它 ⇒ 渲染函数直接 `MENU_H is not defined`，
         * 你屏上看到的正是那颗「主视图渲染出错」。定义补回、用法不动：
         * 环形菜单时代 `menuBox` 只剩**数据盒**这一职（组与 DOM 量不到时兜底），
         * 它的 top 仍要给一条横条留位，所以这个数还是 42。
         */
        const MENU_H = 42;
        const menuBox = computed(() => {
            // v27.3：选中身份变 ⇒ 盒必须重算。`update:nodes` 在纯选中切换时不发、
            // selected 的响应式通知在热切换（已选中 A → 点 B）上整条沉默 —— 这里
            // void 读版本号 prop 注册依赖：CanvasPanel 每次 onSelectionChange bump
            // ⇒ 本 computed 整体重算 ⇒ 渲染重跑，几何从 DOM 实时读，跑一次就对。
            void props.selectionRev;
            const vp = props.viewport || { x: 0, y: 0, zoom: 1 };
            const zoom = vp.zoom || 1;
            // 兜底盒必须是**真盒**（minX/minY/maxX/maxY，本地系 = flow×zoom + vp，与
            // domSelectBox 同一坐标系）。2026-11-12 事故：旧版这里只回 {left,top} 一个点，
            // 而 domSelectBox 在 DOM 还没贴上 .selected 的那一拍（多选→再选另一颗的热切换）
            // 拿它当盒用 ⇒ maxX/minX 读成 undefined ⇒ 整把扇形几何 NaN ⇒ 嵌套 svg 的
            // width/height/x/y 落成非法值被浏览器当 auto ⇒ 槽位图标铺满全幅（用户实拍的巨幅怪图标）。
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

        /** 画布可视区（**本地坐标**）。本组件所有 left/top 都是「画布容器本地系」——
         *  menuBox = flow*zoom + vp.x，原点 = pane 左上；按钮挂在 .sel-menu-root
         *  （absolute inset:0，覆盖 pane 同一块）。而 getBoundingClientRect 量出来
         *  是 client 系 —— 两系之间横着 pane 的偏移（实测 np-canvas 在 (240,48)）。
         *  不转系的话右钳恒不咬合（本地 x 上限 1040，钳到 client 1276 等于没钳），
         *  环形菜单照样钻进右侧属性面板 —— 2026-10-28 穿模实证的真正根因。
         *  边界来源：pane rect 为本地原点基准；右侧属性面板是浮在画布上的覆盖层，
         *  可见画布右界 = 面板左缘；另带回小地图 .alpha-minimap 左/上界（本地系），
         *  调用方对落入其范围的元素做避让。pane 取不到再退根容器 / 整窗。 */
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
            // ⚠ 不许拿本菜单自己的根（.sel-menu-root）当边界：它是 inset:0 的覆盖层，
            // 量它等于「菜单用自己的盒判自己该不该隐藏」—— 量到 0×0（jsdom / 首帧未布局）
            // 就把整把菜单判成出界，下一帧又判回来，隐藏/显示来回抖（2026-11-12 实测递归更新）。
            return { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight, mmLeft: 0, mmTop: 0 };
        }
        /** 选区盒是否完全滚出画布可视区（留 48px 余量）—— 出界即隐的判据 */
        function boxOffscreen() {
            const b = menuBox.value;
            if (!b) return true;
            const bd = canvasBounds();
            const M = 48;
            return b.maxX < bd.left - M || b.minX > bd.right + M || b.maxY < bd.top - M || b.minY > bd.bottom + M;
        }

        // 通用 SVG 图标工厂。给 x/y 就是**内嵌** svg（画在环形槽位里，由 x/y 摆位），
        // 不给就是独立一份 —— 圆钮 / 工具条 / 环形槽位共读同一份 paths。
        function icon(paths, size = 16, x = null, y = null) {
            const p = {
                width: String(size), height: String(size), viewBox: '0 0 24 24',
                fill: 'none', stroke: 'currentColor',
                'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
            };
            if (x !== null) { p.x = String(x); p.y = String(y); }
            return h('svg', p, paths);
        }
        /** 内置图标三条（扇形槽位与将来复用同一个出口） */
        const ICON_RESET = [
            h('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }),
            h('path', { d: 'M3 3v5h5' }),
        ];
        const ICON_COLOR = [
            h('circle', { cx: '12', cy: '12', r: '10' }),
            h('circle', { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' }),
        ];
        const ICON_PAGE = [
            h('circle', { cx: '12', cy: '12', r: '9' }),
            h('line', { x1: '12', y1: '10.5', x2: '12', y2: '16.5' }),
            h('line', { x1: '12', y1: '6.8', x2: '12', y2: '7.8' }),
        ];
        // 转换为实例子图（45°）：外框收拢三颗点 —— 「把选中的收进一颗容器」的形
        const ICON_SUBGRAPH = [
            h('rect', { x: '4', y: '4', width: '16', height: '16', rx: '3' }),
            h('circle', { cx: '8.5', cy: '9', r: '1.3', fill: 'currentColor', stroke: 'none' }),
            h('circle', { cx: '15.5', cy: '9', r: '1.3', fill: 'currentColor', stroke: 'none' }),
            h('line', { x1: '8.5', y1: '15', x2: '15.5', y2: '15' }),
        ];
        // 忽略节点（45°）：圆圈 + 斜杠 —— 「停用/绕过」的通用形（克隆图标随用户令退役）
        const ICON_BYPASS = [
            h('circle', { cx: '12', cy: '12', r: '9' }),
            h('line', { x1: '5.8', y1: '5.8', x2: '18.2', y2: '18.2' }),
        ];

        // ── 扇形槽位表（v28：同心圆 · 外圈按钮 · 钟表 8 格占 5 格）──────────────
        // 角度的**唯一真相源**：改动作改这里，改角度也改这里；render() 不再自己写角度。
        // **8 等分圆、5 占 3 空**（用户原话「它是 8 块组成的，就是一个圆按直径切成 8 份」）。
        // ⚠ **角度系 = 渲染层 polar 的「0=正上、顺时针」**（0 上 / 90 右 / 180 下 / 270 左）。
        // ── 槽位角度（v28 钟表盘）：8 格占 5 格，12 / 3 / 6 点必须空（用户手绘定稿）──
        //   45°  右上(1:30) = 忽略节点（多选可用）
        //  135°  右下(4:30) = 转换为实例子图
        //  225°  左下(7:30) = 节点颜色
        //  270°  正左(9:00) = **展开**（用户原话「我要的感叹号是在左边」）—— 打开节点独立页
        //  315°  左上(10:30) = 重置节点
        //  循环序与 v27 一致（忽略→子图→重置→颜色→独立页）—— 旧令「上下和右边不放」
        //  在同心圆几何下由这张表直接兑现：0°(12点) / 90°(3点) / 180°(6点) 无槽。
        const FAN_SLOTS: Array<{ key: string; deg: number; title: string; single?: boolean; icon: unknown[] }> = [
            { key: 'bypass', deg: 45, title: '忽略节点 (Bypass)', icon: ICON_BYPASS },
            { key: 'to-subgraph', deg: 135, title: '转换为实例子图（只收进本页）', single: true, icon: ICON_SUBGRAPH },
            { key: 'page', deg: 270, title: '展开（在左侧打开节点内容页）', single: true, icon: ICON_PAGE },
            { key: 'reset', deg: 315, title: '重置节点 (Reset)', single: true, icon: ICON_RESET },
            { key: 'color', deg: 225, title: '节点颜色（图标 / 节点 两排）', icon: ICON_COLOR },
        ];
        const FAN_SLOT_COUNT = 5;
        // 槽位物理占位 = 中心角 ±22.5°（`radialmenu.py`：8 等分 45°，槽 k 顺时针 = 360 − 45k）。
        const FAN_SLOT_HALF_DEG = 22.5;   // 360 / 8 / 2
        /** 一串中心角 → 各自的连续弧段 [a1,a2]。**角度几何的唯一规则**：
         *  5 占 3 空之后（v15：45/135/225/270/315）邻距不再相等（45→135 差 90°、225→270 只差
         *  45°），「中点切」会把宽距块切成 67.5°、窄距块 45° —— 实拍里「这两个的宽度不对」
         *  就是它。规则改为：**槽宽 = min(邻距/2, 22.5°)** —— 邻距 ≥45° 时每块拿满 45° 栅格
         *  宽（等宽，1:1 原版），邻距 <45° 才按中点缩（防重叠；组模式等非栅格排布仍适用）。
         *  ⚠ 画扇形（fanLayer/assignArcs）只走这一个函数 ——
         *  另算一遍就成第二份真相源（曾经就是这样：量余量用中点外扩、
         *  画图用另一套，两边差 5°，余量把环带压成 21px 细缝；v28 起余量钳制已废，
         *  本函数只剩画图这一个消费者，规则仍只许这一处）。 */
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

        /** 槽位 → 动作。空格与「当前选区不适用」的槽一律不产出（缺格不补位）。 */
        function fanActions() {
            const single = !!selectedSingleNode.value;
            const acts = [];
            for (const slot of FAN_SLOTS) {
                if (slot.single && !single) continue;
                if (slot.key === 'reset') {
                    acts.push({ key: slot.key, deg: slot.deg, title: slot.title, fn: onResetNode, icon: slot.icon });
                } else if (slot.key === 'color') {
                    acts.push({
                        key: slot.key, deg: slot.deg, title: slot.title, icon: slot.icon,
                        fn: () => { showColorPicker.value = !showColorPicker.value; },
                    });
                } else if (slot.key === 'page') {
                    // 2026-10-30 用户裁定「不需要节点展开，而是直接在左边显示展开的内容」：
                    // 一击直达 —— 直接开独立页（页面贴画布左区），不再经二层确认块。
                    // ⚠ onOpenNodePage(id) 认 id 才开（空参静默忽略），id 必须带上。
                    acts.push({
                        key: slot.key, deg: slot.deg, title: slot.title, icon: slot.icon,
                        fn: () => {
                            showColorPicker.value = false;
                            emit('open-node-page', selectedSingleNode.value?.id);
                        },
                    });
                } else if (slot.key === 'to-subgraph') {
                    acts.push({
                        key: slot.key, deg: slot.deg, title: slot.title, icon: slot.icon,
                        fn: () => emit('convert-instance', selectedSingleNode.value?.id),
                    });
                } else if (slot.key === 'bypass') {
                    // 方向判据与右键菜单同源（batchNext：整批都开着才关，混合一律开）——
                    // title 跟「要点下去会做什么」说，整批已忽略时槽位点亮（--on）。
                    // 不设 single：多选可用（与右键菜单的批量忽略同一语义）。
                    const next = batchNext(selectedNodes.value, 'bypass');
                    acts.push({
                        key: slot.key, deg: slot.deg,
                        title: (next ? '忽略节点' : '取消忽略') + ' (Bypass)',
                        icon: slot.icon,
                        on: !next,
                        fn: () => emit('toggle-bypass', selectedIds.value, next),
                    });
                }
            }
            return acts.slice(0, FAN_SLOT_COUNT);
        }

        // ── 环形菜单（v11：左侧扇形，2026-10-29 22:14 用户定角度表）────────────
        // 几何取 Houdini 原文，不是估的（清单：.tmp/node-style-spec.md）：
        //   GraphFlyoutInnerRadiusScale: 0.7  ⇒ 环带内径 = 0.7 × 外径，永远占外侧 30%。
        // 槽位角度**由用户给定**，不再自己从 aliases 推：他给的是 180 / 220 / 270 三个，
        // 而原文网格是 45° 一格（180 / 225 / 270）。这处偏差我保留他的口径 ——
        // 角度表是产品决定，几何（内径比例、环带厚）才归原文管。
        // 记一次教训：我先量了他的截图，被直接打回「你把它逆向过来啊」——
        // 截图有抗锯齿/缩放/色值衰减，真值只在安装目录里。

        const FLYOUT_INNER_SCALE = 0.7;   // GraphFlyoutInnerRadiusScale
        // 2026-10-30 终裁 v4（比例锚选区宽）→ **v28 修订：同心圆**（吊坠废止）。
        //   v25.2「屏幕定值」被打回（缩小 zoom 后装饰相对节点巨大）；
        //   v26.1「基准值 × zoom」被打回（蓝图大卡选中时装饰停在 199px 被卡盖住）；
        //   v27「挂底吊坠」也被 v28 打回（用户手绘定稿：粉/蓝两圆是以**节点中心**为
        //   圆心的同心圆，节点框压在圆上面）。
        //   ⇒ ① 圆心 = 选区盒中心（v28 同心，见 fanGeom）；
        //     ② 比例尺 s = 选区**宽度** / 217.5。217.5 = 参考档（用户认可的定档截图）
        //     蓝图卡 290 逻辑宽 × 0.75 zoom 的屏幕宽 —— 该图里盘径 108 = 0.50×宽、
        //     环外缘 199 = 0.92×宽，**两个圆都小于节点**，这就是要复刻的锚。
        //   选区宽已含 zoom ⇒ 滚轮缩放 1:1 跟节点缩（用户的 1:1 令照旧成立）。
        const DISC_R_PX = 54;
        const RING_WIDTH_PX = 43.5;       // 蓝环厚（3.5 + 40，「厚度往内圈加40像素」）
        // v23.5（用户质问「为啥去除紫色层把粉色删了」）：紫色层 = **环与盘的重叠区**
        // （半透明蓝压在粉上显紫）。粉盘恢复；环改为内缘离盘外缘 2px、43.5 厚全部朝外铺
        // —— 两环相切不相叠，紫色自然消失。「往内加粗」的旧语义（压进盘里）废止：
        // 那正是造出紫色的原因。
        const RING_CLEARANCE_PX = 2;
        /** v28.2 按钮带与环外缘的间隙（× s）。**抄 Houdini 实物**（用户 2026-10-30 令
         *  「它的那个扇形的大小还有距离，你可以直接抄一下」）：原图量得 块内缘/盘外缘
         *  ≈ 140/108 = 1.30 ⇒ ringOut(99.5) × 1.30 − 99.5 ≈ 30。（v28.1 的 18 是
         *  按「刚让开瓦片半对角」定的，比对原版还是贴太近。 */
        const BTN_GAP_PX = 30;
        /** v28.2 按钮带径向厚度（× s）。抄 Houdini：块外缘/内缘 ≈ 195/140 = 1.39
         *  ⇒ 带厚 = 0.39 × 内缘(129.3) ≈ 50。 */
        const FLYOUT_BAND_PX = 50;
        /** v28.3 外缘弧线（v28.2 画成整圈被用户对照原版打回：「它的只有在那些扇形按钮上
         *  才有，扇形的圈是没有这条线的」）—— 灰线只贴每块自己的外缘、与块同起止。
         *  径向：中心线 = rOut + OFFSET（宽 WIDTH ⇒ 覆盖 [rOut, rOut+OFFSET+宽/2]，
         *  与块外缘相切）。原版激活时该段变亮蓝粗条 —— 亮态后面调。 */
        const TRACK_OFFSET_PX = 2;
        const TRACK_WIDTH_PX = 4;
        /** 参考档选区宽：定档截图里蓝图卡 290 逻辑宽 × 0.75 zoom = 217.5 屏幕px。
         *  s = 选区宽 / 217.5 ⇒ 那张卡选中时 s=1（盘 108 / 环外缘 199 逐像素复刻），
         *  任何节点任何 zoom 都是同一套比例（盘 0.50W / 环 0.92W，恒小于节点）。 */
        const REF_SELECT_W_PX = 217.5;

        // ── Houdini 原文的**绝对**尺寸（英寸 × 200 px/in @100% 缩放）────────────
        // ⚠ 这三条以前是「从节点半对角线推」，那是错的：Houdini 的 flyout 半径是**固定
        //   0.9 英寸**，节点大小不参与（节点多大都画同一圈）。实测对不上就在这里 ——
        //   我们 110px 的瓦片算出 rOut 只有 99px，Houdini 是 180px。
        const INCH_PX = 200;                       // 200 px/in（由 0.45in ↔ 90px 互证）
        /** ⚠ 这里改过一次读法，记清楚为什么换成 90：
         *  `GraphFlyoutOuterRadius: 0.9` 若当成**半径** ⇒ 180px，是牌宽 110 的 1.6 倍、
         *  节点占位半径（60px）的 3 倍 —— 环离牌边 100px 开外，用户 2026-10-30 按图指认
         *  「环太大」（红箭头 3）。当成**直径** ⇒ 半径 0.45in = **90px**，与
         *  `GraphMinFlyoutOuterRadiusInches: 0.45` 同值，且内径 0.7×90 = 63px 正好压在
         *  节点半对角（57px）外侧 6px —— 这才是一圈「贴着节点」的 flyout 该有的样子。 */
        const FLYOUT_OUTER_PX = 0.45 * INCH_PX;    // GraphFlyoutOuterRadius（按直径读 = 0.45in 半径）
        const FLYOUT_REGION_ALPHA = 0.8;           // GraphFlyoutRegionAlpha
        const FLYOUT_ICON_SCALE = 0.3;             // GraphFlyoutFlagIconScale（相对环带厚）
        /** v28.2 带厚真相源已上移到常量区（FLYOUT_BAND_PX = 50，抄 Houdini 外/内缘比）。 */

        /** 角度 → 内容的**唯一真相源在上面的 `FAN_SLOTS`**（v28：45 忽略 / 135 子图 /
         *  225 调色 / 270 独立页 / 315 重置）。这里只剩几何，不再抄一份角度。 */

        /** 选中盒（v27.1 改 **DOM 实测**）：`.vue-flow__node.selected` 的 rect 并集 −
         *  pane 原点。数据侧的 dimensions 会与真身脱节（蓝图壳卡实测存 175 逻辑宽、
         *  DOM 真身 319 —— 比例尺按错宽算，吊坠缩成一坨，2026-10-30 实测坐实）；
         *  DOM rect 永远是真身，拖拽/缩放逐帧跟着走。取不到 DOM（竞态）或组模式
         *  （组不是 DOM 节点）退回 menuBox 数据盒。 */
        function domSelectBox() {
            if (groupMode.value) return menuBox.value;
            const pane = document.querySelector('.vue-flow__pane');
            const els = document.querySelectorAll('.vue-flow__node.selected');
            if (!pane || !pane.getBoundingClientRect || els.length === 0) return menuBox.value;
            const p = pane.getBoundingClientRect();
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const el of els) {
                const r = el.getBoundingClientRect();
                minX = Math.min(minX, r.left - p.left);
                minY = Math.min(minY, r.top - p.top);
                maxX = Math.max(maxX, r.right - p.left);
                maxY = Math.max(maxY, r.bottom - p.top);
            }
            return { minX, minY, maxX, maxY };
        }

        /** 环形几何 v28（同心圆 · 外圈按钮）：圆心 = **选区盒中心**（用户 2026-10-30
         *  手绘定稿「节点需要位于中心」—— 粉盘与蓝环是以节点中心为圆心的同心圆，
         *  节点框与端口压在圆上面，层级由 v27.2 的垫底层保证）。
         *  半径 = 基准值 × s，s = 选区**宽度** / 217.5（见常量区终裁 v4）；
         *  选区宽已含 zoom ⇒ 滚轮缩放 1:1 跟节点缩；选区变宽（大卡/多选）装饰同步变大。
         *  扇形按钮带**整体在环外缘之外**：rIn = 环外缘 + BTN_GAP，rOut = rIn + 带厚
         *  （带厚 = 原扇带 27，尺寸保持）—— 按钮不再叠在盘/环带里。
         *  ⚠ **没有画布余量钳制**（v21 的「拖到边缘会缩小」用户口中就是「变形」，
         *  2026-10-30 明令不许）：撞到侧栏就让出界部分被 svg 裁掉，宁可裁不缩。
         *  盘/环尺寸只受下面的直径硬顶管（v27.2 用户令「直径不能超过节点的宽度」）。 */
        function fanGeom() {
            // ⚠ 先读一次数据盒（menuBox）：domSelectBox 走 DOM 不带响应式依赖，
            //   不读它的话渲染会丢掉「节点位置/视口变了 ⇒ 重渲染」的触发链，
            //   拖拽时装饰滞留在旧位置（数据盒是那条链的注册点）。
            const dataBox = menuBox.value;
            // 选区盒走 **domSelectBox（DOM 真身）**；v19 教训保留：圆心绝不用「带溢出
            // 标签的实量盒」—— node wrapper 的 border box 不含溢出子件，正好两全。
            const b = domSelectBox();
            void dataBox;
            // 有限性闸：盒缺格 / 非有限数一律不画。NaN 一旦进几何，sectorPath 与嵌套 svg 的
            // width/height/x/y 会落成非法值 —— 浏览器把非法宽高当 auto，槽位图标铺满全幅
            // （2026-11-12 用户实拍的巨幅怪图标）。宁可这一帧不画，下一帧落定校验补上。
            if (!b || ![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) return null;
            // ① 比例尺 s：选区**宽度** ÷ 参考档 217.5。⚠ 只用宽、不取宽高取大 ——
            //    装饰的大小由节点宽说了算（竖长节点按宽算，环 0.92×宽依旧恒小于节点宽）。
            //    下限 0.3：v26.3 实测 0.55 的下限会在低 zoom（76%）把环撑到节点的 1.32 倍
            //    —— 「小于整个节点」破功；1:1 令优先，宁可低缩放下按钮小。上限 4 挡多选
            //    大盒把装饰撑出屏。
            let s = Math.min(Math.max((b.maxX - b.minX) / REF_SELECT_W_PX, 0.3), 4);
            // ② **直径硬顶**（2026-10-30 用户令「最大的部分（整个直径）不能超过节点的宽度」）：
            //    环外缘直径 = 2 × (DISC_R + CL + RW) × s 恒 ≤ 0.98 × 选区宽。
            //    ⚠ 分母必须是**环的真实外缘半径**（盘半径 + 让位 + 环厚），不是
            //    FLYOUT_OUTER_PX(90) —— 那是扇带半径，比环外缘(99.5)小 9.5px；首版用错了
            //    分母，20% 缩放下实测 ratioRing = 1.083（环比节点宽 8%）当场坐实。
            //    这条顶只咬「s 下限(0.3) 把 s 抬过宽度线」的情形 —— 低缩放小节点上
            //    装饰绝不大于节点本身。按钮带在环外（更外圈），不受这条管（用户手绘：
            //    按钮本来就在节点框外的一圈）。
            s = Math.min(s, ((b.maxX - b.minX) * 0.98) / (2 * (DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX)));
            // ①′ **视口那一顶**（2026-11-03 用户实拍：多选宽盒把整把扇形撑到满屏，
            //    量得按钮带外缘直径 = 359 × s，s 上限 4 ⇒ 最大 1436px，比屏还高）。
            //    上面那条 ② 只管"环 ≤ 选区宽"，源码注释自己写着「按钮带在环外，不受这条管」
            //    —— 那是照你手绘定的（按钮本来就在节点框外一圈），所以这一顶**不动那一条**，
            //    只补一条正交的：整把扇形（含按钮带）不许大过视口短边，否则它盖住的就是
            //    画布本身，用户看不到自己在选什么。
            const VIEWPORT_FIT = 0.9;
            const bandDiaAt = (k: number) => 2 * ((DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX + BTN_GAP_PX + FLYOUT_BAND_PX) * k);
            const fit = Math.min(window.innerWidth || 0, window.innerHeight || 0) * VIEWPORT_FIT;
            if (fit > 0) s = Math.min(s, fit / bandDiaAt(1));
            // ③ 同心圆心 = 选区盒中心。
            const cx = (b.minX + b.maxX) / 2;
            const cy = (b.minY + b.maxY) / 2;
            // ④ 按钮带：环外缘半径 = 盘半径 + 让位 + 环厚（与 renderDecorRoot 的环画法
            //    同源同果，两个表达式都从同一组常量推出，别抄数字）；按钮从它外面起。
            const ringOutR = (DISC_R_PX + RING_CLEARANCE_PX + RING_WIDTH_PX) * s;
            const rIn = ringOutR + BTN_GAP_PX * s;
            const rOut = rIn + FLYOUT_BAND_PX * s;
            const band = rOut - rIn;
            return {
                cx, cy, rIn, rOut, band, s,
                rMid: (rIn + rOut) / 2,
                // GraphFlyoutFlagIconScale = 0.3 —— 相对**按钮带厚**。并排对比（e1812fd0）：
                // 原版图标占径向厚 ~6 成，0.5 档偏小（实拍 15px 糊点）→ 0.62 / 下限 15。
                // 上下限同样乘 s（15/26 是参考档基准）—— 与按钮带同比例缩。
                iconSize: Math.max(15 * s, Math.min(26 * s, band * 0.62)),
                alpha: FLYOUT_REGION_ALPHA,
            };
        }

        /** 极坐标 → 本地系：deg = 自正北起顺时针的角度 */
        function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
            const rad = (deg - 90) * Math.PI / 180;
            return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
        }

        /** 圆环扇形（**陡角**）。这一条是查原文查出来的，不是拍的：
         *  `NodeGraphCommon.inc` 里 flyout 一族只有 半径 / 混合 / 图标尺度 / 透明度，
         *  **没有任何 flyout 圆角键**；唯一那颗 `GraphItemCornerRadius: 0.1`（:96）是
         *  **节点牌**（GraphItem = 节点）的圆角 —— 我已经拿它去圆过节点瓦片，不能
         *  再借给扇区用一次。无键 ⇒ 取默认 0 ⇒ 相邻两块的径向边**正好重合**，
         *  三块连成一条连续环带、中间只隔一条 1px 分隔线（这才是 flyout 的样子）。
         *  ⚠ 曾按 20px 圆角画过一版：fillet 把 54px 环带吃掉 40px，相邻块之间
         *  只剩 14px 接触面，屏上是三个互不相连的深色块 + 大缺口（2026-10-29 实测）。 */
        function sectorPath(cx: number, cy: number, rIn: number, rOut: number, a1: number, a2: number) {
            const f = (v: number) => v.toFixed(2);
            const P = (r: number, a: number) => { const t = (a - 90) * Math.PI / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
            const [x1, y1] = P(rOut, a1), [x2, y2] = P(rOut, a2), [x3, y3] = P(rIn, a2), [x4, y4] = P(rIn, a1);
            // ⚠ SVG path 的分隔符只有空白与逗号：坐标后多带一个 `;` 会让整条 d 从那里
            //   变成非法数据 —— 元素照样在 DOM 里（d 用正则也能读出半径），但**一个像素都不会画**。
            //   2026-10-29 就因为这个分号白屏了一整轮：量 DOM 全绿、截图全空。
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
                // 2026-10-30 用户裁定（参考图 = Houdini flyout 实物）：边缘按钮 = **真弧形扇块**，
                // 不是切向药丸 —— 昨天那版 rect 药丸（独立圆角块）被否了。`sectorPath` 本来
                // 就是按原文写的（陡角、无圆角键），此前只是没接上；现在每块用它画自己
                // a1..a2 的弧段，两端各收 2.5° 留缝（45° 块 → 40° 块，图2 里块与块是分离的）。
                // v28：g.rIn/rOut 已是**环外按钮带**（fanGeom 外移），块天然不叠盘/环。
                // 图标照旧钉在弧段角中点（arcRanges 以动作角为中心对称，(a1+a2)/2 === deg）。
                // v28.1：端缝 GAP_DEG 8 → 2.5（用户实看「间距太大了，应该比较小」——
                // 原 16° 大缝把 45° 块削到 29°，缩成五颗碎钮；现在缝 5°、块 40°，
                // 恢复 Houdini flyout 的连排观感）。
                const GAP_DEG = 2.5;
                const d = sectorPath(g.cx, g.cy, g.rIn, g.rOut, act.a1 + GAP_DEG, act.a2 - GAP_DEG);
                // v28.3 外缘弧线（用户对照原版打回整圈轨道：「它的只有在那些扇形按钮上才有，
                // 扇形的圈是没有这条线的」）—— 灰线只贴**每块自己**的外缘，与块同起止
                // （同 GAP_DEG 端收），gap 段无任何线。原版激活时该段变亮蓝粗条，
                // 状态后面调；弧线住 <g> 里，亮态可用 `.sel-ring__slot--on` 选择器接管。
                // 径向只铺 [rOut, rOut + OFFSET + 宽/2]，与块相切不相叠。
                // ⚠ 色值按浅色画布取（Houdini 深底用 150 灰，我们浅底加深到 110 才可见）。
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

        /** 粉盘圆路径：实心圆。2026-10-30 起不再挖孔 —— 装饰整层垫在节点下面
         *  （v27.2 起靠 DOM 搬家保证：盘/环住 `.vue-flow` 的垫底层，z 低于节点视口，
         *  节点与接口自动亮在盘/环之上 —— 不再依赖 z 数值跨上下文较劲）。 */
        function discCirclePath(cx: number, cy: number, r: number): string {
            return `M ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} Z`;
        }

        /** 装饰层落点（v27.2 层级修复）：`.vue-flow` 元素本体 —— 2026-10-30 用户令
         *  「粉色的圆跟蓝色的圆把节点和节点接口都挡住了，应该放在节点和节点接口的最下面」。
         *  层叠结构实测坐实根因：`.vue-flow` 自带 `z-index:0`（独立层叠上下文），节点
         *  的 z 10002 全部困在它里面；而菜单层 `.sel-menu-root` 是它的兄弟、z 10001
         *  —— 上下文内 z 再高也压不住上下文外的 10001 ⇒ 盘/环永远盖在一切节点上。
         *  修法：装饰圆 **Teleport 进 `.vue-flow`**（z 2）：高于点阵网格(0)、低于分组
         *  背板(3)与节点视口(4) —— 节点、端口、连线、分组框全部亮在圆上面。 */
        function decorTarget(): Element | null {
            return document.querySelector('.vue-flow');
        }

        /** 中心装饰（v24 独立层 → v27.2 搬家 → **v28 同心化**）：粉盘 + 蓝环照旧画在
         *  自己的 SVG 里（样式类 `.sel-ring__disc/__ring` 不变，CSS 只认类名），宿主在
         *  `.vue-flow` 内的 `.sel-decor-root`（z 2 垫底）。与扇形层仍完全解耦 —— 改盘/环
         *  半径、色值不碰扇形按钮；两层共享的只有**几何数值**（各自调 fanGeom，纯函数
         *  同参同果）。
         *  v28（用户手绘定稿）：圆心 = 选区中心（同心圆，不再是挂底吊坠）；盘/环半径
         *  = 基准值 × s 保持不变；**不挖孔** —— 整层垫在节点下面，混合关系消失。
         *  隐藏条件与主层同款（没选中 / 盒滚出可视区 / 找不到画布 → 不渲染）。 */
        function renderDecorRoot() {
            if (!menuBox.value || boxOffscreen()) return null;
            const target = decorTarget();
            if (!target) return null;
            const g = fanGeom();
            if (!g) return null;
            const rDisc = DISC_R_PX * g.s;
            const decor = [
                h('path', { class: 'sel-ring__disc', d: discCirclePath(g.cx, g.cy, rDisc) }),
                // 环宽**必须**写 inline 且乘 s（2026-10-30 实测修复）：CSS 里那条
                // stroke-width: 43.5px 是屏幕定值，半径乘了比例尺它没乘 ⇒ 缩小画布时环厚
                // 不动、糊成一团实心蓝盘盖住扇块（用户实拍打回的那张图）。v23 的
                // 「inline 压死 CSS」教训反着用：真相源只有 RING_WIDTH_PX 这一个常量，
                // CSS 里那条定值已同批删除，不再有两份口径。
                // ⚠ 键名必须写 kebab 的 'stroke-width'：SVG 属性区分大小写，驼峰
                // strokeWidth 经 setAttribute 落成非法属性被无视 ⇒ 实测 computed 1px
                // （SVG 默认值），环细成一条线（2026-10-30 浏览器实测坐实）。
                h('circle', {
                    class: 'sel-ring__ring', cx: g.cx, cy: g.cy,
                    r: rDisc + (RING_WIDTH_PX / 2 + RING_CLEARANCE_PX) * g.s,
                    'stroke-width': RING_WIDTH_PX * g.s,
                }),
            ];
            // 整层 pointer-events:none（CSS .sel-decor-root）—— 圆不接任何事件，
            // 点击穿透到画布；主层那条 stopPropagation 在这里没有存在必要。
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
            // 拆层（v24 → v27.2）：粉盘/蓝环已搬进 .vue-flow 的垫底层（renderDecorRoot，
            // 由主 return 与本层同批渲染）；这里只剩扇形块 —— 交互主层只留要接点击的东西。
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

        /**
         * 拾色器（挂在颜色钮的 relative 包裹里，弹向左侧画布 —— 右侧是节点）。
         * 单排与双层共用这一个出口（第二份拾色器 = 两处样式迟早漂）：
         *  · { colors, onPick } —— 单排（组模式沿用原样）；
         *  · { rows: [{ label, colors, onPick, active?, clear? }] } —— 双层（节点模式）：
         *    每排带头（哪一排管什么，不靠猜）、正在用的那格点亮、排尾一颗「恢复默认」
         *    清色格（onPick(null)）—— 上了色也要回得去，不然试一次颜色就永远锁死。
         */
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
            if (!menuBox.value) return null;
            if (boxOffscreen()) {
                // 盒完全滚出画布可视区 ⇒ 菜单整体隐藏（组/单/多一视同仁，不钳边不「一直存在」）
                return h('div', { class: 'sel-menu-root' });
            }
            // 装饰圆（v27.2）：Teleport 进 .vue-flow 垫底；隐藏条件在 renderDecorRoot
            // 内自判（此刻 menuBox 非空且未出界 ⇒ 只剩 target 缺失一种落空可能）。
            const decorVnode = renderDecorRoot();
            let kids;
            if (groupMode.value) {
                // 组模式：只给组自己的三个动作（改名/颜色/拆框），节点级批量项一概不出现
                // —— 那些的作用域是「选中的节点」，而此刻谁都没被选中，选中的是这块框（§1.6）。
                const g = props.group as { id: string; name: string; color: string };
                // 组模式三动作同占 v28 钟表盘（12/3/6 点空）：rename 45(右上) /
                // color 225(左下，拾色器朝左弹不变) / ungroup 270(正左)——循环序保持。
                const acts = [
                    { key: 'rename', deg: 45, title: `重命名分组「${g.name}」`, fn: () => emit('rename-group', g.id), icon: [
                        h('path', { d: 'M12 20h9' }),
                        h('path', { d: 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z' }),
                    ] },
                    { key: 'color', deg: 225, title: `分组颜色: ${g.color}`, fn: () => { showColorPicker.value = !showColorPicker.value; }, icon: [
                        h('circle', { cx: '12', cy: '12', r: '10' }),
                        h('circle', { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' }),
                    ] },
                    { key: 'ungroup', deg: 270, title: `取消分组「${g.name}」（只拆框，框里的节点一个都不动）`, fn: () => emit('ungroup', g.id), danger: true, icon: [
                        h('path', { d: 'M3 3h18v18H3z' }),
                        h('path', { d: 'M9 3v18' }),
                        h('path', { d: 'M3 15l18-6' }),
                    ] },
                ];
                kids = renderFan(acts, { colors: GROUP_COLORS, onPick: (c) => emit('recolor-group', g.id, c) });
            } else if (selectedNodes.value.length !== 1) {
                // 只有"正好选中一颗"才摆圆盘。两种落空各有各的理由：
                //  · 0 颗：本来就没有对象（原有行为，一字未动）。
                //  · ≥2 颗（用户 2026-11-04：「多选的时候，不要用圆盘的那个菜单，可以试试
                //    右键的那种菜单，不然会很奇怪」）：多选选区的宽盒会按比例尺 s 把整把扇
                //    形一起撑大（:555 记过实拍——满屏一个巨幅图标），而这一档扇形本来只剩
                //    「忽略」与「节点颜色」两格（其余三格标了 single，见 fanActions），
                //    这两格右键菜单里都有（use-context-menu.ts 的 `忽略 (N)` 与 G2 颜色子菜单），
                //    撤掉圆盘不撤掉任何动作。
                return null;
            } else {
                // 唯一形态（v13 左侧扇形）：收起瓦片 / 展开板共用同一路 renderer，
                // 块位与动作全在 `FAN_SLOTS` 一张表里，这里不再自己写角度。
                // （多选不再进这一路 —— 见上面那条 `length !== 1`。）
                const acts1 = fanActions();
                // 双层拾色板（2026-10-29 用户裁定）：第一排「图标」= data.color，
                // 第二排「节点」= data.bgColor；各带恢复默认格。
                kids = renderFan(acts1, { rows: [
                    { label: '图标', colors: DEFAULT_COLORS, onPick: (c) => onSetColor(c), active: (c) => curIconColor.value === c, clear: true },
                    { label: '节点', colors: DEFAULT_COLORS, onPick: (c) => onSetNodeBg(c), active: (c) => curBgColor.value === c, clear: true },
                ] });
            }
            // 落定校验：建立 renderTick 依赖 + 下一帧重算几何（见 scheduleSettleCheck 注）
            void renderTick.value;
            scheduleSettleCheck();
            // 根容器改 **数组**（v27.2）：[垫底装饰层（Teleport 进 .vue-flow，z 2）,
            // 交互主层（z 10001）]。同一次渲染、同款隐藏条件，只是住的层不一样 ——
            // 盘/环永远垫在一切节点与端口下面，扇形块照旧在最上接点击。
            return [decorVnode, h('div', { class: 'sel-menu-root' }, kids)];
        };
    },
});
