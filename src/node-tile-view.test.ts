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

  it('renders err for an error runtime state', () => {
    setNodeRuntime('a', { status: 'error', cookCount: 1, revision: 1, cached: false })
    const wrapper = mountTile('a', {})
    const badge = wrapper.find('.alpha-node__runtime-badge')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('err')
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

  it('does not render a badge for a plain first cook', () => {
    setNodeRuntime('a', { status: 'done', cookCount: 1, revision: 1, cached: false })
    const wrapper = mountTile('a', {})
    expect(wrapper.find('.alpha-node__runtime-badge').exists()).toBe(false)
  })
})
