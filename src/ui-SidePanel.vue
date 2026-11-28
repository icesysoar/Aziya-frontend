<!--
  SidePanel.vue — 侧栏框架件：这一列多宽、怎么拖。左右两栏共用同一份。
  ============================================================================
  分工：外壳（头 / 正文 / 底）归 common/BoardShell.vue；宽度拖拽归公共包
  composables/use-panel-resize.ts（R155 收编：本件与 SettingsModal 导航曾各写一遍
  「ref + localStorage + 夹取 + document 监听 + 落盘」，现只此一份实现）。
  宿主只递一个钩子类名（gripClass）供它自己那一栏认人，几何与那根线全在
  cap-board-skin.css 的 .az-side__grip 一处，宿主不再各写一份 position/width/cursor。
-->
<script setup lang="ts">
import { usePanelResize } from './composable-use-panel-resize.ts'
const props = withDefaults(defineProps<{
  /** 这一栏贴哪边：决定把手在左缘还是右缘，以及往哪边拖是变宽 */
  side?: 'left' | 'right'
  /** 宽度记忆的存储键（各栏一份，互不覆盖） */
  storageKey: string
  defaultWidth?: number
  minWidth?: number
  maxWidth?: number
  /** 宿主自己的把手类名（只作认人用，形状仍由 .az-side__grip 给） */
  gripClass?: string
  label?: string
}>(), {
  side: 'left',
  defaultWidth: 280,
  minWidth: 180,
  maxWidth: 640,
  gripClass: '',
  label: '调整面板宽度',
})

// 右栏的把手在左缘：往左拖才是变宽，所以位移取反。
const { width, resizing, start } = usePanelResize({
  storageKey: props.storageKey,
  min: props.minWidth,
  max: props.maxWidth,
  defaultWidth: props.defaultWidth,
  sign: props.side === 'right' ? -1 : 1,
})
</script>

<template>
  <div
    class="az-side"
    :class="['az-side--' + side, { 'is-resizing': resizing }]"
    :style="{ width: width + 'px' }"
  >
    <slot />
    <div
      class="az-side__grip"
      :class="gripClass"
      role="separator"
      aria-orientation="vertical"
      :aria-label="label"
      title="拖动调整宽度"
      @pointerdown="start"
    ></div>
  </div>
</template>