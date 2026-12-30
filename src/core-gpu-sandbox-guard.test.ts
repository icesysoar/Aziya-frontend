// @vitest-environment node
// 编译版白屏防再生：GPU 子进程沙盒降级唯一判据 + 主进程接线守卫。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decideGpuSandboxDowngrade } from './core-sandbox-policy.ts'

const ROOT = path.resolve(__dirname, '..')

describe('GPU 沙盒降级判据（装机态白屏修复，2026-12-30）', () => {
  it('dev 态无冲突信号：保持官方默认', () => {
    const d = decideGpuSandboxDowngrade({}, false)
    expect(d.downgrade).toBe(false)
  })

  it('dev 态 launch.ts 冲突信号或显式降级：降级', () => {
    expect(decideGpuSandboxDowngrade({ AZIYA_SANDBOX_CONFLICT: '1' }, false).downgrade).toBe(true)
    expect(decideGpuSandboxDowngrade({ AZIYA_NO_SANDBOX: '1' }, false).downgrade).toBe(true)
  })

  it('装机态默认仅降 GPU 沙盒（双击 exe 不经 launch.ts，否则 exit_code=5 → FATAL 白屏）', () => {
    const d = decideGpuSandboxDowngrade({}, true)
    expect(d.downgrade).toBe(true)
    expect(d.reason).toContain('AZIYA_ALLOW_SANDBOX=1')
  })

  it('AZIYA_ALLOW_SANDBOX=1 可回官方默认（不允许永久静默降级）', () => {
    expect(decideGpuSandboxDowngrade({ AZIYA_ALLOW_SANDBOX: '1' }, true).downgrade).toBe(false)
    expect(decideGpuSandboxDowngrade({ AZIYA_ALLOW_SANDBOX: '1', AZIYA_SANDBOX_CONFLICT: '1' }, true).downgrade).toBe(false)
  })

  it('主进程只从 core-sandbox-policy 取判据，不在本文件另写第二份条件', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'sys-electron-main.ts'), 'utf8')
    expect(src).toContain("import { decideGpuSandboxDowngrade } from './core-sandbox-policy.ts'")
    expect(src).toContain('decideGpuSandboxDowngrade(process.env, app.isPackaged)')
    expect(src).toContain("app.commandLine.appendSwitch('disable-gpu-sandbox')")
    expect(src).not.toContain("if (process.env.AZIYA_SANDBOX_CONFLICT === '1')")
  })
})
