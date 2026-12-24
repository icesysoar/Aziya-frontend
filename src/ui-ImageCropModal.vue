<!--
  ImageCropModal.vue — 头像裁剪弹窗（nodes-50：上传后先裁剪再保存，方形输出）
  ============================================================================
  交互：图片在视口内可**拖动平移** + **缩放**（滑块 / 滚轮 / ± 按钮）；中央 200×200
  方形裁剪框；确认后输出 256×256 JPEG **Blob**（emit confirm）。无第三方依赖。

  精确裁切改进（用户反馈「没办法精确裁切、很难调」，2026-09-24）—— 三处病根与治法：
  ① 缩放锚定错误（主犯）：旧实现 transform-origin 在图片中心，构图偏移（offset≠0）
     时一缩放画面就朝反方向漂移，用户被迫「缩一下拖一下」拉锯。治法 = 缩放一律以
     **视口中心（= 裁剪框中心）为锚**：数学上等价于 offset 等比缩放
     （offset' = offset × scale'/scale，见 anchorScaleOffset 推导），缩放时盯着的
     内容点纹丝不动。
  ② 没有微调手段：补 **滚轮缩放**（视口内 ±5%/档，锚定）+ **方向键微调**
     （1px，Shift=10px）+ **± 按钮**（±2% 锚定）+ **双击复位**（回到铺满状态）。
  ③ 滑块范围与 fit 值打架：旧滑块 min=10% 固定，大图 fit 算出 8.7% 时输入框把
     显示值钳到 10% —— UI 与实际 scale 状态不一致（且无法再缩小）。治法 = 滑块
     min/max 动态跟随 fit 派生范围，任何状态下滑块都能如实表达当前 scale。

  ⚠ 回归教训（v2 动态范围上线后用户实测「调一下变成 1000% 然后调不回来」）：
  动态 max = fit×100 在图片**未加载完成**（nat 停在 1×1 哨兵）时算出 260 倍 →
  滑块上限 26000%，一拖即 1000%+；图片加载完成后 max 骤降回正常值，scale 却
  停在高位 —— 滑块柄与实际缩放对不上，±（±2%）/滚轮（5%）在巨大图片上视觉
  无感，体感「调不回来」。三层治法（缺一不可）：
  a) loaded 守卫：未加载态滑块/滚轮/±/方向键/确认全部禁用（切断源头）；
  b) computeSliderRange 2000% 硬顶（双保险，见函数注释）；
  c) 显式「复位」按钮 + 双击复位（用户侧兜底，任何状态一键回铺满）。

  （2026-09-18）：输出为 **Blob** —— 头像落盘成图片文件，base64 塞 JSON
  会撑大配置且不可缓存。dataURL 仅保留作为待裁剪原图的预览来源。
  ============================================================================
-->
<script lang="ts">
/**
 * 视口中心锚定缩放的位移补偿（纯函数，导出供单测）。
 * 推导：offset = 图片中心相对视口中心的偏移（px，缩放后坐标）。
 * 「视口中心对应的图片内容点不动」⇔ 图片中心偏移按缩放比等比缩放：
 *   offset' = offset × (scale' / scale)。裁剪框居中于视口 ⇒ 锚点即裁剪框中心。
 */
export function anchorScaleOffset(
  offset: { x: number; y: number },
  oldScale: number,
  newScale: number,
): { x: number; y: number } {
  const k = oldScale > 0 ? newScale / oldScale : 1
  return { x: offset.x * k, y: offset.y * k }
}

/** 滑块范围上限硬顶（%）：超出 20 倍的放大对裁剪毫无意义 */
const SLIDER_HARD_CAP_PCT = 2000
/** 滑块范围默认上限（%） */
const SLIDER_DEFAULT_MAX_PCT = 400
/** 滑块范围默认下限（%） */
const SLIDER_DEFAULT_MIN_PCT = 10

/**
 * 缩放钳制（纯函数，导出供单测）—— 统一换算单位后钳制。
 * ⚠ 真凶回归（用户连续三轮报「一动就 1000%/10.0× 且调不回来」）：v2~v5 的
 * setScale 直接 `max(sliderMin, next)` —— sliderMin 是**百分比**（10）而 next 是
 * **倍数**（1.05），单位混用导致任何 <10 的合法 scale 一律被顶成 10（=1000%），
 * 且 Math.max(10, 9.x)=10 使缩小操作全部失效（「调不回来」）。
 * 本函数先 /100 把百分比边界换算成倍数域再钳制，配单测锁死该场景。
 */
