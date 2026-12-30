// @vitest-environment node
// 装机版白屏防再生（2026-12-30）：开发态判据唯一出处 + 装机档忽略用户级残留环境变量。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveDevMode } from './core-dev-policy.ts'

const ROOT = path.resolve(__dirname, '..')
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8')

describe('开发态判据（装机版白屏修复，2026-12-30）', () => {
  it('无开关：加载内置 dist', () => {
    expect(resolveDevMode({}, false)).toMatchObject({ dev: false, ignoredPackagedEnv: false })
  })

  it('非装机档 + AZIYA_DEV/OPENAZIYA_DEV=1：走开发态', () => {
    expect(resolveDevMode({ AZIYA_DEV: '1' }, false)).toMatchObject({ dev: true, ignoredPackagedEnv: false })
    expect(resolveDevMode({ OPENAZIYA_DEV: '1' }, false)).toMatchObject({ dev: true, ignoredPackagedEnv: false })
  })

  it('装机档 + 用户级残留 AZIYA_DEV=1/OPENAZIYA_DEV=1：一律忽略，回内置 dist', () => {
    for (const env of [{ AZIYA_DEV: '1' }, { OPENAZIYA_DEV: '1' }, { AZIYA_DEV: '1', OPENAZIYA_DEV: '1' }]) {
      const d = resolveDevMode(env, true)
      expect(d.dev).toBe(false)
      expect(d.ignoredPackagedEnv).toBe(true)
      expect(d.reason).toContain('忽略')
    }
  })

  it('主进程只从 core-dev-policy 取判据，且先判装机档再算 IS_DEV', () => {
    const src = read('src/sys-electron-main.ts')
    expect(src).toContain("import { resolveDevMode } from './core-dev-policy.ts'")
    expect(src).toContain('resolveDevMode(process.env as Record<string, string | undefined>, IS_PACKAGED)')
    expect(src).toContain('const IS_DEV = devModeDecision.dev')
    expect(src).toContain('if (devModeDecision.ignoredPackagedEnv) console.warn')
    expect(src).not.toMatch(/const IS_DEV\s*=\s*process\.env\.AZIYA_DEV/)
    // IS_PACKAGED 的定义必须在 resolveDevMode 调用之前
    expect(src.indexOf('const IS_PACKAGED =')).toBeLessThan(src.indexOf('resolveDevMode(process.env'))
  })

  it('壳内浏览器窗不再直接读原始 OPENAZIYA_DEV（沿用主进程归一化的 AZIYA_DEV）', () => {
    const src = read('src/sys-shell-browser-window.ts')
    expect(src).not.toContain("process.env.OPENAZIYA_DEV === '1'")
    expect(src).toContain("process.env.AZIYA_DEV === '1'")
  })
})
