// core-package-shortcuts.ts — REQ-06 节点包全局快捷键注册（contract-11 纯加法，r16）
// 壳统一持有 window keydown 监听，包只经 ctx.shortcuts.register 注册并退订，不直接摸 DOM/OS。

export interface ShortcutCombo {
  key: string
  ctrl: boolean
  meta: boolean
  shift: boolean
  alt: boolean
}

export function parseCombo(combo: string): ShortcutCombo | null {
  const parts = String(combo || '').split('+').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (!parts.length) return null
  const out: ShortcutCombo = { key: '', ctrl: false, meta: false, shift: false, alt: false }
  for (const p of parts) {
    if (p === 'mod' || p === 'cmdorctrl') { out.ctrl = true; out.meta = true }
    else if (p === 'ctrl' || p === 'control') out.ctrl = true
    else if (p === 'cmd' || p === 'meta' || p === 'super') out.meta = true
    else if (p === 'shift') out.shift = true
    else if (p === 'alt' || p === 'option') out.alt = true
    else if (!out.key) out.key = p.length === 1 ? p : p
    else return null
  }
  return out.key ? out : null
}

export interface ShortcutEventLike {
  key?: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  preventDefault?: () => void
}

export function matchCombo(combo: string, ev: ShortcutEventLike): boolean {
  const parsed = parseCombo(combo)
  if (!parsed || !ev || typeof ev.key !== 'string') return false
  const key = ev.key.toLowerCase()
  if (key !== parsed.key) return false
  const ctrl = Boolean(ev.ctrlKey)
  const meta = Boolean(ev.metaKey)
  if (parsed.ctrl && parsed.meta) { if (!ctrl && !meta) return false }
  else {
    if (parsed.ctrl !== ctrl) return false
    if (parsed.meta !== meta) return false
  }
  if (parsed.shift !== Boolean(ev.shiftKey)) return false
  if (parsed.alt !== Boolean(ev.altKey)) return false
  return true
}

export function createShortcutRegistry() {
  const rows: Array<{ combo: string; handler: (ev: ShortcutEventLike) => void }> = []
  return {
    register(combo: string, handler: (ev: ShortcutEventLike) => void): () => void {
      if (!parseCombo(combo) || typeof handler !== 'function') throw new Error('快捷键组合或回调非法')
      const row = { combo, handler }
      rows.push(row)
      return () => { const i = rows.indexOf(row); if (i >= 0) rows.splice(i, 1) }
    },
    dispatch(ev: ShortcutEventLike): boolean {
      let hit = false
      for (const row of [...rows]) {
        if (matchCombo(row.combo, ev)) {
          hit = true
          try { ev.preventDefault?.() } catch { /* 非 DOM 事件无 preventDefault */ }
          try { row.handler(ev) } catch { /* 单个回调异常不阻断其他快捷键 */ }
        }
      }
      return hit
    },
    size: () => rows.length,
  }
}
