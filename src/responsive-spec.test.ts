/**
 * responsive-spec.test.ts — 多端适配规范与窗口尺寸层守卫（批次 0）。
 *
 * 守三件事：
 * 1) 断点/触控/验收视口常量自洽，且与 `docs/responsive-spec.md` 同步（改一处漏另一处即红）；
 * 2) 四类窗口的尺寸规划：桌面足够大时与旧尺寸逐像素相同（桌面外观 0 改动），小屏按工作区夹取；
 * 3) 主进程/浏览器窗不再写死挡住窄屏的尺寸；页面级 @media 宽度断点只用规范档（除两处遗留白名单）。
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import {
  BASELINE_VIEWPORTS,
  BREAKPOINTS,
  MIN_VIEWPORT,
  TOUCH_TARGET,
  layoutTierOf,
} from './core-responsive.ts'
import { WINDOW_METRICS, planWindow, type WindowKind, type WorkArea } from './core-window-metrics.ts'

const ROOT = path.resolve(__dirname, '..')
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8')

/** 页面级宽度断点允许值：规范三档边界（含 1023 作为 max-width 写法） */
const ALLOWED_MEDIA_WIDTHS = new Set<number>([
  BREAKPOINTS.compactMax,
  BREAKPOINTS.mediumMin,
  BREAKPOINTS.wideMin - 1,
  BREAKPOINTS.wideMin,
])

/** 批次 2 已收编全部遗留断点：页面级宽度断点不再允许任何白名单例外 */
const LEGACY_MEDIA_WIDTHS: Record<string, number[]> = {}

/** 抽出 CSS/模板文本里 @media 条件中的宽度数值（min-width / max-width） */
function collectMediaWidths(css: string): number[] {
  const out: number[] = []
  const mediaRe = /@media([^{]*)\{/g
  let m: RegExpExecArray | null
  while ((m = mediaRe.exec(css))) {
    const cond = m[1] || ''
    const widthRe = /(?:min|max)-width:\s*([0-9.]+)px/g
    let w: RegExpExecArray | null
    while ((w = widthRe.exec(cond))) out.push(Number(w[1]))
  }
  return out
}

function listStyleFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name)
    if (statSync(abs).isDirectory()) listStyleFiles(abs, acc)
    else if (/\.(css|vue|html)$/.test(name)) acc.push(abs)
  }
  return acc
}

const AREAS: Record<string, WorkArea> = {
  desktop: { x: 0, y: 0, width: 1920, height: 1040 },
  laptop: { x: 0, y: 0, width: 1366, height: 728 },
  tablet: { x: 0, y: 0, width: 768, height: 1024 },
  phone: { x: 0, y: 0, width: 390, height: 844 },
  floor: { x: 0, y: 0, width: 360, height: 640 },
  tiny: { x: 0, y: 0, width: 320, height: 480 },
}
const KINDS: WindowKind[] = ['splash', 'normal', 'aux', 'browser']

describe('多端适配规范 · 断点与基线', () => {
  it('三档断点连续且互不重叠，layoutTierOf 与边界一致', () => {
    expect(BREAKPOINTS.mediumMin).toBe(BREAKPOINTS.compactMax + 1)
    expect(BREAKPOINTS.wideMin).toBeGreaterThan(BREAKPOINTS.mediumMin)
    expect(layoutTierOf(360)).toBe('compact')
    expect(layoutTierOf(BREAKPOINTS.compactMax)).toBe('compact')
    expect(layoutTierOf(BREAKPOINTS.mediumMin)).toBe('medium')
    expect(layoutTierOf(BREAKPOINTS.wideMin - 1)).toBe('medium')
    expect(layoutTierOf(BREAKPOINTS.wideMin)).toBe('wide')
    expect(layoutTierOf(1180)).toBe('wide')
  })

  it('验收基准视口 / 底线 / 触控目标固定', () => {
    expect(BASELINE_VIEWPORTS.map((v) => `${v.width}x${v.height}`)).toEqual(['390x844', '768x1024', '1180x800'])
    expect(MIN_VIEWPORT).toEqual({ width: 360, height: 640 })
    expect(TOUCH_TARGET).toBe(44)
  })

  it('docs/responsive-spec.md 与常量表同步', () => {
    expect(existsSync(path.join(ROOT, 'docs/responsive-spec.md'))).toBe(true)
    const doc = read('docs/responsive-spec.md')
    expect(doc).toContain(`BREAKPOINTS.compactMax = ${BREAKPOINTS.compactMax}`)
    expect(doc).toContain(`BREAKPOINTS.mediumMin = ${BREAKPOINTS.mediumMin}`)
    expect(doc).toContain(`BREAKPOINTS.wideMin = ${BREAKPOINTS.wideMin}`)
    expect(doc).toContain(`TOUCH_TARGET = ${TOUCH_TARGET}`)
    for (const v of BASELINE_VIEWPORTS) expect(doc).toContain(`| ${v.id} | ${v.width}×${v.height} |`)
    expect(doc).toContain(`| floor | ${MIN_VIEWPORT.width}×${MIN_VIEWPORT.height} |`)
    for (const kind of KINDS) {
      const m = WINDOW_METRICS[kind]
      expect(doc).toContain(`| ${kind} | ${m.prefer.width}×${m.prefer.height} | ${m.min.width}×${m.min.height} |`)
    }
    // 桌面外观约束（2026-12-25 用户拍板）：≥1024 不动
    expect(doc).toContain('≥1024')
  })
})

