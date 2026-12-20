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

  it('软件更新行与顶栏升级流程同源（共用 updater-flow，不在设置页另起一套状态）', () => {
    // 两处界面各写一份升级状态机 → 设置页下载时顶栏不知道、顶栏下载时设置页看不到进度。
    // 这条闸锁住：设置页必须从 updater-flow.ts 读共享状态，并渲染圆形进度环。
    expect(source).toMatch(/from '\.\/updater-flow\.ts'/)
    expect(source).toMatch(/updaterFlow\.busy/)
    expect(source).toMatch(/alpha-settings__about-update-ring/)
    expect(source).not.toMatch(/const updaterStatus = ref\(/)
    expect(source).not.toMatch(/window\.electron\.updaterUpdate\(\)/)
  })

  it('关于页「关注作者」的 GitHub 链接必须指向本仓库（不得残留旧项目 Alpha-Node）', () => {
    // 用户 2026-12-20：关于页 GitHub 点过去是旧项目 Alpha-Node，不是本项目的仓库。
    const m = source.match(/label:\s*'GitHub'[^\n]*href:\s*'([^']+)'/)
    expect(m, '关于页缺少 GitHub 社交链接').not.toBeNull()
    expect(m![1]).toBe('https://github.com/icesysoar/Aziya-frontend')
    expect(source).not.toMatch(/github\.com\/icesysoar\/Alpha-Node/)
  })
})
