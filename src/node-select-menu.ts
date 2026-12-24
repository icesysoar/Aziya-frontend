// @ts-nocheck
// ui/controls/select-menu.ts — 选择型下拉的**弹层 markup 唯一一处**（/立，搬）
// 为什么单独一个文件：AnSelect 与 ProviderModelSelect 共读同一份弹层 markup。
// 形状在 ui/skin.css 的 3b) 那一段，markup 在这里 —— 两层都只有一份；
// 宿主再各写一份就是 那一轮在治的病（实测同一件事曾有四种长相）。
// 参照物出处逐条写在各条判据旁边，别只写"按 ComfyUI"。
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, type VNode, type VNodeChild } from 'vue'
import { searchBarAsset } from './control-assets.ts'
export const MENU_FILTER_MIN = 5;
/** 搜索行占的高度（行本身 26 + 与列表之间那段 gap 4）—— 估高要用，改 CSS 要同步改这里 */
export const MENU_SEARCH_H = 30;
/** 一枚分组标题占的高度（18 那一档字 + 上下留白）—— 同上，改 `.alpha-select-pop__group` 要同步 */
export const MENU_GROUP_H = 22;

const lucide = (paths: string[], cls: string) => h('svg', {
  class: cls,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
}, paths.map((d) => h('path', { d })));

export interface SelectMenuItem {
  key: string;
  label: string;
  hint?: string;
  active?: boolean;
  /** 键盘光标所在那一行（参照物在搜索行上用底色高亮它，与"已选中"那枚 ✓ 是两件事） */
  cursor?: boolean;
  /**
   * 分组标题（用户 2026-10-18 裁定「保留分组标题」）。
   * ⚠ 这是参照物**没有**的一层 —— ComfyUI 那个 combo 是一串平铺的名字（`contextMenuFilter.ts`
   * 从头到尾没有组这个概念）。保留的理由是这里的东西不一样：模型清单里好几家都供同名模型
   * （llama3 至少三家），平铺就分不出选的是哪家的；那一条比"形状一字不差"更要紧。
   * 相邻同组只画一行标题，所以传进来的顺序就是屏上的分组顺序（要分组就得先排好）。
   */
  group?: string;
}

/**
 * 弹层顶部那一排档位 tab（2026-10-20 用户裁定「头部 tab 标签切换更容易找」）：
 * 统一模型下拉用它在「全部 / 在线 / 本地」三档之间切——比在长清单里滚动找分组快得多。
 * `active` 是当前档的 key（空串/不匹配任何档 = 视为第一档「全部」由调用方定）。
 */
export interface SelectMenuTabs {
  items: Array<{ key: string; label: string }>;
  active: string;
  onTab: (key: string) => void;
}

/**
 * 档位 tab 行的唯一一份标记（selectMenuChildren 与 dropdownPanelAsset 共读）。
 * 行本身吃 `alpha-select-pop__tabs`，给了 host 就再挂一枚 `host__tabs`（旧选择器/测试兼容）。
 */
export function selectMenuTabsNode(o: { host?: string; tabs: SelectMenuTabs; class?: string }): VNode {
  const cls = (part: string, extra = '') =>
    `alpha-select-pop__${part}${o.host ? ` ${o.host}__${part}` : ''}${extra ? ` ${extra}` : ''}`.trim();
  const tabs = o.tabs;
  const tabBtn = (t: { key: string; label: string }) =>
    h('button', {
      key: t.key,
      type: 'button',
      class: [cls('tab'), { 'is-on': tabs.active === t.key }],
      style:
        'flex:1;padding:3px 8px;border:none;border-radius:6px;cursor:pointer;font-size:12px;color:inherit;' +
        'background:' +
        (tabs.active === t.key ? 'var(--an-bg-soft);font-weight:600;' : 'transparent;opacity:.65;'),
      onMousedown: (e: MouseEvent) => e.stopPropagation(),
      onClick: (e: MouseEvent) => {
        e.stopPropagation();
        tabs.onTab(t.key);
      },
    }, t.label);
  return h('div', {
    class: cls('tabs', o.class || ''),
    style:
      'display:flex;gap:4px;padding:6px 8px 4px;position:sticky;top:0;z-index:1;' +
      'border-bottom:1px solid var(--an-border);' +
      'background:var(--an-background);',
  }, tabs.items.map(tabBtn));
}

