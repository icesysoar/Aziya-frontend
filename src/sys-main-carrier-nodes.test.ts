import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('壳启动生产注册 core.carrier.*（D2）', () => {
  it('sys-main.ts 在壳级基础设施位调用 registerCarrierNodes（先于包装载）', () => {
    const src = readFileSync(new URL('./sys-main.ts', import.meta.url), 'utf8')
    expect(src).toContain('registerCarrierNodes()')
    const iComfy = src.indexOf('registerComfyPortTypes()')
    const iCarrier = src.indexOf('registerCarrierNodes()')
    expect(iComfy).toBeGreaterThanOrEqual(0)
    expect(iCarrier).toBeGreaterThan(iComfy)
  })
})
