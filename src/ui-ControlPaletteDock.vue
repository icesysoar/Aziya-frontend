<!--
  ui-ControlPaletteDock.vue — 画布下方 dock：库页 / 已放置页。
  库页每项可拖拽（dataTransfer 'application/x-control-type'）并有 pick 按钮；
  已放置页点选 emit select。空态各有一行提示。
-->
<script setup lang="ts">
import { computed } from 'vue'
import { getControlType } from './core-control-registry.ts'
import type { ControlTypeDef, PlacedControl } from './core-control-registry.ts'

const props = defineProps<{
  page: 'library' | 'placed'
  library: ControlTypeDef[]
  placed: PlacedControl[]
  selectedId?: string | null
}>()

const emit = defineEmits<{
  (e: 'update:page', p: 'library' | 'placed'): void
  (e: 'pick', typeId: string): void
  (e: 'select', id: string): void
}>()

const placedSorted = computed<PlacedControl[]>(() => {
  const list = Array.isArray(props.placed) ? props.placed.slice() : []
  return list.sort((a, b) => (a.slot === b.slot ? a.order - b.order : a.slot.localeCompare(b.slot)))
})

function labelOf(item: PlacedControl): string {
  const def = getControlType(item.typeId)
  return def ? def.label : item.typeId
}

function onDragStart(event: DragEvent, typeId: string): void {
  if (event.dataTransfer) {
    event.dataTransfer.setData('application/x-control-type', typeId)
    event.dataTransfer.effectAllowed = 'copy'
  }
}
</script>

<template>
  <div class="csd-dock" data-csd-dock>
    <div class="csd-tabs">
      <button
        type="button"
        class="csd-tab"
        :class="{ 'csd-tab-on': props.page === 'library' }"
        data-cs-tab="library"
        @click="emit('update:page', 'library')"
      >控件库</button>
      <button
        type="button"
        class="csd-tab"
        :class="{ 'csd-tab-on': props.page === 'placed' }"
        data-cs-tab="placed"
        @click="emit('update:page', 'placed')"
      >已放置</button>
    </div>

    <div v-if="props.page === 'library'" class="csd-page" data-csd-page="library">
      <p v-if="!props.library.length" class="csd-empty" data-cs-empty="library">暂无可用控件类型</p>
      <div
        v-for="def in props.library"
        :key="def.id"
        class="csd-card"
        :draggable="true"
        :data-cs-lib-item="def.id"
        @dragstart="onDragStart($event, def.id)"
      >
        <span class="csd-card-label">{{ def.label }}</span>
        <span class="csd-card-id">{{ def.id }}</span>
        <button type="button" class="csd-pick" :data-cs-pick="def.id" @click="emit('pick', def.id)">添加</button>
      </div>
    </div>

    <div v-else class="csd-page" data-csd-page="placed">
      <p v-if="!placedSorted.length" class="csd-empty" data-cs-empty="placed">画布上还没有控件</p>
      <div
        v-for="item in placedSorted"
        :key="item.id"
        class="csd-card"
        :class="{ 'csd-card-on': props.selectedId === item.id }"
        :data-cs-placed-item="item.id"
        @click="emit('select', item.id)"
      >
        <span class="csd-card-label">{{ labelOf(item) }}</span>
        <span class="csd-card-id">{{ item.id }}</span>
        <span class="csd-card-slot">{{ item.slot }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.csd-dock {
  display: flex;
  flex-direction: column;
  gap: 6px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.3));
  border-radius: 8px;
  background: var(--card, #fff);
  color: var(--foreground, inherit);
}
.csd-tabs {
  display: flex;
  gap: 4px;
  padding: 6px 6px 0;
}
.csd-tab {
  padding: 4px 10px;
  font-size: 12px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.3));
  border-bottom: none;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--muted-foreground, #888);
  cursor: pointer;
}
.csd-tab-on {
  color: var(--foreground, inherit);
  border-color: var(--primary, #4f7cff);
  background: var(--background, inherit);
}
.csd-page {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px;
  min-height: 48px;
}
.csd-empty {
  width: 100%;
  margin: 4px 0;
  font-size: 12px;
  color: var(--muted-foreground, #888);
}
.csd-card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.3));
  border-radius: 6px;
  cursor: pointer;
  font-size: 12px;
}
.csd-card-on {
  border-color: var(--primary, #4f7cff);
  box-shadow: 0 0 0 1px var(--primary, #4f7cff);
}
.csd-card-label {
  font-weight: 600;
}
.csd-card-id,
.csd-card-slot {
  color: var(--muted-foreground, #888);
  font-family: var(--font-mono, monospace);
  font-size: 11px;
}
.csd-pick {
  padding: 2px 8px;
  font-size: 11px;
  border: 1px solid var(--border, rgba(128, 128, 128, 0.4));
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
</style>
