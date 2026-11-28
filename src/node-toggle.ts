// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// ui/controls/toggle.ts — 开关 AnToggle（从 widgets.ts 搬来，一字未改）
import { defineComponent, h, computed, onBeforeUnmount } from 'vue'
export const AnToggle = defineComponent({
  name: 'AnToggle',
  props: {
    modelValue: { type: [String, Boolean], default: 'false' },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const checked = computed(() => props.modelValue === 'true' || props.modelValue === true);

    function toggle(e) {
      e.stopPropagation();
      if (props.disabled) return;
      emit('update:modelValue', !checked.value ? 'true' : 'false');
    }

    return () => h('div', {
      class: ['an-toggle', { 'is-on': checked.value, 'is-disabled': props.disabled }],
      role: 'switch',
      'aria-checked': checked.value,
      tabindex: props.disabled ? -1 : 0,
      onMousedown: (e) => e.stopPropagation(),
      onClick: toggle,
      onKeydown: (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(e); }
      },
    }, [
      h('div', { class: 'an-toggle__track' }, [
        h('div', { class: 'an-toggle__thumb' }),
      ]),
    ]);
  },
});

