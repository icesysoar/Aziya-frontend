<!--
  common/BoardGuide.vue — 「这块板还没跑过」那一屏的唯一实现 ()
  ============================================================================
  原来六块流水线板各写一份同样的三行（结论 + 为什么 + 一颗 CTA），措辞一字不差而
  CSS 各写各的。收成一件之后，改文案只需要改一处，而各板只负责说自己的那一格是什么。
  刻意保留三行而不是压成一句灰字：一句「运行工作流后展示」不告诉人**在这里就能按**，
  而原来用户的实际遭遇就是「不切回编排态这块板永远是空的」。
-->
<script setup lang="ts">
withDefaults(
  defineProps<{
    /** 这一屏将展示什么（一句结论） */
    text: string
    /** 为什么现在是空的 / 按下去会发生什么 */
    hint?: string
    busy?: boolean
    disabled?: boolean
    /**
     * 是否在引导屏里放运行钮（缺省 true = 兼容既有调用）。
     * 2026-10-31：头部 BoardShell 本来就有一颗恒在的「运行」（跑过之后引导屏会消失，
     * 头部那颗是唯一还按得到的）⇒ 两颗同调一个 runSelf = 界面上两个「运行」入口。
     * 收口成一颗：各板传 :show-run="false"，引导屏只留文字，文案指向右上角那颗。
     */
    showRun?: boolean
  }>(),
  { busy: false, disabled: false, showRun: true },
)
defineEmits<{ (e: 'run'): void }>()
</script>

<template>
  <div class="azb__guide">
    <p class="azb__guide-title">{{ text }}</p>
    <p v-if="hint" class="azb__guide-hint">{{ hint }}</p>
    <button
      v-if="showRun"
      class="azb__btn an-control-btn azb__btn--primary"
      type="button"
      data-shell-control="button"
      :disabled="busy || disabled"
      @click="$emit('run')"
    >{{ busy ? '运行中…' : '▶ 立即运行' }}</button>
  </div>
</template>
