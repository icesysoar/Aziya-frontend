import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkPackageContract, controlSkinErrors } from './shell-package-contract.ts'

/* T4：应用控件皮肤静态判红（CTRL-01..04）与内建 UI 源码目录 CLI 模式。
 * 判据口径与 scripts/audit-app-controls.ts（T0 清点）一致：壳控件命中不算绕过，自绘才判红。 */

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const REPO = process.cwd()
const CHECK_SCRIPT = path.join(REPO, 'src', 'sys-check-shell-package.ts')
const CLEAN = "export function register(ctx) { ctx.registerNode({ type: 'x.demo', widgets: {} }) }\n"

function makeTemp(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(root)
  return root
}

function sfc(template: string, script = '', style = ''): string {
  return `<template>\n${template}\n</template>\n<script setup lang="ts">\n${script}\n</script>\n${style ? `<style scoped>\n${style}\n</style>\n` : ''}\n`
}

function makePackage(id: string, extra: Record<string, string> = {}): string {
  const root = makeTemp('azpkg-ctrl-')
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: ['x.demo'], workflows: ['workflows/demo.json'], permissions: [],
  }))
  fs.writeFileSync(path.join(dir, 'index.mjs'), CLEAN)
  fs.writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), '# package contract\n\n契约版本：contract-11\n')
  fs.writeFileSync(path.join(dir, 'workflows/demo.json'), JSON.stringify({ page: 'demo', nodes: [{ id: 'n1', type: 'x.demo' }], edges: [] }))
  for (const [rel, content] of Object.entries(extra)) {
    const full = path.join(dir, ...rel.split('/'))
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, content)
  }
  return dir
}

function runCheck(dir: string): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, [CHECK_SCRIPT, dir], { cwd: REPO, encoding: 'utf8', timeout: 30000 })
  return { status: run.status, stdout: String(run.stdout ?? ''), stderr: String(run.stderr ?? '') }
}

describe('CTRL-01 下拉：裸 <select> 与自造下拉容器判红，壳下拉豁免', () => {
  it('反例：裸 <select> 报 CTRL-01，带 rel:line 与原因', () => {
    const errors = controlSkinErrors(sfc('  <select class="my-select"></select>'), 'Board.vue')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/^CTRL-01 /)
    expect(errors[0]).toContain('Board.vue:2')
    expect(errors[0]).toContain('<select>')
  })

  it('反例：自造下拉容器 provider-model-select__menu / an-select__menu 判红', () => {
    for (const token of ['provider-model-select__menu', 'an-select__menu']) {
      const errors = controlSkinErrors(sfc(`  <div class="${token}"></div>`), 'Board.vue')
      expect(errors, token).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-01 /)
      expect(errors[0]).toContain('Board.vue:2')
      expect(errors[0]).toContain(token)
    }
  })

  it('反例：裸 <select> 即使贴了 data-shell-control="dropdown" 仍报 CTRL-01', () => {
    const bare = controlSkinErrors(sfc('  <select data-shell-control="dropdown"></select>'), 'Board.vue')
    expect(bare).toHaveLength(1)
    expect(bare[0]).toMatch(/^CTRL-01 /)
    expect(bare[0]).toContain('Board.vue:2')

    const dynamic = controlSkinErrors(sfc('  <select :data-shell-control="\'dropdown\'"></select>'), 'Board.vue')
    expect(dynamic).toHaveLength(1)
    expect(dynamic[0]).toMatch(/^CTRL-01 /)
  })

  it('正例：壳组件 <AnSelect> 与壳下拉类零错误（data-shell-control 不再单独豁免）', () => {
    const errors = controlSkinErrors(sfc([
      '  <AnSelect class="seed-board__input" />',
      '  <an-select></an-select>',
      '  <div class="an-select"></div>',
      '  <div class="alpha-select-pop"></div>',
      '  <div class="azb__select azb__select--open"></div>',
      '  <div class="an-select an-select__menu"></div>',
      '  <div class="alpha-select-pop provider-model-select__menu"></div>',
      '  <select class="an-select" data-shell-control="dropdown"></select>',
    ].join('\n')), 'Board.vue')
    expect(errors).toEqual([])
  })
})

