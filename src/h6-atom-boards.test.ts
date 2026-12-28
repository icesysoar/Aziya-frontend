// @vitest-environment node
// h6-atom-boards.test.ts — 9 个 H6 内部原子各自的操作界面注册与渲染守卫
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { listUsageRenderers, usageRendererFor } from './core-capability-renderers.ts'
import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'
import { H6_ATOM_DEFS, H6_ATOM_TYPES } from '../node-packages/h6-canonical-nodes/atoms.mjs'
import { loadShellPackageServers } from './sys-shell-package-server.ts'
import { register as registerScript } from '../node-packages/core-script-run/index.mjs'
import { SCRIPT_RUN_DEF } from '../node-packages/core-script-run/index.mjs'
import { evalScript } from '../node-packages/core-script-run/script-eval.mjs'

const PKG_DIR = path.join(__dirname, '..', 'node-packages', 'h6-canonical-nodes')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'))

afterEach(() => {
  try { unregisterShellPackage(MANIFEST.id) } catch { /* not registered */ }
})

describe('T1 九原子一型一板', () => {
  it('1. 9 个原子各有独立 board 声明，且全部通过 v2 包注册接上 usage 渲染器', async () => {
    const boards = H6_ATOM_TYPES.map((t) => (H6_ATOM_DEFS as any)[t].board)
    expect(boards.every(Boolean)).toBe(true)
    expect(new Set(boards).size).toBe(9)
    await registerShellPackage(MANIFEST.id, { manifest: MANIFEST, register: registerCanonical })
    const keys = listUsageRenderers()
    for (const type of H6_ATOM_TYPES) {
      const block = `shell:${MANIFEST.id}:${type}`
      expect(keys, `${type} 未注册渲染器`).toContain(block)
      expect((usageRendererFor(block) as any).__isFallback, `${type} 落到 JSON 兜底`).toBeFalsy()
    }
  })

  it('2. 包内界面源码只消费壳标准 token，不直造裸原生控件', () => {
    const src = fs.readFileSync(path.join(PKG_DIR, 'atom-boards.mjs'), 'utf8')
    expect(src).toMatch(/var\(--an-/)
    expect(src).not.toMatch(/\bh\(\s*['"`](input|select|textarea)['"`]/)
  })

  it('3. 复制包后端 server.mjs 可直接加载 9 原子执行器', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h6-atom-boards-'))
    try {
      const copy = path.join(tmp, MANIFEST.id)
      fs.cpSync(PKG_DIR, copy, { recursive: true })
      const loaded = await loadShellPackageServers(tmp)
      expect(loaded.report.failed, JSON.stringify(loaded.report.failed)).toEqual([])
      expect(Object.keys(loaded.executors).filter((t) => t.startsWith('core.')).length).toBe(9)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('T2 代码节点 core.script.run', () => {
  it('1. 受限脚本真解释执行，改码后输出跟着变，报错不抛崩', () => {
    expect(evalScript('return 1 + 2', null)).toBe(3)
    expect(evalScript('return 6 * 7', null)).toBe(42)
    expect(evalScript('return "hi " + input', 'there')).toBe('hi there')
    expect(evalScript('return { n: len(input), up: upper(input) }', 'abc')).toEqual({ n: 3, up: 'ABC' })
    expect(() => evalScript('globalThis.process', null)).toThrow()
    expect(() => evalScript('return 1 / 0', null)).toThrow()
  })

  it('2. 执行器读同一份 widgetValues.code，成功与报错均经 OUT/ERROR 回显', async () => {
    expect(await SCRIPT_RUN_DEF.execute({ INPUT: 'x' }, { code: 'return 2 + 3' })).toEqual({ OUT: 5, ERROR: '' })
    expect((await SCRIPT_RUN_DEF.execute({ INPUT: 'x' }, { code: 'return 9 * 9' })).OUT).toBe(81)
    const bad = await SCRIPT_RUN_DEF.execute({}, { code: 'return unknownVar' })
    expect(String(bad.ERROR)).toContain('未知标识符')
  })

  it('3. core-script-run 独立 v2 包契约通过且可注册渲染器', async () => {
    const dir = path.join(__dirname, '..', 'node-packages', 'core-script-run')
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    await registerShellPackage(manifest.id, { manifest, register: registerScript })
    expect(listUsageRenderers()).toContain(`shell:core-script-run:core.script.run`)
    unregisterShellPackage(manifest.id)
  })
})
