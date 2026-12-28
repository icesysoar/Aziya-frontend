<script setup lang="ts">
// @ts-nocheck
//；node-editor/NodeLibraryPanel.vue — 节点模式**唯一**的左侧栏（：h() → SFC）；功能：可拖宽 / 搜索 / 排序 / 节点·蓝图·工作流·节点包四页 / 分类折叠 / 右键菜单 / 悬停预览；宽度拖拽各写一份、头部各长一样、切页要整件换掉。现在外壳 = SidePanel（宽度）+ BoardShell；（头/正文/底，与应用态板块同一枚件），市场并入第五页、工作流库那件退役（它的两枚独有入口；搬进工作流页）。侧栏只剩这一件，搜索框也只剩一枚（五页共用同一把尺子）
import { ref, computed, reactive, watch, nextTick, onMounted, onBeforeUnmount, h } from 'vue'
import { AnSearch, AnSelect } from './node-widgets.ts'
import { loadBlueprintDefs, getBlueprintDef, deleteSubgraph } from './node-blueprint-manager.ts'
import { blueprintEntriesFromDefs, blueprintSourceLabel, useBlueprintDefinition, blueprintDefinitionCount, currentBlueprintEntryOf } from './blueprint-discovery.ts'
import { opdefIconDataUrl } from './blueprint-opdef-ref.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { renderMenuItems } from './ui-menu-render.ts'
import { confirmDialog } from './ui-ConfirmDialog.vue'
import { getAvailability, getAvailabilityResult, availabilityEpoch } from './node-registry.ts'
// C04：节点库预览显示完整节点帮助（用途/参数/输入输出/例子），取法与节点内容/属性栏同源
import { nodeHelpOf } from './node-help.ts'
import { parseMd } from './ui-md-lite.ts'
import { pushUiStateKey } from './ui-state.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
import { catalogGlyph } from './node-icon-catalog.ts'
import { nodeIconKey } from './node-icon-key.ts'
import { toLibraryItems } from './wf-workflow-library-items.ts'
// F01：节点搜索与工具架快捷入口（唯一数据源 = H01 复核后的基线清单）
import baselineManifest from '../docs/aziya-baseline-manifest.json'
import { buildShelfNodeIndex, searchShelfNodes, buildQuickShelf } from './node-shelf-f01.ts'
// 两枚复用件：宽度框架 + 与应用态板块同一枚外壳
import SidePanel from './ui-SidePanel.vue'
import BoardShell from '../node-packages/common/BoardShell.vue'
import { PanelFrameEmpty, PanelFrameHeader, PanelFrameSearchRow } from './ui-panel-frame.ts'
// 节点包页嵌在库里（不再各开一栏）：安装、拉取、开关、卸载都在同一页
import NodePackagesPanel from './ui-NodePackagesPanel.vue'
const WIDTH_STORAGE_KEY = 'alpha_node_library_width'
const NODE_INIT = 4
const NODE_PAGE = 18
const FAV_KEY = 'alpha_node_favorites'
const USAGE_KEY = 'alpha_node_usage'

const props = defineProps({
  byCategory: { type: Object, default: () => ({}) },
  nodeDefs: { type: Object, default: () => ({}) },
  onDragStart: { type: Function, required: true },
  templates: { type: Array, default: () => [] },
  onApplyTemplate: { type: Function, default: null },
  onSaveAsTemplate: { type: Function, default: null },
  pkgOfNode: { type: Object, default: () => ({}) },
  /** 收起整栏（宿主 CanvasPanel 的 collapseLeftPanel）—— 头部那颗 × 的唯一出口 */
  onClose: { type: Function, default: null },
  /** 当前页由宿主掌握（顶栏与 __canvasToggleLeftPanelByMode 都按页开合），内部换页回写 */
  mode: { type: String, default: 'nodes' },
  /** HDA 蓝图内筛选「全部节点」：只留能接进当前模块栈的类型；null = 不过滤 */
  allowedNodeTypes: { type: Array, default: null },
})

const emit = defineEmits(['close', 'update:mode'])
function closePanel() {
  if (props.onClose) props.onClose()
  emit('close')
}

// ─── 标签 / 搜索 / 排序 ─────────────────────────────────────
const activeTab = ref(props.mode || 'nodes')
watch(() => props.mode, (m) => { if (m && m !== activeTab.value) setTab(m) })
const searchQuery = ref('')
const filteredQuery = ref('')
let _searchTimer = null
const sortMode = ref('default')
const expandedCategories = ref(new Set(Object.keys(props.byCategory || {})))
const blueprintDefs = ref({})
// HDA 发现（SPEC §4.6）：蓝图库来源列/当前定义/使用这个定义/跳转到当前定义/显示全部版本
const showAllBlueprintVersions = ref(false)
const discoveryTick = ref(0)
const highlightedBlueprintId = ref('')

const workflowList = ref([])
const workflowLoading = ref(false)
async function loadWorkflows() {
  workflowLoading.value = true
  try {
    const data = await restFetch(buildConnectionConfig(), '/api/workflows/index', { timeout: 5000 })
    // 映射只有一处（workflow-library-items）：画布加载菜单与这一页共读同一份；各写一遍就是「同一个端点两种条目形状」迟早漂的那种病
    workflowList.value = toLibraryItems(data?.workflows)
  } catch (e) {
    console.warn('[NodeLibraryPanel] 工作流清单加载失败:', e)
    workflowList.value = []
  } finally {
    workflowLoading.value = false
  }
}
function openWorkflowFromLibrary(wf) {
  window.dispatchEvent(new CustomEvent('openaziya:open-workflow', { detail: { type: wf.id, name: wf.name } }))
}
const _onWfSaved = () => { void loadWorkflows() }

function onSearchInput(val) {
  searchQuery.value = val
  if (_searchTimer) clearTimeout(_searchTimer)
  _searchTimer = setTimeout(() => {
    filteredQuery.value = val
    _searchTimer = null
  }, 150)
}

// ─── 收藏 / 使用频次 / 右键菜单 ─────────────────────────────
const ctxMenu = ref({ visible: false, x: 0, y: 0, name: '', kind: 'node', label: '' })
// 统一浮层管理器：外点/Esc/打开其它菜单时收起（不再自己挂 document click + setTimeout）
useOverlayDismiss({
  id: 'node-library-ctx',
  kind: 'menu',
  active: () => ctxMenu.value.visible,
  root: () => document.querySelector('[data-overlay="library-context"]'),
  onDismiss: () => closeCtxMenu(),
})

function loadFavorites() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY) || '[]') }
  catch (e) { return [] }
}
function saveFavorites(list) {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); pushUiStateKey(FAV_KEY) } catch (e) { /* ignore */ }
}
function isFavorite(name) {
  return loadFavorites().includes(name)
}
function toggleFavorite(name) {
  const list = loadFavorites()
  const idx = list.indexOf(name)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(name)
  saveFavorites(list)
  favSet.value = new Set(list)
}
const favSet = ref(new Set(loadFavorites()))
const showFavOnly = ref(false)
const recentNames = computed(() => {
  const usage = loadUsage()
  return Object.entries(usage)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([n]) => n)
})

