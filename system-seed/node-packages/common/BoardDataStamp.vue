<!--
  BoardDataStamp.vue — 每块股票板的「数据截至 + 来源」统一读数（2026-10-30 专家评审循环 4）
  ============================================================================
  Thompson/Feynman：界面上的数字必须说得清「哪一刻的、从哪来的」——
  本机刚跑的引擎结果、后端整图快照回填、还是实时接口现读的。
  只做展示：不猜时间、不拿现在凑读数；读不出就显示「—」。
-->
<script setup lang="ts">
import { computed } from 'vue'
import { beijingHms, beijingStamp } from './beijing-time.ts'

const props = defineProps<{
  /** 数据时刻（ISO / 裸 UTC 串）；空 = 没有可核验时刻 */
  at?: string | null
  /** 来源：引擎运行 / 后端快照 / 后端账户 / 本地 seed 等 */
  origin?: string
  /** 快照覆盖度提醒（缺 N/M 个节点） */
  partial?: string
  /** 悬浮补充说明 */
  note?: string
  /**
   * 紧凑档（复验 2026-11-07）：头部只有 107px 时，完整日期被截得只剩「数据截至」。
   * 紧凑档显示「截至 11-06 12:45 · latest.json」，完整时刻仍留在 title 里。
   */
  compact?: boolean
}>()

/**
 * F-06（实操员 2026-11-07）：「数据截至 12:45:46」只有一个裸时刻，看不出是哪一天。
 * 有日期 → 显示「YYYY-MM-DD HH:MM:SS」；只有 HH:MM:SS → 补今天的北京日期（裸时刻就是“当天”的读数）。
 */
function beijingToday(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
}
const when = computed(() => {
  const raw = String(props.at || '').trim()
  if (raw) {
    if (/^\d{2}:\d{2}:\d{2}$/.test(raw)) return `${beijingToday()} ${raw}`
    return beijingStamp(raw) || beijingHms(raw)
  }
  return props.origin === '引擎运行' ? '本次运行（时刻未标注）' : '—'
})
/**
 * 来源文案：只要有可核验时刻，「未运行」就自相矛盾（F-06 截里的
 * 「数据截至 12:45:46 · 来源 未运行」同时配着有效读数）。此时改说「读数自带（来源未标）」，
 * 不把「没标来源」谎报成「没运行」。
 */
const originText = computed(() => {
  const o = String(props.origin || '').trim()
  if ((!o || o === '未运行') && String(props.at || '').trim()) return '读数自带（来源未标）'
  return o || '未标'
})
const fullText = computed(() => `数据截至 ${when.value} · 来源 ${originText.value}${props.partial ? ` · ${props.partial}` : ''}`)
/** 紧凑档：日期去掉年份、来源只留最后一段（完整值进 title，随时可核对） */
const whenShort = computed(() => {
  const m = when.value.match(/\d{4}-(\d{2}-\d{2}) (\d{2}:\d{2})/)
  return m ? `${m[1]} ${m[2]}` : when.value
})
const originShort = computed(() => {
  const parts = originText.value.split(/\s+/).filter(Boolean)
  return parts.length > 1 ? parts[parts.length - 1] : originText.value
})
const text = computed(() =>
  props.compact
    ? `截至 ${whenShort.value} · ${originShort.value}${props.partial ? ` · ${props.partial}` : ''}`
    : fullText.value,
)
</script>

<template>
  <span class="azb__meta" :title="note || fullText">{{ text }}</span>
</template>
