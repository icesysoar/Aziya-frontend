import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract, controlSkinErrors, shellUiControlErrors } from './shell-package-contract.ts'

/* S3：壳自身界面（src/ui-*.vue）控件皮肤静态判红与防回退守卫。
 * shellUiControlErrors 与 controlSkinErrors 同口径（CTRL-01..04 + 注释遮蔽 / rel:line / 同行同类去重 /
 * data-shell-control 不单独豁免），仅按壳界面放宽按钮白名单（多 azb__tab），并新增 CTRL-05 搜索资产守卫。 */

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function sfc(template: string, script = '', style = ''): string {
  return `<template>\n${template}\n</template>\n<script setup lang="ts">\n${script}\n</script>\n${style ? `<style scoped>\n${style}\n</style>\n` : ''}\n`
}

function makePackage(id: string, extra: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'azpkg-s3-ui-'))
  tempDirs.push(root)
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
  }))
  fs.writeFileSync(path.join(dir, 'index.mjs'), "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n")
  fs.writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  fs.writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  for (const [rel, content] of Object.entries(extra)) {
    const full = path.join(dir, ...rel.split('/'))
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content)
  }
  return dir
}

const RIGHT_PANEL_OK = sfc([
  '  <SidePanel class="right-side-panel" side="right">',
  '    <BoardShell>',
  '      <template #strip>',
  '        <div class="azb__tabs rsp-tabs">',
  '          <button',
  '            v-for="tab in tabs"',
  '            :key="tab.value"',
  '            type="button"',
  '            class="azb__tab rsp-tab"',
  '            @click="activeTab = tab.value"',
  '          >{{ tab.label }}</button>',
  '        </div>',
  '        <PanelFrameSearchRow class="azb__searchrow rsp-search-row">',
  '          <AnSearch v-model="searchQuery" class="azb__search rsp-search" placeholder="搜索参数…" />',
  '          <PanelFrameActionButton type="button" class="azb__btn rsp-header-action" @click="toggleAllSections">全部折叠</PanelFrameActionButton>',
  '        </PanelFrameSearchRow>',
  '      </template>',
  '      <button type="button" class="azb__btn an-control-btn rsp-iconbtn" data-shell-control="button">↻</button>',
  '      <button type="button" class="azb__btn rsp-swatch rsp-swatch--reset">↺</button>',
  '      <button type="button" class="an-control-btn rsp-shape" data-shell-control="button">形状</button>',
  '      <button type="button" class="azb__btn rsp-subgraph-enter" data-shell-control="button">进入子图 ↘</button>',
  '      <select class="azb__select"><option>1</option></select>',
  '      <input type="text" class="alpha-search" placeholder="搜索参数…" />',
  '      <input type="search" data-control-asset="search" placeholder="搜" />',
  '      <input type="text" class="alpha-select-pop__search" />',
  '    </BoardShell>',
  '  </SidePanel>',
].join('\n'))

const RIGHT_PANEL_BEFORE_SAMPLE = sfc([
  '  <div class="azb__tabs rsp-tabs">',
  '    <button v-for="tab in tabs" :key="tab.value" type="button" class="azb__tab rsp-tab" @click="activeTab = tab.value">{{ tab.label }}</button>',
  '  </div>',
  '  <div class="rsp-section-head">',
  '    <button type="button" class="rsp-iconbtn" title="重置全部参数">↻</button>',
  '  </div>',
  '  <div class="rsp-param-head">',
  '    <button type="button" class="rsp-iconbtn rsp-iconbtn--sm">↺</button>',
  '  </div>',
  '  <button type="button" class="rsp-subgraph-enter">进入子图 ↘</button>',
  '  <button type="button" class="rsp-swatch"></button>',
  '  <button type="button" class="rsp-swatch rsp-swatch--reset">↺</button>',
  '  <button type="button" class="rsp-shape"></button>',
  '  <button type="button" class="rsp-shape rsp-shape--reset">↺</button>',
].join('\n'))

