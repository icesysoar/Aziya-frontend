import { describe, it, expect } from 'vitest'
import { resolveLayoutToRestore, createLayoutAside } from './layout-policy.ts'

const V = 6
const preset = { grid: { root: 'preset' }, __aziyaLayoutVersion: V }
const userJson = JSON.stringify({ grid: { root: 'user' }, __aziyaLayoutVersion: V })

describe('resolveLayoutToRestore · 预设锁定图的用户拖拽优先', () => {
  it('锁定图有合法用户布局 → 用用户那份，不就地改预设', () => {
    const p = JSON.parse(JSON.stringify(preset))
    const r = resolveLayoutToRestore({ preset: p, userAside: userJson, locked: true, version: V })
    expect(r.source).toBe('user')
    expect((r.layout as any).grid.root).toBe('user')
    expect((p as any).grid.root).toBe('preset')
  })

  it('锁定图用户布局版本落后 → 回落预设，不吞掉', () => {
    const stale = JSON.stringify({ grid: { root: 'user' }, __aziyaLayoutVersion: V - 1 })
    const r = resolveLayoutToRestore({ preset, userAside: stale, locked: true, version: V })
    expect(r.source).toBe('preset')
    expect((r.layout as any).grid.root).toBe('preset')
    expect(r.reason).toMatch(/版本/i)
  })

  it('锁定图用户布局坏 JSON → 回落预设', () => {
    const r = resolveLayoutToRestore({ preset, userAside: '{bad', locked: true, version: V })
    expect(r.source).toBe('preset')
  })

  it('锁定图无用户布局 → 用预设', () => {
    const r = resolveLayoutToRestore({ preset, userAside: null, locked: true, version: V })
    expect(r.source).toBe('preset')
  })

  it('非锁定图 → 忽略用户布局，用预设', () => {
    const r = resolveLayoutToRestore({ preset, userAside: userJson, locked: false, version: V })
    expect(r.source).toBe('preset')
    expect((r.layout as any).grid.root).toBe('preset')
  })

  it('锁定图预设无版本号 → 补齐现行版本后恢复（不 mutate 入参）', () => {
    const p = { grid: { root: 'preset' } }
    const r = resolveLayoutToRestore({ preset: p, userAside: null, locked: true, version: V })
    expect(r.source).toBe('preset')
    expect((r.layout as any).__aziyaLayoutVersion).toBe(V)
    expect((p as any).__aziyaLayoutVersion).toBeUndefined()
  })

  it('锁定图预设带旧版本号 → 不恢复', () => {
    const p = { grid: { root: 'preset' }, __aziyaLayoutVersion: V - 1 }
    const r = resolveLayoutToRestore({ preset: p, userAside: null, locked: true, version: V })
    expect(r.source).toBe('none')
    expect(r.layout).toBeNull()
  })

  it('两者都没有 → none', () => {
    const r = resolveLayoutToRestore({ preset: null, userAside: null, locked: true, version: V })
    expect(r.source).toBe('none')
  })
})

describe('createLayoutAside · 读写成对的 adapter', () => {
  it('按页分键，写入后能读回', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    }
    const aside = createLayoutAside(storage)
    aside.write('page-a', userJson)
    expect(aside.read('page-a')).toBe(userJson)
    expect(aside.read('page-b')).toBeNull()
    aside.clear('page-a')
    expect(aside.read('page-a')).toBeNull()
  })
})
