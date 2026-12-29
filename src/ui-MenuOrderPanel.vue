<script setup lang="ts">
import { ref, watch } from 'vue'
import {
  MENU_ORDER_KEYS,
  normalizeMenuOrder,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'

// B2 菜单顺序面板：只编辑白名单 MENU_ORDER_KEYS 四个菜单段的顺序 / 显隐，
// 每次变更都把结果交给 normalizeMenuOrder 归一化后再 emit，不直接读写节点数据。
// 子菜单搜索开关作为组件侧独立状态（search / update:search），不落入菜单顺序契约。

type MenuKey = 'tools' | 'autoMenu' | 'agentMenu' | 'modelMenu'

interface MenuOrderItem {
  id: string
  label?: string
  visible?: boolean
  disabled?: boolean
}

type MenuOrderMap = Record<string, MenuOrderItem[]>
type MenuSearchState = Record<MenuKey, boolean>

const props = withDefaults(defineProps<{
  /** 菜单顺序与显隐；按 normalizeMenuOrder 清洗后展示 */
  modelValue?: Record<string, unknown> | null
  /** 各菜单段子菜单搜索启用状态；缺省 false */
  search?: Partial<Record<MenuKey, boolean>> | null
  /** 面板标题 */
  title?: string
}>(), {
  modelValue: null,
  search: null,
  title: '菜单顺序',
})

const emit = defineEmits<{
  (e: 'update:modelValue', payload: MenuOrderMap | null): void
  (e: 'change', payload: MenuOrderMap | null): void
  (e: 'update:search', payload: MenuSearchState): void
}>()

const SECTION_LABELS: Record<MenuKey, string> = {
  tools: '工具菜单',
  autoMenu: '自动审批菜单',
  agentMenu: '助手菜单',
  modelMenu: '模型菜单',
}

const MENU_KEYS = MENU_ORDER_KEYS as readonly MenuKey[]

function emptyMenus(): Record<MenuKey, MenuOrderItem[]> {
  return { tools: [], autoMenu: [], agentMenu: [], modelMenu: [] }
}

function cloneMenus(raw: MenuOrderMap | null): Record<MenuKey, MenuOrderItem[]> {
  const out = emptyMenus()
  if (!raw) return out
  for (const key of MENU_KEYS) {
    const list = raw[key]
    if (!Array.isArray(list)) continue
    out[key] = list.map((item) => {
      const copy: MenuOrderItem = { id: item.id }
      if (item.label !== undefined) copy.label = item.label
      if (item.visible !== undefined) copy.visible = item.visible
      if (item.disabled !== undefined) copy.disabled = item.disabled
      return copy
    })
  }
  return out
}

function draftFromProps(value: unknown): Record<MenuKey, MenuOrderItem[]> {
  return cloneMenus(normalizeMenuOrder(value) as MenuOrderMap | null)
}

const draft = ref<Record<MenuKey, MenuOrderItem[]>>(draftFromProps(props.modelValue))

watch(() => props.modelValue, (value) => {
  draft.value = draftFromProps(value)
}, { deep: true })

function normalizeSearch(raw: unknown): MenuSearchState {
  const out: MenuSearchState = { tools: false, autoMenu: false, agentMenu: false, modelMenu: false }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const source = raw as Record<string, unknown>
    for (const key of MENU_KEYS) {
      const value = source[key]
      if (typeof value === 'boolean') out[key] = value
    }
  }
  return out
}

const searchState = ref<MenuSearchState>(normalizeSearch(props.search))

watch(() => props.search, (value) => {
  searchState.value = normalizeSearch(value)
}, { deep: true })

function rawFromDraft(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of MENU_KEYS) {
    out[key] = draft.value[key].map((item) => {
      const copy: Record<string, unknown> = { id: item.id }
      if (item.label !== undefined) copy.label = item.label
      if (item.visible !== undefined) copy.visible = item.visible
      if (item.disabled !== undefined) copy.disabled = item.disabled
      return copy
    })
  }
  return out
}

function commitOrder(): void {
  const payload = normalizeMenuOrder(rawFromDraft()) as MenuOrderMap | null
  emit('update:modelValue', payload)
  emit('change', payload)
}

function isVisible(item: MenuOrderItem): boolean {
  return item.visible !== false
}

function moveItem(key: MenuKey, index: number, delta: number): void {
  const list = draft.value[key]
  const target = index + delta
  if (target < 0 || target >= list.length) return
  const next = list.slice()
  const moved = next.splice(index, 1)[0]
  if (!moved) return
  next.splice(target, 0, moved)
  draft.value = { ...draft.value, [key]: next }
  commitOrder()
}

