// ui-node-palettes.ts - Houdini shape / color floating palettes (Z = shape, C = color).
import { defineComponent, h, computed } from 'vue'
import { NODE_SHAPE_NAMES } from './node-shapes.generated.ts'
import { paletteState, NODE_COLOR_SWATCHES, showCustomNodeShapes, toggleCustomNodeShapes, listNodeThemes, applyNodeTheme } from './node-shape-color-palettes.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'

const box = 'position:absolute;z-index:var(--an-z-popover, 10050);width:220px;padding:8px;background:var(--an-panel,#1e1e22);color:var(--an-foreground,#e6e6e6);border:1px solid var(--an-border,#3a3a40);border-radius:6px;box-shadow:0 8px 28px rgba(0,0,0,.45);font-size:12px;'

export const NodePalettes = defineComponent({
  name: 'NodePalettes',
  props: {
    selectedId: { type: String, default: '' },
  },
  emits: ['set-shape', 'set-color', 'close'],
  setup(props, { emit }) {
    const themes = computed(() => listNodeThemes())
    // 外点 / Esc / 新菜单互斥统一走壳浮层管理器（此前 Z/C 调色板只能点自己的 x 关）
    useOverlayDismiss({
      id: 'node-palettes',
      kind: 'palette',
      active: () => !!paletteState.open,
      root: () => document.querySelector('.alpha-palette'),
      onDismiss: () => emit('close'),
    })
    function dropOn(nodeId: string, kind: 'shape' | 'color', value: string, ctrl: boolean) {
      if (!nodeId) return
      if (kind === 'shape') emit('set-shape', nodeId, value, ctrl)
      else emit('set-color', nodeId, value, ctrl)
    }
    function startDrag(e: MouseEvent, kind: 'shape' | 'color', value: string) {
      e.preventDefault()
      const onUp = (ue: MouseEvent) => {
        document.removeEventListener('pointerup', onUp, true)
        const el = document.elementFromPoint(ue.clientX, ue.clientY) as Element | null
        const host = el?.closest?.('.vue-flow__node[data-id]') as Element | null
        const nid = host?.getAttribute?.('data-id') || props.selectedId
        dropOn(nid, kind, value, ue.ctrlKey || ue.metaKey)
      }
      document.addEventListener('pointerup', onUp, true)
    }
    function clickItem(kind: 'shape' | 'color', value: string, e: MouseEvent) {
      const ctrl = e.ctrlKey || e.metaKey
      dropOn(props.selectedId, kind, value, ctrl)
    }
    return () => {
      const kind = paletteState.open
      if (!kind) return null
      const style = box + `left:${paletteState.x}px;top:${paletteState.y}px;`
      const head = h('div', { style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;' }, [
        h('strong', null, kind === 'shape' ? 'Node Shapes (Z)' : 'Node Colors (C)'),
        h('button', { class: 'azb__btn an-control-btn alpha-palette__close', onClick: () => emit('close'), title: 'Close' }, 'x'),
      ])
      if (kind === 'shape') {
        const grid = h('div', { class: 'alpha-palette__grid', style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;max-height:220px;overflow:auto;' },
          NODE_SHAPE_NAMES.map((name) => h('button', {
            class: 'azb__btn an-control-btn alpha-palette__shape',
            title: name + ' (Ctrl = set default for this type)',
            'data-shape': name,
            style: 'padding:3px;font-size:10px;border:1px solid var(--an-border,#3a3a40);border-radius:3px;background:var(--an-input-bg,#2a2a30);color:inherit;cursor:pointer;',
            onMousedown: (e: MouseEvent) => startDrag(e, 'shape', name),
            onClick: (e: MouseEvent) => clickItem('shape', name, e),
          }, name)))
        const foot = h('div', { style: 'margin-top:6px;display:flex;flex-direction:column;gap:4px;' }, [
          h('label', { style: 'display:flex;gap:4px;align-items:center;' }, [
            h('input', {
              type: 'checkbox', class: 'alpha-palette__show-shapes', checked: showCustomNodeShapes.value,
              onChange: (e: any) => toggleCustomNodeShapes(),
            }),
            'Show custom node shapes',
          ]),
          h('div', { style: 'display:flex;gap:4px;align-items:center;' }, [
            'Theme',
            h('select', {
              class: 'an-select alpha-palette__theme',
              onChange: (e: any) => { if (e.target.value) applyNodeTheme(e.target.value) },
              style: 'flex:1;background:var(--an-input-bg,#2a2a30);color:inherit;',
            }, [h('option', { value: '' }, 'default'), ...themes.value.map((t) => h('option', { value: t.name }, t.name))]),
          ]),
        ])
        return h('div', { class: 'alpha-palette alpha-palette--shape', style, onClick: (e: MouseEvent) => e.stopPropagation() }, [head, grid, foot])
      }
      const swatches = h('div', { class: 'alpha-palette__grid', style: 'display:grid;grid-template-columns:repeat(7,1fr);gap:4px;' },
        NODE_COLOR_SWATCHES.map((c) => h('button', {
          class: 'azb__btn an-control-btn alpha-palette__swatch',
          title: c + ' (Ctrl = set default for this type)',
          'data-color': c,
          style: `width:22px;height:22px;padding:0;border:1px solid #0008;border-radius:3px;background:${c};cursor:pointer;`,
          onMousedown: (e: MouseEvent) => startDrag(e, 'color', c),
          onClick: (e: MouseEvent) => clickItem('color', c, e),
        })))
      const custom = h('div', { style: 'margin-top:6px;display:flex;gap:4px;align-items:center;' }, [
        h('input', {
          type: 'color', class: 'alpha-palette__picker', value: '#8c8c8c',
          onChange: (e: any) => { if (props.selectedId) emit('set-color', props.selectedId, e.target.value, false) },
        }),
        h('button', {
          class: 'azb__btn an-control-btn alpha-palette__clear',
          onClick: () => { if (props.selectedId) emit('set-color', props.selectedId, '', false) },
        }, 'Clear'),
      ])
      const themeRow = h('div', { style: 'margin-top:6px;display:flex;gap:4px;align-items:center;' }, [
        'Theme',
        h('select', {
          class: 'an-select alpha-palette__theme',
          onChange: (e: any) => { if (e.target.value) applyNodeTheme(e.target.value) },
          style: 'flex:1;background:var(--an-input-bg,#2a2a30);color:inherit;',
        }, [h('option', { value: '' }, 'default'), ...themes.value.map((t) => h('option', { value: t.name }, t.name))]),
      ])
      return h('div', { class: 'alpha-palette alpha-palette--color', style, onClick: (e: MouseEvent) => e.stopPropagation() }, [head, swatches, custom, themeRow])
    }
  },
})
