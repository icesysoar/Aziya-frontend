<script lang="ts">
// ErrorBoundary.vue — S3.2 全局错误边界
// 捕获子组件渲染/生命周期错误，子组件崩了不整页白屏，展示可恢复提示。
// 用 options API 的 errorCaptured 钩子（script setup 无法直接声明该选项式 hook）。
export default {
  name: 'ErrorBoundary',
  props: { boundary: { type: String, default: '区域' } },
  data() {
    return { error: null as string | null }
  },
  errorCaptured(err: unknown, _instance: unknown, info: string): boolean {
    // 临时诊断：把组件栈打到控制台（2026-11-21 排查 .has 未定义）
    console.error('[boundary]', this.boundary, err, info)
    this.error = `[${err instanceof Error ? err.message : String(err)}]\n(${info})`
    // 返回 false 阻止错误继续向上抛，保住应用其余部分
    return false
  },
  methods: {
    reset() {
      this.error = null
    },
  },
}
</script>

<template>
  <div class="error-boundary">
    <div v-if="error" class="error-boundary__fallback">
      <div class="error-boundary__title">{{ boundary }}渲染出错</div>
      <pre class="error-boundary__msg">{{ error }}</pre>
      <button class="error-boundary__retry" @click="reset">重试</button>
    </div>
    <slot v-else />
  </div>
</template>

<style scoped>
.error-boundary {
  width: 100%;
  height: 100%;
}
.error-boundary__fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 24px;
  color: var(--text-muted);
  font: var(--an-font-body);
  text-align: center;
}
.error-boundary__title { font-weight: 600; color: var(--an-card-foreground, #f5f5f7); }
.error-boundary__msg {
  white-space: pre-wrap;
  word-break: break-word;
  max-width: 520px;
  background: rgba(255, 69, 58, 0.08);
  border: 1px solid rgba(255, 69, 58, 0.3);
  border-radius: 8px;
  padding: 8px 12px;
  color: #f38ba8;
  font: var(--an-font-body);
}
.error-boundary__retry {
  background: var(--accent, #4f8cf7);
  color: var(--an-primary-foreground, #ffffff);
  border: none;
  border-radius: 6px;
  padding: 6px 16px;
  cursor: pointer;
}
</style>