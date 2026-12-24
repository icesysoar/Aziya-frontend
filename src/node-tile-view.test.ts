// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { clearNodeRuntime, setNodeRuntime } from './core-execution-status.ts'

function mountTile(id: string, data: Record<string, unknown> = {}) {
  return mount(defineComponent({
    name: 'TileProbe',
    render: () => renderNodeTile(id, null, { id, data, selected: false }),
  }))
}

beforeEach(() => {
  clearNodeRuntime('a')
})

describe('node tile runtime badge', () => {
  it('does not render a runtime badge when there is no runtime state', () => {
    const wrapper = mountTile('a', {})
    expect(wrapper.find('.alpha-node__runtime-badge').exists()).toBe(false)
  })

  it('renders cached when the node was served from the cook cache', () => {
    setNodeRuntime('a', { status: 'cached', cookCount: 1, revision: 1, cached: true })
    const wrapper = mountTile('a', {})
    const badge = wrapper.find('.alpha-node__runtime-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('cached')
  })

  it('error runtime 走 Houdini 牌左缘红色三角感叹号，不再画 err 文字牌/红描边', () => {
    setNodeRuntime('a', { status: 'error', cookCount: 1, revision: 1, cached: false })
    const wrapper = mountTile('a', {})
    expect(wrapper.find('.alpha-node__runtime-badge').exists()).toBe(false)
    expect(wrapper.find('.alpha-node__tile').attributes('data-runtime-danger')).toBeUndefined()
    const mark = wrapper.find('.alpha-node__tile-error')
    expect(mark.exists()).toBe(true)
    expect(mark.find('.an-error-tri').exists()).toBe(true)
    expect(mark.attributes('title')).toContain('出错')
    // 原中间图标不动；红三角是独立的一枚大徽标，不替换也不占用图标位
    expect(wrapper.find('.an-chip').exists()).toBe(true)
    expect(wrapper.find('.alpha-node__tile-face .an-chip').exists()).toBe(true)
    expect(wrapper.find('.alpha-node__tile-face .alpha-node__tile-error').exists()).toBe(false)
  })

  it('renders run for a cooking runtime state', () => {
    setNodeRuntime('a', { status: 'cooking', cookCount: 1, revision: 1, cached: false })
    const wrapper = mountTile('a', {})
    const badge = wrapper.find('.alpha-node__runtime-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('run')
  })

  it('renders #N when done after multiple cooks', () => {
    setNodeRuntime('a', { status: 'done', cookCount: 2, revision: 2, cached: false })
    const wrapper = mountTile('a', {})
    const badge = wrapper.find('.alpha-node__runtime-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('#2')
  })

  it('renders done badge for a plain first cook (票 03：七态各有图标，no silent state)', () => {
    setNodeRuntime('a', { status: 'done', cookCount: 1, revision: 1, cached: false })
    const wrapper = mountTile('a', {})
    expect(wrapper.find('.alpha-node__runtime-badge').text()).toBe('done')
  })

  it('renders 待算 with a plain-words reason for a stale runtime state', () => {
    setNodeRuntime('a', { status: 'stale', cookCount: 0, revision: 0, cached: false })
    const wrapper = mountTile('a', {})
    const badge = wrapper.find('.alpha-node__runtime-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('待算')
    expect(badge.attributes('title')).toContain('待重算')
  })
})
