<!-- ui-BlueprintDiyStage.vue — 单个蓝图板块 DIY 舞台
  定位：展示「对应的那一个蓝图板块」的真实界面（与 DockNodePanel 同一个 NodePagePanel embedded、
  同一满幅样式、同一 data-diy-scope），不摆整个应用窗口四栏。
  DIY 交互：开启点选后点击舞台内任意元素即选中它（拦截点击防误触发业务按钮），在元素上画实时高亮框，
  并把相对选择器与当前计算样式上抛给 DIY 编辑器，改完 CSS 经 data-diy-scope 同步到应用模式。
-->
<template>
  <div class="bds-root" data-bds-root>
    <div class="bds-bar">
      <button
        type="button"
        class="bds-btn azb__btn an-control-btn"
        data-shell-control="button"
        :class="{ 'is-on': pickMode }"
        data-bds-pick-toggle
        :title="pickMode ? '换装模式开启中：点击界面元素直接换零件皮肤；关闭后可正常点击使用内部按钮' : '开启后可点击舞台元素换装'"
        @click="pickMode = !pickMode"
      >{{ pickMode ? '换装模式：开（点哪换哪）' : '换装模式：关（可试用界面）' }}</button>
      <span class="bds-hint">{{ pickedSelector ? '已选中零件，在下方一键换皮肤' : '点下面界面里的按钮 / 卡片 / 文字，就能给它换样式' }}</span>
      <button v-if="pickedSelector" type="button" class="bds-btn bds-btn--ghost azb__btn an-control-btn" data-shell-control="button" data-bds-clear-pick @click="clearPick">取消选中</button>
    </div>

    <div ref="canvasRef" class="bds-canvas" :data-zone="zoneOfNode(node)" :data-diy-scope="String(node.id)" data-bds-canvas @click.capture="onCanvasClick" @mouseover.capture="onCanvasOver" @mouseleave="hoverStyle = null">
      <NodePagePanel :node="node" :node-defs="nodeDefs" embedded />
    </div>

    <!-- 高亮框：position:fixed 用视口坐标，滚动/缩放时经监听实时重算 -->
    <div v-if="pickMode && hoverRect && (!pickedRect || !sameRect(hoverRect, pickedRect))" class="bds-hover" :style="hoverRectStyle" data-bds-hover-box></div>
    <div v-if="pickedRect" class="bds-picked" :style="pickedRectStyle" data-bds-picked-box>
      <span class="bds-picked-tag" :title="pickedSelector">{{ shortSelector }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NodePagePanel } from './node-content.ts'
import { layoutOf } from './node-capability.ts'
import { selectorForElement, styleSummaryOf } from './stage-element-selector.ts'
import { detectPartKind, groupSelectorForElement, partLabelOf } from './core-diy-parts.ts'

const props = defineProps<{
  node: { id: string; type?: string; data?: Record<string, any>; [k: string]: any }
  nodeDefs?: Record<string, any>
  externalSelector?: string
}>()
const emit = defineEmits<{
  (e: 'select-selector', selector: string | null, computedSummary: Record<string, string>): void
}>()

const canvasRef = ref<HTMLElement | null>(null)
const pickMode = ref(true)
const pickedSelector = ref('')
const hoverStyle = ref<Record<string, string> | null>(null)
const hoverRect = ref<{ l: number; t: number; w: number; h: number } | null>(null)
const pickedRect = ref<{ l: number; t: number; w: number; h: number } | null>(null)

let lastPickedEl: Element | null = null
let mo: MutationObserver | null = null
let rafId = 0

function zoneOfNode(n: unknown): string {
  return String(layoutOf(String((n as any)?.type || '')).zone || '')
}

function sameRect(a: { l: number; t: number; w: number; h: number }, b: { l: number; t: number; w: number; h: number }): boolean {
  return a.l === b.l && a.t === b.t && a.w === b.w && a.h === b.h
}

function rectToStyle(r: { l: number; t: number; w: number; h: number }): Record<string, string> {
  return { left: `${r.l}px`, top: `${r.t}px`, width: `${r.w}px`, height: `${r.h}px` }
}
const hoverRectStyle = computed(() => hoverRect.value ? rectToStyle(hoverRect.value) : {})
const pickedRectStyle = computed(() => pickedRect.value ? rectToStyle(pickedRect.value) : {})
const shortSelector = computed(() => pickedSelector.value.length > 42 ? '…' + pickedSelector.value.slice(-40) : pickedSelector.value)

function refreshPickedRect(): void {
  if (!pickedSelector.value) { pickedRect.value = null; return }
  let el: Element | null = null
  if (canvasRef.value) {
    try { el = canvasRef.value.querySelector(pickedSelector.value) } catch { el = null }
  }
  if (!el && lastPickedEl && lastPickedEl.isConnected && canvasRef.value?.contains(lastPickedEl)) el = lastPickedEl
  if (!el) return
  lastPickedEl = el
  const r = el.getBoundingClientRect()
  pickedRect.value = { l: r.left, t: r.top, w: r.width, h: r.height }
}

