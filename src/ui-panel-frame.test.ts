// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import { PANEL_CONTRACT, scanPanelContract, type PanelMetricKey } from './ui-panel-contract.ts'
import {
  PANEL_FRAME_PARTS,
  PanelFrame,
  PanelFrameActionButton,
  PanelFrameEmpty,
  PanelFrameHeader,
  PanelFrameRow,
  PanelFrameSearchRow,
  PanelFrameTitle,
  buildPanelFrame,
  panelFrameClass,
  panelFrameStyle,
} from './ui-panel-frame.ts'

const PANEL_FILES = [
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-NodePackagesPanel.vue',
  'src/ui-LogPanel.vue',
] as const

const CONTRACT_KEYS: PanelMetricKey[] = [
  'headerHeight',
  'titleFontSize',
  'actionButton',
  'searchRow',
  'rowHeight',
  'emptyState',
  'radius',
  'gap',
]

function readSources(files: readonly string[] = PANEL_FILES): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rel of files) out[rel] = readFileSync(path.resolve(process.cwd(), rel), 'utf8')
  return out
}

function px(value: unknown): number {
  return Number.parseFloat(String(value))
}

describe('C3 三个面板迁移到 ui-panel-frame 后旧私有结构命中归零', () => {
  it('scanPanelContract 对三个面板命中数为 0（迁移前基线 2 / 12 / 11）', () => {
    const result = scanPanelContract(readSources())
    const summary: Record<string, number> = {}
    for (const [file, hits] of Object.entries(result.byFile)) summary[file] = hits.length
    console.log('[C3] panel contract hits by file:', JSON.stringify(summary))
    expect(result.total).toBe(0)
    for (const rel of PANEL_FILES) expect(result.byFile[rel], rel).toEqual([])
  })

  it('三个面板不再内联 <div> 空态或自写空态结构', () => {
    for (const [rel, src] of Object.entries(readSources())) {
      expect(src, rel).not.toMatch(/<div[^>]*class="[^"]*__(?:empty|state)\b/)
    }
  })
})

describe('C3 PANEL_FRAME_PARTS：8 项度量来自 PANEL_CONTRACT', () => {
  it('8 个部件键齐全且一一对应契约', () => {
    expect(Object.keys(PANEL_FRAME_PARTS)).toEqual(CONTRACT_KEYS)
    for (const key of CONTRACT_KEYS) {
      expect(PANEL_FRAME_PARTS[key].metric, key).toBe(key)
      expect(PANEL_FRAME_PARTS[key].className, key).toMatch(/^azf/)
      expect(PANEL_FRAME_PARTS[key].style, key).toBeTypeOf('object')
    }
  })

  it('头部/标题/动作按钮/搜索行/行高/空态/圆角/间距的值与契约一致', () => {
    expect(px(PANEL_FRAME_PARTS.headerHeight.style.height)).toBe(PANEL_CONTRACT.headerHeight)
    expect(px(PANEL_FRAME_PARTS.headerHeight.style.gap)).toBe(PANEL_CONTRACT.gap)

    expect(px(PANEL_FRAME_PARTS.titleFontSize.style.fontSize)).toBe(PANEL_CONTRACT.titleFontSize)

    const btn = PANEL_FRAME_PARTS.actionButton.style
    expect(px(btn.height)).toBe(PANEL_CONTRACT.actionButton.height)
    expect(px(btn.borderRadius)).toBe(PANEL_CONTRACT.actionButton.radius)
    expect(String(btn.padding)).toBe(`${PANEL_CONTRACT.actionButton.paddingY}px ${PANEL_CONTRACT.actionButton.paddingX}px`)

    const search = PANEL_FRAME_PARTS.searchRow.style
    expect(px(search.height)).toBe(PANEL_CONTRACT.searchRow.height)
    expect(px(search.gap)).toBe(PANEL_CONTRACT.searchRow.gap)
    expect(String(search.padding)).toBe(
      `${PANEL_CONTRACT.searchRow.paddingTop}px ${PANEL_CONTRACT.searchRow.paddingX}px ${PANEL_CONTRACT.searchRow.paddingBottom}px`,
    )

    const row = PANEL_FRAME_PARTS.rowHeight.style
    expect(px(row.height)).toBe(PANEL_CONTRACT.rowHeight)
    expect(px(row.minHeight)).toBe(PANEL_CONTRACT.rowHeight)

    expect(PANEL_FRAME_PARTS.emptyState.className).toContain('__empty')
    expect(PANEL_FRAME_PARTS.emptyState.style.textAlign).toBe('center')

    expect(px(PANEL_FRAME_PARTS.radius.style.borderRadius)).toBe(PANEL_CONTRACT.radius)
    expect(px(PANEL_FRAME_PARTS.gap.style.gap)).toBe(PANEL_CONTRACT.gap)
  })

  it('panelFrameStyle / panelFrameClass 从契约表取值并可叠加', () => {
    expect(panelFrameStyle('searchRow')).toEqual(PANEL_FRAME_PARTS.searchRow.style)
    expect(panelFrameStyle('searchRow', { padding: '0' })).toMatchObject({ padding: '0', height: `${PANEL_CONTRACT.searchRow.height}px` })
    expect(panelFrameClass('headerHeight')).toBe(PANEL_FRAME_PARTS.headerHeight.className)
    expect(panelFrameClass('headerHeight', 'alpha-lib__header')).toBe(`${PANEL_FRAME_PARTS.headerHeight.className} alpha-lib__header`)
  })
})

