<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  APPEARANCE_CSS_PROPS,
  APPEARANCE_REGIONS,
  APPEARANCE_TOKEN_SPECS,
  ELEMENT_IDS,
  ELEMENT_SHAPE_ENUMS,
  TEXT_KEYS,
  normalizeBlockAppearance,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import type { AppearancePageEntry } from './core-appearance-registry.ts'
import { dshAppearanceOf } from '../node-packages/h6-canonical-nodes/dsh-appearance-preset.mjs'
import ComposerSlotGrid from './ui-ComposerSlotGrid.vue'
import {
  applyAppearanceTemplate,
  listAppearanceTemplates,
  saveAppearanceTemplate,
  type AppearanceTemplate,
} from './core-appearance-template-store.ts'
import {
  registerControlType,
  listControlTypes,
  parseLayout,
  serializeLayout,
  type PlacedControl,
  type ControlTypeDef,
} from './core-control-registry.ts'
import { reorder as reorderLayout, moveAcross, resizeSpan } from './core-control-layout.ts'
import ControlStage from './core-control-stage.vue'
import ControlPaletteDock from './ui-ControlPaletteDock.vue'
import ControlInspector from './ui-ControlInspector.vue'
// 声明层数据在模块加载期即登记进控件注册表（仅内存注册，零 IO；guard 只约束通用层文件）。
import { DSH_COMPOSER_CONTROLS } from './dsh-composer-declaration.ts'
import { DEMO_PANEL_CONTROLS } from './demo-panel-declaration.ts'

// 全量外观工作台：把视觉 token / 区域 / 元素 CSS / 悬停点击态 / 文案结构全部开放给编辑器，
// 写入同一份 node.data.blockAppearance，由 boards.mjs::compileAppearanceCss 编译成作用域 CSS 即时生效。

type Draft = Record<string, any>
type CssSpec = { prop: string; cssVar?: string; kind: 'color' | 'length' | 'number' | 'enum' | 'text'; options?: string[] }
type TokenSpec = { key: string; cssVar: string; kind: 'color' | 'length' | 'text'; label: string; group: string }

const props = defineProps<{
  blockType: string
  blockLabel?: string
  value?: object | null
  /** 控件布局持久化键后缀；缺省用 blockType */
  controlLayoutKey?: string
}>()
const emit = defineEmits<{ (e: 'update', payload: Record<string, unknown> | null): void }>()

const cssSpecs = APPEARANCE_CSS_PROPS as readonly CssSpec[]
const tokenSpecs = APPEARANCE_TOKEN_SPECS as readonly TokenSpec[]
const regions = APPEARANCE_REGIONS as ReadonlyArray<{ id: string; label: string; block: string }>
const elementIds = ELEMENT_IDS as readonly string[]
const elementShapeMap = ELEMENT_SHAPE_ENUMS as Record<string, string[]>
const textKeys = TEXT_KEYS as readonly string[]

const ELEMENT_ID_LABELS: Record<string, string> = {
  'window.frame': '窗口外框', 'window.header': '窗口标题栏', 'window.footer': '窗口底栏',
  'session.list': '会话列表', 'session.item': '会话条目', 'session.nav': '会话导航',
  'conversation.welcome': '开始页', 'conversation.empty': '空态区', 'conversation.suggestion': '建议卡片',
  'composer.frame': '输入外框', 'composer.row': '输入工具行', 'composer.input': '输入框',
  'composer.btn.attach': '附件按钮', 'composer.btn.model': '模型按钮', 'composer.btn.tools': '工具按钮',
  'composer.btn.agent': 'Agent 按钮', 'composer.btn.send': '发送按钮', 'composer.btn.mic': '语音按钮',
  'composer.btn.auto': '审批按钮',
  'menu.tools': '工具菜单', 'menu.tools.item': '工具菜单项', 'menu.tools.sub': '工具子菜单',
  'menu.model': '模型菜单', 'menu.model.item': '模型菜单项', 'menu.model.group': '模型分组', 'menu.model.sub': '模型子菜单',
  'menu.agent': 'Agent 菜单', 'menu.agent.item': 'Agent 菜单项', 'menu.agent.sub': 'Agent 子菜单',
  'menu.auto': '审批菜单', 'menu.auto.item': '审批菜单项',
  'tabs.main': '标签栏', 'tabs.item': '标签项',
  'context.panel': '上下文面板', 'context.action': '上下文动作',
}

const ELEMENT_AREA: Record<string, string> = {
  window: '窗口', session: '会话导航', conversation: '开始页与主对话', composer: '输入框',
  menu: '下拉菜单', tabs: '标签栏', context: '上下文',
}

const AREA_ORDER = ['window', 'session', 'conversation', 'composer', 'menu', 'tabs', 'context']
const TOKEN_GROUPS = ['颜色', '度量', '排版', '布局', '动效']
const PART_OPTIONS: Record<string, string[]> = {
  head: ['default', 'title', 'tabs', 'menu', 'none'],
  welcome: ['hero', 'compact', 'ide', 'none'],
  composer: ['card', 'flat', 'ide', 'pill'],
  actions: ['inline', 'vertical', 'cards', 'progress'],
  empty: ['center', 'left', 'hidden'],
  density: ['compact', 'normal', 'spacious'],
  radius: ['none', 'sm', 'md', 'lg'],
}
const CONTROL_IDS: Record<string, string[]> = {
  sessionList: ['search', 'new', 'nav', 'footer'],
  conversation: ['header', 'welcome', 'ideShortcuts', 'empty'],
  composer: ['plus', 'autoApprove', 'agent', 'model', 'microphone', 'send', 'footer'],
  context: ['quickActions', 'files', 'tools', 'tabs', 'empty'],
}

