<!--
  ui-HdaStage.vue — HDA 预览舞台（区块 + 零件两级自由拖拽）。
  - 区块级：顶部 4 停靠槽 + 中间主舞台 + 底部 4 停靠槽；整块拖动换槽/调序，1·2·4 改宽。
  - 零件级：真实区块内每个带 data-az-el 标记的元素（按钮/文字/输入框…）都挂独立拖拽手柄，
    可单独挪位置；偏移写回 node.data.controlParts。
  - 九宫格：可配列/行/间距/边距；拖动时按网格线吸附并显示参考线。
  摆放对象是真实应用区块（三合一界面本身），渲染交给宿主插槽 #block，本组件不解释业务内容。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'
import { DEFAULT_STAGE_GRID, gridCellsOf, normalizeStageGrid, snapRectDelta, type StageGrid } from './hda-stage-grid.ts'
import { partKey, partsOfBlock, type StagePartOffsetMap } from './hda-stage-parts.ts'

interface StageBlockLike {
  type: string
  label?: string
  presetId?: string
  widgetValues?: Record<string, unknown>
  blockAppearance?: unknown | null
}

const props = withDefaults(defineProps<{
  blocks: StageBlockLike[]
  placed: PlacedControl[]
  selectedId?: string | null
  /** 舞台缩放（1 = 100%），仅呈现层 */
  scale?: number
  /** 九宫格参考线显示 */
  guide?: boolean
  /** 九宫格参数（列/行/间距/边距/吸附） */
  grid?: StageGrid
  /** 零件偏移（key = 区块::零件） */
  parts?: StagePartOffsetMap
  /** 当前选中的零件 key */
  selectedPart?: string | null
}>(), { selectedId: null, scale: 1, guide: false, grid: () => ({ ...DEFAULT_STAGE_GRID }), parts: () => ({}), selectedPart: null })

const emit = defineEmits<{
  (e: 'select', type: string | null): void
  (e: 'reorder', movedId: string, targetId: string): void
  (e: 'move', id: string, toSlot: 'top' | 'stage' | 'bottom'): void
  (e: 'resize', id: string, span: 1 | 2 | 4): void
  (e: 'part-select', payload: { block: string; part: string } | null): void
  (e: 'part-move', block: string, part: string, x: number, y: number): void
}>()

const SLOTS: ControlSlot[] = ['top', 'stage', 'bottom']
const DOCK_CAPACITY = 4
const STAGE_CAPACITY = 4

const hoverSlot = ref<ControlSlot | null>(null)
const dragActive = ref(false)

const stageEl = ref<HTMLElement | null>(null)
const stageSize = ref({ w: 0, h: 0 })

const blockByType = computed(() => {
  const map = new Map<string, StageBlockLike>()
  for (const b of props.blocks || []) if (b && b.type) map.set(b.type, b)
  return map
})

interface RenderItem {
  placed: PlacedControl
  block: StageBlockLike
}

const bySlot = computed<Record<ControlSlot, RenderItem[]>>(() => {
  const buckets: Record<ControlSlot, RenderItem[]> = { top: [], stage: [], bottom: [] }
  for (const item of Array.isArray(props.placed) ? props.placed : []) {
    if (!item || SLOTS.indexOf(item.slot) < 0) continue
    const block = blockByType.value.get(item.typeId)
    if (!block) continue
    buckets[item.slot].push({ placed: item, block })
  }
  for (const slot of SLOTS) buckets[slot].sort((a, b) => a.placed.order - b.placed.order)
  return buckets
})

const activeGrid = computed<StageGrid>(() => normalizeStageGrid(props.grid))

function zoneCapacity(slot: ControlSlot): number {
  return slot === 'stage' ? STAGE_CAPACITY : DOCK_CAPACITY
}

function ghostCount(slot: ControlSlot): number {
  if (!dragActive.value || slot === 'stage') return 0
  return Math.max(0, zoneCapacity(slot) - bySlot.value[slot].length)
}

function isDockHidden(slot: ControlSlot): boolean {
  return slot !== 'stage' && !dragActive.value && bySlot.value[slot].length === 0
}

function spanCols(span: number): number {
  if (span === 4) return 100
  if (span === 2) return 50
  return 25
}

// ─── 九宫格 ───────────────────────────────────────────────────────────────
const guideCells = computed(() => (props.guide ? gridCellsOf(stageSize.value.w, stageSize.value.h, activeGrid.value) : []))
const snapLines = ref<{ x: number | null; y: number | null }>({ x: null, y: null })
const gridStyle = computed(() => {
  const g = activeGrid.value
  return { '--hs-grid-cols': String(g.cols), '--hs-grid-rows': String(g.rows) }
})

