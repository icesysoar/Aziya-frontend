import { describe, it, expect } from 'vitest'
import { parseLauncherStatus, decideRestartAction, restartReportOf } from './shell-restart-handshake.ts'

const ready = { ready: true, automationReady: true, app: 'aziya-shell', pid: 123 }
const down = { ready: false, automationReady: false, app: null, pid: null }

describe('parseLauncherStatus · 结构化 status 解析', () => {
  it('合法 JSON → 归一对象', () => {
    expect(parseLauncherStatus(JSON.stringify(ready))).toEqual(ready)
  })
  it('坏 JSON / 空 → null', () => {
    expect(parseLauncherStatus('{bad')).toBeNull()
    expect(parseLauncherStatus('')).toBeNull()
    expect(parseLauncherStatus(null)).toBeNull()
  })
  it('缺字段 → 补 false，不吞', () => {
    expect(parseLauncherStatus('{"ready":true}')).toEqual({ ready: true, automationReady: false, app: null, pid: null })
  })
})

describe('decideRestartAction · stop→probe→start 握手状态机', () => {
  it('停之前：探测到壳在跑 → 先停后端', () => {
    expect(decideRestartAction(ready, 'before-stop', 0, 8000)).toBe('stop')
  })
  it('停之前：探不到壳（后端已空）→ 直接拉起，不白停', () => {
    expect(decideRestartAction(null, 'before-stop', 0, 8000)).toBe('start')
    expect(decideRestartAction(down, 'before-stop', 0, 8000)).toBe('start')
  })
  it('停之后：端口还占着 → 继续 probe，不靠固定秒数', () => {
    expect(decideRestartAction(ready, 'after-stop', 300, 8000)).toBe('wait')
  })
  it('停之后：端口空了 → 立即拉起', () => {
    expect(decideRestartAction(down, 'after-stop', 300, 8000)).toBe('start')
    expect(decideRestartAction(null, 'after-stop', 300, 8000)).toBe('start')
  })
  it('停之后：超时仍占着 → 放弃，不无限等', () => {
    expect(decideRestartAction(ready, 'after-stop', 8000, 8000)).toBe('give-up')
  })
})

describe('restartReportOf · 自动化回报看主进程真实结果', () => {
  it('主进程 ok → 回报 restarting:true', () => {
    expect(restartReportOf({ ok: true, installed: true })).toEqual({ ok: true, restarting: true, installed: true })
  })
  it('主进程失败 → 如实 ok:false，不再无条件 ok:true', () => {
    const r = restartReportOf({ ok: false, installed: false })
    expect(r.ok).toBe(false)
    expect(r.restarting).toBe(false)
    expect(r.error).toMatch(/失败|未受理/)
  })
  it('主进程没回 → ok:false', () => {
    expect(restartReportOf(null).ok).toBe(false)
  })
})