function isRecord(v: unknown): v is Draft {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}
function normalize(raw: unknown): Draft | null {
  const out = normalizeBlockAppearance(raw ?? null)
  return isRecord(out) ? out : null
}
function blockKey(): string {
  const raw = String(props.blockType || '').toLowerCase()
  if (raw.includes('session')) return 'sessionList'
  if (raw.includes('composer')) return 'composer'
  if (raw.includes('context')) return 'context'
  return 'conversation'
}

/* ── 页面选择器 + 板块切换器（选择层；不碰任何既有数据流） ────────────
 * pages→blocks 两级形状：每个页面挂一个与页面同名的板块（现阶段），
 * 未来一个页面下多板块时只需扩展 blocks 数组，选择层结构不动。
 * 数据源优先 core-appearance-registry 的 listAppearancePages()（并行任务产物）；
 * 动态 import 失败或列表为空时回落内置四项（sessionList/conversation/composer/context）。*/
interface AppearanceBlock { id: string; label: string }
interface AppearancePage { pageId: string; label: string; blocks: AppearanceBlock[] }

const FALLBACK_PAGES: readonly AppearancePage[] = [
  { pageId: 'sessionList', label: '会话列表', blocks: [{ id: 'sessionList', label: '会话列表' }] },
  { pageId: 'conversation', label: '主对话', blocks: [{ id: 'conversation', label: '主对话' }] },
  { pageId: 'composer', label: '输入栏', blocks: [{ id: 'composer', label: '输入栏' }] },
  { pageId: 'context', label: '上下文侧栏', blocks: [{ id: 'context', label: '上下文侧栏' }] },
]
const currentBlockId = blockKey()
const appearancePages = ref<AppearancePage[]>(FALLBACK_PAGES.slice())
const selectedPageId = ref(
  FALLBACK_PAGES.some((p) => p.blocks.some((b) => b.id === currentBlockId))
    ? FALLBACK_PAGES.find((p) => p.blocks.some((b) => b.id === currentBlockId))!.pageId
    : FALLBACK_PAGES[0].pageId,
)
const selectedBlockId = ref(currentBlockId)

/** 注册表缺席回落：动态 import 失败 / 抛错 / 列表为空都走内置常量，控制台照常工作 */
async function loadAppearancePages(): Promise<void> {
  try {
    // 变量 specifier 让打包器不做静态解析：模块缺席时运行期 reject 进 catch 回落，
    // 而不是构建/测试收集期直接报 resolve 失败（注册表由并行任务交付，缺席是常态）。
    const specifier = './core-appearance-registry.ts'
    const mod = await import(specifier)
    const list = typeof mod.listAppearancePages === 'function' ? mod.listAppearancePages() : []
    const pages: AppearancePage[] = (Array.isArray(list) ? list : []).map((entry: AppearancePageEntry) => ({
      pageId: entry.pageId,
      label: entry.label || entry.pageId,
      blocks: [{ id: entry.pageId, label: entry.label || entry.pageId }],
    }))
    if (!pages.length) return // 空列表 = 回落，不覆盖内置常量
    appearancePages.value = pages
    if (!pages.some((p) => p.pageId === selectedPageId.value)) selectedPageId.value = pages[0].pageId
  } catch {
    // 模块缺失（并行任务尚未落地）：维持 FALLBACK_PAGES，不抛错不打断
  }
}
void loadAppearancePages()

function selectedPage(): AppearancePage | undefined {
  return appearancePages.value.find((p) => p.pageId === selectedPageId.value)
}
function blocksOfPage(page: AppearancePage | undefined): AppearanceBlock[] {
  return page?.blocks ?? []
}
function selectPage(id: string) {
  selectedPageId.value = id
  const first = blocksOfPage(selectedPage()).find((b) => b.id === currentBlockId)
  selectedBlockId.value = (first ?? blocksOfPage(selectedPage())[0])?.id ?? currentBlockId
}

const draft = ref<Draft>({})
let lastEmitted = ''
function applyExternal(raw: unknown) {
  const norm = normalize(raw)
  draft.value = norm ? clone(norm) : {}
}
applyExternal(props.value)
lastEmitted = JSON.stringify(normalize(props.value) ?? null)
watch(() => props.value, (next) => {
  const snap = JSON.stringify(normalize(next) ?? null)
  if (snap === lastEmitted) return
  lastEmitted = snap
  applyExternal(next)
}, { deep: true })

function commit() {
  const out = normalize(draft.value)
  // 载荷扩展为 { page, block, ...descriptor }：page/block 是选择层的路由信息，
  // descriptor 各键（regions/elements/tokens/text/…）原样平铺。
  // ⚠️ 消费端待接：RightPanel::onBlockAppearanceUpdate 目前只取回写目标 id，
  //   page/block 两键由归一化白名单过滤，不进 blockAppearance 描述符本身。
  const payload = out
    ? { page: selectedPageId.value, block: selectedBlockId.value, ...(out as Record<string, unknown>) }
    : null
  lastEmitted = JSON.stringify(out)
  emit('update', payload)
}
function ensureRecord(base: Draft, key: string): Draft {
  if (!isRecord(base[key])) base[key] = {}
  return base[key] as Draft
}
function eventValue(e: Event): string {
  const t = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null
  return t ? String(t.value ?? '') : ''
}
function eventChecked(e: Event): boolean {
  const t = e.target as HTMLInputElement | null
  return !!(t && t.checked)
}

