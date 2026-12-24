<script lang="ts">
/**
 * QueueDrawer.vue —— 运行栏（`.alpha-runbar`）正下方那一片任务队列浮层（N12：替代原左侧抽屉）
 *
 * 2026-10-18 从同名的 h() 那份逐格搬成 SFC：数据、判据、类名、行内样式与 DOM 层级一概没改，
 * 搬之前头上那枚免检牌子也跟着没了（不是换个地方挂 —— R11 现算少一枚）。
 * ⚠ 观感别记在这笔上：全仓没有一条 CSS 定义那组 `alpha-queue-drawer` 类名，这块浮层靠行内 style 撑着；
 * 补样式会改变看得见的形状，是另一张卡要裁的事。
 * 三条口径都写在判据里：① 只有「活动 / 失败」两档（N11 移掉「历史」，那份取数也不再要）；
 * ② 拿不到读数就不写那一格（`stats` 刻意不补 `completed`，写 0 就是替内核编数）；
 * ③ 关掉与卸载都要把定时器交回去，`open` 关了之后不再替上一轮续 poll。
 */
import { resolveConfig } from './core-connection-config.ts'
interface QueueTask {
  task_id?: string
  id?: string
  status?: string
  elapsed?: number
  _elapsed?: number
  log?: string
  error?: string
  dataset?: string
  alpha_data?: QueueAlphaData
  [k: string]: unknown
}
interface QueueAlphaData {
  current_index?: number
  done_count?: number
  total_count?: number
  submit_index?: number
  submit_count?: number
  submit_total?: number
  dataset?: string
  neutralization?: string
  pass_count?: number
  fail_count?: number
  error?: string
  elapsed?: number
}
interface QueueStats { running: number; pending: number; failed: number; completed?: number }
/** 后端那条队列每一项是 `[?, ?, info]` 三元组，信息在第三格 */
type RawItem = [unknown, unknown, QueueTask?]

/** 模块级：REST 一律绝对地址（脱离 dev proxy 时别打当前 host 报 ERR_CONNECTION_REFUSED）。
 *  放在 `<script>` 而不是 `<script setup>` 里，是为了跟搬之前那份逐字同档 —— 它是**导入时**取一次的常量。 */
const REST_BASE = resolveConfig().httpBase

// 状态配色统一（对齐设计稿 runbar-queue.html 那五档）；T03：token 面无逐字等值档，保留裸 hex（建议项）
const STATUS_COLORS: Record<string, string> = {
  running: '#5F56D2',
  pending: '#F19305',
  completed: '#4CA19B',
  failed: '#9D3636',
  paused: '#888888',
  stopped: '#888888',
}
const STATUS_LABELS: Record<string, string> = {
  running: '运行中',
  pending: '排队中',
  completed: '已完成',
  failed: '失败',
  paused: '已暂停',
  stopped: '已停止',
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return '00:00:00'
  let s = Math.floor(ms / 1000)
  const hh = Math.floor(s / 3600)
  s = s % 3600
  const mm = Math.floor(s / 60)
  s = s % 60
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':' + String(s).padStart(2, '0')
}

export default { name: 'QueueDrawer' }
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
/** 模板要用状态色：普通 <script> 块的顶层绑定不进渲染作用域，这里显式转出 */
const STATUS_COLORS_TPL = STATUS_COLORS
const props = defineProps<{ open: boolean; initialTab?: string }>()
const emit = defineEmits<{ (e: 'close'): void }>()

const activeTab = ref<string>(props.initialTab || 'active')
const tasks = ref<QueueTask[]>([])
const stats = ref<QueueStats>({ running: 0, pending: 0, completed: 0, failed: 0 })
const loading = ref(false)
/** E1: 日志展开状态（active 项「查看日志」toggle） */
const expandedLogs = ref<Record<string, boolean>>({})
/** N12: 抽屉根元素引用（用来判「点击在抽屉外」） */
const drawerRef = ref<HTMLElement | null>(null)
let pollTimer: ReturnType<typeof setTimeout> | null = null
let _fetching = false

const tabs = computed(() => [
  { key: 'active', label: '活动', count: stats.value.running + stats.value.pending },
  { key: 'failed', label: '失败', count: stats.value.failed },
])

/** 按当前 tab 过滤（N11: 仅 active/failed 两档，别的档位不再列） */
const filteredTasks = computed<QueueTask[]>(() => {
  if (activeTab.value === 'active') {
    return tasks.value.filter((x) => x.status === 'running' || x.status === 'pending' || x.status === 'paused')
  }
  if (activeTab.value === 'failed') return tasks.value.filter((x) => x.status === 'failed')
  return tasks.value
})

