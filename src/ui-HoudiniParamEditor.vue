<!--
  ui-HoudiniParamEditor.vue — Houdini 21 Parameter Editor 唯一渲染器
  所有参数来源（能力包字段 / object_info 行 / 蓝图提升参数）先归一成 HoudiniParm[]，
  再走 houdini-parameter-layout.ts 的同一棵 Folder 树与同一份行网格：
  左标签 40% + 右控件区（joinnext 多格等分），1px 行分隔，26px 行高；
  Folder 头（Collapsible / Simple / Tabs 合组 / Radio / Import / Multiparm）；
  搜索保留树结构；作者只声明参数树，不决定排版几何。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { controlOf, controlProps, planForKind, type WidgetControlPlan } from './core-registry.ts'
import {
  layoutHoudiniParameters, addMultiparmInstance, removeMultiparmInstance,
  type HoudiniLayoutCell, type HoudiniParm,
} from './houdini-parameter-layout.ts'

const props = withDefaults(defineProps<{
  parms: HoudiniParm[]
  values?: Record<string, unknown>
  filter?: string
  collapsed?: string[]
}>(), { values: () => ({}), filter: '', collapsed: () => [] })

const emit = defineEmits<{
  (e: 'set', key: string, val: unknown): void
  (e: 'toggle-folder', key: string): void
}>()

const collapsedSet = ref<Set<string>>(new Set(props.collapsed))
const activeTab = ref<Record<string, string>>({})
watch(() => props.collapsed, (v) => { collapsedSet.value = new Set(v || []) }, { deep: true })

const rows = computed(() => layoutHoudiniParameters(props.parms, {
  collapsed: collapsedSet.value,
  activeTab: activeTab.value,
  filter: props.filter,
  // multiparm 份数与每份实例值都从当前值表读（随节点参数保存/重开还原）
  values: props.values || {},
}))

// 作者声明的控件类型可能不在壳的官方词表（如 chat-workflow.numberSlider）。
// 一律先过 planForKind 归一：官方型取壳组件，临时型取临时组件，未注册/已清理一律只读降级，
// 不许 controlOf 抛错把整块主视图带崩。
function planOfParm(p: HoudiniParm): WidgetControlPlan | null {
  if (p.tempComponent) return { type: '__temp', component: p.tempComponent }
  if (!p.control) return null
  return planForKind(p.control, { key: p.key, label: p.label })
}
function controlOfParm(p: HoudiniParm) {
  const plan = planOfParm(p)
  if (!plan) return null
  return plan.type === '__temp' ? plan.component : controlOf(plan.type)
}
function propsOfParm(p: HoudiniParm) {
  const base = p.props ? { ...p.props } : (() => {
    const plan = planOfParm(p)
    return plan ? controlProps(plan, {
      value: p.value,
      label: p.label,
      disabled: !!(p.disablewhen || p.wired),
      fallback: '#000000',
    }) : {}
  })()
  // multiparm 每份实例有自己的值：覆盖模板 props 里带的旧 value/modelValue
  if (p.multiparm) {
    if ('modelValue' in base || !('value' in base)) base.modelValue = p.value == null ? '' : p.value
    if ('value' in base) base.value = p.value
  }
  return base
}
function toggleFolder(key: string) {
  const next = new Set(collapsedSet.value)
  if (next.has(key)) next.delete(key); else next.add(key)
  collapsedSet.value = next
  emit('toggle-folder', key)
}
function pickTab(group: string, key: string) {
  activeTab.value = { ...activeTab.value, [group]: key }
}
function onSet(cell: HoudiniLayoutCell, val: unknown) {
  emit('set', cell.parm.key, val)
}
function canReset(p: HoudiniParm): boolean {
  if (!p.resettable || p.defaultValue === undefined) return false
  return String(p.value ?? '') !== String(p.defaultValue ?? '')
}
function resetParm(p: HoudiniParm) {
  emit('set', p.key, p.defaultValue)
}
// multiparm 增删：纯函数算新值表，只把变化的键逐个 emit('set') 回写（份数键 + 实例键），
// 由父级按普通参数值落盘 ⇒ 保存重开原样还原；份数/用值为最后一份时删份函数自身拒绝
function emitValueDiff(prev: Record<string, unknown>, next: Record<string, unknown>) {
  for (const [key, val] of Object.entries(next)) {
    if (prev[key] !== val) emit('set', key, val)
  }
}
function addMultiparm(folder: string) {
  const prev = props.values || {}
  const [, next] = addMultiparmInstance(props.parms, folder, prev)
  emitValueDiff(prev, next)
}
function removeMultiparm(folder: string, index: number) {
  const prev = props.values || {}
  const [, next] = removeMultiparmInstance(props.parms, folder, prev, index)
  emitValueDiff(prev, next)
}
</script>

