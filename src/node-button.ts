// ui/controls/button.ts — 按钮参数 AnButton
// 不存值（纯动作参数）；点击发 click({action})，画布侧据此广播 aziya:node-widget-button。
import { defineComponent, h } from 'vue'

export const AnButton = defineComponent({
  name: 'AnButton',
  props: {
    label: { type: String, default: '按钮' },
    disabled: { type: Boolean, default: false },
    action: { type: String, default: '' },
    modelValue: { type: null, default: '' },
  },
  emits: ['click'],
  setup(props, { emit }) {
    return () => h('button', {
      class: ['azb__btn', 'azb__btn--mini', 'azb__btn--filled', 'alpha-widget--button', 'nodrag'],
      type: 'button',
      disabled: props.disabled,
      onMousedown: (e: Event) => e.stopPropagation(),
      onPointerdown: (e: Event) => e.stopPropagation(),
      onClick: (e: Event) => {
        e.stopPropagation()
        if (props.disabled) return
        emit('click', { action: props.action || '' })
      },
    }, props.label)
  },
})
