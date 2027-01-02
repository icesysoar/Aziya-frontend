// ui/controls/ramp.ts — 渐变（ramp）AnRamp · Houdini Parameter Editor 的 ramp 控件对齐（票 10E）
// 值 = 壳契约串：Houdini RGB ramp 同款扁平浮点串 `n,pos,r,g,b,...`
// （n=锚点数；pos/r/g/b 全在 0..1；与 color4 的「值是自足字符串」同一族约定）。
// 仓内当前零消费方 —— 能力补齐：分派/传参/皮肤全走注册表，宿主只要写 widget_type:'ramp'。
// 形状 = 一条渐变条 + 锚点把手：点条加点（取线性插值色）、拖把手移位、双删锚点（≥2 守门）。
import { defineComponent, h, ref } from 'vue'

export interface RampStop { pos: number; r: number; g: number; b: number }

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0)
/** 四位小数收尾（消 0.1+0.2 类尾数），往返稳定 */
const f4 = (n: number) => Number(clamp01(n).toFixed(4))
const c255 = (v: number) => Math.round(clamp01(v) * 255)
const pct = (v: number) => String(Number((clamp01(v) * 100).toFixed(2)))

/** 缺省 ramp：黑→白（Houdini 新建 ramp 的默认两锚点同款） */
export const DEFAULT_RAMP = '2,0,0,0,0,1,1,1,1'

/** 契约串 → 锚点表（按位置升序、值钳 0..1）；坏串给 null —— 不猜不救，调用方回落缺省 */
export function parseRamp(value: unknown): RampStop[] | null {
  const parts = String(value ?? '').trim().split(/[,\s]+/).filter(Boolean)
  if (!parts.length) return null
  const nums = parts.map(Number)
  if (nums.some((n) => !Number.isFinite(n))) return null
  const count = nums[0]
  if (!Number.isInteger(count) || count < 2) return null
  if (nums.length - 1 !== count * 4) return null
  const stops: RampStop[] = []
  for (let i = 0; i < count; i++) {
    stops.push({
      pos: clamp01(nums[1 + i * 4]),
      r: clamp01(nums[2 + i * 4]),
      g: clamp01(nums[3 + i * 4]),
      b: clamp01(nums[4 + i * 4]),
    })
  }
  stops.sort((a, b) => a.pos - b.pos)
  return stops
}

/** 锚点表 → 契约串（count + 每锚 4 数，全部四位小数收尾） */
export function formatRamp(stops: readonly RampStop[]): string {
  const list = [...stops].sort((a, b) => a.pos - b.pos)
  return [list.length, ...list.flatMap((s) => [f4(s.pos), f4(s.r), f4(s.g), f4(s.b)])].join(',')
}

/** 位置 p 的线性插值色（Houdini ramp 缺省 Basis=linear 同口径）；坏 ramp 给 null */
export function rampColorAt(stops: readonly RampStop[] | null, p: number): [number, number, number] | null {
  if (!stops || !stops.length) return null
  const pos = clamp01(p)
  const first = stops[0]
  const last = stops[stops.length - 1]
  if (pos <= first.pos) return [first.r, first.g, first.b]
  if (pos >= last.pos) return [last.r, last.g, last.b]
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]
    const b = stops[i + 1]
    if (pos >= a.pos && pos <= b.pos) {
      const span = b.pos - a.pos
      const t = span > 0 ? (pos - a.pos) / span : 1
      return [a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t]
    }
  }
  return [last.r, last.g, last.b]
}

/** 锚点表 → CSS linear-gradient（线性插值交给渐变本身，锚点百分比落位） */
export function rampCss(stops: readonly RampStop[] | null): string {
  if (!stops || !stops.length) return 'none'
  return `linear-gradient(to right, ${
    stops.map((s) => `rgb(${c255(s.r)},${c255(s.g)},${c255(s.b)}) ${pct(s.pos)}%`).join(', ')
  })`
}