function onViewportScrollOrResize(): void {
  if (pickedSelector.value) refreshPickedRect()
}

/** 让舞台工具条与画布顶部落在右栏滚动容器可视区内（右栏可能保留着上次滚动位置） */
function resetHostScrollTop(): void {
  let cur: HTMLElement | null = canvasRef.value?.parentElement || null
  while (cur) {
    const oy = getComputedStyle(cur).overflowY
    if (oy === 'auto' || oy === 'scroll') { cur.scrollTop = 0; break }
    cur = cur.parentElement
  }
}

function clearPick(): void {
  pickedSelector.value = ''
  lastPickedEl = null
  pickedRect.value = null
  emit('select-selector', null, {})
}

function onCanvasClick(e: MouseEvent): void {
  if (!pickMode.value) return
  const root = canvasRef.value
  const target = e.target as HTMLElement | null
  if (!root || !target || !root.contains(target)) return
  e.preventDefault()
  e.stopPropagation()
  const sel = selectorForElement(target, root)
  if (!sel) { clearPick(); return }
  pickedSelector.value = sel
  lastPickedEl = target
  const r = target.getBoundingClientRect()
  pickedRect.value = { l: r.left, t: r.top, w: r.width, h: r.height }
  const kind = detectPartKind(target)
  emit('select-selector', sel, {
    ...styleSummaryOf(target),
    partKind: kind,
    partLabel: partLabelOf(target, kind),
    groupSelector: groupSelectorForElement(target, root),
  })
}

function onCanvasOver(e: MouseEvent): void {
  if (!pickMode.value) return
  const root = canvasRef.value
  const target = e.target as HTMLElement | null
  if (!root || !target || !root.contains(target)) { hoverStyle.value = null; hoverRect.value = null; return }
  hoverStyle.value = {}
  const r = target.getBoundingClientRect()
  hoverRect.value = { l: r.left, t: r.top, w: r.width, h: r.height }
}

watch(() => props.externalSelector, (sel) => {
  if (!sel) { pickedSelector.value = ''; lastPickedEl = null; pickedRect.value = null; return }
  if (sel !== pickedSelector.value) {
    pickedSelector.value = sel
    nextTick(refreshPickedRect)
  }
})

watch(pickMode, (on) => {
  if (!on) { hoverRect.value = null; hoverStyle.value = null }
})

watch(() => props.node.id, () => {
  clearPick()
  nextTick(resetHostScrollTop)
})

onMounted(() => {
  resetHostScrollTop()
  window.addEventListener('resize', onViewportScrollOrResize, { passive: true })
  document.addEventListener('scroll', onViewportScrollOrResize, { capture: true, passive: true })
  if (typeof MutationObserver !== 'undefined' && canvasRef.value) {
    mo = new MutationObserver(() => {
      if (!pickedSelector.value || rafId) return
      rafId = requestAnimationFrame(() => { rafId = 0; refreshPickedRect() })
    })
    mo.observe(canvasRef.value, { attributes: true, childList: true, subtree: true })
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onViewportScrollOrResize)
  document.removeEventListener('scroll', onViewportScrollOrResize, true)
  if (mo) mo.disconnect()
  if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
})
</script>

<style scoped>
.bds-root { display: flex; flex-direction: column; gap: 6px; position: relative; }
.bds-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.bds-btn {
  flex: 0 0 auto;
  padding: 3px 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-bg-soft);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
}
.bds-btn.is-on { border-color: var(--an-primary); color: var(--an-primary); }
.bds-btn--ghost { background: transparent; border-color: transparent; color: var(--an-muted-foreground); }
.bds-hint { font: var(--an-font-caption); color: var(--an-muted-foreground); flex: 1 1 auto; min-width: 120px; }
/* 与应用模式 ui-DockNodePanel 同一满幅几何：原尺寸不缩放，内部超高自滚 */
.bds-canvas {
  width: 100%;
  height: 320px;
  min-height: 220px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--an-card);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  container: dockpanel / size;
}
.bds-canvas > :deep(*:first-child) { flex: 1; min-height: 0; }
.bds-canvas :deep(.node-content--legacy-source .node-content__params) { display: none; }
.bds-canvas :deep(.alpha-node-page--legacy-source .alpha-node-page__body) { padding: 0; }
.bds-canvas[data-zone='bottom'] { justify-content: flex-end; overflow-y: auto; }
@container dockpanel (max-height: 420px) {
  .bds-canvas :deep(.node-content__params) { display: none; }
}
.bds-hover, .bds-picked {
  position: fixed;
  pointer-events: none;
  z-index: 9998;
  border-radius: var(--an-radius-xs);
}
.bds-hover { outline: 1px dashed var(--an-primary); outline-offset: 0; }
.bds-picked {
  outline: 2px solid var(--an-primary);
  outline-offset: 0;
  z-index: 9999;
}
.bds-picked-tag {
  position: absolute;
  left: 0;
  top: -22px;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 1px 6px;
  background: var(--an-primary);
  color: var(--an-primary-foreground);
  font: var(--an-font-caption);
  border-radius: var(--an-radius-xs);
}
</style>
