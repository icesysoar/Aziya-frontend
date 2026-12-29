// @vitest-environment jsdom
/**
 * 输入栏固定槽位网格（ui-ComposerSlotGrid.vue）：
 * - 固定 6 槽（col1..col6）全部渲染，空槽带稳定 data-* 标记
 * - palette 控件拖入空格落格；一格一控件、白名单校验、重复控件拒绝
 * - 空格处理：清空 / 拖回未分配区 / 清空后可再次落格
 * - 已占槽语义固定：palette -> 已占槽 = 替换（旧控件回未分配区）；槽 -> 槽 = 交换
 * - 变更 emit update:modelValue + change 均为 normalizeComposerLayout 归一化结果
 */
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import {
  COMPOSER_CONTROL_IDS,
  COMPOSER_SLOT_IDS,
  normalizeComposerLayout,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import ComposerSlotGrid from './ui-ComposerSlotGrid.vue'

function fullGrid(controls: Record<string, string> = {}) {
  return {
    slots: COMPOSER_SLOT_IDS.map((id) => (
      controls[id] ? { id, control: controls[id] } : { id }
    )),
  }
}

function mountGrid(props: Record<string, unknown> = {}) {
  return mount(ComposerSlotGrid, { props: { layout: null, ...props } })
}

type GridWrapper = ReturnType<typeof mountGrid>

function lastModel(wrapper: GridWrapper): any {
  const events = wrapper.emitted('update:modelValue') as unknown[][] | undefined
  if (!events || !events.length) return undefined
  const last = events[events.length - 1]
  return last ? last[0] : undefined
}

function lastChange(wrapper: GridWrapper): any {
  const events = wrapper.emitted('change') as unknown[][] | undefined
  if (!events || !events.length) return undefined
  const last = events[events.length - 1]
  return last ? last[0] : undefined
}

function slotIds(wrapper: GridWrapper): string[] {
  return wrapper.findAll('[data-composer-slot]').map((el) => el.attributes('data-composer-slot') || '')
}

function slotControl(wrapper: GridWrapper, slotId: string): string | null {
  const el = wrapper.find(`[data-composer-slot="${slotId}"] [data-composer-slot-control]`)
  return el.exists() ? (el.attributes('data-composer-slot-control') || '') : null
}

function paletteIds(wrapper: GridWrapper): string[] {
  return wrapper.findAll('[data-composer-control]').map((el) => el.attributes('data-composer-control') || '')
}

function makeDataTransfer() {
  const store = new Map<string, string>()
  return {
    store,
    effectAllowed: '',
    setData(type: string, value: string) {
      store.set(type, value)
    },
    getData(type: string) {
      return store.get(type) ?? ''
    },
  }
}

function fireDrag(el: Element, type: string, dt?: unknown) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  if (dt) Object.defineProperty(event, 'dataTransfer', { value: dt, configurable: true })
  el.dispatchEvent(event)
}

function dragPayload(control: string, fromSlot?: string) {
  return {
    getData: (type: string) => {
      if (type === 'application/x-composer-control' || type === 'text/plain') return control
      if (type === 'application/x-composer-slot') return fromSlot ?? ''
      return ''
    },
  }
}

async function dropPaletteControl(wrapper: GridWrapper, control: string, slotId: string) {
  const chip = wrapper.find(`[data-composer-control="${control}"]`)
  expect(chip.exists(), `palette 应有 ${control}`).toBe(true)
  const dt = makeDataTransfer()
  fireDrag(chip.element, 'dragstart', dt)
  fireDrag(wrapper.find(`[data-composer-slot="${slotId}"]`).element, 'drop', dt)
  await nextTick()
}

async function dropRaw(wrapper: GridWrapper, slotId: string, dt: unknown) {
  fireDrag(wrapper.find(`[data-composer-slot="${slotId}"]`).element, 'drop', dt)
  await nextTick()
}

async function dragSlotTo(wrapper: GridWrapper, fromSlot: string, toSelector: string) {
  const source = wrapper.find(`[data-composer-slot="${fromSlot}"] [data-composer-slot-control]`)
  expect(source.exists(), `${fromSlot} 应有可拖拽控件`).toBe(true)
  const dt = makeDataTransfer()
  fireDrag(source.element, 'dragstart', dt)
  fireDrag(wrapper.find(toSelector).element, 'drop', dt)
  await nextTick()
}