describe('窗口尺寸层 · planWindow', () => {
  it('桌面足够大：初始尺寸与旧常量逐像素相同（桌面外观 0 改动）', () => {
    const d = AREAS.desktop
    expect(planWindow('splash', d)).toEqual({ width: 720, height: 420, minWidth: 720, minHeight: 420 })
    expect(planWindow('normal', d)).toEqual({ width: 1180, height: 800, minWidth: 360, minHeight: 640 })
    expect(planWindow('aux', d)).toEqual({ width: 1040, height: 760, minWidth: 360, minHeight: 480 })
    expect(planWindow('browser', d)).toEqual({ width: 1280, height: 860, minWidth: 360, minHeight: 420 })
  })

  it('1366×728 笔记本：主窗高度按工作区收，不再超出屏幕', () => {
    expect(planWindow('normal', AREAS.laptop)).toEqual({ width: 1180, height: 728, minWidth: 360, minHeight: 640 })
  })

  it('768×1024 平板竖屏：主窗可缩进 768 宽，最小尺寸下沉到 360×640', () => {
    const t = AREAS.tablet
    expect(planWindow('splash', t)).toEqual({ width: 720, height: 420, minWidth: 720, minHeight: 420 })
    expect(planWindow('normal', t)).toEqual({ width: 768, height: 800, minWidth: 360, minHeight: 640 })
    expect(planWindow('aux', t)).toEqual({ width: 768, height: 760, minWidth: 360, minHeight: 480 })
    expect(planWindow('browser', t)).toEqual({ width: 768, height: 860, minWidth: 360, minHeight: 420 })
  })

  it('390×844 手机：启动屏收窄到 358 宽（两侧 16px 边距），主窗/辅助窗/浏览器窗都按屏宽夹取', () => {
    const p = AREAS.phone
    expect(planWindow('splash', p)).toEqual({ width: 358, height: 420, minWidth: 358, minHeight: 420 })
    expect(planWindow('normal', p)).toEqual({ width: 390, height: 800, minWidth: 360, minHeight: 640 })
    expect(planWindow('aux', p)).toEqual({ width: 390, height: 760, minWidth: 360, minHeight: 480 })
    expect(planWindow('browser', p)).toEqual({ width: 390, height: 844, minWidth: 360, minHeight: 420 })
  })

  it('工作区小于底线 360×640 时，最小尺寸跟着工作区夹取（不出现「最小比屏还大」）', () => {
    expect(planWindow('normal', AREAS.tiny)).toEqual({ width: 320, height: 480, minWidth: 320, minHeight: 480 })
    expect(planWindow('normal', AREAS.floor)).toEqual({ width: 360, height: 640, minWidth: 360, minHeight: 640 })
  })

  it('不变量：任何窗口任何工作区下，尺寸/最小尺寸都不超出工作区且最小 ≤ 初始', () => {
    for (const area of Object.values(AREAS)) {
      for (const kind of KINDS) {
        const p = planWindow(kind, area)
        expect(p.width, `${kind}@${area.width}×${area.height} width`).toBeLessThanOrEqual(area.width)
        expect(p.height, `${kind}@${area.width}×${area.height} height`).toBeLessThanOrEqual(area.height)
        expect(p.minWidth).toBeLessThanOrEqual(p.width)
        expect(p.minHeight).toBeLessThanOrEqual(p.height)
        expect(p.width).toBeGreaterThan(0)
        expect(p.height).toBeGreaterThan(0)
      }
    }
  })
})

