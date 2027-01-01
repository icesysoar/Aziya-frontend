<!--
  ui-AppLayoutStage.vue — 参数页「真应用布局舞台」
  与应用模式同一个真相源（ui.appLayout）与同一个节点渲染入口（NodePagePanel embedded，同 ui-DockNodePanel）。
  - 每个模块框 = appLayout.grid 树里的真实 leaf，位置/宽高比由 branch size 权重精确计算（非旧预览假槽位）；
  - 模块内容 = 该 leaf activeView（panel:<nodeId>）在当前图里的**真实节点对象**（真 id、真图数据，绝不合成假 id）；
  - 拖分隔条 → resizeStageSash；切标签 → setStageActiveView；拖模块标题到另一模块本体 → swapStageLeaves；
    拖到另一模块标签条（或拖标签 chip）→ mergeStageViews；全部由宿主经 emit('apply', nextTree) 写回 ui.setAppLayout。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NodePagePanel, resolveNodeTitle } from './node-content.ts'
import { layoutOf } from './node-capability.ts'
import {
  computeStageGeometry,
  mergeStageViews,
  nodeIdOfPanelId,
  resizeStageSash,
  setStageActiveView,
  swapStageLeaves,
  type StageLeafItem,
} from './hda-app-stage-model.ts'

type StageNode = { id: string; type?: string; data?: Record<string, any>; [k: string]: any }

const props = withDefaults(defineProps<{
  appLayout?: any
  nodes?: StageNode[]
  nodeDefs?: Record<string, any>
  selectedNodeId?: string | null
}>(), { appLayout: null, nodes: () => [], nodeDefs: () => ({}), selectedNodeId: null })

const emit = defineEmits<{
  (e: 'select', nodeId: string | null): void
  (e: 'apply', nextLayout: Record<string, any>): void
  (e: 'init'): void
}>()

const geo = computed(() => computeStageGeometry(props.appLayout))

const nodeById = computed(() => {
  const m = new Map<string, StageNode>()
  for (const n of props.nodes || []) {
    if (n && n.id != null) m.set(String(n.id), n)
  }
  return m
})

function titleOfView(pid: string): string {
  const n = nodeById.value.get(nodeIdOfPanelId(pid))
  if (n) return resolveNodeTitle(n as any)
  const p = (props.appLayout as any)?.panels?.[pid]
  return String(p?.title || nodeIdOfPanelId(pid))
}

function nodeOfLeaf(item: StageLeafItem): StageNode | null {
  return nodeById.value.get(nodeIdOfPanelId(item.activeView)) || null
}

function zoneOfNode(n: StageNode | null): string {
  const t = String(n?.type || '')
  return t ? String(layoutOf(t).zone || '') : ''
}

