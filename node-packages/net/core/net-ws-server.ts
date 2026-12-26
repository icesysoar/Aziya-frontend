// @ts-nocheck
// WebSocket 服务层 (P2 演示协议 + platform-22 同源鉴卡 + 蜂群广播) ——自 server.ts 纯搬运拆出，行为零改动。
// 依赖仅 server (http 实例) 与 tokenValid (REST/WS 同卡判定函数)；seedSessions 演示富消息随 WS 唯一消费方迁入。
// SAMPLE/streamText 为 platform-05 图执行下线后的协议保底存档死代码，按纯搬运纪律原样随迁。
import { WebSocketServer } from 'ws'
import { mountWsRoute } from './net-ws-router.ts'
import { svgImage } from '../../../src/core-svg.ts'
// V-4 桥接引用（模块级）：broadcastVerify 在 createWsServer 内赋值（它要摸 wss/sendWs），
// 与 export 一并写进了 createWsServer 函数体内，嵌套 export 是非法 ESM，Node 类型剥离
// 直接拒载（ERR_INVALID_TYPESCRIPT_SYNTAX）⇒ 后端起不动、8787 一旦重启即炸。
let verifyBroadcasterRef: ((run: any) => void) | null = null
// 与 verifyBroadcasterRef 同款口径 —— createWsServer 内赋值，getWsNotifier 模块底部导出，
// routes-run/routes-workflow 免改 server.ts 即可达（WS 未创建时为 null，调用方 no-op）。
let docChangeBroadcasterRef: ((page: string, version: number, by: string) => void) | null = null
let nodeOpBroadcasterRef: ((op: any) => void) | null = null
let packageEventBroadcasterRef: ((slug: string, event: string, payload: unknown, seq?: number) => void) | null = null

