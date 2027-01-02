// H1：四套原版 HDA 外观档登记表（唯一真相源）单测
// 断言：4 档闭表 / 面板变体白名单 / 度量白名单 / 语义 token 映射 / registerHdaAppearanceProfile 纯函数行为
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_APPEARANCE_PROFILES,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_TOKENS,
  HDA_METRIC_WHITELIST,
  HDA_PANEL_VARIANT_IDS,
  HDA_SEMANTIC_TOKEN_ROLES,
  HDA_SHARED_SEMANTIC_TOKENS,
  getHdaAppearanceProfile,
  loadDshProfile,
  isAllowedHdaMetric,
  isAllowedHdaPanelVariant,
  isHdaAppearanceProfileId,
  listHdaAppearanceProfiles,
  registerHdaAppearanceProfile,
  resolveHdaSemanticToken,
  resolveHdaSemanticTokenName,
  validateHdaAppearanceProfile,
  type HdaAppearanceProfileInput,
} from './hda-appearance-registry.ts'
import { isShellTokenColor } from './node-appearance-contract.ts'

const SHELL_TOKEN_RE = /^var\(--an-[a-z0-9-]+\)$/
const PRIVATE_OR_RAW_COLOR_RE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i

describe('H1 四套原版档名闭表', () => {
  it('1. 闭表恰为 dsh / workbuddy / evox / trae 四档，不多不少', () => {
    expect(HDA_APPEARANCE_PROFILE_IDS).toEqual(['dsh', 'workbuddy', 'evox', 'trae'])
    expect(Object.keys(HDA_APPEARANCE_PROFILES).sort()).toEqual(['dsh', 'evox', 'trae', 'workbuddy'])
    expect(listHdaAppearanceProfiles().map((p) => p.id)).toEqual(['dsh', 'workbuddy', 'evox', 'trae'])
    for (const id of ['dsh', 'workbuddy', 'evox', 'trae']) {
      expect(isHdaAppearanceProfileId(id)).toBe(true)
      expect(getHdaAppearanceProfile(id)).toBeTruthy()
    }
    for (const bad of ['fifth', 'deepseek', 'neutral', '', 'DSH', 'unknown']) {
      expect(isHdaAppearanceProfileId(bad)).toBe(false)
      expect(getHdaAppearanceProfile(bad)).toBeNull()
    }
  })

  it('2. 四档均登记真实原版工作流与来源面板节点', () => {
    expect(HDA_APPEARANCE_PROFILES.dsh.workflow).toContain('DSH/workflows/dsh.json')
    expect(HDA_APPEARANCE_PROFILES.dsh.page).toBe('dsh-workflow')
    expect(HDA_APPEARANCE_PROFILES.dsh.sourcePanels).toEqual(
      expect.arrayContaining(['dsh.chat', 'dsh.input', 'dsh.sessions', 'dsh.start']),
    )
    expect(HDA_APPEARANCE_PROFILES.workbuddy.workflow).toContain('WorkBuddy/workflows/workbuddy.json')
    expect(HDA_APPEARANCE_PROFILES.workbuddy.page).toBe('workbuddy')
    expect(HDA_APPEARANCE_PROFILES.workbuddy.sourcePanels).toEqual([
      'wb.conversation-list', 'wb.input-box', 'wb.conversation-content', 'wb.side-panel',
    ])
    expect(HDA_APPEARANCE_PROFILES.evox.workflow).toContain('EvoX/workflows/evox.json')
    expect(HDA_APPEARANCE_PROFILES.evox.page).toBe('evox')
    expect(HDA_APPEARANCE_PROFILES.evox.sourcePanels).toEqual(['evox.sidebar', 'evox.chat', 'evox.files'])
    expect(HDA_APPEARANCE_PROFILES.trae.workflow).toContain('Trae/workflows/trae-solo.json')
    expect(HDA_APPEARANCE_PROFILES.trae.page).toBe('trae-solo')
    expect(HDA_APPEARANCE_PROFILES.trae.sourcePanels).toEqual(
      expect.arrayContaining(['trae.tasks', 'trae.chat', 'trae.editor', 'trae.git', 'trae.terminal']),
    )
  })
})