// ─── 零件手柄 ─────────────────────────────────────────────────────────────
interface PartHandle {
  key: string
  block: string
  part: string
  label: string
  left: number
  top: number
  width: number
  height: number
  moved: boolean
}

const partHandles = ref<PartHandle[]>([])
/** 每个区块里同标记元素的真实 DOM（用于落偏移与拖拽） */
const partEls = new Map<string, HTMLElement[]>()
let rafId = 0
let resizeObs: ResizeObserver | null = null

function cssEscape(value: string): string {
  const css = typeof CSS !== 'undefined' ? (CSS as unknown as { escape?: (v: string) => string }) : undefined
  if (css && typeof css.escape === 'function') return css.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

function stageRectOf(): DOMRect | null {
  return stageEl.value ? stageEl.value.getBoundingClientRect() : null
}

function applyPartOffsets(): void {
  const scale = props.scale || 1
  const root = stageEl.value
  if (!root) return
  for (const [key, els] of partEls.entries()) {
    const off = props.parts?.[key]
    for (const el of els) {
      el.style.translate = off && (off.x || off.y) ? `${off.x}px ${off.y}px` : ''
    }
  }
  void scale
}

function measureParts(): void {
  const root = stageEl.value
  if (!root) return
  const scale = props.scale || 1
  const base = root.getBoundingClientRect()
  stageSize.value = { w: root.clientWidth, h: root.clientHeight }
  const handles: PartHandle[] = []
  const nextEls = new Map<string, HTMLElement[]>()
  for (const slot of SLOTS) {
    for (const item of bySlot.value[slot]) {
      const type = item.placed.typeId
      const itemEl = root.querySelector<HTMLElement>(`[data-hs-item="${cssEscape(type)}"]`)
      if (!itemEl) continue
      const defs = partsOfBlock(type)
      for (const def of defs) {
        const matched = Array.from(itemEl.querySelectorAll<HTMLElement>(`[data-az-el="${def.id}"]`)).filter((el) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 || r.height > 0
        })
        if (!matched.length) continue
        const key = partKey(type, def.id)
        nextEls.set(key, matched)
        const el = matched[0]
        const r = el.getBoundingClientRect()
        const off = props.parts?.[key]
        handles.push({
          key,
          block: type,
          part: def.id,
          label: def.label,
          left: (r.left - base.left) / scale,
          top: (r.top - base.top) / scale,
          width: r.width / scale,
          height: r.height / scale,
          moved: !!(off && (off.x || off.y)),
        })
      }
    }
  }
  partEls.clear()
  for (const [k, v] of nextEls) partEls.set(k, v)
  partHandles.value = handles
  applyPartOffsets()
}

function scheduleMeasure(): void {
  if (typeof window === 'undefined') return
  if (rafId) return
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 16) as unknown as number
  rafId = raf(() => {
    rafId = 0
    measureParts()
  }) as unknown as number
}

// ─── 零件拖拽（指针事件，实时改元素偏移，松手吸附并写回） ─────────────────
interface PartDragState {
  key: string
  block: string
  part: string
  els: HTMLElement[]
  pointerId: number
  startX: number
  startY: number
  baseX: number
  baseY: number
  /** 元素未偏移时的舞台坐标矩形（已除缩放） */
  natural: { x: number; y: number; w: number; h: number }
  moved: boolean
  nextX: number
  nextY: number
}
let partDrag: PartDragState | null = null

function onPartPointerDown(event: PointerEvent, handle: PartHandle): void {
  if (event.button !== undefined && event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const root = stageEl.value
  if (!root) return
  const els = partEls.get(handle.key) || []
  if (!els.length) return
  const scale = props.scale || 1
  const base = root.getBoundingClientRect()
  const off = props.parts?.[handle.key]
  const baseX = off?.x ?? 0
  const baseY = off?.y ?? 0
  const r = els[0].getBoundingClientRect()
  const curLeft = (r.left - base.left) / scale
  const curTop = (r.top - base.top) / scale
  partDrag = {
    key: handle.key,
    block: handle.block,
    part: handle.part,
    els,
    pointerId: event.pointerId ?? 0,
    startX: event.clientX,
    startY: event.clientY,
    baseX,
    baseY,
    natural: { x: curLeft - baseX, y: curTop - baseY, w: r.width / scale, h: r.height / scale },
    moved: false,
    nextX: baseX,
    nextY: baseY,
  }
  emit('part-select', { block: handle.block, part: handle.part })
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', onPartPointerMove)
    window.addEventListener('pointerup', onPartPointerUp)
    window.addEventListener('pointercancel', onPartPointerUp)
  }
}

