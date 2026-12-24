<!--
  GenesPanel.vue — 经验基因库共享展示组件（ui-80 · MS-4 B2）
  ============================================================================
  零 IO 纯 props：数据由宿主 fetchGenes() 喂入（chat-dialog Board 第三 tab /
  群聊右栏基因库两宿主共用，防双实现）。
  三态：loading 读取中 / source:'missing' 诚实降级 / 空库 / 有数据列表。
  只读红线：UI 不提供任何编辑/删除入口（写唯一入口 = taskctl --learn，
  append-only 不因 UI 破例）；「注入」仅 emit apply(Gene)，落地方式由宿主决定。
  （2026-09-27）：「验证」是唯一新增的写动作 —— 它不改基因内容，只走验证链
  实测后回写命中计数与实证（recordGeneHit），红线语义不变（编辑仍无入口）。
  （2026-09-29）：「候选基因（待验证）」分区接通自进化环 —— 「提炼」把经验归组成候选
  （不碰基因库）；「采纳」是第二个写动作，落该助手私有基因库
  （候选 id 即基因 id，重复采纳幂等）。编辑/删除仍无入口。
  ui-65（2026-09-29）：入池的两类经验门槛不同 —— **教训**要同类满 MIN_EVIDENCE_LESSON 次
  （一次踩坑多半偶发），**示范**（verdict=completed 且带做法）满 MIN_EVIDENCE_RECIPE 次即可：
  用户要的是「外部 agent 教一遍，助手自己照做」，等第二次同路子才提就永远差一遍。
  两个数字都从 experience-core import，不在这里抄第二份（抄了就会和内核说的不一样）。
  （2026-09-29）：EMA 计量与进化胶囊两个**只读**读数 —— 基因行的 goal/tokens EMA
  （折叠自 gene-stats 样本；基线桶=留出组）与「进化胶囊（采纳凭证）」分区（trigger/gene/
  策略原文 + sha256 指纹）；「追认」在候选行只读呈现（revision/lastEvidenceAt）。
  （2026-09-29）：循环状态机读数行（只读：启用态/间隔与退避/上轮产出/累计四计数）
  + 唯一新增写动作 = enabled 开关（emit toggle-evolution，落地由宿主调 config 接口）；
  胶囊行加「被复用 N 次」（routing 计量，无则「未复用」）。
  （2026-10-26）：「进化事件」分区（只读折叠）—— consolidate/adopt/routed 三类事件流
  （B-5 feedback_envelope），宿主 fetchEvolutionEvents() 喂入；不喂则整块不渲染（不出现假空态）。
-->
<script setup lang="ts">
import { computed, ref } from 'vue'
// C4：面板壳共享件（标题 / 动作钮 / 空态 / 间距 / 圆角）
import { PanelFrameActionButton, PanelFrameEmpty, PanelFrameTitle, panelFrameStyle } from './ui-panel-frame.ts'
import type { Gene, GeneSourceState } from '../node-packages/experience/core/experience-genes.ts'
import { verifyGeneViaChain, recordGeneHit } from '../node-packages/experience/core/experience-genes.ts'
import type { GeneCandidate, GeneStat, Capsule, EvolutionEvent, EvolutionStateWithHygiene } from '../node-packages/experience/core/experience.ts'
// D3=A：滞老读数形状（host snapshot 回带；只读）
import type { HygieneReport, StalenessEntry } from '../node-packages/experience/core/core-staleness-core.ts'
// D6=A：空转告警轮数阈值（与 server 端同一常量，防两处各抄一份）
import { NOOP_ALERT_CYCLES } from '../node-packages/experience/core/core-staleness-core.ts'
// 失败类型/来源的中文标签与提炼规则同源（一处一义：映射表只在 experience-core）
import { kindLabel, originLabel, MIN_EVIDENCE_LESSON, MIN_EVIDENCE_RECIPE } from '../node-packages/experience/core/experience-core.ts'
const props = withDefaults(defineProps<{
  genes: Gene[]
  loading?: boolean
  /** 'missing' = 真没有这份库；'unreadable' = 库在但读不出来（原因见 sourceError）。
   *  两档合并成一档就是「把取不到说成没有」—— 这两件事的下一步动作相反（/ ）。 */
  source?: GeneSourceState
  /** unreadable 时后端给的系统原因原文 */
  sourceError?: string
  hint?: string
  compact?: boolean
  /**
   * 会话绑定的助手 id —— 「本助手」来源的基因（origin='agent'，住在
   * .aziya/agents/<id>/experience/genes.jsonl）验证回写要落到它的私有库；
   * 缺省空串 = 只可能回写全局库（群聊右栏等无绑定场景，与旧行为一致）。
   */
  agentId?: string
  /**
   * 候选基因（自进化环的提炼产出，宿主 fetchGeneCandidates() 喂入）。
   * 默认空数组 = 该宿主未接候选（分区整块不渲染，不出现假空态）。
   */
  candidates?: GeneCandidate[]
  candidatesLoading?: boolean
  /** 「提炼」进行中（宿主控，防连点） */
  consolidating?: boolean
  /**
   * EMA 计量现状（宿主 fetchGeneStats() 喂入；折叠行 —— 与 EvoX gene_stats 同形状）。
   * 有 gene_id 的行按基因显示 goal/tokens 读数；无 gene_id 的是基线桶（留出组），只进读数行。
   */
  stats?: GeneStat[]
  /** 进化胶囊（采纳凭证包；新→旧，宿主 fetchCapsules() 喂入） */
  capsules?: Capsule[]
  capsulesLoading?: boolean
  /**
   * 循环状态机现状（宿主 fetchEvolutionState() 喂入）。
   * null = 该宿主未接循环读数（整行不渲染，不出现假空态）；唯一写动作 = enabled 开关。
   */
  /** D3=A 起：host snapshot() 回带滞老读数（lastHygiene，只读、可空） */
  evolution?: EvolutionStateWithHygiene | null
  /**
   * 进化事件流（宿主 fetchEvolutionEvents() 喂入，新→旧）。
   * 默认空数组 = 该宿主未接事件读数（分区整块不渲染，不出现假空态）。
   */
  evolutionEvents?: EvolutionEvent[]
  evolutionEventsLoading?: boolean
}>(), {
  loading: false,
  source: 'ok',
  hint: '',
  compact: false,
  agentId: '',
  candidates: () => [],
  candidatesLoading: false,
  consolidating: false,
  stats: () => [],
  capsules: () => [],
  capsulesLoading: false,
  evolution: null,
  evolutionEvents: () => [],
  evolutionEventsLoading: false,
})

