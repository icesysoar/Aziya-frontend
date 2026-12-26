// node-nav-bookmarks.ts - Houdini 21 navigate.txt:85-120 network location bookmarks.
export interface NavBookmark {
  id: string
  name: string
  x: number
  y: number
  zoom: number
  subgraphPath?: string
  createdAt: number
}

const KEY = 'alpha.navBookmarks'

export function listNavBookmarks(): NavBookmark[] {
  try {
    if (typeof localStorage === 'undefined') return []
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((b) => b && typeof b === 'object' && typeof (b as any).id === 'string')
  } catch { return [] }
}

function writeAll(list: NavBookmark[]): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* ignore */ }
}

export function addNavBookmark(
  name: string,
  viewport: { x: number; y: number; zoom: number },
  subgraphPath?: string,
): NavBookmark {
  const item: NavBookmark = {
    id: 'bm_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    name: String(name || '书签'),
    x: Number(viewport?.x || 0),
    y: Number(viewport?.y || 0),
    zoom: Number(viewport?.zoom || 1),
    ...(subgraphPath ? { subgraphPath } : {}),
    createdAt: Date.now(),
  }
  const all = listNavBookmarks()
  all.push(item)
  writeAll(all)
  return item
}

export function removeNavBookmark(id: string): boolean {
  const all = listNavBookmarks()
  const next = all.filter((b) => b.id !== String(id))
  if (next.length === all.length) return false
  writeAll(next)
  return true
}

export function restoreNavBookmark(id: string): NavBookmark | null {
  return listNavBookmarks().find((b) => b.id === String(id)) || null
}
