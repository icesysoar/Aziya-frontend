<template>
  <div class="log-panel">
    <!-- 2026-11-08 用户口径：壳里这扇独立窗就是「日志」的唯一住处，节点内部不再另造一份。
         「运行端口」页签读的是 run-records 的落盘 outputs（数据采集仍在运行记录层），
         不是第二套日志 —— 事件流与端口原文分两页，互不混成一片。 -->
    <PanelFrameHeader class="log-panel__tabs">
      <button
        type="button"
        class="log-panel__tab"
        :class="{ 'log-panel__tab--active': tab === 'events' }"
        @click="tab = 'events'"
      >事件日志</button>
      <button
        type="button"
        class="log-panel__tab"
        :class="{ 'log-panel__tab--active': tab === 'ports' }"
        @click="openPorts"
      >运行端口</button>
      <span v-if="tab === 'ports'" class="log-panel__tabs-hint">读自运行记录 run-records 落盘 · 不是第二份日志</span>
    </PanelFrameHeader>

    <template v-if="tab === 'events'">
    <!-- 2026-11-02 重设计：本件现在是顶部那扇独立「日志」窗的页面本体。
         右栏/节点态那套折叠语言（折叠箭头、徽章胶囊、头部灰带、过滤条两段堆叠）随编排态
         常驻面板一起退役 —— 新形态 = 一台标准的日志查看器：一条工具条（搜索 · 类型 · 级别 ·
         统计 · 清空）+ 全高列表。 -->
    <div class="log-panel__toolbar">
      <PanelFrameSearchRow flush class="log-panel__searchrow">
        <SearchBox v-model="filterQuery" class="log-panel__search" placeholder="搜索消息 / 工作流 / 类型 / 节点 ID" />
      </PanelFrameSearchRow>
      <FilterSelect
        v-model="filterPage"
        class="log-panel__filter log-panel__filter--page"
        :options="[{ value: '', label: '全部工作流' }, ...pageOptions.map((p) => ({ value: p, label: p }))]"
      />
      <FilterSelect
        v-model="filterType"
        class="log-panel__filter"
        :options="[{ value: '', label: '全部类型' }, ...typeOptions.map((t) => ({ value: t, label: t }))]"
      />
      <FilterSelect
        v-model="filterLevel"
        class="log-panel__filter"
        :options="LEVEL_OPTIONS"
      />
      <div v-if="logs.length" class="log-panel__stats">
        <span class="log-panel__total">{{ logs.length }} 条</span>
        <span v-if="counts.error" class="log-panel__pill log-panel__pill--error">错误 {{ counts.error }}</span>
        <span v-if="counts.warn" class="log-panel__pill log-panel__pill--warn">警告 {{ counts.warn }}</span>
      </div>
      <PanelFrameActionButton class="log-panel__clear" title="清空全部日志" @click="$emit('clear')">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6" />
        </svg>
        <span>清空</span>
      </PanelFrameActionButton>
    </div>

    <!-- 按时间正序（2026-11-15 用户裁定：最新一条在最下面，与顶栏胶囊同一口径）。
         2026-11-07 那次的「点开只看到最旧一条」由贴底解决（见 stickToBottom），不是靠倒序。 -->
    <div ref="listRef" class="log-panel__list" title="按时间正序：最新一条在最下面（滚轮上滑看更早）" @scroll.passive="updatePin">
      <PanelFrameRow
        v-for="log in filteredLogs"
        :key="log.id"
        class="log-panel__row"
        :class="`log-panel__row--${log.level}`"
      >
        <span class="log-panel__dot" aria-hidden="true"></span>
        <span class="log-panel__time">{{ formatTime(log.ts) }}</span>
        <span class="log-panel__type">{{ log.type || '—' }}</span>
        <!-- 工作流（2026-12-04 统一标准）：日志属于哪一张图；没带页戳的显示 '—'，不伪造归属 -->
        <span class="log-panel__page" :title="'工作流 ' + (log.page || '（未标注）')">{{ log.page || '—' }}</span>
        <span v-if="log.nodeId" class="log-panel__node" :title="'节点 ' + log.nodeId">{{ log.nodeId }}</span>
        <!-- 空内容兜底：来源没带 message（各包字段名不齐的历史数据）也要说得出口，不留一条看不见字的空行 -->
        <span class="log-panel__msg">{{ log.message || '（这条日志没有内容：来源没带消息字段）' }}</span>
        <!-- 同文案 3 秒内合并（用户 2026-11-15）：一行说清「同一件事发生了 N 次」 -->
        <span v-if="(log.count || 1) > 1" class="log-panel__count" :title="`同一条消息 3 秒内出现 ${log.count} 次` + ' · 合并显示'">×{{ log.count }}</span>
        <span class="log-panel__dur" v-if="log.nodeId && timingOf(log.nodeId) != null">{{ timingOf(log.nodeId) }}ms</span>
      </PanelFrameRow>
      <PanelFrameEmpty v-if="filteredLogs.length === 0" class="log-panel__empty" :text="logs.length === 0 ? '暂无日志' : '无匹配结果'" />
    </div>
    </template>

    <!-- 运行端口：按运行、按节点看执行器交回的端口原文（DECISION / REASON / ROWS / PATH …）。
         三态照 run-records 的口径：未采集 / 无输出 / 有值，绝不把「读不到」写成「空」。 -->
    <template v-else>
      <div class="log-panel__toolbar">
        <span class="log-panel__total">{{ runs.length }} 轮 · 单节点 4000 / 单端口 2000 字符上限</span>
        <PanelFrameActionButton class="log-panel__reload" @click="reloadRuns">重新载入</PanelFrameActionButton>
      </div>
      <div class="log-panel__runs">
        <PanelFrameEmpty v-if="!runs.length" class="log-panel__empty" text="运行记录里还没有任何一轮 · 回主窗点运行后这里会出现" />
        <section v-for="r in runs" :key="r.id" class="run">
          <button class="run__head" type="button" @click="toggleRun(r.id)">
            <span class="run__time">{{ formatRunTime(r.startedAt) }}</span>
            <span class="run__chip" :class="'run__chip--' + r.status">{{ runStatusLabel(r) }}</span>
            <span class="run__meta">输入：{{ r.userMessage ?? '（未提交 / 无用户输入节点）' }}</span>
            <span class="run__meta">节点 {{ r.nodes.length }} · 错误 {{ r.errors.length }}</span>
            <span class="run__meta" v-if="r.summary?.durationMs != null">{{ Math.round(r.summary.durationMs) }}ms</span>
            <span class="run__expand">{{ expandedRun.has(r.id) ? '收起' : '展开' }}</span>
          </button>
          <div v-if="expandedRun.has(r.id)" class="run__body">
            <table class="run__table">
              <thead>
                <tr>
                  <th>nodeId</th><th>名称</th><th>状态</th><th>耗时</th><th>输出端口原文（可整段选中）</th><th></th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="n in r.nodes" :key="n.nodeId" :class="{ 'run__n--error': n.status === 'error' }">
                  <td class="run__id">{{ n.nodeId }}</td>
                  <td class="run__name" :title="n.name">{{ n.name }}</td>
                  <td>{{ n.status }}</td>
                  <td class="run__dur">{{ n.durationMs == null ? '—' : n.durationMs + 'ms' }}</td>
                  <td class="run__td-out">
                    <pre class="run__out" :class="{ 'run__out--none': !hasPorts(n) }">{{ outputsText(n.outputs) }}</pre>
                    <div v-if="n.error" class="run__err">错误原文：{{ n.error }}</div>
                  </td>
                  <td class="run__td-copy">
                    <button class="run__copy" type="button" @click="copyNode(r, n)">{{ copiedKey === keyOf(r, n) ? '已复制' : '复制' }}</button>
                  </td>
                </tr>
                <tr v-if="!r.nodes.length"><td colspan="6" class="run__none">（这轮还没有任何节点开跑）</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
