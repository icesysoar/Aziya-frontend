<!--
  common/BoardShell.vue — 应用态板块外壳（头部条 / 正文 / 底部说明）唯一实现 ()
  ============================================================================
  病灶：知识库十块板里六块流水线板的头部条 CSS 逐字相同（38px 头 + 胶囊 + spacer +
  一颗自己调色的运行钮 + 30px footer），另两块 Obsidian 化的板又是第三种样子。
  同一件事写八遍的必然结果就是本仓反复数的那类缺陷：改一处漏七处，于是「同一个应用
  里同一种板块有几种长相」—— 用户读到的就是「UI 不统一」。
  这里只收**外壳**（头 / 正文容器 / 底），不收内容：直方图、三态 Tab、目录树、阅读器
  正文那些是各板自己的职责，硬塞进共用件就会变成「每块板都得给共用件加一个 prop」。
  口径：
    · 尺寸与颜色一律走 cap-board-skin.css 的 --azb-* / --an-* 令牌，本文件不写魔数；
    · 「就地运行」那颗钮由 `run` 一个开关控制，busy/disabled 由调用方传（本件不认识
      ui-store，也不认识 useBoardRun —— 保持它是纯展示件，测试才注得进假状态）；
    · 底部那句说明**截断但全文进 title**：省略号后面藏着的可能是「源库无任何写调用」
      这种要紧话，看不见又没地方读就是假话的一半。
-->
<script setup lang="ts">
withDefaults(
  defineProps<{
    title?: string
    /** 底部那句说明（节点 id + 一句边界）。空串/缺省 ⇒ 整条 footer 不渲染 */
    footer?: string
    /** footer 被截断时悬浮读全文；缺省回落 footer 本身 */
    footerTitle?: string
    /** false = 整条头部不渲染（纯画布板，如关系图谱） */
    head?: boolean
    /** 头部那颗「就地运行」 */
    run?: boolean
    /** 运行钮文字（缺省 ▶ 运行）：实弹/演练两档要在按钮上写明，不能让人猜 */
    runLabel?: string
    runBusy?: boolean
    runDisabled?: boolean
    runHint?: string
  }>(),
  { head: true, run: false, runBusy: false, runDisabled: false, runLabel: '▶ 运行' },
)

defineEmits<{ (e: 'run'): void }>()
</script>

<template>
  <div class="azb">
    <div v-if="head" class="azb__head">
      <!-- lead / title 两枚槽（2026-11-12）：节点态左右两栏改吃本件时要挂自己的芯片与
           可编辑标题。只开槽不新增类名 —— 既有各板不传这两槽，渲染逐字不变。 -->
      <slot name="lead" />
      <span v-if="title || $slots.title" class="azb__title" :title="title"><slot name="title">{{ title }}</slot></span>
      <slot name="pills" />
      <!-- spacer 只为「把动作推到标题对面」而存在：没有标题也没有胶囊时（宿主用 lead
           填满整行，如节点模式侧栏的页签行）它不再抢宽度 —— 抢了就把 lead 挤到溢出。 -->
      <span v-if="title || $slots.title || $slots.pills" class="azb__spacer" />
      <span v-if="$slots.actions || run" class="azb__acts">
        <slot name="actions" />
        <button
          v-if="run"
          class="azb__btn an-control-btn azb__btn--primary azb__btn--run"
          type="button"
          data-shell-control="button"
          :disabled="runBusy || runDisabled"
          :title="runHint || '就地运行本节点：自动先补跑它的全部上游，再刷新本板'"
          @click="$emit('run')"
        >{{ runBusy ? '运行中…' : runLabel }}</button>
      </span>
    </div>
    <slot name="strip" />
    <div class="azb__body"><slot /></div>
    <div v-if="footer" class="azb__foot">
      <span class="azb__foot-text" :title="footerTitle || footer">{{ footer }}</span>
    </div>
  </div>
</template>