function onPartPointerMove(event: PointerEvent): void {
  const d = partDrag
  if (!d) return
  const scale = props.scale || 1
  const dx = (event.clientX - d.startX) / scale
  const dy = (event.clientY - d.startY) / scale
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true
  const rawX = d.baseX + dx
  const rawY = d.baseY + dy
  const snapped = snapRectDelta(d.natural, rawX, rawY, stageSize.value.w, stageSize.value.h, activeGrid.value)
  d.nextX = snapped.x
  d.nextY = snapped.y
  snapLines.value = { x: snapped.lineX, y: snapped.lineY }
  for (const el of d.els) {
    el.style.translate = d.nextX || d.nextY ? `${d.nextX}px ${d.nextY}px` : ''
  }
  // 手柄跟着元素走
  const h = partHandles.value.find((x) => x.key === d.key)
  if (h) {
    h.left = d.natural.x + d.nextX
    h.top = d.natural.y + d.nextY
  }
}

function onPartPointerUp(): void {
  const d = partDrag
  partDrag = null
  snapLines.value = { x: null, y: null }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onPartPointerMove)
    window.removeEventListener('pointerup', onPartPointerUp)
    window.removeEventListener('pointercancel', onPartPointerUp)
  }
  if (!d) return
  if (d.moved) emit('part-move', d.block, d.part, d.nextX, d.nextY)
  scheduleMeasure()
}

function onPartKeyDown(event: KeyboardEvent, handle: PartHandle): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  emit('part-select', { block: handle.block, part: handle.part })
}

// ─── 区块拖拽 ─────────────────────────────────────────────────────────────
function onStageDragOver(event: DragEvent): void {
  event.preventDefault()
  dragActive.value = true
}

function onStageDragLeave(event: DragEvent): void {
  const next = event.relatedTarget as Node | null
  if (next && (event.currentTarget as HTMLElement).contains(next)) return
  dragActive.value = false
  hoverSlot.value = null
}

function onDragStart(event: DragEvent, type: string): void {
  dragActive.value = true
  if (!event.dataTransfer) return
  event.dataTransfer.setData('application/x-hda-block', type)
  event.dataTransfer.setData('text/plain', type)
  event.dataTransfer.effectAllowed = 'move'
}

function onDragEnd(): void {
  dragActive.value = false
  hoverSlot.value = null
}

function readDraggedType(event: DragEvent): string {
  try {
    return event.dataTransfer?.getData('application/x-hda-block')
      || event.dataTransfer?.getData('text/plain')
      || ''
  } catch {
    return ''
  }
}

function onZoneDragOver(event: DragEvent, slot: ControlSlot): void {
  event.preventDefault()
  dragActive.value = true
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  hoverSlot.value = slot
}

function onZoneDragLeave(slot: ControlSlot): void {
  if (hoverSlot.value === slot) hoverSlot.value = null
}

function onZoneDrop(event: DragEvent, slot: ControlSlot): void {
  event.preventDefault()
  event.stopPropagation()
  hoverSlot.value = null
  dragActive.value = false
  const type = readDraggedType(event)
  if (!type) return
  const current = (props.placed || []).find((c) => c.typeId === type)
  if (current && current.slot === slot) return
  emit('move', type, slot)
}

function onItemDrop(event: DragEvent, targetType: string): void {
  event.preventDefault()
  event.stopPropagation()
  hoverSlot.value = null
  dragActive.value = false
  const type = readDraggedType(event)
  if (type && type !== targetType) emit('reorder', type, targetType)
}

watch(
  [
    () => props.placed,
    () => props.blocks,
    () => props.parts,
    () => props.grid,
    () => props.scale,
    () => props.guide,
  ],
  async () => {
    await nextTick()
    scheduleMeasure()
  },
  { deep: true },
)

onMounted(() => {
  measureParts()
  if (typeof ResizeObserver !== 'undefined' && stageEl.value) {
    resizeObs = new ResizeObserver(() => scheduleMeasure())
    resizeObs.observe(stageEl.value)
  }
})

onBeforeUnmount(() => {
  if (resizeObs) resizeObs.disconnect()
  resizeObs = null
  if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
  if (partDrag) onPartPointerUp()
})
</script>

