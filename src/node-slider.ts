// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
// ui/controls/slider.ts — 实色块滑块 AnSlider（从 widgets.ts 搬来，一字未改）
// ============================================================================
// ⚠ ComfyUI 家族板块**不再渲染这一型**（统一令：滑块退役成 number 那一型），
//    它仍被非蓝图节点用着，所以件留着、由 node-menu-unify 那条锁钉住"蓝图族不许 import 它"。
import { defineComponent, h, ref, computed, onBeforeUnmount } from 'vue'
export const AnSlider = defineComponent({
  name: 'AnSlider',
  props: {
    modelValue: { type: [String, Number], default: 0 },
    min: { type: Number, default: 0 },
    max: { type: Number, default: 100 },
    step: { type: Number, default: 1 },
    label: { type: String, default: 'value' },
    disabled: { type: Boolean, default: false },
    nodeColor: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    const trackRef = ref(null);
    const dragging = ref(false);

    const numValue = computed(() => {
      const v = Number(props.modelValue);
      return isNaN(v) ? props.min : v;
    });
    const pct = computed(() => {
      const range = props.max - props.min;
      if (range <= 0) return 0;
      const p = ((numValue.value - props.min) / range) * 100;
      return Math.max(0, Math.min(100, p));
    });
    const valStr = computed(() => {
      const v = numValue.value;
      return Number.isInteger(v) ? String(v) : v.toFixed(2);
    });

    function clamp(v) {
      const stepped = Math.round((v - props.min) / props.step) * props.step + props.min;
      const clamped = Math.max(props.min, Math.min(props.max, stepped));
      return Number(clamped.toFixed(6));
    }

    function valueFromClientX(clientX) {
      const el = trackRef.value;
      if (!el) return numValue.value;
      const rect = el.getBoundingClientRect();
      const ratio = (clientX - rect.left) / rect.width;
      const v = props.min + ratio * (props.max - props.min);
      return clamp(v);
    }

    function onPointerDown(e) {
      if (props.disabled) return;
      e.stopPropagation();
      e.preventDefault();
      dragging.value = true;
      const v = valueFromClientX(e.clientX);
      emit('update:modelValue', v);
      document.addEventListener('pointermove', onPointerMove);
      document.addEventListener('pointerup', onPointerUp);
    }
    function onPointerMove(e) {
      if (!dragging.value) return;
      const v = valueFromClientX(e.clientX);
      emit('update:modelValue', v);
    }
    function onPointerUp() {
      dragging.value = false;
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
    }
    onBeforeUnmount(() => {
      document.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerup', onPointerUp);
    });

    function onKey(e) {
      if (props.disabled) return;
      let delta = 0;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -props.step;
      else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = props.step;
      else if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); emit('update:modelValue', props.min); return; }
      else if (e.key === 'End') { e.preventDefault(); e.stopPropagation(); emit('update:modelValue', props.max); return; }
      else return;
      e.preventDefault();
      e.stopPropagation();
      emit('update:modelValue', clamp(numValue.value + delta));
    }

    return () => h('div', {
      class: ['an-slider-block', { 'is-low': pct.value < 20, 'is-disabled': props.disabled }],
      style: { '--slider-fill': props.nodeColor || 'var(--an-primary)' },
      ref: trackRef,
      tabindex: props.disabled ? -1 : 0,
      role: 'slider',
      'aria-valuemin': props.min,
      'aria-valuemax': props.max,
      'aria-valuenow': numValue.value,
      onMousedown: (e) => e.stopPropagation(),
      onPointerdown: onPointerDown,
      onKeydown: onKey,
    }, [
      h('div', { class: 'an-slider-block__fill', style: { width: pct.value + '%' } }),
      h('span', { class: 'an-slider-block__label' }, props.label),
      // 2026-10-02 用户实测：滑块只能拖、不能精确输数（大范围 INT 一像素跨几百）。
      // ComfyUI 同款组合：滑块 + 右侧可编辑数字框（双向同步，输入经 clamp 步进对齐）。
      h('input', {
        class: 'an-slider-block__value an-slider-block__numinput',
        type: 'number',
        min: props.min,
        max: props.max,
        step: props.step,
        value: valStr.value,
        title: '点击输入精确值（回车/失焦生效）',
        onMousedown: (e) => e.stopPropagation(),
        onPointerdown: (e) => e.stopPropagation(),
        onKeydown: (e) => e.stopPropagation(), // 数字框内方向键归原生输入，不再触发滑块步进
        onChange: (e) => {
          const el = e.target as HTMLInputElement;
          const n = Number(el.value);
          if (el.value.trim() !== '' && Number.isFinite(n)) emit('update:modelValue', clamp(n));
          else el.value = valStr.value; // 非法输入回滚当前值
        },
      }),
      h('div', { class: 'an-slider-block__thumb', style: { left: pct.value + '%' } }),
    ]);
  },
});

// ─── AnNumberStepper: 数值步进器（ComfyUI 原版形态：`− 5.0 +`）─────────────────
/**
 * AnNumberStepper — 数值步进器（ComfyUI 原版形态 `− 5.0 +`）：`−/+` 各走一个 step，中间值框可直接键入，
 * 任意位置按住左右拖按像素换算步数。为什么不是 AnSlider：滑块拖动、步进器按键，手感不同；且全局皮肤
 * 已关掉原生 spinner ⇒ 裸 input[type=number] 永远没有步进键，要步进器只能自己画。
 * 值的写法：步进 = v±step 后按 step 小数位 toFixed，夹边界只在最后做一次（不能 round((v-min)/step)*step+min，
 * 遇 min=-9.22e18 会把 2.1 变回 0）；min===max 视为无边界；输出字符串；decimals 只影响显示。
 */