describe('CTRL-02 输出窗口：自绘 <pre>/output 容器判红，壳输出类豁免', () => {
  it('反例：llm-board__output 的 <pre> 与任意元素判红', () => {
    const preErrors = controlSkinErrors(sfc('  <pre class="llm-board__output">{{ result }}</pre>'), 'Board.vue')
    expect(preErrors).toHaveLength(1)
    expect(preErrors[0]).toMatch(/^CTRL-02 /)
    expect(preErrors[0]).toContain('Board.vue:2')
    expect(preErrors[0]).toContain('llm-board__output')

    const divErrors = controlSkinErrors(sfc('  <div class="llm-board__output"></div>'), 'Board.vue')
    expect(divErrors).toHaveLength(1)
    expect(divErrors[0]).toMatch(/^CTRL-02 /)
    expect(divErrors[0]).toContain('llm-board__output')
  })

  it('反例：<pre> 的 class 含 output/log/result 词段判红', () => {
    for (const cls of ['my-panel__result', 'run-log-view', 'debug_output']) {
      const errors = controlSkinErrors(sfc(`  <pre class="${cls}">x</pre>`), 'Board.vue')
      expect(errors, cls).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-02 /)
      expect(errors[0]).toContain(cls)
    }
  })

  it('正例：log-block-node / an-control-output 壳输出类与普通 <pre> 零错误', () => {
    const errors = controlSkinErrors(sfc([
      '  <div class="log-block-node">日志</div>',
      '  <div class="an-control-output">输出</div>',
      '  <pre class="code-snippet">纯代码块</pre>',
    ].join('\n')), 'Board.vue')
    expect(errors).toEqual([])
  })
})

describe('CTRL-03 按钮：裸 <button> 与自绘按钮族判红，壳基类豁免', () => {
  it('反例：无壳基类的原生 <button> 判红（含无 class 与仅自绘 class）', () => {
    const bare = controlSkinErrors(sfc('  <button type="button">确定</button>'), 'Board.vue')
    expect(bare).toHaveLength(1)
    expect(bare[0]).toMatch(/^CTRL-03 /)
    expect(bare[0]).toContain('Board.vue:2')
    expect(bare[0]).toContain('native:<button>')

    const classed = controlSkinErrors(sfc('  <button class="my-action" type="button">确定</button>'), 'Board.vue')
    expect(classed).toHaveLength(1)
    expect(classed[0]).toContain('class:my-action')
  })

  it('反例：自绘按钮族在 <button> 与任意元素上都判红', () => {
    const families = ['canvas-card-menu-button', 'canvas-color-picker-item', 'canvas-prompt__item', 'cap-canvas__swatch', 'seed-board__btn']
    for (const fam of families) {
      const onButton = controlSkinErrors(sfc(`  <button class="${fam} mod-draggable" type="button">x</button>`), 'Board.vue')
      expect(onButton, fam).toHaveLength(1)
      expect(onButton[0]).toMatch(/^CTRL-03 /)
      expect(onButton[0]).toContain(fam)

      const onSpan = controlSkinErrors(sfc(`  <span class="${fam}"></span>`), 'Board.vue')
      expect(onSpan, fam).toHaveLength(1)
      expect(onSpan[0]).toMatch(/^CTRL-03 /)
      expect(onSpan[0]).toContain(fam)
    }
  })

  it('正例：挂壳基类 azb__btn / an-control-btn / azb__menu-item 的按钮零错误（含带 data-shell-control 标记）', () => {
    const errors = controlSkinErrors(sfc([
      '  <button class="azb__btn azb__btn--ico" type="button">删</button>',
      '  <button class="an-control-btn" type="button">跑</button>',
      '  <button class="azb__menu-item azb__menu-item--icon" type="button">新建</button>',
      '  <button class="azb__btn azb__btn--ico" type="button" data-shell-control="button">带标记的壳按钮</button>',
    ].join('\n')), 'Board.vue')
    expect(errors).toEqual([])
  })
})

describe('CTRL-04 浮层/菜单容器：自绘浮层族判红，壳浮层类与壳标记豁免', () => {
  it('反例：自绘浮层族（精确 token 与 族--modifier）判红', () => {
    const families = ['canvas-popover', 'cap-canvas__menu', 'canvas-card-menu', 'canvas-menu', 'canvas-menu-container', 'canvas-prompt', 'canvas-submenu', 'k2-zoom']
    for (const fam of families) {
      const errors = controlSkinErrors(sfc(`  <div class="${fam}"></div>`), 'Board.vue')
      expect(errors, fam).toHaveLength(1)
      expect(errors[0]).toMatch(/^CTRL-04 /)
      expect(errors[0]).toContain('Board.vue:2')
    }
    const modifier = controlSkinErrors(sfc('  <div class="canvas-popover--pen"></div>'), 'Board.vue')
    expect(modifier).toHaveLength(1)
    expect(modifier[0]).toMatch(/^CTRL-04 /)
  })

  it('正例：an-menu-pop / azb__menu 壳浮层类与子元素零错误（data-shell-control 不再单独豁免）', () => {
    const errors = controlSkinErrors(sfc([
      '  <div class="an-menu-pop"></div>',
      '  <div class="azb__menu azb__menu--open"></div>',
      '  <div class="an-menu-pop canvas-card-menu" data-shell-control="popover"></div>',
      '  <div class="canvas-menu an-menu-pop" :data-shell-control="\'popover\'"></div>',
      '  <span class="canvas-menu__item">子元素不是容器</span>',
    ].join('\n')), 'Board.vue')
    expect(errors).toEqual([])
  })
})