describe('ComposerSlotGrid 渲染', () => {
  it('1. 空布局也固定渲染 6 槽 col1..col6，全部标空槽，palette 提供全部白名单控件', () => {
    const wrapper = mountGrid()
    expect(wrapper.find('[data-composer-slot-grid]').exists()).toBe(true)
    expect(wrapper.find('[data-composer-slot-grid]').attributes('data-composer-slot-count')).toBe('6')
    expect(slotIds(wrapper)).toEqual([...COMPOSER_SLOT_IDS])
    for (const id of COMPOSER_SLOT_IDS) {
      const slot = wrapper.find(`[data-composer-slot="${id}"]`)
      expect(slot.attributes('data-composer-slot-empty')).toBe('true')
      expect(slot.find(`[data-composer-slot-empty-marker="${id}"]`).exists()).toBe(true)
      expect(slotControl(wrapper, id)).toBeNull()
    }
    expect(paletteIds(wrapper)).toEqual([...COMPOSER_CONTROL_IDS])
    wrapper.unmount()
  })

  it('2. 原始 layout 与已归一化 layout 均可挂载，按 col 顺序渲染控件与空槽', () => {
    const raw = {
      slots: [
        { id: 'col4', control: 'model' },
        { id: 'col1', control: 'plus' },
        { id: 'col1', control: 'send' },
        { id: 'col2', control: 'model' },
        { id: 'col3', control: 'bad' },
      ],
    }
    const normalized = normalizeComposerLayout(raw)
    for (const layout of [raw, normalized]) {
      const wrapper = mountGrid({ layout })
      expect(slotIds(wrapper)).toEqual(['col1', 'col2', 'col3', 'col4', 'col5', 'col6'])
      expect(slotControl(wrapper, 'col1')).toBe('plus')
      expect(slotControl(wrapper, 'col4')).toBe('model')
      for (const id of ['col2', 'col3', 'col5', 'col6']) {
        expect(slotControl(wrapper, id)).toBeNull()
        expect(wrapper.find(`[data-composer-slot="${id}"]`).attributes('data-composer-slot-empty')).toBe('true')
        expect(wrapper.find(`[data-composer-slot-empty-marker="${id}"]`).exists()).toBe(true)
      }
      expect(wrapper.find('[data-composer-slot="col1"]').attributes('data-composer-slot-empty')).toBe('false')
      expect(wrapper.find('[data-composer-slot="col1"] [data-composer-slot-control]').attributes('data-composer-slot-control-in')).toBe('col1')
      expect(paletteIds(wrapper)).toEqual(['autoApprove', 'agent', 'microphone', 'send'])
      wrapper.unmount()
    }
  })

  it('3. 控件/标签 props：默认中文标签可覆盖，controls 子集白名单化', () => {
    const wrapper = mountGrid({ controls: ['plus', 'send', 'footer', 'evil'], labels: { send: '发送消息' } })
    expect(paletteIds(wrapper)).toEqual(['plus', 'send'])
    expect(wrapper.find('[data-composer-control="plus"]').text()).toContain('更多')
    expect(wrapper.find('[data-composer-control="send"]').text()).toBe('发送消息')
    wrapper.unmount()

    const custom = mountGrid({ controls: [{ id: 'agent', label: '智能体' }] })
    expect(paletteIds(custom)).toEqual(['agent'])
    expect(custom.find('[data-composer-control="agent"]').text()).toBe('智能体')
    custom.unmount()
  })
})

