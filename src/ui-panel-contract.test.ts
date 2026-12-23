import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  PANEL_ACTION_BUTTON,
  PANEL_CONTRACT,
  PANEL_EMPTY_STATE,
  PANEL_GAP,
  PANEL_HEADER_HEIGHT,
  PANEL_RADIUS,
  PANEL_ROW_HEIGHT,
  PANEL_SEARCH_ROW,
  PANEL_TITLE_FONT_SIZE,
  scanPanelContract,
  type PanelMetricKey,
} from './ui-panel-contract.ts'

const PANEL_FILES = [
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-NodePackagesPanel.vue',
  'src/ui-LogPanel.vue',
  'src/ui-GenesPanel.vue',
  'src/ui-MarketPanel.vue',
  'src/ui-PortBusPanel.vue',
]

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

function readPanelSources(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rel of PANEL_FILES) out[rel] = readFileSync(path.resolve(process.cwd(), rel), 'utf8')
  return out
}

function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max
}

describe('C2 面板契约 8 项度量', () => {
  it('8 项齐全、键名稳定，具名常量与 PANEL_CONTRACT 一致', () => {
    expect(Object.keys(PANEL_CONTRACT)).toEqual(CONTRACT_KEYS)
    expect(PANEL_CONTRACT.headerHeight).toBe(PANEL_HEADER_HEIGHT)
    expect(PANEL_CONTRACT.titleFontSize).toBe(PANEL_TITLE_FONT_SIZE)
    expect(PANEL_CONTRACT.actionButton).toBe(PANEL_ACTION_BUTTON)
    expect(PANEL_CONTRACT.searchRow).toBe(PANEL_SEARCH_ROW)
    expect(PANEL_CONTRACT.rowHeight).toBe(PANEL_ROW_HEIGHT)
    expect(PANEL_CONTRACT.emptyState).toBe(PANEL_EMPTY_STATE)
    expect(PANEL_CONTRACT.radius).toBe(PANEL_RADIUS)
    expect(PANEL_CONTRACT.gap).toBe(PANEL_GAP)
    expect(Object.isFrozen(PANEL_CONTRACT)).toBe(true)
  })

  it('每项值合法：正数且在合理范围', () => {
    expect(inRange(PANEL_CONTRACT.headerHeight, 16, 48)).toBe(true)
    expect(inRange(PANEL_CONTRACT.titleFontSize, 10, 20)).toBe(true)
    expect(Number.isInteger(PANEL_CONTRACT.headerHeight)).toBe(true)
    expect(Number.isInteger(PANEL_CONTRACT.titleFontSize)).toBe(true)

    const btn = PANEL_CONTRACT.actionButton
    expect(inRange(btn.height, 16, 36)).toBe(true)
    expect(inRange(btn.radius, 0, 999)).toBe(true)
    expect(inRange(btn.paddingX, 0, 24)).toBe(true)
    expect(inRange(btn.paddingY, 0, 12)).toBe(true)

    const search = PANEL_CONTRACT.searchRow
    expect(inRange(search.height, 16, 40)).toBe(true)
    expect(inRange(search.paddingX, 0, 24)).toBe(true)
    expect(inRange(search.paddingTop, 0, 16)).toBe(true)
    expect(inRange(search.paddingBottom, 0, 16)).toBe(true)
    expect(inRange(search.gap, 0, 24)).toBe(true)

    expect(inRange(PANEL_CONTRACT.rowHeight, 16, 48)).toBe(true)
    expect(Number.isInteger(PANEL_CONTRACT.rowHeight)).toBe(true)

    const empty = PANEL_CONTRACT.emptyState
    expect(empty.allowedFields).toContain('text')
    expect(empty.allowedFields.length).toBeGreaterThan(0)
    expect(inRange(empty.maxChars, 1, 40)).toBe(true)
    expect(typeof empty.allowIcon).toBe('boolean')

    expect(inRange(PANEL_CONTRACT.radius, 0, 24)).toBe(true)
    expect(inRange(PANEL_CONTRACT.gap, 0, 32)).toBe(true)
  })
})

