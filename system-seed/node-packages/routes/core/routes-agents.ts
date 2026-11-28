// @ts-nocheck
/**
 * routes-agents.ts — 助理域 + 模型目录 + 用户档案 + J4 演示数据路由 (mock/server.ts handle 链拆出)
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 机械变换: 1) return send( → return rsend(;
 * 2) `if (!agentMetaOr404(id, res)) return` → `return true` (已自发 404 = 已处理);
 * 3) `memoryEntrySeq++` → nextMemoryEntrySeq() (server.ts 侧 let 计数器, 经助手保自增语义)。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
// 落点常量收口 runtime-data.ts（宪法 §4：data/ 路径只在一处定义）
import { USER_PROFILE_FILE, AI_RULES_PROJECT_FILE, AI_RULES_USER_FILE, mediaAbsOf } from '../../../src/core-runtime-data.ts'
import { removeAgentDoc, buildAgentBundle, applyAgentBundle, normalizeAgentConfig } from '../../agent/core/agent-store.ts'
// ：性格坐标随列表透出（漂移态唯一读口在 personality-store，列表只读附带）
import { readPersonality } from '../../memory/core/memory-personality-store.ts'
import { deriveAgentId, englishNameOfAgentDoc } from '../../agent/core/agent-id.ts'
// 记忆检索 v2（吸收自 IcesyAgent lib/memory/memory-search.ts 结构语义）：判据只住 lib 一份，
// 三层（主档/近期日记/冷归档）在本文件同扫 —— 日记层读口 loadMemoryDaily/loadMemoryArchive
// 与 loadMemory 同源（memory-file-store），不在这里重抄读盘。
// distillDeepMemory（2026-10-24 蒸馏）：async 执行体 —— handle 链是同步判真，走「异步自发响应」
// 模式（与 routes-skills install-url 同款：发起后 return true，结果稍后 rsend 回同一响应）。
import { distillDeepMemory, loadMemoryArchive, loadMemoryDaily } from '../../memory/core/memory-file-store.ts'
import { maybeAutoDistill, autoRound } from '../../memory/core/memory-governance.ts'
import { assembleMemorySectionWithStats } from '../../memory/core/memory-assembly.ts'
import { searchMemoryEntries } from '../../memory/core/memory-search.ts'
import { MEMORY_AUTO_DISTILL_MIN, MEMORY_CLOSE_FLUSH_MIN } from '../../memory/core/memory-decay.ts'
// M5（）记忆召回读数：按 q 召回到真实命中才入账（零命中不记），落 .aziya/memory-state/memory-recall.jsonl
import { recordRecallBestEffort } from '../../memory/core/memory-recall-store.ts'
// P2（2026-11-13）：删助手时收掉它的常驻 shell（owner 键优先取 agentId）
import { killPersistentShell } from '../../../src/core-persistent-shell.ts'
// 谱系归档（对齐 DSH subagent-archive-lineage）：删助手 = 它派过的分身全档归档
import { archiveSubAgentsOf, listSubAgents } from '../../agent/core/agent-subagent-tree.ts'
// 诊断面读共享板状态（只读；对齐 DSH subagent-dsh-sdk-diagnostic 的谱系/板读数）
import { loadTeamBoard, listTeamMembers } from '../../../src/core-shared-team-store.ts'
// Batch 4（）：记忆读数/遗忘域路由——挂在助手域 handle 链内，同一条 ctx 共用 roster
// 与 memory 读写 store；不新开端点、不新增节点/端口/边。判据只住 lib/memory-search.ts 一份。
import { handleMemoryRoutes } from './routes-memory.ts'
// 「接管后漏答」那句措辞的唯一源（解除响应与到期 WS 推送共用，抄两份就会长出不一致的说法）
// normalizeTakeoverImages 同侧共用：投件与开机水合必须用同一个 url 谓词（两份迟早漂移）
import { unansweredNoteText, assignTakeoverTones, takeoverControllerKey, normalizeTakeoverImages } from '../../takeover/core/takeover.ts'
// 接管者登记处（）：口令核对与档案档只有这一份实现 —— 续期、按身份接管、改档案
// 若各写一份「查表比哈希」，那三份迟早对同一个人给出不同答案。
// `viewTakeover`（）：面向界面/推送的接管视图**只能从这里出** —— 它负责把登记表里的
// 当前显示名盖上去（改名即时生效），裸 `takeovers.viewOf(` 在 mock 层出现就是第二条发旧名字的路。
import {
  registerController, listControllers, controllerView, verifyController, touchAcquired,
  patchController, removeController, clampToProfileSeconds, viewTakeover,
} from '../../takeover/core/takeover-registry.ts'
/**
 * 接管代发在群里的链路（）：从**内存里的频道**现算，不新开端点、不落第二份活动账。
 * 读的就是消息自带的 `origin` 标记（代发当时写进去的那份），所以界面上「他在哪些群做过什么」
 * 与聊天记录不可能对不上 —— 另记一份表迟早和真相分叉（§0 硬规则 2）。
 */
function groupTrailOf(channels, agentId: string, leaseId: string) {
  if (!Array.isArray(channels) || !agentId) return { scope: 'all', items: [] }
  const items = []
  for (const ch of channels) {
    const hits = (ch?.messages || []).filter((m) => m && m.origin && m.origin.kind === 'external_control'
      && String(m.origin.agentId || '') === String(agentId)
      && (!leaseId || String(m.origin.leaseId || '') === leaseId))
    if (!hits.length) continue
    const last = hits[hits.length - 1]
    items.push({
      channel: String(ch.name || ''),
      count: hits.length,
      lastAt: last.timestamp || '',
      lastBody: String(last.body || '').slice(0, 120),
    })
  }
  // 有活租约 ⇒ 只报这次接管干的事（那才是「他现在在做什么」）；没有 ⇒ 报历史并如实标是历史
  return { scope: leaseId ? 'current-lease' : 'all', items: items.sort((a, b) => b.count - a.count).slice(0, 8) }
}

/**
 * 待答长轮询的等待者（拆「一问一答」的另一半）。
 * 住在路由模块而不是内核里：内核刻意零 I/O 零计时器（takeover.ts 头注②③，有锁钉着
 * 「不许出现 `setTimeout(`」），而这是一件 HTTP 传输层的事 —— 它要碰的是 res 与计时。
 * 两条投件路（浏览器交件、群聊分流）都调 `wakeTakeoverWaiters`，所以他不必再靠自己问。
 */
const pendingWaiters = new Map<string, Set<{ resolve: (items: unknown[]) => void; timer: unknown }>>()

/** 有新待答 ⇒ 叫醒这位助手名下所有在等的请求（无人在等就是空操作，零成本） */
export function wakeTakeoverWaiters(agentId: string, items: unknown[] = []): void {
  const set = pendingWaiters.get(String(agentId || ''))
  if (!set || !set.size) return
  const list = [...set]
  set.clear()
  for (const w of list) {
    clearTimeout(w.timer)
    w.resolve(items)
  }
}

/** 长轮询上限（比 5s 的界面轮询长得多，又短到不会让一个断线的进程内请求永久挂着） */
const WAIT_MAX_MS = 60_000

/** 等下一次到达；到点没等到就回当前这份（空表 + waitedMs，让调用方知道是真等过） */
function waitForPending(agentId: string, budgetMs: number, readNow: () => unknown[]): Promise<{ items: unknown[]; waitedMs: number }> {
  const startedAt = Date.now()
  const now = readNow()
  if (now.length) return Promise.resolve({ items: now, waitedMs: 0 })
  const key = String(agentId || '')
  return new Promise((resolve) => {
    const box = pendingWaiters.get(key) || new Set()
    pendingWaiters.set(key, box)
    // 挂计时器前先注册进 box：否则 timer 回调里拿不到自己，摘不干净（每等一次漏一只就长出一座坟）
    const w = {
      resolve: (items: unknown[]) => { box.delete(w); resolve({ items, waitedMs: Date.now() - startedAt }) },
      timer: setTimeout(() => {
        box.delete(w)
        if (!box.size) pendingWaiters.delete(key)
        resolve({ items: readNow(), waitedMs: Date.now() - startedAt })
      }, Math.min(Math.max(0, budgetMs), WAIT_MAX_MS)),
    }
    box.add(w)
    // 挂进 box 之后再复查一次：两次读之间正好到了一条的话，只靠 timer 就要白等到超时
    const late = readNow()
    if (late.length) wakeTakeoverWaiters(key, late)
  })
}


