<!--
  WorkflowStartList.vue — W1-③ 首启工作流列表
  ============================================================================
  首屏（空白画布）直接列出磁盘上的工作流 + 各自依赖预检状态，
  不让人先去左栏「工作流库」翻一遍。点一条 = 走既有 openaziya:open-workflow 事件桥，
  与工作流库面板点开是**同一条路**，不另做打开实现。
  ============================================================================
-->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { buildConnectionConfig } from './core-connection-config.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
// 复验 2026-11-08：断线判据/文案与运行态横幅共用同一套（不许各写一份、改一处漏一处）
import { backendAddress, backendOfflineSentence, describeBackendError } from './sys-backend-offline.ts'
interface WorkflowIndexItem {
  page: string
  name: string
  nodeCount: number
  /** 盘上 mtime（ms）；接口按它倒序，去重时保留最新那份 */
  modified?: number
}

interface CapabilityItem {
  page?: unknown
  ready?: unknown
  blockedBy?: unknown
  missingExecutors?: unknown
}

type StartStatus = 'ready' | 'blocked' | 'unknown'

interface StartItem extends WorkflowIndexItem {
  status: StartStatus
  blockedBy: string[]
  missingExecutors: string[]
}

const props = defineProps<{ activePage?: string }>()

const items = ref<StartItem[]>([])
const loading = ref(false)
const error = ref('')
const errorRaw = ref('')
const errorOffline = ref(false)
const capError = ref('')
const capErrorRaw = ref('')
const capErrorOffline = ref(false)
const dismissed = ref(false)
const backendAddr = backendAddress()

function stringsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []
}

async function load() {
  loading.value = true
  error.value = ''
  errorRaw.value = ''
  errorOffline.value = false
  capError.value = ''
  capErrorRaw.value = ''
  capErrorOffline.value = false
  try {
    const cfg = buildConnectionConfig()
    const index = (await restFetch(cfg, '/api/workflows/index', { timeout: 6000 })) as {
      workflows?: Array<Record<string, unknown>>
    }
    const docs = (Array.isArray(index?.workflows) ? index.workflows : [])
      .map((w) => ({
        page: String(w?.page || ''),
        name: String(w?.name || w?.page || ''),
        nodeCount: Number(w?.nodeCount || 0),
        modified: Number(w?.modified || 0),
      }))
      .filter((w) => w.page && w.nodeCount > 0) // 空白 tab 的临时页不占首屏；出厂件的 page 也可能是 wf- 前缀，不能按前缀筛
    /**
     * F-10：清单把同一个工作流列了两遍（实测 48 条 / 真实 24 个）。
     * 盘上同一页可能同时存在旧名与新名两个文档（`page` 相同、`name` 不同），
     * 而「打开一条工作流」的 key 就是 page —— 同名重复行只会让首屏翻倍，不是两份可用文件。
     * 按 page 去重，保留接口先给的那条（接口按 mtime 倒序 = 最新）；page 为空的极端情况按名+节点数兜底。
     */
    const seenPages = new Set<string>()
    const uniqueDocs = docs.filter((w) => {
      const key = w.page || `name:${w.name}#${w.nodeCount}`
      if (seenPages.has(key)) return false
      seenPages.add(key)
      return true
    })
    let caps: CapabilityItem[] = []
    try {
      const payload = (await restFetch(cfg, '/api/run/capabilities', { timeout: 9000 })) as {
        workflows?: CapabilityItem[]
      }
      caps = Array.isArray(payload?.workflows) ? payload.workflows : []
    } catch (e) {
      const copy = describeBackendError(e, backendAddr)
      capError.value = copy.text
      capErrorRaw.value = copy.raw
      capErrorOffline.value = copy.offline
    }
    items.value = uniqueDocs.map((w) => {
      const cap = caps.find((c) => String(c?.page || '') === w.page)
      const ready = typeof cap?.ready === 'boolean' ? cap.ready : null
      return {
        ...w,
        status: ready === true ? 'ready' : ready === false ? 'blocked' : 'unknown',
        blockedBy: stringsOf(cap?.blockedBy),
        missingExecutors: stringsOf(cap?.missingExecutors),
      } as StartItem
    })
  } catch (e) {
    const copy = describeBackendError(e, backendAddr)
    error.value = copy.text
    errorRaw.value = copy.raw
    errorOffline.value = copy.offline
  } finally {
    loading.value = false
  }
}

function open(item: StartItem) {
  try {
    window.dispatchEvent(new CustomEvent('openaziya:open-workflow', {
      detail: { type: item.page, name: item.name },
    }))
    dismissed.value = true
  } catch { /* 事件桥不在 = 页面没装 App，列表点不开就保持原样，不假装已打开 */ }
}

