// ui/controls/color4-picker.ts — 取色块（RGBA）AnColor4
// 值 = `#RRGGBBAA` 8 位十六进制字符串（RGB 取色器 + 透明度 0..1 两件）；空/坏值回落 fallback。
import { defineComponent, h } from 'vue'

export interface Rgba { r: number; g: number; b: number; a: number }

const hex2 = (n: number): string => {
  const v = Math.max(0, Math.min(255, Math.round(Number(n) || 0)))
  return v.toString(16).padStart(2, '0')
}

/** 规范化成 `#rrggbbaa`；坏值用 fallback，fallback 也坏用 #000000ff */
export function normalizeColor4(value: unknown, fallback = '#000000ff'): string {
  const pick = (raw: unknown): string | null => {
    const s = String(raw ?? '').trim().toLowerCase()
    if (/^#[0-9a-f]{8}$/.test(s)) return s
    if (/^#[0-9a-f]{6}$/.test(s)) return s + 'ff'
    if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] + 'ff'
    return null
  }
  return pick(value) || pick(fallback) || '#000000ff'
}

export function parseColor4(value: unknown, fallback = '#000000ff'): Rgba {
  const s = normalizeColor4(value, fallback)
  return {
    r: parseInt(s.slice(1, 3), 16),
    g: parseInt(s.slice(3, 5), 16),
    b: parseInt(s.slice(5, 7), 16),
    a: parseInt(s.slice(7, 9), 16) / 255,
  }
}

export function formatColor4(c: Rgba): string {
  const a = Number.isFinite(Number(c?.a)) ? Math.max(0, Math.min(1, Number(c.a))) : 1
  return `#${hex2(c?.r)}${hex2(c?.g)}${hex2(c?.b)}${hex2(a * 255)}`
}

export const AnColor4 = defineComponent({
  name: 'AnColor4',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false },
    fallback: { type: String, default: '#000000ff' },
    label: { type: String, default: '' },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    return () => {
      const cur = parseColor4(props.modelValue, props.fallback)
      const rgb = `#${hex2(cur.r)}${hex2(cur.g)}${hex2(cur.b)}`
      const alpha = Math.round(cur.a * 100) / 100
      return h('div', { class: ['alpha-widget', 'alpha-widget--color4', 'nodrag'], 'aria-label': props.label || 'RGBA 颜色' }, [
        h('input', {
          class: 'alpha-color4-rgb',
          type: 'color',
          value: rgb,
          disabled: props.disabled,
          onMousedown: (e: Event) => e.stopPropagation(),
          onPointerdown: (e: Event) => e.stopPropagation(),
          onInput: (e: Event) => {
            const next = parseColor4((e.target as HTMLInputElement).value)
            emit('update:modelValue', formatColor4({ r: next.r, g: next.g, b: next.b, a: cur.a }))
          },
        }),
        h('input', {
          class: 'alpha-color4-alpha',
          type: 'number',
          min: 0,
          max: 1,
          step: 0.01,
          value: String(alpha),
          disabled: props.disabled,
          'aria-label': '透明度 0-1',
          onMousedown: (e: Event) => e.stopPropagation(),
          onPointerdown: (e: Event) => e.stopPropagation(),
          onInput: (e: Event) => {
            const raw = Number((e.target as HTMLInputElement).value)
            const a = Number.isFinite(raw) ? Math.max(0, Math.min(1, raw)) : cur.a
            emit('update:modelValue', formatColor4({ ...cur, a }))
          },
        }),
      ])
    }
  },
})