const emit = defineEmits<{
  (e: 'apply', gene: Gene): void
  (e: 'verified', gene: Gene): void
  /** ：采纳候选（宿主负责 POST /api/genes/candidates/adopt 并刷新基因库） */
  (e: 'adopt', candidate: GeneCandidate): void
  /** ：手动提炼（宿主负责 POST /api/experience/consolidate 并刷新候选） */
  (e: 'consolidate'): void
  /** ：复用胶囊（routing 复用的手动入口 —— 宿主把这枚胶囊的做法引用到输入栏） */
  (e: 'applyCapsule', capsule: Capsule): void
  /** ：切换自进化循环启用态（宿主负责 POST /api/evolution/config 并取回新状态） */
  (e: 'toggle-evolution', enabled: boolean): void
}>()

/* ─── ：候选基因分区（默认折叠 —— 采纳会写库，防误点；提炼按钮常显） ─── */
const candOpen = ref(false)
/** 采纳态判定：候选 id 与基因 id 同源（采纳即同 id 落库），库里出现同 id 即「已采纳」 */
const adoptedIds = computed(() => new Set(props.genes.map((g) => String(g.id || ''))))
function isAdopted(c: GeneCandidate): boolean {
  return adoptedIds.value.has(String(c.id || ''))
}
/** 采纳落点说法（一处生成，按钮与「已采纳」两个提示共用）：有归属 → 私有库；无归属 → 全局库 */
function adoptTargetLabel(c: GeneCandidate): string {
  return c.agentId ? `该助手（${c.agentId}）的私有基因库` : '全局基因库'
}

/* ─── ：EMA 计量与胶囊（折叠读数；数据由宿主喂入，本组件零 IO） ─── */
const capsOpen = ref(false)
/** 基因 id → 计量现状（只取 gene 桶；基线桶在读数行单独计数） */
const statsByGene = computed(() => {
  const m = new Map<string, GeneStat>()
  for (const s of props.stats) if (s && s.gene_id) m.set(String(s.gene_id), s)
  return m
})
const baselineCount = computed(() => props.stats.filter((s) => s && !s.gene_id).length)
function emaOf(geneId: string): GeneStat | undefined {
  return statsByGene.value.get(String(geneId))
}
/** goal 与样本数一行（tokens 进 title —— 面板窄，成本是 hover 级信息） */
function fmtEmaPair(goalEma: number, runCount: number): string {
  return `goal ${(Number(goalEma) || 0).toFixed(2)} · ${Number(runCount) || 0} 次`
}
function fmtEma(s: GeneStat | undefined): string {
  return s ? fmtEmaPair(s.goal_ema, s.run_count) : ''
}
function emaTitle(s: GeneStat | undefined): string {
  if (!s) return ''
  return `EMA 计量（α=0.3）：goal_ema ${s.goal_ema.toFixed(3)} · tokens_ema ${Math.round(s.tokens_ema)} · 样本 ${s.run_count} 条${s.holdout ? ' · 留出组' : ''}`
}
/** 胶囊行：日期到分钟（秒是噪声） */
function fmtCapsuleAt(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s || ''))
  return m ? `${m[2]}-${m[3]} ${m[4]}:${m[5]}` : ''
}
function capsuleTail(id: string): string {
  const s = String(id || '')
  return s.length > 12 ? s.slice(-12) : s
}

/* ─── ：循环状态机读数（只读行；唯一写动作 = 启用开关，emit 给宿主落地） ─── */
/** 间隔读数：整时 → Nh；整分 → Nm；其余 → Ns（与配置口径同源，不四舍五入骗人） */
function fmtInterval(ms: number): string {
  const v = Math.max(0, Number(ms) || 0)
  if (v >= 3_600_000 && v % 3_600_000 === 0) return `${v / 3_600_000}h`
  if (v >= 60_000 && v % 60_000 === 0) return `${v / 60_000}m`
  return `${Math.round(v / 1000)}s`
}
/** 上轮时刻只给到分钟（与 fmtCapsuleAt 同口径，秒是噪声） */
function fmtClock(s: string | null): string {
  const m = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/.exec(String(s || ''))
  return m ? `${m[1]}:${m[2]}` : ''
}
/** 读数行：循环 已启用 · 每 10m（空转 3 ⇒ 现 1h）· 上轮 HH:mm 产出 N · 累计 发现 a / 追认 b / 采纳 c / 复用 r */
const evoLine = computed(() => {
  const e = props.evolution
  if (!e) return ''
  const backoff =
    e.dynamicInterval && e.consecutiveEmptyCycles > 0 ? `（空转 ${e.consecutiveEmptyCycles} ⇒ 现 ${fmtInterval(e.effectiveIntervalMs)}）` : ''
  const last = e.lastRunAt ? `上轮 ${fmtClock(e.lastRunAt)} 产出 ${e.lastResult ? e.lastResult.produced : 0}` : '尚未运行'
  const c = e.counters
  return [
    `循环 ${e.enabled ? '已启用' : '已停用'} · 每 ${fmtInterval(e.intervalMs)}${backoff}`,
    ` · ${last} · 累计 发现 ${c.discovered} / 追认 ${c.revised}`,
    ` / 采纳 ${c.adopted} / 复用 ${c.routed}`,
  ].join('')
})

