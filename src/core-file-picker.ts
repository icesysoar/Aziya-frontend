// ui/controls/file-picker.ts — 文件选择 AnFile（：画布那格 file widget 收进注册表）
// 值 = 选中文件的**名字**（不是路径）：widgetValues 是一袋字符串，执行器按名字找文件。
import { defineComponent, h } from 'vue'
export const AnFile = defineComponent({
  name: 'AnFile',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => h('div', { class: 'alpha-widget alpha-widget--file' }, [
      h('input', {
        type: 'file',
        disabled: props.disabled,
        onChange: (e: Event) => {
          const f = (e.target as HTMLInputElement).files?.[0]
          if (f) emit('update:modelValue', f.name)
        },
      }),
      props.modelValue ? h('span', { class: 'alpha-file-name' }, props.modelValue) : null,
    ])
  },
})
