// @vitest-environment node
/**
 * ui-panel-frame-c4.test.ts — C4：剩余面板迁入 ui-panel-frame 的验收与「禁止再自写」守卫。
 * 范围 = C2 契约 6 面板 + 右侧栏三件（ui-RightPanel 主体 / ui-RightSidePanel 转发壳 / ui-RailPanel 占位）。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanPanelContract, type PanelMetricKey } from './ui-panel-contract.ts'

const CONTRACT_PANELS = [
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-NodePackagesPanel.vue',
  'src/ui-LogPanel.vue',
  'src/ui-GenesPanel.vue',
  'src/ui-MarketPanel.vue',
  'src/ui-PortBusPanel.vue',
] as const

const RIGHT_PANEL_FILES = [
  'src/ui-RightPanel.vue',
  'src/ui-RightSidePanel.vue',
  'src/ui-RailPanel.vue',
] as const

const PANEL_FILES = [...CONTRACT_PANELS, ...RIGHT_PANEL_FILES] as const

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

type FrameFeature = 'header' | 'title' | 'action' | 'search' | 'empty' | 'row'

const FRAME_COMPONENT: Record<FrameFeature, string> = {
  header: 'PanelFrameHeader',
  title: 'PanelFrameTitle',
  action: 'PanelFrameActionButton',
  search: 'PanelFrameSearchRow',
  empty: 'PanelFrameEmpty',
  row: 'PanelFrameRow',
}

const FEATURES = Object.keys(FRAME_COMPONENT) as FrameFeature[]

interface PanelAdoption {
  /** 必须真实 import 并在模板里用到的共享件类别 */
  readonly uses: readonly FrameFeature[]
  /** 无该要素时逐项列明豁免理由（不许整块泛白名单） */
  readonly exempt?: Partial<Record<FrameFeature, string>>
  /** 必须 import 并使用 panelFrameStyle / panelFrameClass 共享样式函数 */
  readonly usesStyle?: boolean
  /** 整文件不属于面板内容件（如纯转发壳）时的唯一理由 */
  readonly wholeExempt?: string
}

const ADOPTION: Record<(typeof PANEL_FILES)[number], PanelAdoption> = {
  'src/ui-NodeLibraryPanel.vue': {
    uses: ['header', 'search', 'empty'],
    exempt: {
      title: '头部内容是一排页签按钮（无独立面板标题文本）',
      action: '头部动作沿用规范件 .azb__btn--ico 图标钮（C3 既有迁移口径，非自写尺寸）',
      row: '条目是多行卡（名称 / 分类 / 简介），非 22px 单行行高',
    },
  },
  'src/ui-NodePackagesPanel.vue': {
    uses: ['header', 'title', 'action', 'search', 'empty', 'row'],
  },
  'src/ui-LogPanel.vue': {
    uses: ['header', 'search', 'action', 'empty'],
    exempt: {
      title: '头部槽放的是「事件日志 / 运行端口」两枚页签，无独立标题文本',
      row: '事件日志按原版 Houdini 六列表格逐行渲染（<table><tr>），不能套 22px 单行 PanelFrameRow',
    },
  },
  'src/ui-GenesPanel.vue': {
    uses: ['title', 'action', 'empty'],
    exempt: {
      header: '共享展示内容件（宿主 Board 页签 / 群聊右栏提供外壳），无头部行',
      search: '搜索由宿主页签的全局搜索框提供，过滤后的 genes 由 host 喂入，本件无搜索行',
      row: '条目是含元信息行与可展开正文的多行卡，非 22px 单行',
    },
    usesStyle: true,
  },
  'src/ui-MarketPanel.vue': {
    uses: ['action', 'empty'],
    exempt: {
      header: '内容件：头部归宿主 SidePanel / BoardShell，本件不自写头部',
      title: '无独立面板标题元素，标题归宿主头部',
      search: '列表已由宿主 query 过滤，本件无搜索行（QD4 已撤）',
      row: '条目是名称行 + meta + 描述的多行卡，非 22px 单行',
    },
  },
  'src/ui-PortBusPanel.vue': {
    uses: [],
    exempt: {
      header: '仅一排族点 + 普通下拉（挂在宿主标题栏动作槽），无自带头部行',
      title: '无标题文本（组件只画族点 / 下拉）',
      action: '无动作钮（点开与选择由 PortFamilyMenu 承载）',
      search: '无搜索行（宿主页面负责检索，本件只出族点与下拉）',
      empty: '无空态（没有输入族时整块不渲染，不摆假控件）',
      row: '无单行列表（只渲染一排族点，不是列表行）',
    },
    usesStyle: true,
  },
  'src/ui-RightPanel.vue': {
    uses: ['title', 'action', 'search', 'empty', 'row'],
    exempt: {
      header: '头部行归共用 BoardShell（.azb__head 头部槽），本面板不自写头部结构',
    },
    usesStyle: true,
  },
  'src/ui-RightSidePanel.vue': {
    uses: [],
    wholeExempt: '纯转发适配壳（模板仅 <RightPanel/> 一块，无自有头部 / 搜索 / 空态 / 尺寸）；属性与端口面板主体在 ui-RightPanel.vue',
  },
  'src/ui-RailPanel.vue': {
    uses: ['title', 'empty'],
    exempt: {
      header: '编辑态占位面板无面板头部行（标题在占位框内居中展示，直接用 PanelFrameTitle）',
      search: '无搜索行（占位面板只显示栏名与拖入提示）',
      action: '无动作钮（占位面板没有可触发动作）',
      row: '无列表行（占位只有标题 + 拖入提示）',
    },
    usesStyle: true,
  },
}

