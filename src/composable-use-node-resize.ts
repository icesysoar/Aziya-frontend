// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
﻿/**
 * useNodeResize.js — vue-flow 节点四角缩放组合式函数
 *
 * 功能:
 *   - 在节点四个角渲染缩放手柄
 *   - 鼠标悬停节点时显示, 移开隐藏
 *   - 四角均可拖动调整大小，同时更新节点位置
 *   - 拖动时按 20px 网格对齐, 同步更新节点 DOM 尺寸
 *   - 缩放结束后调用 vue-flow updateNodeDimensions 同步内部状态
 *
 * 使用方式:
 *   const nodeRef = ref(null);
 *   const { sizeStyle, renderResizeHandle } = useNodeResize(props, nodeRef);
 *   // root div: ref: nodeRef, style: [baseStyle, sizeStyle.value]
 *   // children 末尾追加 renderResizeHandle()
 */

import { h, computed, reactive, ref, watch, onScopeDispose } from 'vue';
import { useVueFlow } from '@vue-flow/core';
// ui-57-1: 尺寸链唯一实现（此前本文件自写 `Number(props.data?.width) || 0` 判空）
import { resolveDeclaredSize, nodeSizeStyle, isManuallySized } from './node-size.ts';

const MIN_WIDTH = 140;
const MIN_HEIGHT = 80;
const GRID = 20;

