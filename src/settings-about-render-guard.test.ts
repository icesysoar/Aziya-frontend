// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SRC = resolve(process.cwd(), 'src/SettingsModal.vue')
const source = readFileSync(SRC, 'utf8')

/**
 * 回归闸：关于页 renderAboutPanel 曾因 `appPackage is not defined` 白屏 ——
 * 04e56c2 改版本单一真相源时删了 `import appPackage from '../package.json'`，
 * 但 renderAboutPanel 里 `const pkg = appPackage` 仍在，运行时 ReferenceError 整页崩。
 * 这条闸把「用到即必须有 import」固化成可运行断言，防同类漏改。
 */
describe('关于页渲染守卫：源码引用的标识符必须有定义', () => {
  it('appPackage 被 renderAboutPanel 引用时必须有对应 import', () => {
    const usesAppPackage = /appPackage\s+as\s+unknown|const\s+\w+\s*=\s*appPackage\b/.test(source)
    if (!usesAppPackage) return // 若未来整段移除，本闸不适用
    expect(source, 'renderAboutPanel 用了 appPackage，但 import 被删 → 关于页会白屏').toMatch(
      /import\s+appPackage\s+from\s+['"]\.\.\/package\.json['"]/
    )
  })

  it('技术栈表格的版本号真相源仍走构建期 __APP_VERSION__，不被 appPackage.version 取代', () => {
    // 防另一头回归：有人为图省事把版本徽章改回 appPackage.version，重新引入双源
    const badge = source.match(/about-version-badge[^\n]*/g) || []
    for (const line of badge) {
      expect(line).not.toContain('appPackage')
    }
  })
})
