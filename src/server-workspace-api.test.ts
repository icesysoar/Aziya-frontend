// @vitest-environment node
/* server-workspace-api.test.ts —— P1-13 后端执行器只读工作区接口（context.workspace）
 * 覆盖：权限门（workspace.read 未登记 100% 拦）、listFiles（过滤/越界/忽略目录）、
 * readFile（相对路径限定 + 越界拒绝 + 大小上限）、gitStatus（真实临时仓库）。 */
import { afterAll, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createShellServerContext } from './sys-shell-package-server.ts'

const tempRoots: string[] = []
function makePkg(permissions: string[]): { dir: string; root: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-svr-ws-'))
  tempRoots.push(base)
  const dir = path.join(base, 'pkg')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ specVersion: 2, id: 'pkg', name: 'pkg', version: '1.0.0', entry: 'index.mjs', types: ['pkg/t'], permissions }), 'utf8')
  const root = path.join(base, 'workspace')
  fs.mkdirSync(path.join(root, 'src', 'nested'), { recursive: true })
  fs.mkdirSync(path.join(root, 'node_modules', 'x'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'export const a = 1\n', 'utf8')
  fs.writeFileSync(path.join(root, 'src', 'nested', 'b.ts'), 'export const b = 2\n', 'utf8')
  fs.writeFileSync(path.join(root, 'node_modules', 'x', 'skip.js'), 'skip\n', 'utf8')
  return { dir, root }
}

