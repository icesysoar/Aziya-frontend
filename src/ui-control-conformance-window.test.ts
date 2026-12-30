/* ui-control-conformance-window.test.ts — 波 2 / T4：窗控与暂存 Dock 的控件一致性锁。
 * 以 check:package 实际使用的 controlSkinErrors 为唯一判据（壳自身界面另由 shellUiControlErrors 复核），
 * 锁住 src/ui-WindowControls.vue 与 src/ui-StashDock.vue 的 8 颗 <button> 均归壳按钮基类，
 * 且不靠删钮或摘掉既有布局钩子绕过判据。其余 CTRL 存量不在本锁范围。 */
// @vitest-environment node
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { controlSkinErrors, shellUiControlErrors } from './shell-package-contract.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHELL_BUTTON_BASE_CLASSES = ['azb__btn', 'an-control-btn', 'azb__menu-item'] as const

const TARGETS = [
  { rel: 'src/ui-WindowControls.vue', buttons: 3, hooks: ['window-ctl__btn'] },
  { rel: 'src/ui-StashDock.vue', buttons: 5, hooks: ['stash-dock__chip', 'stash-dock__act'] },
] as const

function readTarget(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8')
}

/** 只取 <template> 面并遮蔽 HTML 注释，避免注释里的示例按钮参与计数 */
function templateButtons(source: string): string[] {
  // 组件模板内部可再嵌 <template v-if> / </template>，故取首末之间的整段模板面
  const template = source.match(/<template\b[^>]*>([\s\S]*)<\/template>/)?.[1] ?? ''
  const clean = template.replace(/<!--[\s\S]*?-->/g, '')
  return clean.match(/<button\b[\s\S]*?>/g) ?? []
}

function classTokens(tag: string): string[] {
  const attr = tag.match(/\bclass\s*=\s*"([^"]*)"/)?.[1] ?? ''
  return attr.split(/\s+/).filter(Boolean)
}

describe('T4 窗控 / 暂存 Dock 控件一致性（check:package 同口径）', () => {
  for (const { rel, buttons, hooks } of TARGETS) {
    const source = readTarget(rel)

    it(`${rel} 在 controlSkinErrors 下零 CTRL-03`, () => {
      const errors = controlSkinErrors(source, rel).filter((e) => e.startsWith('CTRL-03 '))
      expect(errors, errors.join('\n')).toEqual([])
    })

    it(`${rel} 在 shellUiControlErrors 下零 CTRL-03`, () => {
      const errors = shellUiControlErrors(source, rel).filter((e) => e.startsWith('CTRL-03 '))
      expect(errors, errors.join('\n')).toEqual([])
    })

    it(`${rel} 的 ${buttons} 颗 <button> 均挂壳按钮基类且保留既有布局钩子`, () => {
      const tags = templateButtons(source)
      expect(tags).toHaveLength(buttons)
      for (const tag of tags) {
        const tokens = classTokens(tag)
        expect(tokens.some((t) => (SHELL_BUTTON_BASE_CLASSES as readonly string[]).includes(t)), tag)
          .toBe(true)
      }
      for (const hook of hooks) {
        expect(tags.some((tag) => classTokens(tag).includes(hook)), `缺布局钩子 ${hook}`).toBe(true)
      }
    })
  }
})
