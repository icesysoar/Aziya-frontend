// ui/controls/text-input.ts — 单行文本框 AnTextInput（：补进注册表，画布/属性栏/各板同一件）
// `datalist` 非空 = 可自由输入 + 候选提示（原 meta.allow_custom 那一档）。
import { defineComponent, h } from 'vue'
let seq = 0

export const AnTextInput = defineComponent({
  name: 'AnTextInput',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: { type: Boolean, default: false },
    placeholder: { type: String, default: '' },
    datalist: { type: Array, default: () => [] },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const listId = props.datalist.length ? `an-text-${++seq}` : ''
    return () => {
      const input = h('input', {
        class: ['alpha-widget', 'alpha-widget--text', 'nodrag'],
        type: 'text',
        value: props.modelValue == null ? '' : String(props.modelValue),
        placeholder: props.placeholder,
        disabled: props.disabled,
        list: listId || undefined,
        onMousedown: (e) => e.stopPropagation(),
        onPointerdown: (e) => e.stopPropagation(),
        onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
      })
      if (!listId) return input
      return h('div', { class: 'alpha-widget--combo-custom' }, [
        input,
        h('datalist', { id: listId }, props.datalist.map((o) => h('option', { value: String(o) }))),
      ])
    }
  },
})
