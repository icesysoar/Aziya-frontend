// ui/controls/expression-input.ts — 表达式参数 AnExpression
// 值 = 表达式源串（如 "a * 2 + 1" / "ch('merge/count') + 1"）；求值只走 core-expr-eval 的受限词法+递归下降，
// 不 eval / 不 new Function，不允许访问 window/document/process 等宿主对象（见 core-expr-eval.ts evalParamExpression）。
import { defineComponent, h } from 'vue'

export const AnExpression = defineComponent({
  name: 'AnExpression',
  props: {
    modelValue: { type: [String, Number], default: '' },
    disabled: { type: Boolean, default: false },
    placeholder: { type: String, default: '= 表达式' },
    label: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('input', {
      class: ['alpha-widget', 'alpha-widget--expression', 'nodrag'],
      type: 'text',
      spellcheck: false,
      autocomplete: 'off',
      value: props.modelValue == null ? '' : String(props.modelValue),
      placeholder: props.placeholder || '= 表达式',
      disabled: props.disabled,
      'aria-label': props.label || '表达式',
      onMousedown: (e: Event) => e.stopPropagation(),
      onPointerdown: (e: Event) => e.stopPropagation(),
      onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value),
    })
  },
})
