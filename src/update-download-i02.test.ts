import { describe, expect, it } from 'vitest'
import { downloadWithFallback, progressFromBytes } from './update-download-i02.ts'

describe('I02 下载失败自动回退', () => {
  it('首选源下载失败时自动退到下一源', async () => {
    const r = await downloadWithFallback({
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      env: { AZIYA_UPDATE_URL: 'https://cdn.example.com/updates' },
      probe: (s) => s.kind === 'custom' ? { ok: true, bytesPerSec: 900_000 } : { ok: true, bytesPerSec: 100_000 },
      download: async (s) => s.id !== 'custom', // 自有 CDN 故意失败，验证退到镜像/直链
    })
    expect(r.ok).toBe(true)
    expect(r.sourceId).not.toBe('custom')
    expect(r.tried.length).toBeGreaterThanOrEqual(2)
  })

  it('所有源都失败时诚实报失败并列出尝试过的源', async () => {
    const r = await downloadWithFallback({
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      probe: () => ({ ok: false, bytesPerSec: 0 }),
      download: async () => false,
    })
    expect(r.ok).toBe(false)
    expect(r.tried.length).toBeGreaterThanOrEqual(2)
    expect(r.error).toMatch(/下载失败/)
  })

  it('下载成功即停，不继续尝试后续源', async () => {
    const calls: string[] = []
    const r = await downloadWithFallback({
      version: '0.1.21',
      asset: 'Aziya-0.1.21-Windows-x64.exe',
      probe: () => ({ ok: true, bytesPerSec: 500_000 }),
      download: async (s) => { calls.push(s.id); return true },
    })
    expect(r.ok).toBe(true)
    expect(calls.length).toBe(1)
  })

  it('进度按真实字节，慢网保留小数不抹 0', () => {
    expect(progressFromBytes(500_000, 133_117_029).percent).toBeGreaterThan(0)
    expect(progressFromBytes(500_000, 133_117_029).percent).toBeLessThan(1)
  })
})
