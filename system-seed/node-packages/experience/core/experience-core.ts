/**
 * experience-core.ts — 自进化环的纯内核（）
 * 参照物（EvoX 实读，见 ）：`swarm_experience_bank.jsonl` ——
 *   { recordId, createdAt, source, task:{domain,summary}, outcome:{verdict, failure:{kind,summary}} }
 * 本模块是其**纯逻辑半边**（无 IO、时钟/随机可注入）：
 *   ① normalizeExperienceInput：原始输入 → 合规记录（非法一律 null，不造半截记录）；
 *   ② consolidate：经验流水 → 候选基因（**同类失败 ≥2 条**才提炼；候选绝不直接写基因库，
 *      「采纳」是人的动作 —— 落盘在 mock/experience-store.ts，路由在 routes-experience.ts）。
 * 不 import 任何 fs/node 件（单测零环境依赖）；失败类型 → 类别/标签/策略的映射只在本文件。
 */

const EXPERIENCE_SCHEMA_VERSION = 1

/**
 * 经验来源。`task` = 任务规划链的结项（2026-10-02 补）：离盘探针第一次跑就撞上
 * 「close 落了流水而经验库是空的」—— 因为写口静默拒收不在名单里的 origin，
 * 而调用方以为自己在教这套系统。名单在这里，判据也在这里，不再第二处。
 */
export type ExperienceOrigin = 'session' | 'group' | 'workflow' | 'task' | 'verify'
export type ExperienceVerdict = 'completed' | 'failed' | 'aborted'

export interface ExperienceFailure {
  kind: string
  summary: string
}

/** 一条经验记录（落 .aziya/memory-state/experience-bank.jsonl，append-only） */
export interface ExperienceRecord {
  schemaVersion: number
  recordId: string
  createdAt: string
  source: {
    origin: ExperienceOrigin
    /** 归属助手（群聊=成员 id / 单聊=会话绑定助手；工作流机器面=无） */
    agentId?: string
    /** 群聊频道名（origin=group 时） */
    channel?: string
    /** 调用方自定义定位（页面名 / 会话 id 等） */
    ref?: string
  }
  task: { domain: string; summary: string; /** ui-65 示范：这一轮实际做了什么（工具名有序表） */ steps?: string[] }
  outcome: { verdict: ExperienceVerdict; failure?: ExperienceFailure }
}

/** 入账口收的原始输入（宽松形状：各调用点只给知道的字段） */
export interface ExperienceInput {
  origin: string
  agentId?: string
  channel?: string
  ref?: string
  domain: string
  summary: string
  verdict: string
  failureKind?: string
  failureSummary?: string
  /** ui-65：成功轮的**做法**（工具名序列）。没有它，「教一遍」就只是一句「这次成了」，
   *  模型学不到任何可重放的东西 —— 这条字段就是这条环从「记账」变成「教材」的地方。 */
  steps?: string[]
}

/** 候选基因（落 .aziya/memory-state/gene-candidates.jsonl；采纳后成为该助手私有库的一条基因） */
export interface GeneCandidate {
  /** `candidate:<hash8>` —— 由 (agentId,failureKind) 稳定生成，重复提炼不产重条 */
  id: string
  status: 'candidate'
  /** 采纳目标（空 = 全局库；有 = 该助手私有库 data/agents/<id>/experience/genes.jsonl） */
  agentId: string
  origin: string
  /**
   * 教训候选 = 失败 kind；**示范候选 = 做法签名 `recipe:a>b`**（ui-65 复用同一字段而不是加新键 ——
   * candidateKey/candidateId/reviseCandidates 全按 (agentId, 这个字段) 走，多加一个键就要多一处判据）。
   * 判据只从 isRecipeKind/isRecipeCandidate 两个口出，别在调用方各写一次 startsWith。
   */
  failureKind: string
  category: string
  summary: string
  strategy: string
  signals_match: string[]
  /** ≤0.5：候选是「待验证」态，采纳也不拔高 —— 置信度只由验证链实证抬升 */
  confidence: number
  /** 支撑记录 id（同类失败逐条） */
  evidence: string[]
  created: string
  /** 追认：第几版（首版 1；同类记录增长时追加更新版，读口按 id 取末条） */
  revision?: number
  /** 追认：最近一次追认时刻（ISO） */
  lastEvidenceAt?: string
}

/** 失败类型 → 提炼语义（标签/类别/策略/检索信号；一处定义，面板与路由共用） */
interface KindRule {
  label: string
  category: string
  strategy: string
  signals: string[]
}

