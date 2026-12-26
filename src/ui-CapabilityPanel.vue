<!--；CapabilityPanel.vue — 板块节点应用状态配置面板 (nodes-02 系列)；渲染能力包 app.panel.fields (单一真相源: 与 canvas.widgets 同键)；改动写回 values (node.data.widgetValues 同引用) → 使用状态同步生效 (联动验证)；目前支持 kind: text / toggle / multiline / combo (N2.6; combo + data_source='providers'；走 ProviderModelSelect 实时下拉); 其余降级为只读展示；2026-10-16 属性栏 ComfyUI 化（用户「把我们的属性栏弄到跟 ComfyUI 一样的功能」）新增三个；可选 prop，全部**不影响不传它们的宿主**（board/app 模式的「板块设置」页照旧）：· comfy   —— 行形状换成 ComfyUI 那一档：标签独占一行、控件满宽在下方、行尾一枚；「重置为默认值」（↺，仅当 defaults 给了这一格且当前值≠默认值时出现）；这正是 2026-10-07 用户在 object_info 回落行上同款的那一档（标签上下、满宽）；当时只改了 RightPanel 自己渲染的那批行，cap-panel 这批还是左右挤的旧形状；· filter  —— 搜索串（属性栏参数页顶那个搜索框）：非空时只渲染 label/key/当前值；命中（大小写不敏感子串）的字段。判据只此一处，面板不另写一套过滤；· defaults—— 能力包 data.defaults（宿主合并视图的「默认」那一半）：有它才谈得上重置；-->
<script setup lang="ts">
// 控件本体与分派都从注册表取（这一屏不再 import 具体控件，也不再 switch kind）
import { computed, ref } from 'vue'
import { controlOf, planForKind, controlProps } from './core-registry.ts'
// 形状与搜索判据住共享叶子 panel-field.ts（RightPanel 参数页共用同一处，§0 硬规则 2）
import { panelFieldHit, type PanelField, type CapPanel } from './ui-panel-field.ts'
// 参数声明附加行为：菜单参数 / callback script / Autoscope 的判据与执行都在纯函数叶子，
// 面板只负责接线（渲染成注册表控件、写回经 emit('set')、按响应式实时切换）。
import {
  autoscopeStateOf,
  autoscopeVisibleOf,
  checkMenuValue,
  filterSavableValues,
  hasMenuDeclaration,
  menuOptionsOf,
  menuValueErrorOf,
  runParmCallback,
} from './node-parm-actions.ts'
const props = defineProps<{
  panel: CapPanel
  values: Record<string, unknown>
  /** ComfyUI 行形状（标签在上、控件满宽、行尾 ↺ 重置）；不传 = 旧左右形状（board/app 宿主照旧） */
  comfy?: boolean
  /** 搜索串：非空时只渲染命中的字段 */
  filter?: string
  /** 各字段默认值（cap.data.defaults）——「重置为默认值」的事实来源 */
  defaults?: Record<string, unknown>
}>()

// values 可能是宿主合成的展示快照 (defaults 合并), 直接改它会静默丢失 →；一律经 set 事件交宿主写回真实 widgetValues
const emit = defineEmits<{
  (e: 'set', key: string, val: unknown): void
}>()

/** 拒绝/执行失败要明确摆出来（不静默吞），按参数键记最后一次错误 */
const fieldErrors = ref<Record<string, string>>({})
/** 回调执行结果（可断言：ran/ok/result/error） */
const callbackResults = ref<Record<string, { ran: boolean; ok: boolean; result?: unknown; error?: string }>>({})

