<!--
  ui-HoudiniParamEditor.vue — Houdini 21 Parameter Editor 唯一渲染器
  所有参数来源（能力包字段 / object_info 行 / 蓝图提升参数）先归一成 HoudiniParm[]，
  再走 houdini-parameter-layout.ts 的同一棵 Folder 树与同一份行网格：
  左标签固定列（--hpe-label-w，默认 96px）右对齐 + 右控件区（joinnext 多格等分），
  行高两档密度 token（--hpe-row-h 紧凑 24px / --hpe-row-h-comfort 舒适 30px），1px 行分隔；
  长控件（textarea/expression/file/directory/struct-list）独占全宽行（标签在上）；
  Folder 头（Collapsible / Simple / Tabs 合组 / Radio / Import / Multiparm）；
  搜索保留树结构；作者只声明参数树，不决定排版几何。
-->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { controlOf, controlProps, planForKind, type WidgetControlPlan } from './core-registry.ts'
import {
  autoscopeStateOf,
  checkMenuValue,
  hasMenuDeclaration,
  menuOptionsOf,
  menuValueErrorOf,
  runParmCallback,
  type ParmActionDecl,
} from './node-parm-actions.ts'
import {
  layoutHoudiniParameters, addMultiparmInstance, removeMultiparmInstance,
  type HoudiniLayoutCell, type HoudiniParm,
} from './houdini-parameter-layout.ts'
import type { HpeDensity } from './hpe-density.ts'

const props = withDefaults(defineProps<{
  parms: HoudiniParm[]
  values?: Record<string, unknown>
  filter?: string
  collapsed?: string[]
  /** 票 10A：密度档（紧凑/舒适），档位词唯一出处 hpe-density.ts；持久化由宿主面板负责 */
  density?: HpeDensity
}>(), { values: () => ({}), filter: '', collapsed: () => [], density: 'compact' })

const emit = defineEmits<{
  (e: 'set', key: string, val: unknown): void
  (e: 'toggle-folder', key: string): void
}>()

const collapsedSet = ref<Set<string>>(new Set(props.collapsed))
const activeTab = ref<Record<string, string>>({})
watch(() => props.collapsed, (v) => { collapsedSet.value = new Set(v || []) }, { deep: true })

/** G6 声明挂载点：参数自身的 parmActions（来自参数计划 / 能力包字段 / 对象定义 meta） */
function declOf(p: HoudiniParm): ParmActionDecl | null {
  return (p.parmActions && typeof p.parmActions === 'object') ? p.parmActions as ParmActionDecl : null
}
function valuesNow(): Record<string, unknown> {
  return props.values || {}
}
/** Autoscope：条件不满足且 hide ⇒ 整行不渲染；disable ⇒ 令该行禁用（仍显示） */
function effectiveParms(): HoudiniParm[] {
  const vals = valuesNow()
  const out: HoudiniParm[] = []
  for (const p of props.parms) {
    const decl = declOf(p)
    if (!decl) { out.push(p); continue }
    const st = autoscopeStateOf(decl, vals)
    if (!st.visible) continue
    out.push(st.disabled && !p.disablewhen ? { ...p, disablewhen: true } : p)
  }
  return out
}

const rows = computed(() => layoutHoudiniParameters(effectiveParms(), {
  collapsed: collapsedSet.value,
  activeTab: activeTab.value,
  filter: props.filter,
  // multiparm 份数与每份实例值都从当前值表读（随节点参数保存/重开还原）
  values: props.values || {},
}))

