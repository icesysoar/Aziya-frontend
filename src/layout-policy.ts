import { LAYOUT_VERSION_KEY } from './core-zone-record.ts'

export interface LayoutResolution {
  layout: unknown
  source: 'user' | 'preset' | 'none'
  reason?: string
}

function versionOf(layout: unknown): number {
  const v = (layout as Record<string, unknown> | null | undefined)?.[LAYOUT_VERSION_KEY]
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function hasGrid(layout: unknown): boolean {
  return !!(layout && typeof layout === 'object' && 'grid' in (layout as object))
}

/** 裁决"恢复哪份布局"：预设锁定图的合法用户拖拽优先，其次预设，都不行就没得恢复。纯函数、不改入参。 */
export function resolveLayoutToRestore(opts: {
  preset: unknown
  userAside: string | null
  locked: boolean
  version: number
}): LayoutResolution {
  let user: unknown = null
  let reason: string | undefined
  if (opts.locked && opts.userAside) {
    try {
      const parsed = JSON.parse(opts.userAside)
      if (hasGrid(parsed) && versionOf(parsed) >= opts.version) user = parsed
      else if (hasGrid(parsed) && versionOf(parsed) > 0) reason = '用户布局版本落后，已回落预设'
    } catch { /* 坏 JSON：当没有，回落预设 */ }
  }
  if (user) return { layout: user, source: 'user' }

  const preset = opts.preset
  if (!hasGrid(preset)) return { layout: null, source: 'none', reason }
  const pv = versionOf(preset)
  if (pv >= opts.version) return { layout: preset, source: 'preset', reason }
  // 预设无版本号：包作者手写、按现行版本补一版恢复（不 mutate 入参）
  if (pv === 0 && opts.locked) {
    return { layout: { ...(preset as object), [LAYOUT_VERSION_KEY]: opts.version }, source: 'preset', reason }
  }
  return { layout: null, source: 'none', reason: reason || '布局快照版本落后，按现行规则重建' }
}

export interface LayoutAside {
  read(page: string): string | null
  write(page: string, json: string): void
  clear(page: string): void
}

const KEY_PREFIX = 'openaziya.userAppLayout.'

/** localStorage 读写成对 adapter；storage 可注入以便单测。 */
export function createLayoutAside(storage?: {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}): LayoutAside {
  const s = storage || (typeof localStorage !== 'undefined' ? localStorage : undefined)
  const key = (page: string) => KEY_PREFIX + String(page || '')
  return {
    read: (page) => { try { return s?.getItem(key(page)) ?? null } catch { return null } },
    write: (page, json) => { try { s?.setItem(key(page), json) } catch { /* 存不下不影响主流程 */ } },
    clear: (page) => { try { s?.removeItem(key(page)) } catch { /* 清不掉不影响重置 */ } },
  }
}
