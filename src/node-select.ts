// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// ui/controls/select.ts — 只读选择型下拉 AnSelect（从 widgets.ts 搬来，一字未改）
// ============================================================================
// 全仓"选一个值"只有这一型 + model-select 那一型；原生 <select> 已由 ui-registry 那道闸拦下。
import { defineComponent, h, ref, computed, onBeforeUnmount, onMounted, nextTick, Teleport } from 'vue'
import { scopeTabsOf } from '../node-packages/llm/core/llm-provider-models.ts'
import type { PropType } from 'vue'
import { menuAnchorStyle } from './ui-menu-anchor.ts'
import { selectMenuChildren, MENU_FILTER_MIN, MENU_SEARCH_H, MENU_GROUP_H } from './node-select-menu.ts'
// ─── AnSelect: 自定义下拉框 ──────────────────────────────────────────────
/**
 * 选项两种写法都收，且**只在这一处**换算：
 *  · 字符串 —— 画布那些 widget 的老写法（值就是给人读的那串，屏上照原样摆，emit 也照原样回）；
 *  · `{value,label,hint}` —— 「值 ≠ 给人看的名字」的宿主（文件列表的分组/排序档就是这么一份表）。
 *    此前这类宿主只能自己再写一份原生 `<select>`，于是本仓有六份下拉实现而其中几份不是这个形状
 *    （记忆「模型下拉有 5 份实现」同一族）。hint 落 title：Obsidian 的 Menu 行不带说明，
 *    但我们这些档位要能说出「没日期那篇沉到本节末尾」这种后果，不然选了才知道。
 */
function anSelectOptions(list: unknown[]): Array<{ value: unknown; label: string; hint: string; group: string }> {
  return (list || []).map((o) => {
    if (o !== null && typeof o === 'object') {
      const it = o as { value?: unknown; label?: unknown; hint?: unknown; group?: unknown }
      return { value: it.value, label: String(it.label ?? it.value ?? ''), hint: String(it.hint || ''), group: String(it.group || '') }
    }
    return { value: o, label: String(o ?? ''), hint: '', group: '' }
  })
}

