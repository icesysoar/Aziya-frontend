/**
 * 离开前「未保存」提醒：保存仍手动，丢了也没提示是老问题的根。
 * before：stub 永不提醒 → 下列 dirty 该拦的断言红。
 * after：dirty 时 preventDefault + returnValue，干净时放行；接线断言指向 App.vue 真 handler。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createUnsavedGuard, type BeforeUnloadLike } from './core-unsaved-guard.ts'

function evt(): BeforeUnloadLike & { prevented: boolean } {
  return { prevented: false, preventDefault() { this.prevented = true } }
}

describe('未保存离开提醒', () => {
  it('dirty=true → preventDefault 且给浏览器提示语', () => {
    const handler = createUnsavedGuard(() => true)
    const e = evt()
    handler(e)
    expect(e.prevented).toBe(true)
    expect(String(e.returnValue || '').length).toBeGreaterThan(0)
  })

  it('dirty=false → 完全放行，不拦也不设提示语', () => {
    const handler = createUnsavedGuard(() => false)
    const e = evt()
    handler(e)
    expect(e.prevented).toBe(false)
    expect(e.returnValue).toBeUndefined()
  })

  it('脏判据是每次离开时现读，不在注册时快照', () => {
    let dirty = false
    const handler = createUnsavedGuard(() => dirty)
    expect(evt().prevented).toBe(false)
    handler(evt())
    expect(evt().prevented).toBe(false)
    dirty = true
    const e = evt()
    handler(e)
    expect(e.prevented).toBe(true)
  })
})

describe('接线断言：提醒真挂在应用主层的 beforeunload 上', () => {
  it('App.vue 的 beforeunload handler 调用守卫，且脏判据来自 isDirtyWorkflow', () => {
    const src = readFileSync(new URL('./App.vue', import.meta.url), 'utf8')
    // 两块分别查，不靠单条正则同时圈住 handler body 与守卫构造行
    const reg = src.match(/addEventListener\(['"]beforeunload['"][\s\S]{0,400}?\},\s*\{\s*once/)
    expect(reg, 'App.vue 应有 beforeunload 注册').toBeTruthy()
    expect(String(reg?.[0])).toContain('unsavedGuard(ev)') // handler 真调了守卫

    const guard = src.match(/const\s+unsavedGuard\s*=\s*createUnsavedGuard\([^\n]*\)/)
    expect(guard, 'App.vue 应用 createUnsavedGuard 构造守卫').toBeTruthy()
    expect(String(guard?.[0])).toContain('isDirtyWorkflow')
    expect(String(guard?.[0])).toContain('activeWfType')
  })
})
