<!--
  IconPickerDialog.vue — 图标选择器（可搜索 + 网格预览 + 点击选中）
  ============================================================================
  刻意只通过 `icons: string[]` 接收可选图标名列表：不 import 任何图标池模块，
  不预设某套图标语义，便于独立挂载与单测；宿主（如 BlockAppearanceEditor）按需传表。
  选中回写：emit('update:modelValue', name) + emit('select', name)；同时内部保留选中态，
  未接 v-model 时点击也能看到选中反馈，根节点 data-icon-picker-selected 可读。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    /** 可选图标名列表（唯一数据入口，不内置图标池） */
    icons: string[]
    /** 当前选中的图标名（支持 v-model） */
    modelValue?: string
    /** 面板标题 */
    title?: string
    /** 搜索框占位文案 */
    searchPlaceholder?: string
    /** 空搜索结果文案 */
    emptyText?: string
  }>(),
  {
    modelValue: '',
    title: '选择图标',
    searchPlaceholder: '搜索图标名…',
    emptyText: '没有匹配的图标',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'select', value: string): void
}>()

const query = ref('')
const selected = ref(typeof props.modelValue === 'string' ? props.modelValue : '')

watch(
  () => props.modelValue,
  (next) => {
    selected.value = typeof next === 'string' ? next : ''
  },
)

/** 只保留非空字符串并去重，顺序按传入列表稳定 */
const iconList = computed<string[]>(() => {
  const list = Array.isArray(props.icons) ? props.icons : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw || seen.has(raw)) continue
    seen.add(raw)
    out.push(raw)
  }
  return out
})

/** 大小写不敏感的 name 子串筛选；空查询返回全量 */
const filteredIcons = computed<string[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return iconList.value
  return iconList.value.filter((name) => name.toLowerCase().includes(q))
})

function onSearchInput(e: Event) {
  const target = e.target as HTMLInputElement | null
  query.value = target ? String(target.value ?? '') : ''
}

function clearQuery() {
  query.value = ''
}

function monogram(name: string): string {
  const ch = name.trim().charAt(0)
  return ch ? ch.toUpperCase() : '?'
}

function isSelected(name: string): boolean {
  return selected.value === name
}

function pick(name: string) {
  selected.value = name
  emit('update:modelValue', name)
  emit('select', name)
}
</script>

<template>
  <section class="icon-picker" data-icon-picker :data-icon-picker-selected="selected">
    <header class="ip-head">
      <span class="ip-title">{{ title }}</span>
      <div class="ip-search">
        <input
          data-icon-picker-search
          type="search"
          :value="query"
          :placeholder="searchPlaceholder"
          :aria-label="searchPlaceholder"
          @input="onSearchInput"
        />
        <button
          v-if="query"
          type="button"
          class="ip-btn ip-btn--icon"
          data-icon-picker-clear
          title="清空搜索"
          aria-label="清空搜索"
          @click="clearQuery"
        >×</button>
      </div>
    </header>

    <div v-if="filteredIcons.length" class="ip-grid" data-icon-picker-grid>
      <button
        v-for="name in filteredIcons"
        :key="name"
        type="button"
        class="ip-item"
        :class="{ 'ip-item--active': isSelected(name) }"
        :data-icon-picker-item="name"
        :data-icon-selected="isSelected(name) ? 'true' : 'false'"
        :aria-pressed="isSelected(name)"
        :title="name"
        @click="pick(name)"
      >
        <span class="ip-glyph" aria-hidden="true">{{ monogram(name) }}</span>
        <span class="ip-name">{{ name }}</span>
      </button>
    </div>

    <div v-else class="ip-empty" data-icon-picker-empty role="status">{{ emptyText }}</div>
  </section>
</template>

<style scoped>
.icon-picker {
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

.ip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-2, 8px);
  min-width: 0;
}

.ip-title {
  flex: 0 0 auto;
  font-weight: 600;
  color: var(--an-card-foreground);
}

.ip-search {
  display: flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  flex: 1 1 auto;
  min-width: 0;
  justify-content: flex-end;
}

.ip-search input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 3px 6px;
  background: var(--an-input);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
}

.ip-search input:focus {
  outline: 1px solid var(--an-primary);
  outline-offset: 0;
}

.ip-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: var(--an-space-1, 4px);
  min-width: 0;
}

.ip-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: pointer;
  min-width: 0;
}

.ip-item:hover {
  background: var(--an-hover);
}

.ip-item--active {
  border-color: var(--an-primary);
}

.ip-glyph {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  background: var(--an-card);
  color: var(--an-muted-foreground);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  font-weight: 600;
  line-height: 1;
}

.ip-item--active .ip-glyph {
  border-color: var(--an-primary);
  color: var(--an-primary);
}

.ip-name {
  max-width: 100%;
  color: var(--an-muted-foreground);
  font-size: var(--an-text-xs, 11px);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ip-item--active .ip-name {
  color: var(--an-card-foreground);
}

.ip-empty {
  padding: var(--an-space-3, 12px) var(--an-space-2, 8px);
  color: var(--an-muted-foreground);
  text-align: center;
  border: 1px dashed var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
}

.ip-btn {
  flex: 0 0 auto;
  padding: 2px 8px;
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: pointer;
}

.ip-btn:hover {
  background: var(--an-hover);
}

.ip-btn--icon {
  padding: 1px 6px;
  line-height: 1.2;
}
</style>