export const AnRamp = defineComponent({
  name: 'AnRamp',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    label: { type: String, default: '' },
  },
  emits: ['update:modelValue', 'change'],
  setup(props, { emit }) {
    const stripEl = ref<HTMLElement | null>(null)
    /** 每次从契约串现读（单一真源仍是 modelValue，组件内不缓存第二份） */
    const stops = () => parseRamp(props.modelValue) || parseRamp(DEFAULT_RAMP)!
    const commit = (list: readonly RampStop[]) => {
      const s = formatRamp(list)
      emit('update:modelValue', s)
      emit('change', s)
    }
    /** 指针 → 0..1 位置；条不可量（jsdom/隐藏态宽 0）时给 null，调用方哑手 */
    const posOf = (clientX: number): number | null => {
      const rect = stripEl.value?.getBoundingClientRect()
      if (!rect || !(rect.width > 0)) return null
      return clamp01((clientX - rect.left) / rect.width)
    }
    /** 点条加点：落点取线性插值色（Houdini ramp 编辑器同语义）；离现有锚点 <2% 视为点锚点，不重复加 */
    const addStop = (e: MouseEvent) => {
      if (props.disabled) return
      const pos = posOf(e.clientX)
      if (pos === null) return
      const list = stops()
      if (list.some((s) => Math.abs(s.pos - pos) < 0.02)) return
      const rgb = rampColorAt(list, pos) || [0, 0, 0]
      commit([...list, { pos, r: rgb[0], g: rgb[1], b: rgb[2] }])
    }
    /** 拖锚点移位：mousedown 起手 → window mousemove 跟手 → mouseup 收（AnNumberStepper 同款形状）。
     *  拖动期间持本地真值 list —— 每次 emit 后 props 会变、重读会产生新对象，身份跟丢就拖错锚。 */
    const startDrag = (index: number, e: MouseEvent) => {
      if (props.disabled || e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      let list = stops()
      const target = list[index]
      if (!target) return
      const onMove = (ev: MouseEvent) => {
        const pos = posOf(ev.clientX)
        if (pos === null) return
        list = list.map((s) => (s === target ? { ...target, pos } : s)).sort((a, b) => a.pos - b.pos)
        emit('update:modelValue', formatRamp(list))
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        commit(list)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    }
    /** 双击删锚点：少于 2 锚点不构成 ramp，守门拒删（Houdini 同规） */
    const removeStop = (index: number) => {
      if (props.disabled) return
      const list = stops()
      if (list.length <= 2) return
      commit(list.filter((_, i) => i !== index))
    }
    /** 键盘微调：←/→ 移 2%（无鼠标路径的兜底） */
    const nudge = (index: number, e: KeyboardEvent) => {
      if (props.disabled) return
      const step = e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      const list = stops()
      const target = list[index]
      if (!target) return
      commit(list.map((s) => (s === target ? { ...s, pos: clamp01(s.pos + step) } : s)))
    }
    const cssColor = (s: RampStop) => `rgb(${c255(s.r)},${c255(s.g)},${c255(s.b)})`
    return () => {
      const list = stops()
      return h('div', {
        class: ['alpha-widget', 'an-ramp', props.disabled ? 'an-ramp--disabled' : '', 'nodrag'],
        'aria-label': props.label || '渐变',
        onMousedown: (e: Event) => e.stopPropagation(),
        onPointerdown: (e: Event) => e.stopPropagation(),
      }, [
        h('div', {
          class: 'an-ramp__strip',
          ref: stripEl,
          style: { background: rampCss(list) },
          title: '点击加锚点；拖锚点改位置；双击锚点删除；←/→ 微调',
          onClick: addStop as unknown as EventListener,
        }, list.map((s, i) => h('button', {
          class: 'an-ramp__stop',
          type: 'button',
          key: `${i}:${s.pos}`,
          style: { left: `${pct(s.pos)}%`, background: cssColor(s) },
          disabled: props.disabled,
          tabindex: props.disabled ? -1 : 0,
          'aria-label': `渐变锚点 ${pct(s.pos)}%`,
          onMousedown: (e: MouseEvent) => startDrag(i, e),
          onDblclick: () => removeStop(i),
          onKeydown: (e: KeyboardEvent) => nudge(i, e),
          onClick: (e: Event) => e.stopPropagation(),
        }))),
      ])
    }
  },
})