<template>
  <div class="hpe">
    <template v-for="row in rows" :key="row.key">
      <!-- Folder 头：Tabs 自动合页签组；Collapsible / Simple 可折叠头 -->
      <div
        v-if="row.kind === 'folder-head'"
        class="hpe-folder"
        :class="[`hpe-folder--${row.folderType}`, { 'is-collapsed': row.collapsed }]"
        :style="{ '--hpe-depth': row.depth }"
      >
        <div v-if="row.folderType === 'tabs' && row.tabs" class="hpe-tabs" role="tablist">
          <button
            v-for="t in row.tabs"
            :key="t.key"
            type="button"
            role="tab"
            class="azb__btn an-control-btn hpe-tab"
            data-shell-control="button"
            :class="{ 'is-on': activeTab[row.folderGroup || ''] === t.key }"
            :aria-selected="activeTab[row.folderGroup || ''] === t.key"
            @click="pickTab(row.folderGroup || '', t.key)"
          >{{ t.label }}</button>
        </div>
        <div v-else class="hpe-folder__bar">
          <button
            type="button"
            class="azb__btn an-control-btn hpe-folder__head"
            data-shell-control="button"
            :aria-expanded="!row.collapsed"
            @click="toggleFolder(row.key)"
          >
            <span class="hpe-folder__chevron" aria-hidden="true">{{ row.collapsed ? '▸' : '▾' }}</span>
            <span class="hpe-folder__label">{{ row.label }}</span>
          </button>
          <!-- Multiparm：份数 + 添加一份（每份值独立，删份按钮在实例首行） -->
          <template v-if="row.folderType === 'multiparm' && row.multiparm">
            <span class="hpe-folder__count">{{ row.multiparm.count }} 份</span>
            <button
              type="button"
              class="azb__btn azb__btn--icon an-control-btn hpe-folder__add"
              data-shell-control="button"
              :title="`添加一份 ${row.label}`"
              :aria-label="`添加一份 ${row.label}`"
              @click.stop="addMultiparm(row.multiparm.folder)"
            >＋</button>
          </template>
        </div>
      </div>

      <!-- 唯一参数行几何：左标签 40% + 右控件区（joinnext 等分） -->
      <div v-else class="hpe-row" :style="{ '--hpe-depth': row.depth }">
        <div class="hpe-row__label" :title="row.cells?.[0]?.parm.help || row.cells?.[0]?.parm.label || ''">
          <template v-if="row.cells?.[0]?.showLabel">
            <span class="hpe-row__text">{{ row.cells[0].parm.label }}</span>
            <span v-if="row.cells[0].parm.wired" class="hpe-row__wired">已接线</span>
          </template>
          <!-- Multiparm 删一份：只删当前份；最后一份 disabled 不可点 -->
          <button
            v-if="row.multiparmInstance && row.multiparmInstance.first"
            type="button"
            class="azb__btn azb__btn--icon an-control-btn hpe-row__del"
            data-shell-control="button"
            :disabled="!row.multiparmInstance.canRemove"
            :title="row.multiparmInstance.canRemove ? `删除第 ${row.multiparmInstance.index} 份` : '最后一份不可删除'"
            :aria-label="`删除第 ${row.multiparmInstance.index} 份`"
            @click.stop="removeMultiparm(row.multiparmInstance.folder, row.multiparmInstance.index)"
          >－</button>
        </div>
        <div
          class="hpe-row__cells"
          :style="{ gridTemplateColumns: `repeat(${Math.max(1, row.cells?.length || 1)}, minmax(0, 1fr))` }"
        >
          <div
            v-for="cell in row.cells || []"
            :key="cell.parm.key"
            class="hpe-cell"
            :data-port="cell.parm.key"
            :title="cell.parm.help || ''"
            :class="{ 'is-disabled': !!(cell.parm.disablewhen || cell.parm.wired) }"
          >
            <component
              :is="controlOfParm(cell.parm)!"
              v-if="controlOfParm(cell.parm)"
              v-bind="propsOfParm(cell.parm)"
              @update:model-value="(v: unknown) => onSet(cell, v)"
            />
            <span v-else class="hpe-cell__readonly">{{ cell.parm.value }}</span>
            <button
              v-if="canReset(cell.parm)"
              type="button"
              class="azb__btn azb__btn--icon an-control-btn hpe-cell__reset"
              data-shell-control="button"
              :title="`将 ${cell.parm.label} 重置为默认值`"
              :aria-label="`将 ${cell.parm.label} 重置为默认值`"
              @click="resetParm(cell.parm)"
            >↺</button>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.hpe { display: flex; flex-direction: column; }