/** agents 域路由; 命中并已发送响应返回 true */
export function handleAgentRoutes(ctx) {
  const { method, path, q, res, send, json, agents, agentConfigs, channelTicker, takeovers, broadcastTakeover, kbDocs, MEDIA_ROOT, MEDIA_URL_PREFIX, AGENT_HOME_ROOT, GLOBAL_KB_ROOT, persistAgents, persistAgentHome, agentMetaOr404, deepMerge, isPlainObj, loadMemory, persistMemory, normalizeMemoryEntry, MAX_MEMORY_ENTRIES, nextMemoryEntrySeq, cleanupAgentFromChannels } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }
  /**
   * 落盘并**如实转达结果**（，2026-09-27）：坏档会被 `writeAgentDoc` 硬拒，
   * 而拒写之后仍回 `{ok:true}` 就是假成功 —— 用户在档案卡上看到「已自动保存」，
   * 盘上那份却一个字节没变，重启即回退。返回 true = 已经回了 409，调用方直接 return。
   */
  const persistOr409 = (id: string) => {
    const err = persistAgentHome(id)
    return err ? rsend(res, 409, { ok: false, error: `未落盘：${err}`, saved: false }) : false
  }
  let am

  // Batch 4（）：记忆读数/遗忘域路由早分流 —— 挂在助手域 handle 链入口，
  // 让 /api/memory/* 最早被分流，不会被下面 agents 域的正则误吞（例如 /api/agents 字面量匹配）。
  if (handleMemoryRoutes(ctx)) return true

  // ---- agents ----
  if (method === 'GET' && path === '/api/agents') {
    // -4 (S4)：派单说明书视图透出 —— 真相源仍是 agentConfigs（config PUT 深合并持久），
    // 列表只读附带，前端一次请求拿全 roster，免 N+1 逐员 GET config 构建派单段。
    // -8 (S8)：status 徽标 = ticker 内核 busyMembers() 引用计数（唯一真相源，不另立计数）。
    // 接管（2026-09-27）：takeover 视图随名册一并透出 ⇒ 全仓 9 处头像面零额外请求就能长出借角标，
    // 且复用 agent store 现成的 30s TTL + `openaziya:agents-updated` 即时刷新通道。
    const busyNow = new Set(channelTicker.busyMembers())
    const list = agents.map((a) => ({
      ...a,
      publicDescription: String((agentConfigs[a.id] || {}).publicDescription || ''),
      status: busyNow.has(a.id) ? 'busy' : 'idle',
      takeover: viewTakeover(takeovers, a.id),
      // ：性格坐标（三轴 + generation；漂移态读口随列表透出 —— 助手列表看得见「聊久了会变」）
      personality: readPersonality(a.id),
    }))
    // 接管分色（用户 2026-09-28「颜色区分按接管人来区分：同个接管多个 = 同一个颜色，
    // 另一个 agent 才是另外的颜色」）：档位按**接管人**分配，再映射到各自的助手 ——
    // 同一接管人麾下多位助手同色、不同接管人之间不撞档。全员档位在**这一处**算清后盖进各自的
    // takeover 视图，前端 9 个身份面只读不改（§0 硬规则 2）。
    const tones = assignTakeoverTones(
      list.filter((a) => a.takeover.active).map((a) => ({
        agentId: String(a.id),
        controllerKey: takeoverControllerKey(takeovers.get(String(a.id))),
      })),
    )
    for (const a of list) if (a.takeover.active) a.takeover.tone = tones.get(String(a.id))
    return rsend(res, 200, { agents: list })
  }

  // 模型目录（退役）：原先回一份 8 项手抄演示清单（GPT-4o / Claude / 通义千问…，还把 'qwen'
  // 的 provider 写成 'ollama'），而它的客户端 `lib/agents.ts modelsList` 全仓零消费者 = 死端点。
  // 与 那两条死 GET 同口径：410 + 指路，而不是继续拿演示名冒充「这些模型可用」。
  if (method === 'GET' && path === '/api/models') {
    return rsend(res, 410, {
      ok: false,
      error: 'GET /api/models 已退役（它回的是内置演示模型名，不是你的模型服务）',
      use: 'GET /api/providers/summary —— 清单走 lib/provider-models.ts 的 modelGroupsFromSummary（真配置 + 真拉取）',
    })
  }

  // 用户档案
  // : 用户资料真实读写（原为写死的演示文案 —— 又一处"假数据"）
  if (method === 'GET' && path === '/api/user-profile') {
    let doc: any = {}
    try { doc = JSON.parse(fs.readFileSync(USER_PROFILE_FILE, 'utf-8')) } catch { /* 首次无文件 */ }
    return rsend(res, 200, { content: doc.content || '', name: doc.name || '', yuan: doc.yuan || '' })
  }
  if (method === 'PUT' && path === '/api/user-profile') {
    try {
      const dir = pathMod.dirname(USER_PROFILE_FILE)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(USER_PROFILE_FILE, JSON.stringify({ name: json?.name || '', content: json?.content || '', yuan: json?.yuan || '' }, null, 2))
      return rsend(res, 200, { ok: true })
    } catch (e) { return rsend(res, 200, { ok: false, error: String(e) }) }
  }

  // 行为规则（Trae 吸收第一刀，2026-11-01）：两份 markdown 出盘上正文，渲染唯一实现在
  // llm-call/rules-loader.ts，本端点只做「读文件」，不拼提示词（同一事实只在一处定义）。
  // 无文件 = 空串（不自动创建 —— 没写规则就是没有规则，程序不替人编）。
  if (method === 'GET' && path === '/api/ai-rules') {
    const readRule = (file: string): string => {
      try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
    }
    return rsend(res, 200, {
      project: readRule(AI_RULES_PROJECT_FILE),
      user: readRule(AI_RULES_USER_FILE),
    })
  }

  // ── J4: 数据图表视图示例数据 ──
  if (method === 'GET' && path === '/api/dashboard/charts') {
    return rsend(res, 200, {
      cards: [
        { id: 'c1', title: '月度销售额', unit: '万元', value: 128.5, delta: 12.3, trend: 'up',
          bars: [42, 55, 48, 67, 71, 88, 95, 102, 88, 110, 121, 128] },
        { id: 'c2', title: '活跃用户', unit: '万', value: 34.2, delta: -3.1, trend: 'down',
          bars: [30, 31, 33, 32, 34, 36, 35, 33, 32, 34, 35, 34] },
        { id: 'c3', title: '转化率', unit: '%', value: 5.8, delta: 0.4, trend: 'up',
          bars: [4.1, 4.3, 4.6, 4.9, 5.0, 5.2, 5.1, 5.4, 5.6, 5.5, 5.7, 5.8] },
      ],
    })
  }

  // ── J4: 代码审查视图示例数据 ──
  if (method === 'GET' && path === '/api/code-review') {
    return rsend(res, 200, {
      files: [
        { name: 'src/utils/format.ts', issues: 2 },
        { name: 'src/api/client.ts', issues: 0 },
        { name: 'src/components/Card.vue', issues: 1 },
      ],
      diff: [
        { file: 'src/utils/format.ts', type: 'modified',
          hunks: [
            { oldStart: 12, lines: [
              { no: 12, kind: 'ctx', text: 'export function formatMoney(v: number) {' },
              { no: 13, kind: 'del', text: '  return "$" + v.toFixed(2)' },
              { no: 13, kind: 'add', text: '  return "¥" + v.toFixed(2)' },
              { no: 14, kind: 'ctx', text: '}' },
            ] },
          ] },
      ],
      checklist: [
        { id: 'r1', label: '未使用变量已清理', checked: true },
        { id: 'r2', label: '错误处理覆盖边界情况', checked: false },
        { id: 'r3', label: '关键路径已补充单元测试', checked: false },
      ],
    })
  }

  // ── J4: 模型对比视图示例数据 ──
  if (method === 'GET' && path === '/api/model-compare') {
    return rsend(res, 200, {
      models: [
        { id: 'm1', name: 'GPT-4o', vendor: 'OpenAI', score: 92, latency: 820, cost: 5.0,
          tags: ['多模态', '强推理'] },
        { id: 'm2', name: 'Claude 3.5', vendor: 'Anthropic', score: 90, latency: 940, cost: 3.0,
          tags: ['长上下文', '代码'] },
        { id: 'm3', name: 'Gemini 1.5', vendor: 'Google', score: 87, latency: 760, cost: 1.5,
          tags: ['长上下文', '多模态'] },
      ],
    })
  }

  // 助理详情配置（合并 agents 基础字段 + agentConfigs 详情）
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/config$/))) {
    const id = decodeURIComponent(am[1])
    const base = agents.find((a) => a.id === id)
    if (!base) return rsend(res, 404, { error: 'agent not found' })
    if (method === 'GET') {
      const cfg = agentConfigs[id] || {}
      // S4（V5）：不再有「兼容存量顶层 style」的展开技巧 —— 顶层孤儿键已在
      // 启动扫描（scanAgentHomes）与每次写盘（writeAgentDoc）两侧归一进 `agent` 块，
      // 所以响应里 `agent: {...roster, ...cfg.agent}` 就是唯一真相，读侧无需再兜底。
      return rsend(res, 200, {
        ...cfg,
        agent: { ...base, ...(cfg.agent || {}) },
      })
    }
    if (method === 'PUT') {
      // : 深合并 —— 只传部分嵌套字段不再抹掉其余嵌套字段
      // S4: 合并后立即归一（原先只处理 style 一个键的特例随之删除），
      // 内存态与磁盘态同形 → 不存在「盘上干净、内存里还留着旧顶层值」的窗口。
      agentConfigs[id] = normalizeAgentConfig(deepMerge(agentConfigs[id] || {}, json || {})).config
      if (json.agent && isPlainObj(json.agent)) Object.assign(base, json.agent)
      if (persistOr409(id)) return true
      return rsend(res, 200, { ok: true })
    }
  }
  // S3 (V4): 整档案**导出包** —— 档案 + 配置 + 私有知识库 md + 头像字节。
  // 旧导出在前端现场拼 `{...roster, config}`：`yuan` 只是 `/media/...` 相对路径，
  // 换 data 根即指向空文件，也没有知识库 → 「导出」无法配套「导入」。此处一次给全。
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/export$/)) && method === 'GET') {
    const id = decodeURIComponent(am[1])
    const base = agents.find((a) => a.id === id)
    if (!base) return rsend(res, 404, { error: 'agent not found' })
    const bundle = buildAgentBundle({
      meta: base,
      config: agentConfigs[id] || {},
      knowledge: kbDocs.filter((d) => d.owner === id),
      mediaAbs: mediaAbsOf,
      mediaUrlPrefix: MEDIA_URL_PREFIX,
    })
    // 角色卡吸收（2026-10-24，IcesyAgent character-card 白名单携带「可选记忆」）：
    // 记忆随包走（旧客户端读到未知字段会忽略 = 只是不带记忆，不炸）；技能是全局根 + 启用状态
    // 模型，per-agent 打包在 Aziya 不成立，如实不带。
    const mem = loadMemory(`agent:${id}`)
    if (mem.entries.length) bundle.memory = { key: `agent:${id}`, entries: mem.entries }
    return rsend(res, 200, bundle)
  }
  // S3 (V4): **导入** = 整包落盘（agent.json/config.json/头像/知识库）+ 并入内存态。
  // id（= 英文名文件夹）撞车不覆盖既有助手：applyAgentBundle 自动改派 -2/-3… 并回报 renamedFrom 供界面提示。
  if (path === '/api/agents/import' && method === 'POST') {
    const r = applyAgentBundle(json, {
      takenIds: agents.map((a) => a.id),
      agentsRoot: AGENT_HOME_ROOT,
      kbGlobalRoot: GLOBAL_KB_ROOT,
    })
    if (!r.ok || !r.meta) return rsend(res, 200, { ok: false, error: r.error || '导入失败' })
    agents.push(r.meta)
    agentConfigs[String(r.meta.id)] = r.config || {}
    for (const d of r.knowledge || []) kbDocs.push(d)
    // 角色卡吸收：包内可选记忆随新 id 落她自己的格子（撞车改派后跟新 id，不跟包内旧 id）。
    // 条目过 normalizeMemoryEntry 归一（老包/手编包的形状兜底），空/坏如实不带。
    let memoryCount = 0
    if (isPlainObj(json?.memory) && Array.isArray(json.memory.entries)) {
      const newId = String(r.meta.id)
      const entries = json.memory.entries
        .map((e: unknown, i: number) => normalizeMemoryEntry(e, i))
        .filter(Boolean)
      if (entries.length) {
        persistMemory({ key: `agent:${newId}`, updatedAt: Date.now(), entries })
        memoryCount = entries.length
      }
    }
    return rsend(res, 200, {
      ok: true,
      agent: r.meta,
      renamedFrom: r.renamedFrom || '',
      knowledge: (r.knowledge || []).length,
      avatar: !!r.avatarWritten,
      memory: memoryCount,
    })
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/identity$/))) {
    const id = decodeURIComponent(am[1])
    if (!agentMetaOr404(id, res)) return true
    if (!agentConfigs[id]) agentConfigs[id] = {}
    if (method === 'PUT') {
      agentConfigs[id].identity = json.content || ''
      if (persistOr409(id)) return true
      return rsend(res, 200, { ok: true })
    }
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/ishiki$/))) {
    const id = decodeURIComponent(am[1])
    if (!agentMetaOr404(id, res)) return true
    if (!agentConfigs[id]) agentConfigs[id] = {}
    if (method === 'PUT') {
      agentConfigs[id].ishiki = json.content || ''
      if (persistOr409(id)) return true
      return rsend(res, 200, { ok: true })
    }
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/pinned$/))) {
    const id = decodeURIComponent(am[1])
    if (!agentMetaOr404(id, res)) return true
    if (!agentConfigs[id]) agentConfigs[id] = {}
    if (method === 'PUT') {
      agentConfigs[id].pins = Array.isArray(json.pins) ? json.pins : []
      if (persistOr409(id)) return true
      return rsend(res, 200, { ok: true })
    }
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/experience$/))) {
    const id = decodeURIComponent(am[1])
    if (!agentConfigs[id]) agentConfigs[id] = {}
    if (method === 'GET') return rsend(res, 200, { content: '' })
  }
  // : 助手记忆真接口（对齐 nodes/memory/node.json 声明的 api_endpoint，此前是死端点）
  //   GET    ?key=…|?agentId=…  → { content, entries }（platform-29 B3：entries 为归一形状，过期条目已过滤）
  //   POST   { key|agentId, text|content, kind?, ttl? } → 追加一条（超 200 条滚动丢弃最旧）
  //   DELETE ?key=…|?agentId=…  → 清空
  if (path === '/api/agent/memory') {
    const agentId = String(q.get('agentId') || json?.agentId || '').trim()
    const key = String(q.get('key') || json?.key || (agentId ? `agent:${agentId}` : '')).trim() || 'session_memory'
    // A（Icesy）自动蒸馏触发口：turn（关本轮）/ close（收档折叠）
    if (path === '/api/agent/memory' && method === 'POST' && (q.get('autoRound') || json?.autoRound)) {
      const mode = String(q.get('autoRound') || json?.autoRound || 'close')
      try {
        return rsend(res, 200, { round: autoRound(agentId, { now: undefined, roll: mode === 'close', minUndistilled: MEMORY_CLOSE_FLUSH_MIN }) })
      } catch {
        return rsend(res, 200, { ok: false, error: 'auto_round_failed' })
      }
    }
    if (method === 'GET') {
      const m = loadMemory(key)
      // 记忆检索 v2（2026-10-24 吸收）：`?q=关键词` → 三层同扫排序命中。
      // 加在**同一条口**上（不新开端点）：无 q 参数响应形状一字不动，旧调用零感知。
      const query = String(q.get('q') || '').trim()
      if (query) {
        const hits = searchMemoryEntries(
          [
            { source: 'long-term', entries: m.entries },
            { source: 'daily', entries: loadMemoryDaily(key) },
            { source: 'archive', entries: loadMemoryArchive(key) },
          ],
          query,
        )
        if (hits.length) {
          recordRecallBestEffort([{ kind: 'hit', at: Date.now(), agentId: agentId || null, key, query, hits: hits.length }])
        }
        return rsend(res, 200, {
          ok: true,
          key,
          agentId: agentId || null,
          shared_bucket: !!agentId && !key.startsWith('agent:'),
          q: query,
          hits,
          // content = 命中正文按分数序拼接，喂给只会读 content 的旧消费方（执行器/注入面）
          content: hits.map((h) => h.entry.content).join('\n'),
        })
      }
      return rsend(res, 200, {
        ok: true,
        key,
        // 落点如实说：带了 agentId 但 key 不是 `agent:` 前缀 ⇒ 读到的是**全应用共用**的那一格，
        // 不是这位助手本人的长期记忆。不说出来，调用方会把「共用格是空的」读成「她没有记忆」。
        agentId: agentId || null,
        shared_bucket: !!agentId && !key.startsWith('agent:'),
        updatedAt: m.updatedAt,
        content: m.entries.map((e) => e.content).join('\n'),
        entries: m.entries,
      })
    }
    if (method === 'POST') {
      const text = String(json?.text ?? json?.content ?? json?.value ?? '').trim()
      if (!text) return rsend(res, 400, { error: 'text required' })
      const m = loadMemory(key)
      const now = Date.now()
      // M5 () 重要度 0..1；缺/非数/越界由 normalize 走默认 0（兼容不传）
      const newEntry = normalizeMemoryEntry(
        { content: text, created: now, kind: json?.kind, ttl: json?.ttl, importance: json?.importance, id: `m-${now}-${nextMemoryEntrySeq()}` },
        m.entries.length,
      )
      if (!newEntry) return rsend(res, 400, { error: 'text required' })
      m.entries.push(newEntry)
      if (m.entries.length > MAX_MEMORY_ENTRIES) m.entries = m.entries.slice(-MAX_MEMORY_ENTRIES)
      m.updatedAt = now
      persistMemory(m)
      // A（Icesy）写路径自动蒸馏：未蒸沉淀账 ≥ 阈值即触发，失败不影响本次保存
      if (key.startsWith('agent:')) {
        try { maybeAutoDistill(key, { minUndistilled: MEMORY_AUTO_DISTILL_MIN }) }
        catch { }
      }
      return rsend(res, 200, { ok: true, entries: m.entries.length, entry: newEntry })
    }

    if (method === 'DELETE') {
      persistMemory({ key, updatedAt: Date.now(), entries: [] })
      return rsend(res, 200, { ok: true })
    }
  }
  // 记忆段直取口（单聊前端「调前」用）：返回 section + 读数（含四维丢弃），由前端写进 system_prompt；
  // 服务器侧同装配口径（含 forgotten.json 治理），不碰 LLM 请求处理（零改）。
  if (path === '/api/agent/memory/section' && method === 'GET') {
    const agent = String(q?.get('agent') || q?.get('agentId') || '').trim()
    const query = String(q?.get('q') || '').trim()
    const out = assembleMemorySectionWithStats(agent, { query, now: () => Date.now(), agentConfigs })
    return rsend(res, 200, { ok: true, agent, section: out.section, stats: out.stats })
  }
  // 深度记忆蒸馏（2026-10-24 吸收自 IcesyAgent deep-memory 的 LLM 步，接既有 execLlm 链）：
  //   POST /api/agent/memory/distill?key=…|?agentId=… → 取未蒸馏且未退场的条目（≤40/批）送 LLM
  //   拆元事实+标签 → 并进 deep.jsonl（distilledAt 水位线，重复点幂等）。
  //   handle 链同步判真 ⇒ 异步自发响应：先发起，结果稍后回同一响应（与 install-url 同款）。
  if (path === '/api/agent/memory/distill' && method === 'POST') {
    const agentId = String(q.get('agentId') || json?.agentId || '').trim()
    const key = String(q.get('key') || json?.key || (agentId ? `agent:${agentId}` : '')).trim() || 'session_memory'
    void (async () => {
      try {
        const r = await distillDeepMemory(key)
        rsend(res, 200, { ...r, key })
      } catch (e) {
        rsend(res, 500, { ok: false, distilled: 0, remaining: 0, error: e instanceof Error ? e.message : String(e), key })
      }
    })()
    return true
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/set-primary$/)) && method === 'POST') {
    const id = decodeURIComponent(am[1])
    if (!agents.some((a) => a.id === id)) return rsend(res, 404, { error: 'agent not found' })
    agents.forEach((a) => (a.isPrimary = a.id === id))
    // 主助手标记横跨全员 → 逐个写文档（只刷 isPrimary 变更者）
    // 任何一个的档案落不了盘都必须说出来：内存里改了、盘上没改 = 重启就回退（）
    const errs = persistAgents()
    return rsend(res, 200, { ok: !errs.length, agents, ...(errs.length ? { error: `部分助手档案未落盘（原档保留）：${errs.join(' ; ')}` } : {}) })
  }
  // 名册排序（复刻参考项目「助手卡片堆拖拽排序」，2026-09-25）：整表 PUT，order 落各 agent.json 顶层。
  // 必须排在 `/api/agents/:id` 之前 —— 否则 'order' 会被当成一个助手 id。
  if (method === 'PUT' && path === '/api/agents/order') {
    const ids = Array.isArray(json?.ids) ? json.ids.map(String) : []
    if (!ids.length) return rsend(res, 400, { ok: false, error: 'ids 必填（完整名册顺序）' })
    const byId = new Map(agents.map((a) => [String(a.id), a]))
    const unknown = ids.filter((id) => !byId.has(id))
    if (unknown.length) return rsend(res, 400, { ok: false, error: `未知助手 id: ${unknown.join(', ')}` })
    // 未点名的按原序补尾（前端拖拽只给整表，但并发新建时不因漏项丢助手）
    const tail = agents.map((a) => String(a.id)).filter((id) => !ids.includes(id))
    const next = [...ids, ...tail].map((id) => byId.get(id))
    next.forEach((a, i) => { a.order = i })
    agents.length = 0
    agents.push(...next)
    const orderErrs = persistAgents()
    return rsend(res, 200, { ok: !orderErrs.length, ids: next.map((a) => String(a.id)), ...(orderErrs.length ? { error: `排序未全部落盘（原档保留）：${orderErrs.join(' ; ')}` } : {}) })
  }
  // ── 接管者登记处（）────────────────────────────────────────────────────
  // 为什么挂在这个模块：接管面的 REST 路由本来就住这里，而登记口令的判据（续期、按身份接管、
  // 档案四键）也全在这一带被消费 —— 分两个模块就要把判据传过去，那是 §0 硬规则 2 的反面。
  // 边界要说准（写进响应里让调用方读得到，别只写在注释里）：口令**只存哈希**，读到这份文档
  // 也不等于拿到口令；而「改档案 / 撤销登记」是人的管理动作，本后端没有角色分档（§2.12 那笔欠账），
  // 所以这两个写口与其余 REST 一样只受那把全局令牌保护 —— **不要把这条说成「口令保护了档案」**。
  if ((am = path.match(/^\/api\/takeover\/controllers(?:\/([^/]+))?$/))) {
    const cid = am[1] ? decodeURIComponent(am[1]) : ''
    if (method === 'GET' && !cid) return rsend(res, 200, { ok: true, controllers: listControllers() })
    if (method === 'POST' && !cid) {
      const r = registerController({
        name: json?.name, kind: json?.kind, id: json?.id, note: json?.note, profile: json?.profile,
        app: json?.app, version: json?.version,
      })
      if (!r.ok) return rsend(res, r.badRequest ? 400 : 409, { ok: false, error: r.reason })
      if (r.existing) {
        // 同一个软件第二次登记 ⇒ 同一条记录、**不再发一次口令**（发第二次就是把「只给一次」作废）
        return rsend(res, 200, {
          ok: true, controller: r.controller, token: null, existing: true,
          note: `软件「${r.controller.name}」已在册（id ${r.controller.id}）—— 同一软件无论哪个版本都是这一条。`
            + '口令只在首次登记那一次给出：请用你存着的那份；确实丢了就 DELETE 这一条再 POST 登记（id 不变，口令换新的）。',
        })
      }
      return rsend(res, 200, {
        ok: true, controller: r.controller, token: r.token,
        note: '口令只在这一次响应里出现（盘上只有哈希，没有找回口）：把它存进你自己那边的配置。'
          + '此后接管带 controllerId + token 即可免填名字，续期也只认这个身份 —— 别人拿你的 id 续不走你的约。'
          + '⚠ 别每次会话另起一个名字：报你所在的软件（app="Qoder" / "Trae" / "Claude Code"），'
          + '同一软件的各版本都会落回同一条登记。',
      })
    }
    if (method === 'PATCH' && cid) {
      // ：这一格从「只改档案」扩成三键 —— 改名与备注归用户（登记仍归接管者自己）。
      // 响应仍**不带 tokenHash**：改了名字不该把口令带出来（既有锁盯着这条）。
      const r = patchController(cid.toLowerCase(), { name: json?.name, note: json?.note, profile: json?.profile })
      if (!r.ok) return rsend(res, r.badRequest ? 400 : 409, { ok: false, error: r.reason })
      return rsend(res, 200, {
        ok: true, controller: r.controller, changed: r.changed,
        // 改名到底改了什么：面向界面的读数即刻换称呼，而盘上那份接管快照与已落盘的历史痕**不动**
        note: r.changed.includes('name')
          ? '显示名已改：正在进行的接管与名册即刻用新名；接管当时落盘的那份留痕保持旧名（历史不被改名重写）。'
          : undefined,
      })
    }
    if (method === 'DELETE' && cid) {
      const r = removeController(cid.toLowerCase())
      if (!r.ok) return rsend(res, 400, { ok: false, error: r.reason })
      return rsend(res, 200, {
        ok: true, removed: r.removed,
        // 「删除」容易被读成「把人踢出去」，而它不是：口令失效而已，那条约仍然 leaseId 可续、
        // 人类可解。这句话不写出来，下一次界面就是替用户做一个他没同意的决定。
        note: '该接管者的口令与档案已撤销；**已发出的租约不受影响**（凭据是 leaseId，解除仍然归人）。',
      })
    }
    return rsend(res, 405, { ok: false, error: `接管者登记处不支持 ${method}${cid ? ` /${cid}` : ''}` })
  }

  // ── 接管（takeover）：外部 agent「进入某位助手的身体」代替它说话 ──
  // 租约语义与三条设计决定（不落盘 / leaseId 只解决归属不是安全边界 / 人类无条件解除）
  // 写在 runtime/multi-agent/takeover.ts 头注里，这里只做参数消毒 + 状态机调用 + 如实响应。
  // 「以该助手身份发言」不另开口子：走 POST /api/channels/<名>/messages 带 asAgent + takeover，
  // 于是消息的落盘 / WS 广播 / 未读计数与人类发言完全同路（§1.6 人机同一契约）。
  if ((am = path.match(/^\/api\/agents\/([^/]+)\/takeover(?:\/(renew|reply|inbound))?$/))) {
    const id = decodeURIComponent(am[1])
    const sub = am[2]
    // 拼错助手名不能静默成功：接管一个不存在的人 = 什么都没接管却回了 ok
    if (!agents.some((a) => String(a.id) === id)) return rsend(res, 404, { ok: false, error: `助手不存在: ${id}` })

    if (method === 'POST' && !sub) {
      const ctrl = (json && typeof json.controller === 'object' && json.controller) ? json.controller : {}
      // ：登记身份 + 口令 是**第二条凭据路，不是替代**。带着它 ⇒ 名字与 kind 从登记处取，
      // 时长与模式先过他登记的档案档；不带 ⇒ 原样自报（未登记的照旧能接管，只是「他自己」
      // 这个概念还不存在 ⇒ 第二次续期只能出示 leaseId）。响应里如实说走的是哪条。
      const claimedId = String(ctrl.id || json?.controllerId || '').trim().toLowerCase()
      const claimedToken = String(ctrl.token || json?.token || '').trim()
      const wantName = String(ctrl.name || json?.controllerName || json?.name || '')
      const wantKind = String(ctrl.kind || json?.controllerKind || 'rest')
      let regEntry
      // 只带 controllerId 而不带口令 ⇒ 不许悄悄当成登记身份（那正是 批评过的「身份即凭据」），
      // 也不拦 —— 未登记接管者是既有语义。只在响应的 `registered:false` 里说实话。
      if (claimedToken) {
        if (!claimedId) return rsend(res, 400, { ok: false, error: '带 token 就必须带 controllerId（口令是登记时给那位接管者的，不是通用钥匙）' })
        const v = verifyController(claimedId, claimedToken)
        // 口令不对 = 403（你是谁我们认出来了，但不是这个人）；参数没填全 = 400
        if (!v.ok) return rsend(res, 403, { ok: false, error: v.reason })
        regEntry = v.entry
      }
      // ：他报了一个已登记的 id 但没出示口令 ⇒ **显示名仍取登记那一份**（自报的名字作废）。
      // 这不是给他登记身份 —— 档案档与「凭口令续自己的约」仍然只认上面那条 `regEntry`；
      // 而是因为用户在界面上改过名，让「谁在借她的口」由登记表说了算，比由调用方现场编一个
      // 字符串诚实（界面这条路本来就没有口令，它才挑得出登记条目 —— 见 Board.vue 那张表单）。
      const namedEntry = regEntry || (claimedId ? controllerView(claimedId) : null)
      const profile = regEntry?.profile || {}
      // 模式：他给的 > 他登记的缺省 > 内核缺省。档案名单外的模式**当场拒**（400 = 你填错了），
      // 不是悄悄换成允许的某个 —— 把「你不许用协作」读成「你会拿到代答」是替他做了决定。
      const wantMode = json?.mode ?? profile.defaultMode
      if (Array.isArray(profile.allowModes) && profile.allowModes.length
        && !profile.allowModes.includes(wantMode)) {
        return rsend(res, 400, {
          ok: false,
          error: `接管者「${regEntry.id}」的档案不允许模式「${String(wantMode || '（缺省）')}」—— 可用：${profile.allowModes.join(' / ')}`,
        })
      }
      // 时长：申请值先过档案上限。申请超过上限 ⇒ 拒并点名上限，**不夹给他一个更短的**：
      // 他以为自己占了 3 小时而实际 1 小时，那条路上他会在错误的时刻回来发现约已经没了。
      const wantSeconds = Number(json?.ttlSeconds) > 0 ? Math.floor(Number(json.ttlSeconds)) : undefined
      if (wantSeconds !== undefined && Number.isFinite(Number(profile.maxTtlSeconds)) && wantSeconds > Number(profile.maxTtlSeconds)) {
        return rsend(res, 400, {
          ok: false,
          error: `申请的 ${wantSeconds} 秒超过接管者「${regEntry.id}」档案的 maxTtlSeconds=${profile.maxTtlSeconds} —— 请缩短时长，或让人在界面上调那份档案`,
        })
      }
      const grantedSeconds = clampToProfileSeconds(profile.maxTtlSeconds, wantSeconds ?? profile.defaultTtlSeconds)
      const r = takeovers.acquire(id, {
        controller: {
          id: regEntry?.id ?? claimedId,
          name: namedEntry?.name ?? wantName,
          // kind 也要跟着「名字是从哪来的」走：那条路（只报已登记 id、不出示口令）里
          // `namedEntry` 就是登记表那一条，而按软件登记（v1.5.7）的条目 name **就是软件名**。
          // 只带名字不带 kind ⇒ 内核那道「软件名不许当接管者」的闸会把自己登记过的条目拒掉
          // （2026-10-24 实测：controllerId:"qoder" 不带 token ⇒ 400「请写你自己 agent 的名字」，
          //  而那个名字是我们从登记表取的 —— 拒因还在指责任务方填错）。
          kind: regEntry?.kind ?? namedEntry?.kind ?? wantKind,
        },
        note: String(json?.note || ''),
        ttlMs: grantedSeconds !== undefined ? grantedSeconds * 1000 : undefined,
        // 模式**原样透传**给内核判（不在这里抄第二份名单）：未知名与已注册但未接线的模式，
        // 内核回 badRequest ⇒ 走下面那条已有的 400 通路，拒因里带着可用名单与去向。
        mode: wantMode,
      })
      // 名字/参数不合格 = 400（你填错了），已被他人接管 = 409（等一下/请人解除）——
      // 把前者报成 409 会把人往「等会儿重试」上引（）
      if (!r.ok) return rsend(res, r.badRequest ? 400 : 409, { ok: false, error: r.reason, takeover: viewTakeover(takeovers, id) })
      const l = r.data
      // 计数：凡是报了一个已登记 id 的接手都点一次（读数不是凭据，见 registry 的 acquireCount 注释）
      if (namedEntry) touchAcquired(String(namedEntry.id))
      // 推一把：外部发起的接管不该等用户侧名册 30s TTL 才显形（）
      if (broadcastTakeover) broadcastTakeover(id, viewTakeover(takeovers, id), { takenOver: true })
      // leaseId 只在这一次响应里给出：它是持有者凭据，之后任何读口都不再外带
      return rsend(res, 200, {
        ok: true, agentId: id, leaseId: l.leaseId, controller: l.controller, note: l.note,
        acquiredAt: l.acquiredAt, expiresAt: l.expiresAt, takeover: viewTakeover(takeovers, id),
        // ：这次是**凭什么**接上的约，说出来。没登记的人续期只能靠 leaseId 这一条，
        // 而界面/手册都要能把这句话讲给他听（所以两条都带在响应里，不靠对方猜）。
        registered: !!regEntry,
        ...(regEntry ? {} : {
          hint: namedEntry
            ? `本次没出示口令 ⇒ 按「${namedEntry.name}」的登记名接管，但**档案档不生效**（时长上限 / 可用模式 / 群发 / 不请自来都不查表），续期只能带这次给的 leaseId。`
              + '要用上那份档案 ⇒ 接管时带上登记时给过的口令（没有找回口，丢了就重新登记）。'
            : '本次按自报身份接管（未出示登记口令）：续期只能带这次给的 leaseId。'
              + '想「注册一次、以后免填、只续自己的约」⇒ POST /api/takeover/controllers',
        }),
      })
    }

    if (method === 'POST' && sub === 'renew') {
      if (!takeovers.get(id)) return rsend(res, 404, { ok: false, error: `${id} 当前没有有效租约可续（已过期或从未接管）` })
      const leaseId = String(json?.leaseId || '')
      const wantTtl = Number(json?.ttlSeconds) > 0 ? Math.floor(Number(json.ttlSeconds)) * 1000 : undefined
      // 两条凭据路：出示本次租约凭据（leaseId，语义与 2026-09-29 之前逐字相同），
      // 或出示**登记身份 + 口令**（，用户：「已经注册的 Agent 能自己续他自己的约…
      // 他不可能去续约其他人的」）。两条都不给 ⇒ 400 说清给哪两种，而不是含糊的 403。
      let r
      if (leaseId) {
        // 持 leaseId 续期同样受那位接管者的档案上限约束。只在上面的「身份+口令」那条路查，
        // 就成了「先按档案接一小时、再拿 leaseId 续两小时」—— 上限形同虚设（本轮实测发现）。
        const held = takeovers.get(id)
        const reg = held?.controller?.id ? controllerView(held.controller.id) : null
        const cap = Number(reg?.profile?.maxTtlSeconds)
        if (reg && wantTtl !== undefined && Number.isFinite(cap) && cap > 0 && wantTtl > cap * 1000) {
          return rsend(res, 400, { ok: false, error: `申请的 ${Math.round(wantTtl / 1000)} 秒超过接管者「${reg.id}」档案的 maxTtlSeconds=${cap}` })
        }
        r = takeovers.renew(id, leaseId, wantTtl)
      } else if (json?.controllerId) {
        const v = verifyController(json.controllerId, json.token)
        if (!v.ok) return rsend(res, 403, { ok: false, error: v.reason })
        // 档案上限同样管续期 —— 只管第一次的话，「最长能占多久」会在第二次续期时被绕过
        const cap = Number(v.entry.profile?.maxTtlSeconds)
        if (wantTtl !== undefined && Number.isFinite(cap) && cap > 0 && wantTtl > cap * 1000) {
          return rsend(res, 400, { ok: false, error: `申请的 ${Math.round(wantTtl / 1000)} 秒超过接管者「${v.entry.id}」档案的 maxTtlSeconds=${cap}` })
        }
        r = takeovers.renewByController(id, v.entry.id, wantTtl)
      } else {
        return rsend(res, 400, { ok: false, error: '续期要出示凭据：本次接管的 leaseId，或登记时的 controllerId + token 二者其一' })
      }
      if (!r.ok) return rsend(res, r.badRequest ? 400 : 403, { ok: false, error: r.reason })
      // 续期改了 expiresAt ⇒ 界面的倒计时得立刻跟上（此前只有接管/代答/解除三处推，
      // 于是「他续了约而你的剩余时长还在往下走」看着像续期没生效）
      if (broadcastTakeover) broadcastTakeover(id, viewTakeover(takeovers, id), { renewed: true })
      return rsend(res, 200, { ok: true, expiresAt: r.data.expiresAt, takeover: viewTakeover(takeovers, id) })
    }

    // 浏览器交件（单聊接管）：她正被代持 ⇒ 这条不该由她自己答，投待答收件箱。
    // 频道用 channel 名、单聊用 `session:<会话id>` 作键 —— 同一个收件箱两套来源，
    // 接管者从 pending 里就能分辨这话是从群里来的还是会话里来的。
    if (method === 'POST' && sub === 'inbound') {
      if (!takeovers.get(id)) return rsend(res, 409, { ok: false, error: `${id} 当前未被接管，这条本该由她自己回答` })
      const sessionId = String(json?.sessionId || '').trim()
      if (!sessionId) return rsend(res, 400, { ok: false, error: 'sessionId 不能为空（代答要回到她来的那个会话）' })
      const body = String(json?.body ?? '')
      if (!body.trim()) return rsend(res, 400, { ok: false, error: 'body 为空，没有可转交的内容' })
      // ui-61: 图片随件走。控制器拿到的 url 有两种正当形状：已上传的 `/media/…`
      // 与未上传的 `data:image/…;base64`（后者不落盘但本轮看得见）。两者都没有的条目
      // **不静默吞**：计数回给调用方，浏览器据此在系统条里说出来（§1.6 送达才算送到）。
      // 谓词收进 takeover.ts 的 normalizeTakeoverImages 单点 —— 开机水合读同一份，
      // 否则「投件时判合格、重启后判不合格」会让同一封待答在两次进程里长得不一样。
      const { images: imgs, dropped: imagesDropped } = normalizeTakeoverImages(json?.images)
      takeovers.enqueue(id, { channel: `session:${sessionId}`, from: 'user', body, ...(imgs.length ? { images: imgs } : {}) })
      // 门铃（**与 enqueue 同一段同步代码里**，中间隔一个 await 就会让等待者读到旧表）：
      // ① 朝 WS 广播「名下有新待答」，② 叫醒本机在长轮询里等的请求。此前投完就结束，
      // 于是接管者只能自己定时来问 —— 用户说的「一问一答」就是这么锁出来的。
      // 载荷刻意只到视图（里面有 pendingCount），**不带正文**：WS 是全量广播无订阅模型
      // （④ 那笔未收口的账），正文走 GET 凭凭据取。
      if (broadcastTakeover) broadcastTakeover(id, viewTakeover(takeovers, id), { hasPending: true })
      wakeTakeoverWaiters(id, takeovers.pending(id))
      return rsend(res, 200, {
        ok: true, agentId: id, sessionId,
        ...(imgs.length ? { images: imgs.length } : {}),
        ...(imagesDropped ? { imagesDropped } : {}),
        takeover: viewTakeover(takeovers, id),
      })
    }

    // 控制器回话：进**出件箱**等浏览器取（浏览器才是会话文档的唯一写者，服务端直接
    // 写 data/sessions/ 会被它下一轮整档 PUT 覆盖 —— 见 takeover.ts 的 TakeoverOutbound 注）。
    // ：`initiate:true` = 主动发起（还没有会话也投得出去）—— 浏览器据此为该助手新建单聊会话。
    if (method === 'POST' && sub === 'reply') {
      const held = takeovers.get(id)
      if (!held) return rsend(res, 409, { ok: false, error: `${id} 当前未被接管，代答无处归属` })
      if (!String(json?.leaseId || '').trim() || held.leaseId !== String(json.leaseId)) {
        return rsend(res, 403, { ok: false, error: 'leaseId 不匹配：不是本次接管的持有者' })
      }
      // 档案档：不许「不请自来」（四键里的 allowInitiate）。判据取**租约上的 controller.id**
      // 去查登记表 —— 而不是查这次请求带没带口令：代答的凭据本来就是 leaseId，
      // 拿它查到的身份才与「这句是谁说的」同源。没登记的人不受此档限制（默认不收紧，同 b）。
      if (json?.initiate === true) {
        const reg = controllerView(held.controller.id)
        if (reg && reg.profile.allowInitiate === false) {
          return rsend(res, 403, {
            ok: false,
            error: `接管者「${reg.id}」的档案不允许主动发起（allowInitiate=false）—— 代答照旧可以，`
              + '要放开请人在「设置 · 接管」里改这份档案',
          })
        }
      }
      const r = takeovers.enqueueOutbound(id, {
        sessionId: String(json?.sessionId || ''),
        body: String(json?.body ?? ''),
        initiate: json?.initiate === true,
        title: String(json?.title || ''),
        // 过程流：kind:'process' = 控制者还在干这一回合（工具卡、进展），其余（含缺省）
        // = 定稿正文。改判：两者在界面上**不再是两种形状** —— 都是她的一条普通助手消息，
        // kind 只决定浏览器「并进当前回合」还是「另起一条并定稿」。形状归一在 enqueueOutbound。
        // /：toolCall(单件，兼容) / toolCalls(一批) / thinking / usage 原样交给内核归一，
        // 浏览器并进那条消息的同名字段 → 复用未接管路径那套 ToolCallCard / 思考折叠行 / Usage 胶囊。
        kind: json?.kind === 'process' ? 'process' : undefined,
        tool: String(json?.tool || ''),
        toolCall: json?.toolCall,
        toolCalls: json?.toolCalls,
        thinking: json?.thinking,
        usage: json?.usage,
        // 逐轮与逐字：轮号决定这条并进轨迹的第几轮，delta 决定叙述是「续写」还是「另起一段」。
        // 原样交给内核归一 —— 非法值在那里整条拒并点名，不在这里先夹一次（两份判据迟早漂）。
        turn: json?.turn,
        delta: json?.delta,
      })
      if (!r.ok) return rsend(res, 400, { ok: false, error: r.reason })
      // 代答已进出件箱 ⇒ 通知浏览器立刻来取（否则要等下一轮 5s 轮询才上屏）
      if (broadcastTakeover) broadcastTakeover(id, viewTakeover(takeovers, id), { hasOutbound: true })
      // 没带 sessionId 的条目走的是"主动发起"路 —— 浏览器现在会把她名下**最丰富的那条会话**
      // 找出来复用（不再每次开一个新窗口，2026-09-28 用户实测「开了好多会话、每个只回一句」），
      // 但控制器该知道正解：先查会话、后续带上 id，别把 initiate 当默认。
      const noSession = !String(json?.sessionId || '').trim()
      return rsend(res, 200, {
        ok: true, agentId: id, at: r.data.at, takeover: viewTakeover(takeovers, id),
        ...(noSession ? {
          hint: '本条未带 sessionId ⇒ 按"主动发起"投递（浏览器复用该助手名下的既有会话）。' +
            '后续请带 sessionId：GET /api/sessions/store 后按 meta.launchAgentId === ' + JSON.stringify(id) + ' 找她名下的会话',
        } : {}),
      })
    }

    if (method === 'GET') {
      const held = takeovers.get(id)
      const wantDrain = q?.get('drain') === '1'
      /** 两个方向的队列各自取走：`drain=1` 是接管者取走待答，`drainOutbound=1` 是浏览器取走代答。
       *  混成一个参数会造成「浏览器一轮询就把控制器还没看的提问清空」这类难查的互相偷件。 */
      const bodyOf = (pending, outbound, extra) => {
        const view = viewTakeover(takeovers, id)
        return {
        ok: true, agentId: id, takeover: view,
        // 对外形状刻意不含 leaseId（凭据不外泄给界面），只给可展示的归属与时间。
        // 名字与上面那份视图**同源**：同一份响应里两个字段说两件不同的事就是假话（改名之后必现）。
        controller: held ? { name: view.controllerName || held.controller.name, kind: held.controller.kind, id: held.controller.id } : null,
        note: held ? held.note : '',
        acquiredAt: held ? held.acquiredAt : 0,
        expiresAt: held ? held.expiresAt : 0,
        pending,
        outbound,
        // ：他在群里借她的口干过什么，跟着这份读数一起给（界面不必自己扫频道）。
        // 没把 channels 传进来的宿主（例如既有单测的内存替身 ctx）⇒ 空表 + scope:'all'，
        // 不报错也不编一份活动出来。
        groupTrail: groupTrailOf(ctx.channels, id, held ? held.leaseId : ''),
        ...extra,
        }
      }
      // 长轮询：接管者不必再自己定时来问 —— 挂着等到真有新东西为止（上限 60s）。
      // 等待期间**不取件**：半途 drain 会把「等到了吗」与「我拿走了」两件事混成一件，
      // 而这两个问题必须能各自否定（到点没等到 ⇒ 空表 + waitedMs，调用方知道是真等过）。
      const waitMs = Math.min(Math.max(0, Number(q?.get('wait')) || 0), WAIT_MAX_MS)
      if (waitMs > 0) {
        waitForPending(id, waitMs, () => takeovers.pending(id)).then(({ items, waitedMs }) => {
          const pending = wantDrain ? takeovers.pending(id, { drain: true }) : items
          const outbound = takeovers.outbound(id, { drain: q?.get('drainOutbound') === '1' })
          try {
            send(res, 200, bodyOf(pending, outbound, { waitedMs }))
          } catch { /* 客户端已断开：这次等待的结果没人要了，但绝不炸掉整个进程 */ }
        })
        return true
      }
      return rsend(res, 200, bodyOf(
        takeovers.pending(id, { drain: wantDrain }),
        takeovers.outbound(id, { drain: q?.get('drainOutbound') === '1' }),
        {},
      ))
    }

    if (method === 'DELETE') {
      const leaseId = String((json && json.leaseId) || q?.get('leaseId') || '')
      // 空 leaseId = 人类在界面上点「解除接管」，无条件放行（这条不对称是安全底线）
      const r = takeovers.release(id, leaseId || undefined)
      if (!r.ok) return rsend(res, 403, { ok: false, error: r.reason })
      const after = viewTakeover(takeovers, id)
      // 漏答必须当场说出来：'pass' 已把 bookmark 推过那批消息，解除后她本人不会再回答它们。
      // 不把这件事摆到响应里，就是「我接管了一下又放开，结果那条问题被悄悄吞了」。
      const unanswered = after.pendingCount || 0
      if (broadcastTakeover) broadcastTakeover(id, after, { takenOver: false, unanswered })
      return rsend(res, 200, {
        ok: true, agentId: id,
        released: r.released ? { controllerName: r.released.controller.name, acquiredAt: r.released.acquiredAt } : null,
        takeover: after,
        unanswered,
        unansweredNote: unansweredNoteText(unanswered),
      })
    }
  }
  // 子代理诊断面（对齐 DSH subagent-dsh-sdk-diagnostic）：谱系树 + 团队板读数，一条只读口。
  // ?agentId= 过滤某位助手的分身；不带 = 全部。分身行带谱系字段（preset/depth/archived/终态）。
  if (path === '/api/agents/subagents' && method === 'GET') {
    const agentId = q.get('agentId') || ''
    const subs = listSubAgents(agentId || undefined, 100).map((n) => ({
      id: n.id,
      kind: n.kind,
      status: n.status,
      description: n.description,
      agentId: n.agentId ?? null,
      sessionId: n.sessionId ?? null,
      jobId: n.jobId ?? null,
      childId: n.childId ?? null,
      depth: n.depth ?? 0,
      preset: n.preset ?? null,
      archived: n.archived === true,
      startedAt: n.startedAt,
      endedAt: n.endedAt ?? null,
      stopReason: n.stopReason ?? null,
    }))
    const board = loadTeamBoard()
    const { members } = listTeamMembers()
    return rsend(res, 200, {
      ok: true,
      count: subs.length,
      subagents: subs,
      team: {
        enabled: board.doc.mode.enabled,
        tasks: Object.values(board.doc.tasks).length,
        byStatus: Object.values(board.doc.tasks).reduce<Record<string, number>>((acc, t) => {
          acc[t.status] = (acc[t.status] || 0) + 1
          return acc
        }, {}),
        messages: Object.keys(board.doc.messages).length,
        unread: Object.values(board.doc.messages).filter((m) => m.consumedAt === 0).length,
        members,
        ...(board.error ? { error: board.error } : {}),
      },
    })
  }
  if ((am = path.match(/^\/api\/agents\/([^/]+)$/))) {
    const id = decodeURIComponent(am[1])
    if (method === 'DELETE') {
      const idx = agents.findIndex((a) => a.id === id)
      if (idx === -1) return rsend(res, 404, { error: 'agent not found' })
      // P2（2026-11-13）：删助手 = 收掉它以 agentId 为 owner 的常驻 shell（§1.4）
      killPersistentShell(id)
      // 谱系归档（对齐 DSH subagent-archive-lineage）：删助手 = 它派过的分身全档归档
      archiveSubAgentsOf(id, 'agent')
      agents.splice(idx, 1)
      delete agentConfigs[id]
      // : 删除 = 摘内存 + 连「家」一起拆（data/agents/<id>/ 含 config/knowledge/
      // memory/skills 等助手私有资产；用户删助手即要整户清）。文档不在了 → 重启不复活。
      try { removeAgentDoc(id, AGENT_HOME_ROOT) } catch (e) { console.error('[mock] 助手目录清理失败:', id, String(e)) }
      // 2026-09-28 真机实测：删探针助手后 takeover-state.json 的 outboxes 里还留着它的代答
      // （没人认领的出件箱 + 一条只能等 TTL 自然到期的租约）。名册里已经没有这个人了，
      // 这两样都不该继续占盘 —— 删助手即忘掉它的全部接管态。
      try { takeovers.forget(id) } catch (e) { console.error('[mock] 接管态清理失败:', id, String(e)) }
      // P1①（复刻 IcesyAgent cleanupAgentFromChannels）：删助手 ≠ 频道里还挂着幽灵 ——
      // 摘成员 / 解散孤频道 / 清已读光标与通话记录。读数如实带进响应（动了几个频道、
      // 解散了哪几个），「删了但群聊里还看得见它」这种假成功从根上断掉。
      let gc: { touched: number; dissolved: string[] } = { touched: 0, dissolved: [] }
      try { gc = cleanupAgentFromChannels(id) } catch (e) { console.error('[mock] 群聊善后失败:', id, String(e)) }
      return rsend(res, 200, { ok: true, ...(gc.touched ? { channelsCleaned: gc.touched, channelsDissolved: gc.dissolved } : {}) })
    }
  }
  if (method === 'POST' && path === '/api/agents') {
    // 续（用户「文件夹用英文名命名，界面只显示中文名」）：
    // 英文名是**必填项** —— 请求体 `englishName` 优先，其次显示名自带 ASCII 段（夏梓亚Aziya → aziya）。
    // 旧行为无 id 时生成 `agent-<base36>` 机器码（agent-mu9pcce3 即其产物，可读性差、名实脱节）
    // → 取消兜底，取不到英文名直接 400，由界面提示用户补填。
    const english = englishNameOfAgentDoc(json)
    const id = deriveAgentId(english, agents.map((a) => a.id))
    if (!id) return rsend(res, 400, { ok: false, error: '缺少英文名：界面名可用中文，但英文名（= 文件夹名）须由字母/数字组成，如 Aziya' })
    const newAgent = {
      id,
      name: json.name || '新助理',
      // 英文名 = 文件夹名 = id（冲突加 -2 时一并跟随，保证三者恒等）
      englishName: id,
      yuan: json.yuan || '🤖',
      isPrimary: false,
      // ：新建助手不再写死 'gpt-4o' —— 那是把一份手抄演示名落到用户档案盘上，而这个名字
      // 大概率不在她的模型服务里。留空 = 「未指定，跟随全局默认」，后端本来就支持这个态
      // （server.ts 的 llmIdentityOf 会如实记「档案未设 agent.chatModel ⇒ 由后端默认兜底」）。
      chatModel: typeof json.chatModel === 'string' ? json.chatModel.trim() : '',
    }
    agents.push(newAgent)
    agentConfigs[id] = {
      agent: { name: newAgent.name, englishName: id, yuan: newAgent.yuan, chatModel: newAgent.chatModel },
      identity: json.identity || '',
      ishiki: json.ishiki || '',
      pins: [],
      memory: { enabled: true },
      experience: { enabled: false },
      skills: { enabled: [] },
      knowledge: { enabled: true },
      // 新建助手默认不关任何工具。此前三方都往 disabled 里塞一个 'workflow'，而注册表里
      // 从来没有这件工具 —— 那条 disabling 一直在空转（界面还显示成「已关 1 项」）。
      // 工作流驱动能力的真名是 workflow_* 四件，名册唯一真相源见 runtime/executors/tool-catalog.ts。
      tools: { disabled: [] },
    }
    // : 新建即落盘（旧实现只写整包 agents.json，初始 config 停留在内存 ——
    // 重启前不碰任何写路由的话，identity/ishiki 初值即丢）。
    // persistAgentHome 内部 writeAgentById → 建齐主目录（platform-26「助手之家」契约：
    // data/agents/<id>/{knowledge,skills,memory,experience,sessions}），旧 ensureAgentHome 冗余已删。
    if (persistOr409(id)) return true
    return rsend(res, 200, { ok: true, agent: newAgent })
  }

  return false
}