const KIND_RULES: Record<string, KindRule> = {
  model_error: {
    label: '模型生成失败',
    category: 'repair',
    strategy: '生成前先核对模型服务可用性（设置→模型服务）；本地模型收小单轮 max_turns、调低超时；失败后先读引擎返回的 reason 再重试。',
    signals: ['生成失败', '模型服务', '超时'],
  },
  graph_error: {
    label: '图执行异常',
    category: 'repair',
    strategy: '用 POST /api/run/workflow 复现并读 errors 首条定位节点；单节点复跑（POST /api/run/node）确认修好后再整链重跑。',
    signals: ['图执行', '异常', 'errors'],
  },
  guard_limit: {
    label: '群聊唤醒预算耗尽',
    category: 'optimize',
    strategy: '先查成员模型是否可达、频道 toolMode 是否卡在工具环；长讨论确属正常则调大频道 guardLimit（设置→频道），或等静默窗口回血后再发。',
    signals: ['群聊', '唤醒', '预算'],
  },
  task_failed: {
    label: '任务结项未通过',
    category: 'repair',
    strategy: '回到任务书把没成立的那条判据读原文（.aziya/tasks/<id>.md），先修产出再重跑验证链；反复挂在同一条判据上说明任务书本身要改，而不是再试一轮。',
    signals: ['结项', '判据', '任务书'],
  },
  workflow_run: {
    label: '工作流运行失败',
    category: 'repair',
    strategy: '按 errors 点名节点单跑复现；补齐缺失执行器或被拒的输入（GET /api/run/capabilities）后整链重跑。',
    signals: ['工作流', '运行失败', '节点'],
  },
  workflow_rejected: {
    label: '工作流被拒跑（缺后端执行器）',
    category: 'repair',
    strategy: '先 GET /api/run/capabilities 看缺失类型并补齐执行器；确要观察半成品才显式 allowPartial:true。',
    signals: ['工作流', '执行器', '拒跑'],
  },
  timeout: {
    label: '回合超时中止',
    category: 'repair',
    strategy: '上游挂起先查模型服务网络/密钥（看门狗 200s 兜底）；长任务分段交付，或收小单轮上下文让首字更快返回。',
    signals: ['超时', '看门狗', '挂起'],
  },
  user_stop: {
    label: '回合被用户中断',
    category: 'optimize',
    strategy: '长任务拆成可交付的小段，每段先给可见产出（进度/中间结果），降低用户等待中断的概率。',
    signals: ['中断', '停止', '长任务'],
  },
  run_exception: {
    label: '执行抛出异常',
    category: 'repair',
    strategy: '读抛出的原文定位节点；修复后单节点复跑确认，再整链重跑。',
    signals: ['异常', '抛出'],
  },
  // ── WQ Alpha 挖掘（wq_automine 自动化每轮写经验库；domain=wq-alpha-mining、origin=workflow）──
  // 这些 kind 与 wq_automine.diagnose() 的结局一一对应；没有它们时 consolidate 只能标成原始
  // kind（"INFRA_FAIL"）并给一句通用「按 summary 复现」，加了才有可用的中文标签 + 对策。
  INFRA_FAIL: {
    label: 'WQ 基础设施/网关故障',
    category: 'repair',
    strategy: '发射前确认队列有满批或带 --drain；close 遇 502/429 已在 harness 内置重试；持续则查 BRAIN 凭据/网关连通性。',
    signals: ['502', '429', '网关', '发射', 'close', '基础设施'],
  },
  TOOL_BUG: {
    label: 'WQ 工具/生成缺陷',
    category: 'repair',
    strategy: '新字段/算子先做预检（wq_catalog --sweep-fields）；生成 0 入队时查 decay-sweep / v1_groups 过滤；错误率≥50% 归工具层而非策略层。',
    signals: ['生成', '0入队', '字段', '算子', '预检', '工具'],
  },
  STRATEGY_DEADEND: {
    label: 'WQ 策略死路（零过线非弱区）',
    category: 'optimize',
    strategy: '换 region/字段组合；复用 playbook 破墙配方（group_neutralize / probability+volume / maxTrade=ON / trade_when）。',
    signals: ['零过线', '换区域', '破墙', 'playbook', '字段组合'],
  },
  STRATEGY_SATURATED: {
    label: 'WQ 战场饱和（已知弱/死区）',
    category: 'optimize',
    strategy: '离开已知弱/死区（IND×Model / EUR×Other / GBR×PV 等）；先做字段发现扩信号空间再回。',
    signals: ['饱和', '弱区', '死区', '换战场'],
  },
  NO_CELL: {
    label: 'WQ 无可选格',
    category: 'optimize',
    strategy: '全满/全黑名单/全禁投；人工扩战场或等生产池更新金字塔（刷新矩阵看可点格）。',
    signals: ['无格', '满塔', '黑名单', '扩战场'],
  },
}

const ORIGIN_LABELS: Record<string, string> = { session: '单聊', group: '群聊', workflow: '工作流', verify: '验证链' }

/** 未登记失败类型的兜底规则（不隐藏、不编造：标签用原文 kind） */
function ruleOf(kind: string): KindRule {
  // ui-65：示范先行分流 —— 否则 recipe:* 会掉进兜底，被标成「未分类失败」并开出一条
  // 「按 summary 复现该失败」的药（那等于把成功说成事故，§1.6 反例）。
  if (isRecipeKind(kind)) {
    const steps = recipeStepsOf(kind)
    return {
      label: steps.length ? `成功示范 · ${steps.join(' → ')}` : '成功示范 · 直接回答（未用工具）',
      category: 'pattern',
      strategy: RECIPE_STRATEGY,
      signals: steps.length ? [...steps, '示范', '做法'] : ['示范', '直接回答'],
    }
  }
  return KIND_RULES[kind] || {
    label: kind || '未分类失败',
    category: 'repair',
    strategy: '按 summary 复现该失败、确认根因后补全本策略（候选由经验库自动提炼，策略待人补全）。',
    signals: [],
  }
}

/** 示范候选的策略文案（同类次数由 candidateFields 拼在 summary 上，这条只说「可以照做」） */
const RECIPE_STRATEGY = '这套做法在同类目标上重复走到正常收尾（没有报错、没有被中止）—— 下次遇到同一类目标可以照这套顺序做，'
  + '而不是从零试。注意：示范候选只说明「这样做过且成了」，不等于「这样做必然对」；'
  + '它的置信度与教训候选同档封顶（采纳时 ≤0.5），真效果看基因计量（gene-stats）。'

/** 失败/示范两类的置信度起步档：教训 0.4（踩过才知道要避），示范 0.45（成了两次以上才敢提）。
 *  两者都 ≤0.5 —— 候选态一律是「待验证」，采纳不拔高（拔高要靠验证链实证）。 */
const CONFIDENCE_LESSON = 0.4
const CONFIDENCE_RECIPE = 0.45

export function kindLabel(kind: string): string {
  return ruleOf(kind).label
}