// ─── 节点可用性角标 ──────────────────────────────────────────
const availabilityMap = reactive({})
function refreshAvailability() {
  const names = new Set()
  const cats = props.byCategory || {}
  for (const grp of Object.values(cats)) {
    if (grp && Array.isArray(grp.names)) grp.names.forEach((n) => names.add(n))
    if (grp && grp.defs) Object.keys(grp.defs).forEach((n) => names.add(n))
  }
  if (props.nodeDefs) Object.keys(props.nodeDefs).forEach((n) => names.add(n))
  for (const name of names) {
    getAvailability(name).then((r) => { availabilityMap[name] = r }).catch(() => {})
  }
}
onMounted(refreshAvailability)
watch(() => [props.byCategory, props.nodeDefs], refreshAvailability, { deep: true })
watch(availabilityEpoch, refreshAvailability)

// ─── 使用频次 ───────────────────────────────────────────────
function loadUsage() {
  try { return JSON.parse(localStorage.getItem(USAGE_KEY) || '{}') }
  catch (e) { return {} }
}
function recordNodeUsage(name) {
  const map = loadUsage()
  map[name] = (map[name] || 0) + 1
  try { localStorage.setItem(USAGE_KEY, JSON.stringify(map)); pushUiStateKey(USAGE_KEY) } catch (e) { /* ignore */ }
}

function onItemContextmenu(e, name, kind, label) {
  e.preventDefault()
  e.stopPropagation()
  ctxMenu.value = { visible: true, x: e.clientX, y: e.clientY, name, kind: kind || 'node', label: label || name }
}

function closeCtxMenu() {
  ctxMenu.value = { ...ctxMenu.value, visible: false }
}

function ctxAddToCanvas(name, kind) {
  closeCtxMenu()
  recordNodeUsage(name)
  if (kind === 'blueprint') {
    if (typeof window.__canvasAddBlueprint === 'function') {
      Promise.resolve(window.__canvasAddBlueprint(name)).then((id) => {
        if (!id) console.warn('[NodeLibraryPanel] 这份蓝图没找到，画布上没加东西:', name)
      })
    } else {
      console.warn('[NodeLibraryPanel] window.__canvasAddBlueprint 未注册, 无法添加蓝图')
    }
    return
  }
  if (typeof window.__canvasAddNode === 'function') {
    window.__canvasAddNode(name)
  } else {
    console.warn('[NodeLibraryPanel] window.__canvasAddNode 未注册, 无法添加节点')
  }
}
function ctxToggleFav(name) {
  closeCtxMenu()
  toggleFavorite(name)
}
function ctxViewDef(name) {
  closeCtxMenu()
  const def = props.nodeDefs?.[name] || {}
  ctxDefDialog.value = { visible: true, name, json: JSON.stringify(def, null, 2) }
}

const ctxDefDialog = ref({ visible: false, name: '', json: '' })
function closeDefDialog() {
  ctxDefDialog.value = { ...ctxDefDialog.value, visible: false }
}

function ctxViewBlueprintDef(id) {
  closeCtxMenu()
  const def = blueprintDefs.value?.[id] || getBlueprintDef(id) || {}
  ctxDefDialog.value = { visible: true, name: id, json: JSON.stringify(def, null, 2) }
}
// 「使用这个定义」：把该版本设为同 namespace+干名 的当前定义（会话内有效；清单立即重排）
function ctxUseBlueprintDefinition(id) {
  closeCtxMenu()
  if (useBlueprintDefinition(id, blueprintDefs.value || {})) {
    highlightedBlueprintId.value = id
    discoveryTick.value++
  }
}
// 「跳转到当前定义」：定位同 namespace+干名 的当前定义行（被搜索过滤时先清搜索）
function ctxJumpToCurrentBlueprint(id) {
  closeCtxMenu()
  const defs = blueprintDefs.value || {}
  const cur = currentBlueprintEntryOf(id, defs)
  const targetId = cur ? cur.id : id
  if (!blueprintList.value.some((bp) => bp.id === targetId)) {
    searchQuery.value = ''
    filteredQuery.value = ''
  }
  highlightedBlueprintId.value = targetId
  nextTick(() => {
    const el = typeof document !== 'undefined' ? document.querySelector(`[data-blueprint-id="${targetId}"]`) : null
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' })
  })
}
async function ctxDeleteBlueprint(id) {
  const ok = await confirmDialog({
    title: '删除蓝图',
    message: '确定删除蓝图「' + id + '」? 该操作不可恢复。',
    confirmText: '删除',
  })
  if (!ok) { closeCtxMenu(); return }
  try {
    await deleteSubgraph(id)
    blueprintDefs.value = await loadBlueprintDefs().then((r) => r.defs || {}).catch(() => ({}))
  } catch (e) {
    await confirmDialog({ title: '删除失败', message: String(e?.message || e), confirmText: '知道了' })
  }
}

// ─── 工作流右键动作 ─────────────────────────────────────────
function ctxOpenWorkflow(page, name) {
  window.dispatchEvent(new CustomEvent('openaziya:open-workflow', { detail: { type: page, name } }))
}
const ctxRenameDialog = ref({ visible: false, page: '', name: '' })
function ctxRenameWorkflow(page, name) {
  ctxRenameDialog.value = { visible: true, page, name }
}
function closeRenameDialog() {
  ctxRenameDialog.value = { ...ctxRenameDialog.value, visible: false }
}
function onRenameInput(e) {
  ctxRenameDialog.value = { ...ctxRenameDialog.value, name: e.target.value }
}
async function confirmRenameWorkflow() {
  const { page, name } = ctxRenameDialog.value
  const newName = String(name || '').trim()
  if (!page || !newName) { closeRenameDialog(); return }
  try {
    const data = await restFetch(buildConnectionConfig(), '/api/workflows/rename', {
      method: 'PUT',
      body: { page, name: newName },
      timeout: 5000,
    })
    if (data && data.ok === false) throw new Error(data.error || '重命名失败')
    closeRenameDialog()
    await loadWorkflows()
  } catch (e) {
    await confirmDialog({ title: '重命名失败', message: String(e?.message || e), confirmText: '知道了' })
  }
}
async function ctxExportWorkflow(page, label) {
  try {
    const doc = await restFetch(buildConnectionConfig(), `/api/workflows/doc?page=${encodeURIComponent(page)}`, { timeout: 8000 })
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = (label || page) + '.json'
    a.click()
    URL.revokeObjectURL(a.href)
  } catch (e) {
    await confirmDialog({ title: '导出失败', message: String(e?.message || e), confirmText: '知道了' })
  }
}
async function ctxDeleteWorkflow(page, label) {
  const ok = await confirmDialog({
    title: '删除工作流',
    message: '确定删除工作流「' + (label || page) + '」? 该操作不可恢复。',
    confirmText: '删除',
  })
  if (!ok) return
  try {
    const data = await restFetch(buildConnectionConfig(), `/api/workflows/doc?page=${encodeURIComponent(page)}`, { method: 'DELETE', timeout: 5000 })
    if (data && data.ok === false) throw new Error(data.error || '删除失败')
    window.dispatchEvent(new CustomEvent('openaziya:workflow-deleted', { detail: page }))
    await loadWorkflows()
  } catch (e) {
    await confirmDialog({ title: '删除失败', message: String(e?.message || e), confirmText: '知道了' })
  }
}