export function createWsServer(deps: any) {
  const { server, tokenValid } = deps

// ---------- 富消息 / 种子会话（P2 演示用） ----------
const now = Date.now()
const seedSessions = [
  {
    sessionId: 'seed-standup',
    sessionPath: 'mock/seed-standup',
    title: '置顶示例：每日站会纪要',
    agentId: 'mock',
    agentName: 'Mock Agent',
    createdAt: now - 2 * 60 * 60 * 1000,
    updatedAt: now - 2 * 60 * 60 * 1000,
    pinned: true,
    messages: [
      { id: 'st-u1', role: 'user', text: '记录今日站会要点', thinking: '', mood: '', toolCalls: [], status: 'complete', createdAt: now - 2 * 60 * 60 * 1000 },
    ],
  },
  {
    sessionId: 'seed-extctrl',
    sessionPath: 'mock/seed-extctrl',
    title: '外部控制测试',
    agentId: 'athena',
    agentName: 'Athena',
    createdAt: now - 30000,
    updatedAt: now,
    messages: [
      { id: 'ec-u1', role: 'user', text: '测试外部控制', thinking: '', mood: '', toolCalls: [], status: 'complete', createdAt: now - 30000 },
    ],
  },
  {
    sessionId: 'seed-old',
    sessionPath: 'mock/seed-old',
    title: '历史：旧版插件迁移复盘',
    agentId: 'mock',
    agentName: 'Mock Agent',
    createdAt: now - 20 * 24 * 60 * 60 * 1000,
    updatedAt: now - 20 * 24 * 60 * 60 * 1000,
    messages: [
      { id: 'o-u1', role: 'user', text: '复盘上次迁移踩的坑', thinking: '', mood: '', toolCalls: [], status: 'complete', createdAt: now - 20 * 24 * 60 * 60 * 1000 },
    ],
  },
  {
    sessionId: 'seed-kyoto',
    sessionPath: 'mock/seed-kyoto',
    title: '示例：京都旅行规划',
    agentId: 'mock',
    agentName: 'Mock Agent',
    createdAt: now - 60000,
    updatedAt: now - 60 * 60 * 1000,
    messages: [
      {
        id: 'k-u1', role: 'user', text: '帮我规划一次京都 3 日游，喜欢寺庙和和牛',
        thinking: '', mood: '', toolCalls: [], status: 'complete', createdAt: now - 60000,
      },
      {
        id: 'k-a1', role: 'assistant',
        text: '好的！京都 3 日可这样安排：\nDay1 伏见稻荷 → 清水寺；Day2 岚山竹林 → 天龙寺；Day3 祇园散步 + 和牛晚餐。',
        thinking: '用户偏好寺庙与和牛，优先安排伏见稻荷、清水寺，并预留一晚和牛。',
        mood: '😊 京都超适合慢游',
        toolCalls: [{ id: 'k-t1', name: 'search_web', status: 'success', details: { input: { q: '京都 3 日 寺庙 和牛' }, output: '伏见稻荷、清水寺、岚山、祇园推荐' } }],
        status: 'complete',
        attachments: [
          { mimeType: 'image/svg+xml', url: svgImage('京都 · 伏见稻荷', '#e96443', '#904e95') },
          { mimeType: 'image/svg+xml', url: svgImage('岚山 · 竹林', '#43cea2', '#185a9d') },
        ],
        createdAt: now - 59000,
      },
      {
        id: 'k-u2', role: 'user', text: '这张配图好看，能再给个岚山方向的吗？',
        thinking: '', mood: '', toolCalls: [], status: 'complete',
        quoted: { sender: 'AI', text: '好的！京都 3 日可这样安排…' },
        createdAt: now - 40000,
      },
    ],
  },
  {
    sessionId: 'seed-debug',
    sessionPath: 'mock/seed-debug',
    title: '调试：Vite 启动失败',
    agentId: 'mock',
    agentName: 'Mock Agent',
    createdAt: now - 30000,
    updatedAt: now - 3 * 24 * 60 * 60 * 1000,
    messages: [
      {
        id: 'd-u1', role: 'user', text: '我的 vite 起不来，日志在附件里',
        thinking: '', mood: '', toolCalls: [], status: 'complete',
        attachments: [{ mimeType: 'text/plain', url: 'data:text/plain;utf8,' + encodeURIComponent('Error: port 5173 already in use\n    at Server.start (vite)') }],
        createdAt: now - 30000,
      },
      {
        id: 'd-a1', role: 'assistant',
        text: '日志显示 5173 端口被占用。先释放端口再启动即可：\nfuser -k 5173/tcp',
        thinking: '检查日志关键字 port in use，定位为端口冲突。',
        mood: '🛠 小问题',
        toolCalls: [{ id: 'd-t1', name: 'run_command', status: 'success', details: { input: { cmd: 'fuser -k 5173/tcp' }, output: 'killed' } }],
        status: 'complete',
        createdAt: now - 29000,
      },
    ],
  },
]

// -1: WS 与 REST 同源同卡鉴权（token 经 ?token= 传递，对齐前端 src/lib/ws.ts）
const wss = new WebSocketServer({
  // `noServer` + 由 `ws-router` 按路径分派。以前这里是 `{ server, path: '/ws' }`，
  // 而 ComfyUI 的采样进度桥也用同样的方式挂在同一个 http server 上 —— 两个 WSS 各挂一个
  // 'upgrade' 监听器时，**先挂的那一个会替后挂的那一个回 400**（ws 自己的 handleUpgrade
  // 开头就 `if (!this.shouldHandle(req)) abortHandshake(socket, 400)`），
  // 于是 `/api/comfy/ws` 从 ③ 落那天起就没通过，而它自己的单测全绿（测的是解析不是链路）。
  // 合成对照现在锁在 `ws-multi-route.test.ts` ①。
  noServer: true,
  verifyClient: (info, cb) => {
    try {
      const u = new URL(info.req.url || '', 'http://localhost')
      const t = u.searchParams.get('token')
      if (tokenValid(t)) return cb(true)
      cb(false, 401, 'Unauthorized')
    } catch {
      cb(false, 401, 'Unauthorized')
    }
  },
})
// 端口冲突时 server.listen 会抛 EADDRINUSE（本条 wss 现在是 `noServer`，不再共享那次 listen）。
// 这里吞掉启动期的 EADDRINUSE，交给下方的 startServer 自愈逻辑（探测/复用/清理僵尸端口）处理，
// 避免进程未处理异常崩溃。
wss.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') return
  console.error('[mock] WebSocketServer 错误:', err && err.message ? err.message : err)
})
// 路径分派交给 ws-router（谁先注册不再决定谁能连上；病灶与合成对照见上面那段与
// `ws-multi-route.test.ts` ① —— 旧形状 `/api/comfy/ws` 从落那天起就没通过）。
mountWsRoute(server, '/ws', (req, socket, head) => {
  wss.handleUpgrade(req, socket, head, (client: any) => { wss.emit('connection', client, req) })
})
const sendWs = (ws, obj) => {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj))
}
// (swarm-tab MVP): 蜂群任务变更广播（所有 WS 客户端；前端 swarm tab 订阅）
function broadcastSwarm(scope, roster) {
  // 直接发 roster 对象：sendWs 会 JSON.stringify 整个 payload；
  // 若先 serializeRoster 成字符串会被二次序列化，前端收到字符串导致 .tasks 取不到（任务图清空）。
  const payload = { type: 'swarm_update', scope, roster }
  for (const ws of wss.clients) sendWs(ws, payload)
}

