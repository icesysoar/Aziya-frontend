import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

const read = (p: string): string => readFileSync(p, 'utf8')

describe('启动与全局报错：主题配色 / 具体加载项 / 完成即跳转', () => {
  it('启动屏与全局报错跟随节点壳主题，暗档不是纯黑、亮档是亮底白卡', () => {
    const html = read('src/index.html')
    expect(html).not.toContain('#161618')
    expect(html).not.toContain('--oa-boot-bg: #0a0a0b')
    const head = html.slice(0, html.indexOf('</style>'))
    expect(head).toMatch(/--oa-boot-bg:\s*#f2f2f7/)
    expect(head).toMatch(/--oa-boot-card:\s*#ffffff/)
    expect(head).toMatch(/html\[data-oa-boot="dark"\]\s*\{[^}]*--oa-boot-bg:\s*#111113/)
    expect(head).toMatch(/html\[data-oa-boot="dark"\]\s*\{[^}]*--oa-boot-card:\s*#18181a/)
    expect(html).toMatch(/\[data-oa-fatal\]\s*\{[^}]*background:\s*var\(--an-background,\s*var\(--oa-boot-bg\)\)/)
    expect(html).toMatch(/html\[data-oa-boot="dark"\]\s*\[data-oa-fatal\]\s*\{[^}]*--an-card:\s*var\(--oa-boot-card,\s*#18181a\)/)
    expect(html).toMatch(/\[data-oa-fatal\]\s*\{[^}]*--an-card:\s*var\(--oa-boot-card,\s*#ffffff\)/)
    expect(html).toMatch(/\.an-node-error__copy\s*\{[^}]*background:\s*var\(--an-card/)
    expect(html).toMatch(/\.an-node-error__copy\s*\{[^}]*color:\s*var\(--an-card-foreground/)
  })

  it('showFatal 不写死内联深色背景/前景色，按钮与面板都用主题令牌', () => {
    const html = read('src/index.html')
    const fatal = html.slice(html.indexOf('function showFatal('), html.indexOf('window.__openaziyaFatal__ ='))
    expect(fatal).not.toContain('background:#161618')
    expect(fatal).not.toContain('color:#e8e8ea')
    expect(fatal).toContain("wrap.setAttribute('data-oa-fatal', '1')")
    const btn = html.slice(html.indexOf('function btn('), html.indexOf('function showFatal('))
    expect(btn).toContain('var(--an-card-foreground')
    expect(btn).toContain('var(--an-border')
  })

  it('启动 7 步写明具体在加载什么对象，不是笼统的「装载/准备」', () => {
    const main = read('src/sys-main.ts')
    const labels = [...main.matchAll(/bootStage\('([^']+)'/g)].map((m) => m[1])
    expect(labels.length).toBeGreaterThanOrEqual(7)
    expect(labels.some((l) => l.includes('主题') || l.includes('语言'))).toBe(true)
    expect(labels.some((l) => l.includes('版本历史') || l.includes('模板'))).toBe(true)
    expect(labels.some((l) => l.includes('标签页'))).toBe(true)
    expect(labels.some((l) => l.includes('收藏') || l.includes('草稿'))).toBe(true)
    expect(labels.some((l) => l.includes('节点包') && l.includes('节点定义'))).toBe(true)
    expect(labels.some((l) => l.includes('画布') && l.includes('端口类型'))).toBe(true)
    expect(labels.some((l) => l.includes('主界面'))).toBe(true)
  })

  it('看门狗不覆盖具体阶段文案为笼统的「启动中…第 N 步」', () => {
    const html = read('src/index.html')
    expect(html).not.toMatch(/textContent\s*=\s*'启动中…第 /)
    expect(html).not.toMatch(/textContent\s*=\s*'启动较慢，仍在加载模块…/)
    const boot = read('src/sys-boot-screen.ts')
    expect(boot).not.toContain("el.classList.contains('is-slow')")
  })

  it('启动画面在真实启动完成后直接切到正常界面：不淡出、不等固定时长', () => {
    const boot = read('src/sys-boot-screen.ts')
    expect(boot).not.toContain('MIN_VISIBLE_MS')
    expect(boot).not.toContain('FADE_MS')
    const finish = boot.slice(boot.indexOf('export function finishBoot('))
    expect(finish).toMatch(/el\.remove\(\)/)
    expect(finish).not.toContain('is-done')
    expect(finish).not.toContain('transitionend')
    expect(finish).not.toMatch(/setTimeout\(\s*drop/)
    const html = read('src/index.html')
    expect(html).not.toMatch(/#app-loading\s*\{[^}]*transition:\s*opacity/)
    expect(html).not.toContain('#app-loading.is-done')
    expect(html).not.toContain("stale.classList.add('is-done')")
  })
})
