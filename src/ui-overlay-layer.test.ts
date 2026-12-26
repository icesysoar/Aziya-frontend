/**
 * 浮层层级/关闭规范守卫（2026-12-26）：
 * ① 层级只有一张表：OVERLAY_Z 与 CSS --an-z-* 逐值一致；菜单档恒高于扇形环档。
 * ② 各菜单/下拉/右键/面板交付点必须消费 --an-z-popover 令牌，禁止再写 z-index:10000/9999 字面量。
 * ③ 已迁统一关闭口径的组件不得再各自挂 document/window click/pointerdown 关菜单（防回流）。
 * 反向自测：旧写法样本必须被判红，证明这些检查确实能抓住旧错误。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { OVERLAY_Z } from './ui-overlay-manager.ts'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8')
}

/** 硬编码高浮层 z 字面量（旧写法：10000 / 9999 / 10002 等菜单内联），扫描范围 = 菜单交付文件 */
function findHardcodedMenuZ(source: string): string[] {
  const hits: string[] = []
  const re = /\bz-index\s*:\s*['"]?(9999|10000|10001|10003|10004)\b|\bzIndex\s*:\s*['"]?(9999|10000|10001|10003|10004)\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(source))) hits.push(m[0])
  return hits
}

/** 自挂 document/window 监听关菜单（旧写法：click+once / setTimeout+click / mousedown capture） */
function findHandRolledDismiss(source: string): string[] {
  const hits: string[] = []
  const re = /(?:document|window)\.addEventListener\(\s*['"](?:click|pointerdown|mousedown|contextmenu)['"]/g
  let m: RegExpExecArray | null
  while ((m = re.exec(source))) hits.push(m[0])
  return hits
}

const MENU_Z_FILES = [
  'src/node-alpha-design-tokens.css',
  'src/node-alpha-node-widget-skin.css',
  'src/node-alpha-editor-shell.css',
  'src/node-alpha-node-layout-fix.css',
  'src/ui-right-side-panel.css',
  'src/ui-AppTopShell.vue',
  'src/ui-menu-anchor.ts',
  'src/node-select-menu.ts',
  'src/ui-DockNodePanel.vue',
  'src/ui-NodeLibraryPanel.vue',
  'src/composable-use-context-menu.ts',
  'src/node-canvas-panel.ts',
  'src/node-title-bar.ts',
  'src/node-info.ts',
  'src/node-comment-layer.ts',
  'src/ui-node-palettes.ts',
  'src/ui-find-dialog.ts',
  'src/ui-PortFamilyMenu.vue',
  'src/ui-tab-menu.ts',
  'src/workbench-panels.css',
  'src/workbench-panels.ts',
  'node-packages/canvas-board/Board.vue',
  'node-packages/bridge/core/bridge-group-layer.ts',
  'node-packages/comfy/core/comfy-ComfyImagePreview.vue',
]

const HAND_ROLLED_DISMISS_FILES = [
  'src/composable-use-context-menu.ts',
  'src/ui-DockNodePanel.vue',
  'src/ui-NodeLibraryPanel.vue',
  'src/ui-PortFamilyMenu.vue',
  'src/ui-tab-menu.ts',
  'src/node-info.ts',
  'src/ui-AssistantSummary.vue',
  'src/ui-AppTopShell.vue',
  'src/node-select-menu.ts',
  'src/composable-use-workflow-loader.ts',
  'src/ui-AppStatusStrip.vue',
  'node-packages/bridge/core/bridge-group-layer.ts',
]

describe('浮层层级单表：OVERLAY_Z ↔ CSS --an-z-*', () => {
  it('CSS 令牌与 JS 常量逐值一致，且菜单档高于扇形环档', () => {
    const css = read('src/node-alpha-design-tokens.css')
    const val = (name: string): number => {
      const m = css.match(new RegExp(`--${name}\\s*:\\s*(\\d+)`))
      expect(m, `缺少令牌 --${name}`).toBeTruthy()
      return Number(m![1])
    }
    expect(val('an-z-node-page')).toBe(OVERLAY_Z.nodePage)
    expect(val('an-z-fan')).toBe(OVERLAY_Z.fan)
    expect(val('an-z-popover-shield')).toBe(OVERLAY_Z.popoverShield)
    expect(val('an-z-popover')).toBe(OVERLAY_Z.popover)
    expect(val('an-z-popover-nested')).toBe(OVERLAY_Z.nested)
    expect(val('an-z-popover-modal')).toBe(OVERLAY_Z.modal)
    expect(css).toMatch(/--an-z-context-menu\s*:\s*var\(--an-z-popover\)/)
    expect(OVERLAY_Z.popover).toBeGreaterThan(OVERLAY_Z.fan)
    expect(OVERLAY_Z.modal).toBeGreaterThan(OVERLAY_Z.popover)
  })

  it('菜单/下拉/右键/面板交付点消费统一令牌（--an-z-popover）', () => {
    const visibilityRule = read('src/node-alpha-node-widget-skin.css')
    expect(visibilityRule).toMatch(/\.alpha-select-pop,\s*\.an-menu-pop,[\s\S]*?z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(read('src/node-alpha-node-layout-fix.css')).toMatch(/\.alpha-context-menu\s*\{[^}]*z-index:\s*var\(--an-z-context-menu\)/)
    expect(read('src/node-alpha-editor-shell.css')).toMatch(/\.alpha-tabmenu\s*\{[^}]*z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(read('src/ui-right-side-panel.css')).toMatch(/\.rsp-parm-menu__pop\s*\{[^}]*z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(read('src/ui-AppTopShell.vue')).toMatch(/\.wf-ctx-menu\s*\{[^}]*z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(read('src/workbench-panels.css')).toMatch(/\.an-wb-composer-menu\s*\{[^}]*z-index:\s*var\(--an-z-popover,\s*10050\)/)
    expect(read('src/ui-menu-anchor.ts')).toMatch(/zIndex:\s*'var\(--an-z-popover,\s*10050\)'/)
  })

  it('模态弹窗（确认框/参数对话框）消费模态档，高于菜单与扇形（不被未收起的菜单压住）', () => {
    expect(read('src/ui-AppConfirmModal.vue')).toMatch(/\.an-modal-container\s*\{[^}]*z-index:\s*var\(--an-z-popover-modal,\s*10080\)/)
    expect(read('src/node-alpha-settings.css')).toMatch(/\.alpha-confirm-overlay\s*\{[^}]*z-index:\s*var\(--an-z-popover-modal,\s*10080\)/)
    expect(read('src/ui-right-side-panel.css')).toMatch(/\.rsp-parm-dialog-backdrop\s*\{[^}]*z-index:\s*var\(--an-z-popover-modal,\s*10080\)/)
  })

  it('禁止在菜单交付点写死 10000/9999 等 z 字面量', () => {
    for (const f of MENU_Z_FILES) {
      const hits = findHardcodedMenuZ(read(f))
      expect(hits, `${f} 仍有写死的浮层 z: ${hits.join(', ')}`).toEqual([])
    }
  })

  it('反向自测：旧写法样本必须被扫描器判红（证明检查能抓到旧错误）', () => {
    expect(findHardcodedMenuZ("style: 'position:fixed;z-index:10000'")).toEqual(['z-index:10000'])
    expect(findHardcodedMenuZ('{ zIndex: 10000 }')).toEqual(['zIndex: 10000'])
    expect(findHardcodedMenuZ("zIndex: 10003, border: 1")).toEqual(['zIndex: 10003'])
    expect(findHardcodedMenuZ('z-index: var(--an-z-popover, 10050)')).toEqual([])
  })
})

describe('浮层关闭口径统一：不再各自挂全局监听', () => {
  it('已迁统一管理器的组件不再手挂 document/window click/pointerdown/mousedown/contextmenu', () => {
    for (const f of HAND_ROLLED_DISMISS_FILES) {
      const hits = findHandRolledDismiss(read(f))
      expect(hits, `${f} 仍自挂关闭监听: ${hits.join(', ')}`).toEqual([])
    }
  })

  it('反向自测：旧写法（document click + once / setTimeout + click）必须判红', () => {
    expect(findHandRolledDismiss("document.addEventListener('click', closeContextMenu, { once: true })"))
      .toEqual(["document.addEventListener('click'"])
    expect(findHandRolledDismiss("setTimeout(() => document.addEventListener('click', h), 0)"))
      .toEqual(["document.addEventListener('click'"])
    expect(findHandRolledDismiss("document.addEventListener('pointerdown', onOutsidePointer, true)"))
      .toEqual(["document.addEventListener('pointerdown'"])
    expect(findHandRolledDismiss('registerOverlay({ id: "x" })')).toEqual([])
  })
})
