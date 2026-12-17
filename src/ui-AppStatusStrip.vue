<!-- ui-AppStatusStrip.vue — 应用态面板 tab 条的摆放右键菜单（5 项：上/下/左/右/隐藏） -->
<script setup lang="ts">
import { computed, h } from 'vue'
import { renderMenuItems } from './ui-menu-render.ts'
import type { StatusStripPlacement } from './shell-automation-contract.ts'

const props = defineProps<{
  visible: boolean
  x: number
  y: number
  placement: StatusStripPlacement
  /** 应用态「编辑中」：此时选隐藏只记档，实际隐藏只在「使用中」生效 */
  editing?: boolean
}>()
const emit = defineEmits<{ (e: 'select', placement: StatusStripPlacement): void; (e: 'close'): void }>()

const ITEMS: Array<{ id: StatusStripPlacement; label: string }> = [
  { id: 'top', label: '上方' },
  { id: 'bottom', label: '下方' },
  { id: 'left', label: '左边' },
  { id: 'right', label: '右边' },
  { id: 'hidden', label: '隐藏' },
]

const style = computed(() => ({
  position: 'fixed' as const,
  left: Math.min(props.x, (typeof window !== 'undefined' ? window.innerWidth : 1920) - 150) + 'px',
  top: Math.min(props.y, (typeof window !== 'undefined' ? window.innerHeight : 1080) - 180) + 'px',
  zIndex: 10000,
}))

const menuVNodes = computed(() => renderMenuItems(
  ITEMS.map((it) => ({
    id: it.id,
    // 编辑中隐藏不立刻消失（方便再右键改回来），文案如实说明生效时机
    label: it.id === 'hidden' && props.editing ? '隐藏（仅「使用中」生效）' : it.label,
    checked: it.id === props.placement,
    action: () => emit('select', it.id),
  })),
  () => emit('close'),
))

const RenderMenu = () => h('div', { class: 'alpha-context-menu app-status-strip__menu' }, menuVNodes.value)
</script>

<template>
  <RenderMenu v-if="props.visible" :style="style" @click.stop @contextmenu.prevent.stop />
</template>

<style scoped>
.app-status-strip__menu {
  min-width: 120px;
}
</style>