onMounted(() => {
  for (const cat of Object.keys(props.byCategory || {})) expandedCategories.value.add(cat)
  loadBlueprintDefs().then((res) => {
    blueprintDefs.value = res.defs || {}
  }).catch((e) => {
    console.warn('[NodeLibraryPanel] 蓝图预加载失败:', e)
  })
  loadWorkflows()
  window.addEventListener('alpha-workflow-saved', _onWfSaved)
})

onBeforeUnmount(() => {
  if (_searchTimer) { clearTimeout(_searchTimer); _searchTimer = null }
  window.removeEventListener('alpha-workflow-saved', _onWfSaved)
})

function toggleCategory(cat) {
  const set = expandedCategories.value
  if (set.has(cat)) set.delete(cat)
  else set.add(cat)
  expandedCategories.value = new Set(set)
}

function setTab(tab) {
  activeTab.value = tab
  emit('update:mode', tab)
  if (tab === 'workflows') loadWorkflows()
}
function setSort(mode) { sortMode.value = mode }

// ─── F01 节点搜索索引与工具架快捷入口（清单驱动）────────────
const shelfIndex = buildShelfNodeIndex(baselineManifest)
const quickShelf = buildQuickShelf(baselineManifest)
const quickShelfItems = computed(() => {
  const allowed = Array.isArray(props.allowedNodeTypes) ? new Set(props.allowedNodeTypes) : null
  return allowed
    ? quickShelf.items.filter((it) => it.kind === 'node' && allowed.has(it.type))
    : quickShelf.items
})
// 只有运行库已装载（nodeDefs 有定义）的节点才可拖进画布；清单里未装载的只作可搜/可见
const canDragNode = (name) => !!(props.nodeDefs && props.nodeDefs[name])
const quickShelfLabel = (it) => it.kind === 'node'
  ? (it.section === 'builtin' ? '内置' : it.package)
  : (it.presetSource === 'loop-default' ? '预设工作流 · 默认循环' : '预设工作流')
const quickShelfDrag = (e, it) => {
  if (it.kind !== 'node' || !canDragNode(it.type)) return
  onNodeDragStart(e, it.type)
}
const quickShelfClick = (it) => {
  if (it.kind === 'workflow') openWorkflowFromLibrary({ id: it.id, name: it.name })
}

// ─── 节点过滤与排序 ─────────────────────────────────────────
const filteredCategories = computed(() => {
  const query = filteredQuery.value.trim().toLowerCase()
  const cats = {}
  const source = props.byCategory || {}
  const allowed = Array.isArray(props.allowedNodeTypes) ? new Set(props.allowedNodeTypes) : null
  for (const [cat, entry] of Object.entries(source)) {
    const names = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.names) ? entry.names : [])
    let filtered = allowed ? names.filter((name) => allowed.has(name)) : names
    if (query) {
      filtered = names.filter((name) => {
        if (name.toLowerCase().includes(query)) return true
        const def = (props.nodeDefs && props.nodeDefs[name]) || {}
        return [def.display_name, def.description, def.category]
          .some((v) => typeof v === 'string' && v.toLowerCase().includes(query))
      })
    }
    if (showFavOnly.value) filtered = filtered.filter((name) => favSet.value.has(name))
    if (sortMode.value === 'default') {
      const usage = loadUsage()
      filtered = [...filtered].sort((a, b) => (usage[b] || 0) - (usage[a] || 0))
    } else if (sortMode.value === 'name') {
      filtered = [...filtered].sort((a, b) => a.localeCompare(b, 'zh-CN'))
    }
    if (filtered.length > 0) cats[cat] = filtered
  }
  // F01：搜索时把清单可用包里尚未进运行库的节点也纳入结果，保证 manifest 全部可用包可搜
  if (query) {
    const existing = new Set()
    for (const names of Object.values(cats)) for (const n of names) existing.add(n)
    const manifestHits = searchShelfNodes(shelfIndex, query).filter((e) => {
      if (existing.has(e.type)) return false
      if (allowed && !allowed.has(e.type)) return false
      existing.add(e.type)
      return true
    })
    if (manifestHits.length > 0) {
      const bucket = cats['可用节点包'] || (cats['可用节点包'] = [])
      for (const e of manifestHits) bucket.push(e.type)
    }
  }
  if (sortMode.value === 'category') {
    const sorted = {}
    for (const cat of Object.keys(cats).sort((a, b) => a.localeCompare(b, 'zh-CN'))) sorted[cat] = cats[cat]
    return sorted
  }
  return cats
})

const totalNodeCount = computed(() => {
  return Object.values(props.byCategory || {}).reduce((s, entry) => {
    const names = Array.isArray(entry) ? entry : (entry && Array.isArray(entry.names) ? entry.names : [])
    return s + names.length
  }, 0)
})
const filteredNodeCount = computed(() => {
  return Object.values(filteredCategories.value).reduce((s, arr) => s + arr.length, 0)
})

// ─── 蓝图过滤与排序（HDA 发现清单：内部名/Label/版本/来源/当前定义）────────
const blueprintList = computed(() => {
  void discoveryTick.value
  const defs = blueprintDefs.value || {}
  let list = blueprintEntriesFromDefs(defs, {
    allVersions: showAllBlueprintVersions.value,
    query: filteredQuery.value,
  }).map((e) => {
    const raw = defs[e.id] || getBlueprintDef(e.id) || {}
    const current = e.isCurrent ? e : currentBlueprintEntryOf(e.key, defs)
    return {
      ...e,
      displayName: e.label,
      inputs: raw.inputs || [],
      outputs: raw.outputs || [],
      sourceLabel: blueprintSourceLabel(e.source),
      candidateCount: blueprintDefinitionCount(e.key, defs),
      currentId: current ? current.id : e.id,
    }
  })
  if (sortMode.value === 'name') {
    list = list.sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN'))
  }
  return list
})