const emptyText = computed(() => (activeTab.value === 'active' ? '暂无活动任务' : '暂无失败任务'))

/** 卡片上那一组派生值（P0#5：失败任务双进度条 = 回测橙 + 提交红） */
function cardOf(task: QueueTask) {
  const ad = task.alpha_data || {}
  const status = task.status || 'pending'
  const color = STATUS_COLORS[status] || STATUS_COLORS.pending
  const label = STATUS_LABELS[status] || status
  const curIdx = ad.current_index !== undefined ? ad.current_index : ad.done_count || 0
  const totalCnt = ad.total_count || 0
  const elapsedMs = task._elapsed || 0
  const taskId = task.task_id || task.id || ''
  const ds = ad.dataset || task.dataset || ''
  const neu = ad.neutralization || ''
  const passCnt = ad.pass_count || 0
  const failCnt = ad.fail_count || 0
  const pct = totalCnt > 0 ? Math.min(100, Math.round((curIdx / totalCnt) * 100)) : 0
  const submitIdx = ad.submit_index !== undefined ? ad.submit_index : ad.submit_count || passCnt || 0
  const submitTotal = ad.submit_total !== undefined ? ad.submit_total : totalCnt
  const submitPct = submitTotal > 0 ? Math.min(100, Math.round((submitIdx / submitTotal) * 100)) : 0
  const isActive = status === 'running' || status === 'pending' || status === 'paused'
  return {
    status, color, label, curIdx, totalCnt, elapsedMs, taskId, ds, neu, passCnt, failCnt, pct, submitPct,
    isFailed: status === 'failed',
    isActive,
    showSingleBar: !(status === 'failed') && totalCnt > 0,
    logText: task.log || task.error || ad.error || '暂无日志',
  }
}

watch(() => props.initialTab, (v) => { if (v) activeTab.value = v })
watch(() => props.open, (isOpen) => {
  if (isOpen) { void fetchQueue().then(scheduleNextPoll) } else if (pollTimer) { clearTimeout(pollTimer); pollTimer = null }
})

async function fetchQueue(): Promise<void> {
  if (_fetching) return
  _fetching = true
  try {
    const resp = await fetch(`${REST_BASE}/api/queue`, { credentials: 'same-origin' })
    if (!resp.ok) return
    const data = (await resp.json()) as {
      queue_stats?: { running?: number; pending?: number; failed?: number }
      Running?: RawItem[]
      Pending?: RawItem[]
      Failed?: RawItem[]
    }
    const qs = data.queue_stats || {}
    stats.value = { running: qs.running || 0, pending: qs.pending || 0, failed: qs.failed || 0 }
    const merged: QueueTask[] = []
    // 运行中 + 排队中 = 活动
    for (const item of data.Running || []) {
      const info = item[2] || {}
      info.status = info.status || 'running'
      info._elapsed = (info.elapsed || 0) * 1000
      merged.push(info)
    }
    for (const item of data.Pending || []) {
      const info = item[2] || {}
      info.status = 'pending'
      info._elapsed = 0
      merged.push(info)
    }
    for (const item of data.Failed || []) {
      const info = item[2] || (item as unknown as QueueTask) || {}
      info.status = 'failed'
      info._elapsed = (info.elapsed || 0) * 1000
      merged.push(info)
    }
    tasks.value = merged
  } catch (e) {
    console.warn('[QueueDrawer] fetch error:', (e as Error).message)
  } finally {
    _fetching = false
  }
}

function scheduleNextPoll(): void {
  if (pollTimer) clearTimeout(pollTimer)
  // 活动页且无活跃任务 → 慢速 2000ms；有活跃任务 → 快速 500ms；失败页 → 2000ms
  const hasActive = stats.value.running > 0 || stats.value.pending > 0
  const interval = activeTab.value === 'active' && hasActive ? 500 : 2000
  pollTimer = setTimeout(() => {
    fetchQueue().then(scheduleNextPoll).catch(scheduleNextPoll)
  }, interval)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && props.open) {
    e.preventDefault()
    emit('close')
  }
}

/** N12: 点击抽屉外部时关闭（捕获阶段，避免被内部 stopPropagation 拦截） */
function onDocMousedown(e: MouseEvent): void {
  if (!props.open) return
  const el = drawerRef.value
  if (!el) return
  if (e.target instanceof Node && el.contains(e.target)) return
  // 点在 runbar 里（如「0个活动任务」那颗钮）→ 不关闭，让按钮自己的 toggle 生效
  if (e.target instanceof Element && e.target.closest && e.target.closest('.alpha-runbar')) return
  emit('close')
}

