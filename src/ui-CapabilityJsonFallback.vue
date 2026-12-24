<!--
  CapabilityJsonFallback.vue — 未知 blockType 的 JSON 兜底渲染器 (N7.3)
  ============================================================================
  对标 dsh renderSlot fallback: 当 block 的 usage.block 未命中渲染器注册表时,
  不再出现"白条占位", 而是把 block 原始数据以 JSON 形式展示, 供调试/降级兜底。
  渲染 path: capability-renderers.ts usageRendererFor(*) → 本组件 (恒非 null 兜底)。
  ============================================================================
-->
<script setup lang="ts">
import { computed } from 'vue'
interface CapBlock {
  id: string
  nodeId: string
  blockType: string
  title: string
  [k: string]: unknown
}

const props = defineProps<{
  block: CapBlock
  isRunning?: boolean
}>()

// 兜底展示: 完整 block 数据序列化为可折叠 JSON (剔除原型, 仅余自有字段)
const jsonText = computed<string>(() => {
  try {
    const payload =
      props.block && typeof props.block === 'object'
        ? props.block
        : { raw: props.block }
    return JSON.stringify(payload, null, 2)
  } catch {
    return String(props.block)
  }
})

const blockLabel = computed<string>(() => {
  const bt = props.block?.blockType || props.block?.nodeId || 'unknown'
  return String(bt)
})
</script>

<template>
  <div class="cap-json-fallback">
    <div class="cap-json-fallback__head">
      <span class="cap-json-fallback__title">{{ block.title || '未注册板块' }}</span>
      <span class="cap-json-fallback__badge">{{ blockLabel }}</span>
    </div>
    <pre class="cap-json-fallback__json">{{ jsonText }}</pre>
    <div class="cap-json-fallback__hint">(未注册渲染器 · JSON 兜底展示)</div>
  </div>
</template>

<style scoped>
.cap-json-fallback {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 12px;
  font-family: var(--font-family-mono, monospace);
}
.cap-json-fallback__head { display: flex; align-items: center; justify-content: space-between; }
.cap-json-fallback__title {
  font: var(--an-font-body); font-weight: 600; font-family: inherit;
  color: var(--an-card-foreground, #f5f5f7);
}
.cap-json-fallback__badge {
  font: var(--an-font-micro); color: var(--an-muted-foreground, #8e8e93);
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill); padding: 1px 8px;
  font-family: inherit;
}
.cap-json-fallback__json {
  margin: 0; padding: 8px 10px;
  max-height: 220px; overflow: auto;
  font: var(--an-font-caption); font-family: var(--font-family-mono, monospace);
  color: var(--an-muted-foreground, #8e8e93);
  background: var(--an-bg-soft, rgba(255,255,255,0.04));
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-md);
  white-space: pre-wrap; word-break: break-word;
}
.cap-json-fallback__hint {
  font: var(--an-font-caption); color: var(--an-muted-foreground, #8e8e93);
  font-family: var(--font-family-body);
}
</style>