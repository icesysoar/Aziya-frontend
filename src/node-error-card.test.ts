import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getMissingNodeComponent,
  missingNodeErrorInfo,
  normalizeMissingPorts,
  parseMissingHandleId,
  reportMissingNodeType,
  resetMissingNodeTypeReports,
  MISSING_NODE_ERROR_CLASS,
  MISSING_NODE_SENTINEL,
} from './node-error-card.ts'
import { clearExecutionLogs, executionLogs } from './core-execution-log.ts'

const REPO = process.cwd()

function walk(vnode: any, out: any[] = []): any[] {
  if (!vnode || typeof vnode !== 'object') return out
  out.push(vnode)
  if (Array.isArray(vnode.children)) for (const c of vnode.children) walk(c, out)
  return out
}
function textOf(vnode: any): string {
  if (typeof vnode?.children === 'string') return vnode.children
  if (Array.isArray(vnode?.children)) return vnode.children.map(textOf).join(' ')
  return ''
}
function classOf(vnode: any): string {
  const c = vnode?.props?.class
  return Array.isArray(c) ? c.join(' ') : String(c || '')
}

describe('未注册节点错误卡（替代 Vue Flow 默认白卡）', () => {
  it('说明真实类型与失败原因，不暴露内部哨兵类型', () => {
    const info = missingNodeErrorInfo(MISSING_NODE_SENTINEL, {
      nodeType: 'wq.blueprint/dig',
      errorReason: '包加载失败：入口文件缺失',
    })
    expect(info.type).toBe('wq.blueprint/dig')
    expect(info.reason).toBe('包加载失败：入口文件缺失')
    expect(info.title).toContain('加载失败')
    expect(info.hint).toContain('节点包')
  })

  it('无后端原因时给出可读的默认说明', () => {
    const info = missingNodeErrorInfo('demo.missing/node')
    expect(info.type).toBe('demo.missing/node')
    expect(info.reason).toContain('找不到这个节点的定义')
  })

  it('同类型同端口复用同一组件引用，避免画布反复重挂载', () => {
    expect(getMissingNodeComponent('demo.missing/node')).toBe(getMissingNodeComponent('demo.missing/node'))
    expect(getMissingNodeComponent('demo.missing/node', { inputs: [{ name: 'a', portType: 'STRING' }], outputs: [] }))
      .not.toBe(getMissingNodeComponent('demo.missing/node'))
  })

  it('从旧边还原真实端口 id', () => {
    expect(parseMissingHandleId('type:prompt:STRING')).toEqual({ name: 'prompt', portType: 'STRING' })
    expect(parseMissingHandleId('type:docs:DOCS:KbDoc')).toEqual({ name: 'docs:DOCS', portType: 'KbDoc' })
    expect(parseMissingHandleId('widget:foo')).toBeNull()
    expect(normalizeMissingPorts(null)).toEqual({
      inputs: [{ name: 'IN', portType: 'STRING' }],
      outputs: [{ name: 'OUT', portType: 'STRING' }],
    })
  })

  it('复用 Houdini 板形制与标准端口，不另造独立错误卡', () => {
    const comp = getMissingNodeComponent('demo.missing/node', {
      inputs: [{ name: 'prompt', portType: 'STRING' }],
      outputs: [{ name: 'result', portType: 'STRING' }],
    })
    const render = comp.setup({ data: { nodeType: 'demo.missing/node' } } as any)
    const root = (render as any)()
    const nodes = walk(root)
    const rootCls = classOf(root)
    expect(rootCls).toContain(MISSING_NODE_ERROR_CLASS)
    expect(rootCls).toContain('alpha-node--data')
    expect(rootCls).toContain('alpha-node--error')
    expect(rootCls).not.toContain('alpha-node--fallback')
    const byClass = (cls: string) => nodes.find((n) => classOf(n).split(/\s+/).includes(cls))
    expect(textOf(byClass('alpha-node__title-text'))).toBe('demo.missing/node')
    expect(textOf(byClass('an-missing-node__badge'))).toContain('加载失败')
    expect(textOf(byClass('an-missing-node__reason'))).toContain('找不到这个节点的定义')
    const handles = nodes.filter((n) => n.props?.id && String(n.props.id).startsWith('type:'))
    expect(handles.map((h) => h.props?.id).sort()).toEqual(['type:prompt:STRING', 'type:result:STRING'])
    expect(handles.every((h) => classOf(h).includes('alpha-node__handle'))).toBe(true)
    expect(handles.find((h) => h.props?.id === 'type:prompt:STRING')?.props?.position).toBe('top')
    expect(handles.find((h) => h.props?.id === 'type:result:STRING')?.props?.position).toBe('bottom')
  })

  it('画布与节点注册表都接到错误板、按旧边还原端口，并压住第三方默认白底', () => {
    const canvas = fs.readFileSync(path.join(REPO, 'src', 'node-canvas-panel.ts'), 'utf8')
    const registry = fs.readFileSync(path.join(REPO, 'src', 'node-registry.ts'), 'utf8')
    const skin = fs.readFileSync(path.join(REPO, 'src', 'node-houdini-node-skin.css'), 'utf8')

    expect(canvas).toContain('getMissingNodeComponent')
    expect(canvas).toContain('parseMissingHandleId')
    expect(canvas).toContain('MISSING_NODE_SENTINEL')
    expect(registry).toContain('getMissingNodeComponent')
    expect(skin).toContain('.vue-flow__node-default')
    expect(skin).toMatch(/\.vue-flow__node-default\s*\{[^}]*--vf-node-bg:\s*var\(--an-card/)
    expect(skin).not.toContain('--vf-node-bg: #fff')
    const missingRule = skin.match(/\.node-editor-shell \.alpha-node\.an-missing-node\s*\{([^}]*)\}/)?.[1] || ''
    expect(missingRule).not.toMatch(/background|border|box-shadow/)
    expect(missingRule).toContain('width: 300px')
  })

  it('未注册类型写进 Agent 可读的事件日志，同一原因只报一次', () => {
    clearExecutionLogs()
    resetMissingNodeTypeReports()
    reportMissingNodeType(MISSING_NODE_SENTINEL, { nodeType: 'wq.blueprint/dig' })
    reportMissingNodeType('wq.blueprint/dig', { errorReason: '包加载失败：入口文件缺失' })
    reportMissingNodeType('wq.blueprint/dig', { errorReason: '包加载失败：入口文件缺失' })
    const errs = executionLogs.value.filter((l: any) => l.level === 'error')
    expect(errs.length).toBe(2)
    expect(errs[0].message).toContain('wq.blueprint/dig')
    expect(errs[0].message).toContain('找不到这个节点的定义')
    expect(errs[1].message).toContain('包加载失败：入口文件缺失')
    clearExecutionLogs()
    resetMissingNodeTypeReports()
  })

  it('扫盘时的旧格式/无入口包逐条落日志，且落盘开关早于扫盘', () => {
    const main = fs.readFileSync(path.join(REPO, 'src', 'sys-main.ts'), 'utf8')
    expect(main).toContain("rep.legacyIgnored || []")
    expect(main).toContain("rep.skippedNoEntry || []")
    expect(main).toContain('旧格式节点包已跳过')
    expect(main).toContain('节点包缺少入口已跳过')
    expect(main.indexOf('enableLogFileSink()')).toBeLessThan(main.indexOf('const rescan = async'))
  })
})
