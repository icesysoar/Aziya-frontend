<!--
  ComposerSlotGrid.vue — 输入栏固定槽位网格（6 列）
  ============================================================================
  契约复用 node-packages/h6-canonical-nodes/block-appearance.mjs：
  - COMPOSER_SLOT_IDS / COMPOSER_CONTROL_IDS 为唯一白名单，不另写一套
  - props.layout 可传原始或已归一化布局，内部一律过 normalizeComposerLayout
  - 变更 emit('update:modelValue', normalized | null) 并同步 emit('change', normalized | null)
  - 空格可落格 / 清空 / 放回未分配区；palette 拖到已占槽 = 替换（旧控件回未分配区）；
    槽到槽 = 目标空则移动、目标已占则交换；非法/重复控件拒绝且不 emit
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  COMPOSER_CONTROL_IDS,
  COMPOSER_SLOT_IDS,
  normalizeComposerLayout,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

interface ComposerSlot {
  id: string
  control?: string
}

interface ComposerLayout {
  slots: ComposerSlot[]
}

interface ControlInput {
  id: string
  label?: string
}

interface ControlDef {
  id: string
  label: string
}

interface DragPayload {
  control: string
  fromSlot: string | null
}

const props = defineProps<{
  /** 输入栏槽位布局：原始或已归一化均可，内部走 normalizeComposerLayout 清洗 */
  layout?: unknown
  /** palette 控件列表（字符串 id 或 { id, label }），仅白名单控件生效；缺省为全部白名单 */
  controls?: Array<string | ControlInput>
  /** 控件显示标签覆盖表（key 为控件 id） */
  labels?: Record<string, string>
  /** 网格标题 */
  title?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: ComposerLayout | null): void
  (e: 'change', value: ComposerLayout | null): void
}>()

const CONTROL_LABELS: Record<string, string> = {
  plus: '更多（+）',
  autoApprove: '自动审批',
  agent: 'Agent',
  model: '模型',
  microphone: '语音',
  send: '发送',
}

function isControlId(value: unknown): value is string {
  return typeof value === 'string' && (COMPOSER_CONTROL_IDS as readonly string[]).includes(value)
}

function isSlotId(value: unknown): value is string {
  return typeof value === 'string' && (COMPOSER_SLOT_IDS as readonly string[]).includes(value)
}

function emptyGrid(): ComposerSlot[] {
  return COMPOSER_SLOT_IDS.map((id) => ({ id }) as ComposerSlot)
}

function cloneGrid(grid: ComposerSlot[]): ComposerSlot[] {
  return grid.map((slot) => (slot.control ? { id: slot.id, control: slot.control } : { id: slot.id }))
}

function gridFromLayout(raw: unknown): ComposerSlot[] {
  const normalized = normalizeComposerLayout(raw)
  if (!normalized) return emptyGrid()
  return normalized.slots.map((slot: ComposerSlot) => (
    slot.control ? { id: slot.id, control: slot.control } : { id: slot.id }
  ))
}

const slots = ref<ComposerSlot[]>(gridFromLayout(props.layout))
let lastEmitted = JSON.stringify(normalizeComposerLayout(props.layout))

watch(
  () => props.layout,
  (next) => {
    const norm = normalizeComposerLayout(next)
    const snap = JSON.stringify(norm)
    // 自己刚上抛的回声不覆盖本地状态（与 BlockAppearanceEditor 同款口径）
    if (snap === lastEmitted) return
    lastEmitted = snap
    slots.value = gridFromLayout(next)
  },
  { deep: true },
)

const titleText = computed(() => (typeof props.title === 'string' && props.title.trim()) || '输入栏槽位')
const slotCount = computed(() => slots.value.length)

