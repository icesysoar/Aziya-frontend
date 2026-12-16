// ui/controls/file-picker.ts — 文件选择 AnFile（：画布那格 file widget 收进注册表）
// 值 = 选中文件的**名字**（不是路径）：widgetValues 是一袋字符串，执行器按名字找文件。
import { defineComponent, h, ref } from 'vue'
export const AnFile = defineComponent({
  name: 'AnFile',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const input = ref<HTMLInputElement | null>(null)
    return () => h('div', { class: 'alpha-widget alpha-widget--file' }, [
      // 原生 input 只做文件落点（隐藏），外观交给壳标准按钮族；
      // 这样每个 file 槽位的「选择文件」长得跟别处按钮一样，不再由浏览器画。
      h('input', {
        ref: input,
        class: 'alpha-file-input',
        type: 'file',
        disabled: props.disabled,
        onChange: (e: Event) => {
          const f = (e.target as HTMLInputElement).files?.[0]
          if (f) emit('update:modelValue', f.name)
        },
      }),
      h('button', {
        class: 'azb__btn azb__btn--mini azb__btn--filled alpha-file-pick',
        type: 'button',
        disabled: props.disabled,
        onClick: () => input.value?.click(),
      }, '选择文件'),
      props.modelValue ? h('span', { class: 'alpha-file-name' }, props.modelValue) : null,
    ])
  },
})
