// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { unsafeImportMetaUses, assertSafeBundle } from './sys-bundle-guard.ts'

/* 真实产物形态取自 dist-electron/main.cjs 的 1205 与 1679 行（2026-12-15 修崩溃时的实测字节）。 */
const guardedByPureFn = 'var ROOT = repoRootOf(import_meta3.url);'
const guardedByTryCatch = [
  'var moduleUrlPath2 = (() => {',
  '  try {',
  '    return (0, import_node_url.fileURLToPath)(import_meta2.url);',
  '  } catch {',
  '    return "";',
  '  }',
  '})();',
].join('\n')
const nakedTopLevel = 'var ROOT = path.resolve(path.dirname((0, import_node_url.fileURLToPath)(import_meta7.url)), "..");'
const nakedConcat = 'var SELF = import_meta4.url.split("/").pop();'

describe('装箱边界闸：产物里只允许受保护的取路径写法', () => {
  it('放行纯函数包裹的写法（sys-version-source 修好的形态）', () => {
    expect(unsafeImportMetaUses(guardedByPureFn)).toEqual([])
  })

  it('放行 try/catch 就地降级的写法（sys-package-docs 既有形态）', () => {
    expect(unsafeImportMetaUses(guardedByTryCatch)).toEqual([])
  })

  it('判红顶层裸用 fileURLToPath —— 上次装完就崩的形态', () => {
    const bad = unsafeImportMetaUses(nakedTopLevel)
    expect(bad).toHaveLength(1)
    expect(bad[0].line).toBe(1)
    expect(bad[0].text).toContain('import_meta7.url')
  })

  it('判红裸用 import_meta.url 直接拼字符串', () => {
    expect(unsafeImportMetaUses(nakedConcat)).toHaveLength(1)
  })

  it('一处安全一处危险时只报危险那处，并给真实行号', () => {
    const src = [guardedByPureFn, 'var ok = 1;', nakedTopLevel].join('\n')
    const bad = unsafeImportMetaUses(src)
    expect(bad).toHaveLength(1)
    expect(bad[0].line).toBe(3)
  })

  it('完全没用到 import_meta 的产物直接通过', () => {
    expect(unsafeImportMetaUses('var x = 1;\nconsole.log(x)')).toEqual([])
    expect(unsafeImportMetaUses('')).toEqual([])
  })

  it('assertSafeBundle 对危险产物抛错，错误里带产物名与行号', () => {
    expect(() => assertSafeBundle(nakedTopLevel, 'main.cjs')).toThrow(/main\.cjs/)
    expect(() => assertSafeBundle(nakedTopLevel, 'main.cjs')).toThrow(/1/)
  })

  it('assertSafeBundle 对安全产物不抛', () => {
    expect(() => assertSafeBundle([guardedByPureFn, guardedByTryCatch].join('\n'), 'main.cjs')).not.toThrow()
  })
})
