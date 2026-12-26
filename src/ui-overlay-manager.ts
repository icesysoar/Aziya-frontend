/**
 * ui-overlay-manager.ts — 节点壳所有浮层（菜单 / 下拉 / 右键 / 调色板 / 信息窗 / 扇形色板）的
 * **唯一**关闭与层级口径。
 * ============================================================================
 * 用户 2026-12-26 定调（两次同类问题后的统一规范，照 Houdini 口径）：
 *   ① 点菜单/弹窗以外的任何地方（含画布、别的面板、别的菜单触发器）→ 当前这层收起；
 *      不靠各组件各挂一份 document click / setTimeout / backdrop；全局只有这一条 promise。
 *   ② 打开一个新菜单/浮层 → 之前开着的菜单/浮层先收起（互斥），不允许越点越多。
 *   ③ Esc 只收最上面那一层；点进浮层内部（含嵌套子菜单/搜索框）不收。
 *   ④ 层级只有一张表（OVERLAY_Z 与 CSS `--an-z-*` 同值）：节点页 < 扇形环 < 菜单/下拉 < 嵌套层。
 *      菜单永远压在扇形环之上（此前画布右键菜单内联 zIndex:10000 < 扇形 10001，被圆环盖住）。
 *
 * 实现要点：
 * - 监听挂在 window 的 **capture** 阶段：目标元素自己的 stopPropagation() 拦不到（画布/节点/面板
 *   大量 stopPropagation，正是旧写法「document click + once」失灵的原因）。
 * - 触发器（触发按钮）不算「外部」：点触发器由它自己的 toggle 决定开关，否则 pointerdown 先关、
 *   click 又开回来。
 * - 根节点用 getter 延迟取：菜单打开时状态先变、DOM 后挂；事件来时再取才拿得到 Teleport 后的真节点。
 * - 打开中的 `registerOverlay` 对同 id 是替换（不回调旧 onDismiss，避免把刚打开的新状态关掉）；
 *   对不同 id 的菜单类浮层是互斥关闭（reason='exclusive'）。
 */

import { getCurrentScope, onScopeDispose, watch } from 'vue';

export type OverlayKind = 'menu' | 'popover' | 'palette' | 'info' | 'modal';
export type OverlayDismissReason = 'outside' | 'escape' | 'exclusive' | 'close';

/**
 * 画布/节点壳浮层层级唯一表。数值必须与 `node-alpha-design-tokens.css` 的 `--an-z-*` 一致
 * （守卫测试 `ui-overlay-layer.test.ts` 逐值核对）。
 */
export const OVERLAY_Z = {
  nodePage: 9000,
  fan: 10001,
  popoverShield: 10040,
  popover: 10050,
  nested: 10060,
  modal: 10080,
} as const;

export interface OverlayOptions {
  /** 稳定 id：同 id 重复登记 = 替换（不触发旧 onDismiss） */
  id: string;
  kind?: OverlayKind;
  /** 浮层根元素（getter，允许 Teleport/延迟挂载） */
  root: () => Element | null | undefined;
  /** 触发器（getter）：点它不算外部，由触发器自己的 toggle 决定开关 */
  trigger?: () => Element | null | undefined;
  /** 额外忽略条件（命中 = 不算外部） */
  ignore?: (target: EventTarget | null) => boolean;
  /** 被外部点击/Esc/互斥关闭时调用；组件据此把开关状态置 false */
  onDismiss?: (reason: OverlayDismissReason) => void;
  /** 默认 true：外部 pointerdown / contextmenu 关闭 */
  dismissOnOutside?: boolean;
  /** 默认 true：Esc 关闭（仅最上层） */
  dismissOnEscape?: boolean;
  /** 默认 true（menu/popover/palette/info）：打开时关闭其它同类浮层 */
  exclusive?: boolean;
}

interface OverlayEntry extends OverlayOptions {
  order: number;
}

const MENU_KINDS: ReadonlySet<OverlayKind> = new Set(['menu', 'popover', 'palette', 'info']);

const entries: OverlayEntry[] = [];
let orderSeq = 0;
let bound = false;

/** 菜单类浮层（打开新菜单时互相关闭；模态浮层不反向被菜单关闭） */
function isMenuLikeExclusive(e: OverlayEntry): boolean {
  if (e.exclusive === false) return false;
  return MENU_KINDS.has(e.kind || 'popover');
}

/** 参与互斥的浮层：菜单类互相收；模态打开时把菜单类全收掉 */
function isExclusiveEntry(e: OverlayEntry): boolean {
  if (e.exclusive === false) return false;
  return e.kind === 'modal' || MENU_KINDS.has(e.kind || 'popover');
}

function contains(el: Element | null | undefined, target: EventTarget | null): boolean {
  if (!el || !target) return false;
  if (el === target) return true;
  const node = target as Node;
  if (typeof el.contains === 'function') {
    try { return el.contains(node); } catch { return false; }
  }
  return false;
}

function hitEntry(e: OverlayEntry, target: EventTarget | null): boolean {
  if (contains(e.root(), target)) return true;
  if (e.trigger && contains(e.trigger(), target)) return true;
  if (e.ignore) {
    try { if (e.ignore(target)) return true; } catch { /* ignore */ }
  }
  return false;
}

function removeEntry(entry: OverlayEntry): boolean {
  const i = entries.indexOf(entry);
  if (i < 0) return false;
  entries.splice(i, 1);
  if (!entries.length) unbindGlobal();
  return true;
}

function closeEntry(entry: OverlayEntry, reason: OverlayDismissReason): void {
  if (!removeEntry(entry)) return;
  try { entry.onDismiss?.(reason); } catch { /* 关闭回调不阻断其它层关闭 */ }
}