// 两颗控件走全仓唯一注册表：取件只经 controlOf，不写具体组件名（注册表那条「只能从引用里取」）
import { controlOf } from './core-registry.ts'
// 运行端口页签 = 运行记录里落盘的那份 outputs（采集在 run-records，本窗只读、不另写日志）
import { loadRunRecords, outputsText, RUN_RECORDS_STORAGE_KEY, type RunRecord, type RunNodeRecord } from '../node-packages/task/core/task-run-records.ts'
// 后端文件日志（ui-*.log 尾部）回放进屏：后端直写的预检/技能扫描不经跨窗广播，不读文件就看不见
import { ingestExternalLogs } from './core-execution-status.ts'
// 文件历史走统一 REST 口（带 token）；buildConnectionConfig 真身在 core-connection-config
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
import { PanelFrameActionButton, PanelFrameEmpty, PanelFrameHeader, PanelFrameRow, PanelFrameSearchRow } from './ui-panel-frame.ts'
const FilterSelect = controlOf('select')
const SearchBox = controlOf('search')

interface ExecLog {
  id: number
  ts: number
  nodeId: string | null
  type: string | null
  /** 工作流（页键）：2026-12-04 统一标准新增 —— 日志必须标明属于哪一张图 */
  page?: string | null
  level: string
  message: string
  /** 同文案 3 秒内合并的次数（2026-11-15）；缺省/1 = 只发生过一次 */
  count?: number
}