function currentValues(): Record<string, unknown> {
  return props.values || {}
}
function setFieldError(key: string, msg: string): void {
  fieldErrors.value = { ...fieldErrors.value, [key]: msg }
}
function clearFieldError(key: string): void {
  if (!(key in fieldErrors.value)) return
  const next = { ...fieldErrors.value }
  delete next[key]
  fieldErrors.value = next
}
function menuErrorOf(f: PanelField): string | null {
  if (!isMenuField(f)) return null
  return menuValueErrorOf(f, currentValues())
}
/** 这一格是否真的按「菜单参数」渲染（声明了名单且分派落在 select 型；临时控件的 options 是它自己的 props） */
function isMenuField(f: PanelField): boolean {
  if (!hasMenuDeclaration(f)) return false
  return planOf(f)?.type === 'select'
}
function errorOf(f: PanelField): string | null {
  return fieldErrors.value[f.key] || menuErrorOf(f)
}

function setVal(key: string, v: unknown) {
  const field = (props.panel?.fields || []).find((f) => f.key === key)
  let next = v
  if (field) {
    const st = autoscopeStateOf(field, currentValues())
    // Autoscope 条件不满足（隐藏/禁用）⇒ 拒绝写回，不参与保存
    if (st.declared && !st.satisfied) return
    // 菜单参数：只收名单里的值；名单外的旧值/新值明确拒绝，不悄悄接受
    if (isMenuField(field)) {
      const check = checkMenuValue(field, currentValues(), v)
      if (!check.ok) {
        setFieldError(key, check.reason || `值「${String(v)}」不在菜单选项内`)
        return
      }
      next = check.value
    }
  }
  clearFieldError(key)
  emit('set', key, next)
  if (!field) return
  // callback script：参数值变化时按声明真实执行一次；无声明 ran=false，不触发
  const nextValues = { ...currentValues(), [key]: next }
  const outcome = runParmCallback(field, { key, value: next, values: nextValues, trigger: 'set' })
  if (!outcome.ran) return
  callbackResults.value = {
    ...callbackResults.value,
    [key]: { ran: outcome.ran, ok: outcome.ok, result: outcome.result, error: outcome.error },
  }
  if (!outcome.ok) {
    setFieldError(key, outcome.error || '回调脚本执行失败')
    return
  }
  for (const [k, val] of Object.entries(outcome.effects)) {
    if (k === key && Object.is(val, next)) continue
    emit('set', k, val)
  }
}

/** 按钮参数按下：执行声明的 callback script 一次（普通控件没有 click 语义，不触发） */
function onControlClick(f: PanelField) {
  const p = planOf(f)
  if (!p || p.type !== 'button') return
  const st = autoscopeStateOf(f, currentValues())
  if (st.declared && !st.satisfied) return
  const outcome = runParmCallback(f, {
    key: f.key,
    value: p.action ?? f.action,
    values: currentValues(),
    trigger: 'press',
  })
  if (!outcome.ran) return
  callbackResults.value = {
    ...callbackResults.value,
    [f.key]: { ran: outcome.ran, ok: outcome.ok, result: outcome.result, error: outcome.error },
  }
  if (!outcome.ok) {
    setFieldError(f.key, outcome.error || '回调脚本执行失败')
    return
  }
  for (const [k, val] of Object.entries(outcome.effects)) emit('set', k, val)
}

/** 这一格该落哪一型（判据与画布同一张表；认不出的走只读展示，不造假控件） */
function planOf(f: PanelField) {
  const base = planForKind(String(f.kind || 'text'), f)
  if (!hasMenuDeclaration(f)) return base
  // 菜单参数：声明了名单就落注册表 select 型（AnSelect），不另造旁路皮肤；
  // 临时控件与自带候选来源/语义的型（button / separator / struct-list / model-select 等）维持原分派。
  if (base && (
    base.type === '__temp' || base.type === 'button' || base.type === 'separator'
    || base.type === 'struct-list' || base.type === 'model-select' || base.type === 'vault-select'
    || base.type === 'multi-select'
  )) return base
  return planForKind('select', { ...f, options: menuOptionsOf(f, currentValues()) })
}
function controlOfField(f: PanelField) {
  const p = planOf(f)
  // 临时控件（第三方注册件）本体在 plan.component；官方型才走 controlOf
  return p ? (p.component || controlOf(p.type as Exclude<typeof p.type, '__temp'>)) : null
}
function propsOf(f: PanelField) {
  const p = planOf(f)
  const rows = p?.type === '__temp' ? (f.rows as number | undefined) : 4
  const st = autoscopeStateOf(f, currentValues())
  const disabled = st.disabled || f.disabled === true
  return p ? controlProps(p, {
    value: props.values?.[f.key],
    label: f.label,
    rows,
    disabled,
    placeholder: f.placeholder as string | undefined,
    fallback: '#000000',
  }) : {}
}
function rowDisabled(f: PanelField): boolean {
  const st = autoscopeStateOf(f, currentValues())
  return st.disabled || f.disabled === true
}
function isArea(f: PanelField): boolean {
  const p = planOf(f)
  return p?.type === 'textarea' || (p?.type === '__temp' && f.rows !== undefined)
}

