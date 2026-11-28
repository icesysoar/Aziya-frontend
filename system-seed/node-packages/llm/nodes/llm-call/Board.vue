<!--
  llm-call/Board.vue — 「LLM 调用」的使用态板块
  只负责展示与改参数；调用语义在 call-llm.ts / executor.ts，板块不自行发请求。
-->
<script setup lang="ts">
import { computed } from 'vue'
import { useUiStore } from '../../../../src/ui-store.ts'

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

function write(patch: Record<string, unknown>): void {
  const node = ui.nodes.find((n) => String(n.id) === selfId.value) as { data?: Record<string, unknown> } | undefined
  if (node) {
    const data = node.data || {}
    const values = (data.widgetValues ||= {}) as Record<string, unknown>
    Object.assign(values, patch)
  }
  if (props.block.widgetValues) Object.assign(props.block.widgetValues, patch)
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
      <pre class="llm-board__output">{{ result }}</pre>
    </div>
    <div v-else-if="isRunning" class="llm-board__hint">模型正在生成……</div>
  </div>
</template>
