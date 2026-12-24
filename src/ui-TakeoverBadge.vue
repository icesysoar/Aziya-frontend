<!--
  TakeoverBadge.vue — 助手「被接管」状态的唯一呈现件
  ============================================================================
  为什么要有它：全仓有 9 处各自手写助手头像，接管标记此前在 3 个面各长一版
  （侧栏内描边环 + 方角胶囊、切换 chip 外描边环 + 15px 圆点 + 胶囊），同一个状态
  在三个地方有三种样子 —— 而接管是**安全相关**的状态，认不出"是同一个东西"就是隐患。
  现在各处只负责摆放，判定 / 措辞 / 时长 / 配色一律从这里出（判定与措辞仍走
  lib/agent-takeover.ts 单点，本组件不复制第二套语义）。

  两种摆放：
    placement="corner" 叠在头像上（必须放进 position:relative 的头像容器里）⇒ 环 + 角标
    placement="inline" 跟在助手名后 ⇒ 胶囊「接管中 · mm:ss」

  宿主契约（corner 变体，两条都要满足，否则会被裁掉或变成方环）：
    ① 放它的容器要 `position: relative`，且**圆角与头像一致** —— 环用 `border-radius: inherit`；
    ② 头像本体若带 `overflow: hidden`（多数圆形/圆角头像是），角标必须放在它的**外面**
       （做兄弟节点），放里面会被头像自己裁掉。
  这两条都不是样式复制：颜色、尺寸、措辞仍然只在本文件里定义一次。
  颜色只用双档主题都定义过的危险对（tint 底 + fg 描边/字）—— 不用 --an-warning，
  它全仓从未定义，是 R16 的悬空消费源。
-->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { isTakenOver, takeoverSummary, formatTakeoverRemaining, type TakeoverBearer } from '../node-packages/agent/core/agent-takeover.ts'
// 档位总数与分配规则住在接管内核（服务端名册装配处调用 —— 这里是只读方，不改档）
import { TAKEOVER_TONES } from '../node-packages/takeover/core/takeover.ts'
const props = withDefaults(defineProps<{
  agent?: TakeoverBearer
  placement?: 'corner' | 'inline'
  /** inline 变体是否带剩余时长（默认带：租约会到期，剩余秒数是接管状态里最有用的那个数） */
  withTime?: boolean
  /** 胶囊前缀（一个视野里可能同时出现多位助手 —— 群频道行就得说是谁被接管） */
  label?: string
}>(), { placement: 'inline', withTime: true })

const taken = computed(() => isTakenOver(props.agent))
const summary = computed(() => takeoverSummary(props.agent?.takeover))
const pending = computed(() => props.agent?.takeover?.pendingCount || 0)

/**
 * 分色（用户 2026-09-28「颜色区分按接管人来区分」）：档位由服务端在名册装配处算好
 * （`takeover.tone`，规则见 `assignTakeoverTones` —— 同一接管人的多位助手同色、不同接管人不撞档）
 * ⇒ 同一助手在 9 个身份面同色；这里只把档位翻成令牌入口，**不自己哈希**（否则各面各算，迟早分叉）。
 * 缺档（旧后端 / 别处传来的裸视图）落回第 6 档 = 原危险红，观感与今天一致。
 */
const tone = computed(() => {
  const t = Math.floor(Number(props.agent?.takeover?.tone) || 0)
  return t >= 1 && t <= TAKEOVER_TONES ? t : TAKEOVER_TONES
})

/**
 * 剩余时长本地走秒：名册只在 30s TTL 与 WS 门铃时刷新，只读 secondsLeft 会定格。
 * 每次拿到新读数就重新对时，归零后停住写「即将到期」—— 不假装还在倒计时，
 * 也不自己判"已解除"（那要服务端与名册刷新说了算）。
 */
const secs = ref(0)
const stale = ref(false)
watch(
  () => [taken.value, props.agent?.takeover?.secondsLeft] as const,
  () => {
    secs.value = Math.max(0, Math.floor(Number(props.agent?.takeover?.secondsLeft) || 0))
    stale.value = false
  },
  { immediate: true },
)
let timer: ReturnType<typeof setInterval> | null = null
function ensureTimer(on: boolean): void {
  if (on && !timer) {
    timer = setInterval(() => {
      if (secs.value > 0) { secs.value -= 1 } else { stale.value = true; if (timer) { clearInterval(timer); timer = null } }
    }, 1000)
  } else if (!on && timer) {
    clearInterval(timer); timer = null
  }
}
watch(taken, (v) => ensureTimer(v && props.placement === 'inline'), { immediate: true })
onBeforeUnmount(() => { if (timer) clearInterval(timer) })

const timeText = computed(() => (stale.value ? '即将到期' : formatTakeoverRemaining(secs.value)))
const inlineText = computed(() => {
  const bits = [props.label ? `${props.label} 接管中` : '接管中']
  if (props.withTime) bits.push(timeText.value)
  if (pending.value) bits.push(`${pending.value} 待答`)
  return bits.join(' · ')
})
</script>

<template>
  <!-- 刻意永远单根：宿主传 class（如列表行要 margin-left:auto）才会正常落到根上。
       多根 fragment 会让 Vue 放弃属性透传并告警 —— 上一版就是两个兄弟节点。 -->
  <span
    v-if="taken"
    :class="placement === 'corner' ? 'oa-tk-corner' : 'oa-tk-pill'"
    :data-tk-tone="tone"
    role="status"
    :aria-label="summary"
    :title="summary"
  >
    <template v-if="placement === 'corner'">
      <span class="oa-tk-dot" aria-hidden="true">接</span>
    </template>
    <template v-else>{{ inlineText }}</template>
  </span>
</template>

<style scoped>
/* 档位 → 颜色令牌的唯一映射在 styles/alpha-design-tokens.css（`[data-tk-tone="n"]`），
   本文件只消费 --tk-fg / --tk-bg —— 于是同一助手在 9 个身份面与对话头横幅处处同色。
   消费**不带兜底**：档位恒由服务端给出（1..TAKEOVER_TONES），带兜底会与某一档真值不等、
   记进 R16 漂移账（见 tokens 里那处注释）。 */
/* corner：一层盖在头像上的覆盖层。它自己就是那道环，角标是它的孩子。
   宿主契约见文件头注（relative + 圆角与头像一致 + 别放进 overflow:hidden 的头像里）。 */
.oa-tk-corner {
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  border: 1.5px solid var(--tk-fg);
  pointer-events: none;
  z-index: 2;
}
.oa-tk-dot {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 15px;
  height: 15px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: var(--tk-fg);
  /* 字色与那一圈" punching "边都用卡片面色：深色档给浅色底配深字，
     浅色档给深色底配白字 —— 两档天然反差不倒。刻意不引 --an-danger-foreground
     与 --an-error-foreground，那两个全仓从未定义（R16 悬空消费源）。 */
  box-shadow: 0 0 0 1.5px var(--an-card, #18181a);
  color: var(--an-card, #18181a);
  font-size: var(--an-text-xs);
  font-weight: 700;
  line-height: 1;
}
.oa-tk-pill {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: var(--an-radius-pill);
  background: var(--tk-bg);
  border: 1px solid var(--tk-fg);
  color: var(--tk-fg);
  font-size: var(--an-text-xs2);
  font-weight: 600;
  line-height: 1.45;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
</style>