describe('shellUiControlErrors 正例：壳界面合规形态零错误', () => {
  it('RightPanel 合规片段（azb__tab 页签 + 壳按钮基类 + AnSearch/搜索资产）0 条', () => {
    expect(shellUiControlErrors(RIGHT_PANEL_OK, 'src/ui-RightPanel.vue')).toEqual([])
  })

  it('壳按钮基类 + rsp-* 布局类不再判红；azb__tab 只对 <button> 壳按钮检测放宽', () => {
    const ok = sfc([
      '  <button type="button" class="azb__tab rsp-tab">参数</button>',
      '  <button type="button" class="azb__btn rsp-iconbtn">重置</button>',
      '  <button type="button" class="an-control-btn rsp-swatch">色</button>',
      '  <button type="button" class="azb__menu-item rsp-shape">形</button>',
      '  <button type="button" class="azb__btn rsp-subgraph-enter" data-shell-control="button">进入子图</button>',
      '  <button type="button" class="azb__btn rsp-header-action">折叠</button>',
    ].join('\n'))
    expect(shellUiControlErrors(ok, 'src/ui-RightPanel.vue')).toEqual([])
  })

  it('搜索输入使用壳搜索资产/控件时零错误（alpha-search / alpha-select-pop__search / data-control-asset）', () => {
    const ok = sfc([
      '  <input type="text" class="alpha-search rsp-search" placeholder="搜索参数…" />',
      '  <input type="search" class="alpha-search" />',
      '  <input type="text" class="alpha-select-pop__search" placeholder="搜索" />',
      '  <input type="text" class="rsp-search-input" data-control-asset="search" placeholder="搜索参数…" />',
      '  <AnSearch v-model="q" placeholder="搜索参数…" />',
      '  <input type="text" class="rsp-title-input" placeholder="标题" />',
      '  <input type="number" class="rsp-search-input" placeholder="搜索" />',
    ].join('\n'))
    expect(shellUiControlErrors(ok, 'src/ui-RightPanel.vue')).toEqual([])
  })
})