export function clampScale(next: number, minPct: number, maxPct: number): number {
  const lo = Math.max(0.0001, minPct) / 100
  const hi = Math.max(lo, maxPct) / 100
  const v = Number(next)
  if (!Number.isFinite(v)) return lo
  return Math.min(hi, Math.max(lo, v))
}

/**
 * 滑块范围派生（纯函数，导出供单测）。
 * min = 允许缩小的下限（默认 10%；大图 fit 更低时跟随 fit）；
 * max = 铺满裁剪框所需 fit 与默认 400% 取大，再被硬顶 2000% 封顶。
 * 回归教训（用户实测「调一下 1000% 回不来」）：图片未加载时 nat 为 1×1 哨兵，
 * fit 派生 max 曾飙到 26000% —— 组件层须配合「未加载禁用缩放」守卫，
 * 本函数再加 2000% 硬顶双保险，两层缺一不可。
 */
export function computeSliderRange(
  nat: { w: number; h: number },
  view: number,
  crop: number,
): { min: number; max: number } {
  const w = Math.max(1, nat.w)
  const h = Math.max(1, nat.h)
  const minScale = Math.max(view / w, view / h, crop / w, crop / h)
  const fitPct = Math.ceil(minScale * 100)
  return {
    min: Math.min(SLIDER_DEFAULT_MIN_PCT, Math.floor(minScale * 100)),
    max: Math.min(SLIDER_HARD_CAP_PCT, Math.max(SLIDER_DEFAULT_MAX_PCT, fitPct)),
  }
}

/** 对数滑块内部精度（0..1000 千分位） */
const SLIDER_T_MAX = 1000

/**
 * 缩放表述重构（用户实测「打开就是 1000% 太吓人」后的重新设计）：
 * 小图铺满裁剪框必然出现大百分比 —— "1000%" 是数学必然，但这个数字零信息量且吓人。
 * 改为语义化表述：放大态报倍数（"放大 9.8×"），缩小态报百分比（"缩至 41%"），1:1 直说。
 */
export function formatScaleLabel(scale: number): string {
  const s = Number(scale)
  if (!Number.isFinite(s) || (s >= 0.99 && s <= 1.01)) return '1:1'
  if (s > 1) return `放大 ${s.toFixed(1)}×`
  return `缩至 ${Math.round(s * 100)}%`
}

/**
 * 滑块位置 t（0..1000）→ 缩放百分比（对数刻度）。
 * 回归教训（用户实测「最小值 1000%、调一下是 20」）：线性刻度下 10%~1000% 的
 * 跨度把常用区间（50%~200%）挤在滑块中段一小截，手感是「调一下就从一头蹦到
 * 另一头」。对数刻度让**滑块中点 = √(min×max)**（10~1000 跨度下正好 100%），
 * 常用区间拉开到滑块中部大片位置。
 */
export function sliderTToPct(t: number, minPct: number, maxPct: number): number {
  const lo = Math.max(0.0001, minPct)
  const hi = Math.max(lo, maxPct)
  const clamped = Math.min(SLIDER_T_MAX, Math.max(0, t))
  return lo * Math.pow(hi / lo, clamped / SLIDER_T_MAX)
}

/** 缩放百分比 → 滑块位置 t（0..1000，对数刻度；sliderTToPct 的逆映射） */
export function pctToSliderT(pct: number, minPct: number, maxPct: number): number {
  const lo = Math.max(0.0001, minPct)
  const hi = Math.max(lo, maxPct)
  // 退化区间（hi === lo）：log(hi/lo)=log(1)=0 作分母会产生 0/0=NaN，恒返回最小位置
  if (hi <= lo) return 0
  const p = Math.min(hi, Math.max(lo, pct))
  return Math.round(SLIDER_T_MAX * Math.log(p / lo) / Math.log(hi / lo))
}
</script>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
// 缩放那一格换成注册表的数值件（自带 ± 与彩色滑块），原来那两颗「缩小/放大」是同一件事的第二份
import { controlOf } from './core-registry.ts'
const AnNumberStepper = controlOf('number')

const props = defineProps<{ src: string }>()
const emit = defineEmits<{ (e: 'confirm', blob: Blob): void; (e: 'cancel'): void }>()

const VIEW = 260   // 预览视口边长
const CROP = 200   // 裁剪框边长（居中方块）
const OUT = 256    // 输出分辨率

const imgEl = ref<HTMLImageElement | null>(null)
const scale = ref(1)
const offset = ref({ x: 0, y: 0 })
const dragging = ref(false)
const dragStart = ref({ x: 0, y: 0, ox: 0, oy: 0 })
const nat = ref({ w: 1, h: 1 })
/** 图片真实加载完成标志（nat=1×1 哨兵态下所有缩放交互禁用 —— 治「1000% 回不来」回归） */
const loaded = ref(false)

