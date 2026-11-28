<script setup lang="ts">
/**
 * PortFamilyMenu.vue — 族点 + **普通下拉菜单**（用户 2026-11-04 定的形状）
 * 用户原话：「改为普通下拉菜单的形式，点击后不再有扇形菜单」+「下拉菜单必须选择后才能拉线」
 * +「彩色圆点保持不动，点它就开下拉」。三件事在此成立：
 * ① 触发件仍是那排**纯色族点**（几种族几颗、不带内点、不分连没连）；
 * ② 点开一列菜单逐行写口名（扇形的格子/底板/90° 圈整件删：DOM+样式+锁+port-fan-geometry.ts 一起清）；
 * ③ **只有点中某一行**才交出 handleId（起跟手的线）——点开/收起/点外/Esc 一次都不 emit
 *   （这正是他报的 bug：以前拖过就算选，线没做决定已被拉出）。
 * 菜单**实心**一层（走全仓动作菜单皮肤 `.alpha-context-menu`，ensureMenuStyle() 幂等注入），
 * 摆位吃 menu-anchor.ts 那一处算式（下方放不下朝上弹、横向夹视口）；口再多一行一个不截断。
 * ★ 只是**寻址选择器**不是新数据层：选中一行=交出真实 handleId，边照旧存；族色唯一出处 familyColor(族)。
 */
import { computed, onScopeDispose, ref, watch } from 'vue'
import { familyColor, familyKeyLabel } from './node-port-types.ts'
import { menuEntries, type FamilySlot, type MenuEntry } from './node-port-family-slots.ts'
import { MENU_ITEM_H, menuAnchorStyle } from './ui-menu-anchor.ts'
import { ensureMenuStyle } from './ui-menu-style.ts'
const props = defineProps<{
  /** 这一侧（进或出）按族分组好的口，来自 groupPortsByFamily */
  slots: FamilySlot[]
  /** 那一侧的名字，只用来给读屏和措辞（'输入' / '输出'） */
  side: string
}>()

const emit = defineEmits<{
  /** 点中一行：交出一个真实口的 handleId，由调用方决定这根线怎么起（唯一的起线口） */
  (e: 'pick', handleId: string, portName: string): void
  /** 右键一行 = 拆这一口的线（用户第 3 条：「右键点击对应的被连接项，选择断开」） */
  (e: 'disconnect', handleId: string, portName: string): void
}>()

// 皮肤与右键那一层同源：模块装载就幂等注入（没有它 = 菜单裸奔，本仓 2026-09-15 实测过）
ensureMenuStyle()

const openFamily = ref<FamilySlot | null>(null)
const anchorStyle = ref<Record<string, string>>({})

const entries = computed(() => menuEntries(openFamily.value || undefined))

function dotColor(slot: FamilySlot): string {
  return familyColor(slot.family)
}

/** 行后那一枚说明：连着就说连着，没连就说这一口的类型 —— 一行要能读出两件事 */
function rowTitle(e: MenuEntry): string {
  return e.connected ? `${e.label} · ${e.type} · 已连接（右键可断开这一口）` : `${e.label} · ${e.type}`
}

function openMenu(dotEl: HTMLElement, slot: FamilySlot) {
  const count = menuEntries(slot).length
  // extraH = 头部那一行（「输入 · 值 · 7 个口」）也占高度：不算进去会在该上翻时不翻，
  // 把最后几行顶出视口（menu-anchor 那条注释记的就是这个形状）
  anchorStyle.value = menuAnchorStyle(dotEl.getBoundingClientRect(), count, undefined, MENU_ITEM_H)
  openFamily.value = slot
}

function closeMenu() {
  openFamily.value = null
}

/** 点同一颗 = 收回去（本仓那颗 ⋮ 与 AnSelect 触发器都是 toggle 律，不这么做会多一层点不到的菜单） */
function onDotClick(e: MouseEvent, slot: FamilySlot) {
  e.stopPropagation()
  if (openFamily.value?.family === slot.family) { closeMenu(); return }
  openMenu(e.currentTarget as HTMLElement, slot)
}

/**
 * 只有这一行被**点中**才起线。收起发生在交出之后 ——
 * 调用方（PortBusPanel）拿这一口去武装那根跟手的线，落点由它那份表判。
 */
function onRowClick(e: MenuEntry) {
  emit('pick', e.handleId, e.label)
  closeMenu()
}

function onRowContext(e: MenuEntry, ev: MouseEvent) {
  ev.preventDefault()
  ev.stopPropagation()
  if (e.connected) emit('disconnect', e.handleId, e.label)
  closeMenu()
}

/**
 * 点外面 = 只收起，**什么都不交出**（这条就是用户报的那个 bug 的反面：
 * 以前"拉过某一格"就 emit，于是没做任何决定也已经起了一根线）。
 * 抓 pointerdown 而不是 click：起线之后那一只手（usePortLink）也听 capture 阶段的 pointerdown，
 * 这一层先收、把落点让给它，两边不打架。
 */
