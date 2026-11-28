/**
 * routes-run.ts — 机器调用面的 REST 端点（§2.7 落点：一域一份的 *-run.ts 到此为止）。
 * 端点（**只读 + 运行 + 受控调参/布局，增删节点/连线/布局仍禁**）：GET /api/run/capabilities · POST /api/run/workflow ·
 * POST /api/run/node · GET /api/run/state · GET /api/run/inspect（调参前必读，含 version）· POST /api/run/params ·
 * GET /api/run/blueprints（蓝图 defs 只读清单）。不注册 /api/run/graph、/api/run/nodes 之类写图端点；不复活 POST /api/prompt——
 * platform-05 改判后它仍回 410（人用路径 = 前端 executeGraph）。边界：§2.7 的 B1 原为「只读 + 运行」（机器盲写会毁掉
 * 人正在画的画布），用户 2026-10-02 / 10-05 重新裁定开了 /api/run/params 窄口与节点级保留键 position / collapsed
 * （可逆操作，非结构改图）——别按旧文档理解。三道闸（baseVersion 乐观锁 / 结构键拒绝 / tmp+rename 原子落盘）见
 * run-surface.setGraphParams。agentId（）**不放宽任何边界**：写入落 doc.lastActor 审计 + WS 双广播（前端据此
 * 高亮并防抖重拉基线），匿名请求照旧可用但不落审计。与 /api/wq/*（历史先行件，功能照旧）的收敛方向见 §2.7。
 */
import { capabilities, getRunState, runNode, runWorkflow, inspectGraph, setGraphParams, readLastRun, readOrderSlip } from '../../task/core/task-run-surface.ts'
// 助手活动可视链路：读口用（runWorkflow/runNode 是写者，写实现在 run-surface 里经叶子单点）
import { getAssistantActivity, listAssistantActivities } from '../../agent/core/agent-assistant-activity.ts'
import { recordExperience } from '../../experience/core/experience-store.ts'
import { ledgerHealthLine } from '../../task/core/task-store.ts'
import { getWsNotifier } from '../../net/core/net-ws-server.ts'
import { syncWfMemory } from '../../../src/wf-memory-bridge.ts'
import { readBlueprintDefs } from '../../../src/node-subgraph-defs.ts'
/**
 * 装载即点一次任务账成色（）。为什么在这而不是在 server.ts：
 * 这个文件已经是机器面的入口之一，被 server 装载 ⇒ 等价于开机横幅那一行，但不去碰
 * 那份正被并行会话改动的文件（那起踩踏的教训：能不进共享热区就不进）。
 * 顺带它也是 task-store 的包外运行时消费者 —— R8「删夹即净」要求的就是真消费者，
 * 不为过闸造死码：这一行本来就该播（/那一族病就是「读不出来时没人说」）。
 */
{
  const health = ledgerHealthLine()
  if (health.ok) console.log(`[run] ${health.line}`)
  else console.warn(`[run]任务账健康度：${health.line}`)
}

export interface RunRouteCtx {
  method: string
  path: string
  q: URLSearchParams
  json: Record<string, unknown>
  res: unknown
  send: (res: unknown, code: number, obj: unknown, raw?: boolean) => void
}

/**
 * 身份判据（一处）：只认非空字符串的 `agentId`。
 * 空 / 缺 / 非字符串一律当「匿名」—— 不猜一个身份，也不把脏值折成空串后照常落账：
 * 领取与结项是要署名的写操作，把「没说清是谁」读成某个默认值就是替别人记账。
 */
function actorOf(json: Record<string, unknown>): string {
  const raw = json?.agentId
  return typeof raw === 'string' ? raw.trim() : ''
}

