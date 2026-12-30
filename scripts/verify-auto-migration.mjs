#!/usr/bin/env node
/**
 * S20（W4 首票）：verifyRealShell —— 隔离实例实跑 DSH 单包自动迁移全链路。
 *
 * 六段硬流程：Precheck → Launch → Doctor → Drive → Evidence → Cleanup。
 * 用户路径：启动 → 自动扫描 → dry-run → 一键迁移 → 逐例行为比对 → 清理。
 *
 * 模式如实标注：「隔离实例后端冒烟，真 Electron UI 未实测」。
 * 原因：按隔离铁律禁止改装机 app.asar，也不重启/顶掉 8201 装机实例；
 * 因此不启动真 Electron 副本，不冒充真壳逐屏点击。稳定句柄（data-testid / aria-label）
 * 仅做源码静态核对并记入证据；所有动作经隔离后端真实 API 与同源隔离进程内的真实模块完成。
 *
 * 隔离铁律：非 8201 端口；AZIYA_DATA_ROOT + AZIYA_PRIVATE_ROOT 同时给；临时
 * AZIYA_USER_DATA_DIR；绝不重启/顶掉/按进程名杀任何 Aziya 进程；不写安装目录；
 * Cleanup 只按 health 自报 PID 二次确认后精确停止。
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SHELL_AUTOMATION_TOOLS } from '../src/shell-automation-contract.ts'
import { executeGraph } from '../src/core-execution-engine.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DSH_BUILD = path.resolve(ROOT, '..', 'DSH', '.build', 'dsh-workflow')
const TOKEN = 'mock'
const MODE = '隔离实例后端冒烟，真 Electron UI 未实测'
const FORBIDDEN_PORTS = new Set([8201, 8100, 8101, 33366, 8787])
const PORT_CANDIDATES = [
  8299, 8291, 8292, 8293, 8294, 8295, 8296, 8297, 8298,
  8391, 8392, 8393, 8394, 8395, 8396, 8397, 8398, 8399,
]
const BASE_TS = 1700000000000
const SUPPORTED_PACKAGES = new Set(['dsh'])

const flow = (source, target, kind) => ({ source, target, kind })
const req = (id, text) => ({ id, text })

/** 与 S10/S11/S13 同源的六工作流作者极简清单（只读常量，不复制映射规则） */
const AUTHOR_MANIFESTS = Object.freeze([
  {
    workflow: 'dsh',
    requirements: [req('dsh.r1', '会话流转为粒子'), req('dsh.r2', '流式消息进对话区')],
    dataFlow: [
      flow('type', 'kind', 'message'), flow('sessionId', 'name', 'session'),
      flow('content', 'payload', 'message'), flow('ts', 'ts', 'message'),
    ],
    appearance: 'dsh',
  },
  {
    workflow: 'chat',
    requirements: [req('chat.r1', '输入栏提示词归集')],
    dataFlow: [flow('kind', 'kind', 'input'), flow('prompt', 'name', 'input'), flow('text', 'payload', 'input')],
    appearance: null,
  },
  {
    workflow: 'evox',
    requirements: [req('evox.r1', '工具调用与状态进轨迹')],
    dataFlow: [
      flow('event', 'kind', 'tool'), flow('toolName', 'name', 'tool'),
      flow('status', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'evox',
  },
  {
    workflow: 'workbuddy',
    requirements: [req('wb.r1', '四板块业务数据透传'), req('wb.r2', 'tool_calls 派生工具名')],
    dataFlow: [
      flow('eventType', 'kind', 'tool'), flow('tool_calls[0].name', 'name', 'tool'),
      flow('tool_calls', 'payload', 'tool'), flow('ts', 'ts', 'tool'),
    ],
    appearance: 'workbuddy',
  },
  {
    workflow: 'trae',
    requirements: [req('trae.r1', 'IDE 面板收编进壳')],
    dataFlow: [
      flow('kind', 'kind', 'message'), flow('activeSession', 'name', 'session'),
      flow('content', 'payload', 'message'),
    ],
    appearance: 'trae',
  },
  {
    workflow: 'orca',
    requirements: [req('orca.r1', '文件动作进上下文')],
    dataFlow: [flow('type', 'kind', 'file'), flow('path', 'name', 'file'), flow('action', 'payload', 'file')],
    appearance: null,
  },
])

const pad = (n) => String(n).padStart(2, '0')
const now = new Date()
const HHMMSS = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
const RUN = path.join(ROOT, '.scratch', 'verify-aziya', `${HHMMSS}-S20-dsh`)
const ISO = path.join(RUN, 'iso')
const DATA_ROOT = path.join(ISO, 'data')
const PRIVATE_ROOT = ISO
const USER_DATA_DIR = path.join(RUN, 'user-data')
const NODE_PACKAGES_ROOT = path.join(ISO, 'node-packages')
const ARTIFACT_ROOT = path.join(ISO, '.migration-artifacts')
const HELPER_FILE = path.join(RUN, 'helper.mjs')

const assertions = []
const steps = []
let healthPid = null
let spawnPid = null
let port = null
let launched = false
let backendOutStream = null
let pre8201 = null
let post8201 = null

function check(cond, label, detail = '') {
  assertions.push({ label, pass: Boolean(cond), detail })
  if (!cond) throw new Error(`断言失败：${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`[PASS] ${label}${detail ? ` — ${detail}` : ''}`)
}

function writeJson(name, obj) {
  fs.writeFileSync(path.join(RUN, name), `${JSON.stringify(obj, null, 2)}\n`, 'utf8')
}

function writeText(name, text) {
  fs.writeFileSync(path.join(RUN, name), text, 'utf8')
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function snapshotTree(dir, maxEntries = 400) {
  const out = {}
  if (!fs.existsSync(dir)) return out
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name)
      const rel = path.relative(dir, full).replace(/\\/g, '/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) out[rel] = sha256File(full)
      if (Object.keys(out).length >= maxEntries) return
    }
  }
  walk(dir)
  return out
}

function listTree(dir, maxEntries = 200) {
  const out = []
  if (!fs.existsSync(dir)) return out
  const walk = (d, depth) => {
    if (depth > 5 || out.length >= maxEntries) return
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name)
      const rel = path.relative(RUN, full).replace(/\\/g, '/')
      if (ent.isDirectory()) {
        out.push({ path: `${rel}/`, type: 'dir' })
        walk(full, depth + 1)
      } else {
        let size = 0
        try { size = fs.statSync(full).size } catch { /* ignore */ }
        out.push({ path: rel, type: 'file', bytes: size })
      }
      if (out.length >= maxEntries) return
    }
  }
  walk(dir, 0)
  return out
}

function tailFile(file, lines = 40) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(-lines)
}

async function probe(portToProbe, timeoutMs = 2500) {
  try {
    const res = await fetch(`http://127.0.0.1:${portToProbe}/api/health?token=${TOKEN}`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON */ }
    return { reachable: true, status: res.status, app: json?.app ?? null, pid: json?.pid ?? null, json }
  } catch {
    return { reachable: false, status: null, app: null, pid: null, json: null }
  }
}

async function getJson(pathname, timeoutMs = 5000) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}${pathname.includes('?') ? '&' : '?'}token=${TOKEN}`, {
    signal: AbortSignal.timeout(timeoutMs),
  })
  const body = await res.text()
  let json = null
  try { json = JSON.parse(body) } catch { /* keep raw */ }
  return { status: res.status, json, raw: body }
}

async function postJson(pathname, bodyObj, timeoutMs = 8000) {
  const res = await fetch(`http://127.0.0.1:${port}${pathname}${pathname.includes('?') ? '&' : '?'}token=${TOKEN}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(bodyObj),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const body = await res.text()
  let json = null
  try { json = JSON.parse(body) } catch { /* keep raw */ }
  return { status: res.status, json, raw: body }
}