const imgStyle = computed(() => ({
  // 中心锚定：图片中心 = 视口中心 + offset（与 clamp/confirm 的坐标公式一致）
  transform: `translate(calc(-50% + ${offset.value.x}px), calc(-50% + ${offset.value.y}px)) scale(${scale.value})`,
}))
/** 语义化缩放表述（放大报倍数 / 缩小报百分比 / 1:1） */
const scaleLabel = computed(() => formatScaleLabel(scale.value))
/** 放大预览态：任何 scale>1 都意味着输出会插值放大（画质损失） */
const upscaling = computed(() => loaded.value && scale.value > 1.01)
/** 小图硬伤：短边 < 128px（输出 256 的一半）时放大必有明显模糊 */
const smallImage = computed(() => loaded.value && Math.min(nat.value.w, nat.value.h) < 128)

/** 最小缩放 = 图片必须完整覆盖裁剪框 */
function computeMinScale() {
  return Math.max(VIEW / nat.value.w, VIEW / nat.value.h, CROP / nat.value.w, CROP / nat.value.h)
}
/** 滑块范围动态派生（含 2000% 硬顶；未加载态由 loaded 守卫整体禁用） */
const sliderRange = computed(() => computeSliderRange(nat.value, VIEW, CROP))
const sliderMin = computed(() => sliderRange.value.min)
const sliderMax = computed(() => sliderRange.value.max)

/** 统一缩放入口：以视口中心为锚（offset 等比补偿）+ 边界钳制（clampScale 内统一单位）+ 视口内回弹 */
function setScale(next: number) {
  if (!loaded.value) return
  const clamped = clampScale(next, sliderMin.value, sliderMax.value)
  offset.value = anchorScaleOffset(offset.value, scale.value, clamped)
  scale.value = clamped
  clampOffset()
}
function fit() {
  if (!loaded.value) return
  // 走 clampScale 兜底（正常时 fitPct ∈ [min,max] 恒等返回；防未来 range 公式改动出界）
  scale.value = clampScale(computeMinScale(), sliderMin.value, sliderMax.value)
  offset.value = { x: 0, y: 0 }
  clampOffset()
}
watch(scale, () => {
  // （用户反馈「缩放不能是 0 有问题，图像没办法拉满」）：**不钳制缩放语义**——
  // 允许自由缩小摆构图；图片小于裁剪框时 clampOffset 自动居中（lim=0），确认输出不足区域补白底。
  clampOffset()
})
function clampOffset() {
  const hw = (nat.value.w * scale.value) / 2
  const hh = (nat.value.h * scale.value) / 2
  const limX = Math.max(0, hw - CROP / 2)
  const limY = Math.max(0, hh - CROP / 2)
  offset.value = {
    x: Math.min(limX, Math.max(-limX, offset.value.x)),
    y: Math.min(limY, Math.max(-limY, offset.value.y)),
  }
}
function imgError() {
  nat.value = { w: 1, h: 1 }
  loaded.value = false
  window.alert('图片加载失败，请换一张图片')
}
function onImgLoad() {
  const el = imgEl.value
  if (el) nat.value = { w: el.naturalWidth || 1, h: el.naturalHeight || 1 }
  loaded.value = true
  fit()
}
function onDown(e: PointerEvent) {
  dragging.value = true
  dragStart.value = { x: e.clientX, y: e.clientY, ox: offset.value.x, oy: offset.value.y }
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
}
function onMove(e: PointerEvent) {
  if (!dragging.value) return
  offset.value = {
    x: dragStart.value.ox + (e.clientX - dragStart.value.x),
    y: dragStart.value.oy + (e.clientY - dragStart.value.y),
  }
  clampOffset()
}
function onUp() { dragging.value = false }

