<!--
  node-editor/TopMenuFull.vue — ComfyUI 风格主菜单（runbar 展开态）
  ============================================================================
  本文件由同目录 TopMenuFull.ts 于 2026-10-18 改写为 SFC（h() → 模板），行为一字未改：
  - 9 项按钮（N11 已移除 View History）：Save / Save (API Format) / Load / Refresh /
    Clipspace / Clear / Load Default / Reset View / View Queue
  - props: open（false 时整个浮层不渲染）
  - emits: close + 每个菜单项的 id（数据驱动派生，原实现也是这么写的）
  - 点击任一项 = emit(id) 后 emit('close')；容器自身 stopPropagation，不让外部关闭逻辑误触
  - 渲染：顶部 runbar 下方水平条形浮层，200ms 侧滑入场（动画在 alpha-top-menu-full 的 CSS 里）

  T2.3 的共用约定保留：图标渲染仍走 menu-render.ts 的 renderMenuIcon（顶栏与节点内右键
  菜单同一套渲染核心），本文件不自带第二份 SVG 渲染。
  帧外导入: canvas-panel.ts:49（原指 './TopMenuFull.ts'，同批一并改指本文件）
  ============================================================================
-->
<script setup lang="ts">
import { renderMenuIcon } from './ui-menu-render.ts'
import { validateMenuItems } from './ui-menu-schema.ts'
/** 菜单项定义（统一 schema: id=emit 事件名 + label + icon SVG path） */
const MENU_ITEMS = [
  { id: 'save', label: 'Save', icon: 'M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z M17 21v-8H7v8 M7 3v5h8' },
  { id: 'save-api', label: 'Save (API Format)', icon: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8' },
  { id: 'load', label: 'Load', icon: 'M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7 M3 7l9 6 9-6 M3 7l3-3h12l3 3' },
  { id: 'refresh', label: 'Refresh', icon: 'M23 4v6h-6 M1 20v-6h6 M3.51 9a9 9 0 0 1 14.85-3.36L23 10 M1 14l4.64 4.36A9 9 0 0 0 20.49 15' },
  { id: 'clipspace', label: 'Clipspace', icon: 'M9 2h6a2 2 0 0 1 2 2v2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2V4a2 2 0 0 1 2-2z M9 6h6 M9 12h6 M9 16h4' },
  { id: 'clear', label: 'Clear', icon: 'M3 6h18 M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6 M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2 M10 11v6 M14 11v6' },
  { id: 'load-default', label: 'Load Default', icon: 'M12 2L2 7l10 5 10-5-10-5z M2 17l10 5 10-5 M2 12l10 5 10-5' },
  { id: 'reset-view', label: 'Reset View', icon: 'M3 12a9 9 0 1 0 9-9 M3 4v5h5 M12 8v4l3 2' },
  { id: 'view-queue', label: 'View Queue', icon: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z' },
  // N11: 已移除 View History 菜单项
] as const

/** schema 自检（构建期防线: id/label/icon 结构错误即时暴露）—— 与原实现同款，未删 */
{
  const errs = validateMenuItems(MENU_ITEMS as unknown as Parameters<typeof validateMenuItems>[0], 'TopMenuFull.MENU_ITEMS')
  if (errs.length > 0) {
    console.warn('[TopMenuFull] 菜单 schema 校验失败:\n' + errs.join('\n'))
  }
}

const props = withDefaults(defineProps<{ open?: boolean }>(), { open: false })

/**
 * emits = close + 每个菜单项的 id。**仍从 MENU_ITEMS 派生**而不是手抄一份名单：
 * 原实现就是这么写的（`emits: ['close', ...MENU_ITEMS.map(...)]`），SFC 的 defineEmits
 * 接受运行时数组，单源不破（§0 硬规则 2）。TypeScript 侧因此失去逐事件推苗，
 * 由 src/tests/unit/top-menu-full.test.ts 那把锁按 MENU_ITEMS 现比对兜住。
 */
const emit = defineEmits(['close', ...MENU_ITEMS.map((item) => item.id)])

/**
 * 菜单项 id 的联合类型。emits 的事件名是从 MENU_ITEMS 派生的（见下），于是 emit 的形参被
 * vue-tsc 收窄成这个名字面量联合 —— 形参就顺势用它，而不是放宽成 string 再 as 过去：
 * 放宽等于把「这个 id 不在菜单里」这一维重新变成静默通过。模板里 item.id 天然是 MenuId。
 */
type MenuId = (typeof MENU_ITEMS)[number]['id']

function onItemClickAndClose(id: MenuId) {
  emit(id)
  emit('close')
}

/**
 * renderMenuIcon(pathD) 只收一个参数（SVG 自带 alpha-context-menu__icon 类），所以那一枚
 * span.alpha-top-menu-full__icon 必须留在模板里，DOM 才与 h() 版逐字节一致：
 *   span.alpha-top-menu-full__icon > svg.alpha-context-menu__icon
 * 函数组件外壳只为把 renderMenuIcon 返回的 VNode 喂给 <component :is>（VNode 不能直接当 :is）。
 */
const iconRenderer = (icon: string) => () => renderMenuIcon(icon)
</script>

<template>
  <div v-if="props.open" class="alpha-top-menu-full" @click.stop>
    <button
      v-for="item in MENU_ITEMS"
      :key="item.id"
      class="alpha-top-menu-full__item"
      :title="item.label"
      @click="onItemClickAndClose(item.id)"
    >
      <span class="alpha-top-menu-full__icon">
        <component :is="iconRenderer(item.icon)" />
      </span>
      <span class="alpha-top-menu-full__label">{{ item.label }}</span>
    </button>
  </div>
</template>