/**
 * 交回弹层里的**那一组子节点**：[tabs?, 搜索行?, 列表]。
 * 外层那一层（Teleport + class + 定位）由各宿主给 —— 定位是各宿主的事（见 3b) 那段头注），
 * 共用的是形状与 markup，不是坐标。下拉面板容器可以改用 dropdownPanelAsset（它经面板顶部插槽
 * 调同一个 searchBarAsset；此时宿主传 filterable:false，只取列表行，搜索不重复渲染）。
 *
 * 搜索行已资产化：markup 归 AnSearch（node-packages/tool/core/tool-searchbar.ts），本文件只把
 * 值/回调/宿主类参数交给 searchBarAsset，不再内联 input 或放大镜。类名仍是
 * `.alpha-select-pop__search` / `__search-icon` / `__search-input`（AnSearch 根/内部件已挂）+ 宿主 `host__search`。
 *
 * `host` 是宿主的类名前缀（`an-select` / `provider-model-select`）：条目同时挂
 * `alpha-select-pop__item` 与宿主自己那一枚，前者拿共用形状，后者留给既有的选择器与测试。
 */
export function selectMenuChildren(o: {
  host: string;
  items: SelectMenuItem[];
  onPick: (key: string, e: MouseEvent) => void;
  filterable: boolean;
  query?: string;
  onQuery?: (v: string) => void;
  onKeydown?: (e: KeyboardEvent) => void;
  placeholder?: string;
  /** 空候选那一行的文案：不可点（点了会把提示写进值），所以它走 --hint 那一档 */
  emptyText?: string;
  /** 搜索输入（AnSearch 内部 input）引用回调 */
  searchRef?: (el: HTMLElement | null) => void;
  /** 顶部档位 tab 行（2026-10-20 统一模型下拉）：给了就渲染在搜索行之前，sticky 吸顶 */
  tabs?: SelectMenuTabs;
}): unknown[] {
  const cls = (part: string, extra = '') =>
    `alpha-select-pop__${part} ${o.host}__${part}${extra ? ' ' + extra : ''}`.trim();
  const out: unknown[] = [];
  if (o.tabs && o.tabs.items.length) {
    out.push(selectMenuTabsNode({ host: o.host, tabs: o.tabs }));
  }
  if (o.filterable) {
    // 搜索栏唯一实现 = AnSearch 资产（searchBarAsset）；根类/内部类沿用 alpha-select-pop__search*，
    // 宿主类 an-select__search / provider-model-select__search 落到 AnSearch 根（不再套第二层同名背景）。
    out.push(searchBarAsset({
      value: o.query || '',
      placeholder: o.placeholder || '搜索…',
      ariaLabel: o.placeholder || '搜索候选',
      onInput: (v: string) => { if (o.onQuery) o.onQuery(v); },
      onKeydown: (e: KeyboardEvent) => { if (o.onKeydown) o.onKeydown(e); },
      onMousedown: (e: MouseEvent) => e.stopPropagation(),
      class: `${o.host}__search`,
      inputRef: o.searchRef ? (el: HTMLInputElement | null) => o.searchRef!(el) : undefined,
    }));
  }
  const rows: unknown[] = [];
  if (o.items.length) {
    let lastGroup: string | null = null;
    for (const it of o.items) {
      if (it.group && it.group !== lastGroup) {
        rows.push(h('div', { class: cls('group'), key: `group:${it.group}` }, it.group));
      }
      lastGroup = it.group || null;
      rows.push(h('div', {
        key: it.key,
        class: [cls('item'), { 'is-active': it.active, 'is-cursor': it.cursor }],
        'data-value': it.key,
        title: it.hint || '',
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        onClick: (e: MouseEvent) => o.onPick(it.key, e),
      }, [
        h('span', { class: cls('item-label') }, it.label),
        // ✓ 只在已选中那一行被吐出（参照物 SingleSelect.vue:57-64 的 SelectItemIndicator 同一条）
        it.active ? lucide(['M20 6 9 17l-5-5'], cls('check')) : null,
      ]));
    }
  } else {
    rows.push(h('div', { class: [cls('item'), 'alpha-select-pop__item--hint'] },
      [h('span', { class: cls('item-label') }, o.emptyText || '(无候选)')]));
  }
  out.push(h('div', { class: cls('list') }, rows));
  return out;
}