// 作者声明的控件类型可能不在壳的官方词表（如 chat-workflow.numberSlider）。
// 一律先过 planForKind 归一：官方型取壳组件，临时型取临时组件，未注册/已清理一律只读降级，
// 不许 controlOf 抛错把整块主视图带崩。
const MENU_KEEP_TYPES = new Set(['__temp', 'button', 'separator', 'struct-list', 'model-select', 'vault-select', 'multi-select'])
function planOfParm(p: HoudiniParm): WidgetControlPlan | null {
  if (p.tempComponent) return { type: '__temp', component: p.tempComponent }
  if (!p.control) return null
  const base = planForKind(p.control, { key: p.key, label: p.label })
  // G6 菜单参数：声明了名单就落注册表 select 型（AnSelect，只让从名单里选），不另造旁路皮肤；
  // 按钮/分隔/结构化列表/自带候选来源的型维持原分派。
  const decl = declOf(p)
  if (!decl || !hasMenuDeclaration(decl)) return base
  if (base && MENU_KEEP_TYPES.has(base.type)) return base
  return planForKind('select', { key: p.key, label: p.label, options: menuOptionsOf(decl, valuesNow()) })
}
function controlOfParm(p: HoudiniParm) {
  const plan = planOfParm(p)
  if (!plan) return null
  return plan.type === '__temp' ? plan.component : controlOf(plan.type)
}
function propsOfParm(p: HoudiniParm) {
  const decl = declOf(p)
  const menu = !!decl && hasMenuDeclaration(decl)
  const scope = decl ? autoscopeStateOf(decl, valuesNow()) : null
  const forceDisabled = !!(p.disablewhen || p.wired || (scope && scope.disabled))
  let base: Record<string, unknown>
  if (p.props && !menu) {
    base = { ...p.props }
    if (forceDisabled) base.disabled = true
  } else {
    const plan = planOfParm(p)
    base = plan ? controlProps(plan, {
      value: p.value,
      label: p.label,
      disabled: forceDisabled,
      fallback: '#000000',
    }) : (p.props ? { ...p.props } : {})
  }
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
/** 菜单名单外 / 回调失败：明确摆出原因，不静默吞 */
const parmErrors = ref<Record<string, string>>({})
/** 回调执行结果（可断言：ran/ok/result/error） */
const callbackResults = ref<Record<string, { ran: boolean; ok: boolean; result?: unknown; error?: string }>>({})
function setParmError(key: string, msg: string) {
  parmErrors.value = { ...parmErrors.value, [key]: msg }
}
function clearParmError(key: string) {
  if (!(key in parmErrors.value)) return
  const next = { ...parmErrors.value }
  delete next[key]
  parmErrors.value = next
}
function declFor(p: HoudiniParm): ParmActionDecl | null {
  const decl = declOf(p)
  return decl ? ({ ...(p as unknown as Record<string, unknown>), ...decl, key: p.key } as ParmActionDecl) : null
}
function errorOf(p: HoudiniParm): string {
  if (parmErrors.value[p.key]) return parmErrors.value[p.key]
  const decl = declOf(p)
  if (!decl || !hasMenuDeclaration(decl)) return ''
  return menuValueErrorOf(declFor(p), valuesNow()) || ''
}
/** 执行这一格声明的 callback（set=值变化 / press=按钮按下）；无声明不触发 */
function runCallback(p: HoudiniParm, value: unknown, trigger: 'set' | 'press'): { ran: boolean; ok: boolean; effects: Record<string, unknown> } {
  const decl = declFor(p)
  if (!decl || decl.callback === undefined || decl.callback === null) return { ran: false, ok: true, effects: {} }
  const vals = trigger === 'set' ? { ...valuesNow(), [p.key]: value } : valuesNow()
  const outcome = runParmCallback(decl, { key: p.key, value, values: vals, trigger })
  if (!outcome.ran) return { ran: false, ok: true, effects: {} }
  callbackResults.value = {
    ...callbackResults.value,
    [p.key]: { ran: outcome.ran, ok: outcome.ok, result: outcome.result, error: outcome.error },
  }
  if (!outcome.ok) setParmError(p.key, outcome.error || '回调脚本执行失败')
  // Multiparm 实例：回调里写模板键（如 twin）落到当前这一份实例键（twin#N），不串改别的份
  const inst = p.multiparm
  const mapped: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(outcome.effects || {})) {
    let key = k
    if (inst && !k.includes('#')) {
      const isTemplate = props.parms.some((q) => q.key === k && !q.multiparm && String(q.folder || '') === inst.folder)
      if (isTemplate) key = `${k}#${inst.index}`
    }
    mapped[key] = v
  }
  return { ran: true, ok: outcome.ok, effects: mapped }
}
function onSet(cell: HoudiniLayoutCell, val: unknown) {
  const p = cell.parm
  const decl = declOf(p)
  if (decl) {
    const st = autoscopeStateOf(decl, valuesNow())
    // Autoscope 条件不满足 ⇒ 拒绝写回（不参与保存）
    if (st.declared && !st.satisfied) return
    // 菜单参数：只收名单里的值；名单外明确拒绝
    if (hasMenuDeclaration(decl)) {
      const check = checkMenuValue(declFor(p)!, valuesNow(), val)
      if (!check.ok) {
        setParmError(p.key, check.reason || `值「${String(val)}」不在菜单选项内`)
        return
      }
      val = check.value
    }
  }
  clearParmError(p.key)
  emit('set', p.key, val)
  if (!decl) return
  const res = runCallback(p, val, 'set')
  if (!res.ran || !res.ok) return
  for (const [k, v] of Object.entries(res.effects)) {
    if (k === p.key && Object.is(v, val)) continue
    emit('set', k, v)
  }
}
/** 按钮参数按下：执行声明的 callback 一次（普通控件没有 press 语义，不触发） */
function onPress(cell: HoudiniLayoutCell) {
  const p = cell.parm
  const plan = planOfParm(p)
  if (!plan || plan.type !== 'button') return
  const decl = declOf(p)
  if (!decl) return
  const st = autoscopeStateOf(decl, valuesNow())
  if (st.declared && !st.satisfied) return
  const action = (plan as unknown as { action?: unknown }).action ?? (p as unknown as { action?: unknown }).action
  const res = runCallback(p, action, 'press')
  if (!res.ran || !res.ok) return
  for (const [k, v] of Object.entries(res.effects)) {
    if (k === p.key && Object.is(v, action)) continue
    emit('set', k, v)
  }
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
defineExpose({ callbackResults, parmErrors })
</script>

<template>
  <div class="hpe" :class="`hpe--${density}`">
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
            <!-- 票 10B：折叠态摘要（header parm）——组头右侧读子树首个可见参数的值，muted 截断 -->
            <span v-if="row.collapsed && row.summary" class="hpe-folder__summary" :title="row.summary">{{ row.summary }}</span>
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

      <!-- 唯一参数行几何：左标签固定列右对齐 + 右控件区（joinnext 等分）；长控件全宽行 -->
      <div
        v-else
        class="hpe-row"
        :class="{ 'hpe-row--full': row.fullWidth }"
        :style="{ '--hpe-depth': row.depth }"
      >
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
            :class="{ 'is-disabled': !!(cell.parm.disablewhen || cell.parm.wired), 'is-invalid': !!errorOf(cell.parm) }"
          >
            <component
              :is="controlOfParm(cell.parm)!"
              v-if="controlOfParm(cell.parm)"
              v-bind="propsOfParm(cell.parm)"
              @update:model-value="(v: unknown) => onSet(cell, v)"
              @click="onPress(cell)"
            />
            <span v-else class="hpe-cell__readonly">{{ cell.parm.value }}</span>
            <span v-if="errorOf(cell.parm)" class="hpe-cell__error" role="alert" :title="errorOf(cell.parm)">{{ errorOf(cell.parm) }}</span>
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
  min-height: var(--hpe-row-h, 24px);
  background: var(--hpe-group-header, var(--an-bg-soft));
  border-top: 1px solid var(--hpe-group-border, var(--an-divider));
  border-bottom: 1px solid var(--hpe-group-border, var(--an-divider));
  padding-left: calc(var(--hpe-depth, 0) * var(--hpe-indent, 10px));
}
.hpe-folder__head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: var(--hpe-row-h, 24px);
  padding: 4px var(--hpe-pad-x, 8px);
  text-align: left;
}
.hpe-folder__bar { display: flex; align-items: center; min-height: var(--hpe-row-h, 24px); padding-right: var(--hpe-pad-x, 8px); }
.hpe-folder__bar .hpe-folder__head { flex: 1 1 auto; width: auto; min-width: 0; }
.hpe-folder__count { flex: 0 0 auto; font: var(--an-font-caption); color: var(--hpe-label-fg, var(--an-muted-foreground)); margin-left: auto; padding: 0 4px; }
.hpe-folder__add { flex: 0 0 auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); }
.hpe-folder__chevron { flex: 0 0 auto; color: var(--hpe-fg, var(--an-card-foreground)); }
.hpe-folder__label { font: var(--an-font-caption); font-weight: 600; color: var(--hpe-fg, var(--an-card-foreground)); }
/* 票 10B：折叠组头摘要（header parm）——压右端、muted、超长截断，title 出全文 */
.hpe-folder__summary {
  flex: 0 1 auto;
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font: var(--an-font-caption);
  color: var(--hpe-label-fg, var(--an-muted-foreground));
}
.hpe-tabs { display: flex; align-items: stretch; min-height: var(--hpe-row-h, 24px); }
.hpe-tab {
  flex: 1 1 auto;
  height: var(--hpe-row-h, 24px);
  padding: 0 var(--hpe-pad-x, 8px);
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
  grid-template-columns: var(--hpe-label-w, 96px) minmax(0, 1fr);
  align-items: center;
  gap: var(--an-control-gap-sm) var(--an-control-gap);
  min-height: var(--hpe-row-h, 24px);
  padding: var(--hpe-row-pad-y, 3px) calc(var(--hpe-pad-x, 8px) + var(--hpe-depth, 0) * var(--hpe-indent, 10px)) var(--hpe-row-pad-y, 3px) var(--hpe-pad-x, 8px);
  border-bottom: 1px solid var(--hpe-group-border, var(--an-divider));
}
/* 全宽行（票 10A）：长控件标签在上、控件独占整行；标签回左对齐，右列对齐线不被长控件撑歪 */
.hpe-row--full { grid-template-columns: minmax(0, 1fr); row-gap: var(--an-control-gap, 4px); }
.hpe-row--full .hpe-row__label { justify-content: flex-start; text-align: left; }
/* 密度两档（票 10A）：舒适档只换行高读数，值仍全部来自 token，不在组件里重定义变量 */
.hpe--comfortable .hpe-row { min-height: var(--hpe-row-h-comfort, 30px); }
.hpe--comfortable .hpe-folder,
.hpe--comfortable .hpe-folder__head,
.hpe--comfortable .hpe-folder__bar,
.hpe--comfortable .hpe-tabs { min-height: var(--hpe-row-h-comfort, 30px); }
.hpe--comfortable .hpe-tab { height: var(--hpe-row-h-comfort, 30px); }
.hpe-row__label {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  text-align: right;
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
.hpe-cell__error { flex: 0 1 auto; margin-left: 6px; font: var(--an-font-caption); color: var(--an-danger, #ff453a); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hpe-cell__readonly { font: var(--an-font-caption); color: var(--hpe-fg, var(--an-card-foreground)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hpe-cell__reset { flex: 0 0 auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); margin-left: 2px; }
.hpe-row__del { flex: 0 0 auto; margin-left: auto; width: var(--an-btn-icon-size, 22px); height: var(--an-btn-icon-size, 22px); }
.hpe-row__del:disabled { opacity: .4; cursor: not-allowed; }
</style>
