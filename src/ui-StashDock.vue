<!--；StashDock.vue — 编辑态「暂存区」底部 Dock（macOS Dock 样式, 2026-10-26 二版）；一版教训（用户反馈「跟苹果差距很远 + 收起只下去一半」）:；· 文字长条芯片 / 顶沿把手行都不像 macOS ⇒ 二版改**纯图标瓷砖**（与节点库图标同源）；名字走悬停提示; 把手行整个移除 —— Dock 常驻贴底居中, 没有「收起」这回事；（一版收起 bug 的根源: translateY(calc(100%-18px)) 扣不掉 14px 底距, 永远露半截）；· 动画全走 transform/opacity（合成器路径）: 入场滑升、悬停放大涟漪（纯 CSS；:hover + 相邻兄弟 + :has, 零 JS 逐帧）、按压回弹; prefers-reduced-motion 全降级；· 拖动幽灵 Teleport 到 body: 容器 backdrop-filter 会劫持 fixed 后代的包含块；· 本组件只负责「Dock 外观 + 芯片拖动 + 动作按钮」; 落点判定 / 快照读写 / 布局重建；由父组件 AppDockLayout 完成（保存 / 还原 / 收空 / 恢复出厂四动作）；-->
<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { catalogGlyph } from './node-icon-catalog.ts'
import { nodeIconKey } from './node-icon-key.ts'
const props = defineProps<{
  /** 存放项（节点 id + 节点类型 + 显示名; icon = 画布节点头同一解析链的 TYPE_ICON_GLYPHS key） */
  items: Array<{ id: string; type?: string; title: string; icon?: string }>
  /** dock 正在被拖动 tab → Dock 高亮为可接收（拖回此处 = 隐藏） */
  targetActive?: boolean
  /** 是否已有保存的布局快照（还原按钮的可用态由父组件按快照在不在而定） */
  hasSnapshot?: boolean
}>()

const emit = defineEmits<{
  /** 把手拖出（松手坐标由父组件判定落点） */
  (e: 'place', payload: { id: string; x: number; y: number }): void
  (e: 'chip-drag', payload: { id: string; title: string; x: number; y: number } | null): void
  /** 收空工作区（全部板块收进 Dock, 露出纯骨架 —— 原「重置」语义, 保留） */
  (e: 'reset'): void
  /** 保存布局快照 / 还原布局快照（读写住父组件, 落 ui-state 白名单键） */
  (e: 'save'): void
  (e: 'restore'): void
  /** 恢复出厂布局（回默认三栏; 已在按钮上做两段确认, 触发即执行） */
  (e: 'factory'): void
}>()