describe('T9 收紧：data-shell-control 仅作元数据，marker-only 四类均判红', () => {
  it('反例：marker-only 四类标签无壳基类分别报 CTRL-01..04', () => {
    const cases: Array<{ template: string; code: string; label: string }> = [
      { template: '  <select data-shell-control="dropdown"></select>', code: 'CTRL-01', label: 'dropdown' },
      { template: '  <pre class="llm-board__output" data-shell-control="output">x</pre>', code: 'CTRL-02', label: 'output' },
      { template: '  <button data-shell-control="button">确定</button>', code: 'CTRL-03', label: 'button' },
      { template: '  <div class="canvas-popover" data-shell-control="popover"></div>', code: 'CTRL-04', label: 'popover' },
    ]
    for (const c of cases) {
      const errors = controlSkinErrors(sfc(c.template), 'Board.vue')
      expect(errors, c.label).toHaveLength(1)
      expect(errors[0]).toMatch(new RegExp(`^${c.code} `))
      expect(errors[0], c.label).toContain('Board.vue:2')
    }
  })

  it('反例：动态 :data-shell-control / v-bind:data-shell-control 同样不豁免', () => {
    const cases: Array<{ template: string; code: string; label: string }> = [
      { template: '  <select :data-shell-control="\'dropdown\'"></select>', code: 'CTRL-01', label: 'dropdown' },
      { template: '  <pre class="my-output" :data-shell-control="\'output\'">x</pre>', code: 'CTRL-02', label: 'output' },
      { template: '  <button v-bind:data-shell-control="\'button\'">确定</button>', code: 'CTRL-03', label: 'button' },
      { template: '  <div class="canvas-popover--pen" :data-shell-control="\'popover\'"></div>', code: 'CTRL-04', label: 'popover' },
    ]
    for (const c of cases) {
      const errors = controlSkinErrors(sfc(c.template), 'Board.vue')
      expect(errors, c.label).toHaveLength(1)
      expect(errors[0]).toMatch(new RegExp(`^${c.code} `))
    }
  })

  it('正例：标记只作元数据，同时命中真实壳组件/壳基类时仍零错误', () => {
    const errors = controlSkinErrors(sfc([
      '  <AnSelect data-shell-control="dropdown" />',
      '  <pre class="log-block-node" data-shell-control="output">日志</pre>',
      '  <button class="azb__btn" type="button" data-shell-control="button">好</button>',
      '  <div class="an-menu-pop canvas-popover" data-shell-control="popover"></div>',
    ].join('\n')), 'Board.vue')
    expect(errors).toEqual([])
  })
})

describe('CTRL 判定细则：注释不误报、同行同类去重、脚本壳调用豁免', () => {
  it('注释（HTML / JS / CSS）与脚本字符串里的自绘字样零错误', () => {
    const source = sfc(
      [
        '  <!-- <select class="x"></select> -->',
        '  <!--',
        '    <button type="button">老按钮注释</button>',
        '    <pre class="llm-board__output"></pre>',
        '  -->',
        '  <button class="azb__btn" type="button">好</button>',
      ].join('\n'),
      [
        '// <div class="canvas-popover"></div>',
        '/* <select></select><button type="button">x</button> */',
        "const raw = '<button type=\"button\">script string</button>'",
      ].join('\n'),
      [
        '/* .canvas-popover { color: red } */',
        '.x { color: var(--an-fg); }',
      ].join('\n'),
    )
    expect(controlSkinErrors(source, 'Board.vue')).toEqual([])
  })

  it('脚本里的 ctx.controls.* / shellControls.* 调用不算自绘（逻辑由壳渲染）', () => {
    const source = `<script setup lang="ts">
function paint() {
  ctx.controls.select({ label: '模型', options: [] })
  ctx.controls.button({ label: '运行' })
  ctx.controls.output({ value: '' })
  ctx.controls.menu({ items: [] })
  ctx.controls.popover({ content: '' })
  shellControls.select({ label: 'x' })
  shellControls.button({ label: 'y' })
  shellControls.output({ value: '' })
  shellControls.menu({ items: [] })
  shellControls.popover({ content: '' })
}
</script>
<template>
  <button class="azb__btn" type="button">好</button>
</template>
`
    expect(controlSkinErrors(source, 'Board.vue')).toEqual([])
  })

  it('同一行同类只报一次；同一行不同类各报一次', () => {
    const sameCategory = sfc('  <button class="seed-board__btn">a</button><button class="seed-board__btn">b</button>')
    const one = controlSkinErrors(sameCategory, 'Board.vue')
    expect(one).toHaveLength(1)
    expect(one[0]).toMatch(/^CTRL-03 /)

    const twoCategories = sfc('  <button class="my-btn" type="button"><div class="canvas-popover"></div></button>')
    const both = controlSkinErrors(twoCategories, 'Board.vue')
    expect(both.map((e) => e.slice(0, 7)).sort()).toEqual(['CTRL-03', 'CTRL-04'])
    expect(both.every((e) => e.includes('Board.vue:2'))).toBe(true)
  })

  it('多行模板按元素起始标签行报行号', () => {
    const source = sfc([
      '  <div class="ok">',
      '    <button',
      '      class="canvas-card-menu-button"',
      '      type="button"',
      '    >x</button>',
      '  </div>',
    ].join('\n'))
    const errors = controlSkinErrors(source, 'Board.vue')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('Board.vue:3')
  })
})

