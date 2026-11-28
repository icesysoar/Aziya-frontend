// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// node-editor/menu-render.js — S2.1 CanvasPanel 右键菜单渲染纯函数（拆分自 CanvasPanel.js）
// ============================================================================
// 纯渲染函数：不依赖 setup 闭包任何状态，仅用 Vue h + 传入的菜单项结构。
// T2.3: 菜单项结构收敛为 menu-schema.ts 统一 schema（label/id/icon/color/
// disabled/danger/submenu/action | null 分隔线）；本模块 = 顶栏与节点内共用的
// 渲染核心（TopMenuFull 复用 renderMenuIcon, GroupLayer/CanvasPanel 复用
// renderMenuItems）。
// ============================================================================
import { h } from 'vue';
import { ensureMenuStyle } from './ui-menu-style.ts';

// fix(2026-09-15): 菜单 CSS 此前全项目缺失 → 子菜单常驻平铺 (用户实机截图)。
// 模块加载即幂等注入 (node:test 无 document 静默跳过, 见 menu-style.ts)。
ensureMenuStyle();

/**
 * 渲染 14x14 线性 SVG 图标（T2.3: 自 TopMenuFull 私有 renderIcon 上收共用）
 * @param {string} pathD SVG path d 属性
 * @returns {VNode}
 */
/** 打勾那一枚的字形 = Lucide 的 `check`（参照物 `setChecked` 挂的正是 `lucide-check`，@1791338）。
 *  放在壳里而不是让每个调用方各抄一遍：勾的样式与位置属于这一层，不属于某一副文稿。 */
const CHECK_PATH = 'M20 6 9 17l-5-5'

export function renderMenuIcon(pathD) {
    return h('svg', {
        width: '14', height: '14', viewBox: '0 0 24 24',
        fill: 'none', stroke: 'currentColor',
        'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        class: 'alpha-context-menu__icon',
    }, [h('path', { d: pathD })]);
}

/**
 * 渲染右键菜单项组（支持 分隔线/禁用/子菜单/操作项/图标/色板/危险项）
 * @param {Array} items 菜单项 (统一 schema 见 menu-schema.ts: label/id/icon/color/disabled/danger/submenu/action | null 分隔线)
 * @param {Function} close 菜单关闭回调
 * @returns {Array} VNode 数组
 */
export function renderMenuItems(items, close) {
    const result = [];
    for (const item of items) {
        if (item === null || item === undefined) {
            result.push(h('div', { class: 'alpha-context-menu__separator' }));
            continue;
        }
        if (item.disabled) {
            result.push(h('div', {
                class: itemClass(item, '--disabled'),
                title: item.title || undefined,
            }, renderItemContent(item)));
            continue;
        }
        if (item.submenu) {
            // fix(2026-09-15 二轮): submenu 由 CSS absolute+hover 改为 JS 定位 fixed。
            // 根因: 顶级菜单容器 overflow-y:auto 会把 absolute 子菜单裁剪在菜单内部
            // (用户实机:「在原来的菜单里面显示」); fixed 脱离 overflow 裁剪上下文。
            result.push(h('div', {
                class: itemClass(item, '--has-submenu'),
                onMouseenter: (e) => {
                    const host = e.currentTarget;
                    const sub = host && host.querySelector(':scope > .alpha-context-menu__submenu');
                    if (!sub) return;
                    const r = host.getBoundingClientRect();
                    sub.style.display = 'block';
                    const sw = sub.offsetWidth || 160;
                    const sh = sub.offsetHeight || 120;
                    const vw = window.innerWidth, vh = window.innerHeight;
                    let left = r.right + 2;
                    if (left + sw > vw - 4) left = Math.max(4, r.left - sw - 2);   // 右溢出 → 左挂
                    let top = r.top - 4;
                    if (top + sh > vh - 4) top = Math.max(4, vh - sh - 4);         // 底溢出 → 上收
                    sub.style.left = left + 'px';
                    sub.style.top = top + 'px';
                },
                onMouseleave: (e) => {
                    const host = e.currentTarget;
                    const sub = host && host.querySelector(':scope > .alpha-context-menu__submenu');
                    if (sub) sub.style.display = 'none';
                },
            }, [
                renderItemContent(item),
                h('span', { class: 'alpha-context-menu__arrow' }, '\u25b6'),
                h('div', { class: 'alpha-context-menu__submenu' },
                    renderMenuItems(item.submenu, close)
                ),
            ]));
        } else {
            result.push(h('div', {
                class: itemClass(item),
                title: item.title || undefined,
                onClick: () => { try { item.action(); } finally { close(); } },
            }, renderItemContent(item)));
        }
    }
    return result;
}

/** 组装菜单项 class（基础 + 状态修饰） */
function itemClass(item, modifier = '') {
    const cls = ['alpha-context-menu__item'];
    if (modifier) cls.push(`alpha-context-menu__item${modifier}`);
    if (item.danger) cls.push('alpha-context-menu__item--danger');
    if (item.checked) cls.push('alpha-context-menu__item--checked');
    return cls;
}

/**
 * 渲染菜单项内容（icon → 色块 → 文本；色板项带 color 字段显示色块 + 颜色码）
 * @param {Object} item 菜单项
 * @returns {VNode|VNode[]}
 */
function renderItemContent(item) {
    const children = [];
    if (item.icon) children.push(renderMenuIcon(item.icon));
    if (item.color) {
        children.push(h('span', {
            class: 'alpha-context-menu__color-swatch',
            style: { background: item.color },
        }));
    }
    children.push(h('span', { class: 'alpha-context-menu__item-label' }, item.label));
    // 勾在**行尾**：参照物也是把 `.menu-item-icon.mod-checked` 追加在标题之后，而不是替掉行首那枚图标
    if (item.checked) children.push(h('svg', {
        class: 'alpha-context-menu__check', width: '14', height: '14', viewBox: '0 0 24 24',
        fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
    }, [h('path', { d: CHECK_PATH })]));
    return children.length === 1 ? children[0] : children;
}