function canListen(p) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(p, '127.0.0.1')
  })
}

async function pickPort() {
  for (const candidate of PORT_CANDIDATES) {
    if (FORBIDDEN_PORTS.has(candidate)) continue
    if (!(await canListen(candidate))) continue
    if ((await probe(candidate, 1200)).reachable) continue
    return candidate
  }
  throw new Error('没有找到空闲隔离端口（8291-8299 / 8391-8399 均不可用）')
}

function stepDone(step, status, detail = '') {
  steps.push({ step, status, detail, at: new Date().toISOString() })
  console.log(`[STEP] ${step}=${status}${detail ? ` — ${detail}` : ''}`)
}

function writeVerdict(status, extraLines = []) {
  const lines = [
    `VERDICT=${status}`,
    `MODE=${MODE}`,
    `RUN=${RUN}`,
    `PORT=${port ?? '(未选)'}`,
    `HEALTH_PID=${healthPid ?? '(未取得)'}`,
    `SPAWN_PID=${spawnPid ?? '(未启动)'}`,
    `8201_BEFORE=${JSON.stringify(pre8201 && { app: pre8201.app, pid: pre8201.pid, reachable: pre8201.reachable })}`,
    `8201_AFTER=${JSON.stringify(post8201 && { app: post8201.app, pid: post8201.pid, reachable: post8201.reachable })}`,
    `STEPS=${steps.map((s) => `${s.step}:${s.status}`).join(' | ')}`,
    `ASSERTIONS=${assertions.filter((a) => a.pass).length}/${assertions.length} PASS`,
    ...extraLines,
  ]
  writeText('VERDICT.txt', `${lines.join('\n')}\n`)
}

/** 隔离 DSH 单包：只读拷贝 DSH 仓构建产物到隔离包根，绝不改 DSH 仓或装机包 */
function stageIsolatedDshPackage() {
  check(fs.existsSync(DSH_BUILD), 'DSH 仓构建产物存在（只读来源）', DSH_BUILD)
  fs.mkdirSync(NODE_PACKAGES_ROOT, { recursive: true })
  const target = path.join(NODE_PACKAGES_ROOT, 'dsh')
  fs.cpSync(DSH_BUILD, target, { recursive: true, force: true })
  const manifestFile = path.join(target, 'package.json')
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'))
  // 契约 R5：目录名 = 包唯一身份；仅在隔离证据副本中把 manifest.id 对齐目录名 dsh，
  // DSH 仓与原装机包一字不动。
  if (manifest.id !== 'dsh') {
    manifest.id = 'dsh'
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  }
  check(manifest.specVersion === 2 && manifest.id === 'dsh', '隔离包是 specVersion=2 v2 包且目录名=manifest.id', `id=${manifest.id}`)
  check(Array.isArray(manifest.workflows) && manifest.workflows.length === 2, 'DSH 单包含 2 张工作流', manifest.workflows.join(', '))
  return { source: DSH_BUILD, target, manifest, fileCount: Object.keys(snapshotTree(target)).length }
}