/** 命中并已发送响应返回 true */
export function handleRunRoutes(ctx: RunRouteCtx): boolean {
  const { method, path, q, json, res, send } = ctx
  const rsend = (code: number, obj: unknown): boolean => { send(res, code, obj); return true }

  if (method === 'GET' && path === '/api/run/capabilities') {
    return rsend(200, { ok: true, ...capabilities() })
  }

  // 助手活动可视链路（用户 2026-10-05）：前端轮询此口获知「助手正在操作哪张工作流/哪颗节点」，
  // 状态单点住 src/mock/assistant-activity.ts（runWorkflow/runNode 写、finally 清）。只读无副作用。
  // 多人同时在接管（用户 2026-10-22）⇒ 另给一条 activities 数组：每人各一条，各自的色档。
  // activity 仍留 = 最近那一条，老消费方与旧前端不因此断掉。
  if (method === 'GET' && path === '/api/run/activity') {
    return rsend(200, { ok: true, activity: getAssistantActivity(), activities: listAssistantActivities() })
  }

  if (method === 'POST' && path === '/api/run/workflow') {
    const page = String(json?.page ?? '')
    // 身份（）：这条口此前**从不传 actor**，于是「人在界面上点运行」与「agent 带身份跑」
    // 得到两种结果 —— 而任务链的 `task/close` 明确要求身份（拿不到就抛「没有身份」），
    // 结果是这条链对人**根本走不完**，界面上只留一句「没有身份」。现在把身份接上，
    // 只认非空字符串：脏值/空值一律按「匿名预览」处理并照旧如实回报，不猜一个身份。
    const actor = actorOf(json)
    void runWorkflow(page, {
      allowPartial: json?.allowPartial === true,
      // 与 那条同一条理由：runWorkflow 早已支持 userMessage（画布上「应用态发消息」就是它），
      // 这条口不递 ⇒ 图上那颗 用户输入 在机器面只能拿到占位文字，④ 那种表单从外面喂不进来。
      ...(typeof json?.userMessage === 'string' && json.userMessage ? { userMessage: json.userMessage } : {}),
      // 2026-11-10：表单投递（与画布同一端口契约）。userMessage 那条注释已过时——用户输入 现在只读入端口
      // INPUT（42cf2fe8），机器面不递 inputSeeds 就只能停在①。只收 {nodeId:{端口:字符串}} 形状的干净值。
      ...(json?.inputSeeds && typeof json.inputSeeds === 'object' && !Array.isArray(json.inputSeeds)
        ? { inputSeeds: json.inputSeeds as Record<string, Record<string, string>> }
        : {}),
      // ：按 nodeId/type 的 widgetValues 覆盖（GENES 页面驱动验证链等「同图不同参」调用面）
      inputs: (json?.inputs && typeof json.inputs === 'object' && !Array.isArray(json.inputs))
        ? (json.inputs as Record<string, Record<string, unknown>>)
        : undefined,
      // 「单独输出」的机器面：与画布那颗按钮同一个语义（目标 ∪ 全部祖先）。
      // 只收字符串数组 —— 传进来一个对象塞进 id 位会在祖先闭包里认不出任何人，
      // 结果是「跑了零个节点」而看起来像图坏了。
      targetIds: Array.isArray(json?.targetIds)
        ? json.targetIds.filter((x: unknown) => typeof x === 'string' && x)
        : undefined,
      log: (m) => console.log('[run]', m),
    }, actor ? { agentId: actor } : undefined)
      .then((out) => {
        // 只有「根本没开跑」（非法页名 / 文档不可读 / 缺执行器被拒）才是 4xx；
        // 真跑起来的图即使有节点错误，也是合法执行结果，必须 200 ——
        // 否则调用方看到 400 会把「跑失败了 3 个节点」误读成「请求格式不对」，
        // 而 errors/logs/order 这些真正要看的诊断会被丢掉。
        const notStarted = out.ok === false && 'error' in out && !('order' in out)
        // ：跑挂的工作流入经验库（自进化环的机器面入账点；同类攒够提炼成候选基因）
        const errs = Array.isArray((out as { errors?: unknown[] }).errors) ? (out as { errors: unknown[] }).errors : []
        if (notStarted || errs.length) {
          const first = errs[0] as { error?: unknown } | undefined
          const reason = notStarted
            ? String((out as { error?: unknown }).error || '')
            : String(first?.error ?? (first === undefined || first === null ? '' : JSON.stringify(first)))
          const r = recordExperience({
            origin: 'workflow',
            ref: page,
            domain: '工作流运行',
            summary: `页面 ${page || '(空)'} ${notStarted ? '被拒开跑' : `有 ${errs.length} 个节点错误`}`,
            verdict: 'failed',
            failureKind: notStarted ? 'workflow_rejected' : 'workflow_run',
            failureSummary: reason.slice(0, 300),
          })
          if (r.ok) console.log(`[experience] 工作流失败入账 page=${page} ${r.recordId}`)
        }
        rsend(notStarted ? 400 : 200, out)
      })
      .catch((e: unknown) => rsend(500, { ok: false, error: e instanceof Error ? e.message : String(e) }))
    return true
  }

  if (method === 'POST' && path === '/api/run/node') {
    const nodeActor = actorOf(json)
    // ：data（白名单 subgraph）/source 由 runNode 自行收窄 —— 路由只负责把 body 带全
    void runNode({ type: json?.type, inputs: json?.inputs, widgetValues: json?.widgetValues, data: json?.data, source: json?.source }, nodeActor ? { agentId: nodeActor } : undefined)
      .then((out) => rsend(200, out))
      .catch((e: unknown) => rsend(500, { ok: false, error: e instanceof Error ? e.message : String(e) }))
    return true
  }

  if (method === 'GET' && path === '/api/run/state') {
    return rsend(200, getRunState(q.get('page') || 'wq'))
  }

  // 今日人工委托单（）：开盘运行单落的那张纸，界面「交易执行」板读它
  // B-06（2026-11-07）：空态不再用 404（那是「路由不存在/读错了」的语义）；
  // 空 = 200 + exists:false + content:null；日期格式非法 = 422；读盘失败才是 5xx。
  if (method === 'GET' && path === '/api/stock/order-slip') {
    const want = q.get('date') || undefined
    if (want != null && !/^\d{4}-\d{2}-\d{2}$/.test(want)) {
      return rsend(422, { ok: false, existed: false, error: `date 必须是 YYYY-MM-DD（收到 ${want}）`, code: 'invalid-date' })
    }
    const j = readOrderSlip(want)
    return j
      ? rsend(200, { ok: true, exists: true, ...j })
      : rsend(200, {
          ok: true,
          exists: false,
          date: want ?? new Date().toISOString().slice(0, 10),
          content: null,
          note: '这一天还没有人工委托单（开盘运行单没跑 / 还没到当天）—— 这是空态，不是读取失败。',
        })
  }

  // 最近一次整图运行的读数快照（）：调度/机器面跑完的结果，界面进使用态时回填 —— 
  // 没有快照就如实 404（"还没跑过"），不返回空对象冒充"跑过但没数"
  if (method === 'GET' && path === '/api/run/last') {
    const page = q.get('page') || 'stock'
    const j = readLastRun(page)
    return j
      ? rsend(200, { page, ...j })
      : rsend(404, { ok: false, page, error: `这一页还没有运行快照（${page} 先跑一次）` })
  }

  // ── 受控调参面（2026-10-02 用户裁定，2026-10-05 扩展，见 run-surface.setGraphParams 边界注释）──
  // GET  /api/run/inspect?page=wq[&node=id|type]  读节点参数+坐标+折叠（带 version，供 params 乐观锁）
  // POST /api/run/params  body={page, baseVersion, params:{nodeId|nodeType:{k:v, position?, collapsed?}}, agentId?}
  // GET  /api/run/blueprints  蓝图（子图）defs 只读清单（2026-10-05 用户裁定：蓝图暴露为助手工具，本轮只读档）
  //
  // 为什么与 §2.7 的「只读+运行」不冲突：B1 禁的是**改图**（增删节点/连线/布局），
  // 理由是「机器盲写会毁掉人正在画的画布」。用户 2026-10-02 放开 widgetValues、
  // 2026-10-05 放开节点级 position/collapsed（都是可逆操作）；结构键仍一律拒绝。
  // 写成功后 WS 双广播：workflow_doc_changed（促前端防抖重拉基线，防 409-rebase 互踩）+
  // node_agent_op（前端高亮该节点并角标显示 agentId ——「谁在操作」当场可见）。
  if (method === 'GET' && path === '/api/run/inspect') {
    return rsend(200, inspectGraph(q.get('page') || 'wq', { node: q.get('node') }))
  }

  if (method === 'GET' && path === '/api/run/blueprints') {
    const defs = readBlueprintDefs()
    const list = Object.values(defs as Record<string, Record<string, unknown>>).map((d) => ({
      id: String(d.id ?? ''),
      name: String(d.name ?? ''),
      ...(d.display_name ? { displayName: String(d.display_name) } : {}),
      ...(d.category ? { category: String(d.category) } : {}),
      ...(d.version !== undefined ? { version: d.version } : {}),
      inputs: Array.isArray(d.inputs) ? d.inputs : [],
      outputs: Array.isArray(d.outputs) ? d.outputs : [],
      nodeCount: Array.isArray(d.nodes) ? d.nodes.length : 0,
      linkCount: Array.isArray(d.links) ? d.links.length : 0,
    }))
    return rsend(200, { ok: true, blueprints: list, note: '蓝图只读清单（2026-10-05 用户裁定档）。实例化到画布属结构写操作，仍走人用画布路径。' })
  }

  if (method === 'POST' && path === '/api/run/params') {
    const page = String(json?.page ?? '')
    const agentId = actorOf(json)
    // 转发**原始 json** 而非重构造的 {baseVersion, params}：setGraphParams 的结构键闸靠
    // `k in body` 判定 —— 重构造会把调用方偷带的 nodes/edges 静默丢掉，闸②就瞎了
    //（调用方收到的是 no_params 而不是 forbidden_keys，§1.6 诚实性）。page/agentId 不在
    // STRUCTURAL_KEYS 名单，多转无害。
    const out = setGraphParams(page, json as { baseVersion?: unknown; params?: unknown }, agentId ? { agentId } : null)
    // 乐观锁冲突 = 409（与前端保存同语义：客户端该重新读，而不是重试覆盖）。
    // 其余拒绝（越权键/非法页名/写盘失败）= 400 或 500，各按真实原因给。
    if (out.ok) {
      // 内存桶同步（2026-10-05 P0 修复）：params 直写盘，server 内存桶不灌回的话，
      // 人下一次保存 persistWorkflows() 全桶回写会把 agent 刚写的参数整份静默冲掉。
      syncWfMemory(page)
      // WS 双广播（2026-10-05）：落盘成功才推 —— doc_changed 促前端重拉基线，
      // node_agent_op 促前端高亮。by 空串 = 匿名（前端显示「匿名助手」）。
      const notifier = getWsNotifier()
      const by = agentId || '匿名'
      notifier.docChanged(page, Number(out.version ?? 0), by)
      for (const u of out.updated || []) {
        notifier.nodeOp({ page, nodeId: u.node, agentId: by, op: 'params' })
      }
      return rsend(200, out)
    }
    if (out.reason === 'version_conflict' || out.reason === 'missing_base_version') return rsend(409, out)
    if (out.reason === 'write_failed') return rsend(500, out)
    return rsend(400, out)
  }

  return false
}
