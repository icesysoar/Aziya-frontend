/**
 * 后端 execute 内核：补 /api/automation/execute 缺失的执行口。
 *
 * before：本仓与装机后端只挂 /api/automation/invoke，画布执行器 dry_run=false
 * POST /api/automation/execute 必然 404 ⇒ B 线语义级真 cook 走不通（verify-merge-2 头注）。
 * after：纯计算白名单内核 + 路由 + 总开关白名单，真执行路径端口契约可逐例比对。
 * 危险动作（文件/网络/剪贴板/浏览器）一律拒绝，后端不做无沙箱任意执行面。
 */
import { describe, it, expect } from 'vitest'
import { executeAutomationAction, isPureAutomationAction } from './automation-execute-core.ts'
import { handleShellAutomationRoutes } from './shell-automation-http.ts'
import { isAgentEntryPath } from './shell-agent-access-shared.ts'

describe('内核：真执行路径的端口契约', () => {
  it('auto.json_parse → RESULT/VALUE/OK 三口，pick 取到标量', () => {
    const out = executeAutomationAction('auto.json_parse', { text: '{"name":"aziya"}', pick: 'name' }) as any
    expect(out.ok).toBe(true)
    expect(Object.keys(out.outputs).sort()).toEqual(['OK', 'RESULT', 'VALUE'])
    expect(String(out.outputs.VALUE)).toBe('aziya')
  })

  it('auto.regex_match → MATCHES/OK 两口', () => {
    const out = executeAutomationAction('auto.regex_match', { text: 'a1 b2', pattern: '([a-z])(\\d)', flags: 'g' }) as any
    expect(out.ok).toBe(true)
    expect(Object.keys(out.outputs).sort()).toEqual(['MATCHES', 'OK'])
  })

  it('非法 JSON / 非法正则 → ok=false 但端口契约仍是各动作的形状', () => {
    const p = executeAutomationAction('auto.json_parse', { text: '{bad' }) as any
    const r = executeAutomationAction('auto.regex_match', { text: 'x', pattern: '([', flags: '' }) as any
    expect(p.ok).toBe(false)
    expect(Object.keys(p.outputs).sort()).toEqual(['OK', 'RESULT', 'VALUE'])
    expect(r.ok).toBe(false)
    expect(Object.keys(r.outputs).sort()).toEqual(['MATCHES', 'OK'])
  })

  it('pick 点不到的键 → 如实报现有键，不静默给空', () => {
    const out = executeAutomationAction('auto.json_parse', { text: '{"a":1,"b":2}', pick: 'zz' }) as any
    expect(out.ok).toBe(false)
    expect(String(out.outputs.VALUE)).toContain('a')
    expect(String(out.outputs.VALUE)).toContain('b')
  })

  it('危险动作拒绝在进程内无沙箱执行', () => {
    expect(isPureAutomationAction('auto.fs_write')).toBe(false)
    expect(isPureAutomationAction('auto.http_request')).toBe(false)
    const out = executeAutomationAction('auto.fs_write', { path: 'x', content: 'y' }) as any
    expect(out.ok).toBe(false)
    expect(String(out.error)).toContain('白名单')
  })
})

describe('B 线判据：真 cook 输出契约不等价 → 不可合并', () => {
  const cookPair = () => ({
    p: executeAutomationAction('auto.json_parse', { text: '{"name":"aziya"}', pick: 'name' }) as any,
    r: executeAutomationAction('auto.regex_match', { text: 'a1 b2', pattern: '([a-z])(\\d)', flags: 'g' }) as any,
  })
  for (const [label, input] of [
    ['例 A 用户图真实参数', {}],
    ['例 B 换输入', { pText: '{"pass":1}', rText: 'x1 y2' }],
    ['例 C 空输入', { pText: '', rText: '' }],
  ] as Array<[string, Record<string, string>]>) {
    it(`${label}：同为数据族、都吃 text，但真 cook 端口契约不同`, () => {
      const { p, r } = cookPair()
      const po = executeAutomationAction('auto.json_parse', { text: input.pText ?? '{"name":"aziya"}', pick: 'name' }) as any
      const ro = executeAutomationAction('auto.regex_match', { text: input.rText ?? 'a1 b2', pattern: '([a-z])(\\d)', flags: 'g' }) as any
      expect(Object.keys(po.outputs).sort().join('|')).toBe('OK|RESULT|VALUE')
      expect(Object.keys(ro.outputs).sort().join('|')).toBe('MATCHES|OK')
      expect(Object.keys(po.outputs).join('|')).not.toBe(Object.keys(ro.outputs).join('|'))
      expect(p.ok && r.ok).toBe(true)
    })
  }
})

describe('路由挂载与总开关', () => {
  function route(action: string, params: Record<string, unknown>) {
    const captured: Array<{ code: number; body: any }> = []
    const handled = handleShellAutomationRoutes({
      method: 'POST',
      path: '/api/automation/execute',
      json: { action, params },
      send: (code, body) => { captured.push({ code, body }); return true },
    }, async () => ({ ok: true }))
    return { handled, got: captured[0] }
  }

  it('POST /api/automation/execute 被自动化路由接管并返回端口', () => {
    const { handled, got } = route('auto.json_parse', { text: '{"a":1}' })
    expect(handled).toBe(true)
    expect(got).toBeDefined()
    expect(got!.code).toBe(200)
    expect(got!.body.ok).toBe(true)
    expect(Object.keys(got!.body.outputs).sort()).toEqual(['OK', 'RESULT', 'VALUE'])
  })

  it('危险动作经路由也拒绝（不是只在内核层挡）', () => {
    const { handled, got } = route('auto.fs_write', { path: 'x', content: 'y' })
    expect(handled).toBe(true)
    expect(got!.body.ok).toBe(false)
  })

  it('execute 归智能体入口总开关管（与 tools/invoke 同一口径）', () => {
    expect(isAgentEntryPath('/api/automation/execute')).toBe(true)
    expect(isAgentEntryPath('/api/automation/invoke')).toBe(true)
  })
})