describe('checkPackageContract 接入 .vue 扫描', () => {
  it('反例：可安装包含自绘 .vue 时判红并带 CTRL-03', () => {
    const dir = makePackage('ctrl-bad', {
      'Board.vue': sfc('  <button type="button">自绘按钮</button>'),
    })
    const result = checkPackageContract(dir)
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.startsWith('CTRL-03') && e.includes('Board.vue:2'))).toBe(true)
  })

  it('正例：合规 .vue 与不含 .vue 的包都不出现 CTRL 错误', () => {
    const cleanVue = makePackage('ctrl-ok-vue', {
      'sub/Panel.vue': sfc([
        '  <AnSelect />',
        '  <button class="azb__btn" type="button">跑</button>',
        '  <div class="log-block-node">日志</div>',
        '  <div class="an-menu-pop"></div>',
      ].join('\n')),
    })
    const withVue = checkPackageContract(cleanVue)
    expect(withVue.errors.filter((e) => e.startsWith('CTRL-'))).toEqual([])

    const noVue = checkPackageContract(makePackage('ctrl-ok-plain'))
    expect(noVue.errors.filter((e) => e.startsWith('CTRL-'))).toEqual([])
  })
})

describe('sys-check-shell-package 内建 UI 源码目录模式（CLI）', () => {
  it('无 package.json 含 .vue 的目录：自绘判红退出 1，合规退出 0 且递归计数', () => {
    const badDir = makeTemp('aziya-ui-bad-')
    fs.writeFileSync(path.join(badDir, 'Board.vue'), sfc('  <button type="button">自绘</button>'))
    const bad = runCheck(badDir)
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('PACKAGE=RED CTRL-03')
    expect(bad.stderr).toContain('Board.vue:2')

    const cleanDir = makeTemp('aziya-ui-ok-')
    fs.mkdirSync(path.join(cleanDir, 'sub'), { recursive: true })
    fs.writeFileSync(path.join(cleanDir, 'Board.vue'), sfc('  <button class="azb__btn" type="button">好</button>'))
    fs.writeFileSync(path.join(cleanDir, 'sub', 'Panel.vue'), sfc('  <div class="log-block-node">日志</div>'))
    const clean = runCheck(cleanDir)
    expect(clean.status).toBe(0)
    expect(clean.stdout).toContain('PACKAGE=OK (ui-source controls: 2 files)')
  })

  it('无 specVersion 的私有 package.json（如 llm）走 UI 源码模式，不走可安装包 manifest 检查', () => {
    const badDir = makeTemp('aziya-ui-llm-bad-')
    fs.writeFileSync(path.join(badDir, 'package.json'), JSON.stringify({ name: '@ninfer/llm', version: '1.0.0', private: true, type: 'module' }))
    fs.writeFileSync(path.join(badDir, 'Board.vue'), sfc('  <pre class="llm-board__output">x</pre>'))
    const bad = runCheck(badDir)
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain('PACKAGE=RED CTRL-02')
    expect(bad.stderr).not.toContain('缺 index.mjs')

    const cleanDir = makeTemp('aziya-ui-llm-ok-')
    fs.writeFileSync(path.join(cleanDir, 'package.json'), JSON.stringify({ name: '@ninfer/llm', version: '1.0.0', private: true, type: 'module' }))
    fs.writeFileSync(path.join(cleanDir, 'Board.vue'), sfc('  <AnSelect />'))
    const clean = runCheck(cleanDir)
    expect(clean.status).toBe(0)
    expect(clean.stdout).toContain('PACKAGE=OK (ui-source controls: 1 files)')
  })
})
