// files-write-opening.test.ts — P1 壳受控文件写开口（r36）：
// ctx.files.readText / ctx.files.writeText + 权限 files.write + 主进程写盘校验（绝对路径/≤20MB/普通文件）+
// 静态闸 CN-03（用写文件口未登记权限判红）+ 包 execute 注入按 manifest 绑权的 files。
import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { checkPackageContract } from './shell-package-contract.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { SHELL_PERMISSION_CATALOG, requireShellPermission } from './node-permission-contract.ts'
import { MAX_TEXT_WRITE_BYTES, validateTextWrite } from './core-file-write-guard.ts'
import { executeGraph } from './core-execution-engine.ts'
import type { ShellNodeDefinition, ShellPackageManifest, ShellPackageContext } from './shell-package-runtime.ts'

const repo = process.cwd()
const contractSource = fs.readFileSync(path.join(repo, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')
const tempDirs: string[] = []

function makePkg(root: string, id: string, opts: { permissions?: string[]; source?: string } = {}): string {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  const manifest = {
    specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
    types: [`${id}.n`], workflows: ['workflows/w.json'], permissions: opts.permissions ?? [],
  }
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8')
  fs.writeFileSync(path.join(dir, 'index.mjs'), opts.source ?? `export function register(ctx) {\n  ctx.registerNode({ type: '${id}.n', title: 'T', widgets: {} })\n}\n`, 'utf8')
  fs.writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), contractSource, 'utf8')
  fs.writeFileSync(path.join(dir, 'workflows', 'w.json'), JSON.stringify({
    name: id, page: `page-${id}`,
    nodes: [{ id: 'n1', type: `${id}.n`, position: { x: 0, y: 0 }, data: {} }],
    edges: [],
  }), 'utf8')
  return dir
}

function manifestOf(permissions: string[]): ShellPackageManifest {
  return { specVersion: 2, id: 'files-demo', name: 'files-demo', version: '1.0.0', entry: 'index.mjs', types: ['files-demo.n'], workflows: ['workflows/w.json'], permissions } as unknown as ShellPackageManifest
}

async function withWin<T>(electron: unknown, fn: () => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { window?: unknown }
  const had = 'window' in g
  const prev = g.window
  g.window = electron === undefined ? {} : { electron }
  try { return await fn() } finally {
    if (had) g.window = prev; else delete g.window
  }
}

async function withCtx<T>(permissions: string[], electron: unknown, fn: (ctx: ShellPackageContext) => Promise<T>): Promise<T> {
  const manifest = manifestOf(permissions)
  try {
    await registerShellPackage('files-demo', {
      manifest,
      register(ctx) {
        ctx.registerNode({ type: 'files-demo.n', title: 'T', widgets: {} } as ShellNodeDefinition)
        captured = ctx
      },
    })
    return await fn(captured)
  } finally {
    try { unregisterShellPackage('files-demo') } catch { /* not registered */ }
  }
}
let captured!: ShellPackageContext

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('P1 文件写开口：权限目录与主进程校验', () => {
  it('1. 权限目录登记 files.write（与 files.read 独立），未登记必抛错', () => {
    const names = SHELL_PERMISSION_CATALOG.map((p) => p.name)
    expect(names).toContain('files.write')
    expect(names).toContain('files.read')
    expect(() => requireShellPermission(['files.read'], 'files.write', '写用户文件')).toThrow('未在 manifest.permissions 登记 files.write')
    expect(() => requireShellPermission(['files.write'], 'files.write', '写用户文件')).not.toThrow()
  })

  it('2. 写盘参数校验：非绝对路径 / 非字符串内容 / 超 20MB 一律拒并给可读原因；合法通过', () => {
    expect(MAX_TEXT_WRITE_BYTES).toBe(20 * 1024 * 1024)
    const notAbs = validateTextWrite('relative/a.json', 'x')
    expect(notAbs.ok).toBe(false)
    expect(notAbs.ok === false && notAbs.error).toContain('绝对路径')
    const winAbs = validateTextWrite('C:\\tmp\\a.json', 'x')
    expect(winAbs.ok).toBe(true)
    expect(validateTextWrite('C:/tmp/a.json', 'x').ok).toBe(true)
    expect(validateTextWrite('\\\\server\\share\\a.json', 'x').ok).toBe(true)
    const posixAbs = validateTextWrite('/tmp/a.json', 'x')
    expect(posixAbs.ok).toBe(true)
    const badText = validateTextWrite('/tmp/a.json', 123 as unknown)
    expect(badText.ok).toBe(false)
    expect(badText.ok === false && badText.error).toContain('字符串')
    const tooBig = validateTextWrite('/tmp/a.json', 'x'.repeat(MAX_TEXT_WRITE_BYTES + 1))
    expect(tooBig.ok).toBe(false)
    expect(tooBig.ok === false && tooBig.error).toContain('20MB')
    expect(validateTextWrite('/tmp/empty.txt', '').ok).toBe(true)
  })
})

