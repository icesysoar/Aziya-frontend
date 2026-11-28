// @ts-nocheck
/**
 * routes-sessions.ts — 单聊会话域路由 (mock/server.ts handle 链拆出)
 * 从 mock/server.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 语义同 routes-workflow.ts: 命中并已发送响应返回 true。
 */
import pathMod from 'node:path'
import { saveSessionDoc, loadSessionsFrom, saveMeta, loadMeta, buildSessionIndex, loadSessionIndex, moveSessionToTrash, restoreSessionFromTrash, purgeExpiredTrash, listTrashSessions, deleteTrashedSession } from '../../session/core/session-sessions-store.ts'
import { decideSessionImports } from '../../../src/core-data-io.ts'
import { IO_DOC_VERSION, IO_KINDS, IO_LIST_KEYS } from '../../../src/core-io-contract.ts'
import { appendUiLog } from '../../../src/ui-log.ts'
// P2（2026-11-13）：删会话/删助手时收掉常驻 shell（进程比残档更难查）
import { killPersistentShell } from '../../../src/core-persistent-shell.ts'
// 谱系归档（对齐 DSH subagent-archive-lineage）：父会话没了，它派生的分身一起归档
import { archiveSubAgentsOf } from '../../agent/core/agent-subagent-tree.ts'
/** 数据本地化 Phase C: 会话落盘 REST + 导入导出 */
export function handleSessionRoutes(ctx) {
  const { method, path, res, send, json, SESSIONS_ROOT } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }

  // ---- 界面业务日志落盘（用户 2026-11-07：通知只进日志，不占界面）----
  // 前端预检失败时把同一行汇总 POST 过来；目录 = 隐私根/logs/（SESSIONS_ROOT = <私有根>/sessions）
  // 2026-11-15 增批量口：整条日志流（executionLogs）也走这里落盘，外部可 tail ——
  // 攒一批发一次（`entries`），不每条一发 HTTP。
  if (method === 'POST' && path === '/api/logs/ui') {
    const body = json && typeof json === 'object' ? json : {}
    const root = pathMod.dirname(SESSIONS_ROOT)
    if (Array.isArray(body.entries)) {
      let ok = true
      for (const e of body.entries) {
        if (!appendUiLog(root, e && typeof e === 'object' ? e : {})) ok = false
      }
      return rsend(res, 200, { ok, count: body.entries.length })
    }
    const ok = appendUiLog(root, body)
    return rsend(res, 200, { ok })
  }

  if (method === 'POST' && path === '/api/sessions/new') {
    const id = crypto.randomUUID()
    return rsend(res, 200, {
      ok: true,
      path: `mock/${id}`,
      sessionId: id,
      cwd: process.cwd(),
      workspaceFolders: [],
      authorizedFolders: [],
      agentId: 'mock',
      agentName: 'Mock Agent',
      thinkingLevel: 'normal',
      accessMode: 'local',
    })
  }

  // ---- 数据本地化 Phase C：单聊会话落盘 REST（真相源 data/sessions/）----
  // 前端 session-store 开机 GET 水合 + 节流 PUT/DELETE 写回；localStorage 降为离线兜底缓存。
  if (method === 'GET' && path === '/api/sessions/store') {
    return rsend(res, 200, { ok: true, sessions: loadSessionsFrom(SESSIONS_ROOT), meta: loadMeta(SESSIONS_ROOT) })
  if (method === 'GET' && path === '/api/sessions/index') {
    return rsend(res, 200, { ok: true, index: loadSessionIndex(SESSIONS_ROOT) })
  }
  }
  if (method === 'PUT' && path === '/api/sessions/store/meta') {
    saveMeta(SESSIONS_ROOT, json && typeof json === 'object' ? json : {})
    return rsend(res, 200, { ok: true })
  }
  if (method === 'POST' && path === '/api/sessions/store/migrate') {
    const list = Array.isArray(json.sessions) ? json.sessions : []
    let n = 0
    for (const s of list) {
      if (s && typeof s.id === 'string' && s.id && Array.isArray(s.messages)) {
        saveSessionDoc(SESSIONS_ROOT, s)
        n++
      }
    }
    if (json.meta && typeof json.meta === 'object') saveMeta(SESSIONS_ROOT, json.meta)
    return rsend(res, 200, { ok: true, migrated: n })
  }
  // 数据导入/导出: 单聊会话整包 JSON 档案（导出文件可回灌; 与展示型 Markdown 导出互补）
  if (method === 'GET' && path === '/api/sessions/export') {
    return rsend(res, 200, { kind: IO_KINDS.sessions, version: IO_DOC_VERSION, exportedAt: new Date().toISOString(), [IO_LIST_KEYS.sessions]: loadSessionsFrom(SESSIONS_ROOT) })
  }
  if (method === 'POST' && path === '/api/sessions/import') {
    const r = decideSessionImports(
      json[IO_LIST_KEYS.sessions],
      new Set(loadSessionsFrom(SESSIONS_ROOT).map((s) => String(s.id))),
      () => `s_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
    )
    for (const doc of r.accepted) saveSessionDoc(SESSIONS_ROOT, doc)
    return rsend(res, 200, { ok: true, imported: r.accepted.length, rejected: r.rejected, renamed: r.renamed })
  }
  let ssn
  if ((ssn = path.match(/^\/api\/sessions\/store\/([^/]+)$/))) {
    const sid = decodeURIComponent(ssn[1])
    if (method === 'PUT') {
      if (!json || typeof json !== 'object' || json.id !== sid || !Array.isArray(json.messages)) {
        return rsend(res, 400, { ok: false, error: 'invalid_session_doc' })
      }
      const result = saveSessionDoc(SESSIONS_ROOT, json)
      if (result.conflict) {
        return rsend(res, 409, { ok: false, error: 'conflict', serverVersion: result.serverVersion })
      }
      return rsend(res, 200, { ok: true })
    }
    if (method === 'DELETE') {
      // idx-trash：删除 → 进 .trash/（id 保留, 24h 后硬删, 可 restore）；常驻 shell 与子代理归档仍照旧。
      moveSessionToTrash(SESSIONS_ROOT, sid)
      // P2（2026-11-13）：删会话 = 删它的常驻 shell（§1.4 删实体即删其数据；孤儿进程比残档更难查）。
      // 绑定助手的会话那一格 shell 的 owner 是 agentId（见 persistent-shell.ts），由删助手那条口收。
      killPersistentShell(sid)
      // 谱系归档（对齐 DSH subagent-archive-lineage）：这个会话派生的分身随父会话归档 ——
      // 还在跑的收成 interrupted（带原因），历史节点打 archived 档（list_agents 读得到，不可再续）。
      archiveSubAgentsOf(sid, 'session')
      return rsend(res, 200, { ok: true, trashed: true })
    }
  }

  // ---- 回收站（idx-trash）：列出 / 恢复 / 硬删 ----
  if (method === 'GET' && path === '/api/sessions/trash') {
    purgeExpiredTrash(SESSIONS_ROOT)
    return rsend(res, 200, { ok: true, trash: listTrashSessions(SESSIONS_ROOT) })
  }
  const tr = path.match(/^\/api\/sessions\/trash\/([^/]+)\/(restore|permanent)$/)
  if (tr && method === 'POST') {
    const sid = decodeURIComponent(tr[1])
    const kind = tr[2]
    const ok = kind === 'restore' ? restoreSessionFromTrash(SESSIONS_ROOT, sid).ok : deleteTrashedSession(SESSIONS_ROOT, sid).ok
    return rsend(res, ok ? 200 : 404, { ok, kind })
  }

  return false
}
