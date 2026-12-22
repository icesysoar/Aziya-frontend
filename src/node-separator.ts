// ui/controls/separator.ts — 参数分组分隔线 AnSeparator（纯排版，无值）
import { defineComponent, h } from 'vue'

export const AnSeparator = defineComponent({
  name: 'AnSeparator',
  props: {
    label: { type: String, default: '' },
    modelValue: { type: null, default: '' },
    disabled: { type: Boolean, default: false },
  },
  setup(props) {
    return () => h('div', {
      class: 'alpha-widget--separator',
      role: 'separator',
      'aria-label': props.label || undefined,
    }, props.label ? [h('span', { class: 'alpha-widget--separator-text' }, props.label)] : [])
  },
})
