// @vitest-environment jsdom
// 类型级 HDA 参数界面定义：内存表 + 壳数据根同步（/api/hda/parm-interfaces）
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  formatParmInterfaceField,
  hdaParmDocSnapshot,
  hdaParmError,
  hdaParmLoaded,
  hdaTypeParmInterface,
  replaceHdaParmDoc,
  setLocalHdaTypeParmInterface,
} from './hda-parm-interface-store.ts'
import {
  hydrateHdaParmInterfaces,
  saveHdaTypeParmInterface,
  setHdaParmTransport,
} from './hda-parm-interface-sync.ts'

const calls: Array<{ path: string; method: string; body?: any }> = []

beforeEach(() => {
  calls.length = 0
  replaceHdaParmDoc({})
  hdaParmLoaded.value = false
  hdaParmError.value = ''
  setHdaParmTransport(null)
})
afterEach(() => { setHdaParmTransport(null) })

describe('类型级 HDA 定义表（内存）', () => {
  it('setLocal 增改删：空覆盖等于删除该类型，读取按类型返回', () => {
    setLocalHdaTypeParmInterface('demo.a', { order: ['b', 'a'] })
    setLocalHdaTypeParmInterface('demo.b', { entries: { x: { hidden: true } } })
    expect(hdaParmDocSnapshot()).toEqual({
      'demo.a': { order: ['b', 'a'] },
      'demo.b': { entries: { x: { hidden: true } } },
    })
    expect(hdaTypeParmInterface('demo.a')?.order).toEqual(['b', 'a'])
    expect(hdaTypeParmInterface('demo.missing')).toBeUndefined()
    // 非法字段被收紧、空结果等于清除
    setLocalHdaTypeParmInterface('demo.a', { entries: { z: { bogus: 1 } } })
    expect(hdaParmDocSnapshot()).toEqual({ 'demo.b': { entries: { x: { hidden: true } } } })
  })

  it('formatParmInterfaceField 生成可粘贴进包 registerNode 的字段文本', () => {
    expect(formatParmInterfaceField({ order: ['b', 'a'], entries: { b: { label: 'B2' } } }))
      .toContain('parmInterface: {')
    const text = formatParmInterfaceField({ entries: { b: { nolabel: true } } })
    expect(text).toContain('"nolabel": true')
    expect(formatParmInterfaceField({})).toBe('parmInterface: {}')
    expect(formatParmInterfaceField({ entries: { b: { color: '#fff' } } })).toBe('parmInterface: {}')
  })
})

describe('类型级 HDA 定义同步（壳数据根）', () => {
  it('hydrate 拉整表并归一：坏字段丢弃、空覆盖不占位、响应外壳的 data 也认', async () => {
    setHdaParmTransport(async (path, opts) => {
      calls.push({ path, ...opts })
      return {
        ok: true,
        data: {
          'demo.a': { order: ['b', 'a'], entries: { x: { bogus: 1, hidden: true } } },
          'demo.empty': {},
        },
      }
    })
    await hydrateHdaParmInterfaces()
    expect(hdaParmLoaded.value).toBe(true)
    expect(calls).toEqual([{ path: '/api/hda/parm-interfaces', method: 'GET' }])
    expect(hdaParmDocSnapshot()).toEqual({ 'demo.a': { order: ['b', 'a'], entries: { x: { hidden: true } } } })
    // 已加载后再调不重复请求
    await hydrateHdaParmInterfaces()
    expect(calls.length).toBe(1)
  })

  it('save 先改内存再 POST 类型键 + 覆盖层；服务端回整表则以盘上为准', async () => {
    setHdaParmTransport(async (path, opts) => {
      calls.push({ path, ...opts })
      return { ok: true, data: { 'demo.a': (opts.body as { parmInterface?: unknown } | undefined)?.parmInterface } }
    })
    const ok = await saveHdaTypeParmInterface('demo.a', { entries: { a: { hidden: true, color: '#fff' } } })
    expect(ok).toBe(true)
    expect(calls[0]).toEqual({
      path: '/api/hda/parm-interfaces',
      method: 'POST',
      body: { type: 'demo.a', parmInterface: { entries: { a: { hidden: true } } } },
    })
    expect(hdaParmDocSnapshot()).toEqual({ 'demo.a': { entries: { a: { hidden: true } } } })
    expect(hdaParmError.value).toBe('')
  })

  it('保存空覆盖 = 删除该类型定义（回落包声明）', async () => {
    replaceHdaParmDoc({ 'demo.a': { order: ['b', 'a'] } })
    setHdaParmTransport(async (path, opts) => { calls.push({ path, ...opts }); return { ok: true } })
    await saveHdaTypeParmInterface('demo.a', {})
    expect(hdaTypeParmInterface('demo.a')).toBeUndefined()
    expect(calls[0].body).toEqual({ type: 'demo.a', parmInterface: {} })
  })

  it('落盘失败：内存表仍生效，hdaParmError 说清重启会丢', async () => {
    setHdaParmTransport(async () => { throw new Error('offline') })
    const ok = await saveHdaTypeParmInterface('demo.b', { order: ['y', 'x'] })
    expect(ok).toBe(false)
    expect(hdaTypeParmInterface('demo.b')?.order).toEqual(['y', 'x'])
    expect(hdaParmError.value).toContain('offline')
    expect(hdaParmError.value).toContain('重启会丢')
  })

  it('hydrate 失败不抛：记原因、已加载保持 false', async () => {
    setHdaParmTransport(async () => { throw new Error('boom') })
    await expect(hydrateHdaParmInterfaces()).resolves.toBeUndefined()
    expect(hdaParmLoaded.value).toBe(false)
    expect(hdaParmError.value).toContain('boom')
  })
})