/* ── 预设 / 模板 / JSON 导入导出 ─────────────────────────── */
const activeTab = ref<'region' | 'element' | 'tokens' | 'content'>('region')
const status = ref('')
const templateName = ref('')
const templates = ref<AppearanceTemplate[]>(listAppearanceTemplates())
const selectedTemplateId = ref(templates.value[0]?.id ?? '')
const importText = ref('')
const showImport = ref(false)

function applyPreset(theme: 'light' | 'dark') {
  const preset = dshAppearanceOf(props.blockType, { theme })
  draft.value = preset ? clone(preset as Draft) : {}
  status.value = `已套用 DeepSeek harness ${theme === 'dark' ? '暗色' : '亮色'}外观（可逐项微调）`
  commit()
}
function onReset() {
  draft.value = {}
  status.value = '已重置为中性底子'
  commit()
}
function onSaveTemplate() {
  const name = templateName.value.trim() || `${props.blockLabel || '板块'} 外观`
  const payload = normalize(draft.value) ?? {}
  const saved = saveAppearanceTemplate({
    id: templates.value.find((t) => t.name === name)?.id ?? `tpl-${Date.now().toString(36)}`,
    name,
    descriptor: payload,
  })
  if (!saved) { status.value = '保存模板失败'; return }
  templates.value = listAppearanceTemplates()
  selectedTemplateId.value = saved.id
  templateName.value = ''
  status.value = `已存模板「${saved.name}」`
}
function onApplyTemplate() {
  const result = applyAppearanceTemplate(selectedTemplateId.value, props.blockType)
  if (!result.ok) { status.value = result.reason || '套用模板失败'; return }
  draft.value = normalize(result.descriptor) ?? {}
  status.value = result.droppedKeys.length
    ? `已套模板，丢弃不适用键：${result.droppedKeys.join('、')}`
    : '已套用模板'
  commit()
}
function onExportJson() {
  importText.value = JSON.stringify(normalize(draft.value) ?? {}, null, 2)
  showImport.value = true
  status.value = '已导出当前外观 JSON（可复制保存）'
}
function onImportJson() {
  try {
    const parsed = JSON.parse(importText.value)
    const norm = normalize(parsed)
    if (!norm) { status.value = '导入失败：不是合法外观描述符'; return }
    draft.value = clone(norm)
    status.value = '已导入外观 JSON'
    commit()
  } catch {
    status.value = '导入失败：JSON 解析错误'
  }
}

/* ── 属性表通用逻辑 ─────────────────────────────────────── */
const propQuery = ref('')
const onlySet = ref(false)
const selectedRegion = ref(regions[0]?.id ?? 'startPage')
const selectedElement = ref('composer.frame')
const elementState = ref<'css' | 'hover' | 'active'>('css')
const shapeFilter = ref('')

function elementAreas(): string[] {
  return AREA_ORDER.filter((area) => elementIds.some((id) => id.split('.')[0] === area))
}
function elementsOfArea(area: string): string[] {
  return elementIds.filter((id) => id.split('.')[0] === area)
}
function elementLabel(id: string): string {
  return ELEMENT_ID_LABELS[id] || id
}
function regionLabel(id: string): string {
  return regions.find((r) => r.id === id)?.label || id
}
function visibleCssProps(map: Draft | null, query: string, onlySetFlag: boolean): CssSpec[] {
  const q = query.trim().toLowerCase()
  return cssSpecs.filter((spec) => {
    if (q && !spec.prop.toLowerCase().includes(q)) return false
    if (onlySetFlag && (!map || map[spec.prop] === undefined)) return false
    return true
  })
}
function regionEntry(): Draft {
  return isRecord(draft.value.regions) && isRecord(draft.value.regions[selectedRegion.value])
    ? draft.value.regions[selectedRegion.value] as Draft : {}
}
function regionCss(): Draft {
  const r = regionEntry()
  return isRecord(r.css) ? r.css as Draft : {}
}
function regionCssVisible(): CssSpec[] {
  return visibleCssProps(regionCss(), propQuery.value, onlySet.value)
}
function regionCssValue(prop: string): string {
  const v = regionCss()[prop]
  return typeof v === 'string' ? v : ''
}
function regionVisible(): boolean {
  return regionEntry().visible !== false
}
function regionOrder(): string {
  const v = regionEntry().order
  return typeof v === 'number' ? String(v) : ''
}
function setRegionProp(prop: string, value: string) {
  const r = ensureRecord(ensureRecord(draft.value, 'regions'), selectedRegion.value)
  const css = ensureRecord(r, 'css')
  if (value) css[prop] = value
  else delete css[prop]
  if (!Object.keys(css).length) delete r.css
  if (!Object.keys(r).length) delete draft.value.regions[selectedRegion.value]
  if (!Object.keys(draft.value.regions).length) delete draft.value.regions
  commit()
}
function setRegionMeta(key: 'visible' | 'order', value: unknown) {
  const r = ensureRecord(ensureRecord(draft.value, 'regions'), selectedRegion.value)
  if (value === undefined) delete r[key]
  else r[key] = value
  if (!Object.keys(r).length) delete draft.value.regions[selectedRegion.value]
  if (!Object.keys(draft.value.regions).length) delete draft.value.regions
  commit()
}