function leafStyle(item: StageLeafItem): Record<string, string> {
  const r = item.rect
  return { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` }
}

const scrollHost = ref<HTMLElement | null>(null)
const hostWidth = ref(0)
const zoom = ref(1)
let ro: ResizeObserver | null = null

onMounted(() => {
  if (scrollHost.value) hostWidth.value = scrollHost.value.clientWidth || 0
  if (typeof ResizeObserver === 'function' && scrollHost.value) {
    ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width || 0
      if (w > 0) hostWidth.value = w
    })
    ro.observe(scrollHost.value)
  }
})
onBeforeUnmount(() => { ro?.disconnect(); ro = null })

/** fitScale：默认铺满舞台可用宽度（1200 模型宽缩进右栏 ~360px 时约 0.3）；zoom 为用户倍率 */
const fitScale = computed(() => {
  const w = hostWidth.value || 360
  return Math.min(1.2, Math.max(0.05, w / geo.value.width))
})
const scaleK = computed(() => fitScale.value * zoom.value)
const canvasOuterStyle = computed(() => ({
  width: `${Math.round(geo.value.width * scaleK.value)}px`,
  height: `${Math.round(geo.value.height * scaleK.value)}px`,
}))
const canvasInnerStyle = computed(() => ({
  width: `${geo.value.width}px`,
  height: `${geo.value.height}px`,
  transform: `scale(${scaleK.value})`,
  transformOrigin: '0 0',
}))

function sashStyle(s: { axis: 'x' | 'y'; pos: number; crossStart: number; crossSpan: number }): Record<string, string> {
  const hitModel = 10 / (scaleK.value || 0.3)
  if (s.axis === 'x') {
    return {
      left: `${s.pos - hitModel / 2}px`,
      top: `${s.crossStart}px`,
      width: `${hitModel}px`,
      height: `${s.crossSpan}px`,
      cursor: 'col-resize',
    }
  }
  return {
    left: `${s.crossStart}px`,
    top: `${s.pos - hitModel / 2}px`,
    width: `${s.crossSpan}px`,
    height: `${hitModel}px`,
    cursor: 'row-resize',
  }
}

// ── 分隔条拖拽：实时写回 appLayout ──────────────────────────────────────────
let sashDrag: { branchPath: number[]; index: number; branchSpan: number; axis: 'x' | 'y'; startX: number; startY: number } | null = null

function onSashPointerDown(e: PointerEvent, s: { branchPath: number[]; index: number; branchSpan: number; axis: 'x' | 'y' }): void {
  e.preventDefault()
  e.stopPropagation()
  sashDrag = { branchPath: s.branchPath, index: s.index, branchSpan: s.branchSpan, axis: s.axis, startX: e.clientX, startY: e.clientY }
  window.addEventListener('pointermove', onSashPointerMove)
  window.addEventListener('pointerup', onSashPointerUp, { once: true })
}

function onSashPointerMove(e: PointerEvent): void {
  if (!sashDrag) return
  const rawDelta = sashDrag.axis === 'x' ? e.clientX - sashDrag.startX : e.clientY - sashDrag.startY
  sashDrag.startX = e.clientX
  sashDrag.startY = e.clientY
  const deltaModel = rawDelta / (scaleK.value || 0.3)
  if (!deltaModel) return
  const next = resizeStageSash(props.appLayout, sashDrag.branchPath, sashDrag.index, deltaModel, sashDrag.branchSpan)
  if (next) emit('apply', next)
}

function onSashPointerUp(): void {
  sashDrag = null
  window.removeEventListener('pointermove', onSashPointerMove)
}

// ── 标签切换与点选模块 ─────────────────────────────────────────────────────
function onTabClick(item: StageLeafItem, viewId: string): void {
  const next = setStageActiveView(props.appLayout, item.path, viewId)
  if (next) emit('apply', next)
  emit('select', nodeIdOfPanelId(viewId))
}

function onLeafSelect(item: StageLeafItem): void {
  emit('select', nodeIdOfPanelId(item.activeView))
}

function isSelectedLeaf(item: StageLeafItem): boolean {
  if (!props.selectedNodeId) return false
  return item.views.some((v) => nodeIdOfPanelId(v) === props.selectedNodeId)
}

// ── 拖拽换位 / 合并标签 ────────────────────────────────────────────────────
interface DragPayload { kind: 'leaf' | 'tab'; path: number[]; viewId?: string }
let dragPayload: DragPayload | null = null
const dropTargetKey = ref<string | null>(null)
const dropModeLabel = ref('')

function onDragStart(e: DragEvent, item: StageLeafItem, tabPid?: string): void {
  const pid = tabPid || ''
  dragPayload = pid ? { kind: 'tab', path: item.path, viewId: pid } : { kind: 'leaf', path: item.path }
  try { e.dataTransfer?.setData('text/plain', pid || item.key) } catch { /* jsdom 无 dataTransfer */ }
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  e.stopPropagation()
}

function onDragEnd(): void {
  dragPayload = null
  dropTargetKey.value = null
  dropModeLabel.value = ''
}

function onDragOver(e: DragEvent, item: StageLeafItem): void {
  if (!dragPayload) return
  e.preventDefault()
  const onTabs = !!(e.target as HTMLElement | null)?.closest?.('[data-als-tabs-zone]')
  dropTargetKey.value = item.key
  dropModeLabel.value = dragPayload.kind === 'tab' || onTabs ? '松开合并为标签页' : '松开交换模块位置'
}

function onDrop(e: DragEvent, item: StageLeafItem): void {
  e.preventDefault()
  e.stopPropagation()
  const payload = dragPayload
  dragPayload = null
  dropTargetKey.value = null
  dropModeLabel.value = ''
  if (!payload) return
  const onTabs = !!(e.target as HTMLElement | null)?.closest?.('[data-als-tabs-zone]')

  if (payload.kind === 'tab' && payload.viewId) {
    const beforePid = (e.target as HTMLElement | null)?.closest?.('[data-tab-pid]')?.getAttribute('data-tab-pid') || null
    const next = mergeStageViews(props.appLayout, [payload.viewId], payload.path, item.path, beforePid)
    if (next) emit('apply', next)
    emit('select', nodeIdOfPanelId(payload.viewId))
    return
  }

  if (onTabs) {
    const source = geo.value.leaves.find((l) => l.key === payload.path.join('/'))
    const ids = source ? source.views : []
    const next = mergeStageViews(props.appLayout, ids, payload.path, item.path)
    if (next) emit('apply', next)
    return
  }
  const next = swapStageLeaves(props.appLayout, payload.path, item.path)
  if (next) emit('apply', next)
}
</script>

<template>
  <div class="als-root" data-als-root>
    <div class="als-top">
      <span class="als-top__label">应用布局舞台</span>
      <label class="als-top__scale">
        缩放
        <input
          type="range"
          min="0.5"
          max="2.5"
          step="0.05"
          data-rsp-stage-scale
          data-als-zoom
          :value="zoom"
          @input="zoom = Number(($event.target as HTMLInputElement).value)"
        />
        <span class="als-top__pct">{{ Math.round(scaleK * 100) }}%</span>
      </label>
      <button type="button" class="als-btn" data-als-fit title="恢复按面板宽度等比缩放" @click="zoom = 1">适应宽度</button>
    </div>
    <div class="als-hint">
      与「应用」模式同一份布局：拖分隔条调宽高 · 拖模块标题到另一模块换位 · 拖到标签条合并标签页 · 改完 Ctrl+S 落盘
    </div>
    <div v-if="dropModeLabel" class="als-drop-tip" data-als-drop-tip>{{ dropModeLabel }}</div>

    <div v-if="geo.leaves.length" ref="scrollHost" class="als-scroll" data-als-scroll>
      <div class="als-canvas-outer" :style="canvasOuterStyle">
        <div class="als-canvas" :style="canvasInnerStyle" data-als-canvas>
          <div
            v-for="item in geo.leaves"
            :key="item.key"
            class="als-leaf"
            :class="{ 'is-selected': isSelectedLeaf(item), 'is-drop': dropTargetKey === item.key }"
            :style="leafStyle(item)"
            :data-als-leaf="item.key"
            :data-active-view="item.activeView"
            :data-rect-x="item.rect.x"
            :data-rect-y="item.rect.y"
            :data-rect-w="item.rect.w"
            :data-rect-h="item.rect.h"
            :data-node-id="nodeIdOfPanelId(item.activeView)"
            @click="onLeafSelect(item)"
            @dragover="onDragOver($event, item)"
            @dragleave="dropTargetKey === item.key && (dropTargetKey = null)"
            @drop="onDrop($event, item)"
          >
            <div
              class="als-leaf__tabs"
              data-als-tabs-zone
              draggable="true"
              :title="'拖动换位；拖到另一模块标签条合并为标签页'"
              @dragstart="onDragStart($event, item)"
              @dragend="onDragEnd"
            >
              <span
                v-for="pid in item.views"
                :key="pid"
                class="als-tab"
                :class="{ 'is-active': pid === item.activeView }"
                :data-tab-pid="pid"
                draggable="true"
                @click.stop="onTabClick(item, pid)"
                @dragstart="onDragStart($event, item, pid)"
                @dragend="onDragEnd"
              >{{ titleOfView(pid) }}</span>
            </div>
            <div class="als-leaf__body">
              <div class="als-panel" :data-zone="zoneOfNode(nodeOfLeaf(item))" :data-diy-scope="nodeIdOfPanelId(item.activeView)">
                <NodePagePanel
                  v-if="nodeOfLeaf(item)"
                  :node="nodeOfLeaf(item)!"
                  :node-defs="props.nodeDefs"
                  embedded
                />
                <div v-else class="als-missing" :data-missing-node="nodeIdOfPanelId(item.activeView)">
                  应用布局引用的节点不在当前画布层：{{ nodeIdOfPanelId(item.activeView) }}
                </div>
              </div>
            </div>
          </div>

          <div
            v-for="s in geo.sashes"
            :key="s.key"
            class="als-sash"
            :class="[`als-sash--${s.axis}`]"
            :style="sashStyle(s)"
            :data-als-sash="s.key"
            :data-sash-axis="s.axis"
            @pointerdown="onSashPointerDown($event, s)"
          >
            <div class="als-sash__bar" />
          </div>
        </div>
      </div>
    </div>

    <div v-else class="als-empty-box" data-als-empty>
      <div>当前工作流还没有应用布局快照。</div>
      <button type="button" class="als-btn als-btn--primary" data-als-init @click="emit('init')">
        用当前图真实节点生成应用布局
      </button>
    </div>
  </div>
</template>

<style scoped>
.als-root { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.als-top { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--an-foreground); }
.als-top__label { font-weight: 600; }
.als-top__scale { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; color: var(--an-muted-foreground); font-size: 11px; }
.als-top__scale input[type='range'] { width: 56px; }
.als-top__pct { min-width: 32px; font-variant-numeric: tabular-nums; }
.als-btn {
  height: 22px; padding: 0 8px; border: 1px solid var(--an-border); border-radius: var(--an-radius-2xs);
  background: var(--an-card); color: var(--an-foreground); font-size: 11px; cursor: pointer;
}
.als-btn:hover { border-color: var(--an-primary); color: var(--an-primary); }
.als-btn--primary { border-color: var(--an-primary); color: var(--an-primary); }
.als-hint { font-size: 11px; line-height: 1.45; color: var(--an-muted-foreground); }
.als-drop-tip { font-size: 11px; color: var(--an-primary); }
.als-scroll { width: 100%; overflow: auto; border: 1px solid var(--an-border); background: var(--an-background); }
.als-canvas-outer { position: relative; margin: 0 auto; }
.als-canvas { position: absolute; left: 0; top: 0; overflow: hidden; }

.als-leaf {
  position: absolute; box-sizing: border-box; display: flex; flex-direction: column;
  border: 1px solid var(--an-border); background: var(--an-card); overflow: hidden;
}
.als-leaf.is-selected { border-color: var(--an-primary); outline: 1px solid var(--an-primary); outline-offset: -2px; z-index: 5; }
.als-leaf.is-drop { outline: 2px dashed var(--an-primary); outline-offset: -3px; z-index: 6; }
.als-leaf__tabs {
  flex: 0 0 auto; height: 36px; box-sizing: border-box; display: flex; align-items: stretch;
  background: var(--an-input); border-bottom: 1px solid var(--an-border);
  overflow: hidden; cursor: grab; user-select: none;
}
.als-tab {
  display: inline-flex; align-items: center; padding: 0 10px; max-width: 50%; min-width: 0;
  font-size: var(--an-text-sm); color: var(--an-muted-foreground);
  border-right: 1px solid var(--an-border); cursor: pointer;
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
}
.als-tab.is-active { background: var(--an-card); color: var(--an-foreground); font-weight: 600; }
.als-leaf__body { flex: 1 1 auto; min-height: 0; overflow: hidden; position: relative; }
.als-panel {
  width: 100%; height: 100%; min-height: 0; display: flex; flex-direction: column;
  overflow: hidden; background: var(--an-card); container: dockpanel / size;
}
.als-panel > :deep(*:first-child) { flex: 1; min-height: 0; }
.als-panel[data-zone='bottom'] { justify-content: flex-end; overflow-y: auto; }
.als-panel :deep(.node-content--legacy-source .node-content__params) { display: none; }
.als-panel :deep(.alpha-node-page--legacy-source .alpha-node-page__body) { padding: 0; }
@container dockpanel (max-height: 420px) {
  .als-panel :deep(.node-content__params) { display: none; }
}
.als-missing { padding: 10px; font-size: 11px; color: var(--an-muted-foreground); }
.als-sash { position: absolute; z-index: 15; background: transparent; display: flex; }
.als-sash--x { flex-direction: row; align-items: stretch; justify-content: center; }
.als-sash--y { flex-direction: column; align-items: center; }
.als-sash__bar { background: var(--an-border); pointer-events: none; }
.als-sash--x .als-sash__bar { width: 1px; height: 100%; }
.als-sash--y .als-sash__bar { height: 1px; width: 100%; }
.als-sash:hover .als-sash__bar { background: var(--an-primary); }
.als-empty-box { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px; font-size: 12px; color: var(--an-muted-foreground); border: 1px dashed var(--an-border); }
</style>
