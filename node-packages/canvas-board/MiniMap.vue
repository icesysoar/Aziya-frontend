<script setup lang="ts">
/**
 * canvas-board/MiniMap.vue — 白板的小地图（导航概览）
 * ============================================================================
 * SoulLens「灵境」那种空间型无限画布，长距离导航靠的不是滚轮/拖拽，而是一枚常驻概览：
 * 整张图缩进去、当前视口框出来，点一下瞬移到那。这一枚就是那配件。
 *
 * 判据一律不在这里：投影比例、留白、视口框换算全在 `src/lib/canvas-core.ts`
 * （`minimapModel` / `minimapToWorld`），本组件只做两件事：
 *   ① 把 `model` 画成一枚 `<svg>`（背景 + 卡矩形 + 视口框）；
 *   ② 把指针事件换算回**世界坐标**回投给宿主（`@navigate(wx, wy)`），
 *      具体"跳不跳、跳多快"由 Board 调 `glideView` 决定，不在这里写第二份。
 *
 * 用 `viewBox = 0 0 width height` 让 svg 按 CSS 自由缩放，指针换算时再按实际渲染尺寸折回
 * model 坐标系（见 `toWorld`），所以按钮摆多大都不影响命中精度。
 */
import { minimapToWorld, type MiniMapModel } from '../../src/node-canvas-core.ts'

const props = defineProps<{ model: MiniMapModel, readonly?: boolean }>()
const emit = defineEmits<{ (e: 'navigate', wx: number, wy: number): void }>()

let dragging = false

function toWorld(e: PointerEvent): { x: number, y: number } {
  const el = e.currentTarget as SVGElement
  const rect = el.getBoundingClientRect()
  const mx = ((e.clientX - rect.left) / (rect.width || 1)) * props.model.width
  const my = ((e.clientY - rect.top) / (rect.height || 1)) * props.model.height
  return minimapToWorld(props.model, mx, my)
}

function onDown(e: PointerEvent): void {
  dragging = true
  try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId) } catch { /* noop */ }
  const w = toWorld(e)
  emit('navigate', w.x, w.y)
}
function onMove(e: PointerEvent): void {
  if (!dragging) return
  const w = toWorld(e)
  emit('navigate', w.x, w.y)
}
function onUp(e: PointerEvent): void {
  dragging = false
  try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId) } catch { /* noop */ }
}
</script>

<template>
  <div class="canvas-minimap" data-testid="canvas-minimap" :class="{ 'is-readonly': readonly }">
    <div class="canvas-minimap__title">小地图</div>
    <svg
      class="canvas-minimap__svg"
      :viewBox="`0 0 ${model.width} ${model.height}`"
      data-testid="canvas-minimap-svg"
      @pointerdown.stop.prevent="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="onUp"
    >
      <rect class="canvas-minimap__bg" :width="model.width" :height="model.height" />
      <rect
        v-for="n in model.nodes"
        :key="n.id"
        class="canvas-minimap__node"
        :class="`is-${n.type}`"
        :x="n.x"
        :y="n.y"
        :width="Math.max(1, n.width)"
        :height="Math.max(1, n.height)"
        :fill="n.color || undefined"
        :data-testid="`canvas-minimap-node-${n.id}`"
      />
      <rect
        class="canvas-minimap__view"
        :x="model.viewRect.x"
        :y="model.viewRect.y"
        :width="Math.max(2, model.viewRect.width)"
        :height="Math.max(2, model.viewRect.height)"
        data-testid="canvas-minimap-view"
      />
    </svg>
  </div>
</template>

<style scoped>
.canvas-minimap {
  position: absolute;
  right: var(--an-space-3);
  bottom: 3.5rem;
  z-index: 6;
  display: flex;
  flex-direction: column;
  width: 12.5rem;
  border: var(--an-control-border-width) solid var(--an-border);
  border-radius: var(--an-control-radius-md);
  background: var(--an-background);
  box-shadow: 0 var(--an-space-1) var(--an-space-4) rgb(0 0 0 / 12%);
  overflow: hidden;
  user-select: none;
}
.canvas-minimap__title {
  font-size: var(--an-control-font-size-micro);
  line-height: 1.125rem;
  padding: var(--an-space-0) var(--an-control-pad-x);
  color: var(--an-muted-foreground);
  border-bottom: var(--an-control-border-width) solid var(--an-border);
  background: var(--an-background);
}
.canvas-minimap__svg {
  display: block;
  width: 100%;
  height: 9.375rem;
  cursor: crosshair;
  touch-action: none;
}
/* 底色吃规范 token：旧注释说 `--an-canvas-bg` 全仓没有定义处 —— 那正是要修的，不是留着字面量的理由。
   白板本体那张纸的底色在 --an-background（暗/亮两档自动跟随），小地图与它同一片纸，
   写死浅色值 在暗档就是一块白疤。 */
.canvas-minimap__bg { fill: var(--an-background); }
.canvas-minimap__node {
  fill: var(--an-muted-foreground);
  opacity: 0.78;
}
.canvas-minimap__node.is-group { fill: var(--an-primary); opacity: 0.18; }
.canvas-minimap__node.is-draw { display: none; }
.canvas-minimap__view {
  fill: var(--an-primary-soft);
  stroke: var(--an-primary);
  stroke-width: 1.5;
}
</style>