const controlDefs = computed<ControlDef[]>(() => {
  const labelOverrides = props.labels && typeof props.labels === 'object' ? props.labels : {}
  const source = Array.isArray(props.controls) ? props.controls : []
  const byId = new Map<string, ControlDef>()
  for (const entry of source) {
    if (typeof entry === 'string') {
      if (!isControlId(entry)) continue
      if (!byId.has(entry)) {
        byId.set(entry, {
          id: entry,
          label: labelOverrides[entry] || CONTROL_LABELS[entry] || entry,
        })
      }
    } else if (entry && typeof entry === 'object') {
      const id = (entry as ControlInput).id
      if (!isControlId(id)) continue
      const rawLabel = labelOverrides[id] || (entry as ControlInput).label || CONTROL_LABELS[id] || id
      byId.set(id, { id, label: String(rawLabel) })
    }
  }
  if (!byId.size) {
    for (const id of COMPOSER_CONTROL_IDS as readonly string[]) {
      byId.set(id, { id, label: labelOverrides[id] || CONTROL_LABELS[id] || id })
    }
  }
  return (COMPOSER_CONTROL_IDS as readonly string[])
    .map((id) => byId.get(id))
    .filter((def): def is ControlDef => !!def)
})

const controlLabelMap = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const def of controlDefs.value) map[def.id] = def.label
  return map
})

const assignedControls = computed<Set<string>>(() => {
  const set = new Set<string>()
  for (const slot of slots.value) {
    if (slot.control) set.add(slot.control)
  }
  return set
})

const unassignedControls = computed<ControlDef[]>(() =>
  controlDefs.value.filter((def) => !assignedControls.value.has(def.id)),
)

function controlLabel(id: string): string {
  return controlLabelMap.value[id] || CONTROL_LABELS[id] || id
}

function slotControlLabel(slot: ComposerSlot): string {
  return slot.control ? controlLabel(slot.control) : ''
}

/* ── 拖拽状态与落格语义 ───────────────────────────────────── */
const dragging = ref<DragPayload | null>(null)
const dragOverSlot = ref<string | null>(null)
const feedback = ref('')

function clearFeedback() {
  feedback.value = ''
}

function reject(message: string) {
  feedback.value = message
  dragOverSlot.value = null
}

function setDragData(e: DragEvent, control: string, fromSlot: string | null) {
  const dt = e?.dataTransfer
  if (!dt) return
  try {
    dt.effectAllowed = 'move'
  } catch { /* 只读实现忽略 */ }
  try {
    dt.setData('application/x-composer-control', control)
    dt.setData('text/plain', control)
    if (fromSlot) dt.setData('application/x-composer-slot', fromSlot)
  } catch { /* 受限环境忽略，落格时回退内部拖拽态 */ }
}

function onControlDragStart(control: string, e: DragEvent) {
  if (!isControlId(control)) return
  clearFeedback()
  dragging.value = { control, fromSlot: null }
  setDragData(e, control, null)
}

function onSlotControlDragStart(slotId: string, e: DragEvent) {
  const slot = slots.value.find((s) => s.id === slotId)
  const control = slot && slot.control
  if (!isControlId(control)) return
  clearFeedback()
  dragging.value = { control, fromSlot: slotId }
  setDragData(e, control, slotId)
}

function onDragEnd() {
  dragging.value = null
  dragOverSlot.value = null
}

function onSlotDragOver(slotId: string) {
  dragOverSlot.value = slotId
}

function onSlotDragLeave(slotId: string) {
  if (dragOverSlot.value === slotId) dragOverSlot.value = null
}

function resolveDrop(e: DragEvent): DragPayload | null {
  let control = ''
  let fromSlot: string | null = null
  let hasTransfer = false
  const dt = e?.dataTransfer
  if (dt) {
    try {
      control = String(
        dt.getData('application/x-composer-control')
        || dt.getData('text/plain')
        || '',
      ).trim()
      if (control) hasTransfer = true
      const rawSlot = String(dt.getData('application/x-composer-slot') || '').trim()
      if (rawSlot && isSlotId(rawSlot)) fromSlot = rawSlot
    } catch { /* 受限环境回退内部拖拽态 */ }
  }
  if (!hasTransfer && dragging.value) {
    control = dragging.value.control
    fromSlot = dragging.value.fromSlot
  }
  if (!isControlId(control)) return null
  if (fromSlot && !isSlotId(fromSlot)) fromSlot = null
  return { control, fromSlot }
}