.hpe-folder {
  position: relative;
  min-height: 26px;
  background: var(--hpe-group-header, var(--an-bg-soft));
  border-top: 1px solid var(--hpe-group-border, var(--an-divider));
  border-bottom: 1px solid var(--hpe-group-border, var(--an-divider));
  padding-left: calc(var(--hpe-depth, 0) * 10px);
}
.hpe-folder__head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 26px;
  padding: 4px 8px;
  text-align: left;
}
.hpe-folder__bar { display: flex; align-items: center; min-height: 26px; padding-right: 8px; }
.hpe-folder__bar .hpe-folder__head { flex: 1 1 auto; width: auto; min-width: 0; }
.hpe-folder__count { flex: 0 0 auto; font: var(--an-font-caption); color: var(--hpe-label-fg, var(--an-muted-foreground)); margin-left: auto; padding: 0 4px; }
.hpe-folder__add { flex: 0 0 auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); }
.hpe-folder__chevron { flex: 0 0 auto; color: var(--hpe-fg, var(--an-card-foreground)); }
.hpe-folder__label { font: var(--an-font-caption); font-weight: 600; color: var(--hpe-fg, var(--an-card-foreground)); }
.hpe-tabs { display: flex; align-items: stretch; min-height: 26px; }
.hpe-tab {
  flex: 1 1 auto;
  height: 26px;
  padding: 0 8px;
  border-radius: 0 !important;
  border-bottom: 2px solid transparent !important;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hpe-tab.is-on {
  background: var(--hpe-tab-active, var(--an-bg-soft)) !important;
  border-bottom-color: var(--hpe-tab-marker, var(--an-primary)) !important;
  color: var(--hpe-fg, var(--an-card-foreground)) !important;
}
.hpe-row {
  display: grid;
  grid-template-columns: var(--hpe-label-w, 40%) minmax(0, 1fr);
  align-items: center;
  gap: var(--an-control-gap-sm) var(--an-control-gap);
  min-height: 26px;
  padding: 3px calc(8px + var(--hpe-depth, 0) * 10px) 3px 8px;
  border-bottom: 1px solid var(--hpe-group-border, var(--an-divider));
}
.hpe-row__label {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font: var(--an-font-caption);
  color: var(--hpe-label-fg, var(--an-muted-foreground));
}
.hpe-row__text { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hpe-row__wired { flex: 0 0 auto; color: var(--hpe-label-fg, var(--an-muted-foreground)); opacity: .8; }
.hpe-row__cells { display: grid; align-items: center; gap: var(--an-control-gap-sm); min-width: 0; }
.hpe-cell { position: relative; display: flex; align-items: center; min-width: 0; }
.hpe-cell > :deep(*) { width: 100%; min-width: 0; }
.hpe-cell.is-disabled { opacity: .6; }
.hpe-cell__readonly { font: var(--an-font-caption); color: var(--hpe-fg, var(--an-card-foreground)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hpe-cell__reset { flex: 0 0 auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); margin-left: 2px; }
.hpe-row__del { flex: 0 0 auto; margin-left: auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); }
.hpe-row__del:disabled { opacity: .4; cursor: not-allowed; }
</style>
