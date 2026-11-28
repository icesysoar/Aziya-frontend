// ============================================================================
// P4 巨文件拆分: canvas-panel.ts MiniMap 组 (S1/ui-50) —— 内聚组提取为 composable
// ============================================================================
// 来源: src/node-editor/canvas-panel.ts setup() 内 274-280 (minimapOptions) + 518-674 (MiniMap 组)
// 纪律: **零行为变化** —— 状态/计算/函数语义完全保持, 仅搬移位置;
//       外部依赖 (nodes/edges) 显式注入; useVueFlow(FLOW_ID) 仍在 setup 同步上下文中调用;
//       解构名与原先一致 → CanvasPanel 其余代码与 render 零改动。
// ----------------------------------------------------------------------------
// 2026-11-12 ComfyUI 对齐（源码: Comfy-Org/ComfyUI_frontend src/renderer/extensions/minimap/）:
//   · useMinimapInteraction: 按住拖拽 = 连续平移（setPointerCapture），滚轮 = 以指针处的
//     世界坐标为锚缩放（0.9/1.1，夹取 0.1~10）—— 旧版只有单击跳转 + 中心缩放；
//   · useMinimapSettings / MiniMapPanel: 五项开关（类型色/连线/分组/绕过/错误）要有 UI 且持久化
//     —— 旧版四个开关住在状态里却没有任何入口（N4 撤菜单时连 UI 一起撤了），等于死选项；
//   · minimapCanvasRenderer: 着色优先级 bypass > 类型色 > 主色；描边 error > running >
//     finished；绘制顺序 groups → links → nodes。判据收在 minimapNodePaint 一个纯函数里。
//   树状（Houdini）结构不动：小地图只读当前子图层的 nodes/edges/groups，不改建图语义。
// ============================================================================
import { ref, computed } from 'vue';
import type { Ref } from 'vue';
import { useVueFlow } from '@vue-flow/core';
import { minimapClickToFlow } from './node-canvas-geometry.ts';
import { logger } from './core-logger.ts';

export interface MinimapDeps {
    /** 画布节点 —— 计算 bounding box 与绘制缩略图 */
    nodes: Ref<any[]>;
    /** 画布连线 —— showConnections 选项开启时绘制 */
    edges: Ref<any[]>;
}

/** 小地图五项开关（与 ComfyUI MiniMapPanel 的五个 checkbox 一一对应） */
export const MINIMAP_OPTION_KEYS = ['nodeColors', 'showConnections', 'showGroups', 'renderBypass', 'renderError'] as const;
export type MinimapOptionKey = typeof MINIMAP_OPTION_KEYS[number];

const MINIMAP_OPTS_KEY = 'alpha_minimap_options_v1';
const MINIMAP_VISIBLE_KEY = 'alpha_minimap_visible_v1';

/** ComfyUI useMinimapInteraction 的缩放夹取（MIN_SCALE 0.1 / MAX_SCALE 10） */
export const MINIMAP_ZOOM_MIN = 0.1;
export const MINIMAP_ZOOM_MAX = 10;
export function clampMinimapZoom(z: number): number {
    if (!Number.isFinite(z)) return 1;
    return Math.min(MINIMAP_ZOOM_MAX, Math.max(MINIMAP_ZOOM_MIN, z));
}

export interface MinimapNodeState {
    bypass?: boolean;
    selected?: boolean;
    running?: boolean;
    finished?: boolean;
    error?: boolean;
    typeColor?: string | null;
}
export interface MinimapPaintOpts {
    nodeColors: boolean;
    renderBypass: boolean;
    renderError: boolean;
}
/**
 * 节点缩略块的填色/描边 —— ComfyUI minimapCanvasRenderer 的 getNodeColor + renderNodes
 * 描边优先级同款：bypass（紫）> 类型色 > 主色；描边 error(红) > running(主色) >
 * finished(成功绿) > 选中(提亮) > 常规。纯函数：锁直接驱动它做变异核验。
 */
