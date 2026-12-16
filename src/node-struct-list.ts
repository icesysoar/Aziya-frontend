// @ts-nocheck
// ui/controls/struct-list.ts — 结构化列表 AnStructList（Agent 通用参数槽位 D1/B3）
// 每行是一条结构化记录（MCP 连接器 = {command,args,env,timeout}、自定义模型通道 = {providerId,baseUrl,…}）；
// 字段由宿主用 `fields:[{key,label,kind,options?}]` 声明，控件本体仍从注册表取（controlOf），
// 本文件只负责「行的增删 + 列的排布」，不重画任何控件、不自定义颜色/尺寸（全取壳 token + 皮肤类）。
import { defineComponent, h } from 'vue'
import { controlOf, controlProps } from './core-registry.ts'
import { planForKind } from './core-registry.ts'

/** 列值归一：读进来一律是「对象数组」，脏数据不炸屏 */
function rowsOf(value: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(value)) return value.filter((r) => r && typeof r === 'object') as Array<Record<string, unknown>>
  return []
}

export const AnStructList = defineComponent({
  name: 'AnStructList',
  props: {
    modelValue: { type: Array, default: () => [] },
    fields: { type: Array, default: () => [] },
    disabled: { type: Boolean, default: false },
  },
  emits: ['update:modelValue'],
  setup(props, { emit }) {
    function commit(rows: Array<Record<string, unknown>>) {
      emit('update:modelValue', rows.map((r) => ({ ...r })))
    }
    function setCell(index: number, key: string, v: unknown) {
      const rows = rowsOf(props.modelValue).map((r) => ({ ...r }))
      if (!rows[index]) return
      rows[index] = { ...rows[index], [key]: v }
      commit(rows)
    }
    function addRow() {
      if (props.disabled) return
      const blank: Record<string, unknown> = {}
      for (const f of props.fields as Array<{ key: string; kind?: string }>) {
        blank[f.key] = f.kind === 'toggle' ? 'false' : (f.kind === 'multi-select' ? [] : '')
      }
      commit([...rowsOf(props.modelValue), blank])
    }
    function delRow(index: number) {
      if (props.disabled) return
      commit(rowsOf(props.modelValue).filter((_, i) => i !== index))
    }

    /** 单格：仍走注册表拿控件，本件不自造 input/select，外观随壳 */
    function cell(field: { key: string; label?: string; kind?: string; options?: unknown[] }, row: Record<string, unknown>, index: number) {
      const kind = String(field.kind || 'text')
      const plan = planForKind(kind, { options: field.options || [] })
      if (!plan) return null
      const propsForCell = controlProps(plan, { value: row[field.key] ?? '' })
      return h(controlOf(plan.type), {
        ...propsForCell,
        'onUpdate:modelValue': (v: unknown) => setCell(index, field.key, v),
      })
    }

    return () => {
      const fields = props.fields as Array<{ key: string; label?: string; kind?: string; options?: unknown[] }>
      const rows = rowsOf(props.modelValue)
      return h('div', {
        class: ['an-struct-list', { 'is-disabled': props.disabled }],
        'data-an-struct-list': '',
        onMousedown: (e: Event) => e.stopPropagation(),
        onPointerdown: (e: Event) => e.stopPropagation(),
      }, [
        h('div', { class: 'an-struct-list__head' },
          fields.map((f) => h('span', { class: 'an-struct-list__th', key: `h-${f.key}` }, f.label || f.key))),
        h('div', { class: 'an-struct-list__body' },
          rows.map((row, i) => h('div', { class: 'an-struct-list__row', key: `r-${i}` }, [
            ...fields.map((f) => h('div', { class: 'an-struct-list__cell', key: f.key }, [cell(f, row, i)])),
            h('button', {
              // 壳标准按钮族（mini/icon）在前，私有类只做识别钩子、不再自带颜色尺寸
              class: 'azb__btn azb__btn--mini azb__btn--icon an-struct-list__del',
              type: 'button',
              disabled: props.disabled,
              title: '删除这一行',
              onClick: () => delRow(i),
            }, '×'),
          ]))),
        h('button', {
          class: 'azb__btn azb__btn--mini an-struct-list__add',
          type: 'button',
          disabled: props.disabled,
          onClick: addRow,
        }, '+ 添加一行'),
      ])
    }
  },
})
