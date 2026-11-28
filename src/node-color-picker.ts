// ui/controls/color-picker.ts — 取色块 AnColor（：原 ui-59 散在右栏的那一格，收进注册表）
import { defineComponent, h } from 'vue'
export const AnColor = defineComponent({
  name: 'AnColor',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    /** 空值时那枚色块显示什么（宿主原值不同：画布 #2D9089，属性栏 #000000） */
    fallback: { type: String, default: '#000000' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      class: ['alpha-widget', 'alpha-widget--color', 'nodrag'],
      type: 'color',
      value: props.modelValue || props.fallback,
      disabled: props.disabled,
      onMousedown: (e) => e.stopPropagation(),
      onPointerdown: (e) => e.stopPropagation(),
      onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
    })
  },
})