describe('H1 面板变体白名单', () => {
  it('3. 官方面板变体白名单与壳九型一一对应，规范 HDA 槽位为四型', () => {
    expect(HDA_PANEL_VARIANT_IDS).toEqual([
      'workbench.sourceControl', 'workbench.editor', 'workbench.agentChat',
      'workbench.explorer', 'workbench.terminal', 'workbench.taskList',
      'workbench.context', 'workbench.review', 'workbench.engine',
    ])
    expect(HDA_CANONICAL_SLOTS).toEqual(['sessionList', 'conversation', 'composer', 'context'])
    for (const id of HDA_PANEL_VARIANT_IDS) expect(isAllowedHdaPanelVariant(id)).toBe(true)
    for (const id of HDA_CANONICAL_SLOTS) expect(isAllowedHdaPanelVariant(id)).toBe(true)
    for (const bad of ['workbench.unknown', 'custom.panel', 'dsh.chat', '', 'script']) {
      expect(isAllowedHdaPanelVariant(bad)).toBe(false)
    }
  })

  it('4. 四档 panelVariants 全部落在白名单内；WorkBuddy/Trae 带真实 ctx.panels.* 变体', () => {
    for (const profile of listHdaAppearanceProfiles()) {
      expect(profile.panelVariants.length).toBeGreaterThan(0)
      for (const v of profile.panelVariants) expect(isAllowedHdaPanelVariant(v), `${profile.id}:${v}`).toBe(true)
      expect(new Set(profile.panelVariants).size).toBe(profile.panelVariants.length)
      expect(profile.panelVariants).toEqual(expect.arrayContaining([...HDA_CANONICAL_SLOTS]))
    }
    expect(HDA_APPEARANCE_PROFILES.workbuddy.panelVariants).toEqual(
      expect.arrayContaining(['workbench.taskList', 'workbench.agentChat', 'workbench.context']),
    )
    expect(HDA_APPEARANCE_PROFILES.trae.panelVariants).toEqual(expect.arrayContaining([...HDA_PANEL_VARIANT_IDS]))
  })
})

describe('H1 度量白名单', () => {
  it('5. 度量键 / 枚举 / 壳度量 token 三张白名单均为真实壳档', () => {
    expect(HDA_METRIC_WHITELIST.keys).toEqual([
      'density', 'radius', 'skin',
      'head', 'welcome', 'composer', 'actions', 'empty',
      'gap', 'padding', 'maxWidth', 'width', 'height',
    ])
    expect(HDA_METRIC_WHITELIST.enums.density).toEqual(['compact', 'normal', 'spacious'])
    expect(HDA_METRIC_WHITELIST.enums.skin).toEqual(['compact', 'standard', 'spacious'])
    expect(HDA_METRIC_WHITELIST.enums.radius).toEqual(['none', 'sm', 'md', 'lg', 'xl', 'pill'])
    expect(HDA_METRIC_TOKENS).toEqual(
      expect.arrayContaining([
        '--an-space-1', '--an-space-2', '--an-space-3', '--an-space-4',
        '--an-radius-sm', '--an-radius-md', '--an-radius-lg', '--an-radius-xl', '--an-radius-pill',
        '--an-text-xs', '--an-text-sm', '--an-text-base', '--an-text-lg',
        '--an-widget-h-sm', '--an-widget-h-md', '--an-widget-h', '--an-widget-h-lg',
      ]),
    )
    expect(HDA_METRIC_TOKENS.every((t) => /^--an-[a-z0-9-]+$/.test(t))).toBe(true)
  })

  it('6. 四档 metrics 全部合规，并拒绝裸像素与未知键', () => {
    for (const profile of listHdaAppearanceProfiles()) {
      expect(profile.metrics.density).toBe('normal')
      expect(profile.metrics.radius).toBe('md')
      expect(profile.metrics.skin).toBe('standard')
      for (const [key, value] of Object.entries(profile.metrics)) {
        expect(isAllowedHdaMetric(key, value), `${profile.id}.${key}=${value}`).toBe(true)
      }
    }
    expect(isAllowedHdaMetric('gap', 'var(--an-space-2)')).toBe(true)
    expect(isAllowedHdaMetric('gap', '12px')).toBe(false)
    expect(isAllowedHdaMetric('radius', 'huge')).toBe(false)
    expect(isAllowedHdaMetric('privateMetric', 'normal')).toBe(false)
    expect(isAllowedHdaMetric('gap', 'var(--private-gap)')).toBe(false)
  })
})