function readSources(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rel of PANEL_FILES) out[rel] = readFileSync(path.resolve(process.cwd(), rel), 'utf8')
  return out
}

function importedFromFrame(src: string): Set<string> {
  const m = /import\s*\{([^}]*)\}\s*from\s*['"]\.\/ui-panel-frame\.ts['"]/.exec(src)
  const names = new Set<string>()
  if (!m) return names
  for (const part of m[1].split(',')) {
    const name = part.trim().split(/\s+as\s+/)[0]?.trim()
    if (name) names.add(name)
  }
  return names
}

function usedInSource(src: string, ident: string): boolean {
  const re = new RegExp(`<${ident}\\b|\\b${ident}\\s*\\(`, 'g')
  return (src.match(re) || []).length > 0
}

/** 原生标签（非 PanelFrame* 共享件）上仍挂自写头部 / 空态 / 搜索行结构的命中行 */
function selfWrittenStructureHits(src: string): string[] {
  const hits: string[] = []
  const tagRe = /<([a-zA-Z][\w-]*)\b[^>]*\bclass="([^"]*)"/g
  // 按类名 token 判：__head 不算（预览卡/运行记录/市场条目的卡片头）；dialog 弹层头部（defdialog）不是面板头部行
  const structure = /(?:^|\s)[\w-]*__(?:header|empty|state|search-row|searchrow)$/
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(src)) !== null) {
    if (/^PanelFrame/.test(m[1])) continue
    // 弹层（defdialog 等）的头部属于模态框，不是面板头部行
    for (const token of m[2].trim().split(/\s+/)) {
      if (!structure.test(token)) continue
      if (/dialog/.test(token)) continue
      hits.push(m[0].replace(/\s+/g, ' ').slice(0, 120))
    }
  }
  return hits
}

function injectProbe(src: string): string {
  const emptyTag = '<div class="probe__empty">这是一段用来确认守卫会报出很长空态说明文字超过十四个字的样本</div>'
  const tplClose = src.lastIndexOf('</template>')
  const withTpl = tplClose >= 0 ? src.slice(0, tplClose) + emptyTag + '\n' + src.slice(tplClose) : src + '\n' + emptyTag
  const probeStyle = [
    '<style scoped>',
    '.probe__header { height: 33px; }',
    '.probe__title { font-size: 13px; }',
    '.probe__btn { height: 30px; padding: 3px 5px; }',
    '.probe__search-row { height: 31px; padding: 7px 9px; margin: 4px 0; }',
    '.probe__row { height: 30px; }',
    '.probe__card { border-radius: 9px; }',
    '.probe__list { gap: 9px; }',
    '</style>',
  ].join('\n')
  return withTpl + '\n' + probeStyle + '\n'
}

describe('C4 四面板迁移后 scanPanelContract 命中归零', () => {
  it('全部 6+ 面板源文件命中=0（迁移前基线 Genes 22 / Market 1 / PortBus 0 / Right 16 / RightSide 0 / Rail 1）', () => {
    const result = scanPanelContract(readSources())
    const summary: Record<string, number> = {}
    for (const [file, hits] of Object.entries(result.byFile)) summary[file] = hits.length
    console.log('[C4] panel contract hits by file:', JSON.stringify(summary))

    expect(result.files).toEqual([...PANEL_FILES])
    expect(result.total).toBe(0)
    for (const rel of PANEL_FILES) expect(result.byFile[rel], rel).toEqual([])
  })

  it('8 项度量（含自写 headerHeight / emptyState）在面板中逐项均为 0', () => {
    const result = scanPanelContract(readSources())
    const byMetric: Record<string, number> = {}
    for (const key of CONTRACT_KEYS) byMetric[key] = result.hits.filter((h) => h.metric === key).length
    expect(byMetric).toEqual(Object.fromEntries(CONTRACT_KEYS.map((k) => [k, 0])))
    expect(result.hits.filter((h) => h.metric === 'headerHeight' || h.metric === 'emptyState')).toEqual([])
  })
})