<template>
  <div
    ref="stageEl"
    class="hs-stage"
    :class="{ 'is-dragging': dragActive, 'hs-stage--grid': props.guide }"
    data-hs-stage
    :data-hs-dragging="dragActive ? 'true' : 'false'"
    :data-hs-grid="props.guide ? `${activeGrid.cols}x${activeGrid.rows}` : 'off'"
    :style="[props.scale && props.scale !== 1 ? { zoom: String(props.scale) } : undefined, gridStyle]"
    @dragover="onStageDragOver"
    @dragleave="onStageDragLeave"
    @drop="onZoneDrop($event, 'stage')"
    @scroll.capture="scheduleMeasure"
  >
    <div v-if="props.guide" class="hs-guide" data-hs-guide aria-hidden="true">
      <span
        v-for="cell in guideCells"
        :key="cell.index"
        class="hs-guide-cell"
        :data-hs-cell="String(cell.index)"
        :style="{ left: cell.x + 'px', top: cell.y + 'px', width: cell.w + 'px', height: cell.h + 'px' }"
      ></span>
    </div>
    <div v-if="snapLines.x !== null" class="hs-snapline hs-snapline-v" :style="{ left: snapLines.x + 'px' }" data-hs-snapline="x"></div>
    <div v-if="snapLines.y !== null" class="hs-snapline hs-snapline-h" :style="{ top: snapLines.y + 'px' }" data-hs-snapline="y"></div>

    <!-- 区块层 -->
    <section
      v-for="slot in SLOTS"
      :key="slot"
      class="hs-zone"
      :class="{
        'hs-zone-active': hoverSlot === slot,
        'hs-zone-dock-hidden': isDockHidden(slot),
      }"
      :data-hs-zone="slot"
      :data-hs-zone-hidden="isDockHidden(slot) ? 'true' : 'false'"
      @dragover="onZoneDragOver($event, slot)"
      @dragleave="onZoneDragLeave(slot)"
      @drop="onZoneDrop($event, slot)"
    >
      <span class="hs-zone-label">{{ slot }}</span>
      <div class="hs-zone-grid">
        <span
          v-for="i in ghostCount(slot)"
          :key="`ghost-${slot}-${i}`"
          class="hs-slot-ghost"
          :data-hs-slot-ghost="`${slot}-${i}`"
        ></span>
        <div
          v-for="item in bySlot[slot]"
          :key="item.placed.typeId"
          class="hs-item"
          :class="{ 'hs-item-selected': props.selectedId === item.placed.typeId }"
          :data-hs-item="item.placed.typeId"
          :data-hs-span="String(item.placed.span)"
          :style="{ width: spanCols(item.placed.span) + '%' }"
          @click="emit('select', item.placed.typeId)"
          @dragover="onZoneDragOver($event, slot)"
          @drop="onItemDrop($event, item.placed.typeId)"
        >
          <div class="hs-item-head">
            <span
              class="hs-handle"
              draggable="true"
              title="拖动整个区块"
              :data-hs-handle="item.placed.typeId"
              @dragstart="onDragStart($event, item.placed.typeId)"
              @dragend="onDragEnd"
            >⋮⋮</span>
            <span class="hs-item-label">{{ item.block.label || item.block.type }}</span>
          </div>
          <div class="hs-item-body">
            <slot name="block" :block="item.block"></slot>
          </div>
          <div v-if="props.selectedId === item.placed.typeId" class="hs-resize-bar">
            <button
              v-for="span in ([1, 2, 4] as const)"
              :key="span"
              class="hs-resize-btn"
              :class="{ 'hs-resize-btn-on': item.placed.span === span }"
              :data-hs-resize="String(span)"
              type="button"
              @click.stop="emit('resize', item.placed.typeId, span)"
            >{{ span }}</button>
          </div>
        </div>
      </div>
    </section>

    <!-- 零件手柄层：每个可单独拖动的按钮/文字/输入框各一枚 -->
    <div class="hs-parts-layer" data-hs-parts-layer>
      <span
        v-for="h in partHandles"
        :key="h.key"
        class="hs-part-grip"
        :class="{
          'hs-part-grip--moved': h.moved,
          'hs-part-grip--selected': props.selectedPart === h.key,
        }"
        role="button"
        tabindex="0"
        :title="'拖动零件：' + h.label"
        :aria-label="'拖动零件：' + h.label"
        :data-hs-part-grip="h.key"
        :data-hs-part="h.part"
        :data-hs-part-block="h.block"
        :style="{ left: h.left + 'px', top: h.top + 'px' }"
        @pointerdown="onPartPointerDown($event, h)"
        @keydown="onPartKeyDown($event, h)"
        @click.stop
      >⋮⋮</span>
      <div
        v-for="h in partHandles"
        v-show="props.selectedPart === h.key"
        :key="`frame-${h.key}`"
        class="hs-part-frame"
        :data-hs-part-frame="h.key"
        :style="{ left: h.left + 'px', top: h.top + 'px', width: h.width + 'px', height: h.height + 'px' }"
      ></div>
    </div>
  </div>