export function originLabel(origin: string): string {
  return ORIGIN_LABELS[origin] || origin
}

/**
 * FNV-1a 32 位（8 位十六进制）—— 只求稳定可复现：同一 (agentId,failureKind)
 * 每次提炼得到同一个候选 id，幂等靠它。刻意不用 node:crypto（纯内核不许依赖 node）。
 */
function fnv1a8(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

/** 候选分组键（agentId 空 = 无归属，如工作流机器面） */
function candidateKey(agentId: string, failureKind: string): string {
  return `${String(agentId || '')}|${String(failureKind || '')}`
}

/** 候选 id（稳定：同键同 id，重复提炼幂等） */
export function candidateId(agentId: string, failureKind: string): string {
  return 'candidate:' + fnv1a8(candidateKey(agentId, failureKind))
}

/* ═══ ui-65 · 示范（成功）经验 ═══════════════════════════════════════════════
 * 立这条的理由不是「成功也值得记」这么虚：用户要的流程是「外部 agent 教一遍 → 助手
 * 自己照做」。而**成功收尾的那一支原来根本不入账**（App.vue 完成分支只送计量），
 * 于是教十遍，库里还是零 —— 这条环只从踩坑里学，学不到「怎么做对」。
 *
 * 刻意不加新字段而复用 failureKind 位：candidateKey/candidateId/reviseCandidates 全部
 * 按 (agentId, kind) 走，多一个键就要多一处判据（§0 硬规则 2）。判据收在下面两个口。
 */
export const RECIPE_PREFIX = 'recipe:'
/** 没用工具也照样是一次可复用的做法（直接答）；不给个签名的话一串空值会散成 N 个候选 */
export const RECIPE_NO_TOOLS = 'no-tool'
/** 做法签名最多几步：默认 max_turns 就是 8，再长的一串已经不可当「一套做法」复用了 */
const RECIPE_MAX_STEPS = 8
/**
 * 群/单聊「真干活」工具名抽取：从本轮 toolsUsed 里筛掉频道/任务/信箱这类
 * 板面工具，只留下真正执行工作的工具名（成功轮的 steps 与 recipe 签名来源）。
 * 判据只此一处（§0 硬规则 2）；channel_* / task_* / dm_* 三前缀 = 板面/频道工具，
 * 它们改变的是"说了什么/做了什么任务"，不是"怎么干"，不该进做法签名。
 */
const BOARD_TOOL_PREFIXES = ['channel_', 'task_', 'dm_']
export function workToolsOf(names: unknown): string[] {
  if (!Array.isArray(names)) return []
  const out: string[] = []
  for (const n of names) {
    const v = String(n ?? '').trim()
    if (!v) continue
    if (BOARD_TOOL_PREFIXES.some((p) => v.startsWith(p))) continue
    out.push(v)
  }
  return out
}

/** 步骤列表 → 稳定签名（`read>grep>bash`）：去空、去相邻重复（同一轮里连点三次同一工具不是三步） */
export function recipeSignature(steps: string[] | null | undefined): string {
  const list = Array.isArray(steps) ? steps : []
  const out: string[] = []
  for (const s of list) {
    const v = String(s || '').trim()
    if (!v) continue
    if (out[out.length - 1] === v) continue
    out.push(v)
    if (out.length >= RECIPE_MAX_STEPS) break
  }
  return out.length ? RECIPE_PREFIX + out.join('>') : RECIPE_PREFIX + RECIPE_NO_TOOLS
}

/** 这条候选是「成功示范」而非「失败教训」？（唯一判据，面板/策略/置信度都从这里分档） */
export function isRecipeKind(kind: string): boolean {
  return String(kind || '').startsWith(RECIPE_PREFIX)
}

export function isRecipeCandidate(c: { failureKind?: string } | null | undefined): boolean {
  return isRecipeKind(String(c?.failureKind || ''))
}

/** 签名 → 步骤数组（recipeSignature 的反向；不重排不改名，面板拿原始工具名才反查得动源码） */
export function recipeStepsOf(kind: string): string[] {
  const s = String(kind || '')
  if (!s.startsWith(RECIPE_PREFIX)) return []
  const body = s.slice(RECIPE_PREFIX.length)
  if (!body || body === RECIPE_NO_TOOLS) return []
  return body.split('>').filter(Boolean)
}

const VERDICTS: ExperienceVerdict[] = ['completed', 'failed', 'aborted']
const ORIGINS: ExperienceOrigin[] = ['session', 'group', 'workflow', 'task', 'verify']

/**
 * 原始输入 → 合规记录；缺关键字段（origin/domain/summary/verdict 非法）返回 null（不造半截记录）。
 * 失败/中断缺 failure.kind 时回落到 verdict —— 宁可粗一点，也不丢这条经验。
 */
export function normalizeExperienceInput(
  input: ExperienceInput | null | undefined,
  opt: { now?: () => number; rand?: () => number } = {},
): ExperienceRecord | null {
  if (!input || typeof input !== 'object') return null
  const origin = String(input.origin || '').trim() as ExperienceOrigin
  const verdict = String(input.verdict || '').trim() as ExperienceVerdict
  const domain = String(input.domain || '').trim()
  const summary = String(input.summary || '').trim()
  if (!ORIGINS.includes(origin)) return null
  if (!VERDICTS.includes(verdict)) return null
  if (!domain || !summary) return null
  const now = opt.now ? opt.now() : Date.now()
  const rand = opt.rand ? opt.rand() : Math.random()
  const failureSummary = String(input.failureSummary || '').trim()
  // `recipe:` 是示范命名空间（见 recipeSignature）：一条失败记录若自称 recipe:x，
  // 会被 groupRecords 归进示范组、被 ruleOf 当成成功示范 —— 把事故说成教材。剥掉前缀，
  // 记录本身照留（kind 用剩余文本），不静默丢经验。
  const rawKind = String(input.failureKind || '').trim()
  const failureKind = rawKind.startsWith(RECIPE_PREFIX) ? rawKind.slice(RECIPE_PREFIX.length) : rawKind
  const failure =
    verdict === 'completed'
      ? undefined
      : { kind: failureKind || verdict, summary: failureSummary || summary }
  // ui-65：steps 只在**成功**轮次有意义（示范的做法）。失败轮的「做了什么」已经在
  // failure.summary 里，且失败做法不该被当成配方提出来 —— 非 completed 一律丢，
  // 免得日后有人拿失败记录去喂配方候选（那等于把踩坑记录成经验）。
  const steps = verdict === 'completed' ? normalizeSteps(input.steps) : []
  return {
    schemaVersion: EXPERIENCE_SCHEMA_VERSION,
    recordId: `exp-${now.toString(36)}-${Math.floor(rand * 46655).toString(36).padStart(3, '0')}`,
    createdAt: new Date(now).toISOString(),
    source: {
      origin,
      ...(String(input.agentId || '').trim() ? { agentId: String(input.agentId).trim() } : {}),
      ...(String(input.channel || '').trim() ? { channel: String(input.channel).trim() } : {}),
      ...(String(input.ref || '').trim() ? { ref: String(input.ref).trim() } : {}),
    },
    task: { domain, summary, ...(steps.length ? { steps } : {}) },
    outcome: failure ? { verdict, failure } : { verdict },
  }
}

/** 步骤列表消毒：非数组 = 无步骤（不报错、不编造）；逐项去空截断；最多 RECIPE_MAX_STEPS 步 */
function normalizeSteps(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const s of raw) {
    const v = String(s ?? '').trim().slice(0, 40)
    if (!v) continue
    out.push(v)
    if (out.length >= RECIPE_MAX_STEPS) break
  }
  return out
}

