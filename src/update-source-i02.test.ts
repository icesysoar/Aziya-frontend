// I02 下载源可配置 + 多源测速：before-red 守卫。
// 断言的是真实行为：默认源清单、env 覆盖、测速选最快、失败回退、进度按字节。
import { describe, expect, it } from 'vitest'

const MODULE = './update-source-i02.ts'

async function load() {
  return await import(MODULE) as typeof import('./update-source-i02.ts')
}

describe('I02 下载源可配置 + 多源测速', () => {
  it('默认源清单含 GitHub 直链与 gh-proxy 镜像，且可注入自有 CDN', async () => {
    const m = await load()
    const def = m.defaultUpdateSources()
    expect(def.length).toBeGreaterThanOrEqual(2)
    expect(def.some((s) => s.kind === 'github')).toBe(true)
    expect(def.some((s) => s.kind === 'mirror' && s.baseUrl.includes('gh-proxy'))).toBe(true)
    const custom = m.defaultUpdateSources('https://cdn.example.com/aziya/')
    expect(custom.some((s) => s.kind === 'custom' && s.baseUrl === 'https://cdn.example.com/aziya/')).toBe(true)
  })

  it('源 URL 拼接：github 直链与镜像前缀都指向同一安装包文件名', async () => {
    const m = await load()
    const asset = 'Aziya-0.1.21-Windows-x64.exe'
    expect(m.assetUrl({ id: 'github', kind: 'github', owner: 'icesysoar', repo: 'Aziya-frontend' }, asset))
      .toBe('https://github.com/icesysoar/Aziya-frontend/releases/download/v0.1.21/Aziya-0.1.21-Windows-x64.exe')
    expect(m.assetUrl({ id: 'mirror', kind: 'mirror', baseUrl: 'https://gh-proxy.com/' }, asset))
      .toBe('https://gh-proxy.com/https://github.com/icesysoar/Aziya-frontend/releases/download/v0.1.21/Aziya-0.1.21-Windows-x64.exe')
  })

  it('测速选最快：注入测速函数，快的源胜出；全失败时回退默认首源', async () => {
    const m = await load()
    const sources = m.defaultUpdateSources()
    const rank = await m.pickFastestSource(sources, {
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      probe: async (s) => s.id === 'mirror' ? { ok: true, bytesPerSec: 500_000 }
        : s.id === 'github' ? { ok: true, bytesPerSec: 80_000 } : { ok: false, bytesPerSec: 0 },
    })
    expect(rank.chosen.id).toBe('mirror')
    expect(rank.results.length).toBe(sources.length)
    const fallback = await m.pickFastestSource(sources, {
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      probe: async () => ({ ok: false, bytesPerSec: 0 }),
    })
    expect(fallback.chosen.id).toBe(sources[0].id)
    expect(fallback.fallback).toBe(true)
  })

  it('进度按真实字节算：慢网下不把 0.x% 抹成 0，且不越过 100', async () => {
    const m = await load()
    const p1 = m.byteProgress(1_000_000, 133_000_000)
    expect(p1.percent).toBeGreaterThan(0)
    expect(p1.percent).toBeLessThan(1)
    expect(p1.text).toMatch(/MB/)
    expect(m.byteProgress(200_000_000, 133_000_000).percent).toBe(100)
  })

  it('T5 选中下载源落日志：测速结果与选中源写进同一行', async () => {
    const m = await load()
    const sources = m.defaultUpdateSources()
    const picked = await m.pickFastestSource(sources, {
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      probe: (s) => s.id === 'mirror' ? { ok: true, bytesPerSec: 512_000 } : { ok: true, bytesPerSec: 81_920 },
    })
    const line = m.formatSourceProbeLog(picked.results, picked.chosen)
    expect(line).toContain('[updater]')
    expect(line).toContain('mirror=500KB/s')
    expect(line).toContain('github=80KB/s')
    expect(line).toContain('选中下载源=mirror')
    const none = m.formatSourceProbeLog([{ source: sources[0], url: '', result: { ok: false, bytesPerSec: 0 } }], null)
    expect(none).toContain('github=失败')
    expect(none).toContain('选中下载源=无')
  })
})
