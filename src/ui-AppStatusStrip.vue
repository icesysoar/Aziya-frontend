<!-- ui-AppStatusStrip.vue — 应用态面板 tab 条的摆放右键菜单（上/下/左/右/隐藏/显示文字） -->
<script setup lang="ts">
import { computed, h } from 'vue'
import { renderMenuItems } from './ui-menu-render.ts'
import { useOverlayDismiss } from './ui-overlay-manager.ts'
import type { StatusStripPlacement } from './shell-automation-contract.ts'
import { stripTextModeOf, type StripMenuAction, type StripTextValue } from './core-status-strip-visibility.ts'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  placement: StatusStripPlacement
  /** 应用态「编辑中」：此时选隐藏只记档，实际隐藏只在「使用中」生效 */
  editing?: boolean
  /** 该面板的页签文字模式：全部显示 / 仅激活显示 / 隐藏 */
  textMode?: StripTextValue
}>()
const emit = defineEmits<{ (e: 'select', action: StripMenuAction): void; (e: 'close'): void }>()
// 统一浮层管理器：外点/Esc/打开别的菜单时收起（不再由宿主挂 document click）
useOverlayDismiss({
  id: 'status-strip-menu',
  kind: 'menu',
  active: () => props.visible,
  root: () => document.querySelector('[data-overlay="status-strip-menu"]'),
  onDismiss: () => emit('close'),
})

const ITEMS: Array<{ id: StripMenuAction; label: string }> = [
  { id: 'top', label: '上方' },
  { id: 'bottom', label: '下方' },
  { id: 'left', label: '左边' },
  { id: 'right', label: '右边' },
  { id: 'hidden', label: '隐藏' },
  { id: 'text', label: '显示文字' },
  { id: 'text-active', label: '选激活的主体才显示' },
]

const style = computed(() => ({
  position: 'fixed' as const,
  left: Math.min(props.x, (typeof window !== 'undefined' ? window.innerWidth : 1920) - 150) + 'px',
  top: Math.min(props.y, (typeof window !== 'undefined' ? window.innerHeight : 1080) - 230) + 'px',
  zIndex: 'var(--an-z-popover, 10050)',
}))

const menuVNodes = computed(() => renderMenuItems(
  ITEMS.map((it) => ({
    id: it.id,
    // 已隐藏时「隐藏」是开关的另一半：文案直说点它会回来
    label: it.id === 'hidden' && props.placement === 'hidden'
      ? '取消隐藏'
      : it.id === 'hidden' && props.editing
        ? '隐藏（仅「使用中」生效）'
        : it.label,
    checked: it.id === 'text'
      ? stripTextModeOf(props.textMode) !== 'off'
      : it.id === 'text-active'
        ? stripTextModeOf(props.textMode) === 'active'
        : it.id === props.placement,
    action: () => emit('select', it.id),
  })),
  () => emit('close'),
))

const RenderMenu = () => h('div', { class: 'alpha-context-menu app-status-strip__menu', 'data-overlay': 'status-strip-menu' }, menuVNodes.value)
</script>

<template>
  <RenderMenu v-if="props.visible" :style="style" @click.stop @contextmenu.prevent.stop />
</template>

<style scoped>
.app-status-strip__menu {
  min-width: 120px;
}
</style>
