<!--
  core-control-stage.vue — 预览舞台 + 拖拽吸附区。
  三区（top / stage / bottom）渲染已放置控件；停靠槽默认半透明，dragover 高亮。
  行为全部经 emit 交给上层（move / reorder / resize / select），本组件不直接改数据。
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { getControlType } from './core-control-registry.ts'
import type { ControlSlot, PlacedControl, SlotTemplate } from './core-control-registry.ts'

const props = defineProps<{
  placed: PlacedControl[]
  template: SlotTemplate
  selectedId?: string | null
  /** 舞台缩放（1 = 100%），仅呈现层 */
  scale?: number
  /** 九宫格对齐参考，默认关闭 */
  guide?: boolean
  /** 已套用样式名（拖入预设/模板后由宿主回填，仅呈现） */
  styleLabel?: string
}>()

const emit = defineEmits<{
  (e: 'select', id: string | null): void
  (e: 'reorder', movedId: string, targetId: string): void
  (e: 'move', id: string, toSlot: 'top' | 'stage' | 'bottom'): void
  (e: 'resize', id: string, span: 1 | 2 | 4): void
  (e: 'add', typeId: string, toSlot: ControlSlot): void
  (e: 'add-style', payload: { kind: 'preset' | 'template'; value: string }): void
}>()

const SLOTS: ControlSlot[] = ['top', 'stage', 'bottom']

/** dragover 高亮：记录当前悬停的 slot。 */
const hoverSlot = ref<ControlSlot | null>(null)
/** 拖动中：停靠槽显形 + 显示空位吸附提示；静止时停靠槽隐藏。 */
const dragActive = ref(false)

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
function onStageDropEnd(): void {
  dragActive.value = false
  hoverSlot.value = null
}

interface RenderItem {
  placed: PlacedControl
  label: string
  known: boolean
  /** 复合控件子项数（无 propDescriptors 或为空时 0） */
  compositeCount: number
  composite: boolean
}

const bySlot = computed<Record<ControlSlot, RenderItem[]>>(() => {
  const buckets: Record<ControlSlot, RenderItem[]> = { top: [], stage: [], bottom: [] }
  const list = Array.isArray(props.placed) ? props.placed : []
  for (const item of list) {
    if (!item || SLOTS.indexOf(item.slot) < 0) continue
    const def = getControlType(item.typeId)
    const descriptors = def?.propDescriptors ?? []
    buckets[item.slot].push({
      placed: item,
      label: def ? def.label : item.typeId,
      known: def !== null,
      composite: def?.composite === true,
      compositeCount: descriptors.length,
    })
  }
  for (const slot of SLOTS) {
    buckets[slot].sort((a, b) => a.placed.order - b.placed.order)
  }
  return buckets
})

/** 区容量：top/bottom 用 template 声明数（至少 1 才渲染成落点区），stage 只在 template.stage 时启用。 */
function zoneCapacity(slot: ControlSlot): number {
  if (slot === 'stage') return props.template?.stage ? 4 : 0
  const n = props.template?.[slot]
  return typeof n === 'number' && n > 0 ? n : 0
}

/** 拖动时才显形的停靠槽空位提示（默认 4 格，扩容后按 template 数）。 */
function ghostCount(slot: ControlSlot): number {
  if (!dragActive.value || slot === 'stage') return 0
  return Math.max(0, zoneCapacity(slot) - bySlot.value[slot].length)
}

/** 停靠槽静止且为空时隐藏，只留舞台；有控件或拖动中显形。 */
function isDockHidden(slot: ControlSlot): boolean {
  return slot !== 'stage' && !dragActive.value && bySlot.value[slot].length === 0
}

function spanCols(span: number): number {
  // 4 格制：span 1/2/4 → 宽 25%/50%/100%
  if (span === 4) return 100
  if (span === 2) return 50
  return 25
}

/** 子项列表摘要：数组 props（如菜单子项）显示条目数与前几项文案，改子项后卡片即时反映。 */
function itemsSummary(value: unknown): string {
  if (!Array.isArray(value)) return ''
  const labels: string[] = []
  for (const it of value) {
    if (it && typeof it === 'object' && typeof (it as { label?: unknown }).label === 'string') {
      const label = (it as { label: string }).label.trim()
      if (label) labels.push(label)
    } else if (typeof it === 'string' && it.trim()) {
      labels.push(it.trim())
    }
  }
  if (!labels.length) return ''
  const head = labels.slice(0, 3).join('、')
  return `${labels.length} 项：${labels.length > 3 ? `${head}…` : head}`
}