// ─── 图标 ───────────────────────────────────────────────────
const IconChevronDown = () => h('svg', { width: '12', height: '12', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M6 9l6 6 6-6' }),
])
const IconChevronRight = () => h('svg', { width: '12', height: '12', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M9 18l6-6-6-6' }),
])
const IconBlueprint = () => h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5' }),
])
const IconTemplate = () => h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('rect', { x: '3', y: '3', width: '7', height: '7', rx: '1' }),
  h('rect', { x: '14', y: '3', width: '7', height: '7', rx: '1' }),
  h('rect', { x: '3', y: '14', width: '7', height: '7', rx: '1' }),
  h('path', { d: 'M14 17h7M17.5 13.5v7' }),
])
const IconWorkflow = () => h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }),
  h('path', { d: 'M14 2v6h6' }),
  h('circle', { cx: '10.5', cy: '14.5', r: '2' }),
  h('path', { d: 'M15 17l2.5 2.5' }),
])
const IconNode = () => h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('rect', { x: '3', y: '3', width: '18', height: '18', rx: '2' }),
  h('path', { d: 'M3 9h18M9 21V9' }),
])
const IconPackage = () => h('svg', { width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z' }),
  h('path', { d: 'M3.3 7L12 12l8.7-5M12 22V12' }),
])
const IconSort = () => h('svg', { width: '12', height: '12', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
  h('path', { d: 'M3 6h18M7 12h10M11 18h6' }),
])
const IconBookmark = (p) => h('svg', {
  width: '14', height: '14', viewBox: '0 0 24 24',
  fill: p.filled ? 'currentColor' : 'none',
  stroke: 'currentColor',
  'stroke-width': '1.9',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
}, [
  h('path', { d: 'M6 3.5h12a1 1 0 0 1 1 1v16l-7-4.2-7 4.2v-16a1 1 0 0 1 1-1z' }),
])
const NodeIcon = (p) => {
  // 键的解析只有一处（node-icon-key.ts）：绕过它自己走映射表 + 名字推断；就会出现「节点库念一枚、画布那颗念另一枚」—— 与页签那一族同一个病
  const key = nodeIconKey({ type: p.name, defIcon: p.iconOverride })
  // 2026-11-29 统一兜底：与画布同一读数 catalogGlyph（认不出 = 同一枚 data + 告警）
  const glyph = catalogGlyph(key).glyph
  return h('svg', { class: 'alpha-lib__item-icon-svg', viewBox: '0 0 24 24', fill: 'none' }, glyph)
}

// ─── 悬停预览卡（照 ComfyUI NodeTreeLeaf / NodePreview）─────────
const previewName = ref('')
const previewPos = ref({ top: 0, left: 0, flip: false })
function hidePreview() { if (previewName.value) previewName.value = '' }
function showPreview(name, ev) {
  const el = ev && ev.currentTarget
  if (!el || !el.getBoundingClientRect) return
  const r = el.getBoundingClientRect()
  const CARD_W = 320
  const GAP = 40
  const flip = r.right + GAP + CARD_W > (window.innerWidth || 1280)
  previewPos.value = {
    top: Math.max(8, Math.min(r.top, (window.innerHeight || 800) - 80)),
    left: flip ? r.left - GAP : r.right + GAP,
    flip,
  }
  previewName.value = name
}
function previewModel(def) {
  const widgets = []
  const slots = []
  const groups = [def?.input?.required || {}, def?.input?.optional || {}]
  for (const g of groups) {
    for (const [name, spec] of Object.entries(g)) {
      let type = ''
      let meta = {}
      let isWidget = false
      let defVal
      if (Array.isArray(spec)) {
        const head = spec[0]
        meta = (spec[1] && typeof spec[1] === 'object') ? spec[1] : {}
        if (Array.isArray(head)) { type = 'COMBO'; isWidget = true; defVal = head[0] }
        else {
          type = String(head || '')
          isWidget = spec.length >= 2 && meta.widget_type !== 'none' && meta.widget !== false
          defVal = meta.default
        }
      } else if (spec && typeof spec === 'object') {
        type = String(spec.type || '')
        meta = spec
        isWidget = spec.widget_type !== 'none'
        defVal = spec.default
      }
      if (!meta.hidden) (isWidget ? widgets : slots).push({ name, type, defVal })
    }
  }
  const outTypes = def?.output_port_types || {}
  const outputs = (Array.isArray(def?.output) ? def.output : []).map((o) => {
    if (o && typeof o === 'object') return { name: String(o.name || o.type || ''), type: String(o.type || '') }
    const n = String(o)
    return { name: n, type: String(outTypes[n] || '') }
  })
  const rows = []
  const n = Math.max(slots.length, outputs.length)
  for (let i = 0; i < n; i++) rows.push({ slot: slots[i] || null, out: outputs[i] || null })
  return { widgets, slots, outputs, rows }
}
function previewValue(v) {
  if (v === undefined || v === null) return ''
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > 32 ? s.slice(0, 31) + '…' : s
}
const previewDef = computed(() => props.nodeDefs?.[previewName.value] || {})
const previewData = computed(() => previewModel(previewDef.value))
/* 默认灰走令牌：--an-muted 暗/亮档同值 #8e8e93；解析不到再回字面量（SSR/测试环境无 document） */
function mutedFallback(): string {
  if (typeof document === 'undefined') return '#8e8e93'
  const v = getComputedStyle(document.documentElement).getPropertyValue('--an-muted').trim()
  return v || '#8e8e93'
}
const previewColor = computed(() => previewDef.value.color || mutedFallback())
const previewTitle = computed(() => previewDef.value.display_name && previewDef.value.display_name !== previewName.value ? String(previewDef.value.display_name) : previewName.value)
const previewDesc = computed(() => String(previewDef.value.description || '').split('\n')[0].trim())
const previewHelp = computed(() => nodeHelpOf(String(previewName.value || ''), previewDef.value))
const previewHelpBlocks = computed(() => parseMd(previewHelp.value))
const previewStyle = computed(() => ({
  position: 'fixed',
  top: previewPos.value.top + 'px',
  left: previewPos.value.left + 'px',
  transform: previewPos.value.flip ? 'translateX(-100%)' : 'none',
  pointerEvents: 'none',
  zIndex: 1001,
}))

// ─── 行辅助 ─────────────────────────────────────────────────
const defOf = (name) => props.nodeDefs?.[name] || {}
const cnOf = (name) => {
  const d = defOf(name)
  return d.display_name && d.display_name !== name ? String(d.display_name) : ''
}
const itemTitle = (name) => {
  const d = defOf(name)
  return [name, cnOf(name), d.category].filter(Boolean).join(' · ')
}
const usageOf = (name) => loadUsage()[name] || 0
const pkgOfName = (name) => {
  const d = defOf(name)
  return props.pkgOfNode?.[name]
    || (d && (props.pkgOfNode?.[d.type] || props.pkgOfNode?.[d.name] || props.pkgOfNode?.[d.display_name]))
}
const avOf = (name) => availabilityMap[name]
const isUnavailable = (name) => {
  const av = avOf(name)
  return !!(av && av.declared && !av.available)
}
const isGrace = (name) => {
  const av = avOf(name)
  return !!(av && av.declared && av.available && av.state === 'grace')
}

// ─── 列表分组与分页 ─────────────────────────────────────────
const shownCap = ref({})
const capOf = (cat) => shownCap.value[cat] ?? NODE_INIT
function growCategory(cat) {
  shownCap.value = { ...shownCap.value, [cat]: capOf(cat) + NODE_PAGE }
}
watch([searchQuery, showFavOnly], () => { shownCap.value = {} })

const recentItems = computed(() => {
  if (searchQuery.value.trim() || showFavOnly.value) return []
  return recentNames.value.filter((n) => favSet.value.has(n) || props.nodeDefs?.[n])
})
const hasCategories = computed(() => Object.keys(filteredCategories.value).length > 0)
const listBlocks = computed(() => {
  const blocks = []
  if (recentItems.value.length > 0) blocks.push({ cat: '__recent', label: '最近使用', names: recentItems.value, static: true })
  for (const [cat, names] of Object.entries(filteredCategories.value)) blocks.push({ cat, label: cat, names, static: false })
  return blocks
})
const isExpanded = (block) => block.static || expandedCategories.value.has(block.cat)
const takeOf = (block) => block.static ? block.names.length : (isExpanded(block) ? Math.min(capOf(block.cat), block.names.length) : 0)
const restOf = (block) => block.static ? 0 : block.names.length - takeOf(block)
const moreTitle = (block) => `展开本节剩余 ${restOf(block)} 条`
const nodeEmptyText = computed(() => showFavOnly.value ? '暂无收藏的节点' : searchQuery.value ? '未找到匹配的节点' : '暂无节点')

