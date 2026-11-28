<!--
  common/BoardPill.vue — 板块头部那颗计数/状态胶囊的唯一实现 ()
  ============================================================================
  为什么值得单独一件：原来六块流水线板各写一份 `.cap-kb-*__pill` 与它的四五个
  modifier（同一条 tint 算式抄六遍），于是「警告档」在 A 板是 #ff9f0a、在 B 板
  是 color-mix 12%、在 C 板根本没有第二档。档位语义只在这一处定义。
  tone 之外的文字由调用方给 —— 刻意不做「按数字自动上色」：0 篇到底是「查过是空」
  还是「还没查」只有调用方知道，猜出来的颜色就是界面在替人说假话。
  primary 是缺省档，**不挂 modifier 类**（基类就是它）：给缺省值再写一条同值规则，
  就是让下一个人以为这两档可以分别调。
-->
<script setup lang="ts">
import { computed } from 'vue'

export type PillTone = 'primary' | 'muted' | 'ok' | 'warn' | 'info' | 'danger'

const props = withDefaults(defineProps<{ tone?: PillTone; title?: string }>(), {
  tone: 'primary',
})
const toneClass = computed(() => (props.tone === 'primary' ? null : 'azb__pill--' + props.tone))
</script>

<template>
  <span class="azb__pill" :class="toneClass" :title="title"><slot /></span>
</template>