describe('ComposerSlotGrid 拖入落格', () => {
  it('4. 拖入合法控件到空槽落格：palette 移除、空槽标记消失、emit 归一化结果', async () => {
    const wrapper = mountGrid()
    await dropPaletteControl(wrapper, 'plus', 'col1')
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(wrapper.find('[data-composer-slot="col1"]').attributes('data-composer-slot-empty')).toBe('false')
    expect(wrapper.find('[data-composer-slot="col1"] [data-composer-slot-control]').text()).toContain('更多')
    expect(wrapper.find('[data-composer-slot-empty-marker="col1"]').exists()).toBe(false)
    expect(paletteIds(wrapper)).toEqual(['autoApprove', 'agent', 'model', 'microphone', 'send'])
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'plus' }))
    expect(lastModel(wrapper)).toEqual(normalizeComposerLayout({ slots: [{ id: 'col1', control: 'plus' }] }))
    expect(lastChange(wrapper)).toEqual(lastModel(wrapper))
    wrapper.unmount()
  })

  it('5. 连续拖入多个控件到空格：每格一个，emit 始终为固定 6 槽归一化结果', async () => {
    const wrapper = mountGrid()
    await dropPaletteControl(wrapper, 'plus', 'col1')
    await dropPaletteControl(wrapper, 'agent', 'col3')
    await dropPaletteControl(wrapper, 'send', 'col6')
    await dropPaletteControl(wrapper, 'model', 'col4')
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(slotControl(wrapper, 'col3')).toBe('agent')
    expect(slotControl(wrapper, 'col4')).toBe('model')
    expect(slotControl(wrapper, 'col6')).toBe('send')
    expect(slotControl(wrapper, 'col2')).toBeNull()
    expect(slotControl(wrapper, 'col5')).toBeNull()
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'plus', col3: 'agent', col4: 'model', col6: 'send' }))
    expect(lastModel(wrapper).slots).toHaveLength(COMPOSER_SLOT_IDS.length)
    expect(paletteIds(wrapper)).toEqual(['autoApprove', 'microphone'])
    wrapper.unmount()
  })

  it('6. 非法控件拒绝：白名单外控件不落格、不 emit、给出拒绝反馈', async () => {
    const wrapper = mountGrid()
    await dropRaw(wrapper, 'col2', dragPayload('footer'))
    expect(slotControl(wrapper, 'col2')).toBeNull()
    expect(wrapper.find('[data-composer-slot="col2"]').attributes('data-composer-slot-empty')).toBe('true')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.emitted('change')).toBeUndefined()
    expect(wrapper.find('[data-composer-slot-feedback]').exists()).toBe(true)
    expect(wrapper.find('[data-composer-slot-feedback]').text()).toContain('非法')

    await dropRaw(wrapper, 'col3', dragPayload('__proto__'))
    expect(slotControl(wrapper, 'col3')).toBeNull()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })

  it('7. 重复控件拒绝：已在槽中的控件再拖入其它槽不落格、不改已占槽、不 emit', async () => {
    const wrapper = mountGrid({ layout: { slots: [{ id: 'col1', control: 'plus' }] } })
    expect(paletteIds(wrapper)).not.toContain('plus')
    await dropRaw(wrapper, 'col2', dragPayload('plus'))
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(slotControl(wrapper, 'col2')).toBeNull()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[data-composer-slot-feedback]').text()).toContain('重复')

    // 伪造来源槽位但来源槽并无该控件：同样拒绝
    await dropRaw(wrapper, 'col5', dragPayload('plus', 'col3'))
    expect(slotControl(wrapper, 'col5')).toBeNull()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('ComposerSlotGrid 空格处理', () => {
  it('8. 清空按钮：清空后该槽标空、控件回 palette；清空最后一个控件 emit null', async () => {
    const wrapper = mountGrid({
      layout: { slots: [{ id: 'col1', control: 'plus' }, { id: 'col6', control: 'send' }] },
    })
    await wrapper.find('[data-composer-slot-clear="col1"]').trigger('click')
    expect(slotControl(wrapper, 'col1')).toBeNull()
    expect(wrapper.find('[data-composer-slot="col1"]').attributes('data-composer-slot-empty')).toBe('true')
    expect(wrapper.find('[data-composer-slot-empty-marker="col1"]').exists()).toBe(true)
    expect(slotControl(wrapper, 'col6')).toBe('send')
    expect(paletteIds(wrapper)).toContain('plus')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col6: 'send' }))

    await wrapper.find('[data-composer-slot-clear="col6"]').trigger('click')
    expect(slotControl(wrapper, 'col6')).toBeNull()
    expect(paletteIds(wrapper)).toEqual([...COMPOSER_CONTROL_IDS])
    expect(lastModel(wrapper)).toBeNull()
    expect(lastChange(wrapper)).toBeNull()
    wrapper.unmount()
  })

  it('9. 清空后的空槽可再次接受落格', async () => {
    const wrapper = mountGrid({ layout: { slots: [{ id: 'col1', control: 'plus' }] } })
    await wrapper.find('[data-composer-slot-clear="col1"]').trigger('click')
    expect(slotControl(wrapper, 'col1')).toBeNull()
    await dropPaletteControl(wrapper, 'plus', 'col1')
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'plus' }))
    wrapper.unmount()
  })

  it('10. 拖回未分配区：从槽拖到 palette 清空该槽并放回控件', async () => {
    const wrapper = mountGrid({
      layout: { slots: [{ id: 'col2', control: 'agent' }, { id: 'col5', control: 'send' }] },
    })
    await dragSlotTo(wrapper, 'col2', '[data-composer-slot-palette]')
    expect(slotControl(wrapper, 'col2')).toBeNull()
    expect(wrapper.find('[data-composer-slot="col2"]').attributes('data-composer-slot-empty')).toBe('true')
    expect(slotControl(wrapper, 'col5')).toBe('send')
    expect(paletteIds(wrapper)).toContain('agent')
    expect(paletteIds(wrapper)).not.toContain('send')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col5: 'send' }))
    wrapper.unmount()
  })
})