/** 搜索命中判据住共享叶子 panel-field.ts，这里只做字段过滤 */
function fieldHit(f: PanelField): boolean {
  return panelFieldHit(f, props.values, String(props.filter ?? ''))
}

/** 当前要渲染的行：搜索命中 + Autoscope 可见（依赖 props.values ⇒ 值/上下文变化实时切换） */
const visibleFields = computed(() =>
  (props.panel?.fields || []).filter((f) => fieldHit(f) && autoscopeVisibleOf(f, currentValues())),
)

/** 保存/导出用：Autoscope 条件不满足（隐藏/禁用）的键被剔除（宿主回写/导出可直接用同一函数） */
const savableValues = computed(() => filterSavableValues(props.panel?.fields || [], currentValues()))
function savableOf(values: Record<string, unknown>): Record<string, unknown> {
  return filterSavableValues(props.panel?.fields || [], values)
}

/** 这一格有没有「已知的默认值」可重置（defaults 没给这一格 = 不知道，不摆 ↺） */
function defaultOf(f: PanelField): unknown {
  return props.defaults ? props.defaults[f.key] : undefined
}
function canReset(f: PanelField): boolean {
  if (!props.comfy) return false
  const d = defaultOf(f)
  if (d === undefined) return false
  return String(props.values?.[f.key] ?? '') !== String(d)
}
function resetField(f: PanelField): void {
  setVal(f.key, defaultOf(f))
}
defineExpose({ setVal, savableValues, savableOf, callbackResults, fieldErrors })
</script>

<template>
  <div class="cap-panel">
    <div v-if="panel.title" class="cap-panel__title">{{ panel.title }}</div>
    <div class="cap-panel__fields">
      <template v-for="f in visibleFields" :key="f.key">
        <!-- comfy 档换 div（行尾要挂 ↺ 重置钮，button 住 label 里会被label转发点击）；
             不传 comfy 的宿主照旧是 label（隐式关联 + 点击聚焦那一档不改） -->
        <component
          :is="comfy ? 'div' : 'label'"
          :data-port="f.key"
          :data-menu-invalid="menuErrorOf(f) ? 'true' : undefined"
          class="cap-panel__row"
          :class="{
            'cap-panel__row--stack': isArea(f),
            'cap-panel__row--comfy': comfy,
            'cap-panel__row--disabled': rowDisabled(f),
          }"
        >
          <span class="cap-panel__label">{{ f.label }}</span>
          <!-- ：kind 分支链退役 —— 哪一型由注册表分派，控件本体也由注册表给。
               这一屏只剩「标签 + 一格控件」，与画布、右侧栏吃的是同一套边界与外观。 -->
          <div v-if="controlOfField(f)" class="cap-panel__ctl">
            <component
              :is="controlOfField(f)!"
              v-bind="propsOf(f)"
              @update:model-value="(v: unknown) => setVal(f.key, v)"
              @click="onControlClick(f)"
            />
          </div>
          <!-- 其他 kind: 只读展示 -->
          <span v-else class="cap-panel__value">{{ values?.[f.key] }}</span>
          <!-- 菜单名单外/回调失败：明确提示拒绝原因，不静默吞 -->
          <span v-if="errorOf(f)" class="cap-panel__error" role="alert" :title="errorOf(f)!">{{ errorOf(f) }}</span>
          <!-- ↺ 重置为默认值：只在 comfy 档出现，且当前值≠默认值（ComfyUI WidgetActions 的
               resetToDefault 同款语义；不知道默认值的格不摆钮 = 不造假控件） -->
          <button
            v-if="canReset(f)"
            class="cap-panel__reset"
            type="button"
            title="重置为默认值"
            :aria-label="`将${f.label}重置为默认值`"
            @click="resetField(f)"
          >↺</button>
        </component>
      </template>
    </div>
  </div>
