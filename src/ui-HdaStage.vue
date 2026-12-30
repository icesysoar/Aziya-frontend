<!--
  ui-HdaStage.vue — HDA 预览舞台（自由拖拽摆放）。
  顶部 4 停靠槽 + 中间主舞台 + 底部 4 停靠槽；默认只显示舞台与已放入的块，拖拽时停靠槽显形吸附。
  摆放对象是真实应用区块（三合一界面本身），渲染交给宿主插槽 #block，本组件不解释业务内容。
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ControlSlot, PlacedControl } from './core-control-registry.ts'

interface StageBlockLike {
  type: string
  label?: string
  presetId?: string
  widgetValues?: Record<string, unknown>
  blockAppearance?: unknown | null
}

const props = defineProps<{
  blocks: StageBlockLike[]
  placed: PlacedControl[]
  selectedId?: string | null
  /** 舞台缩放（1 = 100%），仅呈现层 */
  scale?: number
  /** 九宫格对齐参考，默认关闭 */
  guide?: boolean
}>()

const emit = defineEmits<{
  (e: 'select', type: string | null): void
  (e: 'reorder', movedId: string, targetId: string): void
  (e: 'move', id: string, toSlot: 'top' | 'stage' | 'bottom'): void
  (e: 'resize', id: string, span: 1 | 2 | 4): void
}>()

const SLOTS: ControlSlot[] = ['top', 'stage', 'bottom']
const DOCK_CAPACITY = 4
const STAGE_CAPACITY = 4

const hoverSlot = ref<ControlSlot | null>(null)
const dragActive = ref(false)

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
</script>

<template>
  <div
    class="hs-stage"
    :class="{ 'is-dragging': dragActive }"
    data-hs-stage
    :data-hs-dragging="dragActive ? 'true' : 'false'"
    :style="props.scale && props.scale !== 1 ? { zoom: String(props.scale) } : undefined"
    @dragover="onStageDragOver"
    @dragleave="onStageDragLeave"
    @drop="onZoneDrop($event, 'stage')"
  >
    <div v-if="props.guide" class="hs-guide" data-hs-guide aria-hidden="true">
      <span v-for="i in 9" :key="i"></span>
    </div>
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
              title="拖动调整位置"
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
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  pointer-events: none;
}
.hs-guide span {
  border: 1px dashed var(--an-primary);
  opacity: 0.45;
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
</style>