/**
 * 频道新消息广播（2026-09-25 用户实测「它其实回了，我这边一个字没看见」）。
 * 前端轮询有窗口（慢模型 76 秒才吐字），只靠轮询就会把迟到回复留在服务端；
 * 有了这条推送，回复一落地界面就长出来，轮询退化成兜底。
 */
function broadcastChannel(scope, message) {
  const payload = { type: 'channel_message', scope, message }
  for (const ws of wss.clients) sendWs(ws, payload)
}

/**
 * 接管状态变更广播（，2026-09-27）。
 * 为什么要有这条：接管状态此前只随名册下发，而名册有 30s TTL —— 外部 agent 发起接管后，
 * 用户最长要 30 秒才看见头像角标。「谁在替她说话」这种安全相关的事实，
 * 30 秒才报警等于没报警。这里只推「变了」这一个信号，
 * 前端收到即走既有的 `openaziya:agents-updated` 通道去刷名册 —— 不新增第二份状态真相。
 */
function broadcastTakeover(agentId, takeover, hint = {}) {
  const payload = { type: 'takeover_update', agentId, takeover, ...hint }
  for (const ws of wss.clients) sendWs(ws, payload)
}

/**
 * 验证报告广播（V-4，2026-10-02）：用例真跑完成后推给所有客户端 —— REPORT 此前止步于
 * 审计台账（给机器回溯），没有任何「人」的出口。toast 是最小通知面，不新增状态真相。
 * 桥接说明：server.ts 在 handleVerifyRoutes 的 ctx 里不带广播句柄（_routes 家族靠 ctx DI），
 * 这里用模块级桥让 routes-verify 免改 server.ts 即可达（WS 未创建时为 null，调用方 no-op）。
 * （2026-10-02 修复注记，：verifyBroadcasterRef 声明与 getVerifyBroadcaster 的 export
 *  已挪到模块顶层 —— 函数体内不许出现 export，否则 Node 类型剥离拒载、后端起不动。）
 */
function broadcastVerify(run: any) {
  const payload = {
    type: 'verify_report',
    runId: run?.id,
    caseId: run?.case_id,
    caseName: run?.case_name,
    verdict: run?.verdict,
    qualityScore: run?.quality_score,
    // 迭代批：打回信息随报告一起推（REJECT 命中 task:<id> 且任务已完成时非空）
    ...(run?.task_rejected ? { taskRejected: run.task_rejected } : {}),
  }
  for (const ws of wss.clients) sendWs(ws, payload)
}
verifyBroadcasterRef = broadcastVerify

/**
 * 工作流文档变更广播：agent 经 /api/run/params 改图（或人经 /api/workflow/default 保存）后，
 * 推给所有 WS 客户端 —— 前端此前对「后端文档变了」零感知（载入后断开，仅保存时 PUT），
 * 人 409-rebase 会反向覆盖 agent 刚写的参数；doc_changed 促使前端防抖重拉基线，两不打架。
 * 只推「变了」信号（page/version/by），前端翻译成既有动作（重拉/横幅），不新增第二份状态真相。
 */
