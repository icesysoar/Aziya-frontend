// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { invokeExportErrors } from './shell-package-invoke-contract.ts'

describe('菜单动作必须有真执行口', () => {
  it('没声明菜单动作：不要求 server.mjs / invoke', () => {
    expect(invokeExportErrors({ slotCount: 0, hasServer: false, invokeType: 'undefined' })).toEqual([])
  })

  it('声明了动作但 manifest 没声明 server.mjs：判红', () => {
    const errs = invokeExportErrors({ slotCount: 1, hasServer: false, invokeType: 'undefined' })
    expect(errs.length).toBe(1)
    expect(errs[0]).toMatch(/server\.mjs/)
  })

  it('声明了动作且 server.mjs 没导出 invoke：判红，写清点按无处执行', () => {
    const errs = invokeExportErrors({ slotCount: 2, hasServer: true, invokeType: 'undefined' })
    expect(errs.length).toBe(1)
    expect(errs[0]).toMatch(/invoke/)
    expect(errs[0]).toMatch(/2/)
  })

  it('export 了非函数的 invoke：判红', () => {
    expect(invokeExportErrors({ slotCount: 1, hasServer: true, invokeType: 'object' })[0]).toMatch(/invoke/)
  })

  it('动作 + server.mjs + invoke 函数：过', () => {
    expect(invokeExportErrors({ slotCount: 1, hasServer: true, invokeType: 'function' })).toEqual([])
  })
})