function propsSummary(item: { placed: PlacedControl }): string {
  const props = item.placed.props ?? {}
  // 标量 props 摘要（最多 2 个，保持既有 "key: value" 形态）；数组 props 另出子项摘要
  const scalars: string[] = []
  const lists: string[] = []
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'string' || typeof value === 'number') {
      if (scalars.length < 2) scalars.push(`${key}: ${String(value)}`)
    } else if (Array.isArray(value)) {
      const summary = itemsSummary(value)
      if (summary) lists.push(summary)
    }
  }
  return [...scalars, ...lists].join(' · ')
}

function onDragStart(event: DragEvent, id: string): void {
  if (event.dataTransfer) {
    event.dataTransfer.setData('application/x-control-instance', id)
    event.dataTransfer.effectAllowed = 'move'
  }
}

function onZoneDragOver(event: DragEvent, slot: ControlSlot): void {
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  hoverSlot.value = slot
}

function onZoneDragLeave(slot: ControlSlot): void {
  if (hoverSlot.value === slot) hoverSlot.value = null
}

function onZoneDrop(event: DragEvent, slot: ControlSlot): void {
  event.preventDefault()
  hoverSlot.value = null
  dragActive.value = false
  const id = event.dataTransfer?.getData('application/x-control-instance')
  if (id) {
    emit('move', id, slot)
    return
  }
  const typeId = event.dataTransfer?.getData('application/x-control-type')
  if (typeId) {
    emit('add', typeId, slot)
    return
  }
  // 样式块落舞台：外观预设 / 模板作为样式载荷拖入（载荷是宿主约定的不透明串，舞台不解释）
  const preset = event.dataTransfer?.getData('application/x-style-preset')
  if (preset) {
    emit('add-style', { kind: 'preset', value: preset })
    return
  }
  const template = event.dataTransfer?.getData('application/x-style-template')
  if (template) emit('add-style', { kind: 'template', value: template })
}

function onItemDragOver(event: DragEvent): void {
  event.preventDefault()
  event.stopPropagation()
}

function onItemDrop(event: DragEvent, targetId: string): void {
  event.preventDefault()
  event.stopPropagation()
  hoverSlot.value = null
  const id = event.dataTransfer?.getData('application/x-control-instance')
  if (id && id !== targetId) emit('reorder', id, targetId)
}
</script>

<template>
  <div
    class="cs-stage"
    :class="{ 'is-dragging': dragActive }"
    data-cs-stage
    :data-cs-dragging="dragActive ? 'true' : 'false'"
    :style="props.scale && props.scale !== 1 ? { zoom: String(props.scale) } : undefined"
    @dragover="onStageDragOver"
    @dragleave="onStageDragLeave"
    @drop="onStageDropEnd"
  >
    <div v-if="props.guide" class="cs-guide" data-cs-guide aria-hidden="true">
      <span v-for="i in 9" :key="i"></span>
    </div>
    <span v-if="props.styleLabel" class="cs-style-chip" data-cs-style-active>{{ props.styleLabel }}</span>
    <section
      v-for="slot in SLOTS"
      :key="slot"
      class="cs-zone"
      :class="{
        'cs-zone-active': hoverSlot === slot,
        'cs-zone-off': zoneCapacity(slot) === 0,
        'cs-zone-dock-hidden': isDockHidden(slot),
      }"
      :data-cs-zone="slot"
      :data-cs-zone-hidden="isDockHidden(slot) ? 'true' : 'false'"
      :draggable="false"
      @dragover="zoneCapacity(slot) > 0 && onZoneDragOver($event, slot)"
      @dragleave="onZoneDragLeave(slot)"
      @drop="zoneCapacity(slot) > 0 && onZoneDrop($event, slot)"
    >
      <span class="cs-zone-label">{{ slot }}</span>
      <div class="cs-zone-grid">
        <span
          v-for="i in ghostCount(slot)"
          :key="`ghost-${slot}-${i}`"
          class="cs-slot-ghost"
          :data-cs-slot-ghost="`${slot}-${i}`"
        ></span>
        <div
          v-for="item in bySlot[slot]"
          :key="item.placed.id"
          class="cs-item"
          :class="{ 'cs-item-selected': props.selectedId === item.placed.id, 'cs-item-unknown': !item.known }"
          :data-cs-item="item.placed.id"
          :data-cs-span="String(item.placed.span)"
          :draggable="true"
          :style="{ width: spanCols(item.placed.span) + '%' }"
          @click="emit('select', item.placed.id)"
          @dragstart="onDragStart($event, item.placed.id)"
          @dragover="onItemDragOver($event)"
          @drop="onItemDrop($event, item.placed.id)"
        >
          <template v-if="item.known">
            <span class="cs-item-label">{{ item.label }}</span>
            <span v-if="propsSummary(item)" class="cs-item-props">{{ propsSummary(item) }}</span>
            <span v-if="item.composite" class="cs-item-badge" data-cs-badge>{{ item.compositeCount }}</span>
          </template>
          <template v-else>
            <span class="cs-item-unknown-text">{{ item.label }}</span>
          </template>
          <div v-if="props.selectedId === item.placed.id" class="cs-resize-bar">
            <button
              v-for="span in ([1, 2, 4] as const)"
              :key="span"
              class="cs-resize-btn"
              :class="{ 'cs-resize-btn-on': item.placed.span === span }"
              :data-cs-resize="String(span)"
              type="button"
              @click.stop="emit('resize', item.placed.id, span)"
            >{{ span }}</button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.cs-stage {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}