describe('P1 文件写开口：ctx.files 读写口', () => {
  it('3. ctx.files.writeText：未登记 files.write 被拦且不触达 preload；登记后透传 (abs,text) 并回 {ok,path,bytes}', async () => {
    const spy = vi.fn(async (abs: string, text: string) => ({ ok: true, path: abs, bytes: Buffer.byteLength(text) }))
    await withWin({ writeFileText: spy }, async () => {
      await withCtx([], undefined, async (ctx) => {
        await expect(ctx.files.writeText('/tmp/out.json', '{}')).rejects.toThrow('files.write')
      })
      await withCtx(['files.write'], undefined, async (ctx) => {
        const r = await ctx.files.writeText('/tmp/out.json', '{"a":1}')
        expect(r).toEqual({ ok: true, path: '/tmp/out.json', bytes: 7 })
      })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith('/tmp/out.json', '{"a":1}')
    })
  })

  it('4. ctx.files.writeText：无桌面壳 / preload 返回失败 / preload 抛错 → 都抛可读错误，不静默成功', async () => {
    await withCtx(['files.write'], undefined, async (ctx) => {
      await expect(ctx.files.writeText('/tmp/out.json', 'x')).rejects.toThrow('不支持写文件')
    })
    await withWin({ writeFileText: vi.fn(async () => ({ ok: false, error: '目标目录不存在：/nope' })) }, async () => {
      await withCtx(['files.write'], undefined, async (ctx) => {
        await expect(ctx.files.writeText('/nope/out.json', 'x')).rejects.toThrow('目标目录不存在')
      })
    })
    await withWin({ writeFileText: vi.fn(async () => { throw new Error('boom') }) }, async () => {
      await withCtx(['files.write'], undefined, async (ctx) => {
        await expect(ctx.files.writeText('/tmp/out.json', 'x')).rejects.toThrow('boom')
      })
    })
  })

  it('5. ctx.files.readText：需 files.read，透传绝对路径；无壳 / 失败回 null', async () => {
    const readSpy = vi.fn(async () => 'hello')
    await withWin({ readFileText: readSpy }, async () => {
      await withCtx([], undefined, async (ctx) => {
        await expect(ctx.files.readText('/tmp/a.txt')).rejects.toThrow('files.read')
      })
      await withCtx(['files.read'], undefined, async (ctx) => {
        expect(await ctx.files.readText('/tmp/a.txt')).toBe('hello')
      })
    })
    expect(readSpy).toHaveBeenCalledWith('/tmp/a.txt')
    await withWin({}, async () => {
      await withCtx(['files.read'], undefined, async (ctx) => {
        expect(await ctx.files.readText('/tmp/a.txt')).toBeNull()
      })
    })
  })
})

describe('P1 文件写开口：包 execute 注入按 manifest 绑权的 files', () => {
  it('6. 登记了 files.write 的节点 execute 拿到 ctx.files；未登记的拿不到（抛 files.write）', async () => {
    const calls: Array<{ abs: string; text: string }> = []
    const electron = {
      writeFileText: vi.fn(async (abs: string, text: string) => { calls.push({ abs, text }); return { ok: true, path: abs, bytes: Buffer.byteLength(text) } }),
    }
    const makeExec = (id: string) => ({
      specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs',
      types: [`${id}.n`], workflows: ['workflows/w.json'], permissions: [] as string[],
    })
    const makeRegister = (id: string) => (ctx: ShellPackageContext) => {
      ctx.registerNode({
        type: `${id}.n`, title: 'T', widgets: {},
        execute: async (_inputs: Record<string, unknown>, _widgets: Record<string, unknown>, c: any) => {
          try { const r = await c.files.writeText('/tmp/x.txt', 'hi'); return { OUT: 'ok:' + r.bytes } }
          catch (e) { return { OUT: 'err:' + (e as Error).message } }
        },
      } as ShellNodeDefinition)
    }
    await withWin(electron, async () => {
      try {
        const okManifest = { ...makeExec('files-ok'), permissions: ['files.write'] } as unknown as ShellPackageManifest
        const badManifest = makeExec('files-bad') as unknown as ShellPackageManifest
        await registerShellPackage('files-ok', { manifest: okManifest, register: makeRegister('files-ok') })
        await registerShellPackage('files-bad', { manifest: badManifest, register: makeRegister('files-bad') })
        const res = await executeGraph([
          { id: 'a', type: 'files-ok.n', position: { x: 0, y: 0 }, data: { nodeType: 'files-ok.n' } },
          { id: 'b', type: 'files-bad.n', position: { x: 0, y: 0 }, data: { nodeType: 'files-bad.n' } },
        ] as any, [] as any, {})
        expect((res.results.get('a') as any).OUT).toBe('ok:2')
        expect(String((res.results.get('b') as any).OUT)).toContain('files.write')
        expect(calls).toEqual([{ abs: '/tmp/x.txt', text: 'hi' }])
      } finally {
        for (const id of ['files-ok', 'files-bad']) { try { unregisterShellPackage(id) } catch { /* not registered */ } }
      }
    })
  })
})

describe('P1 文件写开口：静态闸 CN-03', () => {
  it('7. 用 files.writeText / writeFileText 未登记 files.write → 判红 CN-03；登记后过闸', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-files-gate-'))
    tempDirs.push(root)
    const bad = makePkg(root, 'w-bad', { permissions: [], source: "export function register(ctx) { ctx.files.writeText('/tmp/a', 'x') }\n" })
    const badCheck = checkPackageContract(bad)
    expect(badCheck.ok).toBe(false)
    expect(badCheck.errors.join('\n')).toContain('CN-03')
    expect(badCheck.errors.join('\n')).toContain('files.write')

    const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-files-gate-'))
    tempDirs.push(root2)
    const good = makePkg(root2, 'w-good', { permissions: ['files.write'], source: "export function register(ctx) { ctx.files.writeText('/tmp/a', 'x') }\n" })
    expect(checkPackageContract(good).errors).toEqual([])
  })
})