describe('C4 禁止再自写守卫：面板必须走 ui-panel-frame 共享件', () => {
  it('每个面板都 import ui-panel-frame，所用共享件真实出现；未用类别逐项列明豁免理由（不泛白名单）', () => {
    const sources = readSources()
    for (const rel of PANEL_FILES) {
      const src = sources[rel]
      const spec = ADOPTION[rel]
      expect(spec, rel).toBeTruthy()

      if (spec.wholeExempt) {
        expect(spec.wholeExempt.trim().length, `${rel} 整文件豁免必须写理由`).toBeGreaterThan(8)
        expect(spec.uses, `${rel} 整文件豁免不得再声明用件`).toEqual([])
        expect(src, `${rel} 整文件豁免件不得自写面板结构`).not.toMatch(/<PanelFrame/)
        continue
      }

      expect(src, rel).toContain("from './ui-panel-frame.ts'")
      const imported = importedFromFrame(src)
      expect(imported.size, `${rel} 必须从 ui-panel-frame import 共享件`).toBeGreaterThan(0)

      for (const feature of FEATURES) {
        const comp = FRAME_COMPONENT[feature]
        if (spec.uses.includes(feature)) {
          expect(imported.has(comp), `${rel} 必须 import ${comp}`).toBe(true)
          expect(new RegExp(`<${comp}\\b`).test(src), `${rel} 必须在模板使用 <${comp}>`).toBe(true)
        } else {
          const reason = spec.exempt?.[feature]
          expect(reason, `${rel} 缺少 ${comp} 时必须在测试中逐项写明豁免理由`).toBeTruthy()
          expect(String(reason).trim().length, `${rel} ${comp} 豁免理由过短`).toBeGreaterThan(6)
          expect(imported.has(comp), `${rel} 已豁免 ${comp} 不应再裸 import`).toBe(false)
        }
      }

      if (spec.usesStyle) {
        const styleHelpers = ['panelFrameStyle', 'panelFrameClass'].filter((n) => imported.has(n))
        expect(styleHelpers.length, `${rel} 必须 import panelFrameStyle/panelFrameClass`).toBeGreaterThan(0)
        expect(styleHelpers.some((n) => usedInSource(src, n) && new RegExp(`\\b${n}\\(`).test(src)), `${rel} 必须真实调用共享样式函数`).toBe(true)
      }

      // 禁止只 import 不用：至少一枚共享组件或共享样式真实落地
      expect(spec.uses.length > 0 || spec.usesStyle === true, `${rel} 至少使用一枚共享件或共享样式`).toBe(true)
      for (const feature of spec.uses) {
        expect(usedInSource(src, FRAME_COMPONENT[feature]), `${rel} ${FRAME_COMPONENT[feature]} 必须真实使用`).toBe(true)
      }
    }
  })

  it('6 个 C2 契约面板 + 右侧栏三件：源码不再自写原生 __header/__empty/__state/搜索行结构', () => {
    const sources = readSources()
    for (const rel of PANEL_FILES) {
      expect(selfWrittenStructureHits(sources[rel]), rel).toEqual([])
    }
    // 真实空态必须挂在共享 PanelFrameEmpty 上（Genes 四态 / Market / Right / Rail / C3 三面板）
    for (const rel of ['src/ui-GenesPanel.vue', 'src/ui-MarketPanel.vue', 'src/ui-RightPanel.vue', 'src/ui-RailPanel.vue']) {
      expect(sources[rel], rel).toMatch(/<PanelFrameEmpty\b/)
    }
  })
})

describe('C4 反向夹具：注入自写尺寸样式时扫描器必判红', () => {
  it('往任一面板注入自写 header/empty/搜索行/按钮/行高/标题/圆角/间距 → scanPanelContract 按 8 项度量逐项报出', () => {
    const sources = readSources()
    for (const rel of PANEL_FILES) {
      const injected = { [rel]: injectProbe(sources[rel]) }
      const result = scanPanelContract(injected)
      const metrics = new Set(result.hits.map((h) => h.metric))
      for (const key of CONTRACT_KEYS) {
        expect(metrics.has(key), `${rel} 注入夹具未报出 ${key}`).toBe(true)
      }
      expect(result.total, `${rel} 注入夹具应报出命中`).toBeGreaterThanOrEqual(CONTRACT_KEYS.length)
      expect(result.hits.every((h) => h.file === rel)).toBe(true)
      expect(result.hits.every((h) => typeof h.line === 'number' && h.line >= 1)).toBe(true)
    }
  })

  it('往任一面板注入原生自写 __header/__empty/搜索行结构 → 结构守卫命中', () => {
    for (const rel of PANEL_FILES) {
      const dirty = '<div class="x__header"></div><div class="x__empty">太长太长太长太长太长太长太长太长太长</div><div class="x__search-row"></div>'
      const hits = selfWrittenStructureHits(dirty)
      expect(hits.length, rel).toBeGreaterThanOrEqual(3)
    }
  })
})
