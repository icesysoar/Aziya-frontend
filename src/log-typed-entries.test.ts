// @vitest-environment node
/**
 * log-typed-entries.test.ts — T07：日志条目类型化 + 状态跃迁入事件日志
 * 覆盖：hou.severityType 五档（None/Message/ImportantMessage/Warning/Error/Fatal）映射、
 * 旧行（{ts,level,page,type?,nodeId?,message,external?}）读取向后兼容、
 * 八态跃迁写事件日志行（六列口径：来源=状态 / 上下文=工作流·节点 / 消息=状态变化）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { clearExecutionLogs, executionLogs, logStatusTransition, statusSeverityOfState, NODE_GRAPH_STATES } from './core-execution-status.ts'
import { houSeverityOfLevel, parseUiLogLines, toTypedUiLogLine } from './ui-log.ts'
import { severityOfLog } from './ui-log-format.ts'

describe('T07 · hou.severityType 五档映射', () => {
  it('六档枚举齐全：none/message/important/warning/error/fatal', () => {
    const levels = ['none', 'message', 'important', 'warning', 'error', 'fatal']
    for (const l of levels) expect(houSeverityOfLevel(l)).toBe(l)
  })
  it('旧 level 档归入对应 hou 档：info/success/debug→message，warn/notice→warning，error/fail→error，fatal→fatal', () => {
    expect(houSeverityOfLevel('info')).toBe('message')
    expect(houSeverityOfLevel('success')).toBe('message')
    expect(houSeverityOfLevel('debug')).toBe('message')
    expect(houSeverityOfLevel('warn')).toBe('warning')
    expect(houSeverityOfLevel('warning')).toBe('warning')
    expect(houSeverityOfLevel('notice')).toBe('warning')
    expect(houSeverityOfLevel('error')).toBe('error')
    expect(houSeverityOfLevel('fail')).toBe('error')
    expect(houSeverityOfLevel('fatal')).toBe('fatal')
  })
  it('未知档兜底 message，不抛错', () => {
    expect(houSeverityOfLevel('')).toBe('message')
    expect(houSeverityOfLevel(null)).toBe('message')
    expect(houSeverityOfLevel(undefined)).toBe('message')
    expect(houSeverityOfLevel('banana')).toBe('message')
  })
  it('UI 仍合三档图标：五档 severity 经 severityOfLog 收敛为 message/warning/error', () => {
    expect(severityOfLog('message')).toBe('message')
    expect(severityOfLog('important')).toBe('message')
    expect(severityOfLog('warning')).toBe('warning')
    expect(severityOfLog('error')).toBe('error')
    expect(severityOfLog('fatal')).toBe('error')
  })
})

describe('T07 · 旧行向后兼容（读侧）', () => {
  it('旧格式行照读：severity 由 level 推导，externalIdentifier 缺省为 null，不抛错', () => {
    const old = { ts: 1700000000000, level: 'info', page: 'wf1', type: '提示', nodeId: 'n1', message: '旧行', external: true }
    const typed = toTypedUiLogLine(old)
    expect(typed).not.toBeNull()
    expect(typed!.level).toBe('info')
    expect(typed!.severity).toBe('message')
    expect(typed!.external).toBe(true)
    expect(typed!.externalIdentifier).toBeNull()
    expect(typed!.context).toBe('wf1·n1')
  })
  it('新字段真值保留：severity/externalIdentifier/source/context 原样读回', () => {
    const neo = { ts: 1, level: 'error', severity: 'fatal', externalIdentifier: 'ROP_shell', source: 'houdini-session', context: 'wf·n9', message: 'm' }
    const typed = toTypedUiLogLine(neo)
    expect(typed!.severity).toBe('fatal')
    expect(typed!.externalIdentifier).toBe('ROP_shell')
    expect(typed!.source).toBe('houdini-session')
    expect(typed!.context).toBe('wf·n9')
  })
  it('坏输入不抛：null / 非对象 / 缺 message 都安全处理', () => {
    expect(toTypedUiLogLine(null)).toBeNull()
    expect(toTypedUiLogLine('x')).toBeNull()
    const typed = toTypedUiLogLine({ ts: 2, level: 'info' })
    expect(typed!.message).toBe('')
  })
  it('parseUiLogLines：JSONL 混合坏行只吐可解析行，不抛错', () => {
    const text = [
      JSON.stringify({ ts: 1, level: 'info', message: 'ok' }),
      '{broken json',
      '',
      JSON.stringify({ ts: 2, level: 'error', message: 'bad' }),
    ].join('\n')
    const rows = parseUiLogLines(text)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.message)).toEqual(['ok', 'bad'])
    expect(rows[1].severity).toBe('error')
  })
})

describe('T07 · 八态跃迁入事件日志', () => {
  beforeEach(() => clearExecutionLogs())

  it('八态名单与 node-graph-status 一致（等待/运行/完成/错误/停止/缓存/冻结/绕过）', () => {
    expect([...NODE_GRAPH_STATES]).toEqual(['等待', '运行', '完成', '错误', '停止', '缓存', '冻结', '绕过'])
  })

  it('跃迁写一行：来源=状态、消息=从→到、上下文=工作流·节点', () => {
    logStatusTransition({ nodeId: 'n1', from: '等待', to: '运行', page: 'wf1' })
    const rows = executionLogs.value.filter((l: any) => l.type === '状态')
    expect(rows).toHaveLength(1)
    expect(rows[0].message).toBe('等待→运行')
    expect(rows[0].nodeId).toBe('n1')
    expect(rows[0].page).toBe('wf1')
    expect(rows[0].severity).toBe('message')
  })

  it('严重级随目标态：错误→error 档、停止→warning 档、其余→message 档', () => {
    expect(statusSeverityOfState('错误')).toBe('error')
    expect(statusSeverityOfState('停止')).toBe('warning')
    expect(statusSeverityOfState('完成')).toBe('message')
    expect(statusSeverityOfState('缓存')).toBe('message')
    expect(statusSeverityOfState('冻结')).toBe('message')
    expect(statusSeverityOfState('绕过')).toBe('message')
    logStatusTransition({ nodeId: 'n2', from: '运行', to: '错误' })
    const row = executionLogs.value.find((l: any) => l.nodeId === 'n2')
    expect(row?.severity).toBe('error')
    expect(row?.level).toBe('error')
  })

  it('同态不重复写：from === to 不产生跃迁行', () => {
    logStatusTransition({ nodeId: 'n3', from: '运行', to: '运行' })
    expect(executionLogs.value.filter((l: any) => l.nodeId === 'n3')).toHaveLength(0)
  })

  it('八态逐一跃迁都留痕：每个目标态都有一行（源态取一个不等于目标的态 —— 同态不算跃迁）', () => {
    for (const to of NODE_GRAPH_STATES) {
      logStatusTransition({ nodeId: `n-${to}`, from: to === '等待' ? '完成' : '等待', to })
    }
    const rows = executionLogs.value.filter((l: any) => l.type === '状态')
    expect(rows).toHaveLength(NODE_GRAPH_STATES.length)
  })
})