describe('shellUiControlErrors 反例：逐类判红且带 rel:line', () => {
  it('CTRL-03：<button> 缺壳按钮基类的自绘按钮族仍判红（含 rsp-iconbtn / rsp-swatch / rsp-subgraph-enter / rsp-shape）', () => {
    const classes = ['rsp-iconbtn', 'rsp-iconbtn rsp-iconbtn--sm', 'rsp-swatch', 'rsp-swatch rsp-swatch--reset', 'rsp-shape', 'rsp-subgraph-enter', 'rsp-header-action']
    for (const cls of classes) {
      const errors = shellUiControlErrors(sfc(`  <button type="button" class="${cls}">x</button>`), 'src/ui-RightPanel.vue')
      expect(errors, cls).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-03 /)
      expect(errors[0]).toContain('src/ui-RightPanel.vue:2')
      expect(errors[0]).toContain(`class:${cls.split(' ')[0]}`)
    }
  })

  it('CTRL-03：无壳按钮类的 <button>（含仅 rsp-tab / 裸标签）判红', () => {
    for (const tpl of [
      '  <button type="button">确定</button>',
      '  <button type="button" class="rsp-tab">参数</button>',
      '  <button class="rsp-shape is-on" type="button">形</button>',
    ]) {
      const errors = shellUiControlErrors(sfc(tpl), 'src/ui-RightPanel.vue')
      expect(errors, tpl).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-03 /)
      expect(errors[0]).toContain('src/ui-RightPanel.vue:2')
    }
  })

  it('CTRL-03：data-shell-control="button" 只是元数据，无壳基类仍判红', () => {
    const errors = shellUiControlErrors(sfc('  <button data-shell-control="button" class="rsp-swatch">x</button>'), 'src/ui-RightPanel.vue')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^CTRL-03 /)
    expect(errors[0]).toContain('src/ui-RightPanel.vue:2')
    expect(errors[0]).toContain('rsp-swatch')

    const azbTab = shellUiControlErrors(sfc('  <button data-shell-control="button" class="azb__tab">x</button>'), 'src/ui-RightPanel.vue')
    expect(azbTab).toEqual([])
  })

  it('CTRL-05：自绘搜索 <input type="text|search">（class 含 search 或 placeholder 含 搜索/搜）判红', () => {
    const cases = [
      '  <input type="text" class="rsp-search-input" placeholder="搜索参数…">',
      '  <input type="text" placeholder="搜索参数…">',
      '  <input type="search" class="rsp-search-input">',
      '  <input type="search" placeholder="搜">',
      '  <input type="text" class="my_search_box" />',
    ]
    for (const tpl of cases) {
      const errors = shellUiControlErrors(sfc(tpl), 'src/ui-RightPanel.vue')
      expect(errors, tpl).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-05 /)
      expect(errors[0]).toContain('src/ui-RightPanel.vue:2')
      expect(errors[0]).toContain('<input>')
    }
  })

  it('CTRL-01：壳界面裸 <select> 与自造下拉容器仍按原四类判红（data-shell-control 不单独豁免）', () => {
    const selectErrors = shellUiControlErrors(sfc('  <select class="rsp-select"></select>'), 'src/ui-RightPanel.vue')
    expect(selectErrors).toHaveLength(1)
    expect(selectErrors[0]).toMatch(/^CTRL-01 /)
    expect(selectErrors[0]).toContain('src/ui-RightPanel.vue:2')

    const marked = shellUiControlErrors(sfc('  <select data-shell-control="dropdown"></select>'), 'src/ui-RightPanel.vue')
    expect(marked).toHaveLength(1)
    expect(marked[0]).toMatch(/^CTRL-01 /)

    const custom = shellUiControlErrors(sfc('  <div class="provider-model-select__menu"></div>'), 'src/ui-RightPanel.vue')
    expect(custom).toHaveLength(1)
    expect(custom[0]).toMatch(/^CTRL-01 /)
  })

  it('CTRL-02 / CTRL-04 在壳界面同样判红', () => {
    const out = shellUiControlErrors(sfc('  <pre class="llm-board__output">x</pre>'), 'src/ui-RightPanel.vue')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/^CTRL-02 /)

    const pop = shellUiControlErrors(sfc('  <div class="canvas-popover"></div>'), 'src/ui-RightPanel.vue')
    expect(pop).toHaveLength(1)
    expect(pop[0]).toMatch(/^CTRL-04 /)
  })

  it('注释里的违规不算（HTML / JS / CSS），且注释不打断后续行号', () => {
    const source = sfc(
      [
        '  <!-- <button class="rsp-iconbtn">旧按钮注释</button> -->',
        '  <!--',
        '    <input type="text" class="rsp-search-input" placeholder="搜索参数…">',
        '    <select></select>',
        '  -->',
        '  <button type="button" class="azb__btn">好</button>',
      ].join('\n'),
      [
        '// <button class="rsp-iconbtn">脚本注释</button>',
        '/* <input type="text" class="rsp-search-input" placeholder="搜索参数…"> */',
        "const raw = '<button type=\"button\" class=\"rsp-swatch\">字符串</button>'",
      ].join('\n'),
      '.x { /* <button class="rsp-shape"> */ color: var(--an-fg); }',
    )
    expect(shellUiControlErrors(source, 'src/ui-RightPanel.vue')).toEqual([])
  })

  it('同一行同类只报一次；同一行不同类各报一次；多行按起始标签行报行号', () => {
    const same = sfc('  <button class="rsp-iconbtn">a</button><button class="rsp-iconbtn">b</button>')
    const one = shellUiControlErrors(same, 'src/ui-RightPanel.vue')
    expect(one).toHaveLength(1)
    expect(one[0]).toMatch(/^CTRL-03 /)
    expect(one[0]).toContain('src/ui-RightPanel.vue:2')

    const sameSearch = sfc('  <input type="text" class="rsp-search-input"><input type="text" class="rsp-search-input">')
    const oneSearch = shellUiControlErrors(sameSearch, 'src/ui-RightPanel.vue')
    expect(oneSearch).toHaveLength(1)
    expect(oneSearch[0]).toMatch(/^CTRL-05 /)

    const mixed = sfc('  <button class="rsp-swatch">x</button><input type="text" class="rsp-search-input">')
    const both = shellUiControlErrors(mixed, 'src/ui-RightPanel.vue')
    expect(both.map((e) => e.slice(0, 7)).sort()).toEqual(['CTRL-03', 'CTRL-05'])

    const multi = sfc([
      '  <div class="ok">',
      '    <button',
      '      class="rsp-iconbtn"',
      '      type="button"',
      '    >x</button>',
      '  </div>',
    ].join('\n'))
    const lines = shellUiControlErrors(multi, 'src/ui-RightPanel.vue')
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('src/ui-RightPanel.vue:3')
  })
})

