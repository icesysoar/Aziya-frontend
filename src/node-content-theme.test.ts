import { readFileSync } from 'node:fs'
import postcss from 'postcss'
import { describe, expect, it } from 'vitest'

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), 'utf8')
const declarationsOf = (css: string, selector: string) => {
  const declarations = new Map<string, string>()
  postcss.parse(css).walkRules((rule) => {
    if (rule.selector !== selector) return
    rule.walkDecls((declaration) => { declarations.set(declaration.prop, declaration.value) })
  })
  return declarations
}

describe('节点页背景主题契约', () => {
  it('NodeContent 把包内旧背景变量桥接到壳主题 token', () => {
    const declarations = declarationsOf(read('./node-content.css'), '.node-content')
    expect(declarations.get('--panel')).toBe('var(--an-card)')
    expect(declarations.get('--field')).toBe('var(--an-input)')
    expect(declarations.get('--fg')).toBe('var(--an-card-foreground)')
    expect(declarations.get('--muted')).toBe('var(--an-muted-foreground)')
    expect(declarations.get('--border')).toBe('var(--an-border)')
  })

  it('壳对 Board 根表面的背景与文字颜色有最终控制权', () => {
    const declarations = declarationsOf(read('./node-content.css'), '.node-content--board > *:first-child')
    expect(declarations.get('background-color')).toBe('var(--an-card)')
    expect(declarations.get('color')).toBe('var(--an-card-foreground)')
  })

  it('NodeContent 样式确实被主入口加载', () => {
    const source = read('./sys-main.ts').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(source).toMatch(/import\s+['"]\.\/node-content\.css['"]/)
  })

  it('节点页与 Dock 面板主体背景只使用壳 token', () => {
    const page = declarationsOf(read('./node-alpha-node-layout-fix.css'), '.alpha-node-page')
    const dockSource = read('./ui-DockNodePanel.vue')
    const dockCss = dockSource.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] || ''
    const dock = declarationsOf(dockCss, '.dock-node-panel')
    expect(page.get('background')).toBe('var(--an-card)')
    expect(dock.get('background')).toBe('var(--an-card, #ffffff)')
  })

  it('节点包契约明确 Board 背景由壳变量控制且模板副本同步', () => {
    const contract = read('../node-packages/PACKAGE-CONTRACT.md')
    const templateContract = read('../node-packages/_template/my-node/PACKAGE-CONTRACT.md')
    expect(contract).toContain('Board 背景')
    expect(contract).toContain('--panel')
    expect(contract).toContain('--field')
    expect(contract).toContain('--an-card')
    expect(templateContract).toBe(contract)
  })
})