</template>

<style scoped>
.hs-stage {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.hs-zone {
  position: relative;
  min-height: 44px;
  padding: 6px;
  border: 1px dashed var(--an-border);
  border-radius: 8px;
  opacity: 0.6;
  transition: opacity 120ms ease, border-color 120ms ease;
}
.hs-zone-active {
  opacity: 1;
  border-color: var(--an-primary);
  background: var(--an-primary-tint);
}
.hs-zone-dock-hidden {
  display: none;
}
.hs-zone-label {
  position: absolute;
  top: -8px;
  left: 8px;
  padding: 0 4px;
  font-size: 10px;
  color: var(--an-muted-foreground);
  background: var(--an-card, var(--an-background));
}
.hs-zone-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 6px;
}
.hs-guide {
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
}
.hs-guide-cell {
  position: absolute;
  box-sizing: border-box;
  border: 1px dashed var(--an-primary);
  opacity: 0.45;
  border-radius: 4px;
}
.hs-snapline {
  position: absolute;
  z-index: 4;
  pointer-events: none;
  background: var(--an-primary);
  opacity: 0.85;
}
.hs-snapline-v {
  top: 0;
  bottom: 0;
  width: 1px;
}
.hs-snapline-h {
  left: 0;
  right: 0;
  height: 1px;
}
.hs-slot-ghost {
  flex: 0 0 25%;
  min-height: 40px;
  border: 1px dashed var(--an-primary);
  opacity: 0.55;
  border-radius: 6px;
  box-sizing: border-box;
}
.hs-item {
  position: relative;
  box-sizing: border-box;
  min-height: 40px;
  border: 1px solid var(--an-border);
  border-radius: 6px;
  background: var(--an-card, transparent);
  cursor: pointer;
  overflow: visible;
}
.hs-item-selected {
  border-color: var(--an-primary);
  box-shadow: 0 0 0 1px var(--an-primary);
}
.hs-item-head {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 6px;
  border-bottom: 1px solid var(--an-border);
  font-size: 11px;
  color: var(--an-muted-foreground);
  user-select: none;
}
.hs-handle {
  cursor: grab;
  letter-spacing: -2px;
  color: var(--an-muted-foreground);
}
.hs-item-label {
  font-weight: 600;
  color: var(--an-foreground);
}
.hs-item-body {
  padding: 4px;
  max-height: 32vh;
  overflow: auto;
}
.hs-resize-bar {
  position: absolute;
  bottom: -22px;
  left: 0;
  display: flex;
  gap: 2px;
  z-index: 3;
}
.hs-resize-btn {
  padding: 0 6px;
  height: 18px;
  font-size: 10px;
  border: 1px solid var(--an-border);
  border-radius: 4px;
  background: var(--an-card, var(--an-background));
  color: var(--an-foreground);
  cursor: pointer;
}
.hs-resize-btn-on {
  border-color: var(--an-primary);
  color: var(--an-primary);
}
.hs-parts-layer {
  position: absolute;
  inset: 0;
  z-index: 6;
  pointer-events: none;
}
.hs-part-grip {
  position: absolute;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 14px;
  height: 14px;
  margin-left: -7px;
  margin-top: -7px;
  font-size: 9px;
  line-height: 1;
  letter-spacing: -2px;
  color: var(--an-primary);
  background: var(--an-card, var(--an-background));
  border: 1px solid var(--an-primary);
  border-radius: 3px;
  cursor: grab;
  pointer-events: auto;
  user-select: none;
  touch-action: none;
  opacity: 0.85;
}
.hs-part-grip:hover {
  opacity: 1;
}
.hs-part-grip--moved {
  background: var(--an-primary);
  color: var(--an-card, var(--an-background));
}
.hs-part-grip--selected {
  box-shadow: 0 0 0 1px var(--an-primary);
  opacity: 1;
}
.hs-part-frame {
  position: absolute;
  box-sizing: border-box;
  border: 1px solid var(--an-primary);
  border-radius: 3px;
  pointer-events: none;
}
</style>
