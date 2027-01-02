<!--
  ui-HdaStage.vue — HDA 预览舞台（区块 + 零件两级自由拖拽）。
  - 区块级：顶部 4 停靠槽 + 中间主舞台 + 底部 4 停靠槽；整块拖动换槽/调序，1·2·4 改宽。
  - 零件级：直接按住真实区块里的任意元素（按钮/文字/输入框…，带 data-az-el 标记）拖动，
    悬停/选中显示描边与名称标签；偏移经 part-live 实时回写、part-move 落盘。
  - 九宫格：可配列/行/间距/边距；拖动时按网格线吸附并显示参考线。
  - 排块：吸附粒度 = 原子零件（data-az-el 叶子，容器不进零件清单）；零件中心进目标格容差圈才吸；
    松手落格 = 位置吸格左上 + 框体 width/height 铺满格子（内容不缩放，磁贴式）。
  摆放对象是真实应用区块（三合一界面本身），渲染交给宿主插槽 #block，本组件不解释业务内容。
-->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'
import { DEFAULT_STAGE_GRID, cellAtPoint, gridCellsOf, normalizeStageGrid, snapRectDelta, snapRectToCell, type StageGrid } from './hda-stage-grid.ts'
import { placePartCellsIn } from './core-part-grid-cell.ts'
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
  (e: 'part-live', block: string, part: string, x: number, y: number): void
  (e: 'part-move', block: string, part: string, x: number, y: number, cell?: { col: number; row: number } | null): void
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
/** 排块预览：零件拖动中高亮的目标格（松手落进这一格） */
const dropCell = ref<{ x: number; y: number; w: number; h: number } | null>(null)
const gridStyle = computed(() => {
  const g = activeGrid.value
  return { '--hs-grid-cols': String(g.cols), '--hs-grid-rows': String(g.rows) }
})