describe('H1 语义 token 映射', () => {
  it('7. 共享语义角色全部映射到壳 --an-* token；四档 accent 各取原版真实强调 token', () => {
    expect(HDA_SEMANTIC_TOKEN_ROLES).toEqual(
      expect.arrayContaining(['surface', 'text', 'border', 'hover', 'accent', 'inputBg', 'danger']),
    )
    expect(HDA_SEMANTIC_TOKEN_ROLES.length).toBe(new Set(HDA_SEMANTIC_TOKEN_ROLES).size)
    for (const role of HDA_SEMANTIC_TOKEN_ROLES) {
      if (role === 'accent') continue
      const value = HDA_SHARED_SEMANTIC_TOKENS[role]
      expect(value, `共享角色 ${role}`).toMatch(SHELL_TOKEN_RE)
      expect(isShellTokenColor(value)).toBe(true)
    }
    expect(resolveHdaSemanticToken('dsh', 'accent')).toBe('var(--an-el-deepseek-accent)')
    expect(resolveHdaSemanticToken('workbuddy', 'accent')).toBe('var(--an-el-workbuddy-accent)')
    expect(resolveHdaSemanticToken('evox', 'accent')).toBe('var(--an-el-evox-accent)')
    expect(resolveHdaSemanticToken('trae', 'accent')).toBe('var(--an-el-trae-accent)')
    expect(resolveHdaSemanticTokenName('trae', 'accent')).toBe('--an-el-trae-accent')
    expect(resolveHdaSemanticToken('unknown', 'accent')).toBeNull()
    expect(resolveHdaSemanticToken('trae', 'not-a-role')).toBeNull()
  })

  it('8. 全表零硬编码色值、零私有 CSS 变量（颜色只允许语义 token 名）', () => {
    const dump = JSON.stringify(HDA_APPEARANCE_PROFILES)
    expect(dump).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
    for (const profile of listHdaAppearanceProfiles()) {
      for (const [role, value] of Object.entries(profile.semanticTokens)) {
        expect(HDA_SEMANTIC_TOKEN_ROLES, role).toContain(role)
        expect(value, `${profile.id}.${role}`).toMatch(SHELL_TOKEN_RE)
        expect(isShellTokenColor(value)).toBe(true)
      }
    }
  })
})

describe('H1 registerHdaAppearanceProfile 纯函数行为', () => {
  const base: HdaAppearanceProfileInput = {
    id: 'trae',
    label: 'Trae 工作台',
    workflow: 'Trae/workflows/trae-solo.json',
    page: 'trae-solo',
    sourcePanels: ['trae.chat'],
    panelVariants: ['sessionList', 'conversation', 'composer', 'context', 'workbench.agentChat'],
    metrics: { density: 'normal', radius: 'md', skin: 'standard' },
    accentToken: 'var(--an-el-trae-accent)',
  }

  it('9. 确定性 + 无副作用：同输入两次深等，冻结返回且不改入参', () => {
    const input = JSON.parse(JSON.stringify(base))
    const first = registerHdaAppearanceProfile(input)
    const second = registerHdaAppearanceProfile(input)
    expect(first).toEqual(second)
    expect(input).toEqual(base)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.metrics)).toBe(true)
    expect(Object.isFrozen(first.panelVariants)).toBe(true)
    expect(Object.isFrozen(first.semanticTokens)).toBe(true)
    expect(() => { (first.semanticTokens as Record<string, string>).accent = 'var(--an-primary)' }).toThrow()
    expect(first.semanticTokens.accent).toBe('var(--an-el-trae-accent)')
  })

  it('10. 未知档名 / 越权面板变体 / 越权度量 / 裸色值 / 私有变量一律判红', () => {
    expect(() => registerHdaAppearanceProfile({ ...base, id: 'fifth' as never })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, panelVariants: ['custom.panel' as never] })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, metrics: { gap: '12px' } })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, metrics: { radius: 'huge' } })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, accentToken: '#0fb5ae' })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, accentToken: 'var(--my-accent)' })).toThrow()
    expect(() => registerHdaAppearanceProfile({ ...base, accentToken: 'var(--an-dsh-raw-ff0000)' })).toThrow()
    expect(validateHdaAppearanceProfile({ ...base, accentToken: '#0fb5ae' }).length).toBeGreaterThan(0)
    expect(validateHdaAppearanceProfile(base)).toEqual([])
  })

  it('11. 内置四档与 registerHdaAppearanceProfile 登记结果同源（唯一真相源）', () => {
    for (const profile of listHdaAppearanceProfiles()) {
      const rebuilt = registerHdaAppearanceProfile({
        id: profile.id,
        label: profile.label,
        workflow: profile.workflow,
        page: profile.page,
        sourcePanels: profile.sourcePanels,
        panelVariants: profile.panelVariants,
        metrics: profile.metrics,
        accentToken: profile.semanticTokens.accent,
      })
      expect(rebuilt).toEqual(profile)
    }
  })
})