function onSlotDrop(slotId: string, e: DragEvent) {
  e.preventDefault()
  dragOverSlot.value = null
  const payload = resolveDrop(e)
  if (!payload) {
    reject('拒绝：非法控件')
    dragging.value = null
    return
  }
  const { control, fromSlot } = payload
  const target = slots.value.find((s) => s.id === slotId)
  if (!target) {
    dragging.value = null
    return
  }
  if (fromSlot === slotId) {
    dragging.value = null
    return
  }

  if (fromSlot) {
    const source = slots.value.find((s) => s.id === fromSlot)
    if (!source || source.control !== control) {
      reject(`拒绝：控件 ${control} 来源槽位无效`)
      dragging.value = null
      return
    }
    if (target.control) {
      // 槽到已占槽：交换两槽控件
      const swapped = target.control
      target.control = control
      source.control = swapped
    } else {
      // 槽到空槽：移动
      target.control = control
      delete source.control
    }
    dragging.value = null
    clearFeedback()
    commit()
    return
  }

  // palette 拖入：同一控件只能出现一次，已在任意槽中则拒绝
  const existing = slots.value.find((s) => s.control === control)
  if (existing) {
    reject(`拒绝：控件 ${control} 已在 ${existing.id} 中，不可重复放置`)
    dragging.value = null
    return
  }
  // 空槽落格；已占槽则替换，旧控件回到未分配区（从槽状态删除即可）
  target.control = control
  dragging.value = null
  clearFeedback()
  commit()
}

function onPaletteDrop(e: DragEvent) {
  e.preventDefault()
  dragOverSlot.value = null
  const payload = resolveDrop(e)
  dragging.value = null
  if (!payload || !payload.fromSlot) return
  const source = slots.value.find((s) => s.id === payload.fromSlot)
  if (!source || source.control !== payload.control) {
    reject(`拒绝：控件 ${payload.control} 来源槽位无效`)
    return
  }
  delete source.control
  clearFeedback()
  commit()
}

function clearSlot(slotId: string) {
  const slot = slots.value.find((s) => s.id === slotId)
  if (!slot || !slot.control) return
  delete slot.control
  clearFeedback()
  commit()
}

function commit() {
  const raw = {
    slots: cloneGrid(slots.value).map((slot) => (
      slot.control ? { id: slot.id, control: slot.control } : { id: slot.id }
    )),
  }
  const normalized = normalizeComposerLayout(raw)
  const payload: ComposerLayout | null = normalized
    ? {
        slots: normalized.slots.map((slot: ComposerSlot) => (
          slot.control ? { id: slot.id, control: slot.control } : { id: slot.id }
        )),
      }
    : null
  lastEmitted = JSON.stringify(payload)
  emit('update:modelValue', payload)
  emit('change', payload)
}
</script>

