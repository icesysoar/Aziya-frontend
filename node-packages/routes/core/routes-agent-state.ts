import fs from 'node:fs'
import pathMod from 'node:path'
import { execFileSync } from 'node:child_process'
import { getGoalManager, getPlanManager, getTaskStore } from '../../agent/core/agent-state.ts'
import { GOAL_STATUSES, renderGoalProgressLine, renderGoalStatusBlock, type GoalStatus } from '../../agent/core/core-goal-store.ts'
import { readPlanFile } from '../../task/core/task-plan-store.ts'
import { TASK_UPDATE_STATUSES, type TaskUpdateStatus } from '../../session/core/session-task-store.ts'
import { readSessionDoc } from '../../session/core/session-sessions-store.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from '../../../src/shell-contract-version.ts'
import { SHELL_AUTOMATION_TOOLS } from '../../../src/shell-automation-contract.ts'
import { declaredCommandCount, declaredContractVersion, commandCountCheck } from '../../../src/shell-review-checks.ts'

type WorkspaceResult = { root: string; target: string } | { error: readonly [number, Record<string, unknown>] }

interface AgentStateRouteContext {
  method: string
  path: string
  q: URLSearchParams
  res: unknown
  send: (res: unknown, code: number, obj: unknown) => void
  json: Record<string, unknown>
  SESSIONS_ROOT: string
}

