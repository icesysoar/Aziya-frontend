import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORKBENCH_PANELS } from './workbench-panel-types.ts'
import {
  APP_PANEL_REGISTRY,
  APP_PANEL_IDS,
  APP_PLACEMENT_LABELS,
  APP_ZONE_LABELS,
  APP_RAIL_ZONES,
  APP_PANEL_MIN_WIDTH_DEFAULT,
  APP_PANEL_MIN_HEIGHT_DEFAULT,
  APP_PANEL_COMPONENTS,
  getAppPanel,
  validateAppPanelRegistry,
} from './app-panel-registry.ts'

const repo = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8')

describe('应用板块登记表：结构硬指标', () => {
  it('登记表自身通过校验（编号唯一、必填齐全、位置合法）', () => {
    expect(validateAppPanelRegistry(APP_PANEL_REGISTRY)).toEqual([])
    expect(APP_PANEL_REGISTRY.length).toBeGreaterThan(20)
  })

  it('编号唯一且 APP_PANEL_IDS 与登记表逐项同序', () => {
    const ids = APP_PANEL_REGISTRY.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...APP_PANEL_IDS]).toEqual(ids)
  })

  it('每条必填字段齐全，最小尺寸若给出必须为正数', () => {
    for (const p of APP_PANEL_REGISTRY) {
      expect(p.id.trim().length, p.id).toBeGreaterThan(0)
      expect(p.title.trim().length, p.id).toBeGreaterThan(0)
      expect(['left', 'right', 'bottom', 'top', 'center']).toContain(p.placement)
      expect(p.kind.trim().length, p.id).toBeGreaterThan(0)
      if (p.minWidth !== undefined) expect(p.minWidth, p.id).toBeGreaterThan(0)
      if (p.minHeight !== undefined) expect(p.minHeight, p.id).toBeGreaterThan(0)
    }
  })

  it('getAppPanel 按编号取条目，未知编号返回 undefined', () => {
    expect(getAppPanel('logs')?.title).toBe('日志')
    expect(getAppPanel('node-library')?.title).toBe('节点库')
    expect(getAppPanel('no-such-panel')).toBeUndefined()
  })

  it('位置文案与停靠区口径逐字保持（左侧栏/中栏/右侧栏/中栏底部）', () => {
    expect(APP_ZONE_LABELS).toEqual({ left: '左侧栏', center: '中栏', right: '右侧栏', bottom: '中栏底部' })
    expect(APP_PLACEMENT_LABELS.left).toBe('左侧栏')
    expect(APP_PLACEMENT_LABELS.right).toBe('右侧栏')
    expect(APP_PLACEMENT_LABELS.top).toBe('顶栏')
    expect([...APP_RAIL_ZONES]).toEqual(['left', 'center', 'right'])
    expect(APP_PANEL_MIN_WIDTH_DEFAULT).toBe(80)
    expect(APP_PANEL_MIN_HEIGHT_DEFAULT).toBe(80)
    expect(APP_PANEL_COMPONENTS).toEqual({ board: 'node-panel', rail: 'rail-panel' })
  })
})

describe('应用板块登记表：覆盖实际界面全部板块', () => {
  const expectPanel = (id: string, title: string, placement: string, kind?: string) => {
    const p = getAppPanel(id)
    expect(p, `缺少板块 ${id}`).toBeTruthy()
    expect(p!.title).toBe(title)
    expect(p!.placement).toBe(placement)
    if (kind) expect(p!.kind).toBe(kind)
  }

  it('左侧栏与库/包/市场板块', () => {
    expectPanel('node-library', '节点库', 'left', 'library')
    expectPanel('node-packages', '节点包', 'left', 'packages')
    expectPanel('market', '市场', 'left', 'market')
    expectPanel('blueprints', '蓝图', 'left', 'library')
    expectPanel('workflows', '工作流', 'left', 'library')
    expect(getAppPanel('node-library')!.minWidth).toBe(180)
  })

  it('右侧属性/设置、端口总线、基因、日志与顶栏入口', () => {
    expectPanel('right-inspector', '右侧属性', 'right', 'inspector')
    expect(getAppPanel('right-inspector')!.minWidth).toBe(240)
    expectPanel('port-bus', '端口总线', 'right', 'port-bus')
    expectPanel('genes', '基因', 'right', 'genes')
    expectPanel('logs', '日志', 'top', 'logs')
    expectPanel('settings', '设置', 'top', 'settings')
    expectPanel('browser', '浏览器', 'top', 'browser')
    expect(getAppPanel('browser')!.description).toBe('人与 Agent 共用，已装 Browser extension 插件')
  })

  it('应用态停靠区实际板块（与 Chat 节点定义同名同栏）', () => {
    expectPanel('sidebar-left', '对话列表', 'left', 'board')
    expectPanel('group-sidebar', '频道', 'left', 'board')
    expectPanel('chat-dialog', '对话栏', 'center', 'board')
    expectPanel('chat-output', '聊天输出', 'center', 'board')
    expectPanel('chat-input', '输入栏', 'bottom', 'board')
    expectPanel('assistant-info', '助手信息', 'right', 'board')
    expectPanel('skills', '技能面板', 'right', 'board')
    expectPanel('group-settings', '频道设置', 'right', 'board')
    expectPanel('platform-panel', '社交平台', 'right', 'board')
    expectPanel('schedule-panel', '任务计划', 'right', 'board')
    expectPanel('task-monitor', '任务审阅', 'right', 'board')
    expectPanel('assistant', '助手节点', 'center', 'board')
    expectPanel('canvas-board', '画布', 'center', 'board')
    expectPanel('stash-dock', '暂存区', 'bottom', 'dock')
    expectPanel('right-drawer', '信息', 'right', 'drawer')
  })

  it('助手工作台官方 9 型全部登记且标题取官方目录', () => {
    for (const spec of Object.values(WORKBENCH_PANELS)) {
      const p = getAppPanel(spec.id)
      expect(p, `缺少工作台面板 ${spec.id}`).toBeTruthy()
      expect(p!.title).toBe(spec.label)
      expect(p!.kind).toBe('workbench')
    }
    expect(APP_PANEL_REGISTRY.filter((p) => p.kind === 'workbench').length).toBe(Object.keys(WORKBENCH_PANELS).length)
  })
})

