// @vitest-environment node
/**
 * log-houdini-format.test.ts — 日志系统对齐原版 Houdini Log Viewer 的格式守卫
 * 六列：时间（HH:MM:SS.mmm）→ 外部进程图标 → 严重级图标（信息/警告/错误）→ 来源 → 上下文 → 消息。
 * 同时锁定：逐条成行（不再 3 秒合并计数）、自造标签与耗时全删、后端直写行带 external 标记。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { addExecutionLog, clearExecutionLogs, executionLogs, ingestExternalLogs } from './core-execution-status.ts'
import { formatLogTime, logContextOf, logMessageOf, logSourceOf, severityOfLog, severityTitle } from './ui-log-format.ts'

const read = (rel: string): string => readFileSync(path.resolve(process.cwd(), rel), 'utf8')

describe('Houdini 日志格式 · 六列字段', () => {
  it('时间列是 HH:MM:SS.mmm（本地时区、毫秒补三位）', () => {
    expect(formatLogTime(new Date(2026, 0, 2, 9, 5, 7, 42).getTime())).toBe('09:05:07.042')
    expect(formatLogTime(new Date(2026, 0, 2, 23, 59, 59, 5).getTime())).toBe('23:59:59.005')
    expect(formatLogTime(NaN)).toBe('')
  })

  it('严重级只分三档：信息 / 警告 / 错误（success / debug 归信息）', () => {
    expect(severityOfLog('error')).toBe('error')
    expect(severityOfLog('err')).toBe('error')
    expect(severityOfLog('warn')).toBe('warning')
    expect(severityOfLog('warning')).toBe('warning')
    expect(severityOfLog('info')).toBe('message')
    expect(severityOfLog('success')).toBe('message')
    expect(severityOfLog('debug')).toBe('message')
    expect(severityTitle('message')).toBe('信息')
    expect(severityTitle('warning')).toBe('警告')
    expect(severityTitle('error')).toBe('错误')
  })

  it('来源取 type 原值；上下文 = 工作流/节点路径；空消息保持空', () => {
    expect(logSourceOf({ type: '节点' })).toBe('节点')
    expect(logSourceOf({ type: null })).toBe('')
    expect(logContextOf({ page: 'main', nodeId: 'n1' })).toBe('main/n1')
    expect(logContextOf({ page: 'main', nodeId: null })).toBe('main')
    expect(logContextOf({ page: null, nodeId: 'n1' })).toBe('n1')
    expect(logContextOf({})).toBe('')
    expect(logMessageOf({ message: '' })).toBe('')
  })
})

describe('Houdini 日志格式 · 逐条成行（不再合并计数）', () => {
  beforeEach(() => clearExecutionLogs())

  it('3 秒内相同文案不再并成一行：两条都在、级别各归各的', () => {
    addExecutionLog({ type: '提示', level: 'info', message: 'same', page: 'p1' })
    addExecutionLog({ type: '提示', level: 'error', message: 'same', page: 'p1' })
    const rows = executionLogs.value.filter((l: any) => l.message === 'same')
    expect(rows).toHaveLength(2)
    expect(rows.map((r: any) => r.level)).toEqual(['info', 'error'])
    expect('count' in rows[0]).toBe(false)
  })

  it('外部进程标记随条目透传（后端直写行可标 external）', () => {
    addExecutionLog({ level: 'info', message: 'local' })
    addExecutionLog({ level: 'info', message: 'backend', external: true })
    ingestExternalLogs([{ ts: Date.now() + 1000, level: 'info', message: 'from-file', external: true }])
    const byMsg = (m: string) => executionLogs.value.find((l: any) => l.message === m)
    expect(byMsg('local')?.external).toBe(false)
    expect(byMsg('backend')?.external).toBe(true)
    expect(byMsg('from-file')?.external).toBe(true)
  })
})

describe('Houdini 日志格式 · 界面接线守卫', () => {
  it('日志面板：原版六列表格，自造标签 / 合并计数 / 耗时全删', () => {
    const vue = read('src/ui-LogPanel.vue')
    const thead = /<thead[^>]*>([\s\S]*?)<\/thead>/.exec(vue)?.[1] ?? ''
    expect(thead).not.toBe('')
    const cells = [...thead.matchAll(/<th\b[^>]*>([^<]*)<\/th>/g)].map((m) => m[1].trim())
    // 六列顺序：时间 → 外部进程 → 严重级 → 来源 → 上下文 → 消息（两个图标列无文字表头）
    expect(cells).toEqual(['时间', '', '', '来源', '上下文', '消息'])
    expect(thead).toContain('title="外部进程"')
    expect(thead).toContain('title="严重级"')
    expect(vue).toContain('<table class="log-panel__table">')
    expect(vue).toContain('LogSeverityBadge')
    expect(vue).toContain('log.external')
    expect(vue).toContain('logSourceOf(log)')
    expect(vue).toContain('logContextOf(log)')
    expect(vue).toContain('logMessageOf(log)')
    // 交替行底色、无网格线
    expect(vue).toMatch(/\.log-panel__row:nth-child\(even\)\s*\{[^}]*background:/)
    expect(vue).not.toMatch(/\.log-panel__row td\s*\{[^}]*border:/)
    // 自造标签、合并计数、节点耗时全删
    for (const gone of ['log-panel__page', 'log-panel__node', 'log-panel__dot', 'log-panel__count', 'log-panel__dur', '×{{']) {
      expect(vue, `旧标签仍在: ${gone}`).not.toContain(gone)
    }
  })

  it('顶栏胶囊：同一套六列顺序字段，不再显示 ×N 合并计数', () => {
    const vue = read('src/ui-AppTopShell.vue')
    expect(vue).toContain('formatLogTime(liveLog.ts)')
    expect(vue).toContain('LogSeverityBadge')
    expect(vue).toContain('logSourceOf(liveLog)')
    expect(vue).toContain('logContextOf(liveLog)')
    expect(vue).toContain('logMessageOf(liveLog)')
    expect(vue).not.toContain('logcap-count')
    expect(vue).not.toContain('×{{')
    expect(vue).not.toContain('liveLog?.count')
  })

  it('后端直写文件日志标 external（原版外部进程图标的数据来源）', () => {
    const server = read('src/sys-server.ts')
    const tail = server.slice(server.indexOf('function logSkillScan'))
    expect(tail).toMatch(/appendUiLog\(root,\s*\{\s*level:\s*'info',\s*page:\s*'skills',\s*external:\s*true/)
    expect(tail).toMatch(/appendUiLog\(root,\s*\{\s*level:\s*'warning',\s*page:\s*'skills',\s*external:\s*true/)
  })
})