describe('C3 面板壳组件与 buildPanelFrame', () => {
  it('导出共享组件并在 buildPanelFrame 中组合头部/搜索/空态/行/动作钮', () => {
    for (const component of [PanelFrame, PanelFrameHeader, PanelFrameTitle, PanelFrameActionButton, PanelFrameSearchRow, PanelFrameRow, PanelFrameEmpty]) {
      expect(component).toBeTruthy()
    }
    const vnode = buildPanelFrame({
      title: '节点包',
      class: 'probe-panel',
      header: () => h('span', 'h'),
      search: () => h('input'),
      empty: '暂无',
      content: () => h('div', 'c'),
      footer: () => h('span', 'f'),
    })
    expect(vnode.type).toBe('div')
    const rootClass = String((vnode.props as Record<string, unknown>)?.class ?? '')
    expect(rootClass).toContain('azf')
    expect(rootClass).toContain('probe-panel')
    const children = (Array.isArray(vnode.children) ? vnode.children : []) as Array<{ type: unknown }>
    const types = children.map((c) => c.type)
    expect(types).toContain(PanelFrameHeader)
    expect(types).toContain(PanelFrameSearchRow)
    expect(types).toContain(PanelFrameEmpty)
  })
})

describe('C3 三个 Vue 面板真实接入面板壳', () => {
  it('每个面板都 import 并使用 ui-panel-frame 的头部/搜索/空态部件', () => {
    const sources = readSources()
    for (const [rel, src] of Object.entries(sources)) {
      expect(src, rel).toContain("from './ui-panel-frame.ts'")
      expect(src, rel).toMatch(/<PanelFrameHeader\b/)
      expect(src, rel).toMatch(/<PanelFrameSearchRow\b/)
      expect(src, rel).toMatch(/<PanelFrameEmpty\b/)
    }
    expect(sources['src/ui-NodePackagesPanel.vue']).toMatch(/<PanelFrameTitle\b/)
    expect(sources['src/ui-NodePackagesPanel.vue']).toMatch(/<PanelFrameActionButton\b/)
    expect(sources['src/ui-NodePackagesPanel.vue']).toMatch(/<PanelFrameRow\b/)
    expect(sources['src/ui-LogPanel.vue']).toMatch(/<PanelFrameActionButton\b/)
    // 日志面板按原版 Houdini 六列表格逐行渲染（<table><tr>），不再套 22px 单行 PanelFrameRow
    expect(sources['src/ui-LogPanel.vue']).toMatch(/<table class="log-panel__table">/)
    expect(sources['src/ui-LogPanel.vue']).not.toMatch(/<PanelFrameRow\b/)
  })
})