/* ui-60: 板块对应图标 —— key 由父组件按画布节点头同一解析链给出（resolveNodeIcon）；这里只兜底名字推断；⚠ 字形经 v-html 注入, 元素上**没有** scoped data-v 属性 ⇒ scoped CSS 的；`.stash-dock__chip-icon svg { stroke/尺寸 }` 永远匹配不上（一版瓷砖空白的根因:；根 svg 只写了 fill="none" 而描边在 CSS 里 —— fill 吃掉字形 = 什么都看不见）；因此 stroke/线帽/尺寸全部内联在 svg 根元素上, 不依赖任何 CSS */
function vnodeToHtml(v: any): string {
  if (v == null || v === false) return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (Array.isArray(v)) return v.map(vnodeToHtml).join('')
  const tag = (typeof v.type === 'string' ? v.type : 'g') as string
  const props = (v.props || {}) as Record<string, unknown>
  const attrs = Object.entries(props)
    .filter(([k]) => k !== 'class' && k !== 'style' && !k.startsWith('on'))
    .map(([k, val]) => ` ${k}="${String(val ?? '')}"`)
    .join('')
  return `<${tag}${attrs}>${vnodeToHtml(v.children)}</${tag}>`
}
function chipIcon(iconKey: string | undefined, type?: string): string {
  // 兜底也按**类型**走那一片叶子（从前这里是 `inferTypeIconKey(title)` —— 显示名是用户随便起的；改名就该换身份，而且同一颗节点在页签与暂存区会念两个字形）
  const key = iconKey || nodeIconKey({ type: String(type || '') })
  // 2026-11-29 统一兜底：与画布同一读数 catalogGlyph
  const glyph = catalogGlyph(key).glyph
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${vnodeToHtml(glyph)}</svg>`
}

// ── 恢复出厂的两段确认（破坏性动作不弹窗, 就地二次确认; 2.6s 不确认自动退档） ──
const armFactory = ref(false)
let armTimer: number | null = null
function disarmFactory() {
  armFactory.value = false
  if (armTimer != null) { window.clearTimeout(armTimer); armTimer = null }
}
function onFactoryClick() {
  if (!armFactory.value) {
    armFactory.value = true
    if (armTimer != null) window.clearTimeout(armTimer)
    armTimer = window.setTimeout(disarmFactory, 2600)
    return
  }
  disarmFactory()
  emit('factory')
}

// ── 芯片拖出 → 交父组件判定落点（跟手幽灵 Teleport 到 body, 见文件头注） ────
let chipId = ''
let chipMoved = false
const ghost = ref<{ id: string; title: string; x: number; y: number } | null>(null)
function startChip(it: { id: string; title: string }, e: PointerEvent) {
  e.preventDefault()
  e.stopPropagation()
  chipId = it.id
  chipMoved = false
  ghost.value = { id: it.id, title: it.title, x: e.clientX, y: e.clientY }
  window.addEventListener('pointermove', onChipMove)
  window.addEventListener('pointerup', onChipUp)
}
function onChipMove(e: PointerEvent) {
  if (!ghost.value) return
  chipMoved = true
  ghost.value = { ...ghost.value, x: e.clientX, y: e.clientY }
  emit('chip-drag', { id: ghost.value.id, title: ghost.value.title, x: e.clientX, y: e.clientY })
}
function onChipUp(e: PointerEvent) {
  window.removeEventListener('pointermove', onChipMove)
  window.removeEventListener('pointerup', onChipUp)
  const id = chipId
  const moved = chipMoved
  ghost.value = null
  emit('chip-drag', null)
  chipId = ''
  chipMoved = false
  // 未移动 = 当成点击（不落位），避免误触把节点塞进栏里
  if (id && moved) emit('place', { id, x: e.clientX, y: e.clientY })
}
onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onChipMove)
  window.removeEventListener('pointerup', onChipUp)
  disarmFactory()
})
</script>

<template>
  <div
    class="stash-dock"
    :class="{ 'is-target': !!targetActive }"
    data-stash-dock
  >
    <div class="stash-dock__bar">
      <!-- 暂存图标瓷砖: 拖出落左/中/右栏; 拖 dock tab 回 Dock = 收纳（名字走悬停原生提示） -->
      <div class="stash-dock__track">
        <template v-if="items.length">
          <button
            v-for="it in items"
            :key="it.id"
            class="azb__btn an-control-btn stash-dock__chip"
            type="button"
            data-shell-control="button"
            :aria-label="it.title"
            :title="`${it.title} — 拖出到左/中/右栏 → 使用态可见`"
            @pointerdown="startChip(it, $event)"
          >
            <span class="stash-dock__chip-icon" aria-hidden="true" v-html="chipIcon(it.icon, it.type)"></span>
          </button>
        </template>
        <span v-else class="stash-dock__hint">暂存区 · 没入栏的板块存放在这里</span>
      </div>
      <span class="stash-dock__sep" aria-hidden="true"></span>
      <!-- 布局四动作: 保存 / 还原 / 收空 / 恢复出厂（读写与重建都在父组件） -->
      <div class="stash-dock__acts">
        <button class="azb__btn an-control-btn stash-dock__act" type="button" data-shell-control="button" aria-label="保存布局" @click="emit('save')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 2.4v6.8" />
            <path d="m5.3 6.5 2.7 2.7 2.7-2.7" />
            <path d="M2.8 10.6v1.6a1.2 1.2 0 0 0 1.2 1.2h8a1.2 1.2 0 0 0 1.2-1.2v-1.6" />
          </svg>
          <span class="stash-dock__tip">保存布局</span>
        </button>
        <button class="azb__btn an-control-btn stash-dock__act" :class="{ 'is-off': !hasSnapshot }" type="button" data-shell-control="button" aria-label="还原布局" @click="emit('restore')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 9.2V2.4" />
            <path d="M5.3 5.1 8 2.4l2.7 2.7" />
            <path d="M2.8 10.6v1.6a1.2 1.2 0 0 0 1.2 1.2h8a1.2 1.2 0 0 0 1.2-1.2v-1.6" />
          </svg>
          <span class="stash-dock__tip">还原布局</span>
        </button>
        <button class="azb__btn an-control-btn stash-dock__act" type="button" data-shell-control="button" aria-label="收空工作区" @click="emit('reset')">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m4.6 2.8 3.4 3 3.4-3" />
            <path d="m4.6 6.8 3.4 3 3.4-3" />
            <path d="M3.2 13h9.6" />
          </svg>
          <span class="stash-dock__tip">收空工作区</span>
        </button>
        <button class="azb__btn an-control-btn stash-dock__act" :class="{ 'is-arm': armFactory }" type="button" data-shell-control="button" :aria-label="armFactory ? '再点一次确认恢复出厂布局' : '恢复出厂布局'" @click="onFactoryClick">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3.2 6.4A5.2 5.2 0 1 1 3 9.6" />
            <path d="M2.4 2.9v3.6h3.6" />
          </svg>
          <span class="stash-dock__tip">{{ armFactory ? '再点一次确认' : '恢复出厂布局' }}</span>
        </button>
      </div>
    </div>
    <!-- 拖动幽灵（跟手; Teleport 到 body —— 容器 backdrop-filter 会劫持 fixed 包含块） -->
    <Teleport to="body">
      <div
        v-if="ghost"
        class="stash-dock__ghost"
        :style="{ left: ghost.x + 12 + 'px', top: ghost.y - 34 + 'px' }"
      >{{ ghost.title }}</div>
    </Teleport>
  </div>
</template>

<style scoped>
/* ── Dock 本体（macOS 材质: 玻璃卡面 + 重模糊 + 发丝描边 + 大柔影, 悬离底边 12px） ── */
.stash-dock {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 12px;
  margin-inline: auto;
  width: fit-content;
  max-width: calc(100% - 32px);
  z-index: 8;
  border-radius: 22px;
  background: color-mix(in srgb, var(--an-card, #fff) 72%, transparent);
  border: 1px solid var(--an-border);
  box-shadow:
    0 12px 40px rgba(0, 0, 0, 0.22),
    0 2px 8px rgba(0, 0, 0, 0.12),
    inset 0 0 0 0.5px color-mix(in srgb, var(--an-card-foreground, #f5f5f7) 8%, transparent);
  backdrop-filter: blur(28px) saturate(1.8);
  user-select: none;
  padding: 4px 12px 10px;
  animation: stash-dock-in 0.55s cubic-bezier(0.22, 1.3, 0.36, 1);
}
@keyframes stash-dock-in {
  from { transform: translateY(150%); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}
/* 拖 tab 悬停可接收 */
.stash-dock.is-target {
  border-color: var(--accent, #2d9089);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--accent, #2d9089) 22%, transparent),
    0 12px 40px rgba(0, 0, 0, 0.22);
}
/* ── 内容行: 图标瓷砖 | 分隔线 | 布局动作（底对齐, 顶部留放大余量） ─────────── */
.stash-dock__bar {
  display: flex;
  align-items: flex-end;
  gap: 10px;
}
.stash-dock__track {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  min-width: 0;
  flex: 0 1 auto;
  max-width: min(52vw, 640px);
  overflow-x: auto;
  overflow-y: hidden;
  /* 顶部留放大余量: 悬停放大向上生长（≈11px）, 不被滚动容器裁切 */
  padding: 14px 2px 0;
  scrollbar-width: none;
}
.stash-dock__track::-webkit-scrollbar { display: none; }
.stash-dock__hint {
  font: var(--font-xxs-12) var(--font-family-body);
  color: var(--an-muted-foreground, #8e8e93);
  white-space: nowrap;
  padding: 0 6px 12px;
}
.stash-dock__sep {
  flex: 0 0 auto;
  align-self: center;
  width: 1px;
  height: 30px;
  background: color-mix(in srgb, var(--an-border) 85%, transparent);
}
/* ── 暂存图标瓷砖（macOS Dock 项: 方形圆角 + 居中板块图标, 名字走悬停提示） ── */
.stash-dock__chip {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: var(--an-radius-lg);
  border: 1px solid color-mix(in srgb, var(--an-border) 70%, transparent);
  background: color-mix(in srgb, var(--an-input, #232325) 88%, transparent);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
  cursor: grab;
  touch-action: none;
  transform-origin: 50% 100%;
  transition: transform 0.25s cubic-bezier(0.25, 1.5, 0.45, 1), border-color 0.15s ease, box-shadow 0.15s ease;
}
.stash-dock__chip:hover {
  border-color: color-mix(in srgb, var(--accent, #2d9089) 55%, transparent);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
}
.stash-dock__chip:active { cursor: grabbing; }
/* 板块图标（主色, 与节点库/节点模式同源）; svg 字形的 stroke/尺寸内联在字符串里 ——
   v-html 内容不带 scoped 属性, 这里的选择器碰不到它（见 chipIcon 头注） */
.stash-dock__chip-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: var(--accent, #2d9089);
}
/* ── 布局动作瓷砖（幽灵样式, hover 主色 tint; tip 浮现在瓷砖上方） ──────────── */
.stash-dock__acts { display: flex; align-items: flex-end; gap: 8px; flex: 0 0 auto; }
.stash-dock__act {
  position: relative;
  flex: 0 0 auto;
  width: 38px;
  height: 38px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: var(--an-radius-lg);
  border: 1px solid transparent;
  background: transparent;
  color: var(--an-muted-foreground, #8e8e93);
  cursor: pointer;
  transform-origin: 50% 100%;
  transition: transform 0.25s cubic-bezier(0.25, 1.5, 0.45, 1), color 0.15s ease, border-color 0.15s ease, background-color 0.15s ease;
}
.stash-dock__act svg { width: 19px; height: 19px; display: block; }
.stash-dock__act:hover {
  color: var(--accent, #2d9089);
  border-color: color-mix(in srgb, var(--accent, #2d9089) 45%, transparent);
  background: color-mix(in srgb, var(--accent, #2d9089) 10%, transparent);
}
/* 还原按钮暂无快照: 降透明示意（仍可点 → 父组件会用 toast 说明, 不做死按钮） */
.stash-dock__act.is-off { opacity: 0.38; }
/* 恢复出厂二次确认档: 红色警示 */
/* #e5484d 无等值 token（--an-danger=#ff453a 不等值），按 T03 口径保留 */
.stash-dock__act.is-arm,
.stash-dock__act.is-arm:hover {
  color: #e5484d;
  border-color: color-mix(in srgb, #e5484d 55%, transparent);
  background: color-mix(in srgb, #e5484d 12%, transparent);
}
/* 悬停 tip（macOS Dock 气泡; 只挂动作瓷砖 —— 瓷砖区有滚动容器, 用原生 title） */
.stash-dock__tip {
  position: absolute;
  bottom: calc(100% + 12px);
  left: 50%;
  transform: translateX(-50%) translateY(4px) scale(0.94);
  padding: 5px 11px;
  border-radius: var(--an-radius-s);
  background: var(--an-card, #fff);
  border: 1px solid var(--an-border);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.2);
  color: var(--an-card-foreground, #f5f5f7);
  font: 500 var(--font-xxs-12) var(--font-family-body);
  line-height: 1;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.3, 1.3, 0.5, 1);
}
.stash-dock__act:hover .stash-dock__tip { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); transition-delay: 0.1s; }
/* ── macOS Dock 放大涟漪（本枚大放, 邻位半档; transform 不占布局零重排） ───── */
.stash-dock__chip:hover,
.stash-dock__act:hover { transform: scale(1.22) translateY(-3px); }
.stash-dock__chip:hover + .stash-dock__chip,
.stash-dock__chip:has(+ .stash-dock__chip:hover),
.stash-dock__act:hover + .stash-dock__act,
.stash-dock__act:has(+ .stash-dock__act:hover) { transform: scale(1.08) translateY(-1px); }
.stash-dock__chip:active,
.stash-dock__act:active { transform: scale(0.9); transition-duration: 0.09s; }
.stash-dock__chip:focus-visible,
.stash-dock__act:focus-visible {
  outline: 2px solid color-mix(in srgb, var(--accent, #2d9089) 65%, transparent);
  outline-offset: 1px;
}
/* 拖动幽灵（fixed 于视口; 组件根的 backdrop-filter 不影响它 —— 已 Teleport 到 body） */
.stash-dock__ghost {
  position: fixed;
  z-index: 2000;
  padding: 3px 10px;
  border-radius: var(--an-radius-pill);
  background: var(--accent, #2d9089);
  color: var(--an-primary-foreground, #ffffff);
  font: var(--font-xxs-12) var(--font-family-body);
  pointer-events: none;
  white-space: nowrap;
}
/* 减少动态效果: 动画与过渡全部直切 */
@media (prefers-reduced-motion: reduce) {
  .stash-dock { animation: none; }
  .stash-dock__chip,
  .stash-dock__act,
  .stash-dock__tip { transition: none; }
}
</style>