describe('窗口尺寸层 · 主进程接线', () => {
  it('主进程四类窗口尺寸全部走 core-window-metrics，不再写死挡住窄屏的 900×600 / 720 最小尺寸', () => {
    const main = read('src/sys-electron-main.ts')
    expect(main).toContain("import { planWindow } from './core-window-metrics.ts'")
    expect(main).toContain("planWindow('splash'")
    expect(main).toContain("planWindow('normal'")
    expect(main).toContain("planWindow('aux'")
    expect(main).toContain('screen.getDisplayMatching')
    expect(main).not.toMatch(/NORMAL_MIN\s*=\s*\{\s*width:\s*900/)
    expect(main).not.toMatch(/minWidth:\s*(?:720|900)\b/)
    expect(main).not.toMatch(/minHeight:\s*(?:600)\b/)
  })

  it('壳内浏览器独立窗走 core-window-metrics，最小宽度不再写死 640', () => {
    const browser = read('src/sys-shell-browser-window.ts')
    expect(browser).toContain("import { planWindow } from './core-window-metrics.ts'")
    expect(browser).toContain("planWindow('browser'")
    expect(browser).not.toMatch(/minWidth:\s*640\b/)
  })
})

describe('页面级 @media 宽度断点约束', () => {
  it('只用规范档位（批次 2 已收编 820 / 480 遗留断点，白名单清零）', () => {
    const files = listStyleFiles(path.join(ROOT, 'src'))
    const violations: string[] = []
    for (const abs of files) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/')
      const legacy = LEGACY_MEDIA_WIDTHS[rel] || []
      for (const w of collectMediaWidths(readFileSync(abs, 'utf8'))) {
        if (ALLOWED_MEDIA_WIDTHS.has(w) || legacy.includes(w)) continue
        violations.push(`${rel}:${w}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('解析器不是空转：非规范断点会被抓出来，多条件取全部宽度', () => {
    expect(collectMediaWidths('@media (max-width: 500px) {}')).toEqual([500])
    expect(collectMediaWidths('@media (min-width: 640px) and (max-width: 1023px) {}')).toEqual([640, 1023])
    const files = listStyleFiles(path.join(ROOT, 'src')).filter((f) => /\.(css|vue|html)$/.test(f))
    expect(files.length).toBeGreaterThan(20)
  })
})

describe('批次 1 · 壳骨架窄屏分支（纯函数）', () => {
  it('停靠侧栏宽度夹取：桌面原样、平板 ≤220、手机单栏优先', async () => {
    const mod: any = await import('./core-responsive.ts')
    expect(typeof mod.clampDockSideWidth).toBe('function')
    const { clampDockSideWidth } = mod as { clampDockSideWidth: (base: number, w: number) => number }
    expect(clampDockSideWidth(380, 1280)).toBe(380)
    expect(clampDockSideWidth(380, 1024)).toBe(380)
    expect(clampDockSideWidth(380, 768)).toBe(220)
    expect(clampDockSideWidth(180, 768)).toBe(180)
    expect(clampDockSideWidth(200, 390)).toBeLessThanOrEqual(176)
    expect(clampDockSideWidth(200, 360)).toBeLessThanOrEqual(162)
    expect(clampDockSideWidth(100, 390)).toBe(100)
  })

  it('Compact 停靠列宽分配：单侧 ≤72% 且中列保底 120，两侧平分，宽屏不干预', async () => {
    const mod: any = await import('./core-responsive.ts')
    expect(typeof mod.compactDockColumnWidths).toBe('function')
    const { compactDockColumnWidths } = mod as {
      compactDockColumnWidths: (sides: Array<'left' | 'right' | 'mid'>, w: number) => number[] | null
    }
    expect(compactDockColumnWidths(['mid'], 390)).toBeNull()
    expect(compactDockColumnWidths(['left', 'mid'], 768)).toBeNull()
    const one = compactDockColumnWidths(['left', 'mid'], 390)
    expect(one).toEqual([270, 120])
    expect(one![0] + one![1]).toBeLessThanOrEqual(390)
    const floor = compactDockColumnWidths(['left', 'mid'], 360)
    expect(floor).toEqual([240, 120])
    const both = compactDockColumnWidths(['left', 'mid', 'right'], 390)
    expect(both![1]).toBeGreaterThanOrEqual(120)
    expect(both!.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(390)
  })
})

describe('批次 1 · 壳骨架窄屏分支（接线守卫）', () => {
  it('顶栏 AppTopShell：<1024 双行栅格、<640 收起次要控件', () => {
    const top = read('src/ui-AppTopShell.vue')
    const style = top.slice(top.indexOf('<style'))
    // <1024：两行（left/right 一行 + center 独占一行）
    expect(style).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.ws-topbar\s*\{[\s\S]*?grid-template-areas:\s*["']left right["']\s*["']center center["']/)
    expect(style).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.ws-topbar\s*\{[\s\S]*?height:\s*auto/)
    expect(style).toMatch(/\.ws-topbar__left\s*\{\s*grid-area:\s*left/)
    expect(style).toMatch(/\.ws-topbar__center\s*\{[^}]*grid-area:\s*center/)
    // <640：日志胶囊限宽、活动提示让位
    expect(style).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.ws-topbar__logcap[^{]*\{[^}]*max-width:/)
  })

  it('全局报错页 index.html：<1024 收内边距、<640 顶栏隐藏非必要钮与文字', () => {
    const html = read('src/index.html')
    expect(html).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.oa-fatal-main\s*\{[^}]*padding:/)
    expect(html).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.oa-fatal-topbar__acts\s*\{[^}]*display:\s*none/)
    expect(html).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.oa-fatal-topbar__mirror\s*\{[^}]*display:\s*none/)
    expect(html).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.an-node-error__actions\s*\{[^}]*flex-wrap:\s*wrap/)
  })

  it('辅助窗与浮层 App.vue：<1024 侧栏收窄、<640 侧栏改顶部横排、拖放卡内边距自适应', () => {
    const app = read('src/App.vue')
    expect(app).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.azb-aux__rail\s*\{[^}]*flex:\s*0 0 (112|120|96)px/)
    expect(app).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-aux\s*\{[^}]*flex-direction:\s*column/)
    expect(app).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-aux__rail\s*\{[^}]*flex-direction:\s*row/)
    expect(app).toContain('clamp(20px, 6vw, 40px) clamp(20px, 8vw, 56px)')
  })

  it('编排画布：<1024 默认收起左右栏、面板浮层覆盖、遮罩点击收起', () => {
    const canvas = read('src/node-canvas-panel.ts')
    expect(canvas).toContain("from './core-responsive.ts'")
    expect(canvas).toContain('layoutTierOf')
    expect(canvas).toContain('const narrowViewport = ref(')
    expect(canvas).toMatch(/showLeftPanel = ref\(!narrowViewport\.value\)/)
    expect(canvas).toMatch(/showRightPanel = ref\(!narrowViewport\.value\)/)
    expect(canvas).toContain('alpha-canvas-panel-root')
    expect(canvas).toContain('canvas-narrow-scrim')
    expect(canvas).toContain('position:relative')
    const skin = read('src/node-cap-board-skin.css')
    expect(skin).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.alpha-canvas-panel-root \.az-side\s*\{[^}]*position:\s*absolute/)
    expect(skin).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.canvas-narrow-scrim\s*\{[^}]*display:\s*block/)
  })

  it('应用态停靠：侧栏宽度走夹取、<640 自动收起两侧并在展开时按单栏分配、store 支持显式设置', () => {
    const dock = read('src/AppDockLayout.vue')
    expect(dock).toContain('clampDockSideWidth')
    expect(dock).toContain('compactDockColumnWidths')
    expect(dock).toContain('setAppZoneCollapsed')
    expect(dock).toContain('ensureCompactCollapse')
    const store = read('src/ui-store.ts')
    expect(store).toContain('function setAppZoneCollapsed')
    const css = read('src/core-app-dock-theme.css')
    expect(css).toMatch(/@media \(max-width: 1023px\), \(pointer: coarse\)\s*\{[\s\S]*?\.dv-sash::before\s*\{[\s\S]*?left:\s*-20px/)
  })

  it('docs/responsive-spec.md 记录批次 1 落地', () => {
    const doc = read('docs/responsive-spec.md')
    expect(doc).toContain('## 5. 批次 1 落地记录')
    expect(doc).toContain('clampDockSideWidth')
    expect(doc).toContain('alpha-canvas-panel-root')
  })
})

describe('批次 2 · 整页窄屏分支（接线守卫）', () => {
  it('设置页：<1024 侧栏收窄、内容内边距收紧；<640 侧栏改顶部横排、隐藏拖手、行/网格单列', () => {
    const css = read('src/node-alpha-settings.css')
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.alpha-settings__sidebar\s*\{[^}]*max-width:\s*200px/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.alpha-settings__content\s*\{[^}]*padding-inline:\s*(?:16|20)px/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings-dialog\s*\{[^}]*flex-direction:\s*column/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__sidebar\s*\{[^}]*flex-direction:\s*row/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__sidebar\s*\{[^}]*width:\s*auto\s*!important/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__categories\s*\{[^}]*flex-direction:\s*row/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__resizer\s*\{[^}]*display:\s*none/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__row\s*\{[^}]*flex-wrap:\s*wrap/)
    expect(css).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.alpha-settings__sc-row[^{]*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
  })

  it('聊天工作台：<1024 单列主区 + 左右栏改抽屉、开关桌面隐藏；<640 隐藏副标题', () => {
    const vue = read('src/ui-ChatWorkbench.vue')
    expect(vue).toContain('cw__drawer-btn')
    expect(vue).toMatch(/const drawer = ref<[^>]+>\(null\)/)
    expect(vue).toContain("drawer === 'rail'")
    expect(vue).toContain("drawer === 'params'")
    const css = read('src/ui-chat-workbench.css')
    expect(css).toMatch(/\.cw__drawer-btn\s*\{[^}]*display:\s*none/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.cw__drawer-btn\s*\{[^}]*display:\s*inline-flex/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.cw__body\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.cw__rail,\s*\.cw__params\s*\{[^}]*position:\s*absolute/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.cw__params\s*\{[^}]*right:\s*0/)
    expect(css).toMatch(/\.cw__rail\.is-open,\s*\.cw__params\.is-open\s*\{[^}]*display:\s*flex/)
    expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.cw__bar-note\s*\{[^}]*display:\s*none/)
  })

  it('AI 浏览器：820 断点收编；<1024 侧栏展开宽度夹取；<640 隐藏低频图标、地址栏站点名限宽、主页目录单列', () => {
    const vue = read('src/ui-ShellBrowserView.vue')
    expect(vue).not.toContain('@media (max-width: 820px)')
    expect(vue).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.azb-rail--open\s*\{[^}]*width:\s*min\(/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-bar \.azb-icon-btn\s*\{[^}]*display:\s*none/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-addr__site\s*\{[^}]*max-width:\s*(?:72|84|96)px/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-home__catalog\s*\{[^}]*grid-template-columns:\s*1fr/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.azb-home__settings\s*\{[^}]*left:\s*10px/)
  })

  it('日志页：<640 隐藏节点/页面列、行高放开、消息两行折行、端口页签提示隐藏', () => {
    const vue = read('src/ui-LogPanel.vue')
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.log-panel__node,\s*\.log-panel__page\s*\{[^}]*display:\s*none/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.log-panel__row\s*\{[^}]*height:\s*auto\s*!important/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.log-panel__msg\s*\{[^}]*-webkit-line-clamp:\s*2/)
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.log-panel__tabs-hint\s*\{[^}]*display:\s*none/)
  })

  it('助手摘要：480 断点收编为 639（<640 操作钮纵向）', () => {
    const vue = read('src/ui-AssistantSummary.vue')
    expect(vue).not.toContain('max-width: 480px')
    expect(vue).toMatch(/@media \(max-width: 639px\)\s*\{[\s\S]*?\.asum__acts\s*\{[^}]*flex-direction:\s*column/)
  })

  it('docs/responsive-spec.md 记录批次 2 落地与遗留断点清零', () => {
    const doc = read('docs/responsive-spec.md')
    expect(doc).toContain('## 6. 批次 2 落地记录')
    expect(doc).toContain('cw__drawer-btn')
    expect(doc).toContain('遗留断点清零')
  })
})