function onDocPointerDown(ev: Event) {
  if (!openFamily.value) return
  const t = (ev as PointerEvent).target as HTMLElement | null
  if (t?.closest?.('.pfm__pop') || t?.closest?.('.pfm__dot')) return
  closeMenu()
}
function onDocKeydown(ev: Event) {
  if ((ev as KeyboardEvent).key !== 'Escape' || !openFamily.value) return
  closeMenu()
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', onDocPointerDown, true)
  window.addEventListener('keydown', onDocKeydown, true)
}
onScopeDispose(() => {
  if (typeof window === 'undefined') return
  window.removeEventListener('pointerdown', onDocPointerDown, true)
  window.removeEventListener('keydown', onDocKeydown, true)
})

/** 换节点 / 口表变了：菜单跟着那颗点走，不把上一颗节点的开口留在屏上 */
watch(() => props.slots, (list) => {
  const f = openFamily.value?.family
  if (!f) return
  openFamily.value = list.find(s => s.family === f) || null
}, { deep: true })
</script>

<template>
  <div class="pfm">
    <div class="pfm__dots" :aria-label="side + '接口族'">
      <button
        v-for="slot in slots"
        :key="slot.family"
        type="button"
        class="pfm__dot"
        :class="{ 'is-open': openFamily?.family === slot.family }"
        :style="{ '--pfm-color': dotColor(slot) }"
        :aria-label="side + '·' + familyKeyLabel(slot.family) + '，' + slot.ports.length + ' 个口'"
        :title="side + '·' + familyKeyLabel(slot.family) + '（' + slot.ports.length + ' 个口）—— 点开选一个接口'"
        aria-haspopup="menu"
        :aria-expanded="openFamily?.family === slot.family ? 'true' : 'false'"
        @click="onDotClick($event, slot)"
      />
      <span v-if="!slots.length" class="pfm__none">这一侧没有接口</span>
    </div>

    <Teleport to="body">
      <div
        v-if="openFamily"
        class="pfm__pop alpha-context-menu"
        role="menu"
        :aria-label="side + '·' + familyKeyLabel(openFamily.family)"
        data-testid="pfm-menu"
        :style="anchorStyle"
        @contextmenu.prevent
      >
        <div class="pfm__head alpha-context-menu__item alpha-context-menu__item--disabled">
          <span class="alpha-context-menu__item-label">{{ side }} · {{ familyKeyLabel(openFamily.family) }}</span>
          <span class="pfm__type">{{ entries.length }} 个口</span>
        </div>
        <div
          v-for="e in entries"
          :key="e.handleId"
          class="pfm__row alpha-context-menu__item"
          :class="{ 'alpha-context-menu__item--checked': e.connected }"
          role="menuitem"
          :title="rowTitle(e)"
          @click="onRowClick(e)"
          @contextmenu="onRowContext(e, $event)"
        >
          <span class="alpha-context-menu__item-label">{{ e.label }}</span>
          <span class="pfm__type">{{ e.type }}</span>
          <!-- 已连接 = 行尾那枚对勾（与右键菜单 `setChecked` 同一族），不另造一套记号 -->
          <svg
            v-if="e.connected"
            class="alpha-context-menu__check"
            width="14" height="14" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
            aria-hidden="true" data-testid="pfm-connected"
          ><path d="M20 6 9 17l-5-5" /></svg>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/**
 * 颜色与字号一律吃 token（本仓那一族老账：写了不存在的 token = 组件有 DOM 没样式）。
 * 菜单本体不在这儿画：走 `.alpha-context-menu` 那一份共享皮肤。
 */
.pfm { display: flex; flex-direction: column; gap: var(--an-space-2); }
.pfm__dots { display: flex; flex-wrap: wrap; align-items: center; gap: var(--an-space-2); }
/* 族点：2026-11-03 定稿那一枚**纯色**圆点，一颗一族，不带内点、不区分连没连 */
.pfm__dot {
  flex: none;
  width: 18px; height: 18px;
  padding: 0;
  border: 1px solid var(--an-border);
  border-radius: 50%;
  background: var(--pfm-color);
  cursor: pointer;
  touch-action: none;
}
.pfm__dot:hover { border-color: var(--an-border-strong); }
.pfm__dot.is-open { box-shadow: 0 0 0 2px var(--an-popover), 0 0 0 4px var(--pfm-color); }
.pfm__none { font-size: var(--an-font-caption); color: var(--an-muted-foreground); }
/* 那一行类型/计数：靠右、比主字淡一档。共享皮肤里 `__check` 用 margin-left:auto 占了"顶到最右"
   这一维，所以让类型列来顶、对勾跟在其后（两列都 auto 会把中间那点缝撑开）。 */
.pfm__type { flex: none; margin-left: auto; color: var(--an-muted-foreground); font-size: var(--an-font-caption); }
.pfm__row .alpha-context-menu__check { margin-left: var(--an-space-2); }
/* 头部那一行只是读数，点不动：共享皮肤那条 `--disabled` 已经把光标与 hover 摘掉了 */
.pfm__head { pointer-events: none; }
</style>
