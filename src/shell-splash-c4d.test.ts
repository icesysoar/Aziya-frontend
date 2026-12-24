/**
 * shell-splash-c4d.test.ts — C4D 式启动屏守卫
 * 契约：720×420 小窗、上方壁纸/媒体区 + 下方信息栏、userData/splash 自动识别图片/GIF/视频。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { WINDOW_METRICS } from './core-window-metrics.ts'

const root = path.resolve(__dirname, '..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

describe('C4D 式启动屏契约', () => {
  it('主进程小窗 720×420，与 index.html 的 .oa-splash 同尺寸', () => {
    const main = read('src/sys-electron-main.ts')
    const html = read('src/index.html')
    // 期望尺寸在 core-window-metrics（批次 0 收归）；桌面档仍 720×420，与样式同尺寸
    expect(WINDOW_METRICS.splash.prefer).toEqual({ width: 720, height: 420 })
    expect(main).toContain("planWindow('splash'")
    expect(html).toMatch(/#app-loading \.oa-splash \{\s*width: 720px;[\s\S]*?height: 420px;/)
  })

  it('启动屏分上媒体区与下信息栏，保留契约类名与看门狗钩子', () => {
    const html = read('src/index.html')
    expect(html).toContain('oa-splash-stage')
    expect(html).toContain('oa-splash-info')
    expect(html).toContain('oa-splash-media')
    expect(html).toContain('oa-splash-sub')
    expect(html).toContain('oa-splash-fill')
    expect(html).toContain('oa-splash-meta')
    // 默认渐变底 + logo（无媒体时不空白）
    expect(html).toMatch(/\.oa-splash-stage[\s\S]*?linear-gradient/)
    expect(html).toContain('oa-splash-logo')
    // CSP 放行只读媒体协议，且注入元素真的把 src 指到协议 URL
    expect(html).toMatch(/img-src[^"]*aziya-splash:/)
    expect(html).toMatch(/media-src[^"]*aziya-splash:/)
    expect(html).toContain("el.setAttribute('src', m.url)")
  })

  it('主进程注册只读 aziya-splash 协议，preload 暴露 splashMedia', () => {
    const main = read('src/sys-electron-main.ts')
    const preload = read('src/sys-preload.ts')
    expect(main).toContain("protocol.handle('aziya-splash'")
    expect(main).toContain("scheme: 'aziya-splash'")
    expect(preload).toContain('splashMedia')
  })

  it('固定目录 splash/splash.{png,jpg,gif,webp,mp4,webm} 自动识别图片/GIF/视频', async () => {
    let mod: typeof import('./core-splash-media.ts')
    try {
      mod = await import('./core-splash-media.ts')
    } catch (e) {
      throw new Error(`缺少 src/core-splash-media.ts：${String(e)}`)
    }
    expect(mod.SPLASH_MEDIA_NAMES).toEqual([
      'splash.png', 'splash.jpg', 'splash.jpeg', 'splash.gif', 'splash.webp', 'splash.mp4', 'splash.webm',
    ])
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-splash-test-'))
    try {
      expect(mod.resolveSplashMedia(dir)).toBeNull()
      for (const [name, kind] of [
        ['splash.png', 'image'], ['splash.gif', 'image'], ['splash.mp4', 'video'],
      ] as const) {
        const splashDir = path.join(dir, 'splash')
        fs.mkdirSync(splashDir, { recursive: true })
        const file = path.join(splashDir, name)
        fs.writeFileSync(file, 'x')
        const got = mod.resolveSplashMedia(dir)
        expect(got?.kind).toBe(kind)
        expect(got?.name).toBe(name)
        expect(got?.url.startsWith('aziya-splash:/')).toBe(true)
        fs.unlinkSync(file)
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('协议请求兼容 Electron 规范化后的 host 形态，且挡住路径穿越', async () => {
    const { resolveSplashRequest } = await import('./core-splash-media.ts')
    const root = path.join(os.tmpdir(), 'aziya-splash-req')
    expect(resolveSplashRequest(root, 'aziya-splash://splash.png/', 'GET')).toEqual({
      ok: true, abs: path.join(root, 'splash.png'), mime: 'image/png',
    })
    expect(resolveSplashRequest(root, 'aziya-splash:/splash.mp4', 'GET').ok).toBe(true)
    expect(resolveSplashRequest(root, 'aziya-splash://evil/%2e%2e%2fsplash.png', 'GET').ok).toBe(false)
    expect(resolveSplashRequest(root, 'aziya-splash://splash.png/', 'POST').ok).toBe(false)
  })
})