/* ── 元素级全量 CSS / 状态 / 显隐 / 形状 / 文案 ───────── */
function elementEntry(): Draft {
  return isRecord(draft.value.elements) && isRecord(draft.value.elements[selectedElement.value])
    ? draft.value.elements[selectedElement.value] as Draft : {}
}
function elementStateMap(): Draft {
  const map = elementEntry()[elementState.value]
  return isRecord(map) ? map as Draft : {}
}
function elementCssVisible(): CssSpec[] {
  return visibleCssProps(elementStateMap(), propQuery.value, onlySet.value)
}
function elementCssValue(prop: string): string {
  const v = elementStateMap()[prop]
  return typeof v === 'string' ? v : ''
}
function setElementStateProp(prop: string, value: string) {
  const entry = ensureRecord(ensureRecord(draft.value, 'elements'), selectedElement.value)
  const map = ensureRecord(entry, elementState.value)
  if (value) map[prop] = value
  else delete map[prop]
  if (!Object.keys(map).length) delete entry[elementState.value]
  if (!Object.keys(entry).length) delete draft.value.elements[selectedElement.value]
  if (!Object.keys(draft.value.elements).length) delete draft.value.elements
  commit()
}
function setElementMeta(key: string, value: unknown) {
  const entry = ensureRecord(ensureRecord(draft.value, 'elements'), selectedElement.value)
  if (value === undefined || value === '') delete entry[key]
  else entry[key] = value
  if (!Object.keys(entry).length) delete draft.value.elements[selectedElement.value]
  if (!Object.keys(draft.value.elements).length) delete draft.value.elements
  commit()
}
function elementElemText(field: 'label' | 'title' | 'placeholder'): string {
  const t = elementEntry().text
  return isRecord(t) && typeof t[field] === 'string' ? t[field] : ''
}
function setElementText(field: 'label' | 'title' | 'placeholder', value: string) {
  const entry = ensureRecord(ensureRecord(draft.value, 'elements'), selectedElement.value)
  const text = ensureRecord(entry, 'text')
  if (value) text[field] = value
  else delete text[field]
  if (!Object.keys(text).length) delete entry.text
  commit()
}
function elementShapes(): string[] {
  return elementShapesFor(selectedElement.value)
}
function elementShapesFor(id: string): string[] {
  const list = elementShapeMap[id]
  return Array.isArray(list) ? list : []
}

/* ── 全局视觉 token ─────────────────────────────────────── */
function tokensOfGroup(group: string): TokenSpec[] {
  const q = propQuery.value.trim().toLowerCase()
  return tokenSpecs.filter((t) => t.group === group && (!q || t.key.toLowerCase().includes(q) || t.label.toLowerCase().includes(q) || t.cssVar.toLowerCase().includes(q)))
}
function tokenValue(key: string): string {
  return isRecord(draft.value.tokens) && typeof draft.value.tokens[key] === 'string' ? draft.value.tokens[key] : ''
}
function setToken(spec: TokenSpec, value: string) {
  const tokens = ensureRecord(draft.value, 'tokens')
  if (value) tokens[spec.key] = value
  else delete tokens[spec.key]
  if (!Object.keys(tokens).length) delete draft.value.tokens
  commit()
}

/* ── 文案与结构 ─────────────────────────────────────────── */
function textValue(key: string): string {
  return isRecord(draft.value.text) && typeof draft.value.text[key] === 'string' ? draft.value.text[key] : ''
}
function setText(key: string, value: string) {
  const text = ensureRecord(draft.value, 'text')
  if (value) text[key] = value
  else delete text[key]
  if (!Object.keys(text).length) delete draft.value.text
  commit()
}
function partValue(key: string): string {
  return isRecord(draft.value.parts) && typeof draft.value.parts[key] === 'string' ? draft.value.parts[key] : ''
}
function setPart(key: string, value: string) {
  const parts = ensureRecord(draft.value, 'parts')
  if (value) parts[key] = value
  else delete parts[key]
  if (!Object.keys(parts).length) delete draft.value.parts
  commit()
}
function controlVisible(id: string): boolean {
  const c = isRecord(draft.value.controls) ? draft.value.controls[id] : null
  return !(isRecord(c) && c.visible === false)
}
function toggleControl(id: string, e: Event) {
  const c = ensureRecord(ensureRecord(draft.value, 'controls'), id)
  c.visible = eventChecked(e)
  commit()
}
function composerLayout(): unknown {
  return isRecord(draft.value.layout) ? draft.value.layout : null
}
function setComposerLayout(next: { slots: Array<{ id: string; control?: string }> } | null) {
  const layout = ensureRecord(draft.value, 'layout')
  if (next && Array.isArray(next.slots) && next.slots.length) {
    layout.slots = next.slots.map((s) => (s.control ? { id: s.id, control: s.control } : { id: s.id }))
  } else delete layout.slots
  if (!Object.keys(layout).length) delete draft.value.layout
  commit()
}