</template>

<style scoped>
.cap-panel { display: flex; flex-direction: column; gap: 8px; padding: 8px 12px; }
.cap-panel__title { font: var(--an-font-caption); font-weight: 600; color: var(--an-muted-foreground, #8e8e93); }
.cap-panel__fields { display: flex; flex-direction: column; gap: 8px; }
.cap-panel__row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.cap-panel__row--stack { flex-direction: column; align-items: stretch; gap: 4px; }
/* comfy 档（属性栏参数页）：标签独占一行、控件满宽在下方 —— 与 RightPanel 的
   .rsp-param-row 同一档形状（2026-10-07 用户「整体全部属性栏对齐 comfyUI」那一片的延续） */
.cap-panel__row--comfy { position: relative; flex-direction: column; align-items: stretch; gap: 4px; }
.cap-panel__row--comfy .cap-panel__label { width: 100%; padding-right: 26px; box-sizing: border-box; }
.cap-panel__row--comfy .cap-panel__ctl { width: 100%; }
/* ↺ 坐在标签行右端（absolute 免得起一层 head 容器把七种 kind 的控件块抄两遍） */
.cap-panel__reset {
  position: absolute; top: 0; right: 0; width: 20px; height: 20px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  font: var(--an-font-caption); line-height: 1; color: var(--an-muted-foreground, #8e8e93);
  background: transparent; border: 1px solid transparent; border-radius: var(--an-radius-m); cursor: pointer;
}
.cap-panel__reset:hover { color: var(--an-card-foreground, #f5f5f7); border-color: var(--an-border); }
.cap-panel__label { font: var(--an-font-caption); color: var(--an-card-foreground, #f5f5f7); }
/* 控件格：**只定宽**，盒子/底衬/圆角一律由 `.alpha-widget*` / `.an-*` 皮肤画 */
.cap-panel__ctl { width: 140px; min-width: 0; }
/* 批次 3 · 窄容器里 140px 固定控件不再顶破面板：仅 <1024 生效 */
@media (max-width: 1023px) {
  .cap-panel__row { flex-wrap: wrap; }
  .cap-panel__ctl { width: auto; flex: 1 1 120px; max-width: 100%; }
}
.cap-panel__row--stack .cap-panel__ctl { width: 100%; }
.cap-panel__value { font: var(--an-font-caption); color: var(--an-muted-foreground, #8e8e93); }
/* Autoscope disable 档：条件不满足时整行灰显（控件自身 disabled 由注册表传参带下去） */
.cap-panel__row--disabled { opacity: .55; }
/* 菜单名单外 / 回调失败：明确拒绝原因 */
.cap-panel__error { flex: 1 1 100%; font: var(--an-font-caption); color: var(--an-danger, #ff453a); }
/* ：`.cap-panel__select` 与它那两条 `option` 成对设色的规则整块删除；那两套规则的存在理由就是「原生 select 的弹层由系统绘制，CSS 管不到 ⇒ 只能给 option 补色」——；换成共用件 AnSelect 之后弹层是我们自己画的（暗/亮两档都由 --an-* 现推）；那两条从"必要的补丁"变成"没人消费的规则"。留着比没写更坏：下一个人会以为这颗还是原生件 */
</style>
