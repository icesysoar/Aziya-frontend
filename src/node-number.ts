// @ts-nocheck
// ui/controls/number.ts — 数值步进器 AnNumberStepper（从 widgets.ts 搬来，一字未改）
// 解剖逐层照 ComfyUI Nodes 2.0：ScrubableNumberInput.vue + WidgetInputNumberInput.vue
// （容器 → background 填充 → − → 中间格(输入 + swipe 覆盖层) → +）。
// 每一处"照抄/刻意不照抄"的理由写在它自己那条注释上，别只看代码就改。
import { defineComponent, h, ref, computed } from 'vue'
export const AnNumberStepper = defineComponent({
  name: 'AnNumberStepper',
  props: {
    modelValue: { type: [String, Number], default: 0 },
    min: { type: Number, default: undefined },
    max: { type: Number, default: undefined },
    step: { type: Number, default: 1 },
    // 票10C：精度覆盖（小数位数；缺省=按 step 推位的现口径）与软范围（只约束拖拽，手输可超）
    precision: { type: Number, default: undefined },
    softMin: { type: Number, default: undefined },
    softMax: { type: Number, default: undefined },
    label: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    nodeColor: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const hasRange = props.min !== undefined && props.max !== undefined && props.min !== props.max
    const clamp = (v) => (hasRange ? Math.max(props.min, Math.min(props.max, v)) : v)
    const rootEl = ref(null)
    /**
     * 按 step 的**小数位数**定精度，而不是靠 `round((v-min)/step)*step+min` 那一套。
     *
     * ⚠ 为什么不能用 AnSlider 那个算式（用户 2026-10-06 23:47 实拍「按了直接归零」）：
     *   那套是「从 min 起按 step 铺格子」，**只在 min ≈ 0 时成立**。
     *   ComfyUI 原版 `PrimitiveFloat` 的 min 是 `-sys.maxsize` = -9.22e18，
     *   于是 `2.1 - (-9.22e18)` = 9223372036854776000 —— 双精度尾数被吃光，
     *   `×0.1 + min` 再回到 **0**。实测：按 + 从 2 出发得到 0（期望 2.1）。
     *   ⇒ 边界只是「夹住用」的量，**不能参与步进算式**。
     *
     * 正确做法：步进就是 `v ± step`，然后按 step 的小数位 `toFixed` 收尾（消掉
     * 0.1+0.2=0.30000000000000004 那类尾数）。夹边界只做一次、在最后。
     */
    const decimalsOf = (s) => (s >= 1 ? 0 : Math.min(12, Math.max(0, Math.ceil(-Math.log10(s)))))
    // 票10C：precision 显式覆盖时以它为准（0 是合法值，不能走 ||）
    const decimals = (s) => (props.precision !== undefined && props.precision !== null ? props.precision : decimalsOf(s))
    // 票10C：软范围 = 只给拖拽用的「建议边界」（Houdini soft range 口径）；
    // 手输/键盘/加减钮都不经过它，所以 clamp 那一行（硬边界）一个字不动。
    const hasSoftRange = props.softMin !== undefined && props.softMax !== undefined && props.softMin !== props.softMax
    const clampSoft = (v) => (hasSoftRange ? Math.max(props.softMin, Math.min(props.softMax, v)) : v)
    const quantize = (v) => {
      const s = Number(props.step) || 1
      const r = Number(v.toFixed(decimals(s)))
      return Number.isFinite(r) ? clamp(r) : clamp(v)
    }
    const current = () => {
      const n = Number(props.modelValue)
      return Number.isFinite(n) ? n : (hasRange ? props.min : 0)
    }
    const bump = (dir) => {
      if (props.disabled) return
      const s = Number(props.step) || 1
      const next = quantize(current() + dir * s)
      // 值没动（已在边界）就不发事件，免得父层白跑一次渲染
      if (next === current()) return
      emit('update:modelValue', String(next))
      emit('change', String(next))
    }
    /**
     * ③ 拖动改值（ComfyUI 原版手感）：**每 1 像素 = 1 个 step**，按住 `Shift` 变 0.1×（精调）。
     *
     * 为什么不做成「按整个 [min,max] 区间线性映射」（AnSlider 那一档）：
     *   PrimitiveFloat 的区间是 ±9.22e18 —— 线性映射的话拖 1 像素等于几千个 step，
     *   根本没法用。**按 step/像素**是唯一在「极宽区间」与「窄区间」下都成立的换算
     *   （step 小的节点拖得细、step 大的节点拖得快），也是 ComfyUI 的做法。
     *
     * ⚠ 两条容易踩的：
     *   ① 拖动必须在值框之外起手 —— 否则会把「选中文本」当成拖动（用户 00:04 明确要能直接输入）。
     *      判据：`e.target === 值框` 就不启动拖动。
     *   ② `onMousedown` 要 `preventDefault` 兼 `stopPropagation`：前者压掉浏览器的
     *      文本选择与拖拽镜像，后者不让画布把这一手当成拖节点（那条路走的是 `pointerdown`）。
     */
    const dragState = { active: false, startX: 0, startValue: 0, moved: false, acc: 0, lastValue: undefined }
    /** 编辑态（参照物 `textEdit`）：非编辑时那层 swipe 盖着输入框 ⇒ 按下就是拖；
     *  一次没拖动的抬起才进编辑，编辑期间 swipe 层让开（CSS 里 `is-editing` 那一档） */
    const textEdit = ref(false)
    const inputEl = ref(null)
    const onTrackMouseDown = (e) => {
      if (props.disabled || e.button !== 0) return
      // 值框上起手 = 选文本/进输入，不当拖动
      if (e.target && e.target.classList && e.target.classList.contains('an-number-step__value')) return
      dragState.active = true
      dragState.startX = e.clientX
      dragState.startValue = current()
      dragState.moved = false
      dragState.acc = 0
      e.preventDefault()
      e.stopPropagation()
      const onMove = (ev) => {
        if (!dragState.active) return
        const dx = ev.clientX - dragState.startX
        if (!dragState.moved && Math.abs(dx) < 2) return // 抖动阈值：2px 内当点击
        dragState.moved = true
        /**
         * 2026-10-21 用户裁定（「参考 ComfyUI nodes2.0…既能用加减又能用滑块」）：
         * **有边界的数值**按指针的绝对位置取值（滑块语义，色块跟着手走）；
         * 没有边界的仍走下面的「每 10px 一步」—— 无区间可映射，线性换算无从谈起。
         * 这一支不许参与步进算式（`quantize` 里仍只用 v ± step，min 只做夹取）。
         */
        if (hasRange && rootEl.value) {
          const rect = rootEl.value.getBoundingClientRect()
          const ratio = rect.width > 0 ? (ev.clientX - rect.left) / rect.width : 0
          const span = Number(props.max) - Number(props.min)
          const next = quantize(Number(props.min) + Math.max(0, Math.min(1, ratio)) * span)
          dragState.lastValue = next
          if (next !== current()) emit('update:modelValue', String(next))
          ev.preventDefault()
          return
        }
        const s = Number(props.step) || 1
        // **每 10 像素 = 1 步**（逐字照参照物 `ScrubableNumberInput.vue:139-144` 那个
        // 于是 step=1 的整数档拖 30 像素就跳 30，手感比参照物快十倍 —— 用户说的"体验不一样"
        // 指的就是这个，不是颜色。按住 Shift 仍走 0.1× 精调（参照物没有这一档，是我们加的，
        // 保留是因为大范围 INT 没有它就没法细调；这一层差异在下面点名）。
        const steps = Math.trunc((dx - dragState.acc) / 10)
        if (steps === 0) return
        dragState.acc += steps * 10
        const scale = ev.shiftKey ? 0.1 : 1
        // 票10C：无硬区间可映射时走步进拖拽，这一条路径才吃软范围钳制
        const next = clampSoft(quantize(dragState.startValue + steps * s * scale))
        dragState.lastValue = next
        if (next !== current()) emit('update:modelValue', String(next))
        ev.preventDefault()
      }
      const onUp = () => {
        dragState.active = false
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        if (dragState.moved && dragState.lastValue !== undefined) {
          emit('change', String(dragState.lastValue))
          dragState.lastValue = undefined
        }
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
    /** 显示值：按 step 推小数位（step=0.01 → 两位；step=1 → 整数）；precision 显式覆盖时以覆盖为准 */
    const display = () => {
      const s = Number(props.step) || 1
      return current().toFixed(decimals(s))
    }
    const onInput = (e) => {
      const n = Number(e.target.value)
      if (Number.isFinite(n)) emit('update:modelValue', String(quantize(n)))
    }
    /**
     * 值背后那条填充的位置（0..100）—— 有边界就画。
     * 参照物 `WidgetInputNumberInput.vue:131-144` 还有一条 `(max−min)/step >= 100 ⇒ 不画`；
     * 2026-10-21 用户裁定去掉（「别人都有颜色，我们全变成了加减」）：LLM 参数大多是
     * 0..200 / 0.1..24 / 1..256 这种百档量程，按参照物那条正好**全部**被藏掉 ——
     * 他看到的「没有滑块的加减」就是这一条造成的。填充只是"走到哪"的读数，不是刻度尺。
     */
    const sliderPct = () => {
      if (props.min === undefined || props.max === undefined) return 0
      const span = Number(props.max) - Number(props.min)
      if (!(span > 0) || !Number.isFinite(span)) return 0
      const ratio = (current() - Number(props.min)) / span
      return Math.max(0, Math.min(1, ratio)) * 100
    }
    /**
     * 加减号**画**成 SVG（lucide 的 minus / plus），不再打文字减号与加号。
     * 参照物用字体图标 pi-minus / pi-plus（ScrubableNumberInput.vue:18/62），那两条笔画由图标
     * 保证等长、等粗、在方形里居中；我们不吃那个字体，而同一枚 UI 文字字体里加号与减号的
     * 字身宽度和基线本来就不一样 ⇒ 两颗钮读起来一高一低。
     * 24 viewBox、stroke 2、圆头，一横（加号再一竖）—— 两边几何严格相同。
     */
    const glyph = (sign) => h('svg', {
      class: 'an-number-step__glyph',
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'aria-hidden': 'true',
    }, sign === 1
      ? [h('path', { d: 'M12 5v14' }), h('path', { d: 'M5 12h14' })]
      : [h('path', { d: 'M5 12h14' })])

    const btn = (sign, title) => h('button', {
      class: 'an-number-step__btn',
      type: 'button',
      title,
      // 参照物同一条 :aria-label —— 字形换成图之后可访问名必须另有出处，
      // 不能再靠按钮里那两个字当名字（换成 SVG 就没有文字了）。
      'aria-label': title,
      // 参照物：到边界就 disabled（`canDecrement = v > min`、`canIncrement = v < max`），
      disabled: props.disabled || (sign < 0 ? !(current() > Number(props.min ?? -Infinity)) : !(current() < Number(props.max ?? Infinity))),
      tabindex: -1,                      // 参照物同一条：键盘路径走输入框，不落在加减钮上
      onMousedown: (e) => e.stopPropagation(),
      onClick: (e) => { e.stopPropagation(); bump(sign) },
    }, [glyph(sign)])
    return () => h('div', {
      ref: rootEl,
      class: ['an-number-step', props.disabled ? 'is-disabled' : '', dragState.active ? 'is-dragging' : '', textEdit.value ? 'is-editing' : ''],
      style: props.nodeColor ? { '--an-number-accent': props.nodeColor } : {},
      // 根这一层只拦冒泡（画布会把一次 mousedown 当成拖节点起点），**不再**在根上起拖动 ——
      // 拖动改到下面那层 swipe 上，与参照物一致（`ScrubableNumberInput.vue:39-45` 的 swipeElement）。
      // 拖不动 + 画布跟着节点跑，`comfyui-nodes-mirror` ②g 那条锁当场抓到。
      onMousedown: (e) => e.stopPropagation(),
    }, [
      // 填充层挂在**根节点**上、盖住整条（连 −/+ 底下），不是只画中间那一段
      // —— 参照物 `ScrubableNumberInput.vue:6` 那个 `<slot name="background">` 就挂在容器第一层，
      // `WidgetInputNumberInput.vue:169-178` 填的是 `absolute size-full` + 内层 `width:sliderWidth%`。
      h('div', { class: 'an-number-step__bg', 'aria-hidden': 'true' }, [
        h('div', { class: 'an-number-step__fill', style: { width: sliderPct() + '%' } }),
        hasRange ? h('div', { class: 'an-number-step__cap', style: { left: sliderPct() + '%' } }) : null,
      ]),
      btn(-1, '\u51cf 1 \u6b65'),
      h('div', { class: 'an-number-step__cell' }, [
        // 标题内嵌（2026-12-09 用户令，样式参照 ComfyUI n_jobs 那档）：标签画在胶囊内左端，
        // 数值右对齐到加号前——省掉外部标签行，整条更紧凑；label 为空就不渲染（兼容未传宿主）
        props.label ? h('span', { class: 'an-number-step__label' }, props.label) : null,
        h('input', {
          class: 'an-number-step__value',
          ref: inputEl,
          type: 'text',
          inputmode: 'decimal',
          value: display(),
          disabled: props.disabled,
          role: 'spinbutton',
          'aria-valuenow': current(),
          'aria-valuemin': props.min,
          'aria-valuemax': props.max,
          onInput,
          // 失焦就退出编辑态，把那层 swipe 盖回去（参照物 `handleBlur` 末尾 `textEdit=false`；
          // 少了这一条，点过一次之后这一格永远停在"能选字不能拖"的状态）
          onBlur: () => { textEdit.value = false; emit('change', String(current())) },
          // 参照物 `ScrubableNumberInput.vue:41-44`：↑↓ = ±1 步，PgUp/PgDn = ±10 步
          onKeydown: (e) => {
            e.stopPropagation()
            const s = Number(props.step) || 1
            const d = e.key === 'ArrowUp' ? s : e.key === 'ArrowDown' ? -s : e.key === 'PageUp' ? s * 10 : e.key === 'PageDown' ? -s * 10 : 0
            if (!d) return
            e.preventDefault()
            emit('update:modelValue', String(quantize(current() + d)))
          },
        }),
        // 那一层"拖动覆盖层"（参照物 `swipeElement`）：默认盖住输入框，所以**按下去是拖，不是选字**；
        // 一次没拖动的抬起才进编辑态（focus + 全选），编辑期间这层 `display:none` 让开。
        // 用户那一轮报的"按住拖会顺手把文字选中了"就是这一层没有导致的。
        h('div', {
          class: 'an-number-step__swipe',
          title: '按住左右拖 = 改值（每 10px 一步）；单击 = 输入',
          // 拖动起在这一层（不是根、也不是输入框）：所以"按住拖"永远不会顺手选中文字
          onMousedown: (e) => { e.stopPropagation(); onTrackMouseDown(e) },
          onPointerup: (e) => {
            if (dragState.moved) return
            textEdit.value = true
            const el = inputEl.value
            if (el) { el.focus(); el.select() }
          },
        }),
      ]),
      btn(1, '\u52a0 1 \u6b65'),
    ]);
  },
});

// ─── AnToggle: 开关 ──────────────────────────────────────────────────────