describe('H2 DSH 原版档加载（第一档，新旧形态并存）', () => {
  it('12. loadDshProfile 返回档通过 validateHdaAppearanceProfile，且不改动 H1 四档闭表与旧 preset 形态', async () => {
    const dsh = loadDshProfile()
    expect(validateHdaAppearanceProfile(dsh)).toEqual([])
    expect(dsh.id).toBe('dsh')
    expect(dsh.label).toBe(HDA_APPEARANCE_PROFILES.dsh.label)
    expect(dsh.workflow).toBe('DSH/workflows/dsh.json')
    expect(dsh.page).toBe('dsh-workflow')
    expect(dsh.sourcePanels).toEqual(HDA_APPEARANCE_PROFILES.dsh.sourcePanels)
    expect(dsh.panelVariants).toEqual(HDA_APPEARANCE_PROFILES.dsh.panelVariants)
    expect(dsh.accentToken).toBe('var(--an-el-deepseek-accent)')
    expect(dsh.semanticTokens).toEqual(HDA_APPEARANCE_PROFILES.dsh.semanticTokens)
    expect(dsh.legacyPresetId).toBe('deepseek')
    // 新旧形态并存：H1 闭表与内置 DSH 基线未变；旧 h6-canonical-nodes 的 deepseek 槽位键仍在
    expect(HDA_APPEARANCE_PROFILE_IDS).toEqual(['dsh', 'workbuddy', 'evox', 'trae'])
    expect(HDA_APPEARANCE_PROFILES.dsh.metrics).toEqual({ density: 'normal', radius: 'md', skin: 'standard' })
    expect(registerHdaAppearanceProfile(dsh).metrics).toEqual(dsh.metrics)
    expect(HDA_APPEARANCE_PROFILES.dsh).toEqual(getHdaAppearanceProfile('dsh'))
    const legacyLayouts = await import('../node-packages/h6-canonical-nodes/preset-styles.mjs')
    expect(legacyLayouts.PRESET_LAYOUTS.deepseek).toBeTruthy()
  })

  it('13. DSH 原版度量真实映射到壳度量 token，且全量落在 H1 度量白名单内', () => {
    const dsh = loadDshProfile()
    expect(dsh.metrics.gap).toBe('var(--an-space-3)')      // --dsh-chat-flow-gap: 12px / --dsh-sidebar-row-padding: 12px
    expect(dsh.metrics.padding).toBe('var(--an-space-2)')  // --dsh-composer-dock-inset: 8px / --dsh-sidebar-inline-padding: 8px
    expect(dsh.metrics.height).toBe('var(--an-widget-h-lg)') // --dsh-trajectory-toolbar-height: 32px
    expect(dsh.metrics.density).toBe('normal')
    expect(dsh.metrics.radius).toBe('md')                  // --dsw-radius-md → --an-radius-md
    expect(dsh.metrics.skin).toBe('standard')
    for (const [key, value] of Object.entries(dsh.metrics)) {
      expect(isAllowedHdaMetric(key, value), `metrics.${key}=${value}`).toBe(true)
    }
    expect(dsh.originalMetrics['--dsh-chat-flow-gap']).toBe('var(--an-space-3)')
    expect(dsh.originalMetrics['--dsh-assistant-block-gap']).toBe('var(--an-space-4)')
    expect(dsh.originalMetrics['--dsh-composer-stack-gap']).toBe('var(--an-space-15)')
    expect(dsh.originalMetrics['--dsh-sidebar-inline-padding']).toBe('var(--an-space-2)')
    expect(dsh.originalMetrics['--dsh-sidebar-label-gap']).toBe('var(--an-space-15)')
    expect(dsh.originalMetrics['--dsw-radius-md']).toBe('var(--an-radius-md)')
    expect(dsh.originalMetrics['--dsw-radius-panel']).toBe('var(--an-radius-lg)')
    expect(dsh.originalMetrics['--dsw-font-xs-13']).toBe('var(--an-text-base)')
    expect(dsh.originalMetrics['--dsw-focus-ring-width']).toBe('var(--an-space-0)')
    for (const [key, value] of Object.entries(dsh.originalMetrics)) {
      expect(key).toMatch(/^--dsh-|^--dsw-/)
      expect(value, `originalMetrics.${key}`).toMatch(SHELL_TOKEN_RE)
      expect(isShellTokenColor(value)).toBe(true)
      expect(HDA_METRIC_TOKENS).toContain(value.slice(4, -1))
    }
  })

  it('14. DSH token 映射按语义落到壳 --an-* token（与 DSH/scripts/dsw-to-an.mjs 同源，零硬编码色与私有变量）', () => {
    const dsh = loadDshProfile()
    expect(dsh.tokenMap['--dsw-alias-label-primary']).toBe('var(--an-foreground)')
    expect(dsh.tokenMap['--dsw-alias-label-secondary']).toBe('var(--an-muted-foreground)')
    expect(dsh.tokenMap['--dsw-alias-bg-base']).toBe('var(--an-card)')
    expect(dsh.tokenMap['--dsw-alias-card-fill-hover']).toBe('var(--an-hover)')
    expect(dsh.tokenMap['--dsw-alias-border-l1']).toBe('var(--an-border)')
    expect(dsh.tokenMap['--dsw-alias-separator-primary']).toBe('var(--an-divider)')
    expect(dsh.tokenMap['--dsw-alias-brand-primary']).toBe('var(--an-primary)')
    expect(dsh.tokenMap['--dsw-alias-state-success-primary']).toBe('var(--an-success)')
    expect(dsh.tokenMap['--dsw-alias-state-error-primary']).toBe('var(--an-error)')
    expect(dsh.tokenMap['--dsw-alias-state-warn-primary']).toBe('var(--an-warning)')
    expect(dsh.tokenMap['--dsw-alias-markdown-code-block']).toBe('var(--an-code-bg)')
    expect(dsh.tokenMap['--dsw-specific-sidebar-fill']).toBe('var(--an-card)')
    expect(dsh.tokenMap['--dsw-static-deepseek-500']).toBe('var(--an-primary)')
    for (const [key, value] of Object.entries(dsh.tokenMap)) {
      expect(key).toMatch(/^--dsw-/)
      expect(value, `tokenMap.${key}`).toMatch(SHELL_TOKEN_RE)
      expect(isShellTokenColor(value)).toBe(true)
      expect(value).not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
    }
    expect(JSON.stringify({ metrics: dsh.metrics, originalMetrics: dsh.originalMetrics, tokenMap: dsh.tokenMap }))
      .not.toMatch(PRIVATE_OR_RAW_COLOR_RE)
  })

  it('15. 原生控件例外范围限定在 DSH 原版编译面板与 _dshH 别名；纯函数确定性且深冻结', () => {
    const first = loadDshProfile()
    const second = loadDshProfile()
    expect(first).toEqual(second)
    expect(Object.isFrozen(first)).toBe(true)
    expect(Object.isFrozen(first.metrics)).toBe(true)
    expect(Object.isFrozen(first.originalMetrics)).toBe(true)
    expect(Object.isFrozen(first.tokenMap)).toBe(true)
    expect(Object.isFrozen(first.nativeControlExceptions)).toBe(true)

    const exceptions = first.nativeControlExceptions
    expect(Object.keys(exceptions).sort()).toEqual(['dsh.chat', 'dsh.input', 'dsh.sessions', 'dsh.start'])
    for (const [node, scope] of Object.entries(exceptions)) {
      expect(first.sourcePanels, `例外节点 ${node}`).toContain(node)
      expect(scope.renderAlias).toBe('_dshH')
      expect(scope.tags.length).toBeGreaterThan(0)
      for (const tag of scope.tags) expect(['input', 'select', 'textarea']).toContain(tag)
      expect(scope.components.length).toBeGreaterThan(0)
      for (const comp of scope.components) expect(comp).toMatch(/^dsh(Chat|Input|Sessions|Start)__|^diag__/)
      expect(Object.isFrozen(scope)).toBe(true)
      expect(Object.isFrozen(scope.tags)).toBe(true)
      expect(Object.isFrozen(scope.components)).toBe(true)
    }
    expect(exceptions['dsh.start'].components).toEqual(expect.arrayContaining([
      'dshStart__Board', 'dshStart__TimelineAnnotations', 'dshStart__TerminalPanel', 'diag__SessionInspector',
    ]))
    expect(exceptions['dsh.chat'].components).toEqual(expect.arrayContaining([
      'dshChat__Board', 'dshChat__ScheduleRuleControls', 'dshChat__ConnectorServerForm',
    ]))
    expect(exceptions['dsh.input'].components).toEqual(expect.arrayContaining(['dshInput__Board']))
    expect(exceptions['dsh.sessions'].components).toEqual(expect.arrayContaining(['dshSessions__Board']))
    expect(exceptions['dsh.engine']).toBeUndefined()
    expect(exceptions['dsh.carrier.frame']).toBeUndefined()
  })
})