const props = defineProps<{
  logs: ExecLog[]
  nodeTimings?: Map<string, number>
}>()

defineEmits<{
  (e: 'clear'): void
}>()

/**
 * 级别名单必须覆盖**写口真会写出的那些档**，少一档就是「这条日志在屏上看得到、按档筛不出来」。
 * `success` 这一档以前就漏在名单外 —— 而 `logNotice('success', …)` 天天在写它（保存成功、已创建…），
 * 于是屏上那几行绿色的记录是唯一一个选不到的级别。
 */
const LEVEL_OPTIONS = [
  { value: '', label: '全部级别' },
  { value: 'debug', label: 'debug' },
  { value: 'info', label: 'info' },
  { value: 'success', label: 'success' },
  { value: 'warn', label: 'warn' },
  { value: 'error', label: 'error' },
]

const filterQuery = ref('')
const filterType = ref('')
const filterLevel = ref('')
const filterPage = ref('')

const typeOptions = computed(() => {
  const set = new Set<string>()
  for (const l of props.logs) if (l.type) set.add(l.type)
  return [...set]
})

/** 工作流清单（全量口径）：有 page 的才进下拉，'—' 那种没带页戳的不给选项 */
const pageOptions = computed(() => {
  const set = new Set<string>()
  for (const l of props.logs) if (l.page) set.add(l.page)
  return [...set]
})

/** 级别统计（全量口径，不随过滤变）：看日志时最先要扫到的是 error/warn，全绿时不占地方 */
const counts = computed(() => {
  const c = { error: 0, warn: 0 }
  for (const l of props.logs) {
    if (l.level === 'error') c.error++
    else if (l.level === 'warn') c.warn++
  }
  return c
})

/** 搜索是全文的：工作流 / 节点 ID / 类型 / 消息 四处任一命中即留。
 *  旧那版只搜 nodeId（占位符也写着「节点 ID」）—— 那一维在整壳日志里几乎没有可读值，
 *  因为「提示」与 Logger 那两类条目根本没有 nodeId，搜什么都搜不到。 */
const filteredLogs = computed(() => {
  const q = filterQuery.value.trim().toLowerCase()
  return props.logs.filter((l) => {
    if (q && !(
      (l.page || '').toLowerCase().includes(q) ||
      (l.nodeId || '').toLowerCase().includes(q) ||
      (l.type || '').toLowerCase().includes(q) ||
      (l.message || '').toLowerCase().includes(q)
    )) return false
    if (filterType.value && l.type !== filterType.value) return false
    if (filterLevel.value && l.level !== filterLevel.value) return false
    if (filterPage.value && (l.page || '') !== filterPage.value) return false
    return true
  })
})

