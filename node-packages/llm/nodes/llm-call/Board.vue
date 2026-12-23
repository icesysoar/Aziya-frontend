<!--
  llm-call/Board.vue — 「LLM 调用」的使用态板块
  只负责展示与改参数；调用语义在 call-llm.ts / executor.ts，板块不自行发请求。
-->
<script setup lang="ts">
import { computed, defineComponent } from 'vue'
import { useUiStore } from '../../../../src/ui-store.ts'
// 三面板实时同步（2026-11-29）：写完必须广播刷新信号，否则浮窗/属性栏停在旧值
import { bumpNodeDataRev, nodeDataRev } from '../../../../src/node-data-rev.ts'
// 壳控件（T7）：输出窗口归壳（沿用 log-block-node 积木），本板不再自绘 <pre class="llm-board__output">
import { shellControls } from '../../../../src/shell-package-runtime.ts'

const ctx = { controls: shellControls }

interface CapBlock {
  id: string
  nodeId: string
  blockType: string
  title: string
  widgetValues: Record<string, unknown>
  [k: string]: unknown
}
const props = defineProps<{ block: CapBlock; isRunning?: boolean }>()
const ui = useUiStore()

const selfId = computed(() => String(props.block.nodeId ?? props.block.id ?? ''))
const wv = computed<Record<string, unknown>>(() => props.block.widgetValues || {})

const model = computed(() => String(wv.value.model || '') || '（跟随全局缺省模型）')
const role = computed(() => String(wv.value.role || 'chat'))
const user = computed(() => String(wv.value.user_prompt || ''))

const result = computed<string>(() => {
  const r = ui.executionResults?.get?.(selfId.value) as { RESPONSE?: unknown } | undefined
  return r?.RESPONSE == null ? '' : String(r.RESPONSE)
})

// 壳输出窗口：result 作为 lines 交给 ctx.controls.output（几何/圆角/描边/空态全由壳渲染）；显隐仍由模板 v-if / v-else-if 管
const LlmOutput = defineComponent({
  name: 'LlmBoardOutput',
  props: {
    lines: { type: String, default: '' },
  },
  setup(p) {
    return () => ctx.controls.output({ lines: p.lines, placeholder: '（本轮无输出）' })
  },
})

function write(patch: Record<string, unknown>): void {
  const node = ui.nodes.find((n) => String(n.id) === selfId.value) as { data?: Record<string, unknown> } | undefined
  if (node) {
    const data = node.data || {}
    const values = (data.widgetValues ||= {}) as Record<string, unknown>
    Object.assign(values, patch)
  }
  if (props.block.widgetValues) Object.assign(props.block.widgetValues, patch)
  // 写入方广播（与 node-param.ts 同一口径）：浮窗 / 属性栏 / 画布卡都订阅这对 rev
  bumpNodeDataRev(selfId.value)
  nodeDataRev.value++
}
</script>

<template>
  <div class="llm-board">
    <div class="llm-board__meta">模型：{{ model }} · 角色：{{ role }}</div>
    <label class="llm-board__field">
      <span class="llm-board__label">用户消息</span>
      <textarea
        class="llm-board__input"
        rows="4"
        :value="user"
        :disabled="!!isRunning"
        @input="write({ user_prompt: ($event.target as HTMLTextAreaElement).value })"
      />
    </label>
    <div v-if="result" class="llm-board__result">
      <div class="llm-board__label">本轮回复</div>
      <LlmOutput :lines="result" />
    </div>
    <div v-else-if="isRunning" class="llm-board__hint">模型正在生成……</div>
  </div>
</template>