/* ── 控件编排：声明登记 + 布局状态 + localStorage 持久化 ───────────── */
// 模块加载时把两份声明登记进注册表（registerControlType 内部去重覆盖 + 告警，
// 重复 import 同一模块只执行一次，天然幂等；纯内存注册，零 IO）。
for (const def of DSH_COMPOSER_CONTROLS) registerControlType(def)
for (const def of DEMO_PANEL_CONTROLS) registerControlType(def)

const CONTROL_STAGE_TEMPLATE = { top: 4, stage: true, bottom: 4 }

const persistKey = computed(
  () => `aziya.control-layout.${props.controlLayoutKey || props.blockType || 'default'}`,
)

function loadLayout(): PlacedControl[] {
  try {
    const raw = localStorage.getItem(persistKey.value)
    if (raw) {
      const parsed = parseLayout(JSON.parse(raw))
      if (parsed) return parsed
    }
  } catch {
    // 键缺失 / JSON 损坏 / 存储不可用：一律回落空布局
  }
  return []
}

const placedControls = ref<PlacedControl[]>(loadLayout())
const selectedControlId = ref<string | null>(null)
const dockPage = ref<'library' | 'placed'>('library')

function persistLayout(next: PlacedControl[]) {
  placedControls.value = serializeLayout(next)
  // TODO(宿主): 目前只落 localStorage；后续由宿主把布局落盘到节点 data.layout，
  // 届时这里改为上抛 payload，由节点系统统一持久化。
  try {
    localStorage.setItem(persistKey.value, JSON.stringify(placedControls.value))
  } catch {
    // 存储配额/不可用：内存态已更新，静默跳过落盘
  }
}

const libraryTypes = computed<ControlTypeDef[]>(() => [...listControlTypes()])

let fallbackSeq = 0
function nextControlId(): string {
  const c = globalThis.crypto as Crypto | undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  return `ctl-${Date.now().toString(36)}-${(fallbackSeq += 1)}`
}

/** dock pick：在 bottom 区末位新增实例，props 从 propDescriptors.defaultValue 合入。 */
function onPickControl(typeId: string) {
  const def = libraryTypes.value.find((t) => t.id === typeId)
  if (!def) return
  const propsInit: Record<string, unknown> = {}
  for (const d of def.propDescriptors ?? []) {
    if (d.defaultValue !== undefined) propsInit[d.key] = d.defaultValue
  }
  const bottomItems = placedControls.value.filter((c) => c.slot === 'bottom')
  const nextOrder = bottomItems.length
    ? Math.max(...bottomItems.map((c) => c.order)) + 1
    : 0
  const id = nextControlId()
  persistLayout([
    ...placedControls.value,
    { id, typeId, slot: 'bottom', order: nextOrder, span: def.defaultSpan, props: propsInit },
  ])
  selectedControlId.value = id
}

const selectedControl = computed(
  () => placedControls.value.find((c) => c.id === selectedControlId.value) ?? null,
)
const selectedControlType = computed(() =>
  selectedControl.value ? libraryTypes.value.find((t) => t.id === selectedControl.value!.typeId) ?? null : null,
)

/* ── 外层三 TAB：参数 / 外观 / 外观预览 ─────────────────────────────── */
const studioTab = ref<'params' | 'appearance' | 'preview'>('params')

function onStageSelect(id: string | null) {
  selectedControlId.value = id
}
function onStageReorder(movedId: string, targetId: string) {
  persistLayout(reorderLayout(placedControls.value, movedId, targetId))
}
function onStageMove(id: string, toSlot: 'top' | 'stage' | 'bottom') {
  persistLayout(moveAcross(placedControls.value, id, toSlot))
}
function onStageResize(id: string, span: 1 | 2 | 4) {
  persistLayout(resizeSpan(placedControls.value, id, span))
}
function onInspectorPatch(patch: Record<string, unknown>) {
  const id = selectedControlId.value
  if (!id) return
  persistLayout(
    placedControls.value.map((c) => (c.id === id ? { ...c, props: { ...c.props, ...patch } } : c)),
  )
}
function selectPlaced(id: string) {
  selectedControlId.value = id
}
</script>