function sameCase(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function isWithin(root: string, target: string): boolean {
  const rel = pathMod.relative(sameCase(root), sameCase(target))
  return rel === '' || (!!rel && !rel.startsWith('..') && !pathMod.isAbsolute(rel))
}

function inspectWorkspaceInstructions(cwd: string, sessionsRoot: string) {
  const names = ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md']
  const dirs: string[] = []
  let dir = pathMod.resolve(cwd)
  for (let level = 0; level < 12; level += 1) {
    dirs.unshift(dir)
    let root = false
    try { fs.statSync(pathMod.join(dir, '.git')); root = true } catch { /* walk up */ }
    if (root) break
    const parent = pathMod.dirname(dir)
    if (!parent || parent === dir) break
    dir = parent
  }
  const globalDir = pathMod.join(pathMod.dirname(sessionsRoot), 'instructions')
  const chains: Array<{ dirs: string[]; chain: 'global' | 'project' }> = [
    { dirs: fs.existsSync(globalDir) ? [globalDir] : [], chain: 'global' },
    { dirs, chain: 'project' },
  ]
  const rows: Array<Record<string, unknown>> = []
  let total = 0
  for (const chain of chains) {
    for (let level = 0; level < chain.dirs.length; level += 1) {
      for (const name of names) {
        const file = pathMod.join(chain.dirs[level], name)
        try {
          const stat = fs.statSync(file)
          if (!stat.isFile()) { rows.push({ path: file, chain: chain.chain, level, bytes: 0, loaded: false, reason: 'not-regular-file' }); continue }
          if (stat.size > 1024 * 1024) { rows.push({ path: file, chain: chain.chain, level, bytes: stat.size, loaded: false, reason: 'too-large', omittedBytes: stat.size }); continue }
          const body = fs.readFileSync(file, 'utf8').trim()
          const bytes = Buffer.byteLength(body, 'utf8')
          if (!body) continue
          const room = Math.max(0, 65536 - total)
          if (!room) { rows.push({ path: file, chain: chain.chain, level, bytes, loaded: false, reason: 'budget-dropped', omittedBytes: bytes }); continue }
          const loaded = bytes <= room
          rows.push({ path: file, chain: chain.chain, level, bytes, loaded: true, ...(!loaded ? { truncated: true, omittedBytes: bytes - room } : {}) })
          total += Math.min(bytes, room)
        } catch (error) {
          if ((error as { code?: string })?.code !== 'ENOENT') rows.push({ path: file, chain: chain.chain, level, bytes: 0, loaded: false, reason: 'unreadable' })
        }
      }
    }
  }
  return {
    cwd,
    projectDirs: dirs,
    globalDir: fs.existsSync(globalDir) ? globalDir : '',
    loaded: rows.filter((row) => row.loaded),
    skipped: rows.filter((row) => !row.loaded),
    budgetNote: rows.some((row) => row.reason === 'budget-dropped' || row.truncated) ? '工作区约定超过 64KB 预算，超出的部分未注入' : null,
    bytes: total,
  }
}

function routeCwd(q: URLSearchParams, sessionsRoot: string): string {
  const direct = String(q.get('cwd') || '').trim()
  if (direct) return pathMod.resolve(direct)
  const sid = String(q.get('sessionId') || '').trim()
  if (!sid) return ''
  const read = readSessionDoc(sessionsRoot, sid)
  return String(read.doc?.cwd || '').trim()
}
function git(args: string[], cwd: string): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

export function handleAgentStateRoutes(ctx: AgentStateRouteContext): boolean {
  const { method, path, q, res, send, json, SESSIONS_ROOT } = ctx
  const body = json || {}
  const sid = String(body.sessionId || q.get('sessionId') || 'default')
  const rsend = (code: number, obj: unknown): boolean => { send(res, code, obj); return true }
  const needConfirm = (): boolean => {
    if (body.confirm === true) return false
    rsend(400, { ok: false, error: '写口要求 confirm:true（与任务账两条写口同一口径：显式下笔，误传参数不许变成真写）' })
    return true
  }

  if (method === 'GET' && path === '/api/agent/goal') {
    const goal = getGoalManager(sid).getGoal()
    return rsend(200, { ok: true, goal, progress: goal ? renderGoalProgressLine(goal) : null, statusBlock: renderGoalStatusBlock(goal) })
  }
  if (method === 'POST' && path === '/api/agent/goal/set') {
    if (needConfirm()) return true
    const manager = getGoalManager(sid)
    const objective = String(body.objective ?? '').trim()
    const maxTurns = body.maxTurns === undefined || body.maxTurns === null ? null : Number(body.maxTurns)
    if (body.edit === true) {
      const existing = manager.getGoal()
      if (!existing) return rsend(404, { ok: false, error: '当前会话没有目标可编辑' })
      if (!objective) return rsend(400, { ok: false, error: 'objective 不能为空' })
      try {
        const goal = manager.setGoal({
          objective,
          status: existing.status === 'complete' ? 'active' : existing.status,
          ...(maxTurns !== null ? { maxTurns } : existing.maxTurns !== undefined ? { maxTurns: existing.maxTurns } : {}),
        }, { triggerSource: 'user_slash', reason: 'user_edit' })
        return rsend(200, { ok: true, goal, progress: renderGoalProgressLine(goal) })
      } catch (error) {
        return rsend(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    }
    let result: ReturnType<ReturnType<typeof getGoalManager>['createGoal']>
    try {
      result = manager.createGoal({ objective, maxTurns })
    } catch (error) {
      return rsend(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
    if (!result.ok) return rsend(409, { ok: false, error: result.reason })
    return rsend(200, { ok: true, goal: result.goal, progress: renderGoalProgressLine(result.goal) })
  }
  if (method === 'POST' && path === '/api/agent/goal/status') {
    if (needConfirm()) return true
    const status = String(body.status ?? '') as GoalStatus
    if (!GOAL_STATUSES.includes(status)) return rsend(400, { ok: false, error: `status 非法："${status}"（只能是 ${GOAL_STATUSES.join(' / ')}）` })
    try {
      const manager = getGoalManager(sid)
      const goal = status === 'active'
        ? manager.activateAfterResume({ grantFreshBudget: true })
        : manager.setStatus(status)
      if (goal?.status === 'active' && manager.planWasActive) getPlanManager(sid).enter({})
      if (!goal) return rsend(404, { ok: false, error: '当前会话没有目标，移不动档' })
      return rsend(200, { ok: true, goal, progress: renderGoalProgressLine(goal) })
    } catch (error) {
      return rsend(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  if (method === 'POST' && path === '/api/agent/goal/clear') {
    if (needConfirm()) return true
    return rsend(200, { ok: true, cleared: getGoalManager(sid).clearGoal({ reason: 'user_slash', triggerSource: 'user_slash' }) })
  }

  if (method === 'GET' && path === '/api/agent/tasks') {
    const tasks = getTaskStore(sid).ensureLoaded().list()
    return rsend(200, {
      ok: true, tasks,
      counts: {
        pending: tasks.filter((x) => x.status === 'pending').length,
        in_progress: tasks.filter((x) => x.status === 'in_progress').length,
        completed: tasks.filter((x) => x.status === 'completed').length,
      },
    })
  }
  if (method === 'POST' && path === '/api/agent/tasks/create') {
    if (needConfirm()) return true
    if (!String(body.subject ?? '').trim()) return rsend(400, { ok: false, error: 'subject 不能为空' })
    const task = getTaskStore(sid).ensureLoaded().create({
      subject: String(body.subject), description: String(body.description ?? ''),
      ...(body.activeForm ? { activeForm: String(body.activeForm) } : {}),
      ...(body.owner ? { owner: String(body.owner) } : {}),
      addBlockedBy: Array.isArray(body.addBlockedBy) ? body.addBlockedBy.map(String) : [],
      addBlocks: Array.isArray(body.addBlocks) ? body.addBlocks.map(String) : [],
    })
    return rsend(200, { ok: true, task })
  }
  if (method === 'POST' && path === '/api/agent/tasks/update') {
    if (needConfirm()) return true
    const status = body.status === undefined ? undefined : String(body.status) as TaskUpdateStatus
    if (status !== undefined && !TASK_UPDATE_STATUSES.includes(status)) {
      return rsend(400, { ok: false, error: `status 非法："${status}"（只能是 ${TASK_UPDATE_STATUSES.join(' / ')}）` })
    }
    const result = getTaskStore(sid).ensureLoaded().update(String(body.taskId ?? ''), {
      ...(status !== undefined ? { status } : {}),
      ...(body.subject !== undefined ? { subject: String(body.subject) } : {}),
      ...(body.description !== undefined ? { description: String(body.description) } : {}),
      ...(body.activeForm !== undefined ? { activeForm: String(body.activeForm) } : {}),
      ...(body.owner !== undefined ? { owner: String(body.owner) } : {}),
      ...(Array.isArray(body.addBlocks) ? { addBlocks: body.addBlocks.map(String) } : {}),
      ...(Array.isArray(body.addBlockedBy) ? { addBlockedBy: body.addBlockedBy.map(String) } : {}),
    })
    if (!result.ok) return rsend(404, { ok: false, error: result.reason })
    return rsend(200, {
      ok: true, task: result.task, removed: result.deleted === true,
      updatedFields: result.updatedFields, statusChange: result.statusChange ?? null,
    })
  }

  if (method === 'GET' && path === '/api/agent/plan') {
    const manager = getPlanManager(sid)
    const snapshot = manager.snapshot({})
    return rsend(200, {
      ok: true, active: snapshot.isActive, planModeSource: snapshot.source,
      planFilePath: snapshot.planFilePath, planExists: snapshot.planExists,
      planBody: snapshot.planExists ? readPlanFile(snapshot.planFilePath) : null,
      planDecision: manager.decision(),
    })
  }
  if (method === 'POST' && path === '/api/agent/plan/decision') {
    if (needConfirm()) return true
    const outcome = body.outcome === 'approved' ? 'approved' : body.outcome === 'changes-requested' ? 'changes-requested' : ''
    if (!outcome) return rsend(400, { ok: false, error: 'outcome 只认 approved / changes-requested，别的答案这一格装不下' })
    const decision = getPlanManager(sid).recordDecision({ outcome, note: String(body.note ?? ''), at: Date.now() })
    return rsend(200, { ok: true, decision })
  }
  if (method === 'POST' && path === '/api/agent/plan/set') {
    if (needConfirm()) return true
    const manager = getPlanManager(sid)
    if (body.active === true) {
      const entered = manager.enter({ source: 'user' })
      return rsend(200, { ok: true, active: true, planModeSource: 'user', planFilePath: entered.path, alreadyActive: entered.alreadyActive })
    }
    if (body.active === false) {
      const exited = manager.exit({})
      return rsend(200, { ok: true, active: false, planModeSource: null, planFilePath: exited.path, by: 'user' })
    }
    return rsend(400, { ok: false, error: 'active 必须是 true 或 false' })
  }

  const workspace = (): WorkspaceResult => {
    const askedSid = String(q.get('sessionId') || '')
    if (!askedSid) return { error: [400, { ok: false, error: 'sessionId 不能为空' }] as const }
    const read = readSessionDoc(SESSIONS_ROOT, askedSid)
    if (!read.doc) return { error: [read.error === 'unreadable' ? 409 : 404, { ok: false, error: read.error || 'session_not_found' }] as const }
    const cwd = String(read.doc.cwd || '').trim()
    if (!cwd) return { error: [400, { ok: false, error: 'no_cwd', message: '这条会话还没有工作区目录' }] as const }
    const root = pathMod.resolve(cwd)
    const target = pathMod.resolve(root, String(q.get('path') || '').trim() || '.')
    if (!isWithin(root, target)) return { error: [403, { ok: false, error: 'outside_workspace', message: '只能查看会话工作区内的文件' }] as const }
    return { root, target }
  }
  if (method === 'GET' && path === '/api/agent/workspace-files') {
    const target = workspace()
    if ('error' in target) return rsend(target.error[0], target.error[1])
    void (async () => {
      try {
        const root = await fs.promises.realpath(target.root)
        const abs = await fs.promises.realpath(target.target)
        if (!isWithin(root, abs)) return send(res, 403, { ok: false, error: 'outside_workspace', message: '只能查看会话工作区内的文件' })
        const stat = await fs.promises.stat(abs)
        if (!stat.isDirectory()) return send(res, 400, { ok: false, error: 'not_a_dir', message: '这一路径不是目录' })
        const raw = await fs.promises.readdir(abs, { withFileTypes: true })
        const cap = 300
        const entries = await Promise.all(raw.slice(0, cap).map(async (entry) => {
          const file = pathMod.join(abs, entry.name)
          let size = 0
          try { const info = await fs.promises.stat(file); size = info.isFile() ? info.size : 0 } catch { size = 0 }
          return { name: entry.name, kind: entry.isDirectory() ? 'dir' as const : 'file' as const, size }
        }))
        entries.sort((a, b) => a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1)
        const rel = pathMod.relative(root, abs).split(pathMod.sep).join('/')
        const parentRaw = rel ? pathMod.dirname(rel).split(pathMod.sep).join('/') : ''
        send(res, 200, {
          ok: true, cwd: root, path: rel, parent: rel ? (parentRaw === '.' ? '' : parentRaw) : null,
          entries, truncated: raw.length > cap,
        })
      } catch (error) {
        const code = (error as { code?: string })?.code
        send(res, code === 'ENOENT' ? 404 : 500, {
          ok: false, error: code === 'ENOENT' ? 'not_found' : 'list_failed',
          message: code === 'ENOENT' ? '目录不存在或已被移动' : error instanceof Error ? error.message : String(error),
        })
      }
    })()
    return true
  }
  if (method === 'GET' && path === '/api/agent/workspace-file') {
    const target = workspace()
    if ('error' in target) return rsend(target.error[0], target.error[1])
    if (!String(q.get('path') || '').trim()) return rsend(400, { ok: false, error: 'path 不能为空' })
    void (async () => {
      try {
        const root = await fs.promises.realpath(target.root)
        const abs = await fs.promises.realpath(target.target)
        if (!isWithin(root, abs)) return send(res, 403, { ok: false, error: 'outside_workspace', message: '只能查看会话工作区内的文件' })
        const stat = await fs.promises.stat(abs)
        if (!stat.isFile()) return send(res, 400, { ok: false, error: 'not_a_file', message: '这一路径不是文件' })
        const cap = 256 * 1024
        const handle = await fs.promises.open(abs, 'r')
        try {
          const head = Buffer.alloc(8192)
          const read = await handle.read(head, 0, head.length, 0)
          if (head.subarray(0, read.bytesRead).includes(0)) return send(res, 200, { ok: true, binary: true, size: stat.size, truncated: false, content: '' })
          const length = Math.min(stat.size, cap)
          const buffer = Buffer.alloc(length)
          await handle.read(buffer, 0, length, 0)
          send(res, 200, { ok: true, binary: false, size: stat.size, truncated: stat.size > cap, content: buffer.toString('utf-8') })
        } finally {
          await handle.close()
        }
      } catch (error) {
        const code = (error as { code?: string })?.code
        send(res, code === 'ENOENT' ? 404 : 500, {
          ok: false, error: code === 'ENOENT' ? 'not_found' : 'read_failed',
          message: code === 'ENOENT' ? '文件不存在或已被移动' : error instanceof Error ? error.message : String(error),
        })
      }
    })()
    return true
  }
  if (method === 'GET' && path === '/api/agent/git-branch') {
    const cwd = routeCwd(q, SESSIONS_ROOT)
    if (!cwd) return rsend(200, { ok: false, available: false, state: 'unavailable', message: '这条会话还没有工作区目录' })
    try {
      const inside = git(['rev-parse', '--is-inside-work-tree'], cwd)
      if (inside !== 'true') return rsend(200, { ok: true, available: true, state: 'notARepo', branch: null, readOnly: true, readOnlyReason: 'notARepo' })
      const branch = git(['branch', '--show-current'], cwd)
      if (!branch) return rsend(200, { ok: true, available: true, state: 'detached', branch: null, readOnly: false })
      const dirty = git(['status', '--porcelain'], cwd).length > 0
      return rsend(200, { ok: true, available: true, state: 'ok', branch, readOnly: dirty, readOnlyReason: dirty ? 'workspaceDirty' : '', cwdSource: 'session' })
    } catch (error) {
      return rsend(200, { ok: true, available: true, state: 'notARepo', branch: null, readOnly: true, readOnlyReason: 'notARepo', reason: error instanceof Error ? error.message : String(error) })
    }
  }
  if (method === 'GET' && path === '/api/agent/git-status') {
    const target = workspace()
    if ('error' in target) return rsend(target.error[0], target.error[1])
    try {
      const out = git(['status', '--porcelain=v1', '-b'], target.target)
      const lines = out.split(/\r?\n/).filter(Boolean)
      const branch = (lines[0] || '').replace(/^##\s*/, '').split('...')[0].split(' ')[0] || null
      const changes = lines.slice(1).map((line) => ({ path: line.slice(3).split(' -> ').pop() || '', status: line.slice(0, 2) }))
      return rsend(200, { ok: true, cwd: target.target, branch, changes })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/not a git repository/i.test(message)) return rsend(400, { ok: false, error: 'not_a_repo', message: `当前工作区不是 Git 仓库：${target.root}` })
      return rsend(500, { ok: false, error: 'git_failed', message })
    }
  }
  if (method === 'GET' && path === '/api/agent/git-log') {
    const target = workspace()
    if ('error' in target) return rsend(target.error[0], target.error[1])
    const limit = Math.max(1, Math.min(50, Math.floor(Number(q.get('limit')) || 10)))
    try {
      const out = git(['log', '-n', String(limit), '--pretty=format:%h%x09%s'], target.target)
      const commits = out.split(/\r?\n/).filter(Boolean).map((line) => {
        const [hash, subject] = line.split('\t')
        return { hash: hash || '', subject: subject || '' }
      })
      return rsend(200, { ok: true, cwd: target.target, commits })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/not a git repository/i.test(message)) return rsend(400, { ok: false, error: 'not_a_repo', message: `当前工作区不是 Git 仓库：${target.root}` })
      return rsend(500, { ok: false, error: 'git_failed', message })
    }
  }
  if (method === 'GET' && path === '/api/agent/review') {
    const checks: Array<{ name: string; ok: boolean; detail: string }> = []
    const add = (name: string, ok: boolean, detail: string): void => { checks.push({ name, ok, detail }) }
    // ① 契约版本三处同源：代码 vs 主契约首屏 vs _template 副本
    const contractCode = SHELL_PACKAGE_CONTRACT_VERSION
    // registry 住在安装根 node-packages（exe 目录上一级）；规范副本在 resources/node-packages 与安装根各一份 —— 两个候选分别探测
    const candidates = [pathMod.resolve(process.cwd(), 'node-packages'), pathMod.resolve(pathMod.dirname(process.execPath), '..', 'node-packages'), pathMod.resolve(pathMod.dirname(process.execPath), 'node-packages')]
    const pkgRoot = candidates.find((dir) => fs.existsSync(pathMod.join(dir, 'registry.json'))) || candidates.find((dir) => fs.existsSync(pathMod.join(dir, 'PACKAGE-CONTRACT.md'))) || candidates[0]
    const docRoot = candidates.find((dir) => fs.existsSync(pathMod.join(dir, 'PACKAGE-CONTRACT.md'))) || pkgRoot
    // 版本只认首屏「契约版本：contract-N」声明行；正文 contract-N 取 max 会让迁移说明里的
    // 未来/历史版本号干扰判定（正文 contract-99 掩盖首屏落后 contract-6，曾被 3352406 用改措辞绕过）。
    const readContractNum = (file: string): number | null => {
      try { return declaredContractVersion(fs.readFileSync(file, 'utf8')) } catch { return null }
    }
    const mainNum = readContractNum(pathMod.join(docRoot, "PACKAGE-CONTRACT.md"))
    const templateNum = readContractNum(pathMod.join(docRoot, "_template", "my-node", "PACKAGE-CONTRACT.md"))
    add('契约版本=代码', Number(contractCode) === mainNum, `代码 contract-${contractCode} vs 主契约首屏 contract-${mainNum || '?'}${mainNum !== Number(contractCode) ? ' —— 改契约必须同步文档首屏' : ''}`)
    add('契约副本=主契约', templateNum != null && templateNum === mainNum && templateNum > 0, `_template 副本 contract-${templateNum ?? '?'} vs 主契约 contract-${mainNum ?? '?'}${templateNum !== mainNum ? ' —— R7 会把所有包拦成 blocked' : ''}`)
    // ② AGENTS.md 声明条数 vs 命令真表：服务端自助读盘，不信前端传参。
    // 旧版 declaredCount/actualCount 都来自前端、且都被填成 SHELL_AUTOMATION_TOOLS.length
    // —— 自比较永远相等，AGENTS.md 写错命令数也判不红（假闸）。现改为服务端实读 AGENTS.md，
    // 前端传的 commandsCount/actualCount 一律忽略。
    const agentsMd = (() => { try { return fs.readFileSync(pathMod.join(pkgRoot, 'AGENTS.md'), 'utf8') } catch { return '' } })()
    const cmdCheck = commandCountCheck(declaredCommandCount(agentsMd), SHELL_AUTOMATION_TOOLS.length)
    add(cmdCheck.name, cmdCheck.ok, cmdCheck.detail)
    // ③ 包状态总览（读 registry = bootstrap 产物）
    try {
      const registryFile = pathMod.join(pkgRoot, 'registry.json')
      const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
      const pkgs = Array.isArray(reg.packages) ? reg.packages : []
      const active = pkgs.filter((p: { state?: string }) => p.state === 'active').length
      const blockedList = pkgs.filter((p: { state?: string }) => p.state !== 'active')
      add('包装载状态', true, `registry 契约 ${reg.contract || '?'}：active ${active}/${pkgs.length}${blockedList.length ? '；blocked：' + blockedList.map((p: { id?: string; blockedBy?: string[] }) => `${p.id}(${(p.blockedBy || []).length} 条)`).join('、') : ''}`)
    } catch (error) {
      add('包装载状态', false, `registry 读不了：${error instanceof Error ? error.message : String(error)}`)
    }
    // ④ 壳边界抽查：源码态 grep src/ 是否硬编码业务包 id（registry 拿名单）；装机态跳过（无 src）
    const srcDir = pathMod.resolve(pkgRoot, '..', 'src')
    if (fs.existsSync(srcDir)) {
      const pkgIds = (() => { try { const reg = JSON.parse(fs.readFileSync(pathMod.join(pkgRoot, 'registry.json'), 'utf8')); return (Array.isArray(reg.packages) ? reg.packages : []).map((p: { id?: string }) => String(p.id || '')).filter(Boolean) } catch { return [] } })()
      const suspects: string[] = []
      const scan = (rel: string): void => {
        const full = pathMod.join(srcDir, rel)
        let stat
        try { stat = fs.statSync(full) } catch { return }
        if (stat.isDirectory()) { for (const name of fs.readdirSync(full)) scan(pathMod.join(rel, name)); return }
        if (!/\.(ts|vue)$/.test(full) || /test\.ts$/.test(full) || rel.includes('node-packages')) return
        try {
          const text = fs.readFileSync(full, 'utf8')
          for (const id of pkgIds) if (text.includes(`'${id}'`) || text.includes(`"${id}"`)) suspects.push(`${rel} 含 "${id}"`)
        } catch { /* 读不了跳过 */ }
      }
      for (const name of fs.readdirSync(srcDir)) scan(name)
      add('壳不认业务包', suspects.length === 0, suspects.length ? `src/ 里硬编码了业务包 id：${suspects.slice(0, 5).join('；')}` : `src/ 无业务包 id 硬编码（对照 ${pkgIds.length} 只登记包）`)
    } else {
      add('壳不认业务包', true, '装机态无 src/，跳过（该项在源码态审核）')
    }
    // ⑤ 源码态：新增多行块注释警告（CLAUDE.md:19「注释一律单行」只约束新增；全量判红会误伤历史存量）
    if (fs.existsSync(srcDir)) {
      try {
        const diff = execFileSync('git', ['diff', 'HEAD', '--unified=0', '--', 'src'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        const offenders: string[] = []
        for (const line of diff.split(/\r?\n/)) {
          if (!line.startsWith('+') || line.startsWith('+++')) continue
          if (/^\+\s*\/\*/.test(line) && !/\*\/\s*$/.test(line)) offenders.push(line.trim().slice(0, 60))
        }
        add('新增注释单行', offenders.length === 0, offenders.length ? `${offenders.length} 处新增多行块注释（CLAUDE.md:19 约束）：${offenders[0]}…—— 请拆成单行` : '工作区新增注释无多行块注释')
      } catch (error) {
        add('新增注释单行', true, `跳过（git diff 不可用：${error instanceof Error ? error.message.slice(0, 40) : '?'}）`)
      }
    } else {
      add('新增注释单行', true, '装机态跳过（该项在源码态审核）')
    }
    const failed = checks.filter((check) => !check.ok)
    return rsend(200, { ok: failed.length === 0, checks, failed: failed.length })
  }
  if (method === 'POST' && path === '/api/agent/git-branch') {
    if (needConfirm()) return true
    const name = String(body.name || '').trim()
    if (!name || !/^[A-Za-z0-9._/-]+$/.test(name) || name.startsWith('-') || name.includes('..')) return rsend(400, { ok: false, error: '分支名不合法' })
    const sid = String(body.sessionId || '')
    const cwd = String(body.cwd || '').trim() || (sid ? String(readSessionDoc(SESSIONS_ROOT, sid).doc?.cwd || '').trim() : '')
    if (!cwd) return rsend(400, { ok: false, error: '这条会话还没有工作区目录' })
    try {
      if (git(['status', '--porcelain'], cwd)) return rsend(409, { ok: false, error: '工作区有未提交改动，请先提交或清理后再新建/切换分支' })
      git(['checkout', '-b', name], cwd)
      return rsend(200, { ok: true, available: true, state: 'ok', branch: name, readOnly: false })
    } catch (error) {
      return rsend(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  if (method === 'GET' && path === '/api/agent/workspace-instructions') {
    const cwd = String(q.get('cwd') || '').trim()
    if (!cwd) return rsend(200, { ok: true, cwd: '', projectDirs: [], globalDir: '', loaded: [], skipped: [], budgetNote: null, bytes: 0 })
    return rsend(200, { ok: true, ...inspectWorkspaceInstructions(cwd, SESSIONS_ROOT) })
  }
  return false
}
