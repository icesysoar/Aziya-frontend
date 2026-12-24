<!--
  common/Board.vue — 「种子 (Seed)」的使用态板块（三合一之后的那一份）
  ============================================================================
  这份板块是**三份里最好的那一套**，取法写在这里，免得下一个人以为是我随手挑的：
    · 交互（数值 + 🎲 + 四档下拉 + 三按钮一键设置）—— minimax-h3 那一版有，两个复刻包各抄了一份；
    · 「用上次种子」的取值顺序 —— 只有 krea2r 那一版做了：**先取本轮引擎结果里这颗节点的 SEED**
      （那才是编译进图的值），取不到才回落全局「上次排队的种子」。minimax 那一版只看全局，
      于是一张图里有两颗种子时，点「用上次种子」会回填**另一颗**的值 —— 这就是「同名不同功能」的
      具体形状，这里按前者实现。
    · 档位缺省 —— 认不出与没给一律走契约声明的缺省（随机），见 seed-core.ts 的文件头。
  显示与实际同源：下拉里选中的那一档 = `normalizeSeedControl(面板值)`，也就是这一轮真会走的那一档；
  曾经有一格只在求值侧认缺省、界面却显示空选项，用户看着像「没设档」而实际每轮换新。
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { useUiStore } from '../../src/ui-store.ts'
// 三面板实时同步（2026-11-29）：写完必须广播刷新信号，否则浮窗/属性栏停在旧值
import { bumpNodeDataRev, nodeDataRev } from '../../src/node-data-rev.ts'
import { SEED_MAX, normalizeSeedControl, randomSeedValue, getLastQueuedSeed } from './seed-core.ts'
import { AnNumberStepper, AnSelect } from '../../src/node-widgets.ts'

interface CapBlock { id: string; nodeId: string; blockType: string; title: string; widgetValues: Record<string, unknown>; [k: string]: unknown }
const props = defineProps<{ block: CapBlock; isRunning?: boolean }>()
const ui = useUiStore()

const selfId = computed(() => String(props.block.nodeId ?? props.block.id ?? ''))
const wv = computed<Record<string, unknown>>(() => props.block.widgetValues || {})
const seed = computed(() => Number(wv.value.seed) || 0)
/** 下拉显示的档位 = 这一轮真会用的档位（同一个函数判，不留两份口径） */
const control = computed(() => normalizeSeedControl(wv.value.control))
/** 本轮实际用的种子（引擎结果里这颗节点的 SEED）。没有就整格不出现 —— 摆 0 会被读成「种子就是 0」 */
const resolved = computed<number | null>(() => {
  const r = ui.executionResults?.get?.(selfId.value) as { SEED?: unknown } | undefined
  if (r?.SEED === undefined || r?.SEED === null) return null
  const n = Number(r.SEED)
  return Number.isFinite(n) ? n : null
})

/** 回写两处：ui.nodes 那份是保存与编译的真相源，block.widgetValues 那份是当前板块的即时视图 */
function write(patch: Record<string, unknown>): void {
  const node = ui.nodes.find((n) => String(n.id) === selfId.value) as { data?: Record<string, unknown> } | undefined
  if (node) Object.assign(((node.data as { widgetValues?: Record<string, unknown> }).widgetValues ||= {}), patch)
  if (props.block.widgetValues) Object.assign(props.block.widgetValues, patch)
  // 写入方广播（与 node-param.ts 同一口径）：浮窗 / 属性栏 / 画布卡都订阅这对 rev
  bumpNodeDataRev(selfId.value)
  nodeDataRev.value++
}

const hint = ref('')
/** 骰子：立即把一个新随机数写进种子框（rgthree 同款动作 —— 只换数，不改档位） */
function rollSeed(): void {
  write({ seed: randomSeedValue() })
  hint.value = '已换新随机数'
}
function actRandomize(): void {
  write({ control: 'randomize' })
  hint.value = '每次执行都会出新种子（队列执行后 = 随机）'
}
/** 「新固定随机」：立即填一个新随机数并转固定（rgthree New Fixed Random 同款） */
function actNewFixed(): void {
  const s = randomSeedValue()
  write({ seed: s, control: 'fixed' })
  hint.value = `已填入新随机种子 ${s}（固定）`
}
/** 「用上次种子」：先看本轮引擎结果里**这颗节点**的 SEED，再回落全局 lastQueued（见文件头取法） */
function actUseLast(): void {
  const s = resolved.value ?? getLastQueuedSeed()
  if (s === null) {
    hint.value = '还没有上次种子 —— 先跑一次生成'
    return
  }
  write({ seed: s, control: 'fixed' })
  hint.value = `已回填上次排队的种子 ${s}（固定）`
}
</script>