<template>
  <section class="as" data-appearance-studio :data-as-block="blockType">
    <header class="as__head">
      <strong class="as__title">{{ blockLabel || '板块' }} · 全量外观工作台</strong>
      <button type="button" class="as__btn" data-as-reset @click="onReset">重置</button>
    </header>

    <div class="as__presets" data-as-presets>
      <button type="button" class="as__btn as__btn--primary" data-as-dsh-light @click="applyPreset('light')">套用 DeepSeek 外观（亮）</button>
      <button type="button" class="as__btn as__btn--primary" data-as-dsh-dark @click="applyPreset('dark')">套用 DeepSeek 外观（暗）</button>
      <button type="button" class="as__btn" data-as-export @click="onExportJson">导出 JSON</button>
      <button type="button" class="as__btn" data-as-import-toggle @click="showImport = !showImport">导入 JSON</button>
    </div>
    <textarea
      v-if="showImport"
      class="as__json"
      data-as-json
      rows="5"
      :value="importText"
      placeholder="粘贴外观描述符 JSON 后点导入"
      @input="importText = eventValue($event)"
    ></textarea>
    <div v-if="showImport" class="as__presets">
      <button type="button" class="as__btn" data-as-import @click="onImportJson">确认导入</button>
    </div>
    <div v-if="status" class="as__status" data-as-status>{{ status }}</div>

    <!-- 控件编排预览舞台（三件套接入：select/reorder/move/resize 全部接到布局状态） -->
    <ControlStage
      data-cs-host
      :placed="placedControls"
      :template="CONTROL_STAGE_TEMPLATE"
      :selected-id="selectedControlId"
      @select="onStageSelect"
      @reorder="onStageReorder"
      @move="onStageMove"
      @resize="onStageResize"
    />

    <nav class="as__tabs" data-as-studio-tabs>
      <button type="button" v-for="tab in (['params', 'appearance', 'preview'] as const)" :key="tab"
        class="as__tab" :class="{ 'is-active': studioTab === tab }" :data-as-studio-tab="tab" @click="studioTab = tab">
        {{ { params: '参数', appearance: '外观', preview: '外观预览' }[tab] }}
      </button>
    </nav>

    <!-- TAB 1：参数（控件属性检查器 + 未选中提示与已放置列表） -->
    <div v-show="studioTab === 'params'" data-cs-tab-pane="params">
      <ControlInspector
        :type="selectedControlType"
        :placed="selectedControl"
        @update-props="onInspectorPatch"
      />
      <div class="as__group" data-cs-placed-list>
        <div class="as__group-title">已放置控件（{{ placedControls.length }}）</div>
        <div
          v-for="item in placedControls"
          :key="item.id"
          class="as__prop"
          :data-cs-placed-row="item.id"
        >
          <span class="as__prop-name">{{ item.typeId }} · {{ item.slot }}</span>
          <button type="button" class="as__btn" :data-cs-placed-select="item.id" @click="selectedControlId = item.id">选中</button>
        </div>
      </div>
    </div>

    <!-- TAB 2：外观（既有 token / 元素 / 行为编辑区整体搬入） -->
    <div v-show="studioTab === 'appearance'" data-cs-tab-pane="appearance">
    <nav class="as__tabs" data-as-tabs>
      <button type="button" v-for="tab in (['region', 'element', 'tokens', 'content'] as const)" :key="tab"
        class="as__tab" :class="{ 'is-active': activeTab === tab }" :data-as-tab="tab" @click="activeTab = tab">
        {{ { region: '按区域', element: '按元素', tokens: '全局视觉', content: '文案结构' }[tab] }}
      </button>
    </nav>

    <!-- 页面选择条：数据源 = core-appearance-registry（缺席回落内置四项） -->
    <nav class="as__pages" data-as-pages aria-label="页面选择">
      <button type="button" v-for="page in appearancePages" :key="page.pageId"
        class="as__page" :class="{ 'is-active': selectedPageId === page.pageId }"
        :data-as-page="page.pageId" @click="selectPage(page.pageId)">
        {{ page.label }}
      </button>
    </nav>

    <!-- 板块切换器：当前页面下的板块（现阶段每页面一个同名板块；两级形状 pages→blocks 已就位） -->
    <nav class="as__pages" data-as-blocks aria-label="板块切换">
      <button type="button" v-for="blk in blocksOfPage(selectedPage())" :key="blk.id"
        class="as__page" :class="{ 'is-active': selectedBlockId === blk.id }"
        :data-as-block="blk.id" @click="selectedBlockId = blk.id">
        {{ blk.label }}
      </button>
    </nav>

    <div class="as__filters">
      <input class="as__input" data-as-search :value="propQuery" placeholder="搜索属性 / token（如 color、radius）" @input="propQuery = eventValue($event)" />
      <label class="as__check"><input type="checkbox" data-as-only-set :checked="onlySet" @change="onlySet = eventChecked($event)" />仅显示已设置</label>
    </div>

    <!-- 1. 区域级全量 CSS -->
    <div v-if="activeTab === 'region'" class="as__pane" data-as-pane="region">
      <div class="as__row">
        <select class="as__input" data-as-region-select :value="selectedRegion" @change="selectedRegion = eventValue($event)">
          <option v-for="r in regions" :key="r.id" :value="r.id">{{ r.label }}（{{ r.id }}）</option>
        </select>
        <label class="as__check"><input type="checkbox" data-as-region-visible :checked="regionVisible()" @change="setRegionMeta('visible', eventChecked($event))" />显示</label>
        <label class="as__field"><span>排序</span><input class="as__input" type="number" data-as-region-order :value="regionOrder()" @input="setRegionMeta('order', eventValue($event) === '' ? undefined : Number(eventValue($event)))" /></label>
      </div>
      <div class="as__props" data-as-region-props>
        <div v-for="spec in regionCssVisible()" :key="spec.prop" class="as__prop" :data-as-prop="spec.prop">
          <span class="as__prop-name" :title="spec.cssVar || spec.prop">{{ spec.prop }}</span>
          <div class="as__prop-controls">
            <input v-if="spec.kind === 'color'" type="color" class="as__color" :data-as-color="spec.prop" :value="/^#[0-9a-f]{6}$/i.test(regionCssValue(spec.prop)) ? regionCssValue(spec.prop) : '#ffffff'" @input="setRegionProp(spec.prop, eventValue($event))" />
            <input v-if="spec.kind === 'enum'" class="as__input" type="text" list="as-css-enums" :data-as-value="spec.prop" :value="regionCssValue(spec.prop)" :placeholder="(spec.options || []).join(' / ')" @input="setRegionProp(spec.prop, eventValue($event))" />
            <input v-else class="as__input" :type="spec.kind === 'number' ? 'number' : 'text'" :data-as-value="spec.prop" :value="regionCssValue(spec.prop)" :placeholder="spec.kind === 'length' ? '如 12px / var(--an-space-2)' : ''" @input="setRegionProp(spec.prop, eventValue($event))" />
          </div>
        </div>
      </div>
    </div>

    <!-- 2. 元素级全量 CSS + 悬停/点击态 -->
    <div v-else-if="activeTab === 'element'" class="as__pane" data-as-pane="element">
      <div class="as__row">
        <select class="as__input" data-as-element-select :value="selectedElement" @change="selectedElement = eventValue($event); elementState = 'css'">
          <optgroup v-for="area in elementAreas()" :key="area" :label="ELEMENT_AREA[area] || area">
            <option v-for="id in elementsOfArea(area)" :key="id" :value="id">{{ elementLabel(id) }}（{{ id }}）</option>
          </optgroup>
        </select>
        <label class="as__check"><input type="checkbox" data-as-element-visible :checked="elementEntry().visible !== false" @change="setElementMeta('visible', eventChecked($event) ? undefined : false)" />显示</label>
      </div>
      <div class="as__row">
        <label class="as__field"><span>形状</span>
          <select class="as__input" data-as-element-shape :value="elementEntry().shape || ''" @change="setElementMeta('shape', eventValue($event))">
            <option value="">跟随默认</option>
            <option v-for="s in elementShapes()" :key="s" :value="s">{{ s }}</option>
          </select>
        </label>
        <label class="as__field"><span>标签</span><input class="as__input" data-as-element-label :value="elementElemText('label')" @input="setElementText('label', eventValue($event))" /></label>
        <label class="as__field"><span>标题</span><input class="as__input" data-as-element-title :value="elementElemText('title')" @input="setElementText('title', eventValue($event))" /></label>
        <label class="as__field"><span>占位</span><input class="as__input" data-as-element-placeholder :value="elementElemText('placeholder')" @input="setElementText('placeholder', eventValue($event))" /></label>
      </div>
      <div class="as__subtabs">
        <button type="button" v-for="st in (['css', 'hover', 'active'] as const)" :key="st"
          class="as__tab" :class="{ 'is-active': elementState === st }" :data-as-element-state="st" @click="elementState = st">
          {{ { css: '常态', hover: '悬停', active: '点击' }[st] }}
        </button>
      </div>
      <div class="as__props" :data-as-element-props="elementState">
        <div v-for="spec in elementCssVisible()" :key="spec.prop" class="as__prop" :data-as-prop="spec.prop">
          <span class="as__prop-name">{{ spec.prop }}</span>
          <div class="as__prop-controls">
            <input v-if="spec.kind === 'color'" type="color" class="as__color" :data-as-color="spec.prop" :value="/^#[0-9a-f]{6}$/i.test(elementCssValue(spec.prop)) ? elementCssValue(spec.prop) : '#ffffff'" @input="setElementStateProp(spec.prop, eventValue($event))" />
            <input v-if="spec.kind === 'enum'" class="as__input" type="text" list="as-css-enums" :data-as-value="spec.prop" :value="elementCssValue(spec.prop)" :placeholder="(spec.options || []).join(' / ')" @input="setElementStateProp(spec.prop, eventValue($event))" />
            <input v-else class="as__input" :type="spec.kind === 'number' ? 'number' : 'text'" :data-as-value="spec.prop" :value="elementCssValue(spec.prop)" @input="setElementStateProp(spec.prop, eventValue($event))" />
          </div>
        </div>
      </div>
    </div>

    <!-- 3. 全局视觉 token（覆盖壳 --an-wb-* / --an-*，整板块跟随） -->
    <div v-else-if="activeTab === 'tokens'" class="as__pane" data-as-pane="tokens">
      <div v-for="group in TOKEN_GROUPS" :key="group" class="as__group" :data-as-token-group="group">
        <div class="as__group-title">{{ group }}</div>
        <div v-for="spec in tokensOfGroup(group)" :key="spec.key" class="as__prop" :data-as-token="spec.key" :data-as-css-var="spec.cssVar">
          <span class="as__prop-name" :title="spec.cssVar">{{ spec.label }}<small>{{ spec.key }}</small></span>
          <div class="as__prop-controls">
            <input v-if="spec.kind === 'color'" type="color" class="as__color" :data-as-token-color="spec.key" :value="/^#[0-9a-f]{6}$/i.test(tokenValue(spec.key)) ? tokenValue(spec.key) : '#ffffff'" @input="setToken(spec, eventValue($event))" />
            <input class="as__input" :data-as-token-value="spec.key" :value="tokenValue(spec.key)" :placeholder="spec.cssVar" @input="setToken(spec, eventValue($event))" />
          </div>
        </div>
      </div>
    </div>

    <!-- 4. 文案与结构（控件显隐、零件、输入栏槽位） -->
    <div v-else class="as__pane" data-as-pane="content">
      <div class="as__group-title">文案</div>
      <div v-for="key in textKeys" :key="key" class="as__prop" :data-as-text-row="key">
        <span class="as__prop-name">{{ key }}</span>
        <input class="as__input" :data-as-text="key" :value="textValue(key)" @input="setText(key, eventValue($event))" />
      </div>
      <div class="as__group-title">零件</div>
      <div v-for="(options, key) in PART_OPTIONS" :key="key" class="as__prop" :data-as-part-row="key">
        <span class="as__prop-name">{{ key }}</span>
        <select class="as__input" :data-as-part="key" :value="partValue(key)" @change="setPart(key, eventValue($event))">
          <option value="">默认</option>
          <option v-for="opt in options" :key="opt" :value="opt">{{ opt }}</option>
        </select>
      </div>
      <div class="as__group-title">控件显隐</div>
      <div v-for="id in (CONTROL_IDS[blockKey()] || [])" :key="id" class="as__prop">
        <label class="as__check"><input type="checkbox" :data-as-control="id" :checked="controlVisible(id)" @change="toggleControl(id, $event)" />{{ id }}</label>
      </div>
      <ComposerSlotGrid
        v-if="blockKey() === 'composer'"
        :layout="composerLayout()"
        title="输入栏槽位（6 列）"
        @update:model-value="setComposerLayout"
      />
    </div>
    </div>

    <!-- TAB 3：外观预览（模板库区搬入） -->
    <div v-show="studioTab === 'preview'" data-cs-tab-pane="preview">
      <div class="as__templates" data-as-templates>
        <input class="as__input" data-as-template-name :value="templateName" placeholder="模板名" @input="templateName = eventValue($event)" />
        <button type="button" class="as__btn" data-as-template-save @click="onSaveTemplate">存模板</button>
        <select class="as__input" data-as-template-select :value="selectedTemplateId" @change="selectedTemplateId = eventValue($event)">
          <option value="" disabled>选择模板…</option>
          <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }}</option>
        </select>
        <button type="button" class="as__btn" data-as-template-apply @click="onApplyTemplate">套用</button>
      </div>
    </div>

    <ControlPaletteDock
      data-cs-dock-host
      :page="dockPage"
      :library="libraryTypes"
      :placed="placedControls"
      :selected-id="selectedControlId"
      @update:page="dockPage = $event"
      @pick="onPickControl"
      @select="selectPlaced"
    />

    <datalist id="as-css-enums">
      <option v-for="opt in ['none', 'solid', 'dashed', 'flex', 'grid', 'block', 'inline-flex', 'center', 'flex-start', 'flex-end', 'space-between', 'left', 'right', 'auto', 'hidden', 'visible']" :key="opt" :value="opt"></option>
    </datalist>
  </section>
