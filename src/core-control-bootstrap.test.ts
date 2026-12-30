// 控件面板引导模块单测：注册串联 + 幂等 + 快照只读。
import { describe, expect, it } from 'vitest'
import { bootstrapControlPanels, getControlPanels } from './core-control-bootstrap'
import { getControlType, listControlTypes, __resetControlTypesForTest } from './core-control-registry'
import { listAppearancePages } from './core-appearance-registry'

describe('core-control-bootstrap', () => {
  it('未引导时 getControlPanels 为空、目标控件未注册', () => {
    __resetControlTypesForTest()
    expect(getControlPanels()).toEqual([])
    expect(getControlType('dsh.task-title')).toBeNull()
    expect(getControlType('demo.title')).toBeNull()
  })

  it('引导后 dsh 与 demo 控件均已注册', () => {
    __resetControlTypesForTest()
    const { panels } = bootstrapControlPanels()
    expect(panels).toHaveLength(2)
    expect(getControlType('dsh.task-title')).not.toBeNull()
    expect(getControlType('demo.title')).not.toBeNull()
  })

  it('重复调用幂等：控件总数与描述符不变，无重复注册', () => {
    __resetControlTypesForTest()
    bootstrapControlPanels()
    const countAfterFirst = listControlTypes().length
    const firstPanels = getControlPanels()
    const second = bootstrapControlPanels()
    expect(listControlTypes().length).toBe(countAfterFirst)
    expect(second.panels).toEqual(firstPanels)
    expect(getControlPanels()).toEqual(firstPanels) // 同一份快照内容（新数组、深比较相等）
  })

  it('getControlPanels 返回两个描述符且形状正确', () => {
    __resetControlTypesForTest()
    bootstrapControlPanels()
    const panels = getControlPanels()
    expect(panels).toHaveLength(2)
    expect(panels.map((p) => p.pageId).sort()).toEqual(['demo-panel', 'dsh-composer'])
    for (const p of panels) {
      expect(typeof p.label).toBe('string')
      expect(p.label.length).toBeGreaterThan(0)
      expect(Array.isArray(p.controls)).toBe(true)
      expect(p.controls.length).toBeGreaterThan(0)
    }
    const dsh = panels.find((p) => p.pageId === 'dsh-composer')!
    const demo = panels.find((p) => p.pageId === 'demo-panel')!
    expect(dsh.controls.some((c) => c.id === 'dsh.task-title')).toBe(true)
    expect(demo.controls.some((c) => c.id === 'demo.title')).toBe(true)
  })

  it('引导同步登记外观页面（幂等）', () => {
    __resetControlTypesForTest()
    bootstrapControlPanels()
    bootstrapControlPanels()
    const pages = listAppearancePages().map((p) => p.pageId)
    expect(pages).toContain('dsh-composer')
    expect(pages).toContain('demo-panel')
  })

  it('快照只读：改动返回值不污染内部状态', () => {
    __resetControlTypesForTest()
    bootstrapControlPanels()
    const snapshot = getControlPanels()
    snapshot.push({ pageId: 'evil', label: 'x', controls: [] })
    expect(getControlPanels()).toHaveLength(2)
  })
})