describe('应用板块登记表：非法输入判红', () => {
  const valid = { id: 'demo', title: '示例', placement: 'left', kind: 'board' }

  it('编号重复 → duplicate-id', () => {
    const issues = validateAppPanelRegistry([valid, { ...valid, title: '另一个' }])
    expect(issues.some((i) => i.reason === 'duplicate-id' && i.id === 'demo')).toBe(true)
  })

  it('必填缺失 → 逐项点名 missing-id / missing-title / missing-placement / missing-kind', () => {
    const reasons = validateAppPanelRegistry([
      { ...valid, id: '' },
      { ...valid, id: 'b', title: '' },
      { ...valid, id: 'c', placement: undefined },
      { ...valid, id: 'd', kind: '' },
    ]).map((i) => i.reason)
    expect(reasons).toContain('missing-id')
    expect(reasons).toContain('missing-title')
    expect(reasons).toContain('missing-placement')
    expect(reasons).toContain('missing-kind')
  })

  it('非法位置 → invalid-placement；非法最小尺寸 → invalid-min-size', () => {
    const issues = validateAppPanelRegistry([
      { ...valid, id: 'x', placement: 'diagonal' },
      { ...valid, id: 'y', minWidth: -1, minHeight: 0 },
    ])
    expect(issues.some((i) => i.reason === 'invalid-placement' && i.id === 'x')).toBe(true)
    expect(issues.filter((i) => i.reason === 'invalid-min-size' && i.id === 'y').length).toBe(2)
  })

  it('合法最小列表零错误', () => {
    expect(validateAppPanelRegistry([valid, { ...valid, id: 'demo2', title: '示例二', placement: 'right' }])).toEqual([])
  })
})

describe('停靠与顶栏改为从登记表派生（文案与旧 DOM 逐项一致）', () => {
  const dock = read('src/AppDockLayout.vue')
  const shell = read('src/ui-AppTopShell.vue')

  it('AppDockLayout 从登记表取位置文案、栏位顺序、最小尺寸与面板组件名', () => {
    expect(dock).toContain("from './app-panel-registry.ts'")
    expect(dock).toContain('APP_ZONE_LABELS')
    expect(dock).toContain('APP_RAIL_ZONES')
    expect(dock).toContain('APP_PANEL_MIN_WIDTH_DEFAULT')
    expect(dock).toContain('APP_PANEL_MIN_HEIGHT_DEFAULT')
    expect(dock).toContain('APP_PANEL_COMPONENTS')
    expect(dock).not.toContain("const ZONE_LABEL: Record<Zone, string> = { left: '左侧栏'")
    expect(dock).not.toContain("const RAIL_ZONES: RailZone[] = ['left', 'center', 'right']")
    expect(dock).not.toContain("component: 'node-panel'")
  })

  it('ui-AppTopShell 从登记表取日志/设置/浏览器与左右栏标题，旧文案不变', () => {
    expect(shell).toContain("from './app-panel-registry.ts'")
    expect(shell).toContain('getAppPanel')
    expect(shell).toContain('APP_PLACEMENT_LABELS')
    expect(shell).not.toContain('title="设置"')
    expect(shell).not.toContain("'收起左侧栏'")
    expect(shell).not.toContain("'收起右侧栏'")
    expect(shell).toContain("getAppPanel('logs')")
    expect(shell).toContain("getAppPanel('settings')")
    expect(shell).toContain("getAppPanel('browser')")
  })
})
