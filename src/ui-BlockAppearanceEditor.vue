<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  BEHAVIOR_STATES,
  COMPOSER_CONTROL_IDS,
  CONTENT_MAP_KEYS,
  ELEMENT_IDS,
  ELEMENT_SHAPE_ENUMS,
  MENU_ORDER_KEYS,
  SKIN_ENUMS,
  normalizeBlockAppearance,
} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'
import IconPickerDialog from './ui-IconPickerDialog.vue'
import ComposerSlotGrid from './ui-ComposerSlotGrid.vue'
import MenuOrderPanel from './ui-MenuOrderPanel.vue'
import { listIconPool } from './workbench-icon-pool.ts'
import {
  applyAppearanceTemplate,
  listAppearanceTemplates,
  saveAppearanceTemplate,
  type AppearanceTemplate,
} from './core-appearance-template-store.ts'

// T5 四层编辑器（结构 / 形态 / 内容 / 行为）：
// 只产描述符（经 normalizeBlockAppearance 归一化）并从 update 上抛，不直接读写节点数据。
// 一件事只有一个入口：layout/order/hidden 在结构，geometry/skin/style 在形态，
// 文案/图标在内容，behavior 在行为；layout 与 elements 两段互不引用、互不写入。

type BlockKey = 'sessionList' | 'conversation' | 'composer' | 'context'
type MenuKey = 'tools' | 'autoMenu' | 'agentMenu' | 'modelMenu'
type BehaviorState = 'hover' | 'active'
type Draft = Record<string, any>

interface PartDef { key: string; label: string; kind: 'select' | 'text' | 'toggle'; options?: string[] }
interface ControlDef { id: string; label: string }

const props = defineProps<{
  blockType: string
  blockLabel?: string
  /** 兼容既有调用方（RightPanel）；四层模型不再提供基底预设下拉 */
  presetId?: string
  value?: object | null
}>()

const emit = defineEmits<{
  (e: 'update', payload: Record<string, unknown> | null): void
}>()

const BLOCK_LABELS: Record<BlockKey, string> = {
  sessionList: '会话列表',
  conversation: '主对话',
  composer: '输入栏',
  context: '上下文侧栏',
}

const BLOCK_ALIASES: Record<string, BlockKey> = {
  'canonical::session-list::1': 'sessionList',
  'canonical::sessionlist::1': 'sessionList',
  sessionlist: 'sessionList',
  'session-list': 'sessionList',
  'canonical::conversation::1': 'conversation',
  conversation: 'conversation',
  'canonical::composer::1': 'composer',
  composer: 'composer',
  'canonical::context::1': 'context',
  context: 'context',
}

const PART_OPTIONS = {
  head: ['default', 'title', 'tabs', 'menu', 'none'],
  welcome: ['hero', 'compact', 'ide', 'none'],
  composer: ['card', 'flat', 'ide', 'pill'],
  actions: ['inline', 'vertical', 'cards', 'progress'],
  empty: ['center', 'left', 'hidden'],
  density: ['compact', 'normal', 'spacious'],
  radius: ['none', 'sm', 'md', 'lg'],
} as const

const PARTS_BY_BLOCK: Record<BlockKey, PartDef[]> = {
  sessionList: [
    { key: 'head', label: '头部', kind: 'select', options: [...PART_OPTIONS.head] },
    { key: 'density', label: '密度', kind: 'select', options: [...PART_OPTIONS.density] },
    { key: 'radius', label: '圆角（零件）', kind: 'select', options: [...PART_OPTIONS.radius] },
    { key: 'brand', label: '品牌名', kind: 'text' },
    { key: 'nav', label: '导航区', kind: 'toggle' },
    { key: 'footer', label: '底栏', kind: 'toggle' },
    { key: 'barLabel', label: '栏标签', kind: 'text' },
  ],
  conversation: [
    { key: 'head', label: '头部', kind: 'select', options: [...PART_OPTIONS.head] },
    { key: 'welcome', label: '欢迎区', kind: 'select', options: [...PART_OPTIONS.welcome] },
    { key: 'actions', label: '动作区', kind: 'select', options: [...PART_OPTIONS.actions] },
    { key: 'empty', label: '空态', kind: 'select', options: [...PART_OPTIONS.empty] },
    { key: 'density', label: '密度', kind: 'select', options: [...PART_OPTIONS.density] },
    { key: 'radius', label: '圆角（零件）', kind: 'select', options: [...PART_OPTIONS.radius] },
    { key: 'brand', label: '品牌名', kind: 'text' },
    { key: 'footer', label: '底栏', kind: 'toggle' },
    { key: 'barLabel', label: '栏标签', kind: 'text' },
  ],
  composer: [
    { key: 'composer', label: '输入框', kind: 'select', options: [...PART_OPTIONS.composer] },
    { key: 'actions', label: '动作区', kind: 'select', options: [...PART_OPTIONS.actions] },
    { key: 'density', label: '密度', kind: 'select', options: [...PART_OPTIONS.density] },
    { key: 'radius', label: '圆角（零件）', kind: 'select', options: [...PART_OPTIONS.radius] },
    { key: 'brand', label: '品牌名', kind: 'text' },
    { key: 'footer', label: '底栏', kind: 'toggle' },
    { key: 'barLabel', label: '栏标签', kind: 'text' },
  ],
  context: [
    { key: 'head', label: '头部', kind: 'select', options: [...PART_OPTIONS.head] },
    { key: 'empty', label: '空态', kind: 'select', options: [...PART_OPTIONS.empty] },
    { key: 'density', label: '密度', kind: 'select', options: [...PART_OPTIONS.density] },
    { key: 'radius', label: '圆角（零件）', kind: 'select', options: [...PART_OPTIONS.radius] },
    { key: 'brand', label: '品牌名', kind: 'text' },
    { key: 'barLabel', label: '栏标签', kind: 'text' },
  ],
}

const CONTROLS_BY_BLOCK: Record<BlockKey, ControlDef[]> = {
  composer: [
    { id: 'plus', label: '更多（+）' },
    { id: 'autoApprove', label: '自动审批' },
    { id: 'agent', label: 'Agent' },
    { id: 'model', label: '模型' },
    { id: 'microphone', label: '语音' },
    { id: 'send', label: '发送' },
    { id: 'footer', label: '底栏' },
  ],
  sessionList: [
    { id: 'search', label: '搜索' },
    { id: 'new', label: '新建' },
    { id: 'nav', label: '导航' },
    { id: 'footer', label: '底栏' },
  ],
  conversation: [
    { id: 'header', label: '头部' },
    { id: 'welcome', label: '欢迎区' },
    { id: 'ideShortcuts', label: 'IDE 快捷键' },
    { id: 'empty', label: '空态' },
  ],
  context: [
    { id: 'quickActions', label: '快捷动作' },
    { id: 'files', label: '文件' },
    { id: 'tools', label: '工具' },
    { id: 'tabs', label: '标签页' },
    { id: 'empty', label: '空态' },
  ],
}

/** content 层文案键（与 parts.barLabel / controls[].label 不重叠，避免同一件事两个入口） */
const CONTENT_KEYS_BY_BLOCK: Record<BlockKey, string[]> = {
  sessionList: ['title', 'emptyText', 'searchPlaceholder', 'searchShortcut', 'newLabel', 'projectName', 'emptyTitle', 'emptyDetail'],
  conversation: ['title', 'emptyText', 'emptyTitle', 'emptyDetail', 'placeholder', 'approvalLabel', 'agentLabel', 'modelLabel'],
  composer: ['placeholder', 'sendLabel', 'approvalLabel', 'agentLabel', 'modelLabel'],
  context: ['title', 'emptyTitle', 'emptyDetail', 'searchPlaceholder'],
}

const MENU_BY_CONTROL: Record<string, MenuKey> = {
  plus: 'tools',
  autoApprove: 'autoMenu',
  agent: 'agentMenu',
  model: 'modelMenu',
}

