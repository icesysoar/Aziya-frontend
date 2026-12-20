// @ts-nocheck
/**
 * routes-panel.ts — 右栏面板 (Right Rail) + 输入框控制 (Composer) 路由 (mock/server.ts 拆出)
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * mock 数据 (rightRail*) 仅消费于本域路由, 随路由同迁。
 */
// ---------- 右栏面板（Right Rail）mock 数据 ----------
const rightRailWorkflow = [
  {
    id: 'wf-1',
    name: '京都行程规划',
    status: 'success',
    agentCount: 2,
    tokenSum: 18420,
    duration: '1m12s',
    phases: [
      { name: '规划', nodes: [{ name: '搜索景点', status: 'success' }, { name: '生成日程', status: 'success' }] },
      { name: '预订', nodes: [{ name: '预约和牛', status: 'success' }] },
    ],
  },
  {
    id: 'wf-2',
    name: 'Vite 自愈',
    status: 'running',
    agentCount: 1,
    tokenSum: 3200,
    duration: '0m18s',
    phases: [
      { name: '诊断', nodes: [{ name: '读取日志', status: 'success' }, { name: '定位冲突', status: 'running' }] },
      { name: '修复', nodes: [{ name: '释放端口', status: 'pending' }] },
    ],
  },
  {
    id: 'wf-3',
    name: '知识库校验',
    status: 'failed',
    agentCount: 1,
    tokenSum: 920,
    duration: '0m05s',
    phases: [
      { name: '检索', nodes: [{ name: 'kb_search', status: 'success' }] },
      { name: '比对', nodes: [{ name: '一致性检查', status: 'failed' }] },
    ],
  },
]
/**
 * 子代理动态（2026-09-28 清空）：这里原本挂着两条编造的记录 ——「工程师 coder#1 正在重写
 * P1 模块，已提交 3 个文件」/「研究员 researcher#2 完成 RAG 检索一致性校验」。
 * 全仓没有任何一处生产者能产出真的子代理动态，而演示数据挂在"助理级活动"这个标题下
 * 就会被当成用户自己的资产读（与 删掉的 5 条内置技能同一缺陷类）。
 * 宁可给空数组：界面据此显示"暂无"，而不是念一段假战绩。
 */
const rightRailSubagent = []
const rightRailTodosByPath = {}
function defaultTodos() {
  return [
    { id: 't1', text: '整理今日会议纪要', status: 'completed' },
    { id: 't2', text: '完成 Vue 重写 P1', status: 'in_progress' },
    { id: 't3', text: '联调原版 server', status: 'pending' },
    { id: 't4', text: '编写集成测试', status: 'pending' },
  ]
}

/** 右栏面板 + Composer 桩路由; 命中并已发送响应返回 true */
export function handlePanelRoutes(ctx) {
  const { method, path, res, send, json } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---- 右栏面板（Right Rail）----
  // 助理级活动（工作流 + 子 Agent 动态）
  let ra
  if ((ra = path.match(/^\/api\/agents\/([^/]+)\/activities$/))) {
    const id = decodeURIComponent(ra[1])
    if (method === 'GET') {
      return rsend(res, 200, { workflow: rightRailWorkflow, subagent: rightRailSubagent, agentId: id })
    }
  }
  // 会话级：待办 / 状态
  let rs
  if ((rs = path.match(/^\/api\/sessions\/([^/]+)\/todos$/))) {
    const sp = decodeURIComponent(rs[1])
    if (method === 'GET') {
      if (!rightRailTodosByPath[sp]) rightRailTodosByPath[sp] = defaultTodos()
      return rsend(res, 200, rightRailTodosByPath[sp])
    }
  }
  if ((rs = path.match(/^\/api\/sessions\/([^/]+)\/todos\/([^/]+)\/toggle$/))) {
    const sp = decodeURIComponent(rs[1])
    const tid = decodeURIComponent(rs[2])
    if (method === 'POST') {
      if (!rightRailTodosByPath[sp]) rightRailTodosByPath[sp] = defaultTodos()
      const t = rightRailTodosByPath[sp].find((x) => x.id === tid)
      if (t) t.status = t.status === 'completed' ? 'pending' : 'completed'
      return rsend(res, 200, { ok: true, todo: t })
    }
  }
  if ((rs = path.match(/^\/api\/sessions\/([^/]+)\/todos\/complete$/))) {
    const sp = decodeURIComponent(rs[1])
    if (method === 'POST') {
      if (!rightRailTodosByPath[sp]) rightRailTodosByPath[sp] = defaultTodos()
      rightRailTodosByPath[sp].forEach((t) => {
        if (t.status !== 'completed') t.status = 'completed'
      })
      return rsend(res, 200, { ok: true })
    }
  }
  if ((rs = path.match(/^\/api\/sessions\/([^/]+)\/status$/))) {
    const sp = decodeURIComponent(rs[1])
    if (method === 'GET') {
      return rsend(res, 200, {
        cwd: '/workspace',
        authorizedFolders: ['/workspace/docs'],
        model: 'claude-sonnet-4',
        filesCount: 12,
        sessionPath: sp,
      })
    }
  }

  // ---- 输入框控制（Composer）----
  if ((rs = path.match(/^\/api\/models\/switch$/))) {
    if (method === 'POST') {
      return rsend(res, 200, { ok: true, model: json.model, name: json.name })
    }
  }
  if ((rs = path.match(/^\/api\/session-thinking-level$/))) {
    if (method === 'POST') {
      return rsend(res, 200, { ok: true, level: json.level })
    }
  }
  if ((rs = path.match(/^\/api\/session-permission-mode$/))) {
    if (method === 'POST') {
      return rsend(res, 200, { ok: true, mode: json.mode })
    }
  }

  return false
}