function badgeText(item: StartItem): string {
  if (item.status === 'ready') return '可直接跑'
  if (item.status === 'blocked') return '缺依赖'
  return '未预检'
}

function reasonText(item: StartItem): string {
  if (item.status !== 'blocked' || item.blockedBy.length === 0) return ''
  const head = item.blockedBy.slice(0, 2).join('；')
  return item.blockedBy.length > 2 ? `${head}；等 ${item.blockedBy.length} 项` : head
}

/**
 * 复验 2026-11-07：列表里出现两条「千问2.1 扩展流」。
 * 去重规则是**按 page**（同一页改了名只会剩一条，取 mtime 最新的那份）；
 * 同名但 page 不同的两条是**两份真实存在的文件**，不能按名字合并 —— 这里把来源页标出来。
 */
const dupNames = computed(() => {
  const counts = new Map<string, number>()
  for (const it of items.value) counts.set(it.name, (counts.get(it.name) || 0) + 1)
  const out = new Set<string>()
  for (const [name, n] of counts) if (n > 1) out.add(name)
  return out
})

onMounted(() => {
  void load()
  window.addEventListener('alpha-workflow-saved', load)
  window.addEventListener('openaziya:workflow-deleted', load)
})
onUnmounted(() => {
  window.removeEventListener('alpha-workflow-saved', load)
  window.removeEventListener('openaziya:workflow-deleted', load)
})
</script>

