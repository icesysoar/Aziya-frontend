// ui/controls/directory-picker.ts — 目录选择 AnDirectory
// 值 = 选中的绝对路径；系统框走 window.electron.pickDirectory（主进程 dialog:pick-directory）。
// 纯浏览器 / 无桌面壳 ⇒ 按钮点了不写值（不造假路径）。
import { defineComponent, h } from 'vue'

export const AnDirectory = defineComponent({
  name: 'AnDirectory',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    title: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const pick = async () => {
      if (props.disabled) return
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { pickDirectory?: (p?: { title?: string }) => Promise<string | null> } }).electron : undefined
      if (!electron?.pickDirectory) return
      try {
        const dir = await electron.pickDirectory({ title: props.title || undefined })
        if (typeof dir === 'string' && dir) emit('update:modelValue', dir)
      } catch { /* 取消/失败不写值 */ }
    }
    return () => h('div', { class: ['alpha-widget', 'alpha-widget--directory'] }, [
      h('button', {
        class: 'azb__btn azb__btn--mini azb__btn--filled alpha-directory-pick',
        type: 'button',
        disabled: props.disabled,
        onMousedown: (e: Event) => e.stopPropagation(),
        onPointerdown: (e: Event) => e.stopPropagation(),
        onClick: (e: Event) => { e.stopPropagation(); void pick() },
      }, '选择目录'),
      props.modelValue
        ? h('span', { class: 'alpha-directory-name', title: props.modelValue }, String(props.modelValue))
        : null,
    ])
  },
})
