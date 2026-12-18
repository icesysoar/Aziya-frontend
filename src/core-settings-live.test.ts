// @vitest-environment jsdom
/**
 * core-settings-live.test.ts — 「设置改了当场不生效」回归锁。
 *
 * 病根（2026-12-18 真机复核）：SettingsModal 保存时派发 alpha-settings-saved，
 * 画布 node-canvas-panel 却在 setup 里只读一次 loadSettings()，此后各持一份副本、
 * 没有同步 ⇒ 改 Show Ring / 网格 / 滚轮行为后当前会话不生效，必须重开壳。
 *
 * 本锁两条：① 纯函数 refreshSettingsInto 把新载设置写回同一 holder（先旧后新可复现）；
 *          ② 源码断言画布确实订阅了设置保存总线并在回调里重读。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { refreshSettingsInto, subscribeSettingsSaved, SETTINGS_SAVED_EVENT } from './core-settings-live.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('设置即时生效（core-settings-live）', () => {
  it('事件名单点：总线常量与面板/水合派发用同一个串', () => {
    expect(SETTINGS_SAVED_EVENT).toBe('alpha-settings-saved')
  })

  it('refreshSettingsInto：把最新一次 load 结果写回同一 holder，先旧后新', () => {
    const holder = { value: { ringShow: 'always' } }
    let disk = { ringShow: 'never' }
    expect(refreshSettingsInto(holder, () => disk)).toEqual({ ringShow: 'never' })
    expect(holder.value.ringShow).toBe('never')
    disk = { ringShow: 'atOrBelow' }
    refreshSettingsInto(holder, () => disk)
    expect(holder.value.ringShow).toBe('atOrBelow')
  })

  it('refreshSettingsInto：load 抛错时 holder 保持旧值（不半途清空）', () => {
    const holder = { value: { ringShow: 'always' } }
    expect(() => refreshSettingsInto(holder, () => { throw new Error('disk fail') })).toThrow()
    expect(holder.value.ringShow).toBe('always')
  })

  it('subscribeSettingsSaved：每次总线事件都重读；退订后不再重读', () => {
    const bus = {
      _h: [] as Array<() => void>,
      addEventListener(type: string, h: () => void) { if (type === SETTINGS_SAVED_EVENT) this._h.push(h) },
      removeEventListener(type: string, h: () => void) { this._h = this._h.filter(x => x !== h) },
    }
    const holder = { value: { ringShow: 'always' } }
    let disk = { ringShow: 'never' }
    const unsub = subscribeSettingsSaved(holder, () => disk, bus as any)
    expect(holder.value.ringShow).toBe('always')
    bus._h.forEach(h => h())
    expect(holder.value.ringShow).toBe('never')
    disk = { ringShow: 'atOrBelow' }
    unsub()
    bus._h.forEach(h => h())
    expect(holder.value.ringShow).toBe('never') // 退订后已无 handler
  })

  it('画布接线：订阅设置保存总线，回调里重读 loadSettings', () => {
    const panel = src('node-canvas-panel.ts')
    expect(panel).toMatch(/subscribeSettingsSaved\s*\(/)
    expect(panel).toMatch(/SETTINGS_SAVED_EVENT|alpha-settings-saved/)
    expect(panel).toMatch(/loadSettings/)
  })
})
