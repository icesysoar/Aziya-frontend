// @vitest-environment jsdom
/**
 * 通用 DIY 外观引擎契约：
 * 1) 作用域隔离与任意相对选择器/伪类/伪元素编译；2) 颜色铁律（颜色只准 var(--an-*)，跟随壳主题）；
 * 3) 运行时样式表多节点共存与清理；4) 内置 DSH/WorkBuddy/Trae/EvoX 造型方案与自定义方案持久化。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  compileDiyAppearanceCss,
  normalizeDiyAppearance,
  sanitizeDiyCssValue,
  splitDiySelectorList,
} from './core-diy-appearance.ts'
import {
  clearDiyAppearanceStyles,
  syncDiyAppearanceStyles,
  upsertDiyAppearanceScope,
} from './core-diy-appearance-runtime.ts'
import {
  listBuiltinDiyPresets,
  listCustomDiyPresets,
  parseDiyPresetJson,
  saveCustomDiyPreset,
  deleteCustomDiyPreset,
} from './core-diy-presets.ts'
import { serializeNodes, deserializeNodes } from './wf-workflow-storage.ts'

beforeEach(() => {
  localStorage.clear()
  clearDiyAppearanceStyles(document)
})
afterEach(() => {
  clearDiyAppearanceStyles(document)
  localStorage.clear()
})

describe('core-diy-appearance 通用造型引擎', () => {
  it('1. 颜色铁律：颜色属性只收单个 var(--an-*)，裸 hex/rgb/命名色与非颜色属性夹带色值一律被拒', () => {
    expect(sanitizeDiyCssValue('background-color', 'var(--an-card)')).toBe('var(--an-card)')
    expect(sanitizeDiyCssValue('color', 'var(--an-primary)')).toBe('var(--an-primary)')
    expect(sanitizeDiyCssValue('background-color', '#ff0000')).toBeNull()
    expect(sanitizeDiyCssValue('color', 'rgb(1,2,3)')).toBeNull()
    expect(sanitizeDiyCssValue('border-color', 'red')).toBeNull()
    expect(sanitizeDiyCssValue('box-shadow', '0 2px 8px #000')).toBeNull()
    expect(sanitizeDiyCssValue('box-shadow', '0 2px 8px var(--an-border)')).toBe('0 2px 8px var(--an-border)')
    expect(sanitizeDiyCssValue('padding', '8px 12px')).toBe('8px 12px')
    expect(sanitizeDiyCssValue('border-radius', '12px')).toBe('12px')
    expect(sanitizeDiyCssValue('padding', '8px; color: red')).toBeNull()

    const css = compileDiyAppearanceCss({
      tokens: { '--an-card': 'var(--an-bg-soft)', '--custom': '#fff', '--an-bad': '#000' },
      root: { background: 'var(--an-card)', 'border-radius': '16px', color: 'red' },
    }, 'n1')
    expect(css).toContain('--an-card:var(--an-bg-soft)')
    expect(css).toContain('background:var(--an-card)')
    expect(css).toContain('border-radius:16px')
    expect(css).not.toContain('--custom')
    expect(css).not.toContain('--an-bad')
    expect(css).not.toContain('color:red')
    expect(css).not.toMatch(/#[0-9a-f]{3,8}/i)
  })

  it('2. 作用域编译：双写属性提权、伪类/伪元素拼根、特殊字符 id 转义、逃逸选择器拒绝', () => {
    const css = compileDiyAppearanceCss({
      root: { padding: '4px' },
      rules: {
        ':hover': { 'border-radius': '4px' },
        '::before': { display: 'block' },
        '.btn:hover, [data-tip="a,b"]': { padding: '2px' },
        'body .x': { padding: '1px' },
        '[data-diy-scope="other"] .y': { padding: '1px' },
        'a{b}: {padding:1px}': { padding: '1px' },
      },
      css: '.card { margin: 6px; color: var(--an-primary); } @media (max-width: 600px) { .card { padding: 2px; } } @import "evil.css";',
    }, 'n"a\\b')
    expect(css).toContain('[data-diy-scope="n\\"a\\\\b"][data-diy-scope="n\\"a\\\\b"]{padding:4px}')
    expect(css).toContain(':hover{border-radius:4px}')
    expect(css).toContain('::before{display:block}')
    expect(css).toContain('.btn:hover')
    expect(css).toContain('[data-tip="a,b"]')
    expect(css).not.toContain('body .x')
    expect(css).not.toContain('other')
    expect(css).toContain('.card{margin:6px;color:var(--an-primary)}')
    expect(css).toContain('@media (max-width: 600px){')
    expect(css).not.toContain('evil.css')
  })

  it('3. splitDiySelectorList 只在顶层逗号切分；normalize 全空返回 null', () => {
    expect(splitDiySelectorList('.a, :not(.b, .c), [title="x,y"]').map((s) => s.trim())).toEqual([
      '.a', ':not(.b, .c)', '[title="x,y"]',
    ])
    expect(normalizeDiyAppearance(null)).toBeNull()
    expect(normalizeDiyAppearance({ root: { color: 'red' } })).toBeNull()
    expect(compileDiyAppearanceCss({ root: { color: '#fff' } }, 'n1')).toBe('')
    // 直接子代组合符 > 与 nth-of-type（点选生成的真实选择器形态）必须能编译为带作用域的规则
    const childSel = 'div.root > div.card:nth-of-type(4)'
    const childCss = compileDiyAppearanceCss({ rules: { [childSel]: { 'border-radius': '999px', 'background-color': 'var(--an-bg-soft)' } } }, 'n_input')
    expect(childCss).toContain('[data-diy-scope="n_input"][data-diy-scope="n_input"] div.root > div.card:nth-of-type(4)')
    expect(childCss).toContain('border-radius:999px')
  })

  it('4. 运行时样式表：多个节点作用域共存、清空单节点即移除、全图 sync 清理下线残留', () => {
    upsertDiyAppearanceScope('n1', { root: { 'border-radius': '4px' } }, document)
    upsertDiyAppearanceScope('n2', { root: { 'border-radius': '20px' } }, document)
    const el = document.head.querySelector('style[data-diy-appearance-sheet]') as HTMLStyleElement
    expect(el).toBeTruthy()
    expect(el.textContent).toContain('[data-diy-scope="n1"]')
    expect(el.textContent).toContain('border-radius:4px')
    expect(el.textContent).toContain('border-radius:20px')

    upsertDiyAppearanceScope('n1', null, document)
    expect(el.textContent).not.toContain('[data-diy-scope="n1"]')
    expect(el.textContent).toContain('[data-diy-scope="n2"]')

    syncDiyAppearanceStyles([
      { id: 'n1', data: { diyAppearance: { root: { padding: '10px' } } } },
      { id: 'n2', data: {} },
    ], document)
    expect(el.textContent).toContain('padding:10px')
    expect(el.textContent).not.toContain('border-radius:20px')
  })

  it('5. 内置造型方案覆盖 DSH/WorkBuddy/Trae/EvoX，全部零裸色值且可编译；自定义方案可存取删', () => {
    const list = listBuiltinDiyPresets()
    for (const key of ['dsh-1to1', 'workbuddy-default', 'trae-default', 'evox-default', 'shell-native']) {
      expect(list.some((p) => p.id === key)).toBe(true)
    }
    for (const p of list.filter((x) => x.spec)) {
      const css = compileDiyAppearanceCss(p.spec, 'mod_a')
      expect(css.length).toBeGreaterThan(10)
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    }
    // DSH 1:1 造型对齐原版实测排版/圆角（非颜色参数），颜色仍仅 var(--an-*)
    const dsh = list.find((p) => p.id === 'dsh-1to1')?.spec as any
    expect(dsh?.rules?.['.bubble, .message-bubble, .chat-message']?.['border-radius']).toBe('19.4446px')
    expect(dsh?.rules?.['[data-az-el="composer.input"], textarea']?.['font-size']).toBe('14px')
    expect(dsh?.rules?.['[data-az-el="composer.input"], textarea']?.['line-height']).toBe('24px')
    expect(compileDiyAppearanceCss(dsh, 'n_dialog')).toContain('border-radius:19.4446px')

    const saved = saveCustomDiyPreset('我的圆角方案', { root: { 'border-radius': '18px' } })
    expect(saved.ok).toBe(true)
    const customs = listCustomDiyPresets()
    expect(customs).toHaveLength(1)
    expect(customs[0].name).toBe('我的圆角方案')
    expect(deleteCustomDiyPreset(customs[0].id)).toBe(true)
    expect(listCustomDiyPresets()).toHaveLength(0)

    const imp = parseDiyPresetJson('{"root":{"padding":"6px"},"rules":{".a":{"color":"var(--an-primary)"}}}')
    expect(imp.ok).toBe(true)
    expect(imp.spec?.root?.padding).toBe('6px')
  })

  it('6. 工作流存读白名单往返保留 node.data.diyAppearance（含 null 清除语义）', () => {
    const diy = { version: 1, root: { 'border-radius': '22px', background: 'var(--an-bg-soft)' } }
    const nodes = [{ id: 'n_keep', type: 't', position: { x: 1, y: 2 }, data: { title: '测试', diyAppearance: diy } }]
    const ser = serializeNodes(nodes as any)
    const keepSer = (ser as any[]).find((n) => n.id === 'n_keep')
    expect(keepSer.data.diyAppearance).toEqual(diy)
    // 深拷贝引用隔离
    expect(keepSer.data.diyAppearance).not.toBe(nodes[0].data.diyAppearance)

    const de = deserializeNodes(ser as any) as any[]
    const keepDe = de.find((n) => n.id === 'n_keep')
    expect(keepDe.data.diyAppearance).toEqual(diy)
  })

  it('7. 脏签名接线：nodeSig 纳入 d.diyAppearance，确保改 DIY 外观触发未保存星标', () => {
    const src = readFileSync(join(__dirname, 'use-workflow-tabs.ts'), 'utf8')
    const body = src.slice(src.indexOf('function nodeSig('), src.indexOf('function groupSig('))
    expect(body).toContain('d.diyAppearance ?? null')
  })

  it('8. 存量方案里的历史假 token var(--an-bg) 在清洗与编译时归并到 var(--an-background)（修面板透明）', () => {
    const spec = normalizeDiyAppearance({
      version: 1,
      tokens: { '--an-card': 'var(--an-bg)' },
      root: { background: 'var(--an-bg)' },
      rules: { '.card': { 'background-color': 'var(--an-bg)' } },
      css: '.box { background: var(--an-bg); }',
    })
    expect(spec?.tokens?.['--an-card']).toBe('var(--an-background)')
    expect(spec?.root?.background).toBe('var(--an-background)')
    expect(spec?.rules?.['.card']?.['background-color']).toBe('var(--an-background)')
    const css = compileDiyAppearanceCss(spec, 'n_x')
    expect(css).toContain('background:var(--an-background)')
    expect(css).toContain('background-color:var(--an-background)')
    expect(css).not.toContain('var(--an-bg)')
  })

  it('9. 表面 token 不得被映射到文字墨色（存量 --an-bg-soft:var(--an-muted) 判为无效映射丢弃，回退壳真实柔和底）', () => {
    const spec = normalizeDiyAppearance({
      version: 1,
      tokens: { '--an-bg-soft': 'var(--an-muted)', '--an-card': 'var(--an-background)', '--an-hover': 'var(--an-foreground)' },
    })
    expect(spec?.tokens?.['--an-bg-soft']).toBeUndefined()
    expect(spec?.tokens?.['--an-hover']).toBeUndefined()
    expect(spec?.tokens?.['--an-card']).toBe('var(--an-background)')
    const css = compileDiyAppearanceCss({ version: 1, tokens: { '--an-bg-soft': 'var(--an-muted)' }, root: { padding: '1px' } }, 'n_x')
    expect(css).not.toContain('--an-bg-soft:var(--an-muted)')
    expect(css).toContain('padding:1px')
  })
})