/* ── 列表贴底（2026-11-15 用户裁定：「最下面那一条」才是最新）──────────────
   列表改回**按时间正序**（最新在最下面），与顶栏胶囊「停在最新」同一口径；
   这样滚轮上滑 = 更早、下滑 = 更新，两边说的是同一种顺序。
   2026-11-07 那次的现场问题是「点开日志窗看到的是最旧一条」——
   根因是**没有贴底**，不是顺序本身；所以这里补的是贴底，不是把顺序再翻回去。
   用户自己往上翻着看时不抢滚动位置（只在贴底或强制时才跟）。 */
const listRef = ref<HTMLElement | null>(null)
/* 「还在底部」这一格**只在用户滚动时更新**（2026-11-15 实测修正）：
   以前每次新日志都拿「内容长高之后」的距离去判 <48px，两行一起到（同一帧）就变成 52px
   ⇒ 判成「用户翻上去了」⇒ 从此再也不跟，最新一条被挤出视野（实测跑一轮掉 130px）。
   现在：滚动才改 pinBottom，新日志只按这个状态决定跟不跟 —— 用户翻上去仍不抢位置。 */
const pinBottom = ref(true)
function updatePin(): void {
  const el = listRef.value
  if (!el) return
  pinBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48
}
function stickToBottom(force = false): void {
  const el = listRef.value
  if (!el) return
  if (force || pinBottom.value) {
    el.scrollTop = el.scrollHeight
    pinBottom.value = true
  }
}
watch(() => filteredLogs.value.length, () => nextTick(() => stickToBottom()))
// 首次挂载：直接把最新一条摆进视野（切回事件页签时也贴一次，见下面 tab 之后那一段）
onMounted(() => nextTick(() => stickToBottom(true)))

function timingOf(nodeId: string): number | null {
  const m = props.nodeTimings
  if (m && m instanceof Map && m.has(nodeId)) return m.get(nodeId) as number
  return null
}

/* ── 运行端口页签 ───────────────────────────────────────────────────────
   数据源：run-records 落到 localStorage 的那份记录（跨窗同源可读）。
   主窗每写一次就跑 storage 事件 ⇒ 本窗自动重读，不需要再拉一条通道。
   只读展示：拿不到的仍是「未采集」，不伪造空输出，也不在这里重算结论。 */
const tab = ref<'events' | 'ports'>('events')
// 从「运行端口」切回事件日志：贴一次底（此时列表才重新可见，挂载那一次的 clientHeight 是 0）
watch(tab, () => { if (tab.value === 'events') nextTick(() => stickToBottom(true)) })
const runs = ref<RunRecord[]>([])
const expandedRun = ref<Set<string>>(new Set())
const copiedKey = ref<string | null>(null)

function reloadRuns(): void {
  runs.value = loadRunRecords()
}
function openPorts(): void {
  tab.value = 'ports'
  reloadRuns()
}
reloadRuns()

function onStorage(e: StorageEvent): void {
  // key === null：整库被清（清空 localStorage）时也要把屏上的旧数据撤掉
  if (e.key === RUN_RECORDS_STORAGE_KEY || e.key === null) reloadRuns()
}
onMounted(() => window.addEventListener('storage', onStorage))
onUnmounted(() => window.removeEventListener('storage', onStorage))