function onPointerDownCapture(e: Event): void {
  if (!entries.length) return;
  const target = e.target;
  // 找「最上面那层包含点击目标」的浮层；它上面的都算外部 → 收起。
  let keepIndex = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (hitEntry(entries[i], target)) { keepIndex = i; break; }
  }
  const doomed: OverlayEntry[] = [];
  for (let i = entries.length - 1; i > keepIndex; i--) {
    if (entries[i].dismissOnOutside === false) continue;
    doomed.push(entries[i]);
  }
  for (const entry of doomed) closeEntry(entry, 'outside');
}

function onContextMenuCapture(e: Event): void {
  if (!entries.length) return;
  const target = e.target;
  const doomed: OverlayEntry[] = [];
  for (const entry of entries) {
    if (entry.dismissOnOutside === false) continue;
    if (hitEntry(entry, target)) continue;
    doomed.push(entry);
  }
  for (const entry of doomed) closeEntry(entry, 'outside');
}

function onKeyDownCapture(e: Event): void {
  const ke = e as KeyboardEvent;
  if (!entries.length) return;
  if (ke.key !== 'Escape' && ke.key !== 'Esc') return;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry.dismissOnEscape === false) continue;
    // 先移除再回调（同步），组件 watcher/清理再 dispose 也不会二次触发。
    removeEntry(entry);
    try { entry.onDismiss?.('escape'); } catch { /* ignore */ }
    if (typeof ke.preventDefault === 'function') ke.preventDefault();
    if (typeof ke.stopPropagation === 'function') ke.stopPropagation();
    return;
  }
}

function bindGlobal(): void {
  if (bound || typeof window === 'undefined') return;
  bound = true;
  window.addEventListener('pointerdown', onPointerDownCapture, true);
  window.addEventListener('mousedown', onPointerDownCapture, true);
  window.addEventListener('contextmenu', onContextMenuCapture, true);
  window.addEventListener('keydown', onKeyDownCapture, true);
}

function unbindGlobal(): void {
  if (!bound || typeof window === 'undefined') return;
  bound = false;
  window.removeEventListener('pointerdown', onPointerDownCapture, true);
  window.removeEventListener('mousedown', onPointerDownCapture, true);
  window.removeEventListener('contextmenu', onContextMenuCapture, true);
  window.removeEventListener('keydown', onKeyDownCapture, true);
}

/**
 * 登记一个打开中的浮层。返回幂等 disposer（组件关闭/卸载时调用）。
 * 若已有同 id 登记：静默替换（不回调旧 onDismiss）。
 * 若为互斥菜单类：先关闭其它互斥浮层（回调 reason='exclusive'）。
 */
export function registerOverlay(opts: OverlayOptions): () => void {
  const prevSame = entries.find((x) => x.id === opts.id);
  if (prevSame) removeEntry(prevSame);
  const entry: OverlayEntry = { ...opts, order: ++orderSeq };
  if (isExclusiveEntry(entry)) {
    // 菜单类互斥：新菜单收旧菜单；模态浮层（确认框等）打开时把所有菜单类收起。
    // 菜单打开不会关掉已开的模态（反过来不成立）。
    const others = entries.filter((x) => isMenuLikeExclusive(x));
    for (const other of others) closeEntry(other, 'exclusive');
  }
  entries.push(entry);
  bindGlobal();
  return () => { removeEntry(entry); };
}

/** 当前打开浮层的 id（顶层在后）；测试/诊断用 */
export function openOverlayIds(): string[] {
  return entries.map((e) => e.id);
}

/** 关闭全部浮层（换图/切标签等整屏切换时调用；默认 reason='close' 不当作外部点击） */
export function closeAllOverlays(reason: OverlayDismissReason = 'close'): void {
  const all = entries.slice();
  for (const entry of all) closeEntry(entry, reason);
}

/** 测试隔离：清空登记与全局监听（不触发 onDismiss） */
export function resetOverlayManagerForTests(): void {
  entries.length = 0;
  orderSeq = 0;
  unbindGlobal();
}

export interface UseOverlayDismissOptions extends Omit<OverlayOptions, 'id' | 'onDismiss'> {
  id?: string;
  /** 当前是否打开（响应式 getter） */
  active: () => boolean;
  onDismiss?: (reason: OverlayDismissReason) => void;
}

let useSeq = 0;

/**
 * Vue 版登记：`active()` 为真时登记、为假时注销；组件卸载自动注销。
 * 同步 watch：在打开状态写入的同一次调用栈里就完成登记，不留「下一拍才挂监听」的空窗。
 */
export function useOverlayDismiss(opts: UseOverlayDismissOptions): void {
  const id = opts.id || `overlay-${++useSeq}`;
  let dispose: (() => void) | null = null;
  const sync = (on: boolean): void => {
    if (on) {
      if (dispose) { const d = dispose; dispose = null; d(); }
      dispose = registerOverlay({
        id,
        kind: opts.kind,
        root: opts.root,
        trigger: opts.trigger,
        ignore: opts.ignore,
        dismissOnOutside: opts.dismissOnOutside,
        dismissOnEscape: opts.dismissOnEscape,
        exclusive: opts.exclusive,
        onDismiss: (reason) => { opts.onDismiss?.(reason); },
      });
    } else if (dispose) {
      const d = dispose; dispose = null; d();
    }
  };
  const stop = watch(() => !!opts.active(), sync, { immediate: true, flush: 'sync' });
  const cleanup = (): void => {
    stop();
    if (dispose) { const d = dispose; dispose = null; d(); }
  };
  if (getCurrentScope && getCurrentScope()) onScopeDispose(cleanup, true);
}
