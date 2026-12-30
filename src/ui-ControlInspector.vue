<!--
  ui-ControlInspector.vue — 属性检查器：按 type.propDescriptors 逐条渲染编辑控件。
  任何修改以「当前 placed.props 为底、只带本次改动键」的 patch emit('update-props', patch)。
  items 类型的子项数组整体作为一个 patch 值。
-->
<script setup lang="ts">
import { computed } from 'vue'
import type { ControlTypeDef, PlacedControl, PropDescriptor } from './core-control-registry.ts'

interface SubItem {
  label: string
  icon?: string
  enabled?: boolean
  isDefault?: boolean
}

const props = defineProps<{
  type: ControlTypeDef | null
  placed: PlacedControl | null
}>()

const emit = defineEmits<{
  (e: 'update-props', patch: Record<string, unknown>): void
}>()

/** 空态：type 或 placed 任一缺失。 */
const isEmpty = computed(() => !props.type || !props.placed)

const descriptors = computed<PropDescriptor[]>(() => props.type?.propDescriptors ?? [])

function currentValue(key: string): unknown {
  return props.placed?.props?.[key]
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function asNumberInput(v: unknown): string {
  return typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

function subItemsOf(d: PropDescriptor): SubItem[] {
  const raw = currentValue(d.key)
  return Array.isArray(raw) ? (raw as SubItem[]).map((it) => ({ ...it })) : []
}

function onStringInput(d: PropDescriptor, event: Event): void {
  const value = (event.target as HTMLInputElement).value
  emit('update-props', { [d.key]: value })
}

function onNumberInput(d: PropDescriptor, event: Event): void {
  const raw = (event.target as HTMLInputElement).value
  if (raw === '') {
    emit('update-props', { [d.key]: undefined })
    return
  }
  const n = Number(raw)
  if (Number.isFinite(n)) emit('update-props', { [d.key]: n })
}

function onBooleanChange(d: PropDescriptor, event: Event): void {
  emit('update-props', { [d.key]: (event.target as HTMLInputElement).checked })
}

function onEnumChange(d: PropDescriptor, event: Event): void {
  emit('update-props', { [d.key]: (event.target as HTMLSelectElement).value })
}

function onColorInput(d: PropDescriptor, event: Event): void {
  emit('update-props', { [d.key]: (event.target as HTMLInputElement).value })
}

// ---- items 子项编辑 ----

function emitItems(d: PropDescriptor, items: SubItem[]): void {
  emit('update-props', { [d.key]: items })
}

function onItemLabel(d: PropDescriptor, index: number, event: Event): void {
  const items = subItemsOf(d)
  if (!items[index]) return
  items[index] = { ...items[index], label: (event.target as HTMLInputElement).value }
  emitItems(d, items)
}

function onItemEnabled(d: PropDescriptor, index: number, event: Event): void {
  const items = subItemsOf(d)
  if (!items[index]) return
  items[index] = { ...items[index], enabled: (event.target as HTMLInputElement).checked }
  emitItems(d, items)
}

function moveItem(d: PropDescriptor, index: number, delta: number): void {
  const items = subItemsOf(d)
  const target = index + delta
  if (target < 0 || target >= items.length) return
  const next = items.slice()
  const [row] = next.splice(index, 1)
  next.splice(target, 0, row)
  emitItems(d, next)
}

function removeItem(d: PropDescriptor, index: number): void {
  const items = subItemsOf(d)
  const next = items.slice()
  next.splice(index, 1)
  emitItems(d, next)
}

function addItem(d: PropDescriptor): void {
  const items = subItemsOf(d)
  items.push({ label: `子项 ${items.length + 1}`, enabled: true })
  emitItems(d, items)
}
</script>

<template>
  <div class="csi-root" data-csi-root>
    <div v-if="isEmpty" class="csi-empty" data-csi-empty>未选中控件，选择画布上的控件后编辑其属性。</div>
    <template v-else>
      <header class="csi-head" data-csi-head>
        <span class="csi-title">{{ props.type!.label }}</span>
        <span class="csi-id">{{ props.placed!.id }}</span>
      </header>
      <p v-if="!descriptors.length" class="csi-empty" data-csi-empty>该控件没有可配置参数。</p>
      <div
        v-for="d in descriptors"
        :key="d.key"
        class="csi-field"
        :data-csi-field="d.key"
      >
        <label class="csi-label" :for="`csi-${d.key}`">{{ d.label }}</label>

        <!-- string：单行 input；text：textarea -->
        <textarea
          v-if="d.type === 'text'"
          :id="`csi-${d.key}`"
          class="csi-input"
          :data-csi-input="d.key"
          :value="asString(currentValue(d.key))"
          @input="onStringInput(d, $event)"
        />
        <input
          v-else-if="d.type === 'string'"
          :id="`csi-${d.key}`"
          class="csi-input"
          :data-csi-input="d.key"
          type="text"
          :value="asString(currentValue(d.key))"
          @input="onStringInput(d, $event)"
        />

        <!-- number -->
        <input
          v-else-if="d.type === 'number'"
          :id="`csi-${d.key}`"
          class="csi-input"
          :data-csi-input="d.key"
          type="number"
          :min="d.min"
          :max="d.max"
          :step="d.step"
          :value="asNumberInput(currentValue(d.key))"
          @input="onNumberInput(d, $event)"
        />

        <!-- boolean -->
        <input
          v-else-if="d.type === 'boolean'"
          :id="`csi-${d.key}`"
          :data-csi-input="d.key"
          type="checkbox"
          :checked="currentValue(d.key) === true"
          @change="onBooleanChange(d, $event)"
        />

        <!-- enum -->
        <select
          v-else-if="d.type === 'enum'"
          :id="`csi-${d.key}`"
          class="csi-input"
          :data-csi-input="d.key"
          :value="asString(currentValue(d.key))"
          @change="onEnumChange(d, $event)"
        >
          <option v-for="opt in d.options ?? []" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
        </select>

        <!-- color -->
        <input
          v-else-if="d.type === 'color'"
          :id="`csi-${d.key}`"
          :data-csi-input="d.key"
          type="color"
          :value="asString(currentValue(d.key)) || '#000000'"
          @input="onColorInput(d, $event)"
        />

        <!-- items：子项列表编辑器 -->
        <div v-else-if="d.type === 'items'" class="csi-items" :data-csi-items="d.key">
          <div
            v-for="(item, index) in subItemsOf(d)"
            :key="index"
            class="csi-item-row"
            :data-csi-item-row="index"
          >
            <input
              class="csi-input csi-item-label"
              type="text"
              :value="item.label"
              :data-csi-item-label="index"
              @input="onItemLabel(d, index, $event)"
            />
            <label class="csi-item-enabled">
              <input
                type="checkbox"
                :checked="item.enabled !== false"
                :data-csi-item-enabled="index"
                @change="onItemEnabled(d, index, $event)"
              />
              启用
            </label>
            <button type="button" :data-csi-item-up="index" @click="moveItem(d, index, -1)">上移</button>
            <button type="button" :data-csi-item-down="index" @click="moveItem(d, index, 1)">下移</button>
            <button type="button" :data-csi-item-remove="index" @click="removeItem(d, index)">删除</button>
          </div>
          <button type="button" class="csi-add" data-csi-item-add @click="addItem(d)">添加子项</button>
        </div>

        <div v-else class="csi-empty" :data-csi-unsupported="d.key">
          暂不支持的参数类型：{{ d.type }}
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.csi-root {
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12px;
  color: var(--foreground, inherit);
}
.csi-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.csi-title {
  font-weight: 600;
}
.csi-id {
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  color: var(--muted-foreground, #888);
}
.csi-empty {
  color: var(--muted-foreground, #888);
}
.csi-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.csi-label {
  font-weight: 500;
}
.csi-input {
  padding: 4px 6px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  border-radius: 4px;
  background: var(--background, #fff);
  color: inherit;
  font: inherit;
}
.csi-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.csi-item-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.csi-item-label {
  flex: 1;
  min-width: 0;
}
.csi-item-enabled {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}
.csi-item-row button,
.csi-add {
  padding: 2px 8px;
  font-size: 11px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.35));
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
</style>