export function minimapNodePaint(n: MinimapNodeState, o: MinimapPaintOpts): {
    fill: string; fillOpacity: number; stroke: string; strokeOpacity: number;
} {
    if (o.renderBypass && n.bypass) {
        return { fill: 'var(--an-minimap-bypass)', fillOpacity: 0.5, stroke: 'var(--an-minimap-bypass)', strokeOpacity: 0.9 };
    }
    const byType = !!(o.nodeColors && n.typeColor);
    let stroke = 'var(--an-card-foreground)';
    let strokeOpacity = 0.5;
    if (o.renderError && n.error) { stroke = 'var(--an-error)'; strokeOpacity = 1; }
    else if (n.running) { stroke = 'var(--an-primary)'; strokeOpacity = 1; }
    else if (n.finished) { stroke = 'var(--an-success)'; strokeOpacity = 0.9; }
    else if (n.selected) { strokeOpacity = 1; }
    return {
        fill: byType ? String(n.typeColor) : 'var(--an-primary)',
        fillOpacity: byType ? 0.6 : 0.55,
        stroke,
        strokeOpacity,
    };
}

function loadMinimapOptions(): Record<string, boolean> {
    const base: Record<string, boolean> = {
        nodeColors: true, // 类型色 —— ComfyUI Comfy.Minimap.NodeColors 缺省开
        showConnections: true, // 显示连接 —— 缩略图里要能看出数据流走向（原 false 导致「小地图无连线」）
        showGroups: true, // 显示框架分组
        renderBypass: true, // 渲染绕过状态
        renderError: true, // 渲染错误状态
    };
    try {
        const raw = localStorage.getItem(MINIMAP_OPTS_KEY);
        if (raw) {
            const saved = JSON.parse(raw);
            if (saved && typeof saved === 'object') {
                for (const k of MINIMAP_OPTION_KEYS) {
                    if (typeof saved[k] === 'boolean') base[k] = saved[k];
                }
            }
        }
    } catch (e) {
        console.warn('[minimap] 开关读不出来，用缺省值', e);
    }
    return base;
}

function loadMinimapVisible(): boolean {
    try {
        const raw = localStorage.getItem(MINIMAP_VISIBLE_KEY);
        if (raw === '0') return false;
        if (raw === '1') return true;
    } catch (e) {
        console.warn('[minimap] 显隐读不出来，用缺省展开', e);
    }
    return true;
}