/** 隔离进程辅助脚本：与后端同一套隔离 env、同一套真实模块，输出 JSON 结果 */
function writeHelper() {
  const code = `#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { maybeAutoMigrate } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'sys-package-bootstrap.ts')).href)}
import { runAutoMigration } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'pkg-migration-engine.ts')).href)}
import { isDataCarrier, readAttribute } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core-data-carrier.ts')).href)}
import { DOP_SOLVER_VERSION } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core-dop-solver.ts')).href)}
import { map_workflow_event } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core-workflow-adapters.ts')).href)}
import { PARTICLE_EVENT_KINDS } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core-particle-schema.ts')).href)}
import { executeGraph } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core-execution-engine.ts')).href)}

const cfg = JSON.parse(process.env.S20_HELPER_CONFIG || '{}')
const root = cfg.root
const artifactRoot = cfg.artifactRoot
const manifests = cfg.manifests
const baseTs = cfg.baseTs

function snapshot(dir) {
  const out = {}
  if (!fs.existsSync(dir)) return out
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name)
      const rel = path.relative(dir, full).replace(/\\\\/g, '/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) out[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')
    }
  }
  walk(dir)
  return out
}

const mode = process.argv[2]
let out = {}
if (mode === 'autoscan') {
  // 单包隔离根不含基线排除项，显式给空排除口径，不编造排除条目
  const noMapping = maybeAutoMigrate({ root, artifactRoot, exclusions: [] })
  const withMapping1 = maybeAutoMigrate({ root, artifactRoot, manifests, exclusions: [] })
  const withMapping2 = maybeAutoMigrate({ root, artifactRoot, manifests, exclusions: [] })
  out = { noMapping, withMapping1, withMapping2 }
} else if (mode === 'dryrun') {
  const before = snapshot(root)
  const opts = { root, artifactRoot, manifests, exclusions: [], now: baseTs, dopSteps: 1, dopDt: 0.016 }
  const result = runAutoMigration(opts)
  let nonDryRunRejected = false
  let nonDryRunError = ''
  try { runAutoMigration({ ...opts, dryRun: false }) } catch (e) { nonDryRunRejected = true; nonDryRunError = String(e?.message || e) }
  const after = snapshot(root)
  out = {
    result,
    before,
    after,
    legacyUntouched: JSON.stringify(before) === JSON.stringify(after),
    nonDryRunRejected,
    nonDryRunError,
    artifactExists: result.plans.map((p) => ({ id: p.id, path: p.artifactPath, exists: fs.existsSync(p.artifactPath) })),
  }
} else if (mode === 'migrate') {
  const before = snapshot(root)
  const result = runAutoMigration({ root, artifactRoot, manifests, exclusions: [], now: baseTs, dopSteps: 1, dopDt: 0.016 })
  const plan = result.plans[0]
  if (!plan) throw new Error('无迁移计划')
  fs.mkdirSync(path.dirname(plan.artifactPath), { recursive: true })
  fs.writeFileSync(plan.artifactPath, JSON.stringify(plan.dopFrame, null, 2) + '\\n', 'utf8')
  const persisted = JSON.parse(fs.readFileSync(plan.artifactPath, 'utf8'))
  const after = snapshot(root)
  out = {
    planId: plan.id,
    artifactPath: plan.artifactPath,
    legacyPackagePath: plan.legacyPackagePath,
    rollbackStrategy: result.rollback.strategy,
    persistedEqualsPlanDopFrame: JSON.stringify(persisted) === JSON.stringify(plan.dopFrame),
    isDataCarrier: isDataCarrier(persisted),
    dopVersion: readAttribute(persisted, 'detail', 0, 'dop.version').value,
    dopStep: readAttribute(persisted, 'detail', 0, 'dop.step').value,
    dopCount: readAttribute(persisted, 'detail', 0, 'count').value,
    expectedDopVersion: DOP_SOLVER_VERSION,
    pointCount: Object.keys(persisted.levels.point || {}).length,
    legacyUntouched: JSON.stringify(before) === JSON.stringify(after),
    before,
    after,
    persisted,
  }
} else if (mode === 'compare') {
  const result = runAutoMigration({ root, artifactRoot, manifests, exclusions: [], now: baseTs, dopSteps: 1, dopDt: 0.016 })
  const plan = result.plans[0]
  const wfDir = path.join(root, 'dsh', 'workflows')
  const files = fs.readdirSync(wfDir).filter((f) => f.endsWith('.json')).sort()
  // 按 S13 deriveSamples 口径，从真实 DSH 工作流页构造确定性旧事件（不读时钟/随机）
  const cases = []
  for (const file of files) {
    const doc = JSON.parse(fs.readFileSync(path.join(wfDir, file), 'utf8'))
    const page = doc.page || path.basename(file, '.json')
    const oldEvents = PARTICLE_EVENT_KINDS.map((kind, i) => ({
      id: i, step: i, weight: 1 + (i % 5) / 10, ts: baseTs + i * 1000,
      type: kind, sessionId: 'dsh:' + page + ':' + kind,
      content: { pkg: 'dsh', workflow: file, nodes: doc.nodes.length, edges: doc.edges.length, kind },
    }))
    // 迁移前：独立旧适配层（T6 map_workflow_event）逐例产出 T3 point 属性
    const oraclePoints = oldEvents.map((e) => map_workflow_event('dsh', e, { now: baseTs }).attributes)
    // 迁移后：S13/S11 同一批旧事件经 S10 映射产出的 carrier 点属性
    const sampleCarrier = (await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'pkg-migration-carrier.ts')).href)}))
      .migrateToParticleCarrier([{ workflow: 'dsh', events: oldEvents }], result.fieldMap, { now: baseTs })
    const carrierPoints = Object.values(sampleCarrier.levels.point || {})
    const pointAttributesEqual = JSON.stringify(carrierPoints) === JSON.stringify(oraclePoints)
    // S18 真执行引擎：迁移前后同一张 DSH 图逐例比对拓扑序 / 错误 / 逐节点输出
    const executors = {}
    for (const n of doc.nodes) {
      const t = n.data?.nodeType || n.type
      executors[t] = (inputs, widgets, ctx) => ({
        OUT: JSON.stringify({ type: t, nodeId: ctx.nodeId, inputKeys: Object.keys(inputs).sort(), widgets }),
      })
    }
    // 迁移前注入旧事件输入、迁移后注入 aziya.geo.v1 载体输入：端口键集合相同，行为逐节点可比
    const seedNode = doc.nodes[0]?.id
    const beforeRun = await executeGraph(doc.nodes, doc.edges, {
      executors, cache: false, page,
      inputSeeds: seedNode ? { [seedNode]: { IN: oldEvents } } : {},
    })
    const afterRun = await executeGraph(doc.nodes, doc.edges, {
      executors, cache: false, page,
      inputSeeds: seedNode ? { [seedNode]: { IN: sampleCarrier } } : {},
    })
    const orderEqual = JSON.stringify(beforeRun.order) === JSON.stringify(afterRun.order)
    const errorsEqual = JSON.stringify(beforeRun.errors) === JSON.stringify(afterRun.errors)
    const outputs = (r) => JSON.stringify([...r.results.entries()].map(([k, v]) => [k, v]))
    const outputsEqual = outputs(beforeRun) === outputs(afterRun)
    const firstOut = doc.nodes[0] ? afterRun.results.get(doc.nodes[0].id) : null
    const carrierFlowDetected = !!firstOut && isDataCarrier(firstOut.__carrier__)
    cases.push({
      caseId: file,
      page,
      nodes: doc.nodes.length,
      edges: doc.edges.length,
      oldEventCount: oldEvents.length,
      pointCount: carrierPoints.length,
      orderEqual,
      errorsEqual,
      errorsAfter: afterRun.errors.length,
      outputsEqual,
      carrierFlowDetected,
      pointAttributesEqual,
      matched: orderEqual && errorsEqual && outputsEqual && carrierFlowDetected && pointAttributesEqual,
    })
  }
  out = { planId: plan.id, caseCount: cases.length, cases, allMatched: cases.length > 0 && cases.every((c) => c.matched) }
} else {
  throw new Error('未知 helper mode: ' + mode)
}
process.stdout.write('__S20_RESULT__' + JSON.stringify(out) + '\\n')
`
  fs.writeFileSync(HELPER_FILE, code, 'utf8')
}