/**
 * 归组（提炼与追认共用这一份分组逻辑，禁止两处各写一遍）：
 *  - 教训组 = 非 completed 的记录，按 (agentId, failure.kind)；
 *  - 示范组 = completed 的记录，按 (agentId, 做法签名 recipeSignature(task.steps)) ——
 *    **按做法归而不是按目标归**：同一个目标可以有十条不同路子，能复用的一直是「这套顺序又成了」。
 * failure.kind 撞上保留前缀 `recipe:` 时剥掉（见 normalizeExperienceInput），
 * 否则一条失败记录会伪装成示范。
 */
function groupRecords(records: ExperienceRecord[] | null | undefined): Map<string, { agentId: string; kind: string; origin: string; ids: string[] }> {
  const groups = new Map<string, { agentId: string; kind: string; origin: string; ids: string[] }>()
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r !== 'object') continue
    const verdict = String(r.outcome?.verdict || '')
    if (!verdict) continue
    const kind = verdict === 'completed'
      ? recipeSignature(r.task?.steps)
      : String(r.outcome?.failure?.kind || verdict || '').trim()
    if (!kind) continue
    const agentId = String(r.source?.agentId || '').trim()
    const key = candidateKey(agentId, kind)
    let g = groups.get(key)
    if (!g) {
      g = { agentId, kind, origin: String(r.source?.origin || ''), ids: [] }
      groups.set(key, g)
    }
    g.ids.push(String(r.recordId || ''))
  }
  return groups
}

/** 组的提炼语义（标签/策略/信号/条数写进 summary）—— 首版与追认版共用同一份 */
function candidateFields(g: { agentId: string; kind: string; origin: string; ids: string[] }) {
  const rule = ruleOf(g.kind)
  const where = `${originLabel(g.origin)}${g.agentId ? ` · ${g.agentId}` : ''}`
  return {
    category: rule.category,
    summary: isRecipeKind(g.kind)
      ? `同类成功 ${g.ids.length} 次（${where}）· 做法：${recipeStepsOf(g.kind).join(' → ') || '直接回答（未用工具）'}`
      : `${rule.label} · 同类 ${g.ids.length} 次（${where}）`,
    strategy: rule.strategy,
    signals_match: [...new Set([rule.label, g.kind, ...rule.signals])],
    confidence: isRecipeKind(g.kind) ? CONFIDENCE_RECIPE : CONFIDENCE_LESSON,
    evidence: [...g.ids],
  }
}

/**
 * 提炼门槛（两档，故意不同）：
 *  - 教训 ≥2：一次踩坑很可能是偶发（模型抖动、网络断了），统计上要看见重复才成为规律；
 *  - 示范 ≥1：**有人刻意教了一遍**就是教材，等第二次同路子才提出来，用户那句
 *    「你教它一遍，它自己操作」就永远差一遍。幂等仍按 (agentId,做法签名) 收在同一条候选上，
 *    重复教不重产首版（增量走 reviseCandidates 追认）。
 */
export const MIN_EVIDENCE_LESSON = 2
export const MIN_EVIDENCE_RECIPE = 1

/**
 * 提炼：教训按 (agentId, failureKind)、示范按 (agentId, 做法签名) 归组，过各自门槛才产候选。
 * @param existingIds 已在候选文件里的 id（幂等：提炼过的不再产首版 —— 增量走 reviseCandidates 追认）
 * 输出确定性排序（条数 desc → id asc），便于断言与展示。
 */
