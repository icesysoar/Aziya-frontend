// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DIY_BORDER_SWATCHES,
  DIY_SURFACE_SWATCHES,
  DIY_TEXT_SWATCHES,
  detectPartKind,
  groupSelectorForElement,
  listBuiltinPartSkins,
  listGeneralDiyThemes,
  listCustomPartSkins,
  partLabelOf,
  saveCustomPartSkin,
  deleteCustomPartSkin,
  skinsForPartKind,
} from './core-diy-parts.ts'
import { normalizeDiyAppearance } from './core-diy-appearance.ts'

beforeEach(() => {
  localStorage.clear()
  document.body.innerHTML = ''
})

describe('core-diy-parts 通用零件识别与分组选择器', () => {
  it('1. 按通用标签/role/class 识别 8 类零件，不依赖任何业务前缀', () => {
    const host = document.createElement('div')
    host.innerHTML = [
      '<button class="x">发送</button>',
      '<input type="text" />',
      '<section class="card">内容</section>',
      '<h2>标题</h2>',
      '<span class="badge">NEW</span>',
      '<svg></svg>',
      '<li>第 1 行</li>',
      '<div>容器</div>',
    ].join('')
    document.body.appendChild(host)
    const [btn, input, card, h2, tag, svg, li, box] = Array.from(host.children)
    expect(detectPartKind(btn)).toBe('button')
    expect(detectPartKind(input)).toBe('input')
    expect(detectPartKind(card)).toBe('card')
    expect(detectPartKind(h2)).toBe('text')
    expect(detectPartKind(tag)).toBe('tag')
    expect(detectPartKind(svg)).toBe('icon')
    expect(detectPartKind(li)).toBe('row')
    expect(detectPartKind(box)).toBe('box')
    expect(partLabelOf(btn)).toBe('按钮「发送」')
  })

  it('2. 同类零件分组选择器优先 tag.class 或父类>tag，可在 root 内匹配且过作用域检查', () => {
    const root = document.createElement('div')
    root.innerHTML = '<div class="toolbar"><button class="tool-btn primary is-active">A</button><button class="tool-btn">B</button></div><div class="body"><span>C</span></div>'
    document.body.appendChild(root)
    const b0 = root.querySelector('button')!
    const g = groupSelectorForElement(b0, root)
    expect(g).toBe('button.tool-btn')
    expect(root.querySelectorAll(g)).toHaveLength(2)
    expect(groupSelectorForElement(root, root)).toBe('')
    const span = root.querySelector('span')!
    expect(root.querySelectorAll(groupSelectorForElement(span, root)).length).toBeGreaterThanOrEqual(1)
  })

  it('3. 全部内置零件皮肤与通用面板套装 100% 通过颜色铁律清洗且零丢项', () => {
    const builtins = listBuiltinPartSkins()
    expect(builtins.length).toBeGreaterThanOrEqual(25)
    // 语义铁律：表面类属性只能用表面 token，文字属性只能用墨色 token（防把 --an-muted 文字灰当背景）
    const SURFACE_REFS = new Set([
      'var(--an-background)', 'var(--an-surface)', 'var(--an-card)', 'var(--an-bg-soft)',
      'var(--an-hover)', 'var(--an-popover)', 'var(--an-primary-soft)', 'var(--an-primary)',
    ])
    const TEXT_REFS = new Set([
      'var(--an-foreground)', 'var(--an-card-foreground)', 'var(--an-muted-foreground)',
      'var(--an-primary)', 'var(--an-primary-foreground)',
    ])
    for (const s of builtins) {
      const norm = normalizeDiyAppearance({ version: 1, rules: { '.x': s.decls } })
      expect(norm, `皮肤 ${s.id} 应可编译`).toBeTruthy()
      const clean = norm?.rules?.['.x'] || {}
      expect(Object.keys(clean).length, `皮肤 ${s.id} 不得因颜色/非法值被剥掉声明`).toBe(Object.keys(s.decls).length)
      for (const [prop, val] of Object.entries(clean)) {
        if (['color', 'background', 'background-color', 'border-color', 'fill', 'stroke'].includes(prop)) {
          expect(val, `${s.id} ${prop} 必须引用壳 token`).toMatch(/^var\(--an-[a-z0-9-]+\)$/)
        }
        if (prop === 'background' || prop === 'background-color') {
          expect(SURFACE_REFS.has(val), `皮肤 ${s.id} 的 ${prop} 必须用壳表面 token（实际 ${val}）`).toBe(true)
        }
        if (prop === 'color') {
          expect(TEXT_REFS.has(val), `皮肤 ${s.id} 的 color 必须用壳文字 token（实际 ${val}）`).toBe(true)
        }
      }
    }
    for (const sw of [...DIY_SURFACE_SWATCHES, ...DIY_TEXT_SWATCHES, ...DIY_BORDER_SWATCHES]) {
      expect(sw.value).toBe(`var(${sw.token})`)
    }
    for (const sw of DIY_SURFACE_SWATCHES) {
      expect(['--an-muted', '--an-muted-foreground', '--an-foreground', '--an-card-foreground']).not.toContain(sw.token)
    }
    for (const t of listGeneralDiyThemes()) {
      if (t.spec) expect(normalizeDiyAppearance(t.spec)).toBeTruthy()
    }
  })

  it('4. 自定义零件皮肤存取/按类型筛选/删除，裸颜色存不进库', () => {
    const bad = saveCustomPartSkin('坏色皮肤', 'button', { color: '#ff0000' })
    expect(bad.ok).toBe(false)
    const ok = saveCustomPartSkin('我的蓝按钮', 'button', { 'border-radius': '18px', color: 'var(--an-primary)', background: '#000000' })
    expect(ok.ok).toBe(true)
    expect(ok.skin?.decls).toEqual({ 'border-radius': '18px', color: 'var(--an-primary)' })
    expect(listCustomPartSkins('input')).toHaveLength(0)
    expect(listCustomPartSkins('button')).toHaveLength(1)
    expect(skinsForPartKind('button').some((s) => s.id === ok.skin!.id)).toBe(true)
    expect(deleteCustomPartSkin(ok.skin!.id)).toBe(true)
    expect(listCustomPartSkins('button')).toHaveLength(0)
  })

  it('5. 所有内置方案与色板引用的无回退 var(--an-*) 颜色 token 都在壳 CSS 中真实定义（防 --an-bg 透明假 token）', async () => {
    const { readFileSync, readdirSync } = await import('node:fs')
    const cssAll = readdirSync('src').filter((f) => f.endsWith('.css')).map((f) => readFileSync(`src/${f}`, 'utf8')).join('\n')
    const defined = new Set(Array.from(cssAll.matchAll(/(--an-[a-z0-9-]+)\s*:/g)).map((m) => m[1]))
    const { listBuiltinDiyPresets } = await import('./core-diy-presets.ts')
    const specs = [...listBuiltinDiyPresets().map((p) => p.spec), ...listGeneralDiyThemes().map((t) => t.spec)].filter(Boolean)
    const colorProps = new Set(['color', 'background', 'background-color', 'border-color', 'border', 'border-top-color'])
    for (const spec of specs) {
      for (const [k, v] of Object.entries(spec?.tokens || {})) {
        const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(v)
        if (m) expect(defined.has(m[1]), `tokens 引用了未定义 token ${m[1]}`).toBe(true)
        if (/^--an-(?:bg|background|surface|card|hover|popover)(?:-|$)/.test(k)) {
          expect(/^var\(--an-(?:foreground|muted|muted-foreground|card-foreground|input-foreground|primary-foreground)\)$/.test(v), `表面 token ${k} 不得映射到文字墨色 ${v}`).toBe(false)
        }
      }
      for (const map of [spec?.root || {}, ...Object.values(spec?.rules || {})]) {
        for (const [k, v] of Object.entries(map)) {
          if (!colorProps.has(k)) continue
          for (const m of v.matchAll(/var\((--an-[a-z0-9-]+)(?![^)]*,)[^)]*\)/g)) {
            expect(defined.has(m[1]), `${k} 引用了未定义 token ${m[1]}`).toBe(true)
          }
        }
      }
    }
  })
})
