/**
 * houdini-box-select.ts — Houdini 21 网络编辑器框选（BoxPickHandler）的纯判据与光标。
 *
 * 依据（本机 Houdini 21.0.440 实读）：
 *   houdini/python3.11libs/nodegraphstates.py:15-102  BoxPickHandler
 *   houdini/python3.11libs/nodegraph.py:444-459        BackgroundMouseHandler（左键拖空白起框）
 *   houdini/python3.11libs/nodegraphstates.py:307-347  BoxSelectStateHandler（S 锁框）
 *   houdini/config/Cursors/CursorMapping:7-30          select_white_* / select_black_*
 *   houdini/config/NodeGraphDark.inc:100               GraphPickFill = 0.9 0.9 0.9
 *
 * 与原版一致的关键口径：
 *   - 拖中是预选高亮（setPreSelectedItems），松手才落选（modifySelection）；
 *   - Shift 加选 / Ctrl 减选 / Shift+Ctrl 切换；
 *   - 框内只要有非连线项就忽略连线；命中节点按视觉顺序（横图自上而下、普通竖图自左而右）排序；
 *   - S 键「Select Mode」锁定框选，任意位置起框。
 */

export type PickMode = 'replace' | 'add' | 'remove' | 'toggle'
export type Point = { x: number; y: number }
export type BoxRect = { x: number; y: number; width: number; height: number }

export interface PickItem {
    id: string
    rect: BoxRect
    /** 视觉坐标（流坐标），用于 Houdini 视觉序排序 */
    visualX?: number
    visualY?: number
    /** 原始顺序，稳定 tie-break */
    order: number
}

/** Houdini 21 选择光标热点（CursorMapping: select_white_replace (7,2)，其余 (5,2)） */
export const HOUDINI_SELECT_CURSOR_HOTSPOT: Record<PickMode, { x: number; y: number }> = {
    replace: { x: 7, y: 2 },
    add: { x: 5, y: 2 },
    remove: { x: 5, y: 2 },
    toggle: { x: 5, y: 2 },
}

/** 修饰键 → Houdini 选区模式（BoxSelectStateHandler.getPrompt 原文） */
export function pickModeOf(e: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }): PickMode {
    const shift = !!e.shiftKey;
    const ctrl = !!(e.ctrlKey || e.metaKey);
    if (shift && ctrl) return 'toggle';
    if (ctrl) return 'remove';
    if (shift) return 'add';
    return 'replace';
}

/** 任意两角 → 规范化 screen-space 矩形（Houdini hou.BoundingRect(pos1, pos2)） */
export function boxRectOf(start: Point, end: Point): BoxRect {
    return {
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.abs(end.x - start.x),
        height: Math.abs(end.y - start.y),
    };
}

/** 矩形相交（含边界接触，等价于 Houdini networkItemsInBox 的 partial 命中） */
export function rectsIntersect(a: BoxRect, b: BoxRect): boolean {
    return a.x <= b.x + b.width && b.x <= a.x + a.width
        && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

/**
 * 框内命中并按 Houdini 视觉序排序（getItemsInBox:36-40）：
 *   横向网络自上而下（Houdini y 向上故原码 -y；本仓流坐标 y 向下故升序），
 *   普通竖向网络自左而右（x）。
 */
export function pickIdsInBox(items: readonly PickItem[], box: BoxRect, horizontal = false): string[] {
    return items
        .filter((it) => rectsIntersect(it.rect, box))
        .sort((a, b) => {
            const av = horizontal ? (a.visualY ?? a.rect.y) : (a.visualX ?? a.rect.x);
            const bv = horizontal ? (b.visualY ?? b.rect.y) : (b.visualX ?? b.rect.x);
            return (av - bv) || (a.order - b.order);
        })
        .map((it) => it.id);
}

/** 按 Houdini 修饰键语义把框选命中合并进既有选区 */
export function applyPickSelection(before: readonly string[], hits: readonly string[], mode: PickMode): string[] {
    const prev = new Set(before);
    const hit = new Set(hits);
    if (mode === 'replace') return [...hit];
    if (mode === 'add') return [...new Set([...prev, ...hit])];
    if (mode === 'remove') return [...prev].filter((id) => !hit.has(id));
    // toggle
    for (const id of hit) {
        if (prev.has(id)) prev.delete(id);
        else prev.add(id);
    }
    return [...prev];
}

const ARROW_PATH = 'M3 2 L3 20 L8 15 L11 22 L14 20.5 L11 14 L18 14 Z';
function selectSvg(mode: PickMode, black: boolean): string {
    const stroke = black ? '#000' : '#fff';
    const fill = black ? '#fff' : '#111';
    const mark = mode === 'add' ? 'M18 7 h6 M21 4 v6'
        : mode === 'remove' ? 'M18 7 h6'
            : mode === 'toggle' ? 'M18 5 h6 M21 2 v6 M18 12 h6'
                : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26">'
        + `<path d="${ARROW_PATH}" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`
        + (mark ? `<path d="${mark}" fill="none" stroke="${stroke}" stroke-width="1.3"/>` : '')
        + '</svg>';
}

/** S 锁定框选态光标（与白/黑选择光标同语义），未上膛返回空串 */
export function boxSelectCursorOf(mode: PickMode | null | undefined, black = false): string {
    if (!mode) return '';
    const hot = HOUDINI_SELECT_CURSOR_HOTSPOT[mode];
    return `url('data:image/svg+xml,${encodeURIComponent(selectSvg(mode, black))}') ${hot.x} ${hot.y}, crosshair`;
}
