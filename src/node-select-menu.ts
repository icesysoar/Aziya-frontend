// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// ui/controls/select-menu.ts — 选择型下拉的**弹层 markup 唯一一处**（/立，搬）
// ============================================================================
// 为什么单独一个文件：AnSelect 与 ProviderModelSelect 共读同一份弹层 markup。
// 形状在 ui/skin.css 的 3b) 那一段，markup 在这里 —— 两层都只有一份；
// 宿主再各写一份就是 那一轮在治的病（实测同一件事曾有四种长相）。
// 参照物出处逐条写在各条判据旁边，别只写"按 ComfyUI"。
import { h } from 'vue'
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

/** 放大镜（lucide `search` 那两条：一个圆 + 一根柄；圆用 circle 而不是 path，抄参照物的字形） */
const searchIcon = (cls: string) => h('svg', {
  class: cls,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
}, [
  h('circle', { cx: '11', cy: '11', r: '7' }),
  h('path', { d: 'm20 20-3.5-3.5' }),
]);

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
 * 交回弹层里的**那一组子节点**：[搜索行?, 列表]。
 * 外层那一层（Teleport + class + 定位）由各宿主自己给 —— 定位是各宿主的事（见 3b) 那段头注），
 * 共用的是形状与 markup，不是坐标。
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
  searchRef?: (el: HTMLElement | null) => void;
  /** 顶部档位 tab 行（2026-10-20 统一模型下拉）：给了就渲染在搜索行之前，sticky 吸顶 */
  tabs?: SelectMenuTabs;
}): unknown[] {
  const cls = (part: string, extra = '') =>
    `alpha-select-pop__${part} ${o.host}__${part}${extra ? ' ' + extra : ''}`.trim();
  const out: unknown[] = [];
  if (o.tabs && o.tabs.items.length) {
    const tabBtn = (t: { key: string; label: string }) =>
      h('button', {
        key: t.key,
        type: 'button',
        class: [cls('tab'), { 'is-on': o.tabs!.active === t.key }],
        style:
          'flex:1;padding:3px 8px;border:none;border-radius:6px;cursor:pointer;font-size:12px;color:inherit;' +
          'background:' +
          (o.tabs!.active === t.key ? 'var(--an-bg-soft);font-weight:600;' : 'transparent;opacity:.65;'),
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          o.tabs!.onTab(t.key);
        },
      }, t.label);
    out.push(
      h('div', {
        class: cls('tabs'),
        style:
          'display:flex;gap:4px;padding:6px 8px 4px;position:sticky;top:0;z-index:1;' +
          'border-bottom:1px solid var(--an-border);' +
          'background:var(--an-background);',
      }, o.tabs.items.map(tabBtn)),
    );
  }
  if (o.filterable) {
    out.push(h('div', { class: cls('search') }, [
      searchIcon(cls('search-icon')),
      h('input', {
        class: cls('search-input'),
        type: 'text',
        ref: o.searchRef,
        value: o.query || '',
        placeholder: o.placeholder || '搜索…',
        'aria-label': o.placeholder || '搜索候选',
        onMousedown: (e: MouseEvent) => e.stopPropagation(),
        onKeydown: (e: KeyboardEvent) => o.onKeydown && o.onKeydown(e),
        onInput: (e: any) => o.onQuery && o.onQuery(e.target.value),
      }),
    ]));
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

