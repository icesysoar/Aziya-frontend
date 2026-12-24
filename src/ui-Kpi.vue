<!-- Kpi.vue — 单一 KPI 卡：标签 + 大数字 + 副行。对齐参考系统 kpi-card 语法。 -->
<script setup lang="ts">
import './ui-tokens.css'
defineProps<{ label: string; value?: string; sub?: string; valueCls?: string; valueSize?: string }>()
</script>

<template>
  <div class="sb-kpi sb-card">
    <div class="sb-kpi__label sb-muted">{{ label }}</div>
    <div v-if="value != null" class="sb-kpi__value sb-mono" :class="valueCls" :style="valueSize ? { fontSize: valueSize } : {}">{{ value }}</div>
    <div v-if="sub" class="sb-kpi__sub sb-muted">{{ sub }}</div>
    <slot />
  </div>
</template>

<style scoped>
.sb-kpi { padding: 8px 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.sb-kpi__label { font-size: var(--an-text-xs); }
.sb-kpi__value { font-size: var(--an-text-3xl); font-weight: 700; color: var(--an-card-foreground, #f5f5f7); line-height: 1.1; }
.sb-kpi__sub { font-size: var(--an-text-xs); }
</style>