/* ─── ：进化事件分区（折叠读数；数据由宿主喂入，本组件零 IO） ─── */
const evOpen = ref(false)
/** 类型中文标签（与写点 intent 措辞同族；一处一义不另建表 —— 非法类型原样展示，折叠时看得见） */
function evTypeLabel(t: string): string {
  return t === 'consolidate' ? '提炼' : t === 'adopt' ? '采纳' : t === 'routed' ? '复用' : t
}
/** 事件行：genes_used 尾部展示（面板窄；全量在 title） */
function evGenes(e: EvolutionEvent): string {
  const ids = Array.isArray(e.genes_used) ? e.genes_used.map(String).filter(Boolean) : []
  if (!ids.length) return ''
  return ids.map((id) => (id.length > 12 ? id.slice(-12) : id)).join(' / ')
}

/* ─── D3=A：滞老扫描（待复核）分区 —— 只读；host snapshot 回带 lastHygiene 才渲染 ─── */
const hygOpen = ref(false)
/** 滞老明细（host 每轮 scan 一次缓存；只读、不碰 append-only 资产） */
const hygiene = computed<HygieneReport | null>(() => props.evolution?.lastHygiene ?? null)
/** 需复核的项数（stale 才进；0 = 无待复核项，整块不渲染） */
const staleCount = computed(() => hygiene.value?.stale.total ?? 0)
const hygieneStaleItems = computed<StalenessEntry[]>(() => hygiene.value?.staleItems ?? [])
/** 读数一行：扫 N / 滞老 K / 无数据 U / 失败 F / 归档 0 —— 与 server 端 intent 同源措辞 */
const hygieneSummary = computed(() => {
  const h = hygiene.value
  if (!h) return ''
  return [
    `扫 ${h.scanned.total} · 滞老 ${h.stale.total}`,
    ` · 无数据 ${h.noTimestamp} · 失败 ${h.failed}`,
    ' · 归档 0 · 只标记不代判删除',
  ].join('')
})
/** 滞老项的类别中文（kind → 中文） */
function staleKindLabel(kind: string): string {
  return kind === 'candidate' ? '候选' : kind === 'gene' ? '基因' : kind === 'capsule' ? '胶囊' : kind
}
/* D6=A：连续空转告警 —— 只挂 UI（日志/server 端已记）；阈值与 server 同一常量 */
const noopAlert = computed(() => {
  const e = props.evolution
  return !!e && e.consecutiveEmptyCycles >= NOOP_ALERT_CYCLES
})

// ─── : 基因 × 验证链接通 —— 每条基因一键跑 wf-verify-chain 实测，通过回写 hits/evidence ───
const verifying = ref<Record<string, boolean>>({})
const verifyResult = ref<Record<string, { verdict: string; detail: string; error?: string }>>({})

async function runVerify(g: Gene) {
  if (verifying.value[g.id]) return
  verifying.value = { ...verifying.value, [g.id]: true }
  try {
    const r = await verifyGeneViaChain(g)
    verifyResult.value = { ...verifyResult.value, [g.id]: { verdict: r.verdict, detail: r.detail, error: r.error } }
    if (r.ok) {
      // V-2：evidence 里带验证语义两态 —— behavioral（绑定用例真跑）vs existence（在库检查）
      const modeTag = r.mode === 'behavioral' ? `behavioral:case ${r.caseId || '?'}` : 'existence'
      const agent = g.origin === 'agent' ? String(props.agentId || '') : ''
      const hit = await recordGeneHit(g.id, `GENES 页面验证链实测（${modeTag}）`, undefined, agent ? { agent } : undefined)
      if (!hit.ok) verifyResult.value = { ...verifyResult.value, [g.id]: { verdict: r.verdict, detail: `${r.detail}（回写失败：${hit.error || '未知'}）` } }
      emit('verified', g)
    }
  } catch (e) {
    verifyResult.value = { ...verifyResult.value, [g.id]: { verdict: '', detail: '', error: e instanceof Error ? e.message : String(e) } }
  } finally {
    verifying.value = { ...verifying.value, [g.id]: false }
  }
}

/** V-5 已实证 desc → confidence desc → hits desc → id asc（与 gene-retrieval 排序口径一致，结果可复现） */
const sorted = computed(() =>
  [...props.genes].sort(
    (a, b) =>
      (b.verifiedAt ? 1 : 0) - (a.verifiedAt ? 1 : 0) ||
      (b.confidence ?? 0) - (a.confidence ?? 0) ||
      (b.hits ?? 0) - (a.hits ?? 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  ),
)

const catCounts = computed<Record<string, number>>(() => {
  const m: Record<string, number> = {}
  for (const g of props.genes) {
    const k = g.category || 'other'
    m[k] = (m[k] || 0) + 1
  }
  return m
})

/* ─── 自进化读数（2026-09-28）：库的构成与进化计数一眼可见 ───────────────
   本助手 = .aziya/agents/<id>/experience/genes.jsonl（私有）
   全局   = .aziya/agents/me/experience/genes.jsonl（起与「我的」同格；taskctl --learn 沉淀）
   命中合计 = 各条 hits 之和（验证链 PASS 回写的那枚自进化计数器）
   已实证   = 至少有一次证据（evidence 非空）的条数 */
const ownCount = computed(() => props.genes.filter((g) => g.origin === 'agent').length)
const globalCount = computed(() => props.genes.filter((g) => g.origin !== 'agent').length)
const hitsTotal = computed(() => props.genes.reduce((n, g) => n + (Number(g.hits) || 0), 0))
const evidenceCount = computed(() =>
  props.genes.filter((g) => {
    const ev = g.evidence
    return Array.isArray(ev) ? ev.length > 0 : Boolean(String(ev || '').trim())
  }).length,
)
function evidenceList(g: Gene): string[] {
  const ev = g.evidence
  if (Array.isArray(ev)) return ev.map(String)
  const s = String(ev || '').trim()
  return s ? [s] : []
}
/** verifiedAt 只给到分钟（面板窄，秒是噪声） */
function fmtVerified(g: Gene): string {
  const s = String(g.verifiedAt || '')
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s)
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : ''
}