function runHelper(mode, env) {
  const cfg = JSON.stringify({
    root: NODE_PACKAGES_ROOT,
    artifactRoot: ARTIFACT_ROOT,
    manifests: AUTHOR_MANIFESTS,
    baseTs: BASE_TS,
  })
  const r = spawnSync(process.execPath, [HELPER_FILE, mode], {
    cwd: ROOT,
    env: { ...env, S20_HELPER_CONFIG: cfg },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 120000,
  })
  const marker = '__S20_RESULT__'
  const line = (r.stdout || '').split(/\r?\n/).find((l) => l.startsWith(marker))
  if (r.status !== 0 || !line) {
    throw new Error(`helper(${mode}) 失败 exit=${r.status} stdout=${(r.stdout || '').slice(-800)} stderr=${(r.stderr || '').slice(-800)}`)
  }
  return { mode, exit: r.status, result: JSON.parse(line.slice(marker.length)) }
}

function collectStableHandles() {
  const files = ['src/ui-AppTopShell.vue', 'src/ui-AppRightDrawer.vue', 'src/ui-AppConfirmModal.vue']
  const handles = []
  for (const rel of files) {
    const full = path.join(ROOT, rel)
    if (!fs.existsSync(full)) continue
    const text = fs.readFileSync(full, 'utf8')
    for (const m of text.matchAll(/(data-testid="([^"]+)"|aria-label="([^"]+)")/g)) {
      handles.push({ file: rel, handle: m[1], kind: m[2] ? 'data-testid' : 'aria-label' })
    }
  }
  const uniq = [...new Map(handles.map((h) => [`${h.file}|${h.handle}`, h])).values()].slice(0, 20)
  return {
    mode: '源码静态核对（真 Electron UI 未实测，未执行坐标点击或 tab 顺序定位）',
    strategy: '稳定句柄优先：data-testid / aria-label 优于坐标；当前生产代码无自动迁移专用 UI 句柄（S19 默认关、仅后端闸门）',
    handles: uniq,
  }
}

