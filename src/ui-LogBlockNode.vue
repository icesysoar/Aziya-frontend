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
// ============================================================================
// 内嵌 LogPanel 本体（2026-11-02 起那一台就是顶部日志窗的页面本体：一条工具条 + 全高列表，
// 折叠语言随编排态常驻面板一起退役）；数据自取 ui-store (executionLogs / nodeTimings /
// clearExecutionLogs)。2026-11-02 之前这里写着"与 NodeEditorShell 的 dock 日志同源" ——
// 那一条常驻面板已按用户令清掉，现在盘上只剩这一处画布实例加顶部那一扇窗。
// ============================================================================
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
  border-radius: 8px;
  overflow: hidden;
}
</style>