describe('ComposerSlotGrid 已占槽语义', () => {
  it('11. palette 拖到已占槽 = 替换：新控件入槽，旧控件回未分配区', async () => {
    const wrapper = mountGrid({ layout: { slots: [{ id: 'col1', control: 'plus' }] } })
    await dropPaletteControl(wrapper, 'send', 'col1')
    expect(slotControl(wrapper, 'col1')).toBe('send')
    expect(paletteIds(wrapper)).toContain('plus')
    expect(paletteIds(wrapper)).not.toContain('send')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'send' }))
    wrapper.unmount()
  })

  it('12. 槽到槽：目标已占则交换，目标空槽则移动', async () => {
    const wrapper = mountGrid({
      layout: {
        slots: [
          { id: 'col1', control: 'plus' },
          { id: 'col2', control: 'agent' },
          { id: 'col3', control: 'send' },
        ],
      },
    })
    await dragSlotTo(wrapper, 'col1', '[data-composer-slot="col2"]')
    expect(slotControl(wrapper, 'col1')).toBe('agent')
    expect(slotControl(wrapper, 'col2')).toBe('plus')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'agent', col2: 'plus', col3: 'send' }))

    await dragSlotTo(wrapper, 'col3', '[data-composer-slot="col5"]')
    expect(slotControl(wrapper, 'col3')).toBeNull()
    expect(slotControl(wrapper, 'col5')).toBe('send')
    expect(lastModel(wrapper)).toEqual(fullGrid({ col1: 'agent', col2: 'plus', col5: 'send' }))
    wrapper.unmount()
  })

  it('13. 同槽拖回自身 = 无变更不 emit', async () => {
    const wrapper = mountGrid({ layout: { slots: [{ id: 'col1', control: 'plus' }] } })
    await dragSlotTo(wrapper, 'col1', '[data-composer-slot="col1"]')
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })

  it('14. 外部 props.layout 更新同步 DOM；自身上抛回声不重复 emit', async () => {
    const wrapper = mountGrid({ layout: { slots: [{ id: 'col1', control: 'plus' }] } })
    await wrapper.setProps({ layout: { slots: [{ id: 'col6', control: 'send' }] } })
    expect(slotControl(wrapper, 'col1')).toBeNull()
    expect(slotControl(wrapper, 'col6')).toBe('send')

    await wrapper.setProps({ layout: null })
    expect(slotControl(wrapper, 'col6')).toBeNull()
    expect(paletteIds(wrapper)).toEqual([...COMPOSER_CONTROL_IDS])

    await dropPaletteControl(wrapper, 'plus', 'col1')
    const emitted = lastModel(wrapper)
    expect(emitted).toEqual(fullGrid({ col1: 'plus' }))
    await wrapper.setProps({ layout: emitted })
    expect(slotControl(wrapper, 'col1')).toBe('plus')
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
    wrapper.unmount()
  })
})