// ─── createMenuShell / AnMenuPop：下拉与浮层（菜单/弹窗）的容器壳 ─────────────
/**
 * 容器壳唯一的消费口径（T1 已加入 node-alpha-design-tokens.css 的 --an-control-* 族）：
 * 圆角 / 内衬 / gap / 字体全部引用 token，不写死像素、不写死颜色。
 * 字体若壳没定义 --font-family-body 则继承（`var(..., inherit)`），不另立新栈。
 */
const SHELL_GEOMETRY: Record<string, string> = {
  borderRadius: 'var(--an-control-radius-md)',
  padding: 'var(--an-control-pad-menu)',
  gap: 'var(--an-control-gap)',
  fontFamily: 'var(--font-family-body, inherit)',
};

const SHELL_GEOMETRY_CSS =
  'border-radius:var(--an-control-radius-md);' +
  'padding:var(--an-control-pad-menu);' +
  'gap:var(--an-control-gap);' +
  'font-family:var(--font-family-body, inherit)';

export type MenuShellKind = 'select' | 'menu' | 'popover';

export interface MenuShellOptions {
  children: VNodeChild;
  /** false ⇒ 不渲染（返回 null）；true/省略 ⇒ 渲染容器 */
  open?: boolean;
  /** 默认 'menu' */
  role?: string;
  ariaLabel?: string;
  /** 追加到根上的用户类名（壳类 alpha-select-pop an-menu-pop 始终在前） */
  class?: string;
  /** 用户定位/尺寸样式：对象展开覆盖壳几何，字符串原样接在壳几何之后（后者优先） */
  style?: string | Record<string, string>;
  onClose?: () => void;
  onKeydown?: (e: KeyboardEvent) => void;
  onMousedown?: (e: MouseEvent) => void;
  onClick?: (e: MouseEvent) => void;
  onContextmenu?: (e: MouseEvent) => void;
  title?: string;
  /** 壳类选择：menu 追加 azb__menu；select/popover 只挂基类，不自造族 class */
  kind?: MenuShellKind;
  /** 外部触发器/宿主根：pointerdown 落在它里面不算「点外部」（否则点 trigger 会先被壳关闭再开一次） */
  ignore?: () => Element | null;
  /** 根元素引用回调（宿主做视口滚动判定/定位时取实元素） */
  onRef?: (el: HTMLElement | null) => void;
  /** 透传到根元素的附加属性（如 data-control-asset）；壳类/壳标记/监听不被覆盖 */
  attrs?: Record<string, string | number | boolean | undefined>;
}

/** 用户 style 与壳几何合并：对象让用户键覆盖；字符串按「壳几何;用户原样」顺序拼（后者优先） */
function mergeShellStyle(user?: string | Record<string, string>): string | Record<string, string> {
  if (typeof user === 'string') {
    const s = user.trim();
    return s ? `${SHELL_GEOMETRY_CSS};${s}` : { ...SHELL_GEOMETRY };
  }
  if (user && typeof user === 'object') return { ...SHELL_GEOMETRY, ...user };
  return { ...SHELL_GEOMETRY };
}

/**
 * 浮层容器壳（组件名保持 AnMenuPop，供 shell-package-openings 的 vnode.type.name 断言兼容）。
 * 归壳的三件事：① 皮肤类 alpha-select-pop an-menu-pop + data-shell-control="popover" + token 几何；
 * ② 文档捕获阶段监听：pointerdown 落在 root 外部 → onClose，Esc → preventDefault 后 onClose；
 * ③ 监听注册延到 nextTick（菜单是在打开按钮的 click 里挂载的，立刻注册会把“点开那一下”误判成外部点击）。
 * 不强制 Teleport：定位由调用方经 style 传入（沿用 alpha-select-pop 既有挂法）。
 */