</template>

<style scoped>
.as {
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
.as__head, .as__presets, .as__templates, .as__row, .as__tabs, .as__subtabs, .as__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--an-space-1, 4px);
}
.as__title { font-weight: 600; }
.as__status { color: var(--an-muted-foreground); }
.as__tabs, .as__subtabs { border-bottom: 1px solid var(--an-divider); padding-bottom: 4px; }
.as__pages { display: flex; flex-wrap: wrap; align-items: center; gap: var(--an-space-1, 4px); }
.as__page {
  padding: 3px 10px;
  background: transparent;
  color: var(--an-muted-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  cursor: pointer;
  font: inherit;
}
.as__page.is-active {
  background: var(--an-hover);
  color: var(--an-card-foreground);
  border-color: var(--an-primary);
  font-weight: 600;
}
.as__tab {
  padding: 3px 8px;
  background: transparent;
  color: var(--an-muted-foreground);
  border: 1px solid transparent;
  border-radius: var(--an-radius-sm, 6px);
  cursor: pointer;
  font: inherit;
}
.as__tab.is-active {
  background: var(--an-hover);
  color: var(--an-card-foreground);
  border-color: var(--an-border);
  font-weight: 600;
}
.as__pane, .as__group { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.as__group { padding-top: 6px; border-top: 1px dashed var(--an-divider); }
.as__group-title { font-weight: 600; color: var(--an-muted-foreground); }
.as__props { display: flex; flex-direction: column; gap: 3px; max-height: 420px; overflow-y: auto; }
.as__prop {
  display: grid;
  grid-template-columns: minmax(96px, 0.7fr) minmax(140px, 1.3fr);
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  border-bottom: 1px solid var(--an-divider);
}
.as__prop-name { color: var(--an-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.as__prop-name small { margin-left: 4px; opacity: 0.7; }
.as__prop-controls { display: flex; align-items: center; gap: 4px; min-width: 0; }
.as__check { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
.as__field { display: inline-flex; align-items: center; gap: 4px; }
.as__color { width: 30px; height: 24px; padding: 0; border: 1px solid var(--an-border); border-radius: 4px; background: transparent; flex: 0 0 auto; }
.as__input, .as__json {
  flex: 1 1 auto;
  min-width: 0;
  padding: 3px 6px;
  background: var(--an-input);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
}
.as__json { width: 100%; box-sizing: border-box; font-family: monospace; }
.as__btn {
  flex: 0 0 auto;
  padding: 3px 8px;
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: pointer;
}
.as__btn:hover { background: var(--an-hover); }
.as__btn--primary { background: var(--an-primary); color: var(--an-primary-foreground); border-color: var(--an-primary); }
.as__btn--primary:hover { opacity: 0.9; }
</style>