<template>
  <div class="seed-board">
    <label class="seed-board__field">
      <span class="seed-board__label">随机种</span>
      <!-- 数值控件 = ComfyUI 原版步进器 `− val +`（2026-10-16 统一令追加：种子板这颗原生
           spinner 是全仓最后一个「上下箭头」）。三改值：± 一步 / 值框直填 / 按住左右拖；
           🎲 钮照旧（只换数不改档位）。 -->
      <AnNumberStepper
        class="seed-board__stepper"
        :model-value="Number(seed) || 0"
        :min="0"
        :max="SEED_MAX"
        :step="1"
        @update:model-value="write({ seed: Math.trunc(Number($event)) })"
      />
      <button class="azb__btn an-control-btn seed-board__btn seed-board__btn--icon" type="button" data-shell-control="button" title="立即换一个随机数（不改档位）" @click="rollSeed">🎲</button>
    </label>
    <label class="seed-board__field">
      <span class="seed-board__label">队列执行后</span>
      <!-- ：这颗与它旁边的 AnNumberStepper 同族（都出自 widgets.ts 那一份），
           不再是一颗原生 `<select>` —— 种子那一格与数值那一格在同一个节点里，两种长相最刺眼 -->
      <AnSelect
        class="seed-board__input"
        :model-value="control"
        :options="[
          { value: 'randomize', label: '随机（每次出新种子）' },
          { value: 'increment', label: '递增（+1）' },
          { value: 'decrement', label: '递减（-1）' },
          { value: 'fixed', label: '固定' },
        ]"
        @update:model-value="write({ control: String($event) })"
      />
    </label>
    <div class="seed-board__btnrow">
      <button class="azb__btn an-control-btn seed-board__btn" type="button" data-shell-control="button" @click="actRandomize">每次随机</button>
      <button class="azb__btn an-control-btn seed-board__btn" type="button" data-shell-control="button" @click="actNewFixed">新固定随机</button>
      <button class="azb__btn an-control-btn seed-board__btn" type="button" data-shell-control="button" @click="actUseLast">用上次种子</button>
    </div>
    <!-- 本轮实际进图的那个种子：这是「界面显示的 / 编译进图的 / 回填的」三处同一个数的唯一可见凭据 -->
    <p v-if="resolved !== null" class="seed-board__readout">本轮种子 {{ resolved }}</p>
    <p v-if="hint" class="seed-board__readout">{{ hint }}</p>
  </div>
</template>

<style scoped>
.seed-board {
  display: flex;
  flex-direction: column;
  gap: var(--an-control-gap-sm);
  padding: var(--an-control-pad-x);
}
.seed-board__field {
  display: flex;
  align-items: center;
  gap: var(--an-control-gap-sm);
}
.seed-board__label {
  flex: 0 0 auto;
  font: var(--an-font-caption);
  color: var(--an-muted-foreground);
}
.seed-board__input {
  /* ：这一格现在是共用件 AnSelect（它旁边那颗就是同文件的 AnNumberStepper，
     两格终于同族）。只留版面：`font` / `padding` 与 `.an-select` 同为 (0,1,0)，
     留着就是靠注入顺序定胜负；盒子由 alpha-node-widget-skin.css 那一处给。
     （原来那句注释说的"盒子共享肤 `.an-menu-control`"随原生件一起下线 ——
     那个类管的是 input/textarea 的无描边平底，选择型件不需要它。） */
  flex: 1 1 auto;
  min-width: 0;
}
.seed-board__stepper { flex: 1 1 auto; min-width: 0; }
.seed-board__btnrow { display: flex; gap: var(--an-control-gap-sm); flex-wrap: wrap; }
/* 按钮皮肤由壳基类 .azb__btn 决定（四枚钮都挂 azb__btn an-control-btn 与 data-shell-control="button"），
   本文件只留版面钩子，不再自写字体/颜色/底色/边框/圆角/内距/悬停/禁用。 */
.seed-board__btn--icon { flex: 0 0 auto; }
.seed-board__readout {
  margin: 0;
  font: var(--an-font-caption);
  color: var(--an-muted-foreground);
}
</style>
