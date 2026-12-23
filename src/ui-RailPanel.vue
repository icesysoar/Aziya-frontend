<!--；RailPanel.vue — 空栏位占位面板（用户七报 2026-09-21: 「拖进去全变成中栏; 空栏要保持虚线提示；有内容的显示内容」）: 作为**真实 dockview 面板**占住左/中/右列位（20%/60%/20%）；于是——拖入某栏的板块落在该栏列宽内（替换占位），空栏继续可见可辨；所在组隐藏 tab 栏（AppDockLayout 的 :has(.rail-panel) 规则），呈现为纯占位框；持久化/投票口径: 持久化前被 stripRails 剥离（appLayout 永不含占位）; 栏归属投票按本栏 zone 计票；-->
<script setup lang="ts">
import { computed } from 'vue'
import { useUiStore } from './ui-store.ts'
import { PanelFrameEmpty, PanelFrameTitle, panelFrameStyle } from './ui-panel-frame.ts'
// dockview-vue 挂载契约: 自定义参数在 props.params.params（与 DockNodePanel 同口径, 勿改）
const props = defineProps<{
  params?: { params?: Record<string, unknown> }
}>()

// 占位框的间距/圆角走面板壳共享度量（C4）
const boxStyle = { ...panelFrameStyle('gap'), ...panelFrameStyle('radius') }

const ui = useUiStore()
const editable = computed(() => ui.mode === 'edit' && ui.subState === 'app')
const zone = computed(() => String((props.params?.params || {}).zone || 'center'))
const title = computed(() => (zone.value === 'left' ? '左侧栏' : zone.value === 'right' ? '右侧栏' : '中栏'))
</script>

<template>
  <!--；使用态（非编辑）：**透明占位** —— 不画虚线、不写字；这一格不能删：它是列骨架/替位锚点（删了会让首建布局错序，见 AppDockLayout ensureRails 注）；但成品界面里露一个「左侧栏 · 空 · 从暂存区拖入板块」的虚线框就是 Bug（用户 2026-11-29 报）；-->
  <div class="rail-panel" :class="{ 'rail-panel--idle': !editable }" :data-rail="zone">
    <div v-if="editable" class="rail-panel__box" :style="boxStyle">
      <PanelFrameTitle class="rail-panel__title">{{ title }}</PanelFrameTitle>
      <PanelFrameEmpty class="rail-panel__hint" text="空 · 从暂存区拖入板块" />
    </div>
  </div>
</template>

<style scoped>
.rail-panel {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: stretch;
  justify-content: stretch;
  padding: 8px;
  box-sizing: border-box;
  background: transparent;
  overflow: hidden;
}
.rail-panel__box {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border: 1px dashed color-mix(in srgb, var(--an-muted-foreground, #8e8e93) 45%, transparent);
  color: var(--an-muted-foreground, #8e8e93);
}
.rail-panel__title {
  font: var(--an-font-body);
  font-weight: 600;
}
.rail-panel__hint {
  font: var(--an-font-caption);
  opacity: 0.8;
}
/* 使用态：保留列宽与落位，但不画任何提示（成品界面不该出现「左侧栏·空」这种编辑期骨架） */
.rail-panel--idle {
  padding: 0;
  background: transparent;
}
</style>
