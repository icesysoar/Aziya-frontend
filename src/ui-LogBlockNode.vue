<template>
  <div class="log-block-node">
    <LogPanel
      :logs="ui.executionLogs"
      :node-timings="ui.nodeTimings"
      @clear="ui.clearExecutionLogs()"
    />
  </div>
</template>

<script setup lang="ts">
// LogBlockNode.vue — platform-02-11: 执行日志画布节点 (LogPanel 展示型 wrapper)
// 折叠语言随编排态常驻面板一起退役）；数据自取 ui-store (executionLogs / nodeTimings /
import LogPanel from './ui-LogPanel.vue'
import { useUiStore } from './ui-store.ts'
const ui = useUiStore()
</script>

<style scoped>
.log-block-node {
  width: 340px;
  height: 280px;
  min-width: 240px;
  min-height: 180px;
  background: var(--an-card);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md);
  overflow: hidden;
}
</style>