// ─── 工作流列表 ─────────────────────────────────────────────
const workflowListView = computed(() => {
  const q = (filteredQuery.value || '').trim().toLowerCase()
  const all = workflowList.value || []
  return q ? all.filter((w) => String(w.name || '').toLowerCase().includes(q) || String(w.id || '').toLowerCase().includes(q)) : all
})
function workflowMeta(wf) {
  const bits = [`${wf.node_count || 0} 节点`]
  if (wf.edge_count) bits.push(`${wf.edge_count} 连线`)
  if (wf.saved_at) {
    try { bits.push(new Date(wf.saved_at).toLocaleString()) } catch { /* ignore */ }
  }
  return bits.join(' · ')
}

// ─── 头部读数 ───────────────────────────────────────────────；收藏与计数都是「节点那一维」的事：节点包与市场两页不摆（它们各自有组/枚读数）
const isNodeish = computed(() => activeTab.value !== 'packages')
const headerCount = computed(() => activeTab.value === 'nodes' ? filteredNodeCount.value : activeTab.value === 'workflows' ? (workflowList.value || []).length : blueprintList.value.length)
const headerTotal = computed(() => activeTab.value === 'nodes' ? totalNodeCount.value : activeTab.value === 'workflows' ? (workflowList.value || []).length : blueprintEntriesFromDefs(blueprintDefs.value || {}, { allVersions: true }).length)
const searchPlaceholder = computed(() => activeTab.value === 'nodes' ? '搜索节点...' : activeTab.value === 'workflows' ? '搜索工作流...' : activeTab.value === 'packages' ? '搜索节点包 / 市场...' : '搜索蓝图...')
// 计数读数走壳的状态条（footer）：头部那一行在 240px 默认宽里要装下五枚页签 + 收藏 + 收起；再塞一枚 41px 的计数就溢出（实测 scrollWidth 270 > 224）。状态条本来就是板块放读数的地方
const boardFooter = computed(() => {
  if (!isNodeish.value) return ''
  const unit = activeTab.value === 'nodes' ? '节点' : activeTab.value === 'workflows' ? '工作流' : '蓝图'
  return `${headerCount.value}/${headerTotal.value} ${unit}`
})

// ─── 交互 ───────────────────────────────────────────────────
function onNodeDragStart(e, name) {
  if (!canDragNode(name)) { hidePreview(); return }
  recordNodeUsage(name)
  setDragPreview(e, name)
  props.onDragStart(e, name)
  hidePreview()
}
function onBlueprintDragStart(e, bp) {
  props.onDragStart(e, bp.id, 'blueprint')
}
function onTemplateDragStart(e, tpl) {
  if (props.onApplyTemplate) props.onApplyTemplate(tpl.id, e)
}
function onTemplateClick(tpl) {
  if (props.onApplyTemplate) props.onApplyTemplate(tpl.id)
}
function onNodeContextmenu(e, name) {
  hidePreview()
  onItemContextmenu(e, name, 'node')
}
function setDragPreview(e, name) {
  try {
    const ghost = document.createElement('div')
    ghost.className = 'alpha-lib__drag-ghost'
    ghost.textContent = name
    ghost.style.position = 'absolute'
    ghost.style.top = '-1000px'
    ghost.style.left = '-1000px'
    document.body.appendChild(ghost)
    if (e.dataTransfer) e.dataTransfer.setDragImage(ghost, 10, 10)
    setTimeout(() => { document.body.removeChild(ghost) }, 0)
  } catch (err) { /* 忽略预览失败 */ }
}

// ─── 右键菜单 ───────────────────────────────────────────────
function buildCtxMenuItems() {
  const n = ctxMenu.value
  if (n.kind === 'node') {
    return [
      { label: '添加到画布', action: () => ctxAddToCanvas(n.name) },
      { label: isFavorite(n.name) ? '取消收藏' : '收藏', action: () => ctxToggleFav(n.name) },
      { label: '查看定义', action: () => ctxViewDef(n.name) },
      props.onSaveAsTemplate ? { label: '保存为模板', action: () => { props.onSaveAsTemplate(n.name); closeCtxMenu() } } : null,
    ]
  }
  if (n.kind === 'blueprint') {
    const defs = blueprintDefs.value || {}
    const entry = blueprintList.value.find((bp) => bp.id === n.name)
    const candidates = blueprintDefinitionCount(entry ? entry.key : n.name, defs)
    return [
      { label: '添加到画布', action: () => ctxAddToCanvas(n.name, 'blueprint') },
      ...(candidates > 1 ? [
        { label: '使用这个定义', action: () => ctxUseBlueprintDefinition(n.name) },
        { label: '跳转到当前定义', action: () => ctxJumpToCurrentBlueprint(n.name) },
      ] : []),
      { label: '查看定义', action: () => ctxViewBlueprintDef(n.name) },
      null,
      { label: '删除蓝图', danger: true, action: () => ctxDeleteBlueprint(n.name) },
    ]
  }
  // 宪法②：节点包系统默认工作流（systemDefault）不可删也不改名 —— 删除/重命名两项直接不出现；服务端 deleteWorkflowDoc 还有第二道闸（双保险，不依赖 UI 纪律）
  const wfItem = workflowList.value.find((w) => w && w.id === n.name)
  const isSystemDefault = !!(wfItem && wfItem.systemDefault)
  return [
    { label: '打开工作流', action: () => ctxOpenWorkflow(n.name, n.label) },
    ...(isSystemDefault ? [] : [{ label: '重命名', action: () => ctxRenameWorkflow(n.name, n.label) }]),
    null,
    { label: '导出 (JSON)', action: () => ctxExportWorkflow(n.name, n.label) },
    ...(isSystemDefault ? [] : [null, { label: '删除工作流', danger: true, action: () => ctxDeleteWorkflow(n.name, n.label) }]),
  ]
}
const CtxMenu = () => renderMenuItems(buildCtxMenuItems(), closeCtxMenu)
const ctxMenuStyle = computed(() => ({
  position: 'fixed',
  left: Math.min(ctxMenu.value.x, window.innerWidth - 190) + 'px',
  top: Math.min(ctxMenu.value.y, window.innerHeight - 200) + 'px',
  zIndex: 'var(--an-z-popover, 10050)',
}))
</script>