<template>
  <div v-if="!dismissed" class="w1-start" data-testid="workflow-start-list" @mousedown.stop @wheel.stop>
    <section class="w1-start__card" role="region" aria-label="工作流列表" data-testid="workflow-start-card">
      <header class="w1-start__head">
        <div class="w1-start__heading">
          <h2 class="w1-start__title">工作流</h2>
          <p class="w1-start__sub">
            点一条载入画布；同一 page 只算一条（改名的新旧文档会合并，同名不同页的两份会标出来源）——
            <span class="w1-start__legend w1-start__legend--ready">可直接跑</span>
            <span class="w1-start__legend w1-start__legend--blocked">缺依赖</span>
            <span class="w1-start__legend">未预检</span>
          </p>
        </div>
        <div class="w1-start__actions">
          <span class="w1-start__count" data-testid="workflow-start-count" title="去重后的工作流个数（同一 page 只算一条）">{{ items.length }} 个</span>
          <button type="button" class="w1-start__btn" data-testid="workflow-start-reload" :disabled="loading" @click="load">
            {{ loading ? '读取中…' : '刷新' }}
          </button>
          <button type="button" class="w1-start__btn" title="收起列表，从空白画布开始" data-testid="workflow-start-dismiss" @click="dismissed = true">
            关闭
          </button>
        </div>
      </header>

      <p v-if="error" class="w1-start__msg w1-start__msg--bad" data-testid="workflow-start-message" :title="errorRaw || undefined">
        <template v-if="errorOffline">
          <b>{{ backendOfflineSentence('workflow-list', backendAddr) }}</b>
          <button type="button" class="w1-start__inline-retry" data-testid="workflow-start-retry" :disabled="loading" @click="load">重试</button>
        </template>
        <template v-else>工作流清单读取失败：{{ error }}</template>
      </p>
      <p v-else-if="loading && items.length === 0" class="w1-start__msg" data-testid="workflow-start-message">正在读取工作流清单…</p>
      <p v-else-if="items.length === 0" class="w1-start__msg" data-testid="workflow-start-message">
        盘上还没有工作流。可以先往画布拖节点，或从左侧「工作流库」新建/导入。
      </p>
      <p v-else-if="capError" class="w1-start__msg" data-testid="workflow-start-message" :title="capErrorRaw || undefined">
        <template v-if="capErrorOffline">
          <b>{{ backendOfflineSentence('workflow-caps', backendAddr) }}</b>
          <button type="button" class="w1-start__inline-retry" data-testid="workflow-start-retry" :disabled="loading" @click="load">重试</button>
        </template>
        <template v-else>依赖预检没读到（{{ capError }}），下面每条都标「未预检」，不代表它们能跑。</template>
      </p>

      <ul v-if="items.length > 0" class="w1-start__list" data-testid="workflow-start-items">
        <!-- F-10：抓手放在**按钮**上，一行只命中一个元素。
             旧写法 li 带 `workflow-start-item`、内层 button 又带 `.w1-start__row`，
             取证脚本同时匹配两个选择器 ⇒ 24 个工作流被数成 48 条（界面其实没有重复）。
             现在两个选择器落在同一个按钮上，querySelectorAll 只算一次。 -->
        <li v-for="item in items" :key="item.page">
          <button
            type="button"
            class="w1-start__row"
            :class="{ 'w1-start__row--active': item.page === props.activePage }"
            data-testid="workflow-start-item"
            :data-page="item.page"
            @click="open(item)"
          >
            <span class="w1-start__name" data-testid="workflow-start-name">{{ item.name }}</span>
            <span class="w1-start__nodes" data-testid="workflow-start-nodes">{{ item.nodeCount }} 节点</span>
            <span class="w1-start__badge" data-testid="workflow-start-badge" :class="'w1-start__badge--' + item.status">{{ badgeText(item) }}</span>
            <span
              v-if="dupNames.has(item.name)"
              class="w1-start__page"
              data-testid="workflow-start-page"
              :title="`同名不同页：来源页 ${item.page}（打开/保存都以 page 为准）`"
            >来源页 {{ item.page }}</span>
            <span
              v-if="reasonText(item)"
              class="w1-start__why"
              data-testid="workflow-start-why"
              :title="item.blockedBy.join('\n')"
            >{{ reasonText(item) }}</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.w1-start {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 5vh 20px 24px;
  pointer-events: none;
}
.w1-start__card {
  pointer-events: auto;
  width: min(760px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--an-radius-lg);
  box-shadow: 0 12px 36px rgba(0, 0, 0, .22);
  padding: 14px 14px 10px;
  overflow: hidden;
}
.w1-start__head { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 12px; }
.w1-start__heading { flex: 1 1 auto; min-width: 0; }
.w1-start__title { margin: 0; font-size: var(--an-text-lg); font-weight: 600; }
.w1-start__sub { margin: 3px 0 0; font-size: var(--an-text-sm); color: var(--an-muted-foreground); line-height: 1.6; }
.w1-start__legend { margin-left: 6px; padding: 0 5px; border-radius: var(--an-radius-sm); }
/* #3f9e6a/#c26a5a 无等值 token（--an-success/--an-error 均不等值），T03 保留 */
.w1-start__legend--ready { color: #3f9e6a; background: color-mix(in srgb, #3f9e6a 14%, transparent); }
.w1-start__legend--blocked { color: #c26a5a; background: color-mix(in srgb, #c26a5a 14%, transparent); }
.w1-start__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; flex: 0 0 auto; }
.w1-start__count { font-size: var(--an-text-sm); color: var(--an-muted-foreground); }
.w1-start__btn {
  appearance: none;
  border: 1px solid var(--border);
  background: transparent;
  color: inherit;
  border-radius: var(--an-radius-m);
  padding: 3px 9px;
  font-size: var(--an-text-sm);
  cursor: pointer;
}
.w1-start__btn:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.w1-start__btn:disabled { opacity: .55; cursor: default; }
.w1-start__msg { margin: 10px 0 4px; font-size: var(--an-text-sm); color: var(--an-muted-foreground); }
.w1-start__msg--bad { color: var(--destructive-background); }
.w1-start__inline-retry {
  appearance: none;
  margin-left: 6px;
  padding: 1px 8px;
  border: 1px solid currentColor;
  border-radius: var(--an-radius-ms);
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.w1-start__inline-retry:disabled { opacity: .55; cursor: default; }
.w1-start__list {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.w1-start__row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas:
    'name nodes badge'
    'page page page'
    'why why why';
  align-items: center;
  gap: 2px 8px;
  padding: 7px 8px;
  border: 1px solid transparent;
  border-radius: var(--an-radius-md);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  font: inherit;
}
.w1-start__row:hover { background: color-mix(in srgb, currentColor 6%, transparent); border-color: var(--border); }
.w1-start__row--active { border-color: color-mix(in srgb, var(--an-accent) 55%, transparent); }
.w1-start__name { grid-area: name; font-size: var(--an-text-lg); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 同名不同页：把 page 露出来（用户靠它区分两条「千问2.1 扩展流」） */
.w1-start__page { grid-area: page; font-size: var(--an-text-xs); color: var(--an-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.w1-start__nodes { grid-area: nodes; font-size: var(--an-text-xs); color: var(--an-muted-foreground); }
.w1-start__badge {
  grid-area: badge;
  padding: 1px 7px;
  border-radius: var(--an-radius-pill);
  font-size: var(--an-text-xs);
  color: var(--an-muted-foreground);
  border: 1px solid var(--border);
}
.w1-start__badge--ready { color: #3f9e6a; border-color: color-mix(in srgb, #3f9e6a 40%, transparent); }
.w1-start__badge--blocked { color: #c26a5a; border-color: color-mix(in srgb, #c26a5a 40%, transparent); }
.w1-start__why {
  grid-area: why;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: var(--an-text-xs);
  line-height: 1.45;
  color: #c26a5a;
  overflow: hidden;
  white-space: normal;
}
</style>