const MENU_LABELS: Record<MenuKey, string> = {
  tools: '工具菜单（+）',
  autoMenu: '审批菜单',
  agentMenu: 'Agent 菜单',
  modelMenu: '模型菜单',
}

const ALIGN_OPTIONS = ['left', 'center', 'right']
const RADIUS_OPTIONS = ['none', 'sm', 'md', 'lg', 'xl', 'pill']
const BEHAVIOR_CURSORS = ['pointer', 'default', 'not-allowed', 'grab', 'text']
const BEHAVIOR_TRANSITIONS = ['', '90ms ease', '120ms ease', '150ms ease', '250ms ease']

function isRecord(v: unknown): v is Draft {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function clonePlain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

function normalizeValue(raw: unknown): Draft | null {
  const out = normalizeBlockAppearance(raw ?? null)
  return isRecord(out) ? out : null
}

function resolveBlockKey(input: unknown): BlockKey {
  const raw = String(input ?? '').trim().toLowerCase()
  return BLOCK_ALIASES[raw] ?? 'conversation'
}

const blockKey = computed<BlockKey>(() => resolveBlockKey(props.blockType))
const blockTitle = computed(() => (props.blockLabel && props.blockLabel.trim()) || BLOCK_LABELS[blockKey.value])

const draft = ref<Draft>({})
const varRows = ref<Array<{ key: string; value: string }>>([])
const behaviorVarRows = ref<Record<BehaviorState, Array<{ key: string; value: string }>>>({
  hover: [], active: [],
})
const elementPicker = ref('')
// A2 图标选择器：icons 唯一数据源取自 A1 图标池；面板开合按控件 key / content 键记录
const iconPool: string[] = listIconPool('all')
const iconPickerFor = ref('')
const contentIconPickerFor = ref('')
const contentPicker = ref('')
const addedContentKeys = ref<string[]>([])
// C2 菜单面板的子菜单搜索开关：契约无持久字段，作为组件本地状态承接 update:search
const menuSearch = ref<Record<MenuKey, boolean>>({ tools: false, autoMenu: false, agentMenu: false, modelMenu: false })

// T3 模板库 UI 状态
const templateName = ref('')
const templates = ref<AppearanceTemplate[]>([])
const selectedTemplateId = ref('')
const templateStatus = ref('')
const templateDroppedKeys = ref<string[]>([])
let lastEmitted = ''

function syncLocalRows() {
  const style = draft.value.style
  const vars = isRecord(style) && isRecord(style.vars) ? (style.vars as Draft) : {}
  varRows.value = Object.keys(vars).map((key) => ({ key, value: String(vars[key]) }))
  for (const state of BEHAVIOR_STATES as BehaviorState[]) {
    const behaviorState = isRecord(draft.value.behavior) ? draft.value.behavior[state] : null
    const bVars = isRecord(behaviorState) && isRecord(behaviorState.vars) ? (behaviorState.vars as Draft) : {}
    behaviorVarRows.value[state] = Object.keys(bVars).map((key) => ({ key, value: String(bVars[key]) }))
  }
}

function applyExternal(raw: unknown) {
  const norm = normalizeValue(raw)
  draft.value = norm ? clonePlain(norm) : {}
  syncLocalRows()
}

applyExternal(props.value)
lastEmitted = JSON.stringify(normalizeValue(props.value) ?? null)
templates.value = listAppearanceTemplates()
if (templates.value.length) selectedTemplateId.value = templates.value[0].id

watch(
  () => props.value,
  (next) => {
    const norm = normalizeValue(next)
    const snap = JSON.stringify(norm ?? null)
    // 自己刚上抛的回声不覆盖本地草稿（保留正在输入的中间态，如空白菜单项）
    if (snap === lastEmitted) return
    lastEmitted = snap
    draft.value = norm ? clonePlain(norm) : {}
    syncLocalRows()
  },
  { deep: true },
)

function commit() {
  const out = normalizeBlockAppearance(clonePlain(isRecord(draft.value) ? draft.value : {}))
  const payload = isRecord(out) ? (out as unknown as Record<string, unknown>) : null
  lastEmitted = JSON.stringify(payload)
  emit('update', payload)
}

function ensureRecord(base: Draft, key: string): Draft {
  if (!isRecord(base[key])) base[key] = {}
  return base[key] as Draft
}

function eventValue(e: Event): string {
  const target = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null
  return target ? String(target.value ?? '') : ''
}

function eventChecked(e: Event): boolean {
  const target = e.target as HTMLInputElement | null
  return !!(target && target.checked)
}

/* ── T3 模板库：存 / 取 / 套用 ────────────────────────────── */
function refreshTemplates(preferId?: string) {
  templates.value = listAppearanceTemplates()
  if (preferId && templates.value.some((t) => t.id === preferId)) selectedTemplateId.value = preferId
  else if (!templates.value.some((t) => t.id === selectedTemplateId.value)) {
    selectedTemplateId.value = templates.value[0]?.id ?? ''
  }
}

function onTemplateSave() {
  const name = templateName.value.trim() || `${blockTitle.value} 模板`
  const existing = templates.value.find((t) => t.name === name)
  const payload = normalizeBlockAppearance(clonePlain(isRecord(draft.value) ? draft.value : {}))
  const saved = saveAppearanceTemplate({
    id: existing?.id ?? `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    descriptor: payload ?? {},
  })
  if (!saved) {
    templateStatus.value = '保存失败：模板名或描述符不合法'
    return
  }
  refreshTemplates(saved.id)
  templateName.value = ''
  templateDroppedKeys.value = []
  templateStatus.value = `已存模板「${saved.name}」`
}

function onTemplateList() {
  refreshTemplates()
  templateStatus.value = templates.value.length ? `已取回 ${templates.value.length} 个模板` : '模板库为空'
}

function onTemplateApply() {
  const result = applyAppearanceTemplate(selectedTemplateId.value, props.blockType)
  if (!result.ok) {
    templateStatus.value = result.reason || '套用失败：模板不存在'
    templateDroppedKeys.value = []
    return
  }
  const next = normalizeValue(result.descriptor)
  draft.value = next ? clonePlain(next) : {}
  syncLocalRows()
  templateDroppedKeys.value = [...result.droppedKeys]
  templateStatus.value = result.droppedKeys.length
    ? `已套用模板，丢弃 ${result.droppedKeys.length} 项不适用键`
    : '已套用模板，无丢弃项'
  commit()
}

/* ── 形态层：皮肤具名档位 + 积木零件 ──────────────────────── */
const partDefs = computed<PartDef[]>(() => PARTS_BY_BLOCK[blockKey.value])
const skinValue = computed(() => (typeof draft.value.skin === 'string' ? draft.value.skin : ''))

function onSkinTierChange(e: Event) {
  const v = eventValue(e)
  if ((SKIN_ENUMS as readonly string[]).includes(v)) draft.value.skin = v
  else delete draft.value.skin
  commit()
}

function partString(key: string): string {
  const parts = draft.value.parts
  if (!isRecord(parts)) return ''
  const v = parts[key]
  return typeof v === 'string' ? v : ''
}

function partBool(key: string): boolean {
  const parts = draft.value.parts
  if (!isRecord(parts)) return false
  return parts[key] === true
}

function onPartSelect(key: string, e: Event) {
  const v = eventValue(e)
  const parts = ensureRecord(draft.value, 'parts')
  if (v) parts[key] = v
  else delete parts[key]
  commit()
}

function onPartText(key: string, e: Event) {
  const v = eventValue(e)
  const parts = ensureRecord(draft.value, 'parts')
  if (v) parts[key] = v
  else delete parts[key]
  commit()
}

function onPartToggle(key: string, e: Event) {
  const parts = ensureRecord(draft.value, 'parts')
  parts[key] = eventChecked(e)
  commit()
}

/* ── 结构层：控件顺序与显隐 / 内容层：控件文案与图标 ───────── */
const controlDefs = computed<ControlDef[]>(() => CONTROLS_BY_BLOCK[blockKey.value])
const controlIds = computed(() => controlDefs.value.map((c) => c.id))

const effectiveOrder = computed<string[]>(() => {
  const saved = Array.isArray(draft.value.order)
    ? (draft.value.order as unknown[]).filter((x): x is string => typeof x === 'string')
    : []
  const ids = controlIds.value
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of saved) {
    if (ids.includes(id) && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  for (const id of ids) if (!seen.has(id)) out.push(id)
  return out
})

const orderedControls = computed<ControlDef[]>(() =>
  effectiveOrder.value
    .map((id) => controlDefs.value.find((c) => c.id === id))
    .filter((c): c is ControlDef => !!c),
)

function controlKey(id: string): string {
  return `${blockKey.value}.${id}`
}

function controlState(id: string): Draft {
  const controls = draft.value.controls
  if (!isRecord(controls)) return {}
  const item = controls[id]
  return isRecord(item) ? item : {}
}

function ensureControl(id: string): Draft {
  const controls = ensureRecord(draft.value, 'controls')
  if (!isRecord(controls[id])) controls[id] = {}
  return controls[id] as Draft
}

function controlVisible(id: string): boolean {
  return controlState(id).visible !== false
}

function controlLabel(id: string): string {
  const v = controlState(id).label
  return typeof v === 'string' ? v : ''
}

function controlIcon(id: string): string {
  const v = controlState(id).icon
  return typeof v === 'string' ? v : ''
}

function onControlVisible(id: string, e: Event) {
  ensureControl(id).visible = eventChecked(e)
  commit()
}

function onControlLabel(id: string, e: Event) {
  const v = eventValue(e)
  const item = ensureControl(id)
  if (v) item.label = v
  else delete item.label
  commit()
}

function onControlIcon(id: string, e: Event) {
  const v = eventValue(e)
  const item = ensureControl(id)
  if (v) item.icon = v
  else delete item.icon
  commit()
}

/* ── A2 图标选择器（回写 control.icon / content.icons）─────── */
function toggleIconPicker(id: string) {
  contentIconPickerFor.value = ''
  iconPickerFor.value = iconPickerFor.value === id ? '' : id
}

function toggleContentIconPicker(key: string) {
  iconPickerFor.value = ''
  contentIconPickerFor.value = contentIconPickerFor.value === key ? '' : key
}

function closeIconPicker() {
  iconPickerFor.value = ''
  contentIconPickerFor.value = ''
}

function onIconPick(id: string, value: string) {
  const v = typeof value === 'string' ? value.trim() : ''
  const item = ensureControl(id)
  if (v) item.icon = v
  else delete item.icon
  iconPickerFor.value = ''
  commit()
}

/* ── 菜单：结构管顺序/显隐/增删/id，内容管文字 ────────────── */
function menuAttr(controlId: string): string {
  return MENU_BY_CONTROL[controlId] ?? ''
}

function menuRowAttr(controlId: string, idx: number): string {
  return `${MENU_BY_CONTROL[controlId] ?? ''}.${idx}`
}

function menuTitleFor(controlId: string): string {
  const mk = MENU_BY_CONTROL[controlId]
  return mk ? MENU_LABELS[mk] : ''
}

function menuList(menuKey: MenuKey): Draft[] {
  const menus = draft.value.menus
  if (!isRecord(menus)) return []
  const list = menus[menuKey]
  return Array.isArray(list) ? (list as Draft[]) : []
}

function ensureMenuList(menuKey: MenuKey): Draft[] {
  const menus = ensureRecord(draft.value, 'menus')
  if (!Array.isArray(menus[menuKey])) menus[menuKey] = []
  return menus[menuKey] as Draft[]
}

function menuRowsFor(controlId: string): Draft[] {
  const mk = MENU_BY_CONTROL[controlId]
  return mk ? menuList(mk) : []
}

function menuText(item: Draft, field: string): string {
  const v = item ? item[field] : ''
  return typeof v === 'string' ? v : ''
}

function addMenuForControl(controlId: string) {
  const mk = MENU_BY_CONTROL[controlId]
  if (!mk) return
  ensureMenuList(mk).push({ id: '', label: '' })
  commit()
}

function removeMenuForControl(controlId: string, index: number) {
  const mk = MENU_BY_CONTROL[controlId]
  if (!mk) return
  const list = ensureMenuList(mk)
  if (index < 0 || index >= list.length) return
  list.splice(index, 1)
  if (!list.length) {
    const menus = draft.value.menus
    if (isRecord(menus)) delete menus[mk]
  }
  commit()
}

function updateMenuForControl(controlId: string, index: number, field: 'id' | 'label' | 'description' | 'group', e: Event) {
  const mk = MENU_BY_CONTROL[controlId]
  if (!mk) return
  const list = ensureMenuList(mk)
  const item = list[index]
  if (!isRecord(item)) return
  const v = eventValue(e)
  if ((field === 'description' || field === 'group') && !v) delete item[field]
  else item[field] = v
  commit()
}

/* ── C1 输入栏槽位网格（只写 layout.slots，不触碰 elements）── */
const isComposer = computed(() => blockKey.value === 'composer')
const composerControls = computed<string[]>(() => [...COMPOSER_CONTROL_IDS])
const composerLayout = computed<unknown>(() => (isRecord(draft.value.layout) ? draft.value.layout : null))

function onComposerLayoutUpdate(next: { slots: Array<{ id: string; control?: string }> } | null) {
  if (next && Array.isArray(next.slots) && next.slots.length) {
    const layout = ensureRecord(draft.value, 'layout')
    layout.slots = next.slots.map((slot) => (
      slot.control ? { id: slot.id, control: slot.control } : { id: slot.id }
    ))
  } else {
    const layout = draft.value.layout
    if (isRecord(layout)) {
      delete layout.slots
      if (!Object.keys(layout).length) delete draft.value.layout
    }
  }
  commit()
}

/* ── C2 菜单顺序面板（按 id 合并回 draft.menus，保留扩展字段）── */
const menusModel = computed<Record<string, unknown> | null>(() => (
  isRecord(draft.value.menus) ? (draft.value.menus as Record<string, unknown>) : null
))

function mergeMenuOrderList(current: unknown[], ordered: unknown[]): unknown[] {
  const indexById = new Map<string, number>()
  current.forEach((item, idx) => {
    if (!isRecord(item)) return
    const id = typeof item.id === 'string' ? item.id : ''
    if (!id || indexById.has(id)) return
    indexById.set(id, idx)
  })
  const used = new Set<number>()
  const next: unknown[] = []
  for (const entry of ordered) {
    if (!isRecord(entry)) continue
    const id = typeof entry.id === 'string' ? entry.id : ''
    const idx = id ? indexById.get(id) : undefined
    if (idx === undefined || used.has(idx)) continue
    const base = current[idx]
    if (!isRecord(base)) continue
    used.add(idx)
    const merged = clonePlain(base) as Draft
    if (typeof entry.visible === 'boolean') merged.visible = entry.visible
    if (typeof entry.disabled === 'boolean') merged.disabled = entry.disabled
    next.push(merged)
  }
  current.forEach((item, idx) => {
    if (!used.has(idx)) next.push(item)
  })
  return next
}

function onMenuOrderUpdate(payload: Record<string, unknown> | null) {
  if (!isRecord(payload)) return
  let changed = false
  for (const key of MENU_ORDER_KEYS as readonly MenuKey[]) {
    const ordered = payload[key]
    if (!Array.isArray(ordered)) continue
    const menus = ensureRecord(draft.value, 'menus')
    const current = Array.isArray(menus[key]) ? (menus[key] as unknown[]) : []
    menus[key] = mergeMenuOrderList(current, ordered)
    changed = true
  }
  if (changed) commit()
}

function onMenuSearchUpdate(next: Record<MenuKey, boolean>) {
  menuSearch.value = {
    tools: next.tools === true,
    autoMenu: next.autoMenu === true,
    agentMenu: next.agentMenu === true,
    modelMenu: next.modelMenu === true,
  }
}

/* ── 内容层：content.labels / content.icons ───────────────── */
const contentKeys = computed(() => CONTENT_KEYS_BY_BLOCK[blockKey.value])
const contentRows = computed(() => {
  const content = isRecord(draft.value.content) ? draft.value.content : {}
  const keys = new Set<string>(addedContentKeys.value.filter((k) => contentKeys.value.includes(k)))
  for (const mapKey of CONTENT_MAP_KEYS) {
    const map = content[mapKey]
    if (isRecord(map)) for (const key of Object.keys(map)) keys.add(key)
  }
  return [...keys]
})

function addContentRow() {
  const key = contentPicker.value
  if (!key || !contentKeys.value.includes(key)) return
  if (!addedContentKeys.value.includes(key)) addedContentKeys.value.push(key)
  contentPicker.value = ''
}

function removeContentRow(key: string) {
  addedContentKeys.value = addedContentKeys.value.filter((k) => k !== key)
  const content = draft.value.content
  if (!isRecord(content)) return
  for (const mapKey of CONTENT_MAP_KEYS) {
    const map = content[mapKey]
    if (isRecord(map)) delete map[key]
  }
  if (CONTENT_MAP_KEYS.every((mapKey) => !isRecord(content[mapKey]) || !Object.keys(content[mapKey]).length)) {
    delete draft.value.content
  }
  commit()
}

function contentField(mapKey: 'labels' | 'icons', key: string): string {
  const content = draft.value.content
  if (!isRecord(content) || !isRecord(content[mapKey])) return ''
  const v = content[mapKey][key]
  return typeof v === 'string' ? v : ''
}

function setContentField(mapKey: 'labels' | 'icons', key: string, e: Event) {
  const v = eventValue(e)
  const content = ensureRecord(draft.value, 'content')
  const map = ensureRecord(content, mapKey)
  if (v) map[key] = v
  else delete map[key]
  if (!Object.keys(map).length) delete content[mapKey]
  if (!Object.keys(content).length) delete draft.value.content
  commit()
}

function onContentIconPick(key: string, value: string) {
  setContentField('icons', key, { target: { value } } as unknown as Event)
  contentIconPickerFor.value = ''
}

/* ── 元素级覆盖（结构：显隐 / 形态：形状·几何 / 内容：文字 / 样式逃生舱：CSS）── */
const ELEMENT_LABELS: Record<string, string> = {
  'window.frame': '窗口外框',
  'window.header': '窗口标题栏',
  'window.footer': '窗口底栏',
  'session.list': '会话列表',
  'session.item': '会话条目',
  'session.nav': '会话导航',
  'conversation.welcome': '欢迎区',
  'conversation.empty': '空态区',
  'conversation.suggestion': '建议 chips',
  'composer.frame': '输入外框',
  'composer.row': '输入工具行',
  'composer.input': '输入框',
  'composer.btn.attach': '附件按钮',
  'composer.btn.model': '模型按钮',
  'composer.btn.tools': '工具（+）按钮',
  'composer.btn.agent': 'Agent 按钮',
  'composer.btn.send': '发送按钮',
  'composer.btn.mic': '语音按钮',
  'composer.btn.auto': '审批按钮',
  'menu.tools': '工具菜单',
  'menu.tools.item': '工具菜单项',
  'menu.tools.sub': '工具子菜单',
  'menu.model': '模型菜单',
  'menu.model.item': '模型菜单项',
  'menu.model.group': '模型菜单分组',
  'menu.model.sub': '模型子菜单',
  'menu.agent': 'Agent 菜单',
  'menu.agent.item': 'Agent 菜单项',
  'menu.agent.sub': 'Agent 子菜单',
  'menu.auto': '审批菜单',
  'menu.auto.item': '审批菜单项',
  'tabs.main': '主标签栏',
  'tabs.item': '标签项',
  'context.panel': '上下文面板',
  'context.action': '上下文动作',
}

const ELEMENT_AREAS: Array<{ id: string; label: string }> = [
  { id: 'window', label: '窗口' },
  { id: 'session', label: '会话列表' },
  { id: 'conversation', label: '主对话' },
  { id: 'composer', label: '输入栏' },
  { id: 'menu', label: '下拉菜单' },
  { id: 'tabs', label: '标签' },
  { id: 'context', label: '上下文侧栏' },
]

function elementsInArea(areaId: string): string[] {
  return (ELEMENT_IDS as string[]).filter((id) => id.split('.')[0] === areaId)
}

function elementLabel(id: string): string {
  return ELEMENT_LABELS[id] || id
}

const elementDraft = computed<Draft>(() => {
  const elements = draft.value.elements
  return isRecord(elements) ? elements : {}
})

const elementRows = computed(() => Object.keys(elementDraft.value).filter((id) => isRecord((elementDraft.value as Draft)[id])))

const elementShapeOptions = computed(() => (id: string) => {
  const list = (ELEMENT_SHAPE_ENUMS as Record<string, string[]>)[id]
  return Array.isArray(list) ? list : []
})

function elementEntry(id: string): Draft {
  const entry = (elementDraft.value as Draft)[id]
  return isRecord(entry) ? entry : {}
}

function ensureElementEntry(id: string): Draft {
  const elements = ensureRecord(draft.value, 'elements')
  if (!isRecord(elements[id])) elements[id] = {}
  return elements[id] as Draft
}

function elementShape(id: string): string {
  const v = elementEntry(id).shape
  return typeof v === 'string' ? v : ''
}

function elementVisible(id: string): boolean {
  return elementEntry(id).visible !== false
}

function elementGeometry(id: string, field: 'height' | 'width'): string {
  const geometry = elementEntry(id).geometry
  if (!isRecord(geometry)) return ''
  const v = geometry[field]
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
}

function elementTextValue(id: string, field: 'label' | 'title' | 'placeholder'): string {
  const text = elementEntry(id).text
  if (!isRecord(text)) return ''
  const v = text[field]
  return typeof v === 'string' ? v : ''
}

function elementCssValue(id: string): string {
  const style = elementEntry(id).style
  return isRecord(style) && typeof style.css === 'string' ? style.css : ''
}

function addElementRow(id: string) {
  if (!id || !(ELEMENT_IDS as string[]).includes(id)) return
  const elements = ensureRecord(draft.value, 'elements')
  if (!isRecord(elements[id])) elements[id] = {}
  commit()
}

function removeElementRow(id: string) {
  const elements = draft.value.elements
  if (!isRecord(elements)) return
  delete elements[id]
  if (!Object.keys(elements).length) delete draft.value.elements
  commit()
}

function onElementShape(id: string, e: Event) {
  const v = eventValue(e)
  const entry = ensureElementEntry(id)
  if (v) entry.shape = v
  else delete entry.shape
  commit()
}

function onElementVisible(id: string, e: Event) {
  const on = eventChecked(e)
  const entry = ensureElementEntry(id)
  if (on) delete entry.visible
  else entry.visible = false
  commit()
}

function onElementGeometry(id: string, field: 'height' | 'width', e: Event) {
  const v = eventValue(e).trim()
  const entry = ensureElementEntry(id)
  const geometry = isRecord(entry.geometry) ? entry.geometry : {}
  if (v) geometry[field] = v
  else delete geometry[field]
  if (Object.keys(geometry).length) entry.geometry = geometry
  else delete entry.geometry
  commit()
}

function onElementText(id: string, field: 'label' | 'title' | 'placeholder', e: Event) {
  const v = eventValue(e)
  const entry = ensureElementEntry(id)
  const text = isRecord(entry.text) ? entry.text : {}
  if (v) text[field] = v
  else delete text[field]
  if (Object.keys(text).length) entry.text = text
  else delete entry.text
  commit()
}

function onElementCss(id: string, e: Event) {
  const v = eventValue(e)
  const entry = ensureElementEntry(id)
  const style = isRecord(entry.style) ? entry.style : {}
  if (v) style.css = v
  else delete style.css
  if (Object.keys(style).length) entry.style = style
  else delete entry.style
  commit()
}

/* ── 形态层：整块对齐 / 尺寸 / 间距 / 内边距 / 圆角 ────────── */
function sizeText(v: unknown): string {
  if (typeof v === 'number') return String(v)
  return typeof v === 'string' ? v : ''
}

function parseSize(raw: string): number | string | undefined {
  const v = raw.trim()
  if (!v) return undefined
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return Number(v)
  return v
}

function layoutField(key: string): string {
  const layout = draft.value.layout
  if (!isRecord(layout)) return ''
  return sizeText(layout[key])
}

function geometryField(key: string): string {
  const geometry = draft.value.geometry
  if (!isRecord(geometry)) return ''
  return sizeText(geometry[key])
}

function setLayoutField(key: string, value: unknown) {
  if (value === undefined) {
    const layout = draft.value.layout
    if (isRecord(layout)) delete layout[key]
  } else {
    ensureRecord(draft.value, 'layout')[key] = value
  }
  commit()
}

function setGeometryField(key: string, value: unknown) {
  if (value === undefined) {
    const geometry = draft.value.geometry
    if (isRecord(geometry)) delete geometry[key]
  } else {
    ensureRecord(draft.value, 'geometry')[key] = value
  }
  commit()
}

const alignValue = computed(() => layoutField('align'))
const gapValue = computed(() => layoutField('gap'))
const paddingValue = computed(() => layoutField('padding'))
const heightValue = computed(() => geometryField('height'))
const radiusValue = computed(() => geometryField('radius'))
const radiusSelectValue = computed(() => (RADIUS_OPTIONS.includes(radiusValue.value) ? radiusValue.value : ''))
const radiusCustomValue = computed(() => (radiusSelectValue.value ? '' : radiusValue.value))

function onAlignChange(e: Event) {
  setLayoutField('align', eventValue(e) || undefined)
}

function onGapInput(e: Event) {
  setLayoutField('gap', parseSize(eventValue(e)))
}

function onPaddingInput(e: Event) {
  setLayoutField('padding', parseSize(eventValue(e)))
}

function onRadiusSelect(e: Event) {
  setGeometryField('radius', eventValue(e) || undefined)
}

function onRadiusCustom(e: Event) {
  setGeometryField('radius', eventValue(e).trim() || undefined)
}

function onHeightInput(e: Event) {
  setGeometryField('height', parseSize(eventValue(e)))
}

/* ── 形态层逃生舱：CSS 变量 + 裸 CSS ──────────────────────── */
const cssValue = computed(() => {
  const style = draft.value.style
  return isRecord(style) && typeof style.css === 'string' ? style.css : ''
})

function syncVarsToDraft() {
  const rows = varRows.value.filter((row) => row.key.trim() !== '')
  if (rows.length) {
    const vars: Record<string, string> = {}
    for (const row of rows) vars[row.key.trim()] = row.value
    ensureRecord(draft.value, 'style').vars = vars
  } else {
    const style = draft.value.style
    if (isRecord(style)) delete style.vars
  }
  commit()
}

function addVarRow() {
  varRows.value.push({ key: '', value: '' })
}

function updateVarKey(index: number, e: Event) {
  const row = varRows.value[index]
  if (!row) return
  row.key = eventValue(e)
  syncVarsToDraft()
}

function updateVarValue(index: number, e: Event) {
  const row = varRows.value[index]
  if (!row) return
  row.value = eventValue(e)
  syncVarsToDraft()
}

function removeVarRow(index: number) {
  varRows.value.splice(index, 1)
  syncVarsToDraft()
}

function onCssInput(e: Event) {
  const v = eventValue(e)
  const style = ensureRecord(draft.value, 'style')
  if (v) style.css = v
  else delete style.css
  commit()
}

/* ── 行为层：悬停 / 点击态 ────────────────────────────────── */
const behaviorStates = BEHAVIOR_STATES as readonly BehaviorState[]

function behaviorStateOf(state: BehaviorState): Draft {
  const behavior = draft.value.behavior
  return isRecord(behavior) && isRecord(behavior[state]) ? (behavior[state] as Draft) : {}
}

function behaviorField(state: BehaviorState, key: string): string {
  const v = behaviorStateOf(state)[key]
  return typeof v === 'number' ? String(v) : typeof v === 'string' ? v : ''
}

function ensureBehaviorState(state: BehaviorState): Draft {
  const behavior = ensureRecord(draft.value, 'behavior')
  if (!isRecord(behavior[state])) behavior[state] = {}
  return behavior[state] as Draft
}

function setBehaviorField(state: BehaviorState, key: string, value: unknown) {
  const target = ensureBehaviorState(state)
  if (value === undefined) delete target[key]
  else target[key] = value
  if (!Object.keys(target).length) {
    const behavior = draft.value.behavior
    if (isRecord(behavior)) {
      delete behavior[state]
      if (!Object.keys(behavior).length) delete draft.value.behavior
    }
  }
  commit()
}

function onBehaviorEnabled(state: BehaviorState, e: Event) {
  setBehaviorField(state, 'enabled', eventChecked(e))
}

function onBehaviorNumber(state: BehaviorState, key: 'opacity' | 'scale', e: Event) {
  const raw = eventValue(e).trim()
  const num = Number(raw)
  setBehaviorField(state, key, raw !== '' && Number.isFinite(num) ? num : undefined)
}

function onBehaviorText(state: BehaviorState, key: 'transition' | 'cursor', e: Event) {
  const v = eventValue(e)
  setBehaviorField(state, key, v || undefined)
}

function syncBehaviorVarsToDraft(state: BehaviorState) {
  const rows = behaviorVarRows.value[state].filter((row) => row.key.trim() !== '')
  if (rows.length) {
    const vars: Record<string, string> = {}
    for (const row of rows) vars[row.key.trim()] = row.value
    ensureBehaviorState(state).vars = vars
  } else {
    const target = behaviorStateOf(state)
    if (isRecord(target)) delete target.vars
  }
  commit()
}

function addBehaviorVarRow(state: BehaviorState) {
  behaviorVarRows.value[state].push({ key: '', value: '' })
}

function updateBehaviorVar(state: BehaviorState, index: number, field: 'key' | 'value', e: Event) {
  const row = behaviorVarRows.value[state][index]
  if (!row) return
  row[field] = eventValue(e)
  syncBehaviorVarsToDraft(state)
}

function removeBehaviorVarRow(state: BehaviorState, index: number) {
  behaviorVarRows.value[state].splice(index, 1)
  syncBehaviorVarsToDraft(state)
}

function onReset() {
  draft.value = {}
  varRows.value = []
  behaviorVarRows.value = { hover: [], active: [] }
  iconPickerFor.value = ''
  contentIconPickerFor.value = ''
  addedContentKeys.value = []
  menuSearch.value = { tools: false, autoMenu: false, agentMenu: false, modelMenu: false }
  templateDroppedKeys.value = []
  templateStatus.value = ''
  lastEmitted = JSON.stringify(null)
  emit('update', null)
}
</script>

<template>
  <section class="block-appearance-editor" data-block-appearance-editor :data-bae-block="blockKey">
    <header class="bae-head">
      <span class="bae-title">{{ blockTitle }} · 外观编辑</span>
      <button type="button" class="bae-btn" data-bae-reset @click="onReset">重置为预设默认</button>
    </header>

    <div class="bae-templates" data-bae-templates>
      <div class="bae-templates__row">
        <input
          class="bae-templates__name"
          data-bae-template-name
          :value="templateName"
          placeholder="模板名"
          @input="templateName = eventValue($event)"
        />
        <button type="button" class="bae-btn" data-bae-template-save @click="onTemplateSave">存模板</button>
        <button type="button" class="bae-btn" data-bae-template-list @click="onTemplateList">取模板</button>
      </div>
      <div class="bae-templates__row">
        <select data-bae-template-select :value="selectedTemplateId" @change="selectedTemplateId = eventValue($event)">
          <option value="" disabled>选择模板…</option>
          <option v-for="tpl in templates" :key="tpl.id" :value="tpl.id">{{ tpl.name }}</option>
        </select>
        <button type="button" class="bae-btn" data-bae-template-apply @click="onTemplateApply">套用模板</button>
      </div>
      <div v-if="templateStatus" class="bae-templates__status" data-bae-template-status>{{ templateStatus }}</div>
      <div v-if="templateDroppedKeys.length" class="bae-templates__dropped" data-bae-template-dropped>
        <span class="bae-templates__dropped-title">被丢弃的不适用键：</span>
        <span
          v-for="key in templateDroppedKeys"
          :key="key"
          class="bae-templates__dropped-key"
          :data-bae-dropped-key="key"
        >{{ key }}</span>
      </div>
    </div>

    <!-- 1. 结构层：它在哪、谁先谁后、要不要出现 -->
    <div class="bae-section" data-bae-section="structure">
      <span class="bae-section__title">结构 · 零件 / 顺序 / 显隐 / 槽位 / 菜单顺序</span>
      <div class="bae-grid">
        <template v-for="p in partDefs" :key="p.key">
          <div v-if="p.kind === 'toggle'" class="bae-field bae-field--check">
            <input
              type="checkbox"
              :data-bae-part="p.key"
              :checked="partBool(p.key)"
              @change="onPartToggle(p.key, $event)"
            />
            <span>{{ p.label }}</span>
          </div>
          <label v-else-if="p.kind === 'select'" class="bae-field">
            <span>{{ p.label }}</span>
            <select :data-bae-part="p.key" :value="partString(p.key)" @change="onPartSelect(p.key, $event)">
              <option value="">默认</option>
              <option v-for="opt in p.options || []" :key="opt" :value="opt">{{ opt }}</option>
            </select>
          </label>
          <label v-else class="bae-field">
            <span>{{ p.label }}</span>
            <input :data-bae-part="p.key" :value="partString(p.key)" @input="onPartText(p.key, $event)" />
          </label>
        </template>
      </div>

      <div
        v-for="c in orderedControls"
        :key="c.id"
        class="bae-control"
        :data-bae-control="controlKey(c.id)"
        :data-bae-control-state="controlVisible(c.id) ? 'on' : 'off'"
      >
        <div class="bae-control__main">
          <label class="bae-check" :title="c.label">
            <input
              type="checkbox"
              :data-bae-visible="controlKey(c.id)"
              :checked="controlVisible(c.id)"
              @change="onControlVisible(c.id, $event)"
            />
            <span class="bae-control__name">{{ c.label }}</span>
          </label>
        </div>
        <div v-if="menuAttr(c.id)" class="bae-menu" :data-bae-menu="menuAttr(c.id)">
          <div class="bae-menu__head">
            <span>{{ menuTitleFor(c.id) }} · 顺序 / 显隐</span>
            <button
              type="button"
              class="bae-btn"
              :data-bae-menu-add="menuAttr(c.id)"
              @click="addMenuForControl(c.id)"
            >+ 添加菜单项</button>
          </div>
          <div
            v-for="(item, idx) in menuRowsFor(c.id)"
            :key="idx"
            class="bae-menu__row"
            :data-bae-menu-item="menuRowAttr(c.id, idx)"
          >
            <input
              :data-bae-menu-id="menuRowAttr(c.id, idx)"
              :value="menuText(item, 'id')"
              placeholder="id"
              @input="updateMenuForControl(c.id, idx, 'id', $event)"
            />
            <button
              type="button"
              class="bae-btn bae-btn--icon"
              :data-bae-menu-remove="menuRowAttr(c.id, idx)"
              title="删除菜单项"
              aria-label="删除菜单项"
              @click="removeMenuForControl(c.id, idx)"
            >×</button>
          </div>
        </div>
      </div>

      <ComposerSlotGrid
        v-if="isComposer"
        :layout="composerLayout"
        :controls="composerControls"
        title="输入栏槽位（6 列）"
        @update:model-value="onComposerLayoutUpdate"
      />

      <MenuOrderPanel
        v-if="isComposer"
        :model-value="menusModel"
        :search="menuSearch"
        title="菜单顺序与显隐"
        @update:model-value="onMenuOrderUpdate"
        @update:search="onMenuSearchUpdate"
      />

      <div class="bae-sub">
        <span class="bae-sub__title">元素覆盖对象与显隐（位置调整请用输入栏槽位格子）</span>
        <div class="bae-elements-add">
          <select data-bae-element-picker v-model="elementPicker">
            <option value="" disabled>选择元素…</option>
            <optgroup v-for="area in ELEMENT_AREAS" :key="area.id" :label="area.label">
              <option
                v-for="id in elementsInArea(area.id)"
                :key="id"
                :value="id"
              >{{ elementLabel(id) }}</option>
            </optgroup>
          </select>
          <button type="button" class="bae-btn" data-bae-element-add @click="addElementRow(elementPicker); elementPicker = ''">添加</button>
        </div>
        <div
          v-for="id in elementRows"
          :key="id"
          class="bae-element"
          :data-bae-element="id"
        >
          <div class="bae-element__head">
            <span class="bae-element__name" :title="id">{{ elementLabel(id) }}</span>
            <button
              type="button"
              class="bae-btn bae-btn--icon"
              :data-bae-element-remove="id"
              title="移除此元素覆盖"
              aria-label="移除此元素覆盖"
              @click="removeElementRow(id)"
            >×</button>
          </div>
          <label class="bae-field bae-field--check">
            <input
              type="checkbox"
              :data-bae-element-visible="id"
              :checked="elementVisible(id)"
              @change="onElementVisible(id, $event)"
            />
            <span>显示</span>
          </label>
        </div>
      </div>
    </div>

    <!-- 2. 形态层：多大、多圆、多密、什么色 -->
    <div class="bae-section" data-bae-section="form">
      <span class="bae-section__title">形态 · 皮肤档位 / 尺寸 / 间距 / 圆角 / 整块对齐</span>
      <div class="bae-grid">
        <label class="bae-field">
          <span>皮肤档位</span>
          <select
            data-bae-skin-tier
            :value="skinValue"
            @change="onSkinTierChange"
          >
            <option value="">默认</option>
            <option v-for="tier in SKIN_ENUMS" :key="tier" :value="tier">{{ tier }}</option>
          </select>
        </label>
        <label class="bae-field">
          <span>整块对齐</span>
          <select data-bae-align :value="alignValue" @change="onAlignChange">
            <option value="">默认</option>
            <option v-for="a in ALIGN_OPTIONS" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>
        <label class="bae-field">
          <span>间距</span>
          <input data-bae-gap :value="gapValue" placeholder="如 12 或 12px" @input="onGapInput" />
        </label>
        <label class="bae-field">
          <span>内边距</span>
          <input data-bae-padding :value="paddingValue" placeholder="如 8px 12px" @input="onPaddingInput" />
        </label>
        <label class="bae-field">
          <span>高度</span>
          <input data-bae-height :value="heightValue" placeholder="如 44px" @input="onHeightInput" />
        </label>
        <label class="bae-field">
          <span>圆角</span>
          <select data-bae-radius :value="radiusSelectValue" @change="onRadiusSelect">
            <option value="">默认</option>
            <option v-for="r in RADIUS_OPTIONS" :key="r" :value="r">{{ r }}</option>
          </select>
        </label>
        <label class="bae-field">
          <span>自定义圆角</span>
          <input data-bae-radius-custom :value="radiusCustomValue" placeholder="如 10px" @input="onRadiusCustom" />
        </label>
      </div>

      <div v-if="elementRows.length" class="bae-sub">
        <span class="bae-sub__title">元素形状与几何</span>
        <div
          v-for="id in elementRows"
          :key="id"
          class="bae-element"
          :data-bae-form-element="id"
        >
          <span class="bae-element__name" :title="id">{{ elementLabel(id) }}</span>
          <div class="bae-element__fields">
            <label v-if="elementShapeOptions(id).length" class="bae-field">
              <span>形状</span>
              <select :data-bae-element-shape="id" :value="elementShape(id)" @change="onElementShape(id, $event)">
                <option value="">跟随签名</option>
                <option v-for="shape in elementShapeOptions(id)" :key="shape" :value="shape">{{ shape }}</option>
              </select>
            </label>
            <label class="bae-field">
              <span>高度</span>
              <input
                :data-bae-element-height="id"
                :value="elementGeometry(id, 'height')"
                placeholder="如 40px"
                @input="onElementGeometry(id, 'height', $event)"
              />
            </label>
            <label class="bae-field">
              <span>宽度</span>
              <input
                :data-bae-element-width="id"
                :value="elementGeometry(id, 'width')"
                placeholder="如 220px"
                @input="onElementGeometry(id, 'width', $event)"
              />
            </label>
          </div>
        </div>
      </div>

      <div class="bae-escape" data-bae-style-escape>
        <span class="bae-sub__title">样式逃生舱（CSS 变量 + 裸 CSS）</span>
        <p class="bae-warning" data-bae-style-warning>用了裸 CSS，形态层的滑杆就盖不住它</p>
        <div class="bae-vars" data-bae-vars>
          <div v-for="(row, idx) in varRows" :key="idx" class="bae-var-row">
            <input
              :data-bae-var-key="String(idx)"
              :value="row.key"
              placeholder="--an-变量名"
              @input="updateVarKey(idx, $event)"
            />
            <input
              :data-bae-var-value="String(idx)"
              :value="row.value"
              placeholder="值，如 8px 或 var(--an-card)"
              @input="updateVarValue(idx, $event)"
            />
            <button
              type="button"
              class="bae-btn bae-btn--icon"
              :data-bae-var-remove="String(idx)"
              title="删除变量"
              aria-label="删除变量"
              @click="removeVarRow(idx)"
            >×</button>
          </div>
          <button type="button" class="bae-btn" data-bae-var-add @click="addVarRow">+ 添加 CSS 变量</button>
        </div>
        <textarea
          class="bae-css"
          data-bae-css
          rows="4"
          :value="cssValue"
          placeholder="仅作用于本板块的自定义 CSS（如 .card { color: var(--an-card-foreground); }）"
          @input="onCssInput"
        ></textarea>
        <div v-for="id in elementRows" :key="id" class="bae-element" :data-bae-style-element="id">
          <span class="bae-element__name" :title="id">{{ elementLabel(id) }} · 裸 CSS</span>
          <textarea
            class="bae-css"
            :data-bae-element-css="id"
            rows="2"
            :value="elementCssValue(id)"
            placeholder="仅作用于此元素的自定义 CSS"
            @input="onElementCss(id, $event)"
          ></textarea>
        </div>
      </div>
    </div>

    <!-- 3. 内容层：显示什么字、什么图标 -->
    <div class="bae-section" data-bae-section="content">
      <span class="bae-section__title">内容 · 文案 / 图标 / 菜单文字</span>
      <div
        v-for="c in orderedControls"
        :key="c.id"
        class="bae-control"
        :data-bae-content-control="controlKey(c.id)"
      >
        <div class="bae-control__main">
          <span class="bae-control__name">{{ c.label }}</span>
          <button
            type="button"
            class="bae-btn"
            :data-bae-icon-pick="controlKey(c.id)"
            :aria-expanded="iconPickerFor === c.id ? 'true' : 'false'"
            :title="`为 ${c.label} 选择图标`"
            @click="toggleIconPicker(c.id)"
          >选择图标</button>
        </div>
        <div class="bae-control__fields">
          <input
            :data-bae-label="controlKey(c.id)"
            :value="controlLabel(c.id)"
            :placeholder="`文案（${c.label}）`"
            @input="onControlLabel(c.id, $event)"
          />
          <input
            :data-bae-icon="controlKey(c.id)"
            :value="controlIcon(c.id)"
            placeholder="图标"
            @input="onControlIcon(c.id, $event)"
          />
        </div>
        <div v-if="iconPickerFor === c.id" class="bae-icon-picker" :data-bae-icon-picker="controlKey(c.id)">
          <IconPickerDialog
            :icons="iconPool"
            :model-value="controlIcon(c.id)"
            :title="`选择图标：${c.label}`"
            @select="onIconPick(c.id, $event)"
          />
          <button
            type="button"
            class="bae-btn"
            :data-bae-icon-picker-close="controlKey(c.id)"
            @click="closeIconPicker"
          >关闭图标选择</button>
        </div>
        <div
          v-for="(item, idx) in menuRowsFor(c.id)"
          :key="idx"
          class="bae-menu__row"
          :data-bae-menu-text="menuRowAttr(c.id, idx)"
        >
          <input
            :data-bae-menu-label="menuRowAttr(c.id, idx)"
            :value="menuText(item, 'label')"
            placeholder="菜单名称"
            @input="updateMenuForControl(c.id, idx, 'label', $event)"
          />
          <input
            :data-bae-menu-desc="menuRowAttr(c.id, idx)"
            :value="menuText(item, 'description')"
            placeholder="说明"
            @input="updateMenuForControl(c.id, idx, 'description', $event)"
          />
          <input
            :data-bae-menu-group="menuRowAttr(c.id, idx)"
            :value="menuText(item, 'group')"
            placeholder="分组"
            @input="updateMenuForControl(c.id, idx, 'group', $event)"
          />
        </div>
      </div>

      <div class="bae-sub">
        <span class="bae-sub__title">板块文案与图标（content 层）</span>
        <div class="bae-elements-add">
          <select data-bae-content-key v-model="contentPicker">
            <option value="" disabled>选择文案键…</option>
            <option v-for="key in contentKeys" :key="key" :value="key">{{ key }}</option>
          </select>
          <button type="button" class="bae-btn" data-bae-content-add @click="addContentRow">添加</button>
        </div>
        <div
          v-for="key in contentRows"
          :key="key"
          class="bae-element"
          :data-bae-content-row="key"
        >
          <div class="bae-element__head">
            <span class="bae-element__name">{{ key }}</span>
            <button
              type="button"
              class="bae-btn bae-btn--icon"
              :data-bae-content-remove="key"
              title="移除此文案键"
              aria-label="移除此文案键"
              @click="removeContentRow(key)"
            >×</button>
          </div>
          <div class="bae-element__fields">
            <label class="bae-field">
              <span>文案</span>
              <input
                :data-bae-content-label="key"
                :value="contentField('labels', key)"
                @input="setContentField('labels', key, $event)"
              />
            </label>
            <label class="bae-field">
              <span>图标</span>
              <input
                :data-bae-content-icon="key"
                :value="contentField('icons', key)"
                @input="setContentField('icons', key, $event)"
              />
            </label>
            <button
              type="button"
              class="bae-btn"
              :data-bae-content-icon-pick="key"
              @click="toggleContentIconPicker(key)"
            >选择图标</button>
          </div>
          <div v-if="contentIconPickerFor === key" class="bae-icon-picker" :data-bae-content-icon-picker="key">
            <IconPickerDialog
              :icons="iconPool"
              :model-value="contentField('icons', key)"
              :title="`选择图标：${key}`"
              @select="onContentIconPick(key, $event)"
            />
            <button type="button" class="bae-btn" data-bae-content-icon-picker-close @click="closeIconPicker">关闭图标选择</button>
          </div>
        </div>
      </div>

      <div v-if="elementRows.length" class="bae-sub">
        <span class="bae-sub__title">元素文字</span>
        <div
          v-for="id in elementRows"
          :key="id"
          class="bae-element"
          :data-bae-content-element="id"
        >
          <span class="bae-element__name" :title="id">{{ elementLabel(id) }}</span>
          <div class="bae-element__fields">
            <label class="bae-field">
              <span>标签</span>
              <input
                :data-bae-element-text-label="id"
                :value="elementTextValue(id, 'label')"
                @input="onElementText(id, 'label', $event)"
              />
            </label>
            <label class="bae-field">
              <span>标题</span>
              <input
                :data-bae-element-text-title="id"
                :value="elementTextValue(id, 'title')"
                @input="onElementText(id, 'title', $event)"
              />
            </label>
            <label class="bae-field">
              <span>占位</span>
              <input
                :data-bae-element-text-placeholder="id"
                :value="elementTextValue(id, 'placeholder')"
                @input="onElementText(id, 'placeholder', $event)"
              />
            </label>
          </div>
        </div>
      </div>
    </div>

    <!-- 4. 行为层：对输入的反应 -->
    <div class="bae-section" data-bae-section="behavior">
      <span class="bae-section__title">行为 · 悬停 / 点击态</span>
      <div
        v-for="state in behaviorStates"
        :key="state"
        class="bae-element"
        :data-bae-behavior="state"
      >
        <div class="bae-element__head">
          <label class="bae-field bae-field--check">
            <input
              type="checkbox"
              :data-bae-behavior-enabled="state"
              :checked="behaviorStateOf(state).enabled === true"
              @change="onBehaviorEnabled(state, $event)"
            />
            <span>{{ state === 'hover' ? '悬停（hover）' : '点击（active）' }}</span>
          </label>
        </div>
        <div class="bae-element__fields">
          <label class="bae-field">
            <span>透明度</span>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              :data-bae-behavior-opacity="state"
              :value="behaviorField(state, 'opacity')"
              @input="onBehaviorNumber(state, 'opacity', $event)"
            />
          </label>
          <label class="bae-field">
            <span>缩放</span>
            <input
              type="number"
              step="0.05"
              min="0.5"
              max="2"
              :data-bae-behavior-scale="state"
              :value="behaviorField(state, 'scale')"
              @input="onBehaviorNumber(state, 'scale', $event)"
            />
          </label>
          <label class="bae-field">
            <span>过渡</span>
            <input
              :data-bae-behavior-transition="state"
              :value="behaviorField(state, 'transition')"
              list="bae-behavior-transitions"
              @input="onBehaviorText(state, 'transition', $event)"
            />
          </label>
          <label class="bae-field">
            <span>光标</span>
            <select
              :data-bae-behavior-cursor="state"
              :value="behaviorField(state, 'cursor')"
              @change="onBehaviorText(state, 'cursor', $event)"
            >
              <option value="">默认</option>
              <option v-for="cursor in BEHAVIOR_CURSORS" :key="cursor" :value="cursor">{{ cursor }}</option>
            </select>
          </label>
        </div>
        <div class="bae-vars">
          <div v-for="(row, idx) in behaviorVarRows[state]" :key="idx" class="bae-var-row">
            <input
              :data-bae-behavior-var-key="`${state}.${idx}`"
              :value="row.key"
              placeholder="--an-变量名"
              @input="updateBehaviorVar(state, idx, 'key', $event)"
            />
            <input
              :data-bae-behavior-var-value="`${state}.${idx}`"
              :value="row.value"
              placeholder="值，如 var(--an-wb-hover)"
              @input="updateBehaviorVar(state, idx, 'value', $event)"
            />
            <button
              type="button"
              class="bae-btn bae-btn--icon"
              :data-bae-behavior-var-remove="`${state}.${idx}`"
              title="删除变量"
              aria-label="删除变量"
              @click="removeBehaviorVarRow(state, idx)"
            >×</button>
          </div>
          <button
            type="button"
            class="bae-btn"
            :data-bae-behavior-var-add="state"
            @click="addBehaviorVarRow(state)"
          >+ 添加行为 CSS 变量</button>
        </div>
      </div>
      <datalist id="bae-behavior-transitions">
        <option v-for="t in BEHAVIOR_TRANSITIONS" :key="t" :value="t"></option>
      </datalist>
    </div>
  </section>
</template>

<style scoped>
.block-appearance-editor {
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

.bae-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-2, 8px);
}

.bae-title {
  font-weight: 600;
  color: var(--an-card-foreground);
}

.bae-templates {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-bg-soft);
  min-width: 0;
}

.bae-templates__row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: var(--an-space-1, 4px);
  align-items: center;
}

.bae-templates__row:last-of-type {
  grid-template-columns: 1fr auto;
}

.bae-templates__status {
  color: var(--an-muted-foreground);
}

.bae-templates__dropped {
  display: flex;
  flex-wrap: wrap;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  color: var(--an-card-foreground);
}

.bae-templates__dropped-title {
  font-weight: 600;
}

.bae-templates__dropped-key {
  padding: 1px 4px;
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-hover);
  font-family: monospace;
}

.bae-section {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding-top: var(--an-space-2, 8px);
  border-top: 1px solid var(--an-divider);
  min-width: 0;
}

.bae-section__title {
  font-weight: 600;
  color: var(--an-muted-foreground);
}

.bae-sub {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding-top: var(--an-space-1, 4px);
  border-top: 1px dashed var(--an-divider);
  min-width: 0;
}

.bae-sub__title {
  font-weight: 600;
  color: var(--an-muted-foreground);
}

.bae-escape {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px dashed var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  min-width: 0;
}

.bae-warning {
  margin: 0;
  color: var(--an-warning, #d97706);
  font-weight: 600;
}

.bae-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--an-space-1, 4px);
}

.bae-field {
  display: flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  min-width: 0;
  color: var(--an-muted-foreground);
}

.bae-field > span {
  flex: 0 0 auto;
  min-width: 4.5em;
}

.bae-field--check {
  padding: 2px 0;
  color: var(--an-card-foreground);
}

.bae-check {
  display: inline-flex;
  align-items: center;
  gap: var(--an-space-1, 4px);
  color: var(--an-card-foreground);
  cursor: pointer;
}

.bae-control {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-bg-soft);
  min-width: 0;
}

.bae-control[data-bae-control-state='off'] .bae-control__name {
  color: var(--an-muted-foreground);
  text-decoration: line-through;
}

.bae-control__main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-1, 4px);
}

.bae-control__name {
  font-weight: 600;
  color: var(--an-card-foreground);
}

.bae-icon-picker {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  min-width: 0;
}

.bae-control__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--an-space-1, 4px);
}

.bae-elements-add {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: var(--an-space-1, 4px);
  align-items: center;
}

.bae-element {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding: var(--an-space-1, 4px);
  border: 1px solid var(--an-divider);
  border-radius: var(--an-radius-sm, 6px);
  background: var(--an-bg-soft);
  min-width: 0;
}

.bae-element__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-1, 4px);
}

.bae-element__name {
  font-weight: 600;
  color: var(--an-card-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bae-element__fields {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--an-space-1, 4px);
}

.bae-menu {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
  padding-top: var(--an-space-1, 4px);
  border-top: 1px dashed var(--an-divider);
}

.bae-menu__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--an-space-1, 4px);
  color: var(--an-muted-foreground);
}

.bae-menu__row {
  display: grid;
  grid-template-columns: 0.9fr 1fr 1.2fr 0.8fr auto;
  gap: var(--an-space-1, 4px);
  align-items: center;
}

.bae-vars {
  display: flex;
  flex-direction: column;
  gap: var(--an-space-1, 4px);
}

.bae-var-row {
  display: grid;
  grid-template-columns: 0.9fr 1.2fr auto;
  gap: var(--an-space-1, 4px);
  align-items: center;
}

.bae-css {
  width: 100%;
  min-height: 72px;
  resize: vertical;
  box-sizing: border-box;
  font-family: inherit;
}

.block-appearance-editor input[type='text'],
.block-appearance-editor input:not([type]),
.block-appearance-editor input[type='number'],
.block-appearance-editor select,
.block-appearance-editor textarea {
  flex: 1 1 auto;
  min-width: 0;
  padding: 3px 6px;
  background: var(--an-input);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-input-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
}

.block-appearance-editor input:focus,
.block-appearance-editor select:focus,
.block-appearance-editor textarea:focus {
  outline: 1px solid var(--an-primary);
  outline-offset: 0;
}

.bae-btn {
  flex: 0 0 auto;
  padding: 2px 8px;
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm, 6px);
  font: inherit;
  cursor: pointer;
}

.bae-btn:hover:not(:disabled) {
  background: var(--an-hover);
}

.bae-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.bae-btn--icon {
  padding: 1px 6px;
  line-height: 1.2;
}
</style>
