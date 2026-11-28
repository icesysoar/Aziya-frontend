// ui/controls/text-area.ts — 多行可拉伸文本框 AnTextarea（）
// 尺寸/可拉伸/右下把手由 `.alpha-widget--textarea` 一处定义（alpha-node-widget-skin.css）。
import { defineComponent, h } from 'vue'
export const AnTextarea = defineComponent({
  name: 'AnTextarea',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: { type: Boolean, default: false },
    rows: { type: [Number, String], default: 3 },
    placeholder: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('textarea', {
      class: ['alpha-widget', 'alpha-widget--textarea', 'nodrag'],
      rows: props.rows,
      placeholder: props.placeholder,
      value: props.modelValue == null ? '' : String(props.modelValue),
      disabled: props.disabled,
      // 两条都必需：nodrag 给 vue-flow，掐 pointerdown 给 d3-drag（只掐 mousedown 仍会拖走节点）
      onMousedown: (e) => e.stopPropagation(),
      onPointerdown: (e) => e.stopPropagation(),
      onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLTextAreaElement).value),
    })
  },
})