export function useNodeResize(props, nodeRef) {
    let flow = null;
    try {
        flow = useVueFlow();
    } catch (e) {
        // 不在 vue-flow 上下文时降级
        flow = null;
    }

    // ui-57-1: 初值改走尺寸链唯一实现 —— 只取「声明级」`data.width/height`（渲染侧语义 = 用户手动
    // 缩放下限），缺失/非法一律 0（= 无下限，外壳继续由内容撑开）。
    // 注意**不可**在此处改用 `resolveNodeSize()`：那会读 vue-flow 实测 `dimensions`，
    // 等于把外壳钉死在当前尺寸 → 内容变宽时裁切（ui-52 明令禁止的回归）。
    const declared = resolveDeclaredSize(props);

    // 本地响应式尺寸, 驱动 render
    const size = reactive({
        width: declared.w ?? 0,
        height: declared.h ?? 0,
    });

    // ui-52 V1/V2: 输出**尺寸下限**而非硬宽高。
    // 原 s.width/s.height 会把外壳钉死成「保存过的旧尺寸」—— `data.width` 实测有 7 处写入点
    // （手动缩放 useNodeResize:119 / App.vue:929 布局写回 / AppShellView:440 / PageLayoutEditor:231 /
    //  converter.js:180 旧 LiteGraph 转换 / workflow-storage.js:286,357 存档还原），
    // 一旦命中行内样式即**压过 CSS 的 width:max-content**，内容更宽时被裁 → 用户所说「样式都已经露出来了」。
    // 改 minWidth/minHeight 后：仍保留「手动缩放的下限」语义，但内容更宽时外壳可继续被撑开。
    //
    // 2026-10-04 补第二态（用户「拖动节点外形大小不影响图片的大小，还有些参数被截断没有显示全」，
    // 且他明确说这是**所有节点**共有的问题）：下限语义治住了「旧尺寸裁内容」，代价是
    // **手动缩放不再跟手** —— CSS 那三条 `width: max-content` / `max-width: 720px` /
    // `min-width: 200px`（参数板另给 300px）里，行内 `width` 压得住第一条、压不住后两条
    // （max-width 与 min-width 是独立属性，谁也不覆盖谁），于是拖到 900 停在 720、
    // 拖到 160 停在 200/300 —— 图片不跟、参数被裁，两句症状同一个因。
    // 「这个尺寸是不是用户真拖出来的」因此是一维**独立**信息，不能从 `data.width` 存在与否推
    // （那 7 处写入点里大多数不是人手拖的），所以另存 `data.sized`，只有下面的 onUp 写它。
    const manual = ref(isManuallySized(props));
    // ⚠ 形状映射必须在这里做：`size` 是 reactive({width, height})，而出口要的是 {w, h}
    //（与 resolveDeclaredSize 的返回同形）。上一版我直接把 `size` 递进去 —— 那两个键根本
    // 不存在，于是出口永远返回 {}，行内样式**一条都不输出**：下限也没了、硬尺寸也没了，
    // 所有节点一起变成「拖手柄没有反应」（用户 2026-10-04 当场报回「被锁死了」）。
    // 14 条例子当时全绿，因为它们按函数签名造夹具，而不是按调用方真传的形状跑 ——
    // 只有真调用才暴露这种不匹配，所以 node-resize-hard 里补了一条 mount 真组合函数的行为例。
    //
    // 2026-10-04 第三轮（用户：「我要的是跟 ComfyUI 那样可以自由拖动，但是拖动过程是很顺畅、
    // 会自适应内容大小的」）。参照物是读它的打包前端拿到的，不是印象：ComfyUI 的节点画在
    // canvas 上，resize 只改 `node.size` 并 `node?.onResize?.(node.size)` 通知一次布局
    // （凭据：comfyui_frontend_package 的 source map 里
    //  src/renderer/core/canvas/litegraph/notifyLayoutChanges.ts:18 原文），
    // **每帧没有任何 DOM 重建**。我们这边一颗节点 = 标题条 + N 个端口把手 + 板块组件，
    // 每 mousemove 都走 reactive → computed → 整棵 VNode 重渲染，而浏览器 mousemove 约
    // 100 次/秒、屏幕 60 帧 ⇒ 每帧白做近两遍全量 patch，手感就是"粘"。
    // 于是把那条分工搬到 DOM 上：拖动期间**只走 rAF 合并 + 直接写元素 style**，
    // 组件树不参与（sizeStyle 冻结成起手那份快照）；松手才解除冻结并把终值写回 reactive
    // 与 data ⇒ 全程只有两次 Vue 渲染（起手 + 收尾），中间每帧一次 style 赋值。
    const dragging = ref(false);
    /**
     * 拖动期间 sizeStyle 的输出。**必须是同一个对象引用**（Vue 因此不为它重渲染），
     * 但**不能是一份静态快照** —— 拖动中途任何一次重渲染（最常见的是板块里的
     * ResizeObserver 改了预览上限，其次是运行状态变色）都会拿这份对象去 patch style，
     * 快照 = 起手那一刻的尺寸 ⇒ 节点被弹回起点，下一次 rAF 又推回去 = 用户报的「忽大忽小」。
     * 所以它跟着 applyDomSize 一起改，只是**不触发**响应式。
     */
    let dragStyle: Record<string, string> | null = null;
    let rafId = 0;
    function applyDomSize() {
        const w = size.width > 0 ? size.width + 'px' : '';
        const h = size.height > 0 ? size.height + 'px' : '';
        // 先更新那份「冻结」输出，再写 DOM —— 顺序反了会有一次重渲染读到旧值
        if (dragStyle) {
            if (w) { dragStyle.width = w; dragStyle.minWidth = w; dragStyle.maxWidth = 'none' }
            if (h) { dragStyle.height = h; dragStyle.minHeight = h }
        }
        const el = nodeRef.value;
        if (!el) return;
        const st = el.style;
        if (w) {
            st.width = w;
            st.minWidth = w;
            st.maxWidth = 'none';
        }
        if (h) {
            st.height = h;
            st.minHeight = h;
        }
    }
    function scheduleDom() {
        // rAF 合并：一帧内来多少个 mousemove 都只落一次 style（b 在分组拖动上是同一手法）
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
            rafId = 0;
            applyDomSize();
        });
    }
    const sizeStyle = computed(() => {
        if (dragging.value && dragStyle) return dragStyle;
        return nodeSizeStyle({ w: size.width, h: size.height }, manual.value);
    });
    // 卸载时若还捏着手柄：撤监听、停帧，不留一个"节点已经没了还在改它尺寸"的幽灵
    onScopeDispose(() => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = 0;
        document.removeEventListener('mousemove', onGlobalMove);
        document.removeEventListener('mouseup', onGlobalUp);
    });

    // nodes-66 复验 (PM 驳回修复): data.width/height 是几何唯一真源 (fill 铺满 / 分割条 /
    // 节点包写回全走 updateNode data), 外壳必须**响应式跟随** —— 原 declared 是 setup 期
    // 一次性快照, 程序化写回的尺寸永远不生效 (渲染冻结在载图时值, 铺满后板块互相重叠)。
    // 仅同步「下限」语义不变 (ui-52 红线: 仍是 min 而非硬尺寸, 内容更宽仍可撑开)。
    function toPositive(v) {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? n : 0;
    }
    watch(
        () => [props.data && props.data.width, props.data && props.data.height],
        ([w, h]) => {
            const nw = toPositive(w);
            const nh = toPositive(h);
            if (nw !== size.width) size.width = nw;
            if (nh !== size.height) size.height = nh;
        },
    );

    function snap(v) {
        return Math.round(v / GRID) * GRID;
    }

    /**
     * 一次拖动的起始量；null = 当前没在拖。
     * 提到 setup 级是为了让监听器**具名**：匿名闭包撤不掉（卸载时那个 mousemove 还挂在
     * document 上，改的是一颗已经不存在的节点的 size），也是 onScopeDispose 能兜住的前提。
     */
    let dragStart = null;

    function onGlobalMove(ev) {
        if (!dragStart) return;
        const dx = (ev.clientX - dragStart.x) / dragStart.zoom;
        const dy = (ev.clientY - dragStart.y) / dragStart.zoom;
        const corner = dragStart.corner;

        let newW = dragStart.width;
        let newH = dragStart.height;
        let newX = dragStart.posX;
        let newY = dragStart.posY;

        if (corner.includes('e')) newW = dragStart.width + dx;
        if (corner.includes('w')) {
            newW = dragStart.width - dx;
            newX = dragStart.posX + dx;
        }
        if (corner.includes('s')) newH = dragStart.height + dy;
        if (corner.includes('n')) {
            newH = dragStart.height - dy;
            newY = dragStart.posY + dy;
        }

        newW = Math.max(MIN_WIDTH, snap(newW));
        newH = Math.max(MIN_HEIGHT, snap(newH));

        // 尺寸被夹在最小时，补偿位置保持对边不动
        if (corner.includes('w')) newX = dragStart.posX + (dragStart.width - newW);
        if (corner.includes('n')) newY = dragStart.posY + (dragStart.height - newH);

        size.width = newW;
        size.height = newH;
        if (dragStart.node) {
            dragStart.node.position.x = newX;
            dragStart.node.position.y = newY;
        }
        // 每帧只落一次 style，且**不经过组件树**（这就是 ComfyUI 那条分工的 DOM 等价物）
        scheduleDom();
    }

    function onGlobalUp() {
        if (!dragStart) return;
        dragStart = null;
        document.removeEventListener('mousemove', onGlobalMove);
        document.removeEventListener('mouseup', onGlobalUp);
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        // 解除冻结：让组件树按终值渲染一次。DOM 上此刻已经是同一个值，所以不会跳一下；
        // 顺序不能反（先写 data 再解除会多渲染一遍，而 data 变化本身也会走一次 watch）。
        dragging.value = false;
        dragStyle = null;
        // 持久化到 data, 供保存/加载使用
        if (props.data) {
            props.data.width = size.width;
            props.data.height = size.height;
            // 这一维必须跟着存：否则刷新后 manual=false，节点又回到「下限」档 ——
            // 他拖好的尺寸缩回去，等于治了一遍没治完（存盘成对见 workflow-storage.ts）
            props.data.sized = true;
        }
        // 同步 vue-flow 内部 node.dimensions
        if (nodeRef.value && flow?.updateNodeDimensions) {
            flow.updateNodeDimensions([{
                id: props.id,
                nodeElement: nodeRef.value,
                forceUpdate: true,
            }]);
        }
    }

    function beginResize(e, corner) {
        e.preventDefault();
        e.stopPropagation();
        if (!nodeRef.value) return;
        // 一按手柄就切到硬尺寸档：放在 onMove 里会变成「拖了一下才跟手」，
        // 而 MIN/MAX 边界上原地松手也会留一个从没生效过的下限。
        manual.value = true;

        const node = flow?.findNode?.(props.id);
        const rect = nodeRef.value.getBoundingClientRect();
        const zoom = flow?.viewport?.value?.zoom || 1;

        // 以当前实际尺寸为基准 (未手动缩放过时取 DOM 测量值)
        if (size.width <= 0) size.width = Math.round(rect.width);
        if (size.height <= 0) size.height = Math.round(rect.height);

        dragStart = {
            x: e.clientX,
            y: e.clientY,
            width: size.width,
            height: size.height,
            posX: node?.position?.x ?? 0,
            posY: node?.position?.y ?? 0,
            zoom,
            corner,
            node,
        };
        // 起手就把 sizeStyle 冻成硬尺寸档的**同一个对象**：此后 size 每变一次，computed 的
        // 输出仍是同一个引用 ⇒ 依赖它的渲染 effect 不会被叫醒，中间帧只有 applyDomSize。
        // 它同时被 applyDomSize 逐帧改写（见上面那段），所以中途真发生一次重渲染时，
        // patch 上去的是**当前值**而不是起手值 —— 那一次跳回起点就是「忽大忽小」。
        dragStyle = nodeSizeStyle({ w: size.width, h: size.height }, true);
        dragging.value = true;
        applyDomSize();

        document.addEventListener('mousemove', onGlobalMove);
        document.addEventListener('mouseup', onGlobalUp);
    }

    function renderHandle(corner) {
        // 2026-11-16 用户定档：角把手就是一条细线（视觉全在 CSS 的 ::after 上）；
        // DOM 只留 28px 透明热区 + 光标，不再画 L 型 SVG。
        return h('div', {
            class: ['alpha-node__resize-handle', `alpha-node__resize-handle--${corner}`],
            title: '拖动调整大小',
            onMousedown: (e) => beginResize(e, corner),
        });
    }

    function renderResizeHandle() {
        return ['nw', 'ne', 'sw', 'se'].map(corner => renderHandle(corner));
    }

    return { size, sizeStyle, renderResizeHandle };
}