function toggleVisible(key: MenuKey, index: number): void {
  const item = draft.value[key][index]
  if (!item) return
  const next = draft.value[key].slice()
  next[index] = { ...item, visible: !isVisible(item) }
  draft.value = { ...draft.value, [key]: next }
  commitOrder()
}

function onToggleSearch(key: MenuKey, event: Event): void {
  const target = event.target as HTMLInputElement | null
  const checked = Boolean(target && target.checked)
  const next: MenuSearchState = { ...searchState.value, [key]: checked }
  searchState.value = next
  emit('update:search', { ...next })
}
</script>

<template>
  <div class="menu-panel" data-menu-panel>
    <header class="menu-panel__head">
      <span class="menu-panel__title">{{ props.title }}</span>
    </header>
    <section
      v-for="key in MENU_KEYS"
      :key="key"
      class="menu-panel__section"
      :data-menu-key="key"
    >
      <header class="menu-panel__section-head">
        <span class="menu-panel__section-label">{{ SECTION_LABELS[key] }}</span>
        <label class="menu-panel__search-toggle">
          <input
            type="checkbox"
            class="menu-panel__checkbox"
            :data-menu-search="key"
            :checked="searchState[key]"
            @change="onToggleSearch(key, $event)"
          >
          <span>子菜单搜索</span>
        </label>
      </header>
      <ul v-if="draft[key].length" class="menu-panel__list">
        <li
          v-for="(item, index) in draft[key]"
          :key="item.id"
          class="menu-panel__item"
          :data-menu-item-id="item.id"
          :data-menu-item-key="key"
        >
          <span class="menu-panel__item-label">{{ item.label || item.id }}</span>
          <span class="menu-panel__item-id">{{ item.id }}</span>
          <span class="menu-panel__actions">
            <button
              type="button"
              class="azb__btn menu-panel__btn"
              :data-menu-up="item.id"
              :disabled="index === 0"
              :aria-label="`上移 ${item.label || item.id}`"
              @click="moveItem(key, index, -1)"
            >上移</button>
            <button
              type="button"
              class="azb__btn menu-panel__btn"
              :data-menu-down="item.id"
              :disabled="index === draft[key].length - 1"
              :aria-label="`下移 ${item.label || item.id}`"
              @click="moveItem(key, index, 1)"
            >下移</button>
            <button
              type="button"
              class="azb__btn menu-panel__btn menu-panel__btn--toggle"
              :data-menu-visible="item.id"
              :aria-pressed="isVisible(item) ? 'true' : 'false'"
              :aria-label="`${isVisible(item) ? '隐藏' : '显示'} ${item.label || item.id}`"
              @click="toggleVisible(key, index)"
            >{{ isVisible(item) ? '显示' : '隐藏' }}</button>
          </span>
        </li>
      </ul>
      <p v-else class="menu-panel__empty">暂无菜单项</p>
    </section>
  </div>
</template>

<style scoped>
.menu-panel {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-2, 8px);
  padding: var(--an-space-2, 8px);
  background: var(--an-card);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md, 8px);
  font: var(--an-font-caption);
}

.menu-panel__head {
  display: flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  padding-bottom: var(--an-space-1, 4px);
  border-bottom: 1px solid var(--an-divider);
}

.menu-panel__title {
  color: var(--an-card-foreground);
  font-weight: 600;
}

.menu-panel__section {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-bg-soft);
}

.menu-panel__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-1, 4px);
}

.menu-panel__section-label {
  color: var(--an-card-foreground);
  font-weight: 600;
}

.menu-panel__search-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  color: var(--an-muted-foreground);
  cursor: pointer;
}

.menu-panel__checkbox {
  accent-color: var(--an-primary);
}

.menu-panel__list {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  margin: 0;
  padding: 0;
  list-style: none;
}

.menu-panel__item {
  display: flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-card);
  color: var(--an-card-foreground);
}

.menu-panel__item-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menu-panel__item-id {
  flex: 0 1 auto;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--an-muted-foreground);
}

.menu-panel__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  flex: 0 0 auto;
}

.menu-panel__btn {
  padding: var(--an-space-0, 2px) var(--an-space-1, 4px);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  cursor: pointer;
}

.menu-panel__btn:hover:not(:disabled) {
  background: var(--an-hover);
}

.menu-panel__btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.menu-panel__btn--toggle[aria-pressed="false"] {
  color: var(--an-muted-foreground);
}

.menu-panel__empty {
  margin: 0;
  color: var(--an-muted-foreground);
}
</style>
