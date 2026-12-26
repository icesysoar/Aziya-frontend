// @vitest-environment jsdom
// node-nav-bookmarks.test.ts — S6 网络位置书签验收
import { beforeEach, describe, expect, it } from 'vitest'
import { listNavBookmarks, addNavBookmark, removeNavBookmark, restoreNavBookmark } from './node-nav-bookmarks.ts'

beforeEach(() => { localStorage.clear() })

describe('nav bookmarks', () => {
  it('新增书签写入 localStorage 并可列出/恢复', () => {
    const b = addNavBookmark('布局 A', { x: 12, y: -30, zoom: 1.5 })
    expect(b.name).toBe('布局 A')
    expect(listNavBookmarks()).toHaveLength(1)
    const got = restoreNavBookmark(b.id)!
    expect([got.x, got.y, got.zoom]).toEqual([12, -30, 1.5])
  })

  it('删除书签后恢复返回 null', () => {
    const b = addNavBookmark('B', { x: 0, y: 0, zoom: 1 })
    expect(removeNavBookmark(b.id)).toBe(true)
    expect(removeNavBookmark(b.id)).toBe(false)
    expect(restoreNavBookmark(b.id)).toBeNull()
  })

  it('损坏的存储内容回退为空表', () => {
    localStorage.setItem('alpha.navBookmarks', '{bad json')
    expect(listNavBookmarks()).toEqual([])
    localStorage.setItem('alpha.navBookmarks', '{"not":"array"}')
    expect(listNavBookmarks()).toEqual([])
  })
})