onMounted(() => {
  if (props.open) void fetchQueue().then(scheduleNextPoll)
  document.addEventListener('keydown', onKeydown)
  document.addEventListener('mousedown', onDocMousedown, true)
})

onBeforeUnmount(() => {
  if (pollTimer) clearTimeout(pollTimer)
  document.removeEventListener('keydown', onKeydown)
  document.removeEventListener('mousedown', onDocMousedown, true)
})

// E1 S2: 取消活动任务 → POST /api/queue/stop（乐观更新：先本地摘掉，后续轮询校正）
async function cancelTask(taskId: string): Promise<void> {
  if (!taskId) return
  try {
    await fetch(`${REST_BASE}/api/queue/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_id: taskId }),
    })
    tasks.value = tasks.value.filter((t) => (t.task_id || t.id) !== taskId)
  } catch (e) {
    console.warn('[QueueDrawer] cancel error:', (e as Error).message)
  }
}

// E1 S4: 重试失败任务 → POST /api/queue/deadletter/retry（成功才算转回排队，才从 failed 里摘）
async function retryTask(taskId: string): Promise<void> {
  if (!taskId) return
  try {
    const resp = await fetch(`${REST_BASE}/api/queue/deadletter/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task_id: taskId }),
    })
    const data = (await resp.json()) as { success?: boolean }
    if (data && data.success) tasks.value = tasks.value.filter((t) => (t.task_id || t.id) !== taskId)
  } catch (e) {
    console.warn('[QueueDrawer] retry error:', (e as Error).message)
  }
}

// E1 S4: 清除失败任务 → DELETE /api/queue/{task_id}
async function clearTask(taskId: string): Promise<void> {
  if (!taskId) return
  try {
    await fetch(`${REST_BASE}/api/queue/` + encodeURIComponent(taskId), { method: 'DELETE' })
    tasks.value = tasks.value.filter((t) => (t.task_id || t.id) !== taskId)
  } catch (e) {
    console.warn('[QueueDrawer] clear error:', (e as Error).message)
  }
}

/** E1 S2: 切换日志展开（整块换新对象，与搬之前那一格同一条写法） */
function toggleLog(taskId: string): void {
  expandedLogs.value = { ...expandedLogs.value, [taskId]: !expandedLogs.value[taskId] }
}
</script>

