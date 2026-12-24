// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { RUNTIME_BADGE_MAP, badgeForRuntime, clearNodeRuntime, setNodeRuntime } from './core-execution-status.ts'

function mountTile(id = 'a') {
  return mount(defineComponent({
    name: 'BadgeProbe',
    render: () => renderNodeTile(id, null, { id, data: {}, selected: false }),
  }))
}

const STATUSES = ['idle', 'cooking', 'done', 'error', 'aborted', 'frozen', 'cached', 'stale']

describe('状态到图标与提示文案的映射表', () => {
  it('八种状态每种都有图标，且图标互不重复', () => {
    const icons = STATUSES.map((s) => RUNTIME_BADGE_MAP[s]?.icon)
    expect(icons.every(Boolean)).toBe(true)
    expect(new Set(icons).size).toBe(STATUSES.length)
  })

  it('每种提示都是具体原因，不是「错误」「状态」这类废话，且互不重复', () => {
    const titles = STATUSES.map((s) => RUNTIME_BADGE_MAP[s]?.title || '')
    for (const t of titles) {
      expect(t.length).toBeGreaterThan(6)
      expect(t).not.toMatch(/^状态[:：]?/)
      expect(t).not.toBe('错误')
      expect(t).not.toBe('状态')
    }
    expect(new Set(titles).size).toBe(STATUSES.length)
  })

  it('badgeForRuntime 对出错状态给出具体文案与危险标记', () => {
    const badge = badgeForRuntime({ status: 'error', cookCount: 1, revision: 1, cached: false })
    expect(badge).not.toBeNull()
    expect(badge!.icon).toBe('err')
    expect(badge!.title).toContain('出错了')
    expect(badge!.danger).toBe(true)
  })

  it('done 多次求值仍保留 #N 计数，文案来自映射表', () => {
    const badge = badgeForRuntime({ status: 'done', cookCount: 3, revision: 3, cached: false })
    expect(badge!.icon).toBe('#3')
    expect(badge!.title).toContain('算好了')
  })
})

describe('八种状态逐一渲染', () => {
  beforeEach(() => clearNodeRuntime('a'))

  function badgeOf(status: string, cookCount = 1, cached = false) {
    setNodeRuntime('a', { status, cookCount, revision: 1, cached })
    return mountTile().find('.alpha-node__runtime-badge')
  }

  it('idle 未算', () => {
    const b = badgeOf('idle')
    expect(b.text()).toBe('idle')
    expect(b.attributes('title')).toContain('还没运行过')
  })

  it('cooking 在算', () => {
    const b = badgeOf('cooking')
    expect(b.text()).toBe('run')
    expect(b.attributes('title')).toContain('正在计算')
  })

  it('done 算好', () => {
    const b = badgeOf('done')
    expect(b.text()).toBe('done')
    expect(b.attributes('title')).toContain('算好了')
  })

  it('error 出错（Houdini 牌左缘红色三角感叹号，不再用文字牌/红点）', () => {
    setNodeRuntime('a', { status: 'error', cookCount: 1, revision: 1, cached: false })
    const w = mountTile()
    expect(w.find('.alpha-node__runtime-badge').exists()).toBe(false)
    const mark = w.find('.alpha-node__tile-error')
    expect(mark.exists()).toBe(true)
    expect(mark.find('.an-error-tri').exists()).toBe(true)
    expect(mark.attributes('title')).toContain('出错')
    expect(w.find('.alpha-node__tile-badge').exists()).toBe(false)
  })

  it('aborted 被用户停', () => {
    const b = badgeOf('aborted')
    expect(b.text()).toBe('stop')
    expect(b.attributes('title')).toContain('被你停下了')
  })

  it('frozen 冻结', () => {
    const b = badgeOf('frozen')
    expect(b.text()).toBe('frozen')
    expect(b.attributes('title')).toContain('冻结了')
  })

  it('cached 命中缓存', () => {
    const b = badgeOf('cached', 1, true)
    expect(b.text()).toBe('cached')
    expect(b.attributes('title')).toContain('命中缓存')
  })

  it('stale 待重算', () => {
    const b = badgeOf('stale', 0)
    expect(b.text()).toBe('待算')
    expect(b.attributes('title')).toContain('待重算')
  })

  it('一颗节点同一时刻只画一枚错误标记，不叠加（error 只留左侧三角那一枚）', () => {
    setNodeRuntime('a', { status: 'error', cookCount: 3, revision: 1, cached: true })
    const w = mountTile()
    expect(w.findAll('.alpha-node__runtime-badge').length).toBe(0)
    expect(w.findAll('.alpha-node__tile-badge').length).toBe(0)
    expect(w.findAll('.alpha-node__tile-error').length).toBe(1)
  })

  it('出错节点靠 Houdini 红色三角表达，不再加旧红描边，原图标芯片被替换', () => {
    setNodeRuntime('a', { status: 'error', cookCount: 1, revision: 1, cached: false })
    const w = mountTile()
    expect(w.find('.alpha-node__tile').attributes('data-runtime-danger')).toBeUndefined()
    expect(w.find('.alpha-node__tile-error').exists()).toBe(true)
    expect(w.find('.an-chip').exists()).toBe(false)
  })
})