export function consolidate(
  records: ExperienceRecord[] | null | undefined,
  existingIds: Iterable<string> = [],
  opt: { now?: () => number } = {},
): GeneCandidate[] {
  const seen = new Set<string>(existingIds || [])
  const groups = groupRecords(records)
  const now = opt.now ? opt.now() : Date.now()
  const created = new Date(now).toISOString().slice(0, 10)
  const out: GeneCandidate[] = []
  for (const g of groups.values()) {
    if (g.ids.length < (isRecipeKind(g.kind) ? MIN_EVIDENCE_RECIPE : MIN_EVIDENCE_LESSON)) continue
    const id = candidateId(g.agentId, g.kind)
    if (seen.has(id)) continue
    out.push({
      id,
      status: 'candidate',
      agentId: g.agentId,
      origin: g.origin,
      failureKind: g.kind,
      ...candidateFields(g),
      created,
      revision: 1,
    })
  }
  out.sort((a, b) => b.evidence.length - a.evidence.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}

/**
 * 追认：已提炼过的键，若**经验库里出现了现版没见过的同类记录** → 产出更新版本。
 * 语义：同 id 追加新行（读口按 id 取末条），revision+1、evidence = **经验库现状**（该键全量，
 * 不是与旧版的并集 —— 经验库是这组记录的真相源）、summary 次数刷新、
 * `lastEvidenceAt` 落时刻；`created` 保持首版（= 候选的出生日，不随追认漂移）。
 * 已采纳的候选同样追认（采纳态是读时由基因库同 id 命中推出的，不写死在候选里）——
 * 基因库本体 append-only 不改写，这里追的是「这条经验后来又犯了 N 次」这个事实。
 */
export function reviseCandidates(
  records: ExperienceRecord[] | null | undefined,
  existing: GeneCandidate[] | null | undefined,
  opt: { now?: () => number } = {},
): GeneCandidate[] {
  const groups = groupRecords(records)
  const now = opt.now ? opt.now() : Date.now()
  const at = new Date(now).toISOString()
  const out: GeneCandidate[] = []
  for (const c of Array.isArray(existing) ? existing : []) {
    if (!c || !c.id) continue
    const key = candidateKey(String(c.agentId || ''), String(c.failureKind || ''))
    const g = groups.get(key)
    if (!g) continue
    const prev = Array.isArray(c.evidence) ? c.evidence.map(String) : []
    if (!g.ids.some((id) => !prev.includes(id))) continue // 没有现版没见过的记录 → 不产追认版（幂等）
    out.push({
      ...c,
      ...candidateFields(g),
      created: c.created,
      revision: (Number(c.revision) || 1) + 1,
      lastEvidenceAt: at,
    })
  }
  out.sort((a, b) => b.evidence.length - a.evidence.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}

/** 候选 → 基因（采纳时用：剥掉候选态字段，只留基因库契约的字段） */
export function candidateToGene(c: GeneCandidate): {
  id: string
  category: string
  summary: string
  strategy: string
  signals_match: string[]
  confidence: number
  evidence: string[]
  created: string
} {
  return {
    id: c.id,
    category: c.category,
    summary: c.summary,
    strategy: c.strategy,
    signals_match: Array.isArray(c.signals_match) ? [...c.signals_match] : [],
    confidence: Math.min(0.5, Number(c.confidence) || 0),
    evidence: Array.isArray(c.evidence) ? [...c.evidence] : [],
    created: c.created,
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
 * · EMA 计量（对齐 EvoX evolver/assets/gene_stats.jsonl 的观测形状：
 *   `{key:'baseline:coding', domain, gene_id:null, tokens_ema, goal_ema, run_count, holdout:true}`
 * —— 唯一被 1:1 观测到的是**基线桶**；gene 桶的 key 写法（gene:<id>:<domain>）是本仓选择，如实记）
 * ═══════════════════════════════════════════════════════════════════════════ */

/** EMA 平滑系数（写死常量：0.3 —— 近 3~4 个样本主导，历史仍有分量；改它要同时改历史读数的可解释性） */
export const EMA_ALPHA = 0.3

/** 一条计量样本（落 .aziya/memory-state/gene-stats.jsonl，append-only：读口按 key 折叠出 EMA 现状） */
export interface GeneSample {
  at: string
  /** `gene:<id>:<domain>` 或 `baseline:<domain>`（基线 = 本轮装配过但零命中，对照组） */
  key: string
  /** 场景域：session / group / workflow（round 归组的颗粒度） */
  domain: string
  /** 归属助手（群成员 id / 会话绑定助手；无 = 空串） */
  agentId: string
  /** 命中的基因 id；空串 = 基线样本 */
  geneId: string
  /** 本轮计量成本（input+output tokens）；缺省 = 未知（如抛异常收尾拿不到 usage）→ 折叠时跳过成本更新 */
  tokens?: number
  /** 1 = 完成 / 0 = 失败或中断（二分，与 EvoX goal_ema 同口径） */
  goal: number
}

/** 折叠后的现状行（形状对齐 EvoX gene_stats 一条记录） */
export interface GeneStat {
  key: string
  domain: string
  gene_id: string | null
  tokens_ema: number
  goal_ema: number
  run_count: number
  /** 基线桶 = 留出组（EvoX 观测到的 baseline 记录 holdout:true，同口径） */
  holdout: boolean
}

/** 样本 key：有命中 → gene 桶；零命中 → 基线桶（域名进 key，与 EvoX baseline:<domain> 同形） */
export function geneSampleKey(domain: string, geneId?: string): string {
  const d = String(domain || '').trim() || 'unknown'
  const g = String(geneId || '').trim()
  return g ? `gene:${g}:${d}` : `baseline:${d}`
}

/** 原始输入 → 合规样本（非法一律 null；key 缺省由 domain+geneId 生成） */
export function normalizeGeneSample(
  input: Partial<GeneSample> | null | undefined,
  opt: { now?: () => number } = {},
): GeneSample | null {
  if (!input || typeof input !== 'object') return null
  const domain = String(input.domain || '').trim()
  if (!domain) return null
  const goal = Number(input.goal)
  if (goal !== 0 && goal !== 1) return null
  const geneId = String(input.geneId || '').trim()
  const tokensRaw = input.tokens
  let tokens: number | undefined
  if (tokensRaw !== undefined && tokensRaw !== null) {
    const t = Number(tokensRaw)
    if (!Number.isFinite(t) || t < 0) return null
    tokens = Math.round(t)
  }
  const now = opt.now ? opt.now() : Date.now()
  return {
    at: String(input.at || '').trim() || new Date(now).toISOString(),
    key: String(input.key || '').trim() || geneSampleKey(domain, geneId),
    domain,
    agentId: String(input.agentId || '').trim(),
    geneId,
    ...(tokens === undefined ? {} : { tokens }),
    goal,
  }
}

/**
 * 折叠：样本流 → 每 key 的 EMA 现状（确定性：按 at 升序、同刻按写入序）。
 *   goal_ema：每个样本都参与；tokens_ema：只吃带 tokens 的样本（未知成本不冒充 0）。
 *   首个样本即初值（EMA 无历史时才不需要凭空造起点）。
 */
export function foldGeneStats(samples: GeneSample[] | null | undefined, alpha = EMA_ALPHA): GeneStat[] {
  const a = Number.isFinite(alpha) && alpha > 0 && alpha <= 1 ? alpha : EMA_ALPHA
  const byKey = new Map<string, { stat: GeneStat; tokensSeen: number }>()
  const list = (Array.isArray(samples) ? samples : []).map((s, i) => ({ s, i }))
  list.sort((x, y) => (x.s.at < y.s.at ? -1 : x.s.at > y.s.at ? 1 : x.i - y.i))
  for (const { s } of list) {
    if (!s || !s.key) continue
    let e = byKey.get(s.key)
    if (!e) {
      e = {
        stat: {
          key: s.key,
          domain: s.domain,
          gene_id: s.geneId ? s.geneId : null,
          tokens_ema: 0,
          goal_ema: 0,
          run_count: 0,
          holdout: !s.geneId,
        },
        tokensSeen: 0,
      }
      byKey.set(s.key, e)
    }
    const st = e.stat
    if (st.run_count === 0) {
      st.goal_ema = s.goal
      if (typeof s.tokens === 'number') {
        st.tokens_ema = s.tokens
        e.tokensSeen = 1
      }
    } else {
      st.goal_ema = a * s.goal + (1 - a) * st.goal_ema
      if (typeof s.tokens === 'number') {
        st.tokens_ema = e.tokensSeen > 0 ? a * s.tokens + (1 - a) * st.tokens_ema : s.tokens
        e.tokensSeen += 1
      }
    }
    st.run_count += 1
  }
  const out = [...byKey.values()].map((e) => e.stat)
  out.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
  return out
}

/** 胶囊（EvoX evolver/assets/capsules.jsonl 的裁剪同形）：一次「采纳」的完整凭证包。
 *  EvoX 胶囊量的是它的 evolve run（带 diff/成本）；本仓可观测、可判据的等价事件 = 采纳：
 *  触发信号（候选的 signals_match）→ 决策（候选 → 基因）→ 产出（gene id / 落点 / 策略原文）
 *  → 凭证（evidence 记录 id 全量 + asset_id=内容 sha256）→ 效果（读口 join 现时 gene-stats）。 */
export interface Capsule {
  type: 'Capsule'
  id: string
  schema_version: number
  created_at: string
  /** 触发信号（候选 signals_match 原样） */
  trigger: string[]
  /** 产出的基因 id（= 候选 id） */
  gene: string
  summary: string
  /** 策略原文（对应 EvoX content） */
  content: string
  /** 保持 EvoX 的数组形状（本仓策略是单条整段 → 单元素） */
  strategy: string[]
  confidence: number
  /** 凭证：支撑该决策的经验记录 id 全量 */
  evidence: string[]
  agent_id: string | null
  /** 采纳落点：'global' 或助手 id */
  target: string
  /** 采纳时**还没有**效果读数 → score:null（不造分）；后续效果看 effectiveness（gene-stats join） */
  outcome: { status: 'adopted'; score: number | null }
  /** 采纳动作本身不烧 token（诚实 0；基因被任务使用的成本在 gene-stats 的 tokens_ema） */
  cost_tokens: number
  /** 内容 sha256（凭证指纹；由落盘层计算 —— 纯内核不引 node:crypto） */
  asset_id: string
  /** 采纳时的运行环境（平台/架构/node 版本）。EvoX env_fingerprint：在 Windows
 *   验证过的策略换平台未必成立；落盘带，可选 → 老胶囊无此字段仍可正常读。 */
  env_fingerprint?: { platform: string; arch: string; node_version: string }
  /** M4/影响半径（EvoX blast_radius 裁剪同形）。EvoX 实测量的是 evolve run 的 diff
   *  落盘（~/.evox/.../capsules.jsonl 现读 {"files":5,"lines":467}）；本仓采纳不产 diff，
   *  可观测的等价物 = 证据条数 + 触发信号数。采纳时刻固有属性（落盘带）；可选 → 老胶囊照读。 */
  blast_radius?: { records: number; signals: number }
  /** 读口 join 的现时计量（EvoX gene_stats 同字段名；落盘不带，读时算，无样本则为 null） */
  effectiveness?: { tokens_ema: number; goal_ema: number; run_count: number } | null
  /** ：读口 join 的 routing 复用计数（被自动装配命中 / 手动复用的次数；落盘不带，读时算 = 0 默认） */
  routed?: number
}

/**
 * 胶囊可见性（唯一实现；面板与装配口共用 —— 此前面板在 Board/群聊 store 各写一份）：
 * 有绑定助手 → 「无归属（全局）」∪「本助手名下」；无绑定（画布手工跑图等无身份场景）→ 全量。
 * 别人的私有胶囊不进本会话的池（串库防护同一条判据）。
 */
export function visibleCapsulesFor(capsules: Capsule[] | null | undefined, agentId?: string): Capsule[] {
  const me = String(agentId || '').trim()
  const list = Array.isArray(capsules) ? capsules.filter((c) => c && c.type === 'Capsule' && c.id) : []
  if (!me) return list
  return list.filter((c) => !c.agent_id || String(c.agent_id) === me)
}

/* ─── ：胶囊 routing 复用计量（「被复用 N 次」的唯一数据源）──────────────────
   装配口（capsule-loader）命中即登记 → 宿主回合收尾上报（HTTP / 群聊直写）→
   `.aziya/memory-state/capsule-routing.jsonl` 事件流 → 读口折叠成每枚计数。
   只数**真实发生的复用**：零命中不记（复用没有对照组，不像基因的基线桶）。 */
export interface CapsuleRoutingEvent {
  at: string
  /** 被复用的胶囊 id */
  capsuleId: string
  /** 场景域：session / group / workflow（与 gene-stats 的 domain 同口径） */
  domain: string
  /** 归属助手（群成员 id / 会话绑定助手；无 = 空串） */
  agentId: string
}

/** 原始输入 → 合规事件（capsuleId 与 domain 必填，非法一律 null；at 缺省补当前时刻） */
export function normalizeCapsuleRoutingEvent(
  input: Partial<CapsuleRoutingEvent> | null | undefined,
  opt: { now?: () => number } = {},
): CapsuleRoutingEvent | null {
  if (!input || typeof input !== 'object') return null
  const capsuleId = String(input.capsuleId || '').trim()
  if (!capsuleId) return null
  const domain = String(input.domain || '').trim()
  if (!domain) return null
  const now = opt.now ? opt.now() : Date.now()
  return {
    at: String(input.at || '').trim() || new Date(now).toISOString(),
    capsuleId,
    domain,
    agentId: String(input.agentId || '').trim(),
  }
}

/** 折叠：事件流 → 每枚胶囊的复用次数（按 capsuleId 计数；无事件的胶囊不出现 = 0） */
export function foldCapsuleRouted(events: CapsuleRoutingEvent[] | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !e.capsuleId) continue
    out[e.capsuleId] = (out[e.capsuleId] || 0) + 1
  }
  return out
}

/* ─── ：进化事件层（B-5 feedback_envelope 的落盘面）──────────────────────
   三类写点全在服务端（刻意不开 HTTP 写口 —— 事件是服务端自己的账，客户端只读）：
     consolidate（提炼：runCycle 成功有产出 / 失败记；零产出空转不记 —— 空转没有对照价值）
     adopt（采纳：候选 → 私有基因库；真正落库才记，幂等跳过不记 —— 与 noteAdopted 同口径）
     routed（胶囊复用：真落盘才记 —— 与 noteRouted 同口径）
   形状 {at, type, intent, genes_used, outcome}：intent 是写点生成的人读一句话（面板直显），
   genes_used 涉及的基因/胶囊 id（consolidate 恒空），outcome = success|failure（failure 必带 error）。
   normalize 在这（纯函数），IO 在 evolution-events-store（与 capsule-routing-store 同分工）。 */
export type EvolutionEventType = 'consolidate' | 'adopt' | 'routed' | 'hygiene'

/** B-5（）反馈包：consolidate 本轮提炼的维度读数。
 *  写点现算、随事件落盘 —— 区别于 `effectiveness`/`routed` 那类「落盘不带、读时 join」的读数：
 *  反馈是这一轮事件的固有属性，不随读口变，故落盘带上（旧事件无此字段仍可正常读）。
 */
export interface FeedbackEnvelope {
  version: number
  produced: number
  revised: number
  records: number
  /** 本轮涉及的失败类别（候选 failureKind 去重；零产出 = 空） */
  failure_kinds: string[]
  /** 新候选平均置信度（0–0.5 口径；零产出 = 0） */
  mean_confidence: number
}

/** M4/事件准入账本（EvoX admission_ledger 裁剪同形）。原形实测（~/.evox/.../events.jsonl）：
 *  {run_id, session_id, turn_id, model_name, outcome_status, outcome_score, items:[{recall_id,
 *  kind, source_world, status, selected, validation_status}]}。本仓事件没有 run/session/turn，
 *  等价物 = 一轮的触发来源与入选输入；六格全可选 → 老事件无此格照读（缺字段走默认）。
 *  validation_status 缺省 not_run（EvoX 现网 1147 条唯一取值）。 */
export interface EventAdmission {
  /** 本轮涉及的主输入 id（候选/胶囊 id；EvoX items[].recall_id 等价物） */
  recall_id?: string
  /** 输入类：experience / candidate / capsule / hygiene（白名单外原样带，读口不判） */
  kind?: string
  /** 触发来源：timer / manual / api / session / group / workflow（写点自述） */
  provenance?: string
  /** 本轮成本（诚实缺省 = 没量；EvoX cost{tokens} 同形） */
  cost?: { tokens?: number; ms?: number }
  /** 入选输入条数（本轮真正参与提炼的条数；EvoX items[].selected 同名） */
  selected?: number
  /** 验证态：not_run / passed / failed（缺省 not_run） */
  validation_status?: 'not_run' | 'passed' | 'failed'
}

export interface EvolutionEvent {
  at: string
  type: EvolutionEventType
  /** 一句话人读意图（写点生成，面板直显） */
  intent: string
  /** 涉及的基因 / 胶囊 id（consolidate 恒空数组） */
  genes_used: string[]
  outcome: 'success' | 'failure'
  /** 失败原因（outcome=success 时不带） */
  error?: string
  /** B-5：本轮提炼的维度读数（consolidate 写点生成；可选向后兼容） */
  feedback_envelope?: FeedbackEnvelope
  /** M4/：事件准入账本（写点能带就带；可选向后兼容，读口缺省零值不造分） */
  admission?: EventAdmission
}

const EVOLUTION_EVENT_TYPES: readonly string[] = ['consolidate', 'adopt', 'routed', 'hygiene']
const EVOLUTION_OUTCOMES: readonly string[] = ['success', 'failure']

/** B-5：从提炼产出现算反馈包（纯内核，零 I/O；落盘带）。produced/revised 为写点已有候选数组，
 *  records 为经验流水数 —— 三者都是本轮事件的固有读数，现算落盘。 */
export function buildFeedbackEnvelope(
  produced: GeneCandidate[] | null | undefined,
  revised: GeneCandidate[] | null | undefined,
  records: number,
): FeedbackEnvelope {
  const ps = Array.isArray(produced) ? produced.filter((c) => c && c.id) : []
  const rs = Array.isArray(revised) ? revised.filter((c) => c && c.id) : []
  const confs = ps.map((c) => Math.min(0.5, Number(c.confidence) || 0))
  const sum = confs.reduce((a, b) => a + b, 0)
  return {
    version: 1,
    produced: ps.length,
    revised: rs.length,
    records: Math.max(0, Math.round(Number(records) || 0)),
    failure_kinds: [...new Set(ps.map((c) => String(c.failureKind || '')).filter(Boolean))],
    mean_confidence: ps.length ? sum / ps.length : 0,
  }
}

/** 读入的 feedback_envelope 逐项回落默认（坏档兜底；非对象 → null 不造半条）。 */
function feedbackEnvelopeOf(raw: unknown): FeedbackEnvelope | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const failureKinds = Array.isArray(r.failure_kinds)
    ? (r.failure_kinds as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
    : []
  const mean = Number(r.mean_confidence)
  return {
    version: 1,
    produced: Math.max(0, Math.round(Number(r.produced) || 0)),
    revised: Math.max(0, Math.round(Number(r.revised) || 0)),
    records: Math.max(0, Math.round(Number(r.records) || 0)),
    failure_kinds: failureKinds,
    mean_confidence: Number.isFinite(mean) && mean >= 0 && mean <= 1 ? mean : 0,
  }
}

/** 读入的 admission 逐格回落默认（坏值拒收该格不造半条；非对象 → null 不造格）。
 *  validation_status 非法值按缺省 not_run 处理 —— 与 EvoX 现网唯一取值同口径。 */
function admissionOf(raw: unknown): EventAdmission | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const str = (v: unknown): string | undefined => {
    const s = String(v ?? '').trim()
    return s || undefined
  }
  const nonNeg = (v: unknown): number | undefined => {
    const n = Math.floor(Number(v))
    return Number.isFinite(n) && n >= 0 ? n : undefined
  }
  const vs = String(r.validation_status || '')
  const VALIDATION: readonly string[] = ['not_run', 'passed', 'failed']
  const costRaw = r.cost && typeof r.cost === 'object' ? (r.cost as Record<string, unknown>) : null
  const tokens = costRaw ? nonNeg(costRaw.tokens) : undefined
  const ms = costRaw ? nonNeg(costRaw.ms) : undefined
  const out: EventAdmission = {}
  const recall = str(r.recall_id)
  if (recall) out.recall_id = recall
  const kind = str(r.kind)
  if (kind) out.kind = kind
  const prov = str(r.provenance)
  if (prov) out.provenance = prov
  if (tokens !== undefined || ms !== undefined) out.cost = { ...(tokens !== undefined ? { tokens } : {}), ...(ms !== undefined ? { ms } : {}) }
  const selected = nonNeg(r.selected)
  if (selected !== undefined) out.selected = selected
  out.validation_status = (VALIDATION.includes(vs) ? vs : 'not_run') as EventAdmission['validation_status']
  return out
}

/** 原始输入 → 合规事件。type / intent / outcome / at 任一缺失或非法拒收（事件由写点完整生成，不容半条入账）；error 仅 failure 保留 */
export function normalizeEvolutionEvent(input: Partial<EvolutionEvent> | null | undefined): EvolutionEvent | null {
  if (!input || typeof input !== 'object') return null
  const type = String(input.type || '')
  if (!EVOLUTION_EVENT_TYPES.includes(type)) return null
  const intent = String(input.intent || '').trim()
  if (!intent) return null
  const outcome = String(input.outcome || '')
  if (!EVOLUTION_OUTCOMES.includes(outcome)) return null
  const at = String(input.at || '').trim()
  if (!at) return null
  const genesUsed = Array.isArray(input.genes_used) ? input.genes_used.map((x) => String(x || '').trim()).filter(Boolean) : []
  const fe = feedbackEnvelopeOf(input.feedback_envelope)
  const adm = admissionOf(input.admission)
  return {
    at,
    type: type as EvolutionEventType,
    intent,
    genes_used: genesUsed,
    outcome: outcome as EvolutionEvent['outcome'],
    ...(outcome === 'failure' && String(input.error || '').trim() ? { error: String(input.error).trim() } : {}),
    ...(fe ? { feedback_envelope: fe } : {}),
    ...(adm ? { admission: adm } : {}),
  }
}

/** 折叠：事件流 → 每类计数（读口 byType；零事件类型也出现 = 0，形状稳定） */
export function foldEvolutionEvents(
  events: EvolutionEvent[] | null | undefined,
): Record<EvolutionEventType, number> {
  const out: Record<EvolutionEventType, number> = { consolidate: 0, adopt: 0, routed: 0, hygiene: 0 }
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || !EVOLUTION_EVENT_TYPES.includes(String(e.type || ''))) continue
    out[e.type as EvolutionEventType] += 1
  }
  return out
}