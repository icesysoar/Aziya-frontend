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
    expect(main).toMatch(/SPLASH_WIN\s*=\s*\{\s*width:\s*460,\s*height:\s*260\s*\}/)
    expect(main).toContain("ipcMain.handle('boot:finish'")
    expect(main).toContain('setMinimumSize')
    expect(main).toContain('setSize')
    expect(main).toContain('NORMAL_WIN')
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

  it('启动屏为小窗形态：品牌在上、具体加载内容在底部', () => {
    const html = read('src/index.html')
    expect(html).toMatch(/#app-loading\s*\.oa-splash\s*\{[^}]*width:\s*460px/)
    expect(html).toMatch(/#app-loading\s*\.oa-splash\s*\{[^}]*height:\s*260px/)
    expect(html).toMatch(/#app-loading\s*\.oa-splash-progress\s*\{[^}]*margin-top:\s*auto/)
    expect(html).toContain('oa-splash-top')
  })
})