describe('C2 守卫扫描器 scanPanelContract', () => {
  it('合规夹具零命中', () => {
    const clean = [
      '<template><div class="x">',
      '<div class="x__header"><span class="x__title">标题</span></div>',
      '<div class="x__search-row"></div>',
      '<div class="x__row"></div>',
      '<div class="x__empty">暂无数据</div>',
      '</div></template>',
      '<style scoped>',
      '.x__header { height: 28px; padding: 0 8px; gap: 6px; }',
      '.x__title { font-size: 14px; }',
      '.x__btn { height: 22px; padding: 0 8px; border-radius: 999px; }',
      '.x__search-row { padding: 4px 8px 0; gap: 6px; }',
      '.x__row { height: 22px; border-radius: 4px; gap: 6px; }',
      '.x__empty { padding: 24px 12px; }',
      '</style>',
    ].join('\n')
    const result = scanPanelContract({ 'clean.vue': clean })
    expect(result.hits).toEqual([])
    expect(result.total).toBe(0)
  })

  it('违规夹具按 8 项度量逐项报出', () => {
    const dirty = [
      '<template><div class="x">',
      '<div class="x__header"><span class="x__title">标题</span></div>',
      '<div class="x__search-row"></div>',
      '<div class="x__row"></div>',
      '<div class="x__empty">运行记录里还没有任何一轮：请先回主窗点击运行等待完成后查看。</div>',
      '</div></template>',
      '<style scoped>',
      '.x__header { height: 34px; }',
      '.x__title { font-size: 13px; }',
      '.x__btn { height: 28px; padding: 1px 7px; border-radius: 6px; }',
      '.x__search-row { padding: 8px 10px; margin: 8px 10px; }',
      '.x__row { height: 26px; }',
      '.x__empty { border-radius: 8px; gap: 8px; }',
      '</style>',
    ].join('\n')
    const result = scanPanelContract({ 'dirty.vue': dirty })
    const metrics = new Set(result.hits.map((h) => h.metric))
    for (const key of CONTRACT_KEYS) expect(metrics.has(key)).toBe(true)
    expect(result.hits.every((h) => h.file === 'dirty.vue')).toBe(true)
    expect(result.byFile['dirty.vue'].length).toBe(result.total)
    expect(result.hits.every((h) => typeof h.line === 'number' && h.line >= 1)).toBe(true)
  })

  it('真实旧面板存在命中，且 8 项度量全部被真实面板触发', () => {
    const sources = readPanelSources()
    const result = scanPanelContract(sources)
    const summary: Record<string, number> = {}
    for (const [file, hits] of Object.entries(result.byFile)) summary[file] = hits.length
    console.log('[C2] panel contract hits by file:', JSON.stringify(summary))

    expect(result.files.length).toBeGreaterThanOrEqual(6)
    expect(result.total).toBeGreaterThanOrEqual(1)
    for (const rel of PANEL_FILES) expect(result.byFile[rel]).toBeDefined()
    expect(result.byFile['src/ui-NodeLibraryPanel.vue'].length).toBeGreaterThan(0)
    expect(result.byFile['src/ui-NodePackagesPanel.vue'].length).toBeGreaterThan(0)
    expect(result.byFile['src/ui-LogPanel.vue'].length).toBeGreaterThan(0)
    expect(result.byFile['src/ui-GenesPanel.vue'].length).toBeGreaterThan(0)
    expect(result.byFile['src/ui-MarketPanel.vue'].length).toBeGreaterThan(0)

    const metrics = new Set(result.hits.map((h) => h.metric))
    for (const key of CONTRACT_KEYS) expect(metrics.has(key)).toBe(true)

    const hitFiles = Object.keys(result.byFile).filter((f) => result.byFile[f].length > 0)
    expect(hitFiles.length).toBeGreaterThanOrEqual(5)
    for (const hit of result.hits) {
      expect(hit.file).toBeTruthy()
      expect(hit.actual).toBeTruthy()
      expect(hit.expected).toBeTruthy()
      expect(hit.line).toBeGreaterThanOrEqual(1)
    }

    // 记录基线，供 C3/C4 迁移后断言命中数下降/归零；默认只读不写盘。
    if (process.env.C2_WRITE_BASELINE === '1') {
      const baselineDir = path.join(process.cwd(), '.scratch', 'verify-aziya', '221953-C2')
      mkdirSync(baselineDir, { recursive: true })
      writeFileSync(path.join(baselineDir, 'hits-baseline.json'), JSON.stringify({
        total: result.total,
        byFile: summary,
        hits: result.hits,
      }, null, 2), 'utf8')
    }
  })
})
