/**
 * houdini-wire-cursor.ts — Houdini 21 网络编辑器 Y / J 手势的光标与划线轨迹（2026-12-25）
 *
 * 依据（本机 Houdini 21.0.440 实读）：
 *   config/Hotkeys/HotkeyDefaultBindings.json → h.pane.wsheet.cut_wires_mode (Y) / stitch_mode (J)
 *   config/Cursors/CursorMapping → cut.file=cut.svg (hotspot 5,10)；stitch.file=stitch.svg (hotspot 7,2)
 *   help/network.zip:wire.txt → 按住 Y 划过连线即断；按住 J 划过 ≥2 颗节点顺次连线
 *
 * 光标是系统级位图而非主题色控件：Houdini 原版明暗主题共用同一套黑灰白 cut.svg / stitch.svg，
 * 此处的精简 SVG 沿用原版图形语义与热点坐标，不引入新配色。
 * 划线轨迹的颜色取壳 token，不自定义颜色。
 */

import type { Point } from './node-wire-gesture.ts';

export type WireMode = 'cut' | 'join';

/** Houdini 原版光标热点（config/Cursors/CursorMapping） */
export const HOUDINI_WIRE_CURSOR_HOTSPOT: Record<WireMode, { x: number; y: number }> = {
    cut: { x: 5, y: 10 },
    join: { x: 7, y: 2 },
};

/** 32×32 剪刀（cut.svg 的图形语义：交叉双刃 + 双指环） */
const CUT_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
    '<path d="M5 9.5 L23 17 L23 19 L5 11.5 Z" fill="#fff" stroke="#111" stroke-width="1"/>' +
    '<path d="M5 16.5 L23 9 L23 11 L5 18.5 Z" fill="#fff" stroke="#111" stroke-width="1"/>' +
    '<circle cx="20.5" cy="6.5" r="2.6" fill="#dde0da" stroke="#111" stroke-width="1"/>' +
    '<circle cx="20.5" cy="20.5" r="2.6" fill="#dde0da" stroke="#111" stroke-width="1"/>' +
    '<circle cx="23" cy="14" r="1" fill="#888"/>' +
    '</svg>';

/** 32×32 针线（stitch.svg 的图形语义：斜针 + 线环） */
const JOIN_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
    '<path d="M4.7 4.6 L17 20.3 C17.4 20.8 19.2 21.6 20.4 20.4 C21.6 19.2 20.8 17.4 20.3 17 Z" ' +
    'fill="#fff" stroke="#111" stroke-width="1" stroke-linejoin="round"/>' +
    '<ellipse cx="18.5" cy="18.9" rx="1.2" ry="0.7" transform="rotate(45 18.5 18.9)" fill="#111"/>' +
    '<path d="M11 17.3 C11.3 20.5 14.2 21.6 16.7 19.2" fill="none" stroke="#888" stroke-width="1"/>' +
    '<path d="M18.5 18.3 C19.3 17.3 19 14.9 18.8 12.9 C18.6 10.6 18.5 8 21.2 8.1" fill="none" stroke="#888" stroke-width="1"/>' +
    '</svg>';

function svgCursor(svg: string, mode: WireMode): string {
    const hot = HOUDINI_WIRE_CURSOR_HOTSPOT[mode];
    const uri = 'data:image/svg+xml,' + encodeURIComponent(svg);
    // 最后一项 crosshair 是浏览器不支持 SVG 光标时的兜底（与 Houdini cross.cursor 同类）
    return `url('${uri}') ${hot.x} ${hot.y}, crosshair`;
}

/** 上膛态 CSS cursor 值；未上膛返回空串（不覆盖默认光标） */
export function wireCursorOf(mode: WireMode | null | undefined): string {
    if (mode === 'cut') return svgCursor(CUT_SVG, 'cut');
    if (mode === 'join') return svgCursor(JOIN_SVG, 'join');
    return '';
}

/**
 * Houdini 21 划线轨迹（nodegraphstates.py:415-417 / :666-667, NodeGraphDark.inc:94-99）。
 * 原版是 NetworkShapeLine(..., width=4.0) 的**实线**，不是虚线：
 *   Y: GraphWireCutPath = 0.95 0.3 0.0 → --an-wire-cut-path
 *   J: GraphWireStitchStart/End = #B8E986 → --an-wire-stitch
 * 命中反馈另见 --an-wire-cut（GraphWireCut RED）与 createCircle(radius 0.05)。
 */
export const HOUDINI_WIRE_GESTURE_STYLE: Record<WireMode, { stroke: string; dash: string; width: number }> = {
    cut: { stroke: 'var(--an-wire-cut-path)', dash: '', width: 4 },
    join: { stroke: 'var(--an-wire-stitch)', dash: '', width: 4 },
};

/** Houdini 21 缝合命中端口高亮圆半径（nodegraphstates.py:589 radius=0.05 节点单位） */
export const HOUDINI_STITCH_DOT_RADIUS_PX = 4.5;

/** 轨迹抽稀步长（屏幕像素）：低于此距离的 mousemove 不进轨迹，避免每帧堆几百个点 */
export const TRAIL_SAMPLE_STEP_PX = 3;

/** 按抽稀步长追加一个屏幕坐标点（同引用返回 = 无变化，减少重渲染） */
export function appendTrailPoint(pts: readonly Point[], p: Point): Point[] {
    const last = pts[pts.length - 1];
    if (last && (p.x - last.x) ** 2 + (p.y - last.y) ** 2 < TRAIL_SAMPLE_STEP_PX ** 2) {
        return pts as Point[];
    }
    return [...pts, p];
}

/** 屏幕坐标折线 → SVG polyline points 属性 */
export function wireGestureTrailPoints(pts: readonly Point[]): string {
    return pts.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(' ');
}