// ─── 零件：直接操作（悬停描边 + 按住元素本身拖） ──────────────────────────
interface PartOutline {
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

const partOutlines = ref<PartOutline[]>([])
const hoveredPart = ref<string | null>(null)
const partDragging = ref(false)
/** 每个区块里同标记元素的真实 DOM（用于落偏移与拖拽） */
const partEls = new Map<string, HTMLElement[]>()
let rafId = 0
let resizeObs: ResizeObserver | null = null

function stageRectOf(): DOMRect | null {
  return stageEl.value ? stageEl.value.getBoundingClientRect() : null
}

function cssEscape(value: string): string {
  const css = typeof CSS !== 'undefined' ? (CSS as unknown as { escape?: (v: string) => string }) : undefined
  if (css && typeof css.escape === 'function') return css.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

function applyPartOffsets(): void {
  const root = stageEl.value
  if (!root) return
  // 落格零件按逻辑格坐标在本舞台内独立定位（与真实面板同模型、不同宽度也能对齐同一格）
  if (props.parts && Object.values(props.parts).some((p) => p && p.cell)) {
    placePartCellsIn(root, props.parts, activeGrid.value)
  }
  for (const [key, els] of partEls.entries()) {
    const off = props.parts?.[key]
    if (off?.cell) continue
    for (const el of els) {
      // 落定动画中的元素跳过回写，避免被旧 props 拉回（防回弹）
      const tr = el.style.transition
      if (tr && tr !== 'none') continue
      // 清除历史落格框体（逻辑格坐标才是唯一尺寸真相，舞台像素不跨容器套用）
      if (el.dataset.hsCellPlaced !== undefined) {
        delete el.dataset.hsCellPlaced
        el.style.width = ''
        el.style.height = ''
        el.style.maxWidth = ''
        el.style.overflow = ''
      }
      el.style.translate = off && (off.x || off.y) ? `${off.x}px ${off.y}px` : ''
    }
  }
}

function measureParts(): void {
  const root = stageEl.value
  if (!root) return
  const scale = props.scale || 1
  const base = root.getBoundingClientRect()
  stageSize.value = { w: root.clientWidth, h: root.clientHeight }
  const nextOutlines: PartOutline[] = []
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
        nextOutlines.push({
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
  partOutlines.value = nextOutlines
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

// 当前悬停/选中的描边（只画这两块，不再给每个零件叠一枚小抓手）
const visibleOutlines = computed(() => partOutlines.value.filter((h) => h.key === hoveredPart.value || h.key === props.selectedPart))

function resolvePartFromEvent(event: Event): { key: string; block: string; part: string; els: HTMLElement[] } | null {
  const target = event.target as HTMLElement | null
  const el = target && typeof target.closest === 'function' ? target.closest('[data-az-el]') as HTMLElement | null : null
  if (!el) return null
  const itemEl = el.closest('[data-hs-item]') as HTMLElement | null
  if (!itemEl) return null
  const block = itemEl.getAttribute('data-hs-item') || ''
  const part = el.getAttribute('data-az-el') || ''
  const key = partKey(block, part)
  const els = partEls.get(key)
  if (!block || !part || !els || !els.length) return null
  return { key, block, part, els }
}

function onStageHover(event: PointerEvent): void {
  if (partDrag) return
  const hit = resolvePartFromEvent(event)
  hoveredPart.value = hit ? hit.key : null
}

function onStagePointerLeave(): void {
  if (!partDrag) hoveredPart.value = null
}

// ─── 零件拖拽（指针事件，实时改元素偏移并同步真实界面，松手吸附并写回） ────
/** 参考线提示阈值：大于落定吸附阈值；拖动中只提示不吸附。 */
const PART_SNAP_HINT_PX = 16
/** 松手落定动画时长（ms），与写入的 transition 保持一致。 */
const PART_SETTLE_MS = 140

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
  lastLiveX: number
  lastLiveY: number
}
let partDrag: PartDragState | null = null

function onStagePointerDown(event: PointerEvent): void {
  if (event.button !== undefined && event.button !== 0) return
  const root = stageEl.value
  if (!root) return
  const hit = resolvePartFromEvent(event)
  if (!hit) return
  // 零件拖拽接管此按下：不让预览里的按钮/输入框抢事件
  event.preventDefault()
  event.stopPropagation()
  const scale = props.scale || 1
  const base = root.getBoundingClientRect()
  const off = props.parts?.[hit.key]
  const first = hit.els[0]
  const saved = hit.els.map((el) => ({
    translate: el.style.translate,
    width: el.style.width,
    height: el.style.height,
    maxWidth: el.style.maxWidth,
    overflow: el.style.overflow,
  }))
  let baseX = off?.x ?? 0
  let baseY = off?.y ?? 0
  let naturalX: number
  let naturalY: number
  let naturalW: number
  let naturalH: number
  if (off?.cell) {
    // 已落格零件：同一 tick 内临时还原静态样式量「原始布局位」，再恢复落格样式（无视觉闪烁）
    for (const el of hit.els) {
      el.style.translate = ''
      el.style.width = ''
      el.style.height = ''
      el.style.maxWidth = ''
      el.style.overflow = ''
    }
    const nr = first.getBoundingClientRect()
    naturalX = (nr.left - base.left) / scale
    naturalY = (nr.top - base.top) / scale
    naturalW = nr.width / scale
    naturalH = nr.height / scale
    for (let i = 0; i < hit.els.length; i++) {
      const el = hit.els[i]
      const s = saved[i]
      el.style.translate = s.translate
      el.style.width = s.width
      el.style.height = s.height
      el.style.maxWidth = s.maxWidth
      el.style.overflow = s.overflow
    }
    const tr = (saved[0].translate || '').match(/^(-?[\d.]+)px[,\s]+(-?[\d.]+)px/)
    baseX = tr ? parseFloat(tr[1]) : 0
    baseY = tr ? parseFloat(tr[2]) : 0
  } else {
    const r = first.getBoundingClientRect()
    naturalX = (r.left - base.left) / scale - baseX
    naturalY = (r.top - base.top) / scale - baseY
    naturalW = r.width / scale
    naturalH = r.height / scale
  }
  hoveredPart.value = hit.key
  // 清掉上一次落定动画，保证本次拖动 1:1 跟手
  for (const el of hit.els) el.style.transition = 'none'
  partDragging.value = true
  partDrag = {
    key: hit.key,
    block: hit.block,
    part: hit.part,
    els: hit.els,
    pointerId: event.pointerId ?? 0,
    startX: event.clientX,
    startY: event.clientY,
    baseX,
    baseY,
    natural: { x: naturalX, y: naturalY, w: naturalW, h: naturalH },
    moved: false,
    nextX: baseX,
    nextY: baseY,
    lastLiveX: baseX,
    lastLiveY: baseY,
  }
  emit('part-select', { block: hit.block, part: hit.part })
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
  // 拖动中 1:1 跟手：吸附只用来画参考线提示，不改元素位置（消除吸住-弹回抖动）
  const hint = snapRectDelta(d.natural, rawX, rawY, stageSize.value.w, stageSize.value.h, activeGrid.value, { threshold: PART_SNAP_HINT_PX })
  d.nextX = rawX
  d.nextY = rawY
  snapLines.value = { x: hint.lineX, y: hint.lineY }
  // 排块预览：指针所在的目标格高亮占位（松手零件落进这一格）；吸附关闭时不亮格
  if (activeGrid.value.snap) {
    const cell = cellAtPoint(d.natural.x + rawX + d.natural.w / 2, d.natural.y + rawY + d.natural.h / 2, stageSize.value.w, stageSize.value.h, activeGrid.value)
    dropCell.value = cell ? { x: cell.x, y: cell.y, w: cell.w, h: cell.h } : null
  }
  for (const el of d.els) {
    el.style.translate = rawX || rawY ? `${rawX}px ${rawY}px` : ''
  }
  // 描边跟着元素走
  const h = partOutlines.value.find((x) => x.key === d.key)
  if (h) {
    h.left = d.natural.x + d.nextX
    h.top = d.natural.y + d.nextY
  }
  // 实时联调：真实界面/其他面板同吃这一份偏移（只在实际变化时发）
  if (d.moved && (d.nextX !== d.lastLiveX || d.nextY !== d.lastLiveY)) {
    d.lastLiveX = d.nextX
    d.lastLiveY = d.nextY
    emit('part-live', d.block, d.part, d.nextX, d.nextY)
  }
}

function onPartPointerUp(): void {
  const d = partDrag
  partDrag = null
  partDragging.value = false
  snapLines.value = { x: null, y: null }
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onPartPointerMove)
    window.removeEventListener('pointerup', onPartPointerUp)
    window.removeEventListener('pointercancel', onPartPointerUp)
  }
  if (!d) return
  dropCell.value = null
  if (d.moved) {
    // 排块落定：零件中心容差圈内的格子才是目标格——位置吸到格左上；框体铺满该格（width/height），内容不缩放
    const root = stageEl.value
    const scale = props.scale || 1
    const snapped = snapRectToCell(d.natural, d.nextX, d.nextY, stageSize.value.w, stageSize.value.h, activeGrid.value)
    let tw: number | undefined
    let th: number | undefined
    if (snapped.cell) {
      tw = Math.round(snapped.cell.w)
      th = Math.round(snapped.cell.h)
    }
    // 先定框体尺寸，再量静态位置：改宽高会挪动 flex/右对齐元素的自然位，translate 必须按新尺寸重算才能精确贴格左上
    for (const el of d.els) {
      // 先撤掉拖动中的 translate，量到的才是「新尺寸下的静态位」
      el.style.translate = ''
      if (tw !== undefined && th !== undefined) {
        el.style.width = `${tw}px`
        el.style.height = `${th}px`
        el.style.maxWidth = 'none'
        el.style.overflow = 'hidden'
      } else {
        el.style.width = ''
        el.style.height = ''
        el.style.maxWidth = ''
        el.style.overflow = ''
      }
    }
    let moveX = snapped.x
    let moveY = snapped.y
    if (snapped.cell && root) {
      const base = root.getBoundingClientRect()
      const r0 = d.els[0].getBoundingClientRect()
      moveX = snapped.cell.x - (r0.left - base.left) / scale
      moveY = snapped.cell.y - (r0.top - base.top) / scale
    }
    for (const el of d.els) {
      el.style.transition = `translate ${PART_SETTLE_MS}ms cubic-bezier(0.2, 0, 0, 1)`
      el.style.translate = moveX || moveY ? `${moveX}px ${moveY}px` : ''
    }
    const h = partOutlines.value.find((x) => x.key === d.key)
    if (h) {
      h.left = d.natural.x + moveX
      h.top = d.natural.y + moveY
    }
    // 落盘只写逻辑格坐标：真实面板按自身宽度铺同一格，不套用舞台像素
    for (const el of d.els) {
      if (snapped.cell) el.dataset.hsCellPlaced = `${snapped.cell.col},${snapped.cell.row}`
      else delete el.dataset.hsCellPlaced
    }
    emit('part-move', d.block, d.part, moveX, moveY, snapped.cell ? { col: snapped.cell.col, row: snapped.cell.row } : null)
    // 落定结束后清过渡并重新测量
    window.setTimeout(() => {
      for (const el of d.els) el.style.transition = ''
      scheduleMeasure()
    }, PART_SETTLE_MS + 40)
    return
  }
  scheduleMeasure()
}

function onItemClick(event: MouseEvent, type: string): void {
  // 点在零件上的点击由指针拖拽接管，不再当成选区块
  const target = event.target as HTMLElement | null
  if (target && typeof target.closest === 'function' && target.closest('[data-az-el]')) return
  emit('select', type)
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
    if (partDrag) return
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
    :class="{ 'is-dragging': dragActive, 'hs-stage--grid': props.guide, 'is-part-dragging': partDragging }"
    data-hs-stage
    :data-hs-dragging="dragActive ? 'true' : 'false'"
    :data-hs-grid="props.guide ? `${activeGrid.cols}x${activeGrid.rows}` : 'off'"
    :data-hs-grid-config="JSON.stringify(activeGrid)"
    :style="[props.scale && props.scale !== 1 ? { zoom: String(props.scale) } : undefined, gridStyle]"
    @dragover="onStageDragOver"
    @dragleave="onStageDragLeave"
    @drop="onZoneDrop($event, 'stage')"
    @scroll.capture="scheduleMeasure"
    @pointerdown.capture="onStagePointerDown"
    @pointermove="onStageHover"
    @pointerleave="onStagePointerLeave"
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
    <!-- 排块占位：拖动中零件将落进的目标格 -->
    <div
      v-if="dropCell"
      class="hs-drop-cell"
      data-hs-drop-cell
      :style="{ left: dropCell.x + 'px', top: dropCell.y + 'px', width: dropCell.w + 'px', height: dropCell.h + 'px' }"
    ></div>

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
          @click="onItemClick($event, item.placed.typeId)"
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

    <!-- 零件描边层：只给悬停/选中的那一件画框 + 名称标签 -->
    <div class="hs-parts-layer" data-hs-parts-layer aria-hidden="true">
      <div
        v-for="h in visibleOutlines"
        :key="h.key"
        class="hs-part-outline"
        :class="{
          'hs-part-outline--selected': props.selectedPart === h.key,
          'hs-part-outline--moved': h.moved,
        }"
        :data-hs-part-outline="h.key"
        :data-hs-part="h.part"
        :data-hs-part-block="h.block"
        :style="{ left: h.left + 'px', top: h.top + 'px', width: h.width + 'px', height: h.height + 'px' }"
      ><span class="hs-part-tag">{{ h.label }}</span></div>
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
.hs-drop-cell {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  box-sizing: border-box;
  border: 2px solid var(--an-primary);
  background: var(--an-primary-tint);
  border-radius: 6px;
  opacity: 0.75;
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
/* 预览里的每个零件本身就是拖动对象：抓手换成鼠标手势，不让预览控件抢走指针 */
.hs-item-body :deep([data-az-el]) {
  cursor: grab;
  user-select: none;
}
.hs-stage.is-part-dragging .hs-item-body :deep([data-az-el]) {
  cursor: grabbing;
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
.hs-part-outline {
  position: absolute;
  box-sizing: border-box;
  border: 1px dashed var(--an-primary);
  border-radius: 4px;
  pointer-events: none;
}
.hs-part-outline--selected {
  border-style: solid;
  box-shadow: 0 0 0 1px var(--an-primary-tint);
}
.hs-part-tag {
  position: absolute;
  left: -1px;
  bottom: 100%;
  margin-bottom: 2px;
  padding: 1px 5px;
  font-size: 10px;
  line-height: 1.4;
  white-space: nowrap;
  color: var(--an-primary-foreground, var(--an-card, var(--an-background)));
  background: var(--an-primary);
  border-radius: 3px;
}
</style>
