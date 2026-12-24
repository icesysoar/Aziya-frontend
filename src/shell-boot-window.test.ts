import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const read = (p: string): string => readFileSync(p, 'utf8')

describe('Houdini 小窗启动 / 报错居中并保留顶栏', () => {
  it('全局报错面板垂直+水平居中，且顶栏保留最小化/最大化/关闭窗控', () => {
    const html = read('src/index.html')
    expect(html).toMatch(/\[data-oa-fatal\]\s*\{[^}]*align-items:\s*center/)
    expect(html).toMatch(/\[data-oa-fatal\]\s*\{[^}]*justify-content:\s*center/)
    expect(html).toMatch(/\.an-node-error\s*\{[^}]*margin:\s*0 auto/)
    expect(html).toContain('oa-fatal-topbar')
    expect(html).toContain('windowControl')
    expect(html).toContain("'minimize', '最小化'")
    expect(html).toContain("'maximize', '最大化'")
    expect(html).toContain("'close', '关闭'")
    expect(html).toContain('data-win-action')
  })

  it('主进程以 Houdini 小窗启动，启动完成后扩回正常尺寸', () => {
    const main = read('src/sys-electron-main.ts')
    const metrics = read('src/core-window-metrics.ts')
    // 尺寸期望值收归 core-window-metrics（多端适配批次 0）：启动屏 720×420 不变，主窗 1180×800 不变
    expect(metrics).toMatch(/splash:\s*\{\s*prefer:\s*\{\s*width:\s*720,\s*height:\s*420\s*\}/)
    expect(metrics).toMatch(/normal:\s*\{\s*prefer:\s*\{\s*width:\s*1180,\s*height:\s*800\s*\}/)
    expect(main).toContain("planWindow('splash'")
    expect(main).toContain("ipcMain.handle('boot:finish'")
    expect(main).toContain("planWindow('normal'")
    expect(main).toContain('setMinimumSize')
    expect(main).toContain('setSize')
    expect(main).not.toMatch(/setSize\([^)]*,\s*true\)/)
  })

  it('报错页顶栏与正常节点壳顶栏同款：品牌钮 + 胶囊圆钮 + 节点/应用分段 + 右栏镜像 + 窗控', () => {
    const html = read('src/index.html')
    const fatal = html.slice(html.indexOf('function showFatal('), html.indexOf('window.__openaziyaFatal__ ='))
    for (const cls of ['oa-fatal-topbar__logbar', 'oa-fatal-topbar__round', 'oa-fatal-topbar__modes', 'oa-fatal-topbar__mirror']) {
      expect(html).toContain(cls)
    }
    expect(fatal).toContain('data-oa-fatal-mode')
    // 与 .ws-topbar 同构的三段栅格
    expect(html).toMatch(/\.oa-fatal-topbar\s*\{[^}]*display:\s*grid/)
    expect(html).toMatch(/\.oa-fatal-topbar\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*auto\)\s+minmax\(0,\s*1fr\)\s+minmax\(0,\s*auto\)/)
    // 品牌区只有 22px 品牌标（28px 按钮），不再在顶栏写「Aziya」文字
    expect(fatal).not.toContain('<span>Aziya</span>')
    expect(html).toMatch(/\.oa-fatal-topbar__brand\s*\{[^}]*width:\s*28px/)
    expect(html).toMatch(/\.oa-fatal-topbar__brand svg\s*\{[^}]*width:\s*22px/)
  })

  it('启动完成后渲染层通知主进程扩窗；致命错误也会扩窗以免报错被小窗裁掉', () => {
    const boot = read('src/sys-boot-screen.ts')
    expect(boot).toContain('bootFinish')
    const html = read('src/index.html')
    const fatal = html.slice(html.indexOf('function showFatal('), html.indexOf('window.__openaziyaFatal__ ='))
    expect(fatal).toContain('bootFinish')
    const preload = read('src/sys-preload.ts')
    expect(preload).toContain('bootFinish')
    expect(preload).toContain("'boot:finish'")
  })

  it('启动屏为 C4D 式小窗：上壁纸/媒体区 + 下信息栏', () => {
    const html = read('src/index.html')
    expect(html).toMatch(/#app-loading\s*\.oa-splash\s*\{[^}]*width:\s*720px/)
    expect(html).toMatch(/#app-loading\s*\.oa-splash\s*\{[^}]*height:\s*420px/)
    expect(html).toContain('oa-splash-stage')
    expect(html).toContain('oa-splash-info')
  })
})