const AnMenuPop = defineComponent({
  name: 'AnMenuPop',
  props: ['menuClass', 'menuStyle', 'menuRole', 'menuAriaLabel', 'menuTitle', 'menuKind', 'menuIgnore', 'menuRef', 'menuAttrs', 'onClose', 'onMenuKeydown', 'onMenuMousedown', 'onMenuClick', 'onMenuContextmenu'],
  setup(props: Record<string, unknown>, { slots }) {
    let root: HTMLElement | null = null;
    let alive = true;
    const setRef = (el: unknown): void => {
      root = (el as HTMLElement) || null;
      (props.menuRef as ((el: HTMLElement | null) => void) | undefined)?.(root);
    };
    const onPointer = (e: Event): void => {
      const close = props.onClose as (() => void) | undefined;
      if (!close || !root) return;
      const t = e.target as Node | null;
      if (t && root.contains(t)) return;
      // 宿主外部触发器（如 AnSelect trigger / ProviderModelSelect 输入行）不算「点外部」：
      // 点它由宿主自己的 toggle/click 决定开关，否则 pointerdown 先关、click 又开回来。
      const ignore = props.menuIgnore as (() => Element | null) | undefined;
      const ig = ignore ? ignore() : null;
      if (ig && t && (ig === t || ig.contains(t))) return;
      close();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const close = props.onClose as (() => void) | undefined;
      if (!close) return;
      // 不 stopPropagation：根内自己的 onKeydown 透传仍要看得见这次按键（与旧 AnMenuPop 同语义）
      e.preventDefault();
      close();
    };
    onMounted(() => {
      nextTick(() => {
        if (!alive) return;
        document.addEventListener('pointerdown', onPointer, true);
        document.addEventListener('keydown', onKey, true);
      });
    });
    onBeforeUnmount(() => {
      alive = false;
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    });
    return () => {
      const kind = (props.menuKind as string) || 'popover';
      const classes = ['alpha-select-pop', 'an-menu-pop'];
      if (kind === 'menu') classes.push('azb__menu');
      if (props.menuClass) classes.push(String(props.menuClass));
      return h('div', {
        ...(props.menuAttrs as Record<string, unknown> | undefined),
        ref: setRef,
        class: classes.join(' '),
        'data-shell-control': 'popover',
        style: props.menuStyle as string | Record<string, string> | undefined,
        role: (props.menuRole as string) || 'menu',
        'aria-label': props.menuAriaLabel as string | undefined,
        title: props.menuTitle as string | undefined,
        onKeydown: props.onMenuKeydown as ((e: KeyboardEvent) => void) | undefined,
        onMousedown: props.onMenuMousedown as ((e: MouseEvent) => void) | undefined,
        onClick: props.onMenuClick as ((e: MouseEvent) => void) | undefined,
        onContextmenu: props.onMenuContextmenu as ((e: MouseEvent) => void) | undefined,
      }, slots.default?.());
    };
  },
});

/** 别名导出：壳侧按 MenuShell 名字引用同一定义（组件名仍是 AnMenuPop） */
export const MenuShell = AnMenuPop;
export type MenuShellComponent = typeof AnMenuPop;

/**
 * 渲染一只归壳的菜单/浮层容器（下拉、动作菜单、弹窗浮层共用）。
 * 返回的 vnode.type.name === 'AnMenuPop'，open === false 返回 null。
 */
export function createMenuShell(opts: MenuShellOptions): VNodeChild {
  if (opts.open === false) return null;
  return h(AnMenuPop, {
    menuClass: opts.class,
    menuStyle: mergeShellStyle(opts.style),
    menuRole: opts.role,
    menuAriaLabel: opts.ariaLabel,
    menuTitle: opts.title,
    menuKind: opts.kind || 'popover',
    menuIgnore: opts.ignore,
    menuRef: opts.onRef,
    menuAttrs: opts.attrs,
    onClose: opts.onClose,
    onMenuKeydown: opts.onKeydown,
    onMenuMousedown: opts.onMousedown,
    onMenuClick: opts.onClick,
    onMenuContextmenu: opts.onContextmenu,
  }, { default: () => opts.children }) as VNodeChild;
}