describe('DSH 弹出菜单壳侧全局 token 守卫（防 1:1 菜单掉回白底白字）', () => {
  const readTokenBlock = () => {
    const rootDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
    const css = readFileSync(path.join(rootDir, 'src', 'node-alpha-design-tokens.css'), 'utf8')
    const start = css.indexOf('/* === dsh-workflow 外观 token 搬值')
    const end = css.indexOf('/* TS 内联图标/品牌色 token')
    expect(start, '缺 DSH 外观 token 块').toBeGreaterThan(-1)
    expect(end, '缺 DSH 块结束锚点').toBeGreaterThan(start)
    const block = css.slice(start, end)
    const lightIdx = block.indexOf('/* 亮档')
    expect(lightIdx).toBeGreaterThan(0)
    const parse = (s: string): Record<string, string> => {
      const out: Record<string, string> = {}
      for (const line of s.split('\n')) {
        const m = /^\s*(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);\s*$/.exec(line)
        if (m) out[m[1]] = m[2].trim()
      }
      return out
    }
    return { block, dark: parse(block.slice(0, lightIdx)), light: parse(block.slice(lightIdx)) }
  }

  it('16. 三个弹出菜单（工作区权限/加号/选模型）依赖的壳侧 token 必须齐全、暗亮档取值正确，且无畸形值', () => {
    const { block, dark, light } = readTokenBlock()
    // 浮层挂 body 后不继承 [data-hda-instance-id] 作用域，全靠壳全局 :root / [data-theme] 的 DSH token 块
    const menuTokens = [
      '--dsw-specific-menu',
      '--dsw-menu-surface-fill',
      '--dsw-menu-backdrop-filter',
      '--dsw-elevation-prominent',
      '--dsw-alias-menu-icon',
      '--dsw-alias-menu-group-header-fill',
      '--dsw-alias-button-elevated-fill',
      '--dsw-alias-label-primary',
      '--dsw-alias-interactive-bg-hover',
    ]
    for (const key of menuTokens) {
      expect(dark[key], `暗档缺 ${key}`).toBeTruthy()
      expect(light[key], `亮档缺 ${key}`).toBeTruthy()
    }
    // DSH 原版暗档菜单表面：深灰半透明 + 背景模糊（1:1）；亮档为近白半透明
    expect(dark['--dsw-menu-surface-fill']).toBe('rgba(48, 49, 54, 0.64)')
    expect(dark['--dsw-specific-menu']).toBe('var(--dsw-menu-surface-fill)')
    expect(dark['--dsw-menu-backdrop-filter']).toContain('blur(40px)')
    expect(light['--dsw-menu-surface-fill']).toBe('rgba(252, 253, 254, 0.7)')
    // hover 不得再被组件局部覆盖污染成错误红色（色相必须走中性/壳主题，不引用 error）
    expect(dark['--dsw-alias-interactive-bg-hover']).not.toMatch(/error/i)
    expect(light['--dsw-alias-interactive-bg-hover']).not.toMatch(/error/i)
    // 多行 color-mix 曾被定义解析截成 `color-mix(;`，同步时必须回填为完整值
    expect(block).not.toContain('color-mix(;')
    for (const [key, value] of Object.entries({ ...dark, ...light })) {
      const open = (value.match(/\(/g) || []).length
      const close = (value.match(/\)/g) || []).length
      expect(open, `${key} 括号不配对`).toBe(close)
    }
  })
})
