// node-editor/menu-style.ts — 右键菜单样式注入（二轮: 主题化 + 子菜单 fixed 定位）
// ============================================================================
// 一轮 (2026-09-15): .alpha-context-menu 系列全项目无 CSS → 子菜单常驻平铺。
// 二轮 (同日用户复测):
//   ①配色皮肤: 一轮用了不存在的 --an-panel/--an-text fallback 深色常量 → 浅色主题下
//     菜单黑块。改用 alpha-design-tokens.css 唯一真相源 token (--card/--text/
//     --border-color/--hover/--shadow-pop), dark/light/paper 三主题自动适配。
//   ②二级菜单「在原菜单里面显示」: absolute 子菜单被顶级容器 overflow-y:auto 裁剪
//     → 改 fixed 定位 (menu-render.ts onMouseenter JS 计算, 此处只保留外观)。
//   ③节点库菜单 (.alpha-lib-ctxmenu, NodeLibraryPanel) 同样裸奔 → 一并补齐。
// node:test 兼容: document 不存在时静默跳过。
// ============================================================================
let injected = false;

export function ensureMenuStyle(): void {
  if (injected) return;
  if (typeof document === 'undefined') return; // node:test 环境
  if (document.getElementById('alpha-context-menu-style')) { injected = true; return; }
  const el = document.createElement('style');
  el.id = 'alpha-context-menu-style';
  el.textContent = MENU_CSS;
  document.head.appendChild(el);
  injected = true;
}

/* 菜单浮层公共外观 (全部走主题 token); 节点库菜单已迁移至 .alpha-context-menu 统一体系 */
const _surface = `
  min-width: 160px;
  max-height: 70vh;
  overflow-y: auto;
  background: var(--card, #18181a);
  border: 1px solid var(--border-color, rgba(0, 0, 0, 0.12));
  border-radius: 8px;
  box-shadow: var(--shadow-pop, 0 8px 24px rgba(0,0,0,0.35));
  padding: 4px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--text, #f5f5f7);
  user-select: none;
`;
const _item = `
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 5px;
  cursor: pointer;
  position: relative;
  white-space: nowrap;
`;

const MENU_CSS = `
.alpha-context-menu { ${_surface} }
.alpha-context-menu__item { ${_item} }
.alpha-context-menu__item:hover { background: var(--hover, rgba(128,128,128,0.18)); }
.alpha-context-menu__item--disabled { opacity: 0.45; cursor: default; }
.alpha-context-menu__item--disabled:hover { background: transparent; }
.alpha-context-menu__item--danger { color: var(--an-error); }
.alpha-context-menu__separator { height: 1px; margin: 4px 6px; background: var(--border-color, rgba(0, 0, 0, 0.12)); }
.alpha-context-menu__icon { flex: none; opacity: 0.85; }
.alpha-context-menu__item-label { overflow: hidden; text-overflow: ellipsis; }
/* 当前生效那一档的行尾对勾：颜色取参照物 .menu-item-icon 那一档（color: var(--text-muted)）；
   整行加粗是他那边 --nav-item-weight-active 同一思路 —— 勾 + 字重两处一起说「现在就是这样」，
   只靠一枚对勾在窄菜单里看不出来。 */
.alpha-context-menu__check { flex: none; margin-left: auto; color: var(--an-muted-foreground); }
.alpha-context-menu__item--checked { font-weight: 600; }
.alpha-context-menu__arrow { flex: none; font-size: 9px; opacity: 0.6; margin-left: auto; }
.alpha-context-menu__color-swatch {
  flex: none; width: 14px; height: 14px; border-radius: 3px;
  border: 1px solid var(--border-color, rgba(0, 0, 0, 0.12));
}
/* 二级菜单: fixed 定位 (坐标由 menu-render.ts onMouseenter 计算), 默认隐藏 */
.alpha-context-menu__item > .alpha-context-menu__submenu {
  display: none;
  position: fixed;
  min-width: 150px;
  max-height: 60vh;
  overflow-y: auto;
  background: var(--card, #18181a);
  border: 1px solid var(--border-color, rgba(0, 0, 0, 0.12));
  border-radius: 8px;
  box-shadow: var(--shadow-pop, 0 8px 24px rgba(0,0,0,0.35));
  padding: 4px;
}
/* JS 定位兜底: hover 类保底 (无 JS 时退化 absolute 内嵌——不裁剪场景仍可用) */
.alpha-context-menu__item--has-submenu { overflow: visible; }

/* ═══ provider/model 下拉（ProviderModelSelect）的皮肤：已迁出本文件（）═══
   这段原本用另一套遗留令牌（--text-muted / --card / --border-color / --shadow-pop）画
   行与浮层，圆角 6px、字号 11px —— 与 AnSelect 的浮层不同色不同弧度，于是同一个应用里
   出现两种「下拉」。现在皮肤唯一真相源 = alpha-node-widget-skin.css 的
   .provider-model-select__* 一组（令牌与 AnSelect 完全同源），本文件只留右键菜单自己的样式。 */
`;