function broadcastWorkflowDocChanged(page: string, version: number, by: string) {
  const payload = { type: 'workflow_doc_changed', page, version, by }
  for (const ws of wss.clients) sendWs(ws, payload)
}
/**
 * 节点 agent 操作广播：助手正在操作某节点（读参/写参/跑节点）→ 前端据此高亮该节点并
 * 角标显示 agentId（「谁在操作」必须当场可见，同一安全口径）。op='end' 表示本轮结束；
 * 前端另有 TTL 兜底清除，不依赖 end 必达。
 */
function broadcastNodeAgentOp(op: { page: string; nodeId: string; agentId: string; op: string; tone?: number | null }) {
  const payload = { type: 'node_agent_op', at: new Date().toISOString(), ...op }
  for (const ws of wss.clients) sendWs(ws, payload)
}
/** REQ-01 节点包后端→前端事件广播：同一 WS 连接，不新增端口/连接 */
function broadcastPackageEvent(slug: string, event: string, payload: unknown, seq?: number) {
  const frame = { type: 'package_event', slug, event, payload, seq, at: new Date().toISOString() }
  for (const ws of wss.clients) sendWs(ws, frame)
}
docChangeBroadcasterRef = broadcastWorkflowDocChanged
nodeOpBroadcasterRef = broadcastNodeAgentOp
packageEventBroadcasterRef = broadcastPackageEvent

const SAMPLE = [
  '你好，我是运行在 Vue 渲染层背后的 OpenAziya 模拟后端。',
  '这个垂直切片验证了整条链路：Vue 3 渲染层 → WebSocket 协议 → 服务端事件流 是通的。',
  '下一步把 wsUrl / token 指向真实的 OpenAziya 服务进程，即可复用同一套协议消费真实 Agent。',
]

function streamText(ws, sp, field, text, perChar, done) {
  let i = 0
  const tick = () => {
    if (i >= text.length) {
      done && done()
      return
    }
    const step = Math.max(1, Math.floor(Math.random() * 3))
    const chunk = text.slice(i, i + step)
    i += step
    sendWs(ws, { type: field, delta: chunk, sessionPath: sp })
    setTimeout(tick, perChar)
  }
  tick()
}

wss.on('connection', (ws) => {
  // 推送已存在的会话列表（含富消息历史）供前端演示
  sendWs(ws, { type: 'session_list', sessions: seedSessions })

  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (msg.type !== 'prompt') return
    const sp = msg.sessionPath
    // 后端图执行已下线 → 显式未实现响应（保留协议结构: user_message/error/turn_end）;
    // 前端 ChatSocket 无 importer, 此处仅保底不静默（不确定段改未实现响应, 保守不删 ws 基建）。
    sendWs(ws, { type: 'session_user_message', sessionPath: sp, message: { text: msg.text || '' } })
    sendWs(ws, { type: 'status', sessionPath: sp, isStreaming: false })
    sendWs(ws, { type: 'error', sessionPath: sp, message: '后端图执行已下线（platform-05 双引擎统一）：请在浏览器内使用前端 executeGraph 执行工作流' })
    sendWs(ws, { type: 'turn_end' })
  })
})

  return { broadcastSwarm, broadcastChannel, broadcastTakeover, broadcastVerify, broadcastWorkflowDocChanged, broadcastNodeAgentOp, broadcastPackageEvent }
}

export function getVerifyBroadcaster(): ((run: any) => void) | null {
  return verifyBroadcasterRef
}

/** REQ-01 节点包事件广播取口；WS 未创建时如实返回 null（缓冲仍可 drain）。 */
export function getPackageEventBroadcaster(): ((slug: string, event: string, payload: unknown, seq?: number) => void) | null {
  return packageEventBroadcasterRef
}

/**
 * 2026-10-05 助手远程操控：文档变更 + 节点操作两路广播的统一取口（仿 getVerifyBroadcaster）。
 * WS 未创建（纯单测/脚本）时两个方法都是 no-op，调用方免判空。
 */
export function getWsNotifier(): {
  docChanged: (page: string, version: number, by: string) => void
  nodeOp: (op: { page: string; nodeId: string; agentId: string; op: string }) => void
} {
  return {
    docChanged: (page, version, by) => docChangeBroadcasterRef?.(page, version, by),
    nodeOp: (op) => nodeOpBroadcasterRef?.(op),
  }
}
