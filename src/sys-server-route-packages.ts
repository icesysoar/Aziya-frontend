// @ts-nocheck
// T5 路由分片（工作流/浏览器/节点 CRUD/节点包分发与 .azpkg 导入、卸载、事件、调用、板级持久化）：自 src/sys-server.ts 按职责拆出，路由顺序/路径/方法/中间件/响应逐条不变
import { makeRouteSend } from './sys-server-route-shared.ts'

export function handleSysServerPackagesRoutes(ctx) {
  const { method, path, q, json, res, req, ALPHA_NODES, SESSIONS_ROOT, WORKFLOWS_ROOT, alphaNodes, createShellServerContext, drainPackageEvents, fs, getPageWf, handleNodeCrudRoutes, handleNodePackageRoutes, handleSessionRoutes, handleShellBrowserRoutes, handleWorkflowMetaRoutes, importAzpkg, mergeDistributedBlueprints, objectInfoPayload, pageOf, pageWorkflows, persistSubgraphs, persistWorkflows, resolveUnder, seedDefaultWorkflow, shellServerHost, shellServerPackages, subgraphsStore, uninstallPackage, send: baseSend, routeState } = ctx
  const send = makeRouteSend(baseSend, routeState)
  const r = (() => {
  // ---- object_info / 蓝图 / 子图 / 工作流文档 / 队列·历史 / prompt 下线 (拆至 mock/routes-workflow.ts) ----
  if (handleWorkflowMetaRoutes({ method, path, q, json, res, send, objectInfoPayload, subgraphsStore, persistSubgraphs, WORKFLOWS_ROOT, pageWorkflows, getPageWf })) return true
  // ---- 自动化动作执行 + 审计 (拆至 mock/routes-automation.ts, 域内自闭环) ----；---- 壳内浏览器：主进程领帧的三条口 (拆至 mock/routes-shell-browser.ts, ) ----
  if (handleShellBrowserRoutes({ method, path, q, json, res, send })) return true
  // ---- WQ 因子研究：挖掘会话引擎 (拆至 mock/routes-wq.ts) ----；---- WQ 平台官网面：alpha 核验 / 点塔提交 / 已提交清单 (拆至 mock/wq-platform.ts，) ----；---- WQ 因子研究：后端可编程执行端点 (拆至 mock/routes-wq-run.ts, MCP 工具转发目标) ----；---- 机器调用面通用端点 /api/run/*（只读+运行，§2.7；域专属 *-run.ts 到此为止） ----；---- 炒股域：真实行情/快照/模拟账户（妙想 MX Skill；拆至 mock/routes-stock.ts） ----；---- 节点 CRUD / 工作流状态 / 默认工作流(乐观锁) / 布局通道 / 列表 / 节点类型 (拆至 mock/routes-workflow.ts) ----
  if (handleNodeCrudRoutes({ method, path, q, json, res, send, pageOf, getPageWf, persistWorkflows, seedDefaultWorkflow, alphaNodes })) return true
  // ---- 节点包外置根：列目录 / 发文件（拆至 mock/routes-node-packages.ts，第一步）----
  if (handleNodePackageRoutes({ method, path, q, res, send, json })) return true
  // ---- .azpkg 导入（2026-12-07 分发标准）：渲染层 pickFile 拿到绝对路径 POST 过来；后端解压→契约闸→落盘→物化；needsForce = 同 id 已存在，前端二次确认后带 force 重发 ----
  if (path === '/api/node-packages/import' && method === 'POST') {
    const body = (json as { file?: unknown; force?: unknown; forceBlueprints?: unknown; allowBlueprintDowngrade?: unknown }) || {}
    try {
      const imp = importAzpkg({
        file: String(body.file ?? ''), force: body.force === true,
        existingBlueprints: subgraphsStore,
        forceBlueprints: body.forceBlueprints === true,
        allowBlueprintDowngrade: body.allowBlueprintDowngrade === true,
        availableTypes: [...Object.keys(ALPHA_NODES), ...Object.keys(shellServerPackages.executors)],
      })
      if (imp.ok && imp.blueprints?.length) {
        const merged = mergeDistributedBlueprints(subgraphsStore, imp.blueprints, { force: body.forceBlueprints === true, allowDowngrade: body.allowBlueprintDowngrade === true })
        for (const key of Object.keys(subgraphsStore)) if (!(key in merged.defs)) delete subgraphsStore[key]
        Object.assign(subgraphsStore, merged.defs)
        persistSubgraphs()
        imp.blueprintReport = merged.report
      }
      send(res, 200, imp)
    }
    catch (error) { send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
    return
  }
  // ---- 卸载节点包（删目录 + 清 package-data + 摘开启状态 + 重建登记表）；rescan 由面板触发 ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/?$/)
    if (m && method === 'DELETE') {
      try { send(res, 200, uninstallPackage({ slug: m[1] })) }
      catch (error) { send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
      return
    }
  }
  // ---- REQ-01 包事件缓冲补漏（断线/订阅前漏帧）：GET /api/node-packages/<slug>/events?since=<seq> ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/events$/)
    if (m && method === 'GET') {
      const since = Number(String((q as URLSearchParams)?.get?.('since') ?? '0')) || 0
      send(res, 200, { ok: true, ...drainPackageEvents(m[1], since) })
      return
    }
  }
  // ---- 节点包进程内调用口（2026-12-06 壳补 #1）：板 ctx.invoke → 本包 server.mjs 的 invoke(route, body, context)，不经 TCP；slug 必须命中已装载的 invoker（顺带挡路径穿越）----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/invoke$/)
    if (m && method === 'POST') {
      const entry = shellServerPackages.invokers[m[1]]
      if (!entry) { send(res, 404, { error: `包 ${m[1]} 未声明 server.mjs 的 invoke（或未装载）` }); return }
      const body = (json as { route?: unknown; body?: unknown }) || {}
      // handle() 不是 async：invoke 可能要等外部资源，异步段用 IIFE 包住，异常结构化 500 不炸进程
      void (async () => {
        try {
          const context = createShellServerContext(entry.root, shellServerHost, { slug: m[1] })
          const out = await entry.invoke(String(body.route ?? ''), body.body ?? null, context)
          send(res, 200, { ok: true, value: out === undefined ? null : out })
        } catch (error) {
          send(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      })()
      // 异步 invoke：先占住「已处理」标记 —— 分片分发按 `r !== undefined || routeState.handled`
      // 决定是否继续往下走。不占的话外层当这条口没接，落到末尾统一 404 兜底（先写死 404，
      // 等 invoke 完成后的 200 已写不进去）。2027-01-01 刚重建后端包实测：板→包 invoke 恒 404。
      routeState.handled = true
      return
    }
  }
  // ---- 节点包板级持久化（2026-12-06 壳补 #4）：物理落点 <隐私根>/package-data/<id>/（R4 删包即净），替代包板用 localStorage ----
  {
    const m = path.match(/^\/api\/node-packages\/([A-Za-z0-9._-]+)\/storage$/)
    if (m) {
      const dir = resolveUnder(shellServerPackages.report.root, m[1])
      if (!dir || !fs.existsSync(dir)) { send(res, 404, { error: `包 ${m[1]} 不在节点包根里` }); return }
      const store = createShellServerContext(dir).store
      if (method === 'GET') {
        const key = String((q as URLSearchParams)?.get?.('key') ?? '')
        try { send(res, 200, { ok: true, key, value: store.read(key) }) } catch (error) { send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
        return
      }
      if (method === 'POST') {
        const body = (json as { key?: unknown; value?: unknown }) || {}
        try { store.write(String(body.key ?? ''), body.value ?? null); send(res, 200, { ok: true }) } catch (error) { send(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }) }
        return
      }
    }
  }
  // ---- 单聊会话落盘 REST / 导入导出 (拆至 mock/routes-sessions.ts) ----
  if (handleSessionRoutes({ method, path, res, send, json, SESSIONS_ROOT })) return true
  // ---- 外部 Hook：状态 / 执行（渲染层没有 spawn 权限，命令必须在后端跑）----

  // 完整手机端（继续聊天/工作台文件/扫码配对）未吸收，如实见 routes-mobile.ts 头注；数据管理（复刻 WorkBuddy）：只读报两个根的落盘位置, 归档仍走会话通道；统一壳自动化桥接与 MCP/HTTP 工具面
  })()
  return r !== undefined || routeState.handled
}
