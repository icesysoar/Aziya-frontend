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
import { shapeForNodeType } from './node-shape-registry.ts'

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

describe('未注册节点的 Houdini 错误徽标（替代 Vue Flow 默认白卡）', () => {
  it('说明真实类型与失败原因，不暴露内部哨兵类型', () => {
    const info = missingNodeErrorInfo(MISSING_NODE_SENTINEL, {
      nodeType: 'wq.blueprint/dig',
      errorReason: '包加载失败：入口文件缺失',
    })
    expect(info.type).toBe('wq.blueprint/dig')
    expect(info.reason).toBe('包加载失败：入口文件缺失')
    expect(info.title).toBe('Error Badge')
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

  it('按 Houdini 实拍：瓦片牌左缘红色三角感叹号替代原图标，点它开 Node Info', () => {
    const comp = getMissingNodeComponent('demo.missing/node', {
      inputs: [{ name: 'prompt', portType: 'STRING' }],
      outputs: [{ name: 'result', portType: 'STRING' }],
    })
    const render = comp.setup({ id: 'n1', data: { nodeType: 'demo.missing/node' } } as any)
    const root = (render as any)()
    const nodes = walk(root)
    const rootCls = classOf(root)
    expect(rootCls).toContain(MISSING_NODE_ERROR_CLASS)
    expect(rootCls).toContain('alpha-node--compact')
    expect(rootCls).not.toContain('alpha-node--error')
    expect(rootCls).not.toContain('alpha-node--fallback')
    expect(root.props?.['data-shape']).toBe(shapeForNodeType('demo.missing/node'))
    const byClass = (cls: string) => nodes.find((n) => classOf(n).split(/\s+/).includes(cls))
    // 节点是 Houdini 瓦片：牌 + 牌外右侧名字，不再是卡片（无 __title/__body 产品文案）
    expect(byClass('alpha-node__tile')).toBeTruthy()
    expect(byClass('alpha-node__tile-face')).toBeTruthy()
    expect(textOf(byClass('alpha-node__tile-name'))).toBe('demo.missing/node')
    const visibleText = nodes.map((n) => textOf(n)).join(' ')
    expect(visibleText).toContain('demo.missing/node')
    expect(visibleText).not.toContain('加载失败')
    expect(visibleText).not.toContain('找不到这个节点的定义')
    expect(byClass('an-missing-node__reason')).toBeUndefined()
    expect(byClass('an-missing-node__hint')).toBeUndefined()
    // 错误表现：中间原图标 chip 不动；红色三角感叹号是独立大徽标（Houdini Large badge behind the node）
    const mark = byClass('alpha-node__tile-error')
    expect(mark).toBeTruthy()
    expect(mark?.props?.role).toBe('button')
    expect(String(mark?.props?.title)).toContain('找不到这个节点的定义')
    expect(byClass('an-error-tri')).toBeTruthy()
    expect(byClass('an-chip')).toBeTruthy()
    expect(String(byClass('alpha-node__tile-face')?.children?.find((c: any) => classOf(c).includes('an-chip'))?.props?.class)).toContain('an-chip')
    expect(byClass('alpha-node__tile-badge')).toBeUndefined()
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
    // 错误节点不自带整卡皮肤/背景/边框/阴影，牌形制全交给 Houdini 瓦片
    expect(skin).not.toMatch(/\.an-missing-node\s*\{[^}]*(background|border|box-shadow)/)
    // 错误大徽标：Houdini 21 原版尺寸等比换算（牌 110×33 ⇒ 三角 99×87，左 -72 / 顶 -34.5）
    expect(skin).toMatch(/\.alpha-node__tile-error\s*\{[^}]*position:\s*absolute[^}]*left:\s*-72px[^}]*top:\s*-34\.5px[^}]*width:\s*99px[^}]*height:\s*87px[^}]*z-index:\s*-1[^}]*cursor:\s*pointer/)
    expect(skin).toMatch(/\.an-error-tri__bg\s*\{[^}]*fill:\s*var\(--an-error-badge\)/)
    expect(skin).toContain('GraphLargeBadgeSize')
    expect(skin).toContain('GraphLargeBadgeLeftShift')
    // 瓦片只有一层牌面：根节点不再铺背景/描边/阴影，避免「后面多一个框」与几何错位
    const layout = fs.readFileSync(path.join(REPO, 'src', 'node-alpha-node-layout-fix.css'), 'utf8')
    expect(layout).toMatch(/\.node-editor-shell \.alpha-node\.alpha-node--compact[^{]*\{[^}]*border:\s*0[^}]*background:\s*transparent[^}]*box-shadow:\s*none/)
    expect(layout).toMatch(/\.node-editor-shell \.alpha-node__tile::before\s*\{[^}]*background:\s*transparent[^}]*border:\s*0[^}]*box-shadow:\s*none/)
    // 2026-12-25 Houdini 节点皮肤：素板默认 = Houdini 节点灰（--an-plate-face），板缘 = GraphItemBorder 黑（--an-plate-edge）；
    // 用户染色（[data-bg]）仍走 .alpha-node__plate-tint 盖 --node-bg
    expect(layout).toMatch(/\.node-editor-shell \.alpha-node__plate-body\s*\{[^}]*fill:\s*var\(--an-plate-face\)[^}]*filter:\s*drop-shadow/)
    expect(layout).toMatch(/\.node-editor-shell \.alpha-node__plate-outline\s*\{[^}]*stroke:\s*var\(--an-plate-edge\)[^}]*stroke-width:\s*var\(--an-plate-border-w\)/)
    expect(skin).toContain('NETVIEW_error_badge_large')
    expect(skin).toContain('badges.txt')
  })

  it('徽标层是底层共享件：未传 badges 的普通节点不出现徽标行', () => {
    const tileSrc = fs.readFileSync(path.join(REPO, 'src', 'node-tile-view.ts'), 'utf8')
    expect(tileSrc).toContain('renderNodeTileBadges')
    expect(tileSrc).toContain('badges?: HoudiniBadge[]')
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