export const AnSelect = defineComponent({
  name: 'AnSelect',
  props: {
    modelValue: { type: [String, Number, Array] as PropType<string | number | string[]>, default: '' },
    options: { type: Array, default: () => [] },
    disabled: { type: Boolean, default: false },
    placeholder: { type: String, default: '(空选项)' },
    /**
     * 多选档：`modelValue` 交回的是**数组**，菜单点一项不关闭（参照物那边多选就是"接着挑"）。
     * 默认 false ⇒ 全仓既有那一百多个单档调用一字不变（加在共享件上而不改旧形状）。
     */
    multiple: { type: Boolean, default: false },
    /** 搜索行那一格的提示文案（各板的名册不一样：「搜索数据集…」比「搜索…」说得清） */
    searchPlaceholder: { type: String, default: '搜索…' },
    /**
     * 这一格的 DOM id —— 挂在 **trigger** 上而不是根上。宿主那些 `<label for=…>`（comfyui-nodes
     * 参考板一格一个）要指到一件**能获焦**的东西，而获焦的那层是 trigger（tabindex 在它身上）；
     * 让它按默认落点掉在根 div 上，点标签就只是点一块不能聚焦的面板。
     */
    id: { type: String, default: undefined },
  },
  emits: ['update:modelValue', 'open'],
  setup(props, { emit }) {
    const open = ref(false);
    const query = ref('');
    /** 键盘光标（参照物在搜索行上 ↑/↓ 移动的就是它，与"已选中"那枚 ✓ 分两件事） */
    const cursor = ref(0);
    const rootRef = ref(null);
    // （用户实拍那颗「模型系列」被壳的下边缘切掉一截）：候选层挂 body + fixed，
    // 与 ProviderModelSelect 同一处置、同一份算式。节点自己是 overflow:hidden（内容不许撑破节点），
    // absolute 子层在里面**一定**被裁 —— 这不是调 z-index 能救的（那条结论）。
    const menuRef = ref(null);
    const menuStyle = ref({});

    const all = computed(() => anSelectOptions(props.options));
    // ★ 2026-10-20 用户裁定「统一模型下拉、头部 tab 切换」：候选的 group 带「在线·/本地·」
    //   档位前缀（modelGroupsFromSummary 的组名口径）时自动出现 tab 行——调用方零改动，
    //   AnSelect 家族的分组下拉全部自动获得（助手档案卡/设置页等一处处接不用了）。
    //   2026-10-26 起「内置 · X」（应用自带的 llama.cpp）也自成档位；2026-10-27 重划后档位只剩
    //   内置 / 在线（「本地」那一档的判据没了 —— 外接引擎与在线走同一类协议端点）；
    //   tab 集合单点在 scopeTabsOf，这里只认前缀。
    const activeTab = ref('');
    const hasScopeTabs = computed(() =>
      all.value.some((o: any) => {
        const g = String(o.group || '');
        return g.startsWith('在线') || g.startsWith('内置');
      }));
    const filterable = computed(() => all.value.length >= MENU_FILTER_MIN);
    const filtered = computed(() => {
      const base = hasScopeTabs.value && activeTab.value
        ? all.value.filter((o: any) => String(o.group || '').startsWith(activeTab.value))
        : all.value;
      const q = String(query.value || '').trim().toLowerCase();
      if (!q) return base;
      return base.filter((o) =>
        o.label.toLowerCase().includes(q) || String(o.value).toLowerCase().includes(q));
    });

    /** 分组标题占的额外高度：相邻同组只画一行，所以数的是"换了组"的次数而不是条数 */
    const headerH = (list: Array<{ group?: string }>) => {
      let n = 0; let last = ''
      for (const o of list) { const g = o.group || ''; if (g && g !== last) n++; last = g }
      return n * MENU_GROUP_H
    }

    function placeMenu() {
      const root = rootRef.value;
      if (!root || typeof window === 'undefined') return;
      menuStyle.value = menuAnchorStyle(
        root.getBoundingClientRect(), filtered.value.length,
        undefined, (filterable.value ? MENU_SEARCH_H : 0) + headerH(filtered.value));
    }

    function toggle(e) {
      // 阻止冒泡, 防止 vue-flow 把点击当作节点拖拽起点
      e.stopPropagation();
      if (props.disabled) return;
      open.value = !open.value;
      if (open.value) {
        // 展开那一刻通知宿主去更新名单（助手档案卡那颗要在人伸手找模型时去拉一次 providers，
        // 原来那是原生件的 `@focus` —— 换成自绘件就没有"聚焦原生控件"这一事了，得自己报一声）
        emit('open');
        query.value = '';
        cursor.value = Math.max(0, all.value.findIndex((o) => isSelected(o.value)));
        nextTick(placeMenu); // 位置按展开那一刻的视口矩形算（节点可能刚被拖动/缩放）
      }
    }

    /** 这一项现在选中没有（多选档比的是数组里的字符串形状，值可能来自导入图 = 数字/字符串混着写） */
    function isSelected(value) {
      if (!props.multiple) return String(value) === String(props.modelValue);
      const list = Array.isArray(props.modelValue) ? props.modelValue : [];
      return list.some((v) => String(v) === String(value));
    }

    function pickValue(value, e) {
      e.stopPropagation();
      // 交回的是**值**那一格：字符串选项时 value 就是原串（画布那些 widget 的契约一字未动）
      if (props.multiple) {
        const list = Array.isArray(props.modelValue) ? props.modelValue.map((v) => String(v)) : [];
        const at = list.indexOf(String(value));
        if (at >= 0) list.splice(at, 1);
        else list.push(String(value));
        emit('update:modelValue', list);
        return; // 多选不关菜单：点了就收起，挑三项就得开三次
      }
      emit('update:modelValue', value);
      open.value = false;
      query.value = '';
    }

    function onQuery(v) {
      query.value = v;
      cursor.value = 0;
      nextTick(placeMenu); // 条数变了 → 高度与上翻判定要跟着重算
    }

    /**
     * ↑/↓ 挪光标、Enter 选中、Esc 关闭 —— 参照物把这三条绑在它自己那枚搜索输入上
     * （`contextMenuFilter.ts:88-120`），不是绑在面板上：焦点在输入里才收得到键。
     * ⚠ 这里**不 preventDefault Tab**：画布的键盘导航要把 Tab 交回宿主。
     */
    function onSearchKeydown(e) {
      const n = filtered.value.length;
      if (e.key === 'Escape') { open.value = false; e.stopPropagation(); return; }
      if (!n) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        cursor.value = (cursor.value + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        const it = filtered.value[cursor.value];
        if (it) pickValue(it.value, e);
      }
    }

    // 文档级 click (capture 阶段) 关闭菜单:
    function onDocClick(e) {
      if (!open.value) return;
      const t = e.target;
      // 菜单已 Teleport 出 rootRef 子树 —— 不一起放行就是「点选项先被关掉、什么也没选上」
      if (rootRef.value && rootRef.value.contains(t)) return;
      if (menuRef.value && menuRef.value.contains(t)) return;
      open.value = false;
    }
    document.addEventListener('click', onDocClick, true);
    onBeforeUnmount(() => document.removeEventListener('click', onDocClick, true));

    // Esc 关闭
    function onKey(e) {
      if (e.key === 'Escape' && open.value) {
        open.value = false;
        e.stopPropagation();
      }
    }
    document.addEventListener('keydown', onKey, true);
    onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true));

    return () => {
      const cur = props.modelValue;
      const hasValue = props.multiple ? Array.isArray(cur) && cur.length > 0 : (cur !== '' && cur !== null && cur !== undefined);
      const opts = all.value;
      const items = filtered.value;
      // 多选档屏上不读"当前那一项"，读"选了几项"：值那一长串塞进 trigger 会把格子撑爆，
      // 而 placeholder 会把它说成"没选过"（那是假话）。
      const chosen = props.multiple && Array.isArray(cur) ? cur.map((v) => String(v)) : [];
      const shownText = props.multiple
        ? (chosen.length ? `已选 ${chosen.length} 项` : props.placeholder)
        : null;
      // 屏上那一个字读的是**当前那一项的 label**；值不在名单里（导入的图写了个我们不供的档）
      // 就把值本身摆出来，不冒充 placeholder —— placeholder 会把它说成"没选过"。
      const shown = opts.find((o) => String(o.value) === String(cur));
      // 禁用态挂在**根**上：皮肤第 6 节那条 `.an-select.is-disabled` 吃的是根（与 an-toggle、
      // an-slider-block 同一形状）。从前只在 trigger 上，那条规则一辈子命不中 —— 灰态全靠宿主自己补，
      // 于是「有 DOM 没样式」那一族在这里第五次出现（屏上看着能点，点了没反应）。
      // trigger 那一枚照旧留着：subgraph-takeover 钉的是它，且 tabindex/点击判定也在那一层。
      return h('div', {
        class: ['an-select', { 'is-disabled': props.disabled }],
        ref: rootRef, 'data-value': hasValue ? (props.multiple ? chosen.join(',') : String(cur)) : '',
      }, [
        h('div', {
          class: ['an-select__trigger', { 'is-disabled': props.disabled, 'is-open': open.value }],
          id: props.id,
          tabindex: props.disabled ? -1 : 0,
          role: 'combobox',
          'aria-expanded': open.value,
          onMousedown: (e) => e.stopPropagation(),
          onClick: toggle,
        }, [
          h('span', { class: 'an-select__value' }, shownText ?? (shown ? shown.label : (hasValue ? String(cur) : props.placeholder))),
          h('svg', {
            class: 'an-select__chevron',
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 2,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          }, [h('path', { d: 'M6 9l6 6 6-6' })]),
        ]),
        open.value && !props.disabled
          ? h(Teleport, { to: 'body' }, [
              h('div', {
                class: 'an-select__menu alpha-select-pop',
                ref: menuRef,
                // 定位与宽度由 menuAnchorStyle 交回（fixed + 视口坐标）；形状仍吃皮肤里 3b) 那一段
                style: menuStyle.value,
                onMousedown: (e) => e.stopPropagation(),
              }, selectMenuChildren({
                host: 'an-select',
                tabs: hasScopeTabs.value
                  ? {
                      items: scopeTabsOf(all.value),
                      active: activeTab.value,
                      onTab: (k) => { activeTab.value = k; cursor.value = 0; nextTick(placeMenu); },
                    }
                  : undefined,
                filterable: filterable.value,
                query: query.value,
                onQuery,
                onKeydown: onSearchKeydown,
                placeholder: props.searchPlaceholder,
                // 值不是给人读的那一串时，屏上要读得出档位名（也是测试与键盘用户读的那一格）
                items: items.map((o) => ({
                  key: String(o.value),
                  label: o.label,
                  hint: o.hint,
                  group: o.group,
                  active: isSelected(o.value),
                  cursor: items.indexOf(o) === cursor.value,
                })),
                onPick: (key, e) => {
                  const hit = items.find((o) => String(o.value) === key);
                  if (hit) pickValue(hit.value, e);
                },
                emptyText: '(无匹配项)',
              })),
            ])
          : null,
      ]);
    };
  },
});

// ─── AnSlider: 实色块滑块 ────────────────────────────────────────────────