export function useMinimap(deps: MinimapDeps) {
    const { nodes, edges } = deps;

    // S4: MiniMap 显示选项 — 2026-11-12 起五项开关有 UI（头部齿轮弹层）且落盘持久化，
    // 与 ComfyUI MiniMapPanel 的五个 checkbox 同口径；旧版撤菜单时把 UI 一起撤了，开关成死选项。
    const minimapOptions = ref<Record<string, boolean>>(loadMinimapOptions());

    function saveMinimapOptions() {
        try {
            localStorage.setItem(MINIMAP_OPTS_KEY, JSON.stringify(minimapOptions.value));
        } catch (e) {
            console.warn('[minimap] 开关没能保存（存储被禁？）', e);
        }
    }

    // ─── S1: MiniMap (纯 SVG 实现, 无新依赖) ───────────────────────
    // 通过 useVueFlow(id) 接入: setCenter 点击定位 + onViewportChange 视口同步
    // 必须在 setup() 顶层调用 (与 <VueFlow :id="FLOW_ID"> 共享同一 store)
    const FLOW_ID = 'alpha-main-flow';
    const flowInstance = useVueFlow(FLOW_ID);
    const flowSetCenter = flowInstance.setCenter; // (x, y, {zoom}) → 视口居中到该流坐标
    const flowVueFlowRef = flowInstance.vueFlowRef; // VueFlow 容器 DOM ref (用于取实际视口尺寸)
    const flowZoomIn = flowInstance.zoomIn; // 放大
    const flowZoomOut = flowInstance.zoomOut; // 缩小
    const flowFitView = flowInstance.fitView; // 适配视图
    const flowViewport = ref({ x: 0, y: 0, zoom: 1 });
    // 尺寸对齐设计稿 connection-enhanced.html 小地图规范: 展开 180×150 (标题栏+地图+工具栏)
    const MINIMAP_W = 180;
    const MINIMAP_H = 120; // 地图 SVG 高 (总卡片高 = 标题栏 + 120 + 工具栏)
    const MINIMAP_PAD = 4;
    const minimapVisible = ref(loadMinimapVisible());
    // 设置弹层开合（头部齿轮）—— ComfyUI 把五项开关放在小地图旁的面板里，我们收进弹层不占画布
    const minimapSettingsOpen = ref(false);
    // ui-50: 点击跳转视觉反馈 (瞬态高亮覆盖层, 解决"点击无反馈/卡顿感")
    const minimapFlash = ref(false);
    let _minimapFlashTimer: ReturnType<typeof setTimeout> | null = null;
    // 拖拽平移态（ComfyUI useMinimapInteraction.isDragging 同款）
    const minimapDragging = ref(false);
    let _mmCaptureEl: Element | null = null;

    // 计算所有节点的 bounding box (流坐标)
    const nodeBounds = computed(() => {
        const ns = nodes.value;
        if (!ns || ns.length === 0) return null;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const n of ns) {
            const x = n.position?.x || 0;
            const y = n.position?.y || 0;
            // 优先用 vue-flow 实际测量的 dimensions, 否则用默认值
            const w = n.dimensions?.width || n.width || 200;
            const nh = n.dimensions?.height || n.height || 80;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x + w > maxX) maxX = x + w;
            if (y + nh > maxY) maxY = y + nh;
        }
        const width = Math.max(1, maxX - minX);
        const height = Math.max(1, maxY - minY);
        return { minX, minY, maxX, maxY, width, height };
    });

    // ui-78: 当前视口在世界(流)坐标系中的矩形 —— 随 flowViewport (zoom/pan) 实时变化
    const viewportWorldRect = computed(() => {
        const vp = flowViewport?.value;
        if (!vp) return null;
        // 从 VueFlow 容器 DOM 取实际视口尺寸 (兜底 800x600)
        const dom = flowVueFlowRef?.value;
        let vw = 800, vh = 600;
        if (dom) {
            const r = dom.getBoundingClientRect();
            if (r.width > 0) vw = r.width;
            if (r.height > 0) vh = r.height;
        }
        return {
            x: -vp.x / vp.zoom,
            y: -vp.y / vp.zoom,
            w: vw / vp.zoom,
            h: vh / vp.zoom,
        };
    });

    // ui-78: 小地图总范围 = 节点 bbox ∪ 当前视口世界矩形。
    // 之前只取节点 bbox: 单节点时 scale 被放大到近似充满 minimap, 视口框 = vw/zoom*scale
    // 恒大于 minimap 被裁剪 → 框"填满"、比例失真、缩放后框不变 (用户 ui-78 反馈)。
    // 并入视口后: 视口框始终完整落在 minimap 内, 且随 zoom/pan 真实变化。
    const minimapBounds = computed(() => {
        const b = nodeBounds.value;
        const v = viewportWorldRect.value;
        if (!b) return v ? { minX: v.x, minY: v.y, maxX: v.x + v.w, maxY: v.y + v.h, width: v.w || 1, height: v.h || 1 } : null;
        if (!v) return b;
        const minX = Math.min(b.minX, v.x);
        const minY = Math.min(b.minY, v.y);
        const maxX = Math.max(b.maxX, v.x + v.w);
        const maxY = Math.max(b.maxY, v.y + v.h);
        return { minX, minY, maxX, maxY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
    });

    // MiniMap 缩放: 把流坐标缩放到 SVG 视口 (保持比例, 留 padding)
    const minimapTransform = computed(() => {
        const b = minimapBounds.value;
        if (!b) return { scale: 1, offsetX: 0, offsetY: 0 };
        const availW = MINIMAP_W - MINIMAP_PAD * 2;
        const availH = MINIMAP_H - MINIMAP_PAD * 2;
        const scale = Math.min(availW / b.width, availH / b.height);
        // 居中
        const offsetX = MINIMAP_PAD + (availW - b.width * scale) / 2 - b.minX * scale;
        const offsetY = MINIMAP_PAD + (availH - b.height * scale) / 2 - b.minY * scale;
        return { scale, offsetX, offsetY };
    });

    // 视口框 (主画布当前可见区域在流坐标中的位置 → 缩放到 MiniMap)
    const viewportRect = computed(() => {
        const b = minimapBounds.value;
        const t = minimapTransform.value;
        const v = viewportWorldRect.value;
        if (!b || !t.scale || !v) return null;
        return {
            x: v.x * t.scale + t.offsetX,
            y: v.y * t.scale + t.offsetY,
            w: v.w * t.scale,
            h: v.h * t.scale,
            // ui-50: 保留流坐标宽高, 供最小尺寸钳制使用
            flowW: v.w,
            flowH: v.h,
        };
    });

    // ui-50: 视口框最小可视角 — 放大(zoom 高)时 flowW/flowH 缩到极小,
    // 直接用会看不见当前视口位置; 钳到最小 6×6px, 保证"放大后仍能看到边框在哪"。
    const minimapViewportDraw = computed(() => {
        const r = viewportRect.value;
        if (!r) return null;
        const MIN_VP = 6;
        const w = Math.max(MIN_VP, r.w);
        const h = Math.max(MIN_VP, r.h);
        // 最小化时保持中心点不变 (从中心向外扩, 避免框偏离实际位置)
        return { x: r.x - (w - r.w) / 2, y: r.y - (h - r.h) / 2, w, h };
    });

    // 点击/拖拽共用同一条定位路：指针处的世界坐标 → 主画布居中（ComfyUI centerViewOn 同款）
    function centerAtClient(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }) {
        if (!flowSetCenter) {
            logger.warn('[CanvasPanel] MiniMap 点击定位不可用 (useVueFlow 未就绪)');
            return;
        }
        const b = minimapBounds.value;
        const t = minimapTransform.value;
        if (!b || !t.scale) return;
        const { flowX, flowY } = minimapClickToFlow(clientX, clientY, rect, t);
        // ui-50: 瞬态高亮 — 即时视觉反馈 (防"点击无响应/卡顿"体感)
        minimapFlash.value = true;
        if (_minimapFlashTimer) clearTimeout(_minimapFlashTimer);
        _minimapFlashTimer = setTimeout(() => { minimapFlash.value = false; _minimapFlashTimer = null; }, 180);
        try {
            flowSetCenter(flowX, flowY, { zoom: flowViewport?.value?.zoom || 1 });
        } catch (err) {
            logger.warn('[CanvasPanel] MiniMap setCenter 失败:', err);
        }
    }

    // 单击跳转（保留旧入口语义；拖拽由下面三枚 pointer handler 承担）
    function onMinimapClick(e: any) {
        centerAtClient(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    }

    // ComfyUI useMinimapInteraction.handlePointerDown：按住即定位 + 捕获指针，
    // 之后 move 连续平移 —— 旧版只有单击一次跳转，拖不动视口框。
    function onMinimapPointerDown(e: any) {
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        minimapDragging.value = true;
        const el = e.currentTarget;
        _mmCaptureEl = el;
        try {
            if (el && el.setPointerCapture) el.setPointerCapture(e.pointerId);
        } catch (err) {
            console.warn('[minimap] 指针捕获失败（拖拽仍可用，只是出界即停）', err);
        }
        centerAtClient(e.clientX, e.clientY, el.getBoundingClientRect());
    }
    function onMinimapPointerMove(e: any) {
        if (!minimapDragging.value) return;
        const el = _mmCaptureEl || e.currentTarget;
        if (!el || !el.getBoundingClientRect) return;
        centerAtClient(e.clientX, e.clientY, el.getBoundingClientRect());
    }
    function onMinimapPointerEnd(e: any) {
        if (!minimapDragging.value) return;
        minimapDragging.value = false;
        const el = _mmCaptureEl;
        _mmCaptureEl = null;
        try {
            if (el && e && el.hasPointerCapture && el.hasPointerCapture(e.pointerId)) {
                el.releasePointerCapture(e.pointerId);
            }
        } catch (err) {
            console.warn('[minimap] 指针释放失败', err);
        }
    }

    // ui-50: 最小化到 28×28 图标态 (设计稿三态) / 展开 —— 显隐落盘（Comfy.Minimap.Visible 同款）
    function setMinimapVisible(v: boolean) {
        minimapVisible.value = v;
        if (!v) minimapSettingsOpen.value = false;
        try {
            localStorage.setItem(MINIMAP_VISIBLE_KEY, v ? '1' : '0');
        } catch (e) {
            console.warn('[minimap] 显隐没能保存（存储被禁？）', e);
        }
    }
    function minimapCollapse() { setMinimapVisible(false); }
    function minimapExpand() { setMinimapVisible(true); }
    // 双击地图区域收起 (设计稿交互细节)
    function onMinimapDblClick(e: any) {
        e.stopPropagation();
        minimapCollapse();
    }
    // 工具栏 zoom 百分比显示 (设计稿 mm-zoom)
    const minimapZoomPct = computed(() => Math.round((flowViewport?.value?.zoom || 1) * 100) + '%');

    function toggleMinimapOption(key: string) {
        minimapOptions.value = { ...minimapOptions.value, [key]: !minimapOptions.value[key] };
        saveMinimapOptions();
    }
    function toggleMinimapSettings() { minimapSettingsOpen.value = !minimapSettingsOpen.value; }

    function onMinimapZoomIn() {
        if (flowZoomIn) flowZoomIn();
    }
    function onMinimapZoomOut() {
        if (flowZoomOut) flowZoomOut();
    }
    function onMinimapFitView() {
        if (flowFitView) flowFitView();
    }

    // ComfyUI useMinimapInteraction.handleWheel：以指针处的世界坐标为锚缩放（0.9/1.1，
    // 夹取 0.1~10）。旧版 zoomIn/zoomOut 只绕画布中心缩 —— 滚轮时指针指的那块会跑掉。
    function onMinimapWheel(e: any) {
        e.preventDefault();
        e.stopPropagation();
        const b = minimapBounds.value;
        const t = minimapTransform.value;
        if (!b || !t.scale || !flowSetCenter) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const { flowX, flowY } = minimapClickToFlow(e.clientX, e.clientY, rect, t);
        const cur = flowViewport?.value?.zoom || 1;
        const next = clampMinimapZoom(cur * (e.deltaY > 0 ? 0.9 : 1.1));
        if (next === cur) return;
        try {
            flowSetCenter(flowX, flowY, { zoom: next });
        } catch (err) {
            logger.warn('[CanvasPanel] MiniMap 锚定缩放失败:', err);
        }
    }

    return {
        // 状态
        FLOW_ID, flowInstance, flowSetCenter, flowVueFlowRef, flowZoomIn, flowZoomOut, flowFitView,
        flowViewport, MINIMAP_W, MINIMAP_H, MINIMAP_PAD,
        minimapOptions, minimapVisible, minimapFlash, minimapDragging, minimapSettingsOpen,
        // 计算
        nodeBounds, minimapBounds, viewportWorldRect, minimapTransform, viewportRect, minimapViewportDraw, minimapZoomPct,
        // 操作
        onMinimapClick, minimapCollapse, minimapExpand, onMinimapDblClick, setMinimapVisible,
        onMinimapPointerDown, onMinimapPointerMove, onMinimapPointerUp: onMinimapPointerEnd, onMinimapPointerCancel: onMinimapPointerEnd,
        toggleMinimapOption, toggleMinimapSettings, onMinimapZoomIn, onMinimapZoomOut, onMinimapFitView, onMinimapWheel,
    };
}