<template>
  <section
    class="composer-slot-grid"
    data-composer-slot-grid
    :data-composer-slot-count="slotCount"
  >
    <header class="csg-head">
      <span class="csg-title">{{ titleText }}</span>
    </header>

    <div
      class="csg-palette"
      data-composer-slot-palette
      @dragover.prevent
      @drop="onPaletteDrop"
    >
      <span class="csg-palette__label">未分配控件</span>
      <div class="csg-palette__list">
        <button
          v-for="def in unassignedControls"
          :key="def.id"
          type="button"
          class="csg-chip"
          draggable="true"
          :data-composer-control="def.id"
          :data-composer-control-label="def.label"
          @dragstart="onControlDragStart(def.id, $event)"
          @dragend="onDragEnd"
        >{{ def.label }}</button>
        <span
          v-if="!unassignedControls.length"
          class="csg-palette__empty"
          data-composer-slot-palette-empty
        >全部控件已入槽</span>
      </div>
    </div>

    <div class="csg-grid" data-composer-slot-grid-rows>
      <div
        v-for="slot in slots"
        :key="slot.id"
        class="csg-slot"
        :class="{ 'csg-slot--empty': !slot.control, 'csg-slot--over': dragOverSlot === slot.id }"
        :data-composer-slot="slot.id"
        :data-composer-slot-empty="slot.control ? 'false' : 'true'"
        :data-composer-slot-dragover="dragOverSlot === slot.id ? 'true' : 'false'"
        @dragover.prevent="onSlotDragOver(slot.id)"
        @dragleave="onSlotDragLeave(slot.id)"
        @drop="onSlotDrop(slot.id, $event)"
      >
        <span class="csg-slot__id">{{ slot.id }}</span>
        <template v-if="slot.control">
          <span
            class="csg-slot__control"
            draggable="true"
            :data-composer-slot-control="slot.control"
            :data-composer-slot-control-in="slot.id"
            @dragstart="onSlotControlDragStart(slot.id, $event)"
            @dragend="onDragEnd"
          >{{ slotControlLabel(slot) }}</span>
          <button
            type="button"
            class="csg-slot__clear"
            :data-composer-slot-clear="slot.id"
            title="清空槽位"
            aria-label="清空槽位"
            @click="clearSlot(slot.id)"
          >×</button>
        </template>
        <span
          v-else
          class="csg-slot__placeholder"
          :data-composer-slot-empty-marker="slot.id"
        >空槽</span>
      </div>
    </div>

    <div
      v-if="feedback"
      class="csg-feedback"
      data-composer-slot-feedback
      role="status"
    >{{ feedback }}</div>
  </section>
</template>

<style scoped>
.composer-slot-grid {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-2, 8px);
  padding: var(--an-space-2, 8px);
  background: var(--an-card);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md, 8px);
  font: var(--an-font-caption);
  min-width: 0;
  box-sizing: border-box;
}

.csg-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-2, 8px);
  min-width: 0;
}

.csg-title {
  font-weight: 600;
  color: var(--an-card-foreground);
}

.csg-palette {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  background: var(--an-bg-soft);
  border: 1px dashed var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  min-width: 0;
}

.csg-palette__label {
  color: var(--an-muted-foreground);
}

.csg-palette__list {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--an-space-1, 4px);
  min-height: 24px;
}

.csg-palette__empty {
  color: var(--an-muted-foreground);
}

.csg-chip {
  padding: 2px 8px;
  background: var(--an-card);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: grab;
}

.csg-chip:hover {
  background: var(--an-hover);
}

.csg-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: var(--an-space-1, 4px);
  min-width: 0;
}

.csg-slot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-0, 2px);
  min-height: 34px;
  min-width: 0;
  padding: var(--an-space-1, 4px);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
}

.csg-slot--empty {
  border-style: dashed;
}

.csg-slot--over {
  background: var(--an-hover);
  border-color: var(--an-primary);
}

.csg-slot__id {
  flex: 0 0 auto;
  color: var(--an-muted-foreground);
  font-size: var(--an-text-xs, 11px);
}

.csg-slot__control {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--an-card-foreground);
  cursor: grab;
}

.csg-slot__placeholder {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--an-muted-foreground);
  text-align: center;
}

.csg-slot__clear {
  flex: 0 0 auto;
  padding: 1px 6px;
  line-height: 1.2;
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: pointer;
}

.csg-slot__clear:hover {
  background: var(--an-hover);
}

.csg-feedback {
  padding: var(--an-space-1, 4px) var(--an-space-2, 8px);
  background: var(--an-bg-soft);
  color: var(--an-muted-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
}
</style>
