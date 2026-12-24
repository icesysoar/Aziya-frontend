<script lang="ts">
// ErrorBoundary.vue — S3.2 全局错误边界
// 捕获子组件渲染/生命周期错误，子组件崩了不整页白屏，展示与节点报错同构的统一错误视图。
// 用 options API 的 errorCaptured 钩子（script setup 无法直接声明该选项式 hook）。
import { NodeErrorView } from './node-content.ts'
import type { NodeErrorData } from './node-error-view.ts'

export default {
  name: 'ErrorBoundary',
  components: { NodeErrorView },
  props: { boundary: { type: String, default: '区域' } },
  data() {
    return { error: null as string | null, errorData: null as NodeErrorData | null }
  },
  errorCaptured(err: unknown, _instance: unknown, info: string): boolean {
    console.error('[boundary]', this.boundary, err, info)
    const raw = err instanceof Error ? (err.stack || err.message) : String(err)
    this.error = `[${err instanceof Error ? err.message : String(err)}]\n(${info})`
    this.errorData = {
      kind: 'failed',
      kindLabel: '主视图渲染出错',
      nodeTitle: this.boundary,
      origin: `主视图渲染边界（${this.boundary} · ${info}）`,
      message: raw || this.error,
      hint: '点「复制给 Agent」把完整报错诊断贴给 Agent；若是刚改完源码，可先点重试或重新加载。',
    }
    // 返回 false 阻止错误继续向上抛，保住应用其余部分
    return false
  },
  methods: {
    reset() {
      this.error = null
      this.errorData = null
    },
  },
}
</script>

<template>
  <div class="error-boundary">
    <div v-if="error && errorData" class="error-boundary__fallback">
      <NodeErrorView :data="errorData" />
      <button class="error-boundary__retry" type="button" @click="reset">重试</button>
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
  gap: 12px;
  padding: 24px;
  font: var(--an-font-body);
}
.error-boundary__retry {
  background: var(--an-primary, #4f8cf7);
  color: var(--an-primary-foreground, #ffffff);
  border: none;
  border-radius: var(--an-radius-m);
  padding: 6px 16px;
  cursor: pointer;
  font: var(--an-font-body);
}
</style>