<template>
  <SidePanel
    class="alpha-lib"
    side="left"
    :storage-key="WIDTH_STORAGE_KEY"
    :default-width="240"
    :min-width="180"
    :max-width="420"
    grip-class="alpha-lib__resizer"
    label="调整左栏宽度"
  >
    <BoardShell :footer="boardFooter" :footer-title="boardFooter">
      <template #lead>
        <PanelFrameHeader class="alpha-lib__header">
          <div class="alpha-lib__tabs">
            <button class="alpha-lib__tab" :class="{ 'alpha-lib__tab--active': activeTab === 'nodes' }" title="全部节点" aria-label="全部节点" @click="setTab('nodes')">
              <IconNode />
            </button>
            <button class="alpha-lib__tab" :class="{ 'alpha-lib__tab--active': activeTab === 'blueprints' }" title="蓝图" aria-label="蓝图" @click="setTab('blueprints')">
              <IconBlueprint />
            </button>
            <button class="alpha-lib__tab" :class="{ 'alpha-lib__tab--active': activeTab === 'workflows' }" title="工作流" aria-label="工作流" @click="setTab('workflows')">
              <IconWorkflow />
            </button>
            <button class="alpha-lib__tab" :class="{ 'alpha-lib__tab--active': activeTab === 'packages' }" title="节点包" aria-label="节点包" @click="setTab('packages')">
              <IconPackage />
            </button>
            <button v-if="isNodeish" class="alpha-lib__fav-toggle" :class="{ 'is-active': showFavOnly }" title="仅显示收藏" :aria-pressed="showFavOnly ? 'true' : 'false'" @click="showFavOnly = !showFavOnly">
              <IconBookmark :filled="showFavOnly" />
            </button>
          </div>
          <div class="alpha-lib__header-actions">
            <button v-if="activeTab === 'workflows'" class="azb__btn azb__btn--ico" type="button" title="刷新工作流清单" aria-label="刷新工作流清单" @click="loadWorkflows">⟳</button>
          </div>
        </PanelFrameHeader>
      </template>

      <template #strip>
        <div class="alpha-lib__filters">
          <PanelFrameSearchRow class="azb__searchrow">
            <AnSearch class="azb__search alpha-lib__search" :model-value="searchQuery" :placeholder="searchPlaceholder" @update:model-value="onSearchInput" />
          </PanelFrameSearchRow>

          <div v-if="activeTab === 'nodes'" class="alpha-lib__toolbar">
            <span class="alpha-lib__toolbar-label"><IconSort />排序</span>
            <AnSelect class="alpha-lib__select" :model-value="sortMode" @update:model-value="setSort"
              :options="[{ value: 'default', label: '默认' }, { value: 'name', label: '名称' }, { value: 'category', label: '分类' }]" />
          </div>
        </div>
      </template>

      <NodePackagesPanel
        v-if="activeTab === 'packages'"
        embedded
        :query="searchQuery"
        :node-defs="props.nodeDefs"
        class="alpha-lib__pkgs"
      />
      <div v-else class="alpha-lib__content" @scroll.capture="hidePreview">
        <template v-if="activeTab === 'nodes'">
          <PanelFrameEmpty v-if="!hasCategories" class="alpha-lib__empty" :text="nodeEmptyText" />
          <div v-else class="alpha-lib__list">
            <div v-if="quickShelfItems.length" class="alpha-lib__category">
              <div class="alpha-lib__category-header alpha-lib__category-header--static"
                :title="quickShelf.total > quickShelfItems.length ? '候选 ' + quickShelf.total + ' 条，此处最多显示 ' + quickShelf.limit + ' 条' : ''">
                <span class="alpha-lib__category-name">快捷入口</span>
                <span class="alpha-lib__category-count">{{ quickShelfItems.length }}</span>
              </div>
              <div class="alpha-lib__category-items">
                <div v-for="it in quickShelfItems" :key="it.kind + ':' + (it.kind === 'node' ? it.type : it.id)"
                  class="alpha-lib__item"
                  :class="{ 'alpha-lib__item--workflow': it.kind === 'workflow' }"
                  :draggable="it.kind === 'node' && canDragNode(it.type)"
                  :title="it.kind === 'node' ? it.type + ' · ' + quickShelfLabel(it) : it.name + ' · ' + quickShelfLabel(it)"
                  @dragstart="quickShelfDrag($event, it)" @click="quickShelfClick(it)">
                  <span class="alpha-lib__item-icon">
                    <NodeIcon v-if="it.kind === 'node'" :name="it.type" />
                    <IconWorkflow v-else />
                  </span>
                  <div class="alpha-lib__item-info">
                    <span class="alpha-lib__item-label">{{ it.kind === 'node' ? it.type : it.name }}</span>
                    <span class="alpha-lib__item-meta">{{ quickShelfLabel(it) }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div v-for="block in listBlocks" :key="block.cat" class="alpha-lib__category">
              <div class="alpha-lib__category-header" :class="{ 'alpha-lib__category-header--static': block.static }" @click="block.static ? undefined : toggleCategory(block.cat)">
                <span v-if="!block.static" class="alpha-lib__category-chevron">
                  <IconChevronDown v-if="isExpanded(block)" /><IconChevronRight v-else />
                </span>
                <span class="alpha-lib__category-name">{{ block.label }}</span>
                <span class="alpha-lib__category-count">{{ block.names.length }}</span>
              </div>
              <div v-if="isExpanded(block)" class="alpha-lib__category-items">
                <div
                  v-for="name in block.names.slice(0, takeOf(block))"
                  :key="name"
                  class="alpha-lib__item"
                  :class="{ 'alpha-lib__item--favorite': favSet.has(name), 'alpha-lib__item--hot': usageOf(name) > 0, 'alpha-lib__item--unavail': isUnavailable(name) }"
                  :draggable="canDragNode(name)"
                  :title="itemTitle(name)"
                  @dragstart="onNodeDragStart($event, name)"
                  @mouseenter="showPreview(name, $event)"
                  @mouseleave="hidePreview"
                  @contextmenu="onNodeContextmenu($event, name)"
                >
                  <span class="alpha-lib__item-icon" :style="{ background: (defOf(name).color || mutedFallback()) + '26', color: defOf(name).color || mutedFallback() }">
                    <NodeIcon :name="name" :icon-override="defOf(name).icon" />
                  </span>
                  <div class="alpha-lib__item-info">
                    <span class="alpha-lib__item-label">
                      <span class="alpha-lib__item-name">{{ name }}</span>
                      <span v-if="cnOf(name)" class="alpha-lib__item-cn">{{ cnOf(name) }}</span>
                    </span>
                    <span v-if="defOf(name).description" class="alpha-lib__item-desc">{{ defOf(name).description }}</span>
                  </div>
                  <!-- #e5484d/#d9a441 无等值 token（--an-danger=#ff453a、--an-warning=#ff9f0a 均不等），T03 保留 -->
                  <span v-if="isUnavailable(name)" class="alpha-lib__item-av" :title="'不可用: ' + (avOf(name).reason || '依赖不可用')" style="color: #e5484d; font-size: var(--an-text-xs2); margin-left: 4px; font-weight: 600">⚠ 不可用</span>
                  <span v-if="isGrace(name)" class="alpha-lib__item-av-grace" :title="'探测暂失败(宽限期内): ' + (avOf(name).reason || '')" style="color: #d9a441; font-size: var(--an-text-xs2); margin-left: 4px; font-weight: 600">⚠ 抖动</span>
                  <span v-if="pkgOfName(name)" class="alpha-lib__item-pkg">{{ pkgOfName(name) }}</span>
                  <button class="alpha-lib__item-fav" :class="{ 'is-fav': favSet.has(name) }" :title="favSet.has(name) ? '取消收藏' : '收藏'" :aria-pressed="favSet.has(name) ? 'true' : 'false'" :aria-label="(favSet.has(name) ? '取消收藏' : '收藏') + ' ' + name" @click.stop="toggleFavorite(name)">
                    <IconBookmark :filled="favSet.has(name)" />
                  </button>
                </div>
                <button v-if="restOf(block) > 0" type="button" class="azb__btn" :title="moreTitle(block)" @click="growCategory(block.cat)">
                  再显示 {{ Math.min(NODE_PAGE, restOf(block)) }} 条（这一节共 {{ block.names.length }}）
                </button>
              </div>
            </div>
          </div>
        </template>

        <template v-else-if="activeTab === 'workflows'">
          <PanelFrameEmpty v-if="workflowLoading" class="alpha-lib__empty" text="加载中..." />
          <PanelFrameEmpty v-else-if="workflowListView.length === 0" class="alpha-lib__empty" :text="filteredQuery.trim() ? '未找到匹配项' : '暂无工作流 — 点击顶部 + 新建'" />
          <div v-else class="alpha-lib__list">
            <div class="alpha-lib__category">
              <div class="alpha-lib__category-header alpha-lib__category-header--static">
                <span class="alpha-lib__category-name">工作流</span>
                <span class="alpha-lib__category-count">{{ workflowListView.length }}</span>
              </div>
              <div class="alpha-lib__category-items">
                <div v-for="wf in workflowListView" :key="wf.id" class="alpha-lib__item alpha-lib__item--workflow" title="点击打开该工作流; 右键更多操作" @click="openWorkflowFromLibrary(wf)" @contextmenu="onItemContextmenu($event, wf.id, 'workflow', wf.name || wf.id)">
                  <span class="alpha-lib__item-icon" style="background: var(--an-primary-tint); color: var(--an-primary)"><IconWorkflow /></span>
                  <div class="alpha-lib__item-info">
                    <span class="alpha-lib__item-label">{{ wf.name || wf.id }}</span>
                    <span class="alpha-lib__item-meta">{{ workflowMeta(wf) }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <PanelFrameEmpty v-if="blueprintList.length === 0 && !props.templates.length" class="alpha-lib__empty" :text="searchQuery ? '未找到匹配项' : '暂无蓝图/模板'" />
          <div v-else class="alpha-lib__list">
            <div v-if="props.templates.length" class="alpha-lib__category">
              <div class="alpha-lib__category-header alpha-lib__category-header--static">
                <span class="alpha-lib__category-name">模板</span>
                <span class="alpha-lib__category-count">{{ props.templates.length }}</span>
              </div>
              <div class="alpha-lib__category-items">
                <div v-for="tpl in props.templates" :key="'tpl-' + tpl.id" class="alpha-lib__item alpha-lib__item--template" draggable="true" :title="tpl.description || tpl.name" @dragstart="onTemplateDragStart($event, tpl)" @click="onTemplateClick(tpl)">
                  <span class="alpha-lib__item-icon" style="background: var(--an-primary-tint); color: var(--an-primary)"><IconTemplate /></span>
                  <div class="alpha-lib__item-info">
                    <span class="alpha-lib__item-label">{{ tpl.name }}</span>
                    <span class="alpha-lib__item-meta">{{ tpl.category || '模板' }} · {{ tpl.nodes?.length || 0 }} 节点</span>
                    <span v-if="tpl.description" class="alpha-lib__item-desc">{{ tpl.description.split('\n')[0] }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div v-if="blueprintList.length" class="alpha-lib__category">
              <div class="alpha-lib__category-header alpha-lib__category-header--static">
                <span class="alpha-lib__category-name">蓝图</span>
                <span class="alpha-lib__category-count">{{ blueprintList.length }}</span>
                <button class="azb__btn" type="button" data-action="toggle-blueprint-versions" :aria-pressed="showAllBlueprintVersions ? 'true' : 'false'" :title="showAllBlueprintVersions ? '仅显示当前版本' : '显示全部版本'" @click="showAllBlueprintVersions = !showAllBlueprintVersions">{{ showAllBlueprintVersions ? '仅当前' : '全部版本' }}</button>
              </div>
              <div class="alpha-lib__category-items">
                <div v-for="bp in blueprintList" :key="bp.id" :data-blueprint-id="bp.id" :data-bp-current="bp.isCurrent ? '1' : undefined" :data-bp-source="bp.source" class="alpha-lib__item alpha-lib__item--blueprint" :class="{ 'is-current-def': bp.isCurrent, 'is-current-target': highlightedBlueprintId === bp.id }" draggable="true" :title="`${bp.displayName} (${bp.inputs.length}输入 / ${bp.outputs.length}输出)`" @dragstart="onBlueprintDragStart($event, bp)" @contextmenu="onItemContextmenu($event, bp.id, 'blueprint', bp.displayName)">
                  <span class="alpha-lib__item-icon" style="background: var(--an-primary-tint); color: var(--an-primary)">
                    <img v-if="opdefIconDataUrl(bp.iconOpdef)" :src="opdefIconDataUrl(bp.iconOpdef)" class="alpha-lib__item-opdef-icon" alt="" />
                    <IconBlueprint v-else />
                  </span>
                  <div class="alpha-lib__item-info">
                    <span class="alpha-lib__item-label">{{ bp.displayName }}</span>
                    <span class="alpha-lib__item-meta alpha-lib__item-meta--internal">{{ bp.internalName }} · v{{ bp.typeVersion }} · {{ bp.sourceLabel }}</span>
                    <span class="alpha-lib__item-meta">{{ bp.inputs.length }} 输入 · {{ bp.outputs.length }} 输出</span>
                    <span v-if="bp.iconNotice" class="alpha-lib__item-meta alpha-lib__item-meta--opdef-notice" data-opdef-notice role="status" :title="bp.iconNotice">图标资源：{{ bp.iconNotice }}</span>
                    <span v-if="bp.isCurrent" class="alpha-lib__bp-current" data-bp-tag="current">当前定义</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </BoardShell>

    <Teleport to="body">
      <div v-if="previewName" class="alpha-lib-preview" :style="previewStyle">
        <div class="alpha-lib-preview__head" :style="{ background: previewColor }">
          <span class="alpha-lib-preview__dot" style="background: #fff"></span>
          <span class="alpha-lib-preview__title">{{ previewTitle }}</span>
          <span class="alpha-lib-preview__badge">预览</span>
        </div>
        <div class="alpha-lib-preview__body">
          <div v-for="w in previewData.widgets" :key="'w:' + w.name" class="alpha-lib-preview__row is-widget">
            <span class="alpha-lib-preview__k">{{ w.name }}</span>
            <span class="alpha-lib-preview__v">{{ previewValue(w.defVal) }}</span>
          </div>
          <div v-for="(r, i) in previewData.rows" :key="'r:' + i" class="alpha-lib-preview__row is-slot">
            <span class="alpha-lib-preview__pip"></span>
            <span class="alpha-lib-preview__k">{{ r.slot ? r.slot.name : '' }}</span>
            <span style="flex: 1"></span>
            <span class="alpha-lib-preview__k is-out">{{ r.out ? r.out.name : '' }}</span>
            <span class="alpha-lib-preview__pip is-out"></span>
          </div>
          <div v-if="previewDesc" class="alpha-lib-preview__desc">{{ previewDesc }}</div>
          <div v-if="previewHelpBlocks.length" class="alpha-lib-preview__help">
            <template v-for="(b, bi) in previewHelpBlocks" :key="'help:' + bi">
              <div v-if="b.type === 'h'" class="alpha-lib-preview__help-h">{{ b.inline.map((s) => s.text).join('') }}</div>
              <div v-else-if="b.type === 'p'" class="alpha-lib-preview__help-p">{{ b.inline.map((s) => s.text).join('') }}</div>
              <div v-else class="alpha-lib-preview__help-li">{{ b.items.map((it) => it.map((s) => s.text).join('')).join('；') }}</div>
            </template>
          </div>
        </div>
      </div>
    </Teleport>

    <div v-if="ctxMenu.visible" class="alpha-context-menu" data-overlay="library-context" :style="ctxMenuStyle" @click.stop @contextmenu.prevent.stop>
      <CtxMenu />
    </div>

    <div v-if="ctxDefDialog.visible" class="alpha-lib-defdialog__mask" @click="closeDefDialog">
      <div class="alpha-lib-defdialog" @click.stop>
        <div class="alpha-lib-defdialog__header">
          <span class="alpha-lib-defdialog__title">节点定义: {{ ctxDefDialog.name }}</span>
          <button class="alpha-lib-defdialog__close" @click="closeDefDialog">×</button>
        </div>
        <pre class="alpha-lib-defdialog__body">{{ ctxDefDialog.json }}</pre>
      </div>
    </div>

    <div v-if="ctxRenameDialog.visible" class="alpha-lib-defdialog__mask" @click="closeRenameDialog">
      <div class="alpha-lib-defdialog" @click.stop>
        <div class="alpha-lib-defdialog__header">
          <span class="alpha-lib-defdialog__title">重命名工作流</span>
          <button class="alpha-lib-defdialog__close" @click="closeRenameDialog">×</button>
        </div>
        <div class="alpha-lib-rename__body">
          <input class="alpha-lib-rename__input" :value="ctxRenameDialog.name" placeholder="输入新的工作流名称" @input="onRenameInput" @keydown.enter="confirmRenameWorkflow" />
          <div class="alpha-lib-rename__actions">
            <button class="alpha-lib-rename__btn" @click="closeRenameDialog">取消</button>
            <button class="alpha-lib-rename__btn alpha-lib-rename__btn--primary" @click="confirmRenameWorkflow">确定</button>
          </div>
        </div>
      </div>
    </div>
  </SidePanel>
</template>

<style scoped>
/* 头部收成一行（用户 2026-10-21）：页签只留图标，收藏紧跟页签成一组，计数在状态条；选择器一律带 `.alpha-lib` 前缀 —— 皮肤里那几格是 `.node-editor-shell .alpha-lib__x`（两位）；不带前缀打不中，改了就静默没样式；2026-11-12 两栏统一：这一行坐在 BoardShell 头部里，高度**不再私抬令牌**（旧版 34px；与右栏 28px 错开一条线）—— 页签/收藏收进 24px 档去适配壳的 --azb-head-h，左右与应用态；板块同一条头线。自带内衬与下边线撤掉，壳已经给了 */
.alpha-lib .alpha-lib__header {
  flex: 1;
  min-width: 0;
  padding: 0;
  border-bottom: 0;
  align-items: center;
}
.alpha-lib .alpha-lib__tabs {
  padding: 0;
  gap: 6px;
}
.alpha-lib .alpha-lib__tabs .alpha-lib__tab {
  width: var(--azb-tab-h);
  height: var(--azb-tab-h);
  padding: 0;
  justify-content: center;
}
.alpha-lib .alpha-lib__tabs .alpha-lib__tab svg { width: var(--azb-tab-icon); height: var(--azb-tab-icon); }
.alpha-lib .alpha-lib__tabs .alpha-lib__fav-toggle {
  margin-left: 0;
  width: var(--azb-tab-h);
  height: var(--azb-tab-h);
}
.alpha-lib .alpha-lib__tabs .alpha-lib__fav-toggle svg { width: var(--azb-tab-icon); height: var(--azb-tab-icon); }
.alpha-lib .alpha-lib__header-actions { padding-bottom: 0; }
/* 搜索与排序那一叠：搜索行吃共享的 .azb__searchrow（与右栏同一行同一内衬），
   这里只负责把两行竖起来；外边距归零，双倍缩进就是两栏长不一样的成因。 */
.alpha-lib .alpha-lib__filters {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}
.alpha-lib .alpha-lib__toolbar { padding: 6px var(--azb-pad) 2px; }
/* 三页各自的滚动区在壳的正文里吃满剩余高度（壳正文本身不滚，滚的是页内那一层） */
.alpha-lib .alpha-lib__content,
.alpha-lib .alpha-pkgs--embedded { flex: 1 1 auto; min-height: 0; }
/* 行排版（用户 2026-10-21「主文字和描述文字一样大，没有重点」）：主文字上一档并加粗，说明不动；原状实测：名称走 --an-font-body = 12px，且 label 自带的 font-weight:500 与说明（micro 也是 500）；只差 1px 号、字重相同 —— 屏上就是「两行一样大」。名称取阶梯上的 lg 档（--an-text-lg）；不写 13px 那种不在阶上的中间值（typography.css §2 记的教训：13 只有历史原因，没有层级）；--an-lib-icon = 芯片边长，按「一行大字 + 一行小字」的总高现算（lg×1.35 + 行距 1 + xs×1.4）；挂在字号档上：用户在「设置 → 主题 → 字号」里改这两档时图标跟着走，不会又脱节；它定义在 .alpha-lib 上、由同在这一栏里的「节点包」页（NodePackagesPanel）共读 —— 一个数只写一处 */
.alpha-lib {
  --an-lib-icon: calc(var(--an-text-lg) * 1.35 + var(--an-text-xs) * 1.4 + 1px);
}
.alpha-lib .alpha-lib__item-label {
  font-size: var(--azb-item-title-size);
  font-weight: 600;
  line-height: 1.35;
}
.alpha-lib .alpha-lib__item-icon {
  width: var(--an-lib-icon);
  height: var(--an-lib-icon);
}
.alpha-lib .alpha-lib__item-icon svg { width: 20px; height: 20px; }
.alpha-lib .alpha-lib__item-opdef-icon { width: 20px; height: 20px; object-fit: contain; display: block; }
.alpha-lib .alpha-lib__item-meta--opdef-notice { color: var(--an-warning, #c08a2e); }
/* 批次 3 · 面板容器窄屏夹取：仅 <1024 生效，桌面档外观零改动 */
@media (max-width: 1023px) {
  .alpha-lib { max-width: min(420px, calc(100vw - 24px)); }
  .alpha-lib .alpha-lib__header-actions { flex-wrap: wrap; }
}
@media (max-width: 639px) {
  .alpha-lib { max-width: 100vw; }
  .alpha-lib .alpha-lib__tabs { overflow-x: auto; }
}
</style>
