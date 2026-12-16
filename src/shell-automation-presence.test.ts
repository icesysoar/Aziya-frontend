import { describe, expect, it } from 'vitest'
import { ShellAutomationBridge, ShellBridgeRouteContext } from './shell-automation-bridge.ts'

/* 候选 2 seam：桥的「窗口在不在」= drain 的心跳。无心跳时 submitAndWait 快速失败，不再盲等 30s。
   用注入时钟测试，不碰真实 setTimeout。 */

function makeBridge(nowMs: { value: number }) {
  const bridge = new ShellAutomationBridge()
  bridge.setClock(() => nowMs.value)
  return bridge
}

function routeCtx(path: string): ShellBridgeRouteContext {
  return {
    method: path === '/api/app-bridge/drain' ? 'GET' : 'POST',
    path,
    q: new URLSearchParams(),
    json: {},
    send: () => true,
  }
}

describe('automation 等待有窗口心跳', () => {
  it('没有心跳时立即失败，说明主窗未打开，不等满超时', async () => {
    const now = { value: 1000 }
    const bridge = makeBridge(now)
    const out = await bridge.submitAndWait('shell_capabilities', {}, '', 30_000)
    expect(out.ok).toBe(false)
    expect(out.error).toContain('主窗')
    expect(now.value).toBe(1000)
  })

  it('有心跳且渲染层回报时正常成功', async () => {
    const now = { value: 1000 }
    const bridge = makeBridge(now)
    bridge.notePresence()
    const pending = bridge.submitAndWait('shell_capabilities', {}, '', 30_000)
    const req = bridge.drain()
    expect(req).not.toBeNull()
    bridge.report(req!.requestId, { ok: true })
    const out = await pending
    expect(out.ok).toBe(true)
  })

  it('心跳过期（超过阈值）视为无窗口，快速失败', async () => {
    const now = { value: 5000 }
    const bridge = makeBridge(now)
    bridge.notePresence()
    now.value = 5000 + bridge.presenceTimeoutMs + 1
    const out = await bridge.submitAndWait('shell_capabilities', {}, '', 30_000)
    expect(out.ok).toBe(false)
    expect(out.error).toContain('主窗')
  })
})