describe('controlSkinErrors 既有口径不放宽（node-packages 回归）', () => {
  it('azb__tab 不在 node 包按钮白名单：controlSkinErrors 仍判 CTRL-03，而 shellUiControlErrors 豁免', () => {
    const sample = sfc('  <button type="button" class="azb__tab rsp-tab">参数</button>')
    const nodeErrors = controlSkinErrors(sample, 'Board.vue')
    expect(nodeErrors).toHaveLength(1)
    expect(nodeErrors[0]).toMatch(/^CTRL-03 /)
    expect(nodeErrors[0]).toContain('Board.vue:2')
    expect(shellUiControlErrors(sample, 'src/ui-RightPanel.vue')).toEqual([])
  })

  it('controlSkinErrors 仍只有四类：搜索 <input> 不产生 CTRL-05；壳界面判 CTL-05', () => {
    const sample = sfc('  <input type="text" class="rsp-search-input" placeholder="搜索参数…">')
    expect(controlSkinErrors(sample, 'Board.vue')).toEqual([])
    const uiErrors = shellUiControlErrors(sample, 'src/ui-RightPanel.vue')
    expect(uiErrors).toHaveLength(1)
    expect(uiErrors[0]).toMatch(/^CTRL-05 /)
  })

  it('checkPackageContract 对 node 包样本判定不变：azb__tab 仍判红、azb__btn 合规、搜索 input 不判 CTRL-05', () => {
    const withTab = makePackage('s3-tab-red', {
      'Board.vue': sfc('  <button type="button" class="azb__tab rsp-tab">参数</button>'),
    })
    const tabResult = checkPackageContract(withTab)
    expect(tabResult.ok).toBe(false)
    expect(tabResult.errors.some((e) => e.startsWith('CTRL-03') && e.includes('Board.vue:2'))).toBe(true)

    const clean = makePackage('s3-btn-ok', {
      'Board.vue': sfc('  <button type="button" class="azb__btn">参数</button>'),
    })
    const cleanResult = checkPackageContract(clean)
    expect(cleanResult.errors.filter((e) => e.startsWith('CTRL-'))).toEqual([])
    expect(cleanResult.ok).toBe(true)

    const search = makePackage('s3-search-no-ctrl05', {
      'Board.vue': sfc('  <input type="text" class="rsp-search-input" placeholder="搜索参数…">'),
    })
    const searchResult = checkPackageContract(search)
    expect(searchResult.errors.filter((e) => e.startsWith('CTRL-'))).toEqual([])
  })
})

describe('真实文件守卫：src/ui-RightPanel.vue', () => {
  it('迁移前静态样本必红（7 条 CTRL-03：rsp-iconbtn 等自绘按钮；azb__tab 已按壳界面白名单豁免）', () => {
    const errors = shellUiControlErrors(RIGHT_PANEL_BEFORE_SAMPLE, 'src/ui-RightPanel.vue')
    expect(errors).toHaveLength(7)
    expect(errors.every((e) => e.startsWith('CTRL-03 '))).toBe(true)
    expect(errors.some((e) => e.includes('src/ui-RightPanel.vue:6') && e.includes('rsp-iconbtn'))).toBe(true)
  })

  it('当前工作区 src/ui-RightPanel.vue 应为 0 条（静态防回退守卫：S2 迁移前为红，迁移后为绿）', () => {
    const file = path.join(process.cwd(), 'src', 'ui-RightPanel.vue')
    const source = fs.readFileSync(file, 'utf8')
    const errors = shellUiControlErrors(source, 'src/ui-RightPanel.vue')
    expect(errors).toEqual([])
  })
})
