// @vitest-environment node
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, PACKAGE_JSON, semverCompare, readVersionOf, patchVersionOf, bumpVersion, isValidVersion, repoRootOf } from './sys-version-source.ts'

describe('版本管理员 · 装箱态路径解析（Electron 主进程崩溃回归）', () => {
  it('模块 URL 缺失或非法时返回空串、不抛异常 —— CJS 打包后 import.meta.url 是 undefined', () => {
    expect(repoRootOf(undefined)).toBe('')
    expect(repoRootOf('')).toBe('')
    expect(repoRootOf('not a url')).toBe('')
  })

  it('合法 file URL 解析到模块所在目录的上一级（仓库根）', () => {
    const file = path.resolve(process.cwd(), 'src', 'sys-version-source.ts')
    expect(repoRootOf(pathToFileURL(file).href)).toBe(path.resolve(process.cwd()))
  })
})

describe('版本管理员 · 唯一比较尺', () => {
  it('三段数字按位比，返回 -1/0/1', () => {
    expect(semverCompare('0.1.2', '0.1.1')).toBe(1)
    expect(semverCompare('0.1.1', '0.2.0')).toBe(-1)
    expect(semverCompare('1.0.0', '1.0.0')).toBe(0)
    expect(semverCompare('0.2.0', '0.10.0')).toBe(-1)
  })

  it('预发布/构建后缀不参与三段比较（与现有 updater/dist-bump 口径一致）', () => {
    expect(semverCompare('0.1.1-beta.1', '0.1.1')).toBe(0)
    expect(semverCompare('0.1.1+build.9', '0.1.1+build.2')).toBe(0)
  })

  it('非法/空版本按 0 处理，不抛异常', () => {
    expect(semverCompare('', '0.0.1')).toBe(-1)
    expect(semverCompare('bad', '0.0.0')).toBe(0)
  })
})

describe('版本管理员 · 读写纯函数', () => {
  it('readVersionOf 从 JSON 文本读版本，坏数据返回空串', () => {
    expect(readVersionOf('{"name":"a","version":"1.2.3"}')).toBe('1.2.3')
    expect(readVersionOf('{"name":"a"}')).toBe('')
    expect(readVersionOf('{oops')).toBe('')
    expect(readVersionOf('{"version":42}')).toBe('')
  })

  it('patchVersionOf 只改 version 一个值，其余字节逐字保留', () => {
    const raw = '{\n  "name": "a",\n  "version": "1.2.3",\n  "nested": { "version": "keep" }\n}\n'
    const out = patchVersionOf(raw, '1.2.4')
    expect(out).toContain('"version": "1.2.4"')
    expect(out).toContain('"nested": { "version": "keep" }')
    expect(out).toContain('"name": "a"')
    expect(out.match(/1\.2\.4/g)).toHaveLength(1)
  })

  it('patchVersionOf 拒绝非法版本', () => {
    expect(() => patchVersionOf('{"version":"1.2.3"}', 'oops')).toThrow()
  })

  it('patchVersionOf 遇异常写法时回落整份序列化，仍只改 version', () => {
    const out = JSON.parse(patchVersionOf('{ "version" : "1.2.3" }', '2.0.0'))
    expect(out.version).toBe('2.0.0')
  })
})

/* 打包链里拿到仓根的脚本，全部要从同一答复处取，不许各算一遍（票 08 候选 03）。 */
const PACKAGING_SCRIPTS = [
  'sys-dist-bump.ts', 'sys-dist-guard.ts', 'sys-dist-clean.ts', 'sys-dist-assemble.ts',
  'sys-dist-parity.ts', 'sys-dist-externals.ts', 'sys-dist-locks.ts', 'sys-bump-version.ts',
  'sys-patch-install.ts', 'core-apply-exe-identity.ts', 'sys-version-parity.ts',
  'sys-build-backend-bundle.ts', 'sys-build-node-packages.ts', 'sys-stage-node-runtime.ts',
  'sys-stage-llm-runtime.ts', 'sys-build-electron.ts',
]

describe('打包链 · 仓根单一答复处', () => {
  it('答复处暴露仓根与包清单路径，且两者自洽', () => {
    expect(REPO_ROOT).toBe(path.resolve(process.cwd()))
    expect(PACKAGE_JSON).toBe(path.join(REPO_ROOT, 'package.json'))
    expect(fs.existsSync(PACKAGE_JSON)).toBe(true)
  })

  it('打包链脚本引统一答复处，不再自己从 import.meta.url 算根', () => {
    for (const file of PACKAGING_SCRIPTS) {
      const source = fs.readFileSync(path.join(process.cwd(), 'src', file), 'utf8')
      expect(source, file + ' 必须引统一答复处').toContain("from './sys-version-source.ts'")
      expect(source, file + ' 不得自己从 import.meta.url 算根').not.toContain('fileURLToPath(import.meta.url)')
      expect(source, file + ' 不得自己从 new URL 算根').not.toContain("fileURLToPath(new URL('.')")
    }
  })
})

describe('版本管理员 · 既有行为锁定', () => {
  it('isValidVersion 认三段式并可带后缀', () => {
    expect(isValidVersion('0.1.1')).toBe(true)
    expect(isValidVersion('0.1.1-beta.2')).toBe(true)
    expect(isValidVersion('0.1')).toBe(false)
  })

  it('bumpVersion 递增时保留后缀', () => {
    expect(bumpVersion('0.1.1-beta.1')).toBe('0.1.2-beta.1')
    expect(bumpVersion('0.1.1', 'minor')).toBe('0.2.0')
    expect(bumpVersion('0.1.1', 'major')).toBe('1.0.0')
  })
})
