import { enforceSideMinWidths, type DockColumnSide } from './ui-side-min-width.ts'

export type DockZone = 'left' | 'center' | 'right'

export interface DockRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

function measured(rect: DockRect): boolean {
  return Number.isFinite(rect.width) && rect.width > 0
    && Number.isFinite(rect.height) && rect.height > 0
    && Number.isFinite(rect.left) && Number.isFinite(rect.top)
    && Number.isFinite(rect.right) && Number.isFinite(rect.bottom)
}

export function dockZoneFromRects(host: DockRect, panel: DockRect, edge = 3): DockZone | null {
  if (!measured(host) || !measured(panel)) return null
  const atLeft = Math.abs(panel.left - host.left) <= edge
  const atRight = Math.abs(host.right - panel.right) <= edge
  if (atLeft && atRight) return 'center'
  if (atLeft) return 'left'
  if (atRight) return 'right'
  return 'center'
}

export function resolveDockViewport(
  width: number,
  height: number,
  lastWidth: number,
  lastHeight: number,
  windowWidth: number,
  windowHeight: number,
): { width: number; height: number } {
  return {
    width: width > 0 ? width : lastWidth > 0 ? lastWidth : windowWidth,
    height: height > 0 ? height : lastHeight > 0 ? lastHeight : windowHeight,
  }
}

export function canPersistDockLayout(width: number, height: number, display: string, visibility: string): boolean {
  return width > 0 && height > 0 && display !== 'none' && visibility !== 'hidden' && visibility !== 'collapse'
}

export function prepareDockLayoutRestore(
  saved: unknown,
  viewportWidth: number,
  viewportHeight: number,
  sideOf: (column: unknown, index: number) => DockColumnSide,
): { json: any; changed: boolean } | null {
  if (!saved || typeof saved !== 'object' || !(saved as any).grid || !(viewportWidth > 0) || !(viewportHeight > 0)) return null
  const json = JSON.parse(JSON.stringify(saved))
  if (json?.grid?.root?.type === 'leaf') {
    json.grid.root = { type: 'branch', data: [json.grid.root] }
  }
  json.grid.width = viewportWidth
  json.grid.height = viewportHeight
  const changed = enforceSideMinWidths(json.grid?.root, Math.max(240, viewportWidth), sideOf)
  return { json, changed }
}

export function flushRegisteredDockLayout(): void {
  const target = globalThis as typeof globalThis & { __appDockFlushLayout?: () => void }
  target.__appDockFlushLayout?.()
}