function toggleRun(id: string): void {
  const next = new Set(expandedRun.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedRun.value = next
}

function runStatusLabel(r: RunRecord): string {
  if (r.status === 'running') return '运行中'
  if (r.status === 'thrown') return '运行口异常'
  return r.errors.length || r.nodes.some((n) => n.status === 'error') ? '完成但有错误' : '完成'
}

/** 有没有可读端口：undefined = 旧版记录未采集，既不算「有」也不算「没有」。 */
function hasPorts(n: RunNodeRecord): boolean {
  return !!n.outputs && Object.keys(n.outputs).length > 0
}

function keyOf(r: RunRecord, n: RunNodeRecord): string {
  return `${r.id}:${n.nodeId}`
}

function formatRunTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

async function copyNode(r: RunRecord, n: RunNodeRecord): Promise<void> {
  const text = `${n.nodeId} ${n.name}\n${outputsText(n.outputs)}`
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = keyOf(r, n)
    setTimeout(() => { if (copiedKey.value === keyOf(r, n)) copiedKey.value = null }, 2500)
  } catch (e) {
    // 剪贴板被拦就不说「已复制」：原文留在控制台，仍可手动取。
    console.warn('[log-panel] 复制失败，原文已打印:', e)
    console.log(text)
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/* ── 文件历史接入（2026-12-04 统一标准）：后端直写的日志（预检/技能扫描，带真实 page）只落 ui-*.log 不经跨窗广播，窗口按天拉尾部回放进屏并按指纹去重（同毫秒同字段的重复行与「合并行」的首次行不再出现） */
const LEVEL_ALIAS: Record<string, string> = { warning: 'warn', notice: 'warn', err: 'error', fail: 'error', failed: 'error', ok: 'success' }
function normLevel(l: unknown): string {
  const s = String(l ?? 'info').toLowerCase()
  return LEVEL_ALIAS[s] || s
}
function rowFp(l: { ts?: unknown; level?: unknown; type?: unknown; nodeId?: unknown; page?: unknown; message?: unknown }): string {
  return [l.ts, normLevel(l.level), l.type ?? '', l.nodeId ?? '', l.page ?? '', l.message ?? ''].join('|')
}
function historyDayOf(now: number): string {
  const d = new Date(now)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
let _histBusy = false
async function loadFileHistory(): Promise<void> {
  if (_histBusy) return
  _histBusy = true
  try {
    const data = await restFetch(buildConnectionConfig(), `/api/logs/ui?date=${historyDayOf(Date.now())}&tail=300`, { method: 'GET', timeout: 4000 }) as { rows?: Record<string, unknown>[] } | null
    const rows = Array.isArray(data?.rows) ? data!.rows! : []
    if (!rows.length) return
    const seen = new Set(props.logs.map(rowFp))
    const mergedHeads = props.logs.filter((l) => (l.count || 1) > 1)
    const fresh = rows.filter((r) => {
      if (seen.has(rowFp(r))) return false
      // 合并对：文件里同一条消息的「首次行」（count=1、早于合并行）在内存里只剩合并行 ⇒ 跳
      const ts = typeof r.ts === 'number' ? r.ts : (typeof r.ts === 'string' ? new Date(r.ts).getTime() : 0)
      for (const m of mergedHeads) {
        if (m.message === r.message && (m.page || null) === (r.page ?? null) && normLevel(m.level) === normLevel(r.level) && ts <= m.ts) return false
      }
      return true
    })
    if (fresh.length) ingestExternalLogs(fresh)
  } catch { /* 后端不可达：只显示内存那份，不报错 */ }
  finally { _histBusy = false }
}
let _histTimer: ReturnType<typeof setInterval> | null = null
/* 后台窗口的定时器会被节流/挂起 ⇒ 回到前台补拉一次，否则屏上还停在两小时前那一批（2026-12-14 实拍） */
function onFocus(): void { if (tab.value === 'events') void loadFileHistory() }
onMounted(() => {
  void loadFileHistory()
  _histTimer = setInterval(() => { if (tab.value === 'events') void loadFileHistory() }, 15000)
  window.addEventListener('focus', onFocus)
})
onUnmounted(() => {
  if (_histTimer) { clearInterval(_histTimer); _histTimer = null }
  window.removeEventListener('focus', onFocus)
})
</script>

<style scoped>
/* ── 顶部独立「日志」窗的页面本体（两档皮肤都只吃 token）── */
.log-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  font: var(--an-font-caption);
  background: var(--bg-color, #111113);
  color: var(--an-card-foreground, #f5f5f7);
}

/* ── 工具条：一行装下全部操作（窄窗自动换行兜底）────────────────────────── */
.log-panel__toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--an-space-2, .5rem);
  padding: var(--an-space-2, .5rem) var(--an-space-3, .75rem);
  border-bottom: 1px solid var(--an-border);
  background: var(--an-input, #232325);
  flex-shrink: 0;
}
.log-panel__searchrow {
  flex: 1 1 180px;
  min-width: 140px;
}
.log-panel__search {
  flex: 1 1 auto;
  min-width: 0;
}
.log-panel__filter {
  /* 形状全由注册表那一件的皮肤给，这里只留版面（宿主只许定宽，不许再压高度/描边） */
  --an-widget-h: 26px;
  flex: 0 1 128px;
  min-width: 96px;
}
.log-panel__filter--page {
  flex: 0 1 150px;
}

/* 统计位：总条数 + 有存在的告警档胶囊 */
.log-panel__stats {
  display: inline-flex;
  align-items: center;
  gap: var(--an-space-15, .375rem);
  flex: 0 0 auto;
  margin-left: auto;
}
.log-panel__total {
  color: var(--an-muted-foreground, #8e8e93);
  font-variant-numeric: tabular-nums;
}
.log-panel__pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 var(--an-space-2, .5rem);
  border-radius: var(--an-radius-pill);
  font: var(--an-font-micro);
  font-variant-numeric: tabular-nums;
}
.log-panel__pill--error {
  color: var(--an-error, #ff453a);
  background: var(--an-error-tint, rgba(255, 69, 58, 0.14));
}
.log-panel__pill--warn {
  color: var(--an-warning, #ff9f0a);
  background: var(--an-warning-tint, rgba(255, 159, 10, 0.14));
}

/* 清空 = 胶囊小按钮；破坏性动作 hover 走红（不用主色绿 —— 绿是"可交互"，不是"删掉全部"） */
.log-panel__clear {
  display: inline-flex;
  align-items: center;
  gap: var(--an-space-1, .25rem);
  flex: 0 0 auto;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: var(--an-muted-foreground, #8e8e93);
  font: var(--an-font-body);
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.log-panel__clear:hover {
  background: var(--an-error-tint, rgba(255, 69, 58, 0.14));
  border-color: var(--an-error, #ff453a);
  color: var(--an-error, #ff453a);
}

/* ── 列表：全高滚动。
   ⚠ 行是 **flex**，不是 grid —— 旧那版写死 `grid-template-columns: 8px 52px 92px 76px 1fr auto`
   六格，而「节点」那一格是 v-if 的：整壳日志里大多数条目（提示、Logger）没有 nodeId，
   于是只有四枚子元素，消息被塞进第 4 列那 76px ⇒ 一屏全是删节号。列数随内容变，
   就不该用固定列网格。── */
.log-panel__list {
  flex: 1;
  overflow-y: auto;
  padding: var(--an-space-1, .25rem) 0;
  min-height: 0;
}
.log-panel__row {
  padding: 0 14px;
  box-sizing: border-box;
}
.log-panel__row:hover { background: var(--an-hover, rgba(255, 255, 255, 0.06)); }

/* 级别: 色点 + 文字着色（大中小原则里的"小"色块）。success 以前没有点色 ⇒ 绿档看着像没级别 */
.log-panel__dot {
  width: 7px;
  height: 7px;
  border-radius: var(--an-radius-pill);
  flex-shrink: 0;
}
.log-panel__row--error .log-panel__dot { background: var(--an-error, #ff453a); }
.log-panel__row--success { color: var(--an-success); }
.log-panel__row--success .log-panel__dot { background: var(--an-success); }
.log-panel__row--warn { color: var(--an-warning, #ff9f0a); }
.log-panel__row--warn .log-panel__dot { background: var(--an-warning, #ff9f0a); }
.log-panel__row--info { color: var(--an-type-data, #4a8ac9); }
.log-panel__row--info .log-panel__dot { background: var(--an-type-data, #4a8ac9); }
.log-panel__row--debug { color: var(--an-muted-foreground, #8e8e93); }
.log-panel__row--debug .log-panel__dot { background: var(--an-muted-foreground, #8e8e93); }

.log-panel__time {
  flex: 0 0 auto;
  color: var(--an-muted-foreground, #8e8e93);
  font-variant-numeric: tabular-nums;
}
.log-panel__type {
  flex: 0 1 140px;
  min-width: 48px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--an-type-blueprint, #3aa79f);
}
.log-panel__node {
  flex: 0 0 auto;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 var(--an-space-15, .375rem);
  height: 16px;
  line-height: 16px;
  border-radius: var(--an-radius-sm);
  font: var(--an-font-micro);
  color: var(--an-type-data, #4a8ac9);
  background: var(--an-type-data-tint, rgba(74, 138, 201, 0.12));
}
/* 工作流 chip：与节点 chip 同形不同色（param 绿），一眼分清「哪张图」和「哪颗节点」 */
.log-panel__page {
  flex: 0 0 auto;
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 var(--an-space-15, .375rem);
  height: 16px;
  line-height: 16px;
  border-radius: var(--an-radius-sm);
  font: var(--an-font-micro);
  color: var(--an-type-param, #34c759);
  background: var(--an-type-param-tint, rgba(52, 199, 89, 0.12));
}
.log-panel__msg {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--an-card-foreground, #f5f5f7);
}
.log-panel__row--success .log-panel__msg,
.log-panel__row--warn .log-panel__msg { color: inherit; }
/* 合并计数：与消息同一行、不抢宽度（message 是 ellipsis，这一格固定靠右） */
.log-panel__count {
  flex: 0 0 auto;
  padding: 0 5px;
  border-radius: var(--an-radius-pill);
  background: color-mix(in srgb, var(--an-foreground, #f5f5f7) 12%, transparent);
  color: var(--an-muted-foreground, #a1a1a6);
  font-size: var(--an-text-xs2);
  font-variant-numeric: tabular-nums;
}
.log-panel__dur {
  flex: 0 0 auto;
  color: var(--an-type-param, #34c759);
  font-variant-numeric: tabular-nums;
}

/* 空态：两种话 —— 一条都没有 vs 有日志但被过滤光（合并成一句就是把读数写假） */
.log-panel__empty {
  padding: var(--an-space-8, 2rem) 0;
  text-align: center;
  color: var(--an-muted-foreground, #8e8e93);
}

/* ── 页签：事件日志 / 运行端口（两页互不混排）────────────────────────── */
.log-panel__tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 12px;
  border-bottom: 1px solid var(--an-border);
  background: var(--bg-color, #111113);
  flex-shrink: 0;
}
.log-panel__tab {
  height: 28px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: var(--an-radius-sm) var(--an-radius-sm) 0 0;
  background: transparent;
  color: var(--an-muted-foreground, #8e8e93);
  font: var(--an-font-caption);
  cursor: pointer;
}
.log-panel__tab:hover { color: var(--an-card-foreground, #f5f5f7); }
.log-panel__tab--active {
  color: var(--an-card-foreground, #f5f5f7);
  background: var(--an-input, #232325);
  border-color: var(--an-border);
  margin-bottom: -1px;
}
.log-panel__tabs-hint {
  margin-left: auto;
  padding-bottom: 6px;
  color: var(--an-muted-foreground, #8e8e93);
  font: var(--an-font-micro);
}

.log-panel__reload {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-pill);
  background: transparent;
  color: var(--an-muted-foreground, #8e8e93);
  font: var(--an-font-body);
  cursor: pointer;
}
.log-panel__reload:hover {
  border-color: var(--an-primary);
  color: var(--an-card-foreground, #f5f5f7);
}

/* ── 运行端口：按运行 / 按节点 ────────────────────────────────────────── */
.log-panel__runs {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  padding: 6px 12px 12px;
}
.run { border: 1px solid var(--an-border); border-radius: var(--an-radius-sm); margin-bottom: 8px; overflow: hidden; }
.run__head {
  width: 100%;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 10px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.run__head:hover { background: var(--an-hover, rgba(255, 255, 255, 0.06)); }
.run__time { font-variant-numeric: tabular-nums; color: var(--an-muted-foreground, #8e8e93); }
.run__chip {
  height: 18px;
  line-height: 18px;
  padding: 0 8px;
  border-radius: var(--an-radius-pill);
  font: var(--an-font-micro);
  background: var(--an-input, #232325);
}
.run__chip--running { color: var(--an-primary); }
.run__chip--thrown { color: var(--an-error, #ff453a); background: var(--an-error-tint, rgba(255, 69, 58, 0.14)); }
.run__meta {
  color: var(--an-muted-foreground, #8e8e93);
  font-size: var(--an-text-xs);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.run__expand { margin-left: auto; color: var(--an-primary); font-size: var(--an-text-xs); }
.run__body { border-top: 1px solid var(--an-border); padding: 8px 10px; overflow-x: auto; }
.run__table { width: 100%; border-collapse: collapse; font-size: var(--an-text-xs); }
.run__table th, .run__table td {
  padding: 4px 8px;
  text-align: left;
  border-bottom: 1px solid var(--an-border);
  vertical-align: top;
}
.run__table th { color: var(--an-muted-foreground, #8e8e93); font-weight: 500; white-space: nowrap; }
.run__table tr:last-child td { border-bottom: 0; }
.run__n--error td { color: var(--an-error, #ff453a); }
.run__id {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--an-type-data, #4a8ac9);
  white-space: nowrap;
}
.run__name { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.run__dur { font-variant-numeric: tabular-nums; white-space: nowrap; }
/* 原文列：可整段选中；超高时列内滚动（截断已在文本里写明，不在样式里悄悄裁） */
.run__td-out { min-width: 300px; max-width: 640px; }
.run__out {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--an-text-xs);
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 220px;
  overflow: auto;
  user-select: text;
}
.run__out--none { color: var(--an-muted-foreground, #8e8e93); }
.run__none { color: var(--an-muted-foreground, #8e8e93); text-align: center; }
.run__err { margin-top: 4px; color: var(--an-error, #ff453a); font-size: var(--an-text-xs); }
.run__td-copy { width: 56px; white-space: nowrap; }
.run__copy {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-input, #232325);
  color: var(--an-card-foreground, #f5f5f7);
  font: var(--an-font-micro);
  cursor: pointer;
}
.run__copy:hover { border-color: var(--an-primary); }

/* ─── 多端适配（批次 2 · docs/responsive-spec.md §6）────────────────────────
   只新增 <1024 分支；≥1024 桌面外观 0 改动。 */
@media (max-width: 1023px) {
  .log-panel__toolbar { gap: 6px; padding: 6px 8px; }
  .log-panel__row { padding: 0 10px; }
  .log-panel__runs { padding: 6px 8px 10px; }
}

@media (max-width: 639px) {
  .log-panel__searchrow { flex: 1 1 100%; }
  .log-panel__filter,
  .log-panel__filter--page { flex: 1 1 96px; min-width: 0; }
  .log-panel__stats { margin-left: 0; }
  .log-panel__tabs-hint { display: none; }
  /* 行内固定列在 390 宽下把消息挤成 0：收起节点/页面胶囊，消息允许两行 */
  .log-panel__node,
  .log-panel__page { display: none; }
  .log-panel__type { flex: 0 1 84px; min-width: 40px; }
  .log-panel__row {
    height: auto !important;
    min-height: 28px !important;
    align-items: flex-start;
    padding-block: 4px;
  }
  .log-panel__msg {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .log-panel__dot { margin-top: 6px; }
  .run__td-out { min-width: 180px; }
}
</style>