// ── 精确微调三件套（未加载态一律 no-op，防哨兵 nat 下缩放失控） ──────────────
/** 滚轮缩放（锚定视口中心）：乘法步进 ±5%/档，手感与图片尺寸无关 */
function onWheel(e: WheelEvent) {
  e.preventDefault()
  if (!loaded.value) return
  setScale(scale.value * (e.deltaY > 0 ? 0.95 : 1 / 0.95))
}
/** 方向键微调平移：1px 精调，Shift=10px 粗调 */
function onKeydown(e: KeyboardEvent) {
  if (!loaded.value) return
  const stepPx = e.shiftKey ? 10 : 1
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-stepPx, 0],
    ArrowRight: [stepPx, 0],
    ArrowUp: [0, -stepPx],
    ArrowDown: [0, stepPx],
  }
  const d = moves[e.key]
  if (!d) return
  e.preventDefault()
  offset.value = { x: offset.value.x + d[0], y: offset.value.y + d[1] }
  clampOffset()
}
/** ± 按钮锚定缩放（约 ±2%/次，比滑块 1% 更少但可连续点按） */
/** 对数滑块双向绑定：位置 t ↔ 缩放百分比（wheel/± 改 scale 时滑块自动跟随） */
const sliderT = computed<number>({
  get: () => pctToSliderT(scale.value * 100, sliderMin.value, sliderMax.value),
  set: (t: number) => { setScale(sliderTToPct(t, sliderMin.value, sliderMax.value) / 100) },
})

function confirm() {
  if (!loaded.value) return
  const el = imgEl.value
  if (!el) return
  const canvas = document.createElement('canvas')
  canvas.width = OUT
  canvas.height = OUT
  const ctx = canvas.getContext('2d')
  if (!ctx) return emit('cancel')
  // 图片左上角（视口坐标）：视口中心 + 偏移 - 半宽高
  const leftX = VIEW / 2 + offset.value.x - (nat.value.w * scale.value) / 2
  const leftY = VIEW / 2 + offset.value.y - (nat.value.h * scale.value) / 2
  const sx = (VIEW / 2 - CROP / 2 - leftX) / scale.value
  const sy = (VIEW / 2 - CROP / 2 - leftY) / scale.value
  ctx.drawImage(el, sx, sy, CROP / scale.value, CROP / scale.value, 0, 0, OUT, OUT)
  // 输出二进制 Blob（不再 toDataURL）—— 调用方直接 PUT 上传，落盘为真图片文件。
  // toBlob 是异步回调；拿不到 blob（极少数编码失败）时按取消处理，绝不产出半成品。
  canvas.toBlob(
    (blob) => { blob ? emit('confirm', blob) : emit('cancel') },
    'image/jpeg',
    0.92,
  )
}

// 时序修复：src 是 dataURL，img 可能在组件挂载前就 complete（@load 不再触发）
// -> watch imgEl ref，就绪且 complete 时立即取自然尺寸（否则 nat 恒 1x1，视口全白）
watch(imgEl, (el) => { if (el && el.complete) onImgLoad() })
</script>

<template>
  <div class="crop-mask" @click.self="emit('cancel')">
    <div class="crop-modal" role="dialog" aria-label="裁剪头像">
      <div class="crop-modal__head">
        <span>裁剪头像</span>
        <button class="crop-modal__close" type="button" title="取消" @click="emit('cancel')">✕</button>
      </div>
      <div
        class="crop-modal__viewport"
        :style="{ width: VIEW + 'px', height: VIEW + 'px' }"
        tabindex="0"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="onUp"
        @pointercancel="onUp"
        @wheel="onWheel"
        @keydown="onKeydown"
        @dblclick="fit"
      >
        <img ref="imgEl" :src="props.src" class="crop-modal__img" :style="imgStyle" draggable="false" @load="onImgLoad" @error="imgError" />
        <div class="crop-modal__shade" aria-hidden="true"></div>
        <div class="crop-modal__frame" :style="{ width: CROP + 'px', height: CROP + 'px' }" aria-hidden="true"></div>
      </div>
      <div class="crop-modal__scale">
        <!-- 2026-10-21：这一格也换成注册表的数值件 —— 它自带 ± 两颗，原来那两颗「缩小/放大」是同一件事的第二份 -->
        <AnNumberStepper
          class="crop-modal__stepper"
          :model-value="sliderT"
          :min="0"
          :max="1000"
          :step="10"
          label="缩放比例（对数刻度）"
          :disabled="!loaded"
          @update:model-value="(v: string) => (sliderT = Number(v))"
        />
        <span class="crop-modal__pct" :class="{ 'crop-modal__pct--warn': upscaling }">{{ scaleLabel }}</span>
      </div>
      <p v-if="upscaling" class="crop-modal__warn">
        {{ smallImage
          ? `原图仅 ${nat.w}×${nat.h}，已放大 ${scale.toFixed(1)}× —— 画质会明显模糊，强烈建议换更大的图片`
          : `当前为放大预览（${scale.toFixed(1)}×），输出图片会插值放大` }}
      </p>
      <p class="crop-modal__hint">滚轮缩放 · 拖动平移 · 方向键微调（Shift = 10px）· 双击复位 · 初始为铺满裁剪框</p>
      <div class="crop-modal__actions">
        <button class="crop-modal__btn" type="button" :disabled="!loaded" @click="fit">复位</button>
        <button class="crop-modal__btn" type="button" @click="emit('cancel')">取消</button>
        <button class="crop-modal__btn crop-modal__btn--primary" type="button" :disabled="!loaded" @click="confirm">确认裁剪</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.crop-mask { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,0.45); display: flex; align-items: center; justify-content: center; }