.cs-zone {
  position: relative;
  min-height: 56px;
  padding: 6px;
  border: 1px dashed var(--border, rgba(128, 128, 128, 0.4));
  border-radius: 8px;
  /* 停靠槽默认半透明隐藏 */
  opacity: 0.45;
  transition: opacity 120ms ease, border-color 120ms ease;
}
.cs-zone-active {
  opacity: 1;
  border-color: var(--primary, #4f7cff);
  background: color-mix(in srgb, var(--primary, #4f7cff) 8%, transparent);
}
.cs-zone-off {
  display: none;
}
.cs-style-chip {
  align-self: flex-start;
  padding: 2px 8px;
  border: 1px solid var(--primary, #4f7cff);
  border-radius: 4px;
  color: var(--primary, #4f7cff);
  font-size: 11px;
  line-height: 16px;
}
.cs-zone-dock-hidden {
  display: none;
}
.cs-stage {
  position: relative;
}
.cs-guide {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  grid-template-rows: repeat(3, 1fr);
  pointer-events: none;
}
.cs-guide span {
  border: 1px dashed color-mix(in srgb, var(--primary, #4f7cff) 45%, transparent);
}
.cs-slot-ghost {
  flex: 0 0 25%;
  min-height: 40px;
  border: 1px dashed color-mix(in srgb, var(--primary, #4f7cff) 55%, transparent);
  border-radius: 6px;
  box-sizing: border-box;
}
.cs-zone-label {
  position: absolute;
  top: -8px;
  left: 8px;
  padding: 0 4px;
  font-size: 10px;
  color: var(--muted-foreground, #888);
  background: var(--card, #fff);
}
.cs-zone-grid {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 6px;
}
.cs-item {
  position: relative;
  box-sizing: border-box;
  min-height: 40px;
  padding: 6px 8px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  border-radius: 6px;
  cursor: pointer;
  user-select: none;
}
.cs-item-selected {
  border-color: var(--primary, #4f7cff);
  box-shadow: 0 0 0 1px var(--primary, #4f7cff);
}
.cs-item-unknown {
  background: repeating-linear-gradient(
    45deg,
    rgba(128, 128, 128, 0.12),
    rgba(128, 128, 128, 0.12) 6px,
    rgba(128, 128, 128, 0.04) 6px,
    rgba(128, 128, 128, 0.04) 12px
  );
  color: var(--muted-foreground, #888);
}
.cs-item-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
}
.cs-item-props {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--muted-foreground, #888);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cs-item-unknown-text {
  font-size: 11px;
  font-family: var(--font-mono, monospace);
}
.cs-item-badge {
  position: absolute;
  top: -6px;
  right: -6px;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 8px;
  font-size: 10px;
  line-height: 16px;
  text-align: center;
  color: var(--foreground, #fff);
  background: var(--primary, #4f7cff);
}
.cs-resize-bar {
  position: absolute;
  bottom: -22px;
  left: 0;
  display: flex;
  gap: 2px;
  z-index: 1;
}
.cs-resize-btn {
  padding: 0 6px;
  height: 18px;
  font-size: 10px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.4));
  border-radius: 4px;
  background: var(--card, #fff);
  color: var(--foreground, inherit);
  cursor: pointer;
}
.cs-resize-btn-on {
  border-color: var(--primary, #4f7cff);
  color: var(--primary, #4f7cff);
}
</style>