describe('P1-13 context.workspace 只读工作区 API', () => {
  afterAll(() => {
    for (const dir of tempRoots) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 清理失败不影响断言 */ } }
  })

  it('未登记 workspace.read 时三接口全部拒绝（fail-closed）', async () => {
    const { dir, root } = makePkg([])
    const ctx = createShellServerContext(dir)
    await expect(ctx.workspace.listFiles(root)).rejects.toThrow('workspace.read')
    await expect(ctx.workspace.readFile(root, 'src/a.ts')).rejects.toThrow('workspace.read')
    await expect(ctx.workspace.gitStatus(root)).rejects.toThrow('workspace.read')
  })

  it('listFiles 返回去重相对路径（忽略 node_modules），支持子串/通配过滤与 limit', async () => {
    const { dir, root } = makePkg(['workspace.read'])
    const ctx = createShellServerContext(dir)
    expect(await ctx.workspace.listFiles(root)).toEqual(['src/a.ts', 'src/nested/b.ts'])
    expect(await ctx.workspace.listFiles(root, { filter: 'nested' })).toEqual(['src/nested/b.ts'])
    expect(await ctx.workspace.listFiles(root, { filter: '**/*.ts' })).toEqual(['src/a.ts', 'src/nested/b.ts'])
    expect(await ctx.workspace.listFiles(root, { limit: 1 })).toEqual(['src/a.ts'])
  })

  it('listFiles/readFile 拒绝非绝对 cwd 与越界路径；readFile 读真实内容、大小超限报错', async () => {
    const { dir, root } = makePkg(['workspace.read'])
    const ctx = createShellServerContext(dir)
    await expect(ctx.workspace.listFiles('relative/dir')).rejects.toThrow('绝对路径')
    await expect(ctx.workspace.readFile(root, '../outside.txt')).rejects.toThrow('路径越界')
    await expect(ctx.workspace.readFile(root, path.join(root, 'src', 'a.ts'))).rejects.toThrow('路径越界')
    expect(await ctx.workspace.readFile(root, 'src/a.ts')).toBe('export const a = 1\n')
    expect(await ctx.workspace.readFile(root, 'missing.txt')).toBeNull()
    await expect(ctx.workspace.readFile(root, 'src/a.ts', { maxBytes: 1024 })).resolves.toContain('export const a')
    const huge = path.join(root, 'src', 'huge.txt')
    fs.writeFileSync(huge, 'x'.repeat(4096), 'utf8')
    await expect(ctx.workspace.readFile(root, 'src/huge.txt', { maxBytes: 1024 })).rejects.toThrow('只读上限')
  })

  it('gitStatus 对真实 Git 仓库返回 STATUS/BRANCH/LOG（非仓库时如实空集）', async () => {
    const { dir, root } = makePkg(['workspace.read'])
    const ctx = createShellServerContext(dir)
    const empty = await ctx.workspace.gitStatus(root)
    expect(empty).toEqual({ status: [], branch: '', ahead: 0, behind: 0, log: [] })

    let gitReady = true
    try {
      execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true })
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root, windowsHide: true })
      execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root, windowsHide: true })
      execFileSync('git', ['add', 'src'], { cwd: root, windowsHide: true })
      execFileSync('git', ['commit', '-q', '-m', 'init workspace'], { cwd: root, windowsHide: true })
    } catch { gitReady = false }
    if (!gitReady) return // 环境无 git 时只验证非仓库路径

    fs.writeFileSync(path.join(root, 'src', 'new.ts'), 'export const c = 3\n', 'utf8')
    const snap = await ctx.workspace.gitStatus(root, { limit: 5 })
    expect(snap.branch).toBeTruthy()
    expect(snap.log.length).toBeGreaterThanOrEqual(1)
    expect(snap.log[0].subject).toBe('init workspace')
    expect(snap.status.some((s) => s.path === 'src/new.ts' && s.code.includes('?'))).toBe(true)
  }, 20_000)

  it('runCommand：缺 workspace.exec fail-closed；授权后保留 cwd/env、输出截断、超时可取消', async () => {
    const pkgNo = makePkg(['workspace.read'])
    const ctxNo = createShellServerContext(pkgNo.dir)
    await expect(ctxNo.workspace.runCommand(pkgNo.root, 'echo x')).rejects.toThrow('workspace.exec')

    const { dir, root } = makePkg(['workspace.exec'])
    const ctx = createShellServerContext(dir)
    const cmd = process.platform === 'win32'
      ? 'Write-Output ("CWD=" + (Get-Location).Path); Write-Output ("ENV=" + $env:AZIYA_EXEC_PROBE); Set-Content -Path out.txt -Value ok'
      : 'echo "CWD=$(pwd)"; echo "ENV=$AZIYA_EXEC_PROBE"; printf ok > out.txt'
    const res = await ctx.workspace.runCommand(root, cmd, { env: { AZIYA_EXEC_PROBE: 'v42' } })
    expect(res.timedOut).toBe(false)
    expect(res.code).toBe(0)
    expect(res.stdout).toContain(`CWD=${root}`)
    expect(res.stdout).toContain('ENV=v42')
    expect(fs.readFileSync(path.join(root, 'out.txt'), 'utf8').trim()).toBe('ok')

    const noisy = process.platform === 'win32' ? "Write-Output ('x' * 5000)" : "printf 'x%.0s' $(seq 1 5000)"
    const cut = await ctx.workspace.runCommand(root, noisy, { maxBytes: 1024 })
    expect(cut.truncated).toBe(true)
    expect(Buffer.byteLength(cut.stdout, 'utf8')).toBeLessThanOrEqual(1024)

    const slow = process.platform === 'win32' ? 'Start-Sleep -Seconds 5' : 'sleep 5'
    const t0 = Date.now()
    const timed = await ctx.workspace.runCommand(root, slow, { timeoutMs: 1000 })
    expect(timed.timedOut).toBe(true)
    expect(Date.now() - t0).toBeLessThan(4000)
    await expect(ctx.workspace.runCommand('relative', 'echo x')).rejects.toThrow('绝对路径')
    await expect(ctx.workspace.runCommand(root, '   ')).rejects.toThrow('不能为空')
  }, 20_000)

  it('context.engine：缺权限 fail-closed；授权后 capabilities/run/state 走宿主且校验页名', async () => {
    const pkgNo = makePkg([])
    const ctxNo = createShellServerContext(pkgNo.dir, { capabilities: () => ({ ok: true }) })
    await expect(ctxNo.engine.capabilities()).rejects.toThrow('engine.read')
    await expect(ctxNo.engine.run('demo')).rejects.toThrow('engine.run')
    await expect(ctxNo.engine.state('demo')).rejects.toThrow('engine.read')

    const { dir } = makePkg(['engine.read'])
    const ctxReadOnly = createShellServerContext(dir, {
      capabilities: () => ({ pages: ['demo'] }),
      getRunState: (page) => ({ ok: true, page, state: { recorded: true } }),
      runWorkflow: () => ({ ok: true }),
    })
    expect(await ctxReadOnly.engine.capabilities()).toEqual({ pages: ['demo'] })
    expect(await ctxReadOnly.engine.state('demo')).toMatchObject({ ok: true, page: 'demo' })
    await expect(ctxReadOnly.engine.run('demo')).rejects.toThrow('engine.run')

    const pkgRun = makePkg(['engine.run', 'engine.read'])
    const calls: unknown[] = []
    const ctx = createShellServerContext(pkgRun.dir, {
      capabilities: () => ({ pages: ['demo'] }),
      getRunState: (page) => ({ ok: true, page }),
      runWorkflow: (page, opts) => { calls.push([page, opts]); return { ok: true, ran: page, opts } },
    })
    const out = await ctx.engine.run('demo', { allowPartial: true, inputs: { x: { a: 1 } } })
    expect(out).toMatchObject({ ok: true, ran: 'demo' })
    expect(calls).toEqual([['demo', { allowPartial: true, inputs: { x: { a: 1 } } }]])
    await expect(ctx.engine.run('../bad')).rejects.toThrow('非法页名')
    await expect(ctx.engine.state('')).rejects.toThrow('非法页名')
  })

  it('context.engine：宿主未接入时如实抛错，不伪造成功', async () => {
    const dir = makePkg(['engine.run', 'engine.read']).dir
    const ctx = createShellServerContext(dir)
    await expect(ctx.engine.capabilities()).rejects.toThrow('宿主未接入')
    await expect(ctx.engine.run('demo')).rejects.toThrow('宿主未接入')
    await expect(ctx.engine.state('demo')).rejects.toThrow('宿主未接入')
  })
})