<template>
  <div
    v-if="open"
    ref="drawerRef"
    class="alpha-queue-drawer alpha-queue-drawer--open"
    role="dialog"
    aria-modal="false"
    data-testid="queue-drawer"
  >
    <div class="alpha-queue-drawer__header">
      <div class="alpha-queue-drawer__tabs">
        <button
          v-for="tb in tabs"
          :key="tb.key"
          :data-tab="tb.key"
          data-testid="queue-drawer-tab"
          class="alpha-queue-tab alpha-queue-drawer__tab"
          :class="{ active: activeTab === tb.key, 'alpha-queue-drawer__tab--active': activeTab === tb.key }"
          @click="activeTab = tb.key"
        >
          <span>{{ tb.label }}</span>
          <span class="alpha-queue-drawer__tab-count">{{ String(tb.count) }}</span>
        </button>
      </div>
      <button class="alpha-queue-drawer__close" title="关闭 (Esc)" data-testid="queue-drawer-close" @click="emit('close')">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      </button>
    </div>

    <div v-if="loading && !filteredTasks.length" class="alpha-queue-drawer__empty" data-testid="queue-drawer-loading">
      <div class="alpha-queue-drawer__spinner" />
      <span>加载中...</span>
    </div>
    <div v-else-if="!filteredTasks.length" class="alpha-queue-drawer__empty" data-testid="queue-drawer-empty">
      <div class="alpha-queue-drawer__empty-icon">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
        </svg>
      </div>
      <span>{{ emptyText }}</span>
    </div>
    <div v-else class="alpha-queue-drawer__list" data-testid="queue-drawer-list">
      <div
        v-for="(task, idx) in filteredTasks"
        :key="cardOf(task).taskId || idx"
        class="alpha-queue-drawer__card"
        :class="{ 'alpha-queue-drawer__card--failed': cardOf(task).isFailed }"
        data-testid="queue-drawer-item"
        :data-task-id="cardOf(task).taskId"
        :data-status="cardOf(task).status"
      >
        <div class="alpha-queue-drawer__card-header">
          <span class="alpha-queue-drawer__card-status-dot" :style="{ background: cardOf(task).color }" />
          <span class="alpha-queue-drawer__card-id">Task-{{ cardOf(task).taskId ? cardOf(task).taskId.slice(-8) : '--------' }}</span>
          <span
            data-testid="queue-drawer-item-status"
            class="alpha-queue-drawer__card-badge"
            :style="{ background: cardOf(task).color + '22', color: cardOf(task).color, borderColor: cardOf(task).color + '55' }"
          >{{ cardOf(task).label }}</span>
        </div>

        <div v-if="cardOf(task).isFailed" class="alpha-queue-dual">
          <div class="alpha-queue-dual__bar">
            <div class="alpha-queue-dual__track">
              <div class="alpha-queue-dual__fill alpha-queue-dual__fill--orange" :style="{ width: cardOf(task).pct + '%' }" />
            </div>
            <span class="alpha-queue-dual__label">回测 {{ cardOf(task).pct }}%</span>
          </div>
          <div class="alpha-queue-dual__bar">
            <div class="alpha-queue-dual__track">
              <div class="alpha-queue-dual__fill alpha-queue-dual__fill--red" :style="{ width: cardOf(task).submitPct + '%' }" />
            </div>
            <span class="alpha-queue-dual__label">提交 {{ cardOf(task).submitPct }}%</span>
          </div>
        </div>
        <div v-else-if="cardOf(task).totalCnt > 0" class="alpha-queue-progress alpha-queue-drawer__progress">
          <div class="alpha-queue-progress-bar alpha-queue-drawer__progress-bar" :style="{ width: cardOf(task).pct + '%' }" />
        </div>

        <div class="alpha-queue-drawer__card-info">
          <div class="alpha-queue-drawer__card-row">
            <span class="alpha-queue-drawer__card-label">数据集</span>
            <span class="alpha-queue-drawer__card-value">{{ cardOf(task).ds || '--' }}</span>
          </div>
          <div v-if="cardOf(task).neu" class="alpha-queue-drawer__card-row">
            <span class="alpha-queue-drawer__card-label">中性化</span>
            <span class="alpha-queue-drawer__card-value">{{ cardOf(task).neu }}</span>
          </div>
          <div class="alpha-queue-drawer__card-row">
            <span class="alpha-queue-drawer__card-label">进度</span>
            <span class="alpha-queue-drawer__card-value alpha-queue-drawer__card-mono">{{ cardOf(task).totalCnt > 0 ? cardOf(task).curIdx + ' / ' + cardOf(task).totalCnt : '--' }}</span>
            <span class="alpha-queue-drawer__card-label" style="margin-left:16px">耗时</span>
            <span class="alpha-queue-drawer__card-value alpha-queue-drawer__card-mono">{{ formatDuration(cardOf(task).elapsedMs) }}</span>
          </div>
          <div v-if="cardOf(task).passCnt > 0 || cardOf(task).failCnt > 0" class="alpha-queue-drawer__card-row">
            <span class="alpha-queue-drawer__card-label">达标/未达</span>
            <span :style="{ color: STATUS_COLORS_TPL.completed, fontWeight: 600 }">{{ String(cardOf(task).passCnt).padStart(3, '0') }}</span>
            <span :style="{ color: STATUS_COLORS_TPL.paused }">/</span>
            <span :style="{ color: STATUS_COLORS_TPL.failed, fontWeight: 600 }">{{ String(cardOf(task).failCnt).padStart(3, '0') }}</span>
          </div>
        </div>

        <div v-if="cardOf(task).isActive || cardOf(task).isFailed" class="alpha-queue-drawer__card-actions">
          <template v-if="cardOf(task).isActive">
            <button class="alpha-queue-action alpha-queue-action--cancel" title="取消该任务" data-testid="queue-drawer-item-cancel" @click="cancelTask(cardOf(task).taskId)">取消</button>
            <button class="alpha-queue-action" title="查看运行日志" data-testid="queue-drawer-item-log-toggle" @click="toggleLog(cardOf(task).taskId)">{{ expandedLogs[cardOf(task).taskId] ? '收起日志' : '查看日志' }}</button>
          </template>
          <template v-else>
            <button class="alpha-queue-action alpha-queue-action--primary" title="重试该失败任务 (转回排队)" data-testid="queue-drawer-item-retry" @click="retryTask(cardOf(task).taskId)">重试</button>
            <button class="alpha-queue-action alpha-queue-action--cancel" title="从列表清除该任务" data-testid="queue-drawer-item-clear" @click="clearTask(cardOf(task).taskId)">清除</button>
          </template>
        </div>

        <div v-if="expandedLogs[cardOf(task).taskId]" class="alpha-queue-drawer__card-log" data-testid="queue-drawer-item-log">
          <div class="alpha-queue-drawer__card-log-title">运行日志</div>
          <pre class="alpha-queue-drawer__card-log-body">{{ cardOf(task).logText }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>
