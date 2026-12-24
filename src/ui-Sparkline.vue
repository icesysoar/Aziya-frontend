<!-- Sparkline.vue — 折线迷你图（data 归一化到 viewBox 100x30，标为种子色） -->
<script setup lang="ts">
import { computed } from 'vue'
import './ui-tokens.css'
const props = defineProps<{ data: number[]; color?: string; height?: number }>()
/* 默认色 #8ab4f8 无等值 token（--an-accent=#4ea1e7 不等），T03 保留 */
const color = computed(() => props.color || '#8ab4f8')
const points = computed(() => {
  const d = props.data || []
  if (d.length < 2) return ''
  const min = Math.min(...d)
  const max = Math.max(...d)
  const span = max - min || 1
  return d
    .map((v, i) => `${((i / (d.length - 1)) * 100).toFixed(2)},${(30 - ((v - min) / span) * 27 - 1.5).toFixed(2)}`)
    .join(' ')
})
</script>
<template>
  <svg :class="$attrs.class" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
    <polyline v-if="points" :points="points" fill="none" :stroke="color" stroke-width="1.5" vector-effect="non-scaling-stroke" />
  </svg>
</template>