const CAT_LABEL: Record<string, string> = { repair: '返工修复', optimize: '流程优化', explore: '探索调研' }
function catLabel(gene: Gene): string {
  const c = String(gene.category || 'other')
  return CAT_LABEL[c] || c
}
function catClass(gene: Gene): string {
  const c = String(gene.category || '')
  return c === 'repair' || c === 'optimize' || c === 'explore' ? c : 'other'
}

const expanded = ref<Record<string, boolean>>({})
function toggle(id: string) {
  expanded.value = { ...expanded.value, [id]: !expanded.value[id] }
}

/* C4：面板壳共享度量 —— 折叠分区卡（间距+圆角）/ 列表与 meta 间距 / 条目圆角 / 状态卡 */
const gapStyle = panelFrameStyle('gap')
const radiusStyle = panelFrameStyle('radius')
const cardStyle = { ...gapStyle, ...radiusStyle }
const noticeStyle = { ...cardStyle, ...panelFrameStyle('emptyState', { textAlign: 'left' }) }
</script>

<template>
  <div class="gp" :class="{ 'gp--compact': compact }">
    <div v-if="hint" class="gp__hint">{{ hint }}</div>

    <!-- ：候选基因（自进化环产出）—— 默认折叠；采纳 = 候选项写进该助手私有基因库 -->
    <div v-if="candidates.length || candidatesLoading" class="gp__cand" data-gp-cand="1" :style="cardStyle">
      <div class="gp__cand-head" @click="candOpen = !candOpen">
        <PanelFrameTitle class="gp__cand-title">候选基因（待验证）{{ candidates.length }}</PanelFrameTitle>
        <span class="gp__cand-note">教训同类 {{ MIN_EVIDENCE_LESSON }} 次 / 示范 {{ MIN_EVIDENCE_RECIPE }} 次即提炼 · 采纳才进检索池</span>
        <PanelFrameActionButton
          class="gp__cand-btn"
          type="button"
          :disabled="consolidating || candidatesLoading"
          :title="`立即提炼·教训满 ${MIN_EVIDENCE_LESSON}·示范满 ${MIN_EVIDENCE_RECIPE}`"
          @click.stop="emit('consolidate')"
        >{{ consolidating ? '提炼中…' : '提炼' }}</PanelFrameActionButton>
        <span class="gp__cand-caret">{{ candOpen ? '收起' : '展开' }}</span>
      </div>
      <div v-if="candOpen" class="gp__cand-list" :style="gapStyle">
        <div v-for="c in candidates" :key="c.id" class="gp__cand-item" :style="radiusStyle">
          <div class="gp__cand-row">
            <span class="gp__cat" :class="'gp__cat--' + (CAT_LABEL[c.category] ? c.category : 'other')">{{ catLabel({ category: c.category } as Gene) }}</span>
            <span class="gp__summary" :title="c.strategy">{{ c.summary }}</span>
            <span class="gp__conf">{{ (c.confidence ?? 0).toFixed(2) }}</span>
            <span v-if="isAdopted(c)" class="gp__adopted" :title="`已写进${adoptTargetLabel(c)}（与候选同 id）`">已采纳</span>
            <PanelFrameActionButton
              v-else
              class="gp__apply"
              type="button"
              :title="`采纳·写入${adoptTargetLabel(c)}` + ' · 进检索池后可再验证抬升置信度'"
              @click.stop="emit('adopt', c)"
            >采纳</PanelFrameActionButton>
          </div>
          <div class="gp__meta" :style="gapStyle">
            <span class="gp__id">{{ c.id }}</span>
            <span class="gp__sig">{{ kindLabel(c.failureKind) }}</span>
            <span class="gp__sig">{{ originLabel(c.origin) }}{{ c.agentId ? ' · ' + c.agentId : '' }}</span>
            <span class="gp__id">证据 {{ (c.evidence || []).length }} 条</span>
            <!-- 追认：同类记录增长时追加更新版（同 id 取末条），这里把追认次数与时刻说出来 -->
            <span v-if="(c.revision || 1) > 1" class="gp__id" title="候选追认 · 同类经验又发生 · 教训=又犯 示范=又成 · 证据集已刷新">追认 {{ (c.revision || 1) - 1 }} 次{{ c.lastEvidenceAt ? ` · ${fmtCapsuleAt(c.lastEvidenceAt)}` : '' }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ：进化胶囊（采纳凭证包）—— 默认折叠；效果读数 = 服务端 join 的现时计量 -->
    <div v-if="capsules.length || capsulesLoading" class="gp__cand" data-gp-caps="1" :style="cardStyle">
      <div class="gp__cand-head" @click="capsOpen = !capsOpen">
        <PanelFrameTitle class="gp__cand-title">进化胶囊（采纳凭证）{{ capsules.length }}</PanelFrameTitle>
        <span class="gp__cand-note">每次采纳一枚 · 触发 → 基因 → 策略原文 + sha256 指纹</span>
        <span class="gp__cand-caret">{{ capsOpen ? '收起' : '展开' }}</span>
      </div>
      <div v-if="capsOpen" class="gp__cand-list" :style="gapStyle">
        <div v-for="c in capsules" :key="c.id" class="gp__cand-item" :style="radiusStyle">
          <div class="gp__cand-row">
            <span class="gp__cat gp__cat--optimize">已采纳</span>
            <span class="gp__summary" :title="`${c.content || ''}\n${c.asset_id || ''}`">{{ c.summary }}</span>
            <span v-if="c.effectiveness" class="gp__ema" :title="`胶囊效果 · 基因 ${c.gene} 的现时计量` + ` · tokens_ema ${Math.round(c.effectiveness.tokens_ema)}`">{{ fmtEmaPair(c.effectiveness.goal_ema, c.effectiveness.run_count) }}</span>
            <span v-else class="gp__id" title="该基因还没有计量样本（没被任务注入过）">未计量</span>
            <!-- ：routing 复用的手动入口（自动注入之外给一条看得见的路） -->
            <PanelFrameActionButton
              class="gp__apply"
              type="button"
              title="复用 · 把这枚胶囊的做法引用到输入栏 · 随下一条消息生效 · 自动复用按触发信号在装配时进行"
              @click.stop="emit('applyCapsule', c)"
            >复用</PanelFrameActionButton>
          </div>
          <div class="gp__meta" :style="gapStyle">
            <span class="gp__id">{{ capsuleTail(c.id) }}</span>
            <span class="gp__sig" :title="c.gene">{{ c.gene }}</span>
            <span class="gp__sig">落点 {{ c.target === 'global' ? '全局库' : c.target }}</span>
            <span class="gp__id">{{ fmtCapsuleAt(c.created_at) }}</span>
            <!-- ：routing 复用计数（读口 join 自 capsule-routing 事件流；0 = 未复用） -->
            <span v-if="c.routed" class="gp__hits" :title="`routing 复用 · 被复用 ${c.routed} 次` + ' · 自动装配命中 + 手动复用'">被复用 {{ c.routed }} 次</span>
            <span v-else class="gp__id" title="还没被任何一轮命中过 · 复用只记真实发生的 · 装配零命中不计">未复用</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ：进化事件流（consolidate/adopt/routed 三类）—— 默认折叠；宿主不喂则整块不渲染 -->
    <div v-if="evolutionEvents.length || evolutionEventsLoading" class="gp__cand" data-gp-ev="1" :style="cardStyle">
      <div class="gp__cand-head" @click="evOpen = !evOpen">
        <PanelFrameTitle class="gp__cand-title">进化事件 {{ evolutionEvents.length }}</PanelFrameTitle>
        <span class="gp__cand-note">提炼 / 采纳 / 复用的服务端账本 · append-only · 失败也入账</span>
        <span class="gp__cand-caret">{{ evOpen ? '收起' : '展开' }}</span>
      </div>
      <div v-if="evOpen" class="gp__cand-list" :style="gapStyle">
        <div v-for="(e, ei) in evolutionEvents" :key="ei" class="gp__cand-item" :style="radiusStyle">
          <div class="gp__cand-row">
            <span class="gp__ev-type" :class="e.outcome === 'failure' ? 'gp__ev-type--fail' : ''" :title="`类型 ${evTypeLabel(String(e.type))} · 裁决 ${e.outcome}${e.error ? ' · ' + e.error : ''}`">{{ evTypeLabel(String(e.type)) }}</span>
            <span class="gp__summary" :title="e.error ? `${e.intent} —— ${e.error}` : e.intent">{{ e.intent }}</span>
            <span class="gp__id">{{ fmtCapsuleAt(e.at) }}</span>
          </div>
          <div v-if="evGenes(e)" class="gp__meta" :style="gapStyle">
            <span class="gp__sig" :title="(e.genes_used || []).join(' / ')">{{ evGenes(e) }}</span>
          </div>
        </div>
      </div>
    </div>

    <PanelFrameEmpty v-if="loading" class="gp__notice" role="status" :style="noticeStyle">
      <span class="gp__spinner" aria-hidden="true" />基因库读取中…
    </PanelFrameEmpty>

    <PanelFrameEmpty v-else-if="source === 'missing'" class="gp__notice gp__notice--missing" data-gp-state="missing" :style="noticeStyle">
      <b>基因库数据源不可用</b>
      <span>打包环境未携带 <code>.aziya/agents/me/experience/genes.jsonl</code>，本地开发（<code>npm run mock</code>）下可查看。</span>
    </PanelFrameEmpty>

    <PanelFrameEmpty v-else-if="source === 'unreadable'" class="gp__notice gp__notice--missing" data-gp-state="unreadable" :style="noticeStyle">
      <b>这份基因库读不出来（不是「没有基因」）</b>
      <span>{{ sourceError || '后端没有给出原因' }} · 文件在盘上但读失败 权限 / 被占用 / 是目录 · 先修可读性 别在这里重写内容 那是唯一一次真覆盖机会</span>
    </PanelFrameEmpty>

    <PanelFrameEmpty v-else-if="!genes.length" class="gp__notice" data-gp-state="empty" :style="noticeStyle">
      <b>基因库还是空的</b>
      <span>经验由 <code>taskctl --learn</code> 沉淀 append-only · 沉淀后这里自动可见</span>
    </PanelFrameEmpty>

    <template v-else>
      <div class="gp__stats gp__stats--evo" :style="gapStyle">
        共 {{ genes.length }} 条 · 本助手 {{ ownCount }} · 全局 {{ globalCount }} · 命中合计 {{ hitsTotal }} · 已实证 {{ evidenceCount }}<template v-if="candidates.length"> · 候选 {{ candidates.length }}</template><template v-if="stats.length"> · 计量 {{ stats.length }}<template v-if="baselineCount">（基线 {{ baselineCount }}）</template></template><template v-if="capsules.length"> · 胶囊 {{ capsules.length }}</template>
      </div>
      <!-- ：循环状态机读数行（只读）+ 唯一写动作 = 启用开关（emit 给宿主调 config 接口） -->
      <div v-if="evolution" class="gp__evo" data-gp-evo="1" :style="cardStyle">
        <div class="gp__evo-row">
          <span class="gp__evo-line">{{ evoLine }}</span>
          <!-- D6=A：连续空转达阈值 → 该行常态红点（只 UI 面，日志/server 端同一信号已记） -->
          <span
            v-if="noopAlert"
            class="gp__evo-noop"
            aria-hidden="true"
            :title="`连续 ${evolution.consecutiveEmptyCycles} 轮无产出` + ` · 已达 ${NOOP_ALERT_CYCLES} 轮阈值` + ' · 请人工复核基因/胶囊库'"
          />
          <label
            class="gp__switch"
            :title="evolution.enabled ? '停用自进化循环周期提炼 · 手动提炼入口不受影响' : '启用自进化循环（空转自动退避，封顶 1 小时）'"
          >
            <input
              type="checkbox"
              :checked="evolution.enabled"
              @change="emit('toggle-evolution', ($event.target as HTMLInputElement).checked)"
            />
            <span class="gp__switch-track" />
          </label>
        </div>
        <!-- D6=A：空转告警文案行（log 同信号；只标记待人复核，不代判删除/归档） -->
        <div v-if="noopAlert" class="gp__evo-err gp__evo-err--noop">
          连续 {{ evolution.consecutiveEmptyCycles }} 轮无产出 · 已达 {{ NOOP_ALERT_CYCLES }} 轮阈值 · 请人工复核基因/胶囊库是否该更新或退役
        </div>
        <div v-if="evolution.lastError" class="gp__evo-err" :title="evolution.lastError">上轮错误：{{ evolution.lastError }}</div>
      </div>

      <!-- D3=A：滞老扫描（待复核）分区 —— 只读；host snapshot 回带 lastHygiene 才渲染，
           零滞老项整块不渲染（不出现假空态），与候选/胶囊分区同一皮肤 -->
      <div v-if="staleCount" class="gp__cand" data-gp-hyg="1" :style="cardStyle">
        <div class="gp__cand-head" @click="hygOpen = !hygOpen">
          <PanelFrameTitle class="gp__cand-title">待复核 {{ staleCount }}</PanelFrameTitle>
          <span class="gp__cand-note">{{ hygieneSummary }}</span>
          <span class="gp__cand-caret">{{ hygOpen ? '收起' : '展开' }}</span>
        </div>
        <div v-if="hygOpen" class="gp__cand-list" :style="gapStyle">
          <div v-for="(it, ii) in hygieneStaleItems" :key="ii" class="gp__cand-item" :style="radiusStyle">
            <div class="gp__cand-row">
              <span class="gp__ev-type" :title="it.reason">{{ staleKindLabel(it.kind) }}</span>
              <span class="gp__summary" :title="it.reason">{{ it.summary }}</span>
              <span class="gp__id" :title="it.reason">{{ it.ageDays == null ? '无时间戳' : `${it.ageDays} 天无动` }}</span>
            </div>
          </div>
        </div>
      </div>
      <div class="gp__stats" :style="gapStyle">
        <span v-for="(n, cat) in catCounts" :key="cat" class="gp__stat" :style="gapStyle">
          <i class="gp__dot" :class="'gp__dot--' + (CAT_LABEL[cat] ? cat : 'other')" />{{ catLabel({ category: cat } as Gene) }} {{ n }}
        </span>
      </div>
      <div class="gp__list" :style="gapStyle">
        <div v-for="g in sorted" :key="g.id" class="gp__item" :style="radiusStyle">
          <div class="gp__row" @click="toggle(g.id)">
            <span v-if="g.origin === 'agent'" class="gp__origin" title="本助手私有经验库 · .aziya/agents/&lt;id&gt;/experience/genes.jsonl">本助手</span>
            <span class="gp__cat" :class="'gp__cat--' + catClass(g)">{{ catLabel(g) }}</span>
            <span class="gp__summary">{{ g.summary || g.id }}</span>
            <span class="gp__conf">{{ (g.confidence ?? 0).toFixed(2) }}</span>
            <!-- ：该基因的 EMA 计量（命中过它的回合按成本/成败折叠；无样本不渲染） -->
            <span v-if="emaOf(g.id)" class="gp__ema" :title="emaTitle(emaOf(g.id))">{{ fmtEma(emaOf(g.id)) }}</span>
            <PanelFrameActionButton
              class="gp__verify"
              type="button"
              :disabled="verifying[g.id]"
              title="验证链实测 · wf-verify-chain · 读库→断言→门禁 · 通过后自动回写命中数与实证"
              @click.stop="runVerify(g)"
            >{{ verifying[g.id] ? '验证中…' : '验证' }}</PanelFrameActionButton>
            <PanelFrameActionButton
              class="gp__apply"
              type="button"
              title="注入到当前输入（宿主决定落地方式）"
              @click.stop="emit('apply', g)"
            >注入</PanelFrameActionButton>
          </div>
          <div class="gp__meta" :style="gapStyle">
            <span class="gp__id">{{ g.id }}</span>
            <span v-if="g.hits" class="gp__hits">命中 {{ g.hits }} 次</span>
            <span v-if="fmtVerified(g)" class="gp__verified">最近实证 {{ fmtVerified(g) }}</span>
            <span v-for="s in (g.signals_match || []).slice(0, compact ? 2 : 6)" :key="s" class="gp__sig">{{ s }}</span>
          </div>
          <div v-if="verifyResult[g.id]" class="gp__vres" :data-gp-vres="verifyResult[g.id].verdict || 'err'">
            <template v-if="verifyResult[g.id].error">验证失败：{{ verifyResult[g.id].error }}</template>
            <template v-else>验证链裁决 <b>{{ verifyResult[g.id].verdict }}</b> · {{ verifyResult[g.id].detail }}</template>
          </div>
          <div v-if="expanded[g.id]" class="gp__body">
            <div class="gp__strategy">{{ g.strategy || '（无策略正文）' }}</div>
            <div v-if="evidenceList(g).length" class="gp__evidence">
              <div class="gp__evidence-title">实证</div>
              <div v-for="(ev, ei) in evidenceList(g)" :key="ei" class="gp__evidence-line">· {{ ev }}</div>
            </div>
            <div v-if="g.created" class="gp__created">沉淀于 {{ g.created }}</div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.gp {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  flex: 1;
  overflow-y: auto;
  font-family: var(--font-family-body);
  color: var(--an-card-foreground, #f5f5f7);
}
.gp__hint {
  font-size: var(--font-xxs-12);
  color: var(--an-muted-foreground);
}
/* 状态 / 降级通知卡：间距与圆角走面板壳共享度量（:style=noticeStyle），这里只排版面 */
.gp__notice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 14px 10px;
  border: 1px dashed var(--an-border);
  font-size: var(--font-xxs-12);
  color: var(--an-muted-foreground);
  line-height: 1.6;
}
.gp__notice b { color: var(--an-card-foreground, #f5f5f7); font-weight: 600; }
.gp__notice code {
  padding: 0 4px;
  border-radius: var(--an-radius-sm);
  background: var(--an-input, rgba(83, 125, 150, 0.12));
  font-family: var(--font-family-mono, monospace);
  font-size: var(--an-text-xs);
}
.gp__notice--missing { border-color: rgba(224, 164, 88, 0.55); }
.gp__notice--missing b { color: var(--swarm-doing); }
.gp__spinner {
  width: 10px; height: 10px;
  margin-right: 6px;
  border: 2px solid var(--an-border);
  border-top-color: var(--an-primary);
  border-radius: 50%;
  animation: gp-spin 0.8s linear infinite;
  vertical-align: -1px;
}
@keyframes gp-spin { to { transform: rotate(360deg); } }
.gp__stats {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  font-size: var(--font-xxs-12);
  color: var(--an-muted-foreground);
}
.gp__stat { display: inline-flex; align-items: center; }
.gp__dot { width: 7px; height: 7px; border-radius: 50%; background: var(--an-muted-foreground); }
.gp__dot--repair { background: var(--an-error, var(--swarm-blocked)); }
.gp__dot--optimize { background: var(--an-success, var(--swarm-done)); }
.gp__dot--explore { background: var(--an-type-chart); }
.gp__list { display: flex; flex-direction: column; }
.gp__item {
  padding: 6px 8px;
  border: 1px solid var(--an-border);
  background: var(--an-surface-2, var(--paper-raised, rgba(83, 125, 150, 0.05)));
}
.gp__row {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  min-width: 0;
}
.gp__cat {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--an-radius-pill);
  font-size: var(--an-text-xs2);
  font-weight: 600;
  border: 1px solid transparent;
}
.gp__cat--repair { color: var(--an-error, var(--swarm-blocked)); background: rgba(217, 83, 79, 0.12); border-color: rgba(217, 83, 79, 0.3); }
.gp__cat--optimize { color: var(--an-success, var(--swarm-done)); background: rgba(76, 175, 130, 0.12); border-color: rgba(76, 175, 130, 0.3); }
.gp__cat--explore { color: var(--an-type-chart); background: rgba(90, 200, 250, 0.12); border-color: rgba(90, 200, 250, 0.3); }
.gp__cat--other { color: var(--an-muted-foreground); background: rgba(138, 143, 148, 0.12); border-color: rgba(138, 143, 148, 0.3); }
.gp__summary {
  flex: 1;
  min-width: 0;
  font-size: var(--font-xxs-12);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gp__conf {
  flex-shrink: 0;
  font-size: var(--an-text-xs2);
  font-variant-numeric: tabular-nums;
  color: var(--an-primary);
}
/* 动作钮（gp__apply / gp__verify / gp__cand-btn）的 22 高 / 999 圆角 / 0 8 内衬由 PanelFrameActionButton 提供 */
.gp__apply {
  flex-shrink: 0;
  border: 1px solid var(--an-primary);
  background: transparent;
  color: var(--an-primary);
  font-size: var(--an-text-xs2);
  font-family: inherit;
  cursor: pointer;
}
.gp__apply:hover { background: var(--an-primary-tint); }
.gp__verify {
  flex-shrink: 0;
  border: 1px solid var(--an-border);
  background: transparent;
  color: var(--an-foreground, #f5f5f7);
  font-size: var(--an-text-xs2);
  font-family: inherit;
  cursor: pointer;
}
.gp__verify:hover:not(:disabled) { border-color: var(--an-primary); color: var(--an-primary); }
.gp__verify:disabled { opacity: 0.55; cursor: wait; }
.gp__vres {
  margin-top: 3px;
  padding: 2px 8px;
  border-radius: var(--an-radius-sm);
  font-size: var(--an-text-xs2);
}
.gp__vres b { font-variant-numeric: tabular-nums; }
.gp__vres[data-gp-vres='PASS'] { background: rgba(48, 164, 108, 0.14); color: var(--an-success, #1f8a5a); }
.gp__vres[data-gp-vres='WARN'] { background: rgba(214, 158, 46, 0.16); color: var(--an-warning, #9a6b06); }
.gp__vres[data-gp-vres='FAIL'], .gp__vres[data-gp-vres='err'] { background: rgba(220, 80, 80, 0.14); color: var(--an-danger, #b23b3b); }
.gp__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 4px;
}
.gp__id, .gp__hits {
  font-size: var(--an-text-xs2);
  color: var(--an-muted-foreground);
}
.gp__hits { font-variant-numeric: tabular-nums; }
.gp__sig {
  padding: 0 6px;
  border-radius: var(--an-radius-sm);
  background: var(--an-input, rgba(83, 125, 150, 0.12));
  color: var(--an-muted-foreground);
  font-size: var(--an-text-xs2);
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gp__body {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px solid var(--an-border);
  font-size: var(--font-xxs-12);
  line-height: 1.6;
}
.gp__strategy { white-space: pre-wrap; word-break: break-word; color: var(--an-card-foreground, #f5f5f7); }
.gp__evidence, .gp__created { margin-top: 4px; color: var(--an-muted-foreground); }
/* ─── 自进化读数与来源（2026-09-28 接管祈花实战）─── */
/* 只用既有令牌、不写 fallback：R16 对账里 fallback 与真值不等即算漂移，新增样式不许涨破预算 */
.gp__stats--evo { color: var(--an-card-foreground); }
.gp__origin {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--an-radius-pill);
  font-size: var(--an-text-xs2);
  font-weight: 600;
  color: var(--an-primary);
  background: var(--an-primary-tint);
  border: 1px solid var(--an-primary);
}
.gp__verified { font-size: var(--an-text-xs2); color: var(--an-muted-foreground); font-variant-numeric: tabular-nums; }
.gp__evidence-title { color: var(--an-card-foreground); font-weight: 600; }
.gp__evidence-line { color: var(--an-muted-foreground); padding-left: 8px; }
/* compact：群聊右栏窄容器 —— 收紧行距与信号 chip 上限（脚本侧已限 2 个） */
.gp--compact .gp__item { padding: 5px 6px; }
/* ─── ：候选基因分区（同 口径：只用既有令牌、不写 fallback —— R16 不许涨） ─── */
.gp__cand {
  display: flex;
  flex-direction: column;
  padding: 6px 8px;
  border: 1px dashed var(--an-border);
}
.gp__cand-head {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  min-width: 0;
}
.gp__cand-title {
  flex-shrink: 0;
  color: var(--an-card-foreground);
}
.gp__cand-note {
  flex: 1;
  min-width: 0;
  font-size: var(--an-text-xs2);
  color: var(--an-muted-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gp__cand-caret { flex-shrink: 0; font-size: var(--an-text-xs2); color: var(--an-muted-foreground); }
.gp__cand-btn {
  flex-shrink: 0;
  border: 1px solid var(--an-primary);
  background: transparent;
  color: var(--an-primary);
  font-size: var(--an-text-xs2);
  font-family: inherit;
  cursor: pointer;
}
.gp__cand-btn:hover:not(:disabled) { background: var(--an-primary-tint); }
.gp__cand-btn:disabled { opacity: 0.55; cursor: wait; }
.gp__cand-list { display: flex; flex-direction: column; }
.gp__cand-item {
  padding: 5px 6px;
  background: var(--an-input);
}
.gp__cand-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.gp__adopted {
  flex-shrink: 0;
  padding: 1px 6px;
  border: 1px solid var(--an-success);
  border-radius: var(--an-radius-pill);
  font-size: var(--an-text-xs2);
  font-weight: 600;
  color: var(--an-success);
}
/* ：EMA 计量 chip（goal + 样本数；与 候选分区同一 token 口径） */
.gp__ema {
  flex-shrink: 0;
  font-size: var(--an-text-xs2);
  font-variant-numeric: tabular-nums;
  color: var(--an-success);
}
/* ─── ：循环状态机读数行 + 启用开关（同 口径：只用既有令牌、不写 fallback —— R16 不许涨） ─── */
.gp__evo {
  display: flex;
  flex-direction: column;
  padding: 5px 8px;
  border: 1px dashed var(--an-border);
}
.gp__evo-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.gp__evo-line {
  flex: 1;
  min-width: 0;
  font-size: var(--an-text-xs2);
  color: var(--an-muted-foreground);
  font-variant-numeric: tabular-nums;
}
.gp__evo-err {
  font-size: var(--an-text-xs2);
  color: var(--an-danger);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* D6=A：连续空转常态红点（只 UI 面；信号与 server 端 log 同源，token 沿用 --an-danger，不写 fallback） */
.gp__evo-noop {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--an-danger);
}
/* D6=A：空转告警文案行 —— 比「上轮错误」更长且需人读完，故允许折行不截断（同色令牌） */
.gp__evo-err--noop {
  white-space: normal;
  overflow: visible;
}
.gp__switch { display: inline-flex; align-items: center; flex-shrink: 0; cursor: pointer; }
.gp__switch input { position: absolute; opacity: 0; width: 0; height: 0; }
.gp__switch-track {
  width: 28px; height: 16px; border-radius: var(--an-radius-pill); position: relative; display: inline-block;
  background: var(--an-input); transition: background 0.15s ease;
}
.gp__switch-track::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%;
  background: var(--an-card, #ffffff); transition: transform 0.15s ease;
}
.gp__switch input:checked + .gp__switch-track { background: var(--an-primary); }
.gp__switch input:checked + .gp__switch-track::after { transform: translateX(12px); }
/* ─── ：进化事件行（同 口径：只用既有令牌、不写 fallback —— R16 不许涨） ─── */
.gp__ev-type {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--an-radius-pill);
  font-size: var(--an-text-xs2);
  font-weight: 600;
  color: var(--an-primary);
  background: var(--an-primary-tint);
  border: 1px solid var(--an-primary);
}
.gp__ev-type--fail { color: var(--an-danger); background: transparent; border-color: var(--an-danger); }
</style>
