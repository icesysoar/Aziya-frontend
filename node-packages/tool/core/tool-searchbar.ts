// ui/controls/searchbar.ts — 搜索栏的**唯一实现**（用户 2026-10-21：「统一成『选模型』上面那种搜索样式，
// 其他地方的搜索栏也全部统一成那一种」）
// ============================================================================
// 形状 = 弹层里那枚搜索行的三件：放大镜前缀 + 输入 + 聚焦环，**再加一枚 × 清除**。
// 三条共用类（`alpha-select-pop__search` / `__search-icon` / `__search-input`）的形状
// 已经写在皮肤里（`alpha-node-widget-skin.css` 3b) 段），这一型不新造第二种长相 ——
// 本文件只补两件事：① 脱离弹层也能用（独立宿主的高度档 + 右侧给 × 留位）；② 那枚 × 清除。
// 为什么要成为注册表里的一型而不是一个 CSS 类：清点实测全仓 29 枚搜索/筛选输入挂了
// **12 种不同类名**，其中 15 枚承担同样职能却连类都没挂 —— 类名只能统一视觉，
// 统一不了"有没有图标、能不能一键清空、aria 叫什么"。本体只这一处，宿主只传值与占位串。
// 字形与 `select-menu.ts:29-41` 那枚放大镜是同一对 path（锁 `ui-search` 逐条比对，防两份漂）。
import { defineComponent, h } from 'vue'
/** 放大镜柄那一条与弹层那枚逐字相同（锁钉这条）；圆用 circle，抄参照物的字形 */
const SEARCH_HANDLE = 'm20 20-3.5-3.5'

function searchIcon(cls: string) {
  return h('svg', {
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
    h('path', { d: SEARCH_HANDLE }),
  ])
}

function closeIcon() {
  return h('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 2,
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
  }, [
    h('path', { d: 'M18 6 6 18' }),
    h('path', { d: 'M6 6l12 12' }),
  ])
}

export const AnSearch = defineComponent({
  name: 'AnSearch',
  props: {
    modelValue: { type: String, default: '' },
    placeholder: { type: String, default: '搜索…' },
    disabled: { type: Boolean, default: false },
    /** 空值时不画那枚 ×（画了就是颗点不动的按钮，本仓把"假开关"算缺陷） */
    clearable: { type: Boolean, default: true },
    /** 无障碍名。缺省退回占位串 —— 屏上没标签的搜索框也得有个可读名字 */
    ariaLabel: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const set = (v: string) => emit('update:modelValue', v)
    return () => h('div', { class: ['alpha-search', 'alpha-select-pop__search', { 'is-disabled': props.disabled }] }, [
      searchIcon('alpha-select-pop__search-icon'),
      h('input', {
        class: 'alpha-select-pop__search-input',
        // 刻意不用 type=search：Chromium 会自己再画一枚 ×，与这族并排就是两个清除钮
        type: 'text',
        value: props.modelValue || '',
        placeholder: props.placeholder,
        disabled: props.disabled,
        'aria-label': props.ariaLabel || props.placeholder,
        onInput: (e: Event) => set((e.target as HTMLInputElement).value),
      }),
      props.clearable && props.modelValue
        ? h('button', {
            class: 'alpha-search__clear',
            type: 'button',
            title: '清空',
            'aria-label': '清空搜索',
            onClick: () => set(''),
          }, [closeIcon()])
        : null,
    ])
  },
})