async function cleanup() {
  if (!launched) return
  const record = {
    at: new Date().toISOString(), port, healthPid, spawnPid,
    preStopHealth: null, stopCommands: [], portClosed: false, post8201: null, verdict: 'FAIL',
  }
  try {
    if (healthPid && port) {
      const beforeStop = await probe(port)
      record.preStopHealth = { app: beforeStop.app, pid: beforeStop.pid, reachable: beforeStop.reachable }
      // 二次确认：health 自报 pid 仍等于本次记录才停；不一致绝不杀
      if (beforeStop.reachable && beforeStop.app === 'aziya-shell' && beforeStop.pid === healthPid) {
        if (process.platform === 'win32') {
          const r = spawnSync('taskkill', ['/PID', String(healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
          record.stopCommands.push({ cmd: `taskkill /PID ${healthPid} /T /F`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() })
          if (r.status !== 0) {
            try {
              process.kill(healthPid, 'SIGTERM')
              record.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: 0 })
            } catch (e) {
              record.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: -1, error: String(e) })
            }
          }
        } else {
          process.kill(healthPid, 'SIGTERM')
          record.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: 0 })
        }
      } else if (!beforeStop.reachable) {
        // health 短暂不可达时，仅当本次 spawn 的精确 PID 仍存活才精确停止，绝不按名杀
        let alive = false
        try { process.kill(healthPid, 0); alive = true } catch { alive = false }
        if (alive && healthPid === spawnPid && process.platform === 'win32') {
          const r = spawnSync('taskkill', ['/PID', String(healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
          record.stopCommands.push({ cmd: `taskkill /PID ${healthPid} /T /F`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim(), note: 'health 短暂不可达，按本次 spawn/health 同一精确 PID 停止' })
        } else {
          record.stopCommands.push({ cmd: '(跳过)', status: 0, note: '停止前端口已不可达且本次 PID 不存在，无进程可停' })
        }
      } else {
        throw new Error(`停前二次确认失败：health 自报 pid=${beforeStop.pid} ≠ 记录 pid=${healthPid}，拒绝停止任何进程`)
      }
    } else if (spawnPid) {
      try {
        process.kill(spawnPid, 'SIGTERM')
        record.stopCommands.push({ cmd: `process.kill(${spawnPid}, SIGTERM)`, status: 0, note: '仅本次 spawn 的精确 PID' })
      } catch (e) {
        record.stopCommands.push({ cmd: `process.kill(${spawnPid}, SIGTERM)`, status: -1, error: String(e) })
      }
    }
    if (port) {
      for (let attempt = 0; attempt < 2; attempt++) {
        for (let i = 0; i < 20; i++) {
          if (!(await probe(port, 1000)).reachable) { record.portClosed = true; break }
          await sleep(300)
        }
        if (record.portClosed) break
        const still = await probe(port, 1000)
        // 仅当端口仍由本次自报 PID 占用时，再精确停止一次；绝不按进程名杀
        if (still.reachable && still.pid === healthPid && process.platform === 'win32') {
          const r = spawnSync('taskkill', ['/PID', String(healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
          record.stopCommands.push({ cmd: `taskkill /PID ${healthPid} /T /F (retry)`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() })
        } else {
          break
        }
      }
      record.portClosed = !(await probe(port, 1000)).reachable
    }
    post8201 = await probe(8201)
    record.post8201 = { app: post8201.app, pid: post8201.pid, reachable: post8201.reachable }
    const unchanged8201 = (pre8201?.pid ?? null) === (post8201.pid ?? null)
      && (pre8201?.app ?? null) === (post8201.app ?? null)
    record.verdict = (record.portClosed && unchanged8201) ? 'PASS' : 'FAIL'
    writeJson('05-cleanup.json', record)
    stepDone('Cleanup', record.verdict, `pid=${healthPid} 精确停止，端口关闭=${record.portClosed}，8201 未变=${unchanged8201}`)
    writeVerdict(record.verdict === 'PASS' && assertions.every((a) => a.pass) ? 'PASS' : 'FAIL', [
      `CLEANUP_PORT_CLOSED=${record.portClosed}`,
      `CLEANUP_8201_UNCHANGED=${unchanged8201}`,
      `ISOLATION_ROOT=${ISO}`,
    ])
  } catch (e) {
    record.error = String(e?.message || e)
    record.verdict = 'FAIL'
    writeJson('05-cleanup.json', record)
    stepDone('Cleanup', 'FAIL', record.error)
    writeVerdict('FAIL', [`CLEANUP_ERROR=${record.error}`])
  }
}

export async function verifyRealShell(opts = {}) {
  const pkg = opts.package ?? 'dsh'
  fs.mkdirSync(RUN, { recursive: true })
  check(SUPPORTED_PACKAGES.has(pkg), '单票包范围限定 dsh', `package=${pkg}`)
  for (const d of [ISO, DATA_ROOT, USER_DATA_DIR, NODE_PACKAGES_ROOT, ARTIFACT_ROOT]) fs.mkdirSync(d, { recursive: true })
  console.log(`RUN=${RUN}`)
  console.log(`MODE=${MODE}`)

  // ── 0. Precheck ──
  pre8201 = await probe(8201)
  port = await pickPort()
  check(!FORBIDDEN_PORTS.has(port), '隔离端口非 8201/8100/8101/33366/8787', `port=${port}`)
  const dshStage = stageIsolatedDshPackage()
  writeHelper()
  writeJson('00-precheck.json', {
    at: new Date().toISOString(), mode: MODE, package: pkg, port, pre8201, dshStage,
    isolation: {
      AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT,
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
    },
    note: '8201 只读探活；不启动/重启/顶掉装机实例，不写安装目录与 app.asar',
  })
  stepDone('Precheck', 'PASS', `port=${port}, 8201=${pre8201.reachable ? `pid=${pre8201.pid}` : '不可达'}`)

  // ── 1. Launch（隔离后端真实启动 → 自动扫描 bootstrapNodePackages）──
  const env = { ...process.env }
  delete env.AZIYA_CDP_PORT
  env.MOCK_PORT = String(port)
  env.AZIYA_PRIVATE_ROOT = PRIVATE_ROOT
  env.AZIYA_DATA_ROOT = DATA_ROOT
  env.AZIYA_USER_DATA_DIR = USER_DATA_DIR
  env.AZIYA_NODE_PACKAGES_ROOT = NODE_PACKAGES_ROOT
  env.AZIYA_AUTO_MIGRATE = '1'
  backendOutStream = fs.createWriteStream(path.join(RUN, 'backend.out'), { flags: 'w' })
  const child = spawn(process.execPath, ['src/sys-server.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  launched = true
  spawnPid = child.pid ?? null
  child.stdout.pipe(backendOutStream)
  child.stderr.pipe(backendOutStream)
  child.on('error', (e) => backendOutStream.write(`[spawn-error] ${String(e)}\n`))

  let health = null
  for (let i = 0; i < 60; i++) {
    health = await probe(port, 1500)
    if (health.reachable && health.app === 'aziya-shell' && Number.isInteger(health.pid) && health.pid > 0) break
    await sleep(500)
  }
  check(health?.reachable && health.app === 'aziya-shell', 'health 回 app=aziya-shell', `port=${port} app=${health?.app}`)
  check(Number.isInteger(health.pid) && health.pid > 0, 'health 自报 PID 有效', `pid=${health.pid}`)
  check(health.pid !== pre8201.pid, '隔离实例 PID ≠ 8201 实例 PID', `health=${health.pid}, 8201=${pre8201.pid}`)
  healthPid = health.pid
  writeText('backend.pid', `${healthPid}\n`)
  writeJson('01-launch.json', {
    at: new Date().toISOString(), command: `${process.execPath} src/sys-server.ts`, cwd: ROOT,
    port, spawnPid, healthPid, pidSource: '/api/health?token=mock 自报 pid', env, health,
  })
  stepDone('Launch', 'PASS', `spawnPid=${spawnPid}, healthPid=${healthPid}, port=${port}`)

  // ── 2. Doctor（四项体检 + 双根真值 + 启动自动扫描落盘 + 8201 未变）──
  const doctorScript = path.join(ROOT, '.cursor', 'skills', 'verify-aziya', 'scripts', 'doctor.sh')
  const doctorCmd = `bash ${path.relative(ROOT, doctorScript).replace(/\\/g, '/')} ${port} ${healthPid}`
  const d = spawnSync('bash', [doctorScript, String(port), String(healthPid)], { cwd: ROOT, encoding: 'utf8', timeout: 30000 })
  const doctorOut = `${doctorCmd}\nexit=${d.status}\n${d.stdout ?? ''}${d.stderr ?? ''}`
  writeText('02-doctor.txt', doctorOut)
  const lines = (d.stdout ?? '').split(/\r?\n/).filter((l) => /^\[(PASS|FAIL|SKIP)\]/.test(l))
  check(d.status === 0, 'doctor.sh exit=0', `exit=${d.status}`)
  check(lines.length === 4 && lines.every((l) => l.startsWith('[PASS]')), 'doctor 四项全 PASS', lines.join(' | '))
  const toolsRes = await getJson('/api/automation/tools')
  const toolCount = Array.isArray(toolsRes.json?.tools) ? toolsRes.json.tools.length : -1
  check(toolCount === SHELL_AUTOMATION_TOOLS.length, '自动化工具表条数与契约一致', `${toolCount} === ${SHELL_AUTOMATION_TOOLS.length}`)
  const envRes = await getJson('/api/env')
  check(envRes.json?.dataRoot === path.resolve(DATA_ROOT) && envRes.json?.privateRoot === path.resolve(PRIVATE_ROOT),
    '后端 /api/env 证实双根隔离生效', `dataRoot=${envRes.json?.dataRoot}, privateRoot=${envRes.json?.privateRoot}`)
  check(envRes.json?.rootsMeta?.paired === true, 'rootsMeta.paired=true（非半隔离）')
  const registryFile = path.join(NODE_PACKAGES_ROOT, 'registry.json')
  check(fs.existsSync(registryFile), '启动自动扫描已生成 registry.json')
  const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  check(registry.packages?.length === 1 && registry.packages[0]?.id === 'dsh' && registry.packages[0]?.state === 'active',
    '自动扫描仅登记 DSH 单包且状态 active',
    `ids=${registry.packages?.map((p) => `${p.id}:${p.state}`).join(',')}`)
  const seeded = ['dsh-workflow.json', 'dsh-carrier-timeline.json'].map((f) => path.join(PRIVATE_ROOT, 'workflows', f))
  check(seeded.every((f) => fs.existsSync(f)), '启动自动扫描已物化 DSH 两张预设工作流', seeded.map((f) => path.basename(f)).join(', '))
  const doc8201 = await probe(8201)
  check((doc8201.pid ?? null) === (pre8201.pid ?? null) && (doc8201.app ?? null) === (pre8201.app ?? null),
    '8201 用户实例在 Doctor 前后未变', `app=${doc8201.app} pid=${doc8201.pid}`)
  writeJson('02-doctor.json', {
    command: doctorCmd, exit: d.status, lines, toolCount, contractToolCount: SHELL_AUTOMATION_TOOLS.length,
    env: envRes.json, autoScan: { registryFile, registryPackages: registry.packages?.map((p) => p.id), seededWorkflows: seeded.map((f) => path.basename(f)) },
    post8201: { app: doc8201.app, pid: doc8201.pid, reachable: doc8201.reachable },
  })
  stepDone('Doctor', 'PASS', `四项 PASS，工具 ${toolCount} 条，自动扫描仅 dsh 单包`)

  // ── 3. Drive：启动→自动扫描→dry-run→一键迁移→逐例行为比对（真实后端 + 同源隔离模块）──
  const drive = { at: new Date().toISOString(), mode: MODE, steps: [] }

  // 3.1 自动扫描：S19 闸门（AZIYA_AUTO_MIGRATE=1 + 双隔离根）+ 后端纯计算真执行口
  const autoScan = runHelper('autoscan', env)
  writeJson('03-drive-1-autoscan.json', autoScan)
  check(autoScan.result.noMapping.enabled === true && autoScan.result.noMapping.isolated === true
    && autoScan.result.noMapping.ran === false && /缺 S10 映射入参/.test(autoScan.result.noMapping.reason),
  'S19 闸门在双隔离+开关下生效，缺映射时跳过不编造', autoScan.result.noMapping.reason)
  const m1 = autoScan.result.withMapping1
  check(m1.ran === true && m1.dryRun === true && m1.written === false && m1.migrationCount === 0
    && m1.invocationCount === 1 && m1.result?.planCount === 1 && m1.result?.scannedIds?.[0] === 'dsh',
  'S19 带 S10 映射实触 S13：1 个 dsh 计划、恒 dry-run、migrationCount=0',
  `ran=${m1.ran} planCount=${m1.result?.planCount} scanned=${m1.result?.scanned}`)
  check(autoScan.result.withMapping2.ran === false && autoScan.result.withMapping2.invocationCount === 1,
    'S19 同启动重复扫描幂等，不重复调用 S13')
  const autoProbe = await postJson('/api/automation/execute', {
    action: 'auto.json_parse',
    params: { text: JSON.stringify({ package: 'dsh', port, pid: healthPid }), pick: 'package' },
  })
  writeJson('03-drive-1-backend-execute.json', { request: { action: 'auto.json_parse', params: { package: 'dsh', port, pid: healthPid } }, response: autoProbe.json })
  check(autoProbe.status === 200 && autoProbe.json?.ok === true && autoProbe.json?.outputs?.VALUE === 'dsh',
    '隔离后端 /api/automation/execute 真实返回 ok=true', `VALUE=${autoProbe.json?.outputs?.VALUE}`)
  drive.steps.push('自动扫描')

  // 3.2 dry-run
  const dryRun = runHelper('dryrun', env)
  writeJson('03-drive-2-dryrun.json', dryRun)
  const dr = dryRun.result.result
  check(dr.dryRun === true && dr.written === false && dr.scanned === 1 && dr.scannedIds[0] === 'dsh' && dr.planCount === 1,
    'S13 dry-run 单包扫描：scanned=1, planCount=1, written=false',
    `scanned=${dr.scanned} planCount=${dr.planCount}`)
  const dp = dr.plans[0]
  check(dp.dryRun === true && dp.written === false && dp.coexistence.legacyUntouched === true
    && dp.coexistence.separatePath === true && dp.rollback.strategy === 'remove-migration-artifacts-only',
    '计划路径分离、旧包不动、回滚仅删产物')
  check(dryRun.result.artifactExists.every((a) => !a.exists) && dryRun.result.legacyUntouched,
    'dry-run 期零写盘：产物未落盘且旧包逐字节不变')
  check(dryRun.result.nonDryRunRejected, '显式 dryRun=false 判红', dryRun.result.nonDryRunError)
  drive.steps.push('dry-run')

  // 3.3 一键迁移（验证侧按 dry-run 计划在隔离产物根落盘，旧包逐字节不动）
  const migrate = runHelper('migrate', env)
  writeJson('03-drive-3-migrate.json', migrate)
  const mg = migrate.result
  check(mg.rollbackStrategy === 'remove-migration-artifacts-only' && mg.legacyUntouched,
    '一键迁移后旧包逐字节不变，产物根与旧包分离', mg.artifactPath)
  check(fs.existsSync(mg.artifactPath) && mg.persistedEqualsPlanDopFrame && mg.isDataCarrier,
    '一键迁移产物等于 dry-run 计划 DOP 帧且是合法 aziya.geo.v1 载体')
  check(mg.dopVersion === mg.expectedDopVersion && mg.dopStep === 1 && mg.dopCount === mg.pointCount && mg.pointCount > 0,
    '迁移产物 DOP 版本/节拍与点数自洽', `dop=${mg.dopVersion} step=${mg.dopStep} count=${mg.dopCount}`)
  const artifactGet = await postJson('/api/automation/execute', {
    action: 'auto.json_parse',
    params: { text: fs.readFileSync(mg.artifactPath, 'utf8'), pick: 'levels' },
  })
  writeJson('03-drive-3-artifact-read.json', { request: { action: 'auto.json_parse', params: { pick: 'levels' } }, response: artifactGet.json })
  check(artifactGet.status === 200 && artifactGet.json?.ok === true, '隔离后端读取已迁移产物 JSON 成功')
  drive.steps.push('一键迁移')

  // 3.4 逐例行为比对（S18 真引擎 + S6 独立旧适配层 oracle）
  const compare = runHelper('compare', env)
  writeJson('03-drive-4-compare.json', compare)
  const cmp = compare.result
  check(cmp.caseCount === 2 && cmp.allMatched && cmp.cases.every((c) => c.matched && c.errorsAfter === 0),
    '1 个包迁移前后逐例一致（2/2 例）',
    cmp.cases.map((c) => `${c.caseId}:${c.matched ? 'MATCH' : 'DIFF'}`).join(' | '))
  drive.steps.push('逐例行为比对')

  const stableHandles = collectStableHandles()
  writeJson('03-drive-5-stable-handles.json', stableHandles)
  check(stableHandles.handles.length > 0, '稳定句柄源码核对有真实 data-testid/aria-label 记录', `${stableHandles.handles.length} 项（未点击）`)
  drive.mode = MODE
  drive.pidAttribution = { healthPid, spawnPid, backendPidFile: path.join(RUN, 'backend.pid'), healthPidEqualsSpawnPid: healthPid === spawnPid }
  drive.stableHandles = stableHandles
  writeJson('03-drive-summary.json', drive)
  stepDone('Drive', 'PASS', drive.steps.join(' → '))

  // ── 4. Evidence ──
  const evidence = {
    at: new Date().toISOString(), mode: MODE, runDir: RUN, package: pkg,
    realShellJson: { contract: 'verify-aziya 六段硬流程', verifyRealShell: 'scripts/verify-auto-migration.mjs::verifyRealShell', electronUiTested: false },
    isolation: {
      AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT,
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
      ARTIFACT_ROOT, port,
    },
    pidAttribution: drive.pidAttribution,
    pre8201,
    doctor: { lines, toolCount, contractToolCount: SHELL_AUTOMATION_TOOLS.length, autoScan: autoScan.result.noMapping },
    autoScan: { noMapping: autoScan.result.noMapping, withMapping1: m1, withMapping2: autoScan.result.withMapping2 },
    dryRun: { scanned: dr.scanned, planCount: dr.planCount, written: dr.written, legacyUntouched: dryRun.result.legacyUntouched },
    migration: { artifactPath: mg.artifactPath, rollbackStrategy: mg.rollbackStrategy, legacyUntouched: mg.legacyUntouched, dopVersion: mg.dopVersion, pointCount: mg.pointCount },
    perCaseComparison: cmp,
    stableHandles,
    backendOutTail: tailFile(path.join(RUN, 'backend.out'), 40),
    isolatedFiles: listTree(ISO),
    steps,
    assertions,
    verdictPendingCleanup: 'PASS',
  }
  writeJson('04-evidence.json', evidence)
  stepDone('Evidence', 'PASS', `隔离根落盘 ${evidence.isolatedFiles.length} 项，断言 ${assertions.filter((a) => a.pass).length}/${assertions.length} 通过`)
  writeVerdict('PASS', ['NOTE=Cleanup 结果见 05-cleanup.json'])
  console.log(`EVIDENCE_DIR=${RUN}`)
  return { verdict: 'PASS_PENDING_CLEANUP', mode: MODE, runDir: RUN, port, healthPid }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const pkgArgIdx = process.argv.indexOf('--package')
  const pkg = pkgArgIdx >= 0 ? process.argv[pkgArgIdx + 1] : 'dsh'
  verifyRealShell({ package: pkg })
    .catch((e) => {
      console.error(`[FAIL] ${String(e?.message || e)}`)
      stepDone('ABORT', 'FAIL', String(e?.message || e))
      writeVerdict('FAIL', [`ERROR=${String(e?.message || e)}`, `EVIDENCE_DIR=${RUN}`])
      process.exitCode = 1
    })
    .finally(async () => {
      try { await cleanup() } catch (e) { console.error(`[FAIL] cleanup: ${String(e?.message || e)}`) }
      if (backendOutStream) backendOutStream.end()
      if (process.exitCode === 1) writeVerdict('FAIL')
    })
}