.crop-modal {
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 12px; border-radius: var(--an-radius-lg);
  /* 兜底 #1f1f21 无等值 token，按 T03 口径保留；--paper-surface 暗档真值 #232325、亮档 #f2f2f7 */
  background: var(--an-popover, var(--paper-surface, #1f1f21));
  border: 1px solid var(--an-border);
  box-shadow: 0 16px 48px rgba(0,0,0,0.35);
}
.crop-modal__head { display: flex; align-items: center; justify-content: space-between; width: 100%; font: var(--an-font-heading); color: var(--an-card-foreground, #f5f5f7); }
.crop-modal__close { border: none; background: transparent; color: var(--an-muted-foreground, #8e8e93); cursor: pointer; font: var(--an-font-body); }
.crop-modal__viewport {
  position: relative; overflow: hidden; border-radius: var(--an-radius-md); outline: none;
  /* 深色底 + 棋盘格：裁剪场景惯例，不随浅色主题变白（用户实测白屏）；#1a1a1a/#262626 无等值 token，T03 保留 */
  background-color: #1a1a1a;
  background-image:
    linear-gradient(45deg, #262626 25%, transparent 25%, transparent 75%, #262626 75%),
    linear-gradient(45deg, #262626 25%, transparent 25%, transparent 75%, #262626 75%);
  background-size: 16px 16px;
  background-position: 0 0, 8px 8px;
  touch-action: none; cursor: grab;
}
/* 键盘微调焦点态：细边框提示视口已聚焦（方向键可用） */
.crop-modal__viewport:focus-visible { box-shadow: 0 0 0 2px var(--an-primary, #2d9089); }
.crop-modal__viewport:active { cursor: grabbing; }
.crop-modal__img { position: absolute; top: 50%; left: 50%; transform-origin: center center; user-select: none; pointer-events: none; max-width: none; }
.crop-modal__shade {
  position: absolute; inset: 0; pointer-events: none;
  box-shadow: 0 0 0 9999px rgba(0,0,0,0.45);
}
.crop-modal__frame {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  border: 2px solid var(--an-primary, #2d9089); border-radius: var(--an-avatar-radius); pointer-events: none;
}
.crop-modal__scale { display: flex; align-items: center; gap: 8px; width: 100%; font: var(--an-font-micro); color: var(--an-muted-foreground, #8e8e93); }
.crop-modal__scale input { flex: 1; accent-color: var(--an-primary, #2d9089); }
.crop-modal__scale input:disabled { opacity: 0.4; cursor: not-allowed; }
.crop-modal__zoom {
  width: 26px; height: 26px; flex: none; border-radius: var(--an-radius-m); cursor: pointer;
  border: 1px solid var(--an-border);
  background: transparent; color: var(--an-card-foreground, #f5f5f7);
  font: var(--an-font-body); line-height: 1; padding: 0;
}
.crop-modal__zoom:hover { border-color: var(--an-primary, #2d9089); }
.crop-modal__pct { min-width: 56px; text-align: right; font-variant-numeric: tabular-nums; }
/* #e0a13a 与 --an-warning(#ff9f0a) 不等值，T03 保留 */
.crop-modal__pct--warn { color: #e0a13a; }
.crop-modal__hint { margin: -4px 0 0; font: var(--an-font-caption); color: var(--an-muted-foreground, #8e8e93); }
.crop-modal__warn { margin: -4px 0 0; font: var(--an-font-caption); color: #e0a13a; line-height: 1.5; }
.crop-modal__actions { display: flex; gap: 10px; }
.crop-modal__btn {
  padding: 6px 18px; border-radius: var(--an-radius-md); border: 1px solid var(--an-border);
  background: transparent; color: var(--an-card-foreground, #f5f5f7); font: var(--an-font-body); font-family: inherit; cursor: pointer;
}
.crop-modal__btn--primary { background: var(--an-primary, #2d9089); border-color: var(--an-primary, #2d9089); color: var(--an-primary-foreground, #ffffff); }
.crop-modal__btn--primary:hover { background: var(--an-primary-hover, #36a89f); }
.crop-modal__btn:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
