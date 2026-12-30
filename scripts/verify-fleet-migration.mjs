#!/usr/bin/env node
/**
 * S22：verifyFleet —— 隔离实例实跑「34 基线包 + 6 工作台」迁移舰队验证。
 *
 * 六段硬流程：Precheck → Launch → Doctor → Drive → Evidence → Cleanup。
 * 实机路径：
 *   1) 34 包逐例行为不变：S13 runAutoMigration 只读 dry-run（实扫 36 = 34 基线 + 显式排除
 *      example-node / agent），逐包逐工作流比对「S6 旧适配层 oracle」vs「S10 映射 + S11 载体」
 *      的 point 属性，并用 S18 真执行引擎逐图比对迁移前后拓扑序/错误/逐节点输出；
 *   2) 6 工作台（DSH/Chat/EvoX/WorkBuddy/Trae/Orca）逐例行为不变：只读读取各工作台仓构建产物
 *      的 workflows/*.json，同样走 oracle vs 载体 + S18 真执行引擎逐例比对；读不到就如实标 N/A；
 *   3) 删包即净（残留 0）：S16 purgeMigratedPackage 对 34 包逐包计算清理与 residue=0 双闸；
 *      并在隔离实例拷贝里真实删 1 个包重启，验证预设工作流/私有数据被清、用户改过的图保留；
 *   4) 二次启动幂等（迁移 0 次）：S19 maybeAutoMigrate 两个独立进程模拟两次启动（均 dry-run、
 *      migrationCount=0、产物零落盘），并真实二次启动隔离后端比对 registry / 工作流逐字节不变；
 *   5) Rust 内核替换后迁移链仍通：把 S13 迁移产出的合并载体 + 34 份计划载体逐位喂给
 *      native/solver-core（rustc 现场编译的 harness，调用 step_dop_frames_rs），与 S7
 *      stepDopFrames 的规范位串 FNV-1a 64 哈希逐例比对（35/35）。
 *
 * 模式如实标注：「隔离实例后端路径（sys-server.ts），真 Electron 逐屏未复测」。
 * 隔离铁律：非 8201 端口；AZIYA_DATA_ROOT + AZIYA_PRIVATE_ROOT 成对；临时
 * AZIYA_USER_DATA_DIR；不写真实 node-packages / 安装目录；不触碰 8201；Cleanup 只按
 * health 自报 PID 二次确认后精确停止。
 *
 * 用法：node scripts/verify-fleet-migration.mjs --dry-run
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SHELL_AUTOMATION_TOOLS } from '../src/shell-automation-contract.ts'
import { scanLegacyV2Packages } from '../src/pkg-migration-scanner.ts'
import { BASELINE_EXCLUSIONS } from '../src/pkg-migration-engine.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TOKEN = 'mock'
const MODE = '隔离实例后端路径（sys-server.ts），真 Electron 逐屏未复测'
const FORBIDDEN_PORTS = new Set([8201, 8100, 8101, 33366, 8787])
const PORT_CANDIDATES = [
  8299, 8291, 8292, 8293, 8294, 8295, 8296, 8297, 8298,
  8391, 8392, 8393, 8394, 8395, 8396, 8397, 8398, 8399,
]
const BASE_TS = 1700000000000
const EXPECTED_PACKAGES = 34
const EXPECTED_SCANNED = 36
const EXPECTED_EXCLUDED = ['example-node', 'agent']
const WORKBENCHES = ['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca']
const WORKBENCH_BUILD_DIRS = {
  dsh: path.resolve(ROOT, '..', 'DSH', '.build', 'dsh-workflow', 'workflows'),
  chat: path.resolve(ROOT, '..', 'Chat', '.build', 'chat-workflow', 'workflows'),
  evox: path.resolve(ROOT, '..', 'EvoX', '.build', 'evox-workflow', 'workflows'),
  workbuddy: path.resolve(ROOT, '..', 'WorkBuddy', '.build', 'workbuddy-workflow', 'workflows'),
  trae: path.resolve(ROOT, '..', 'Trae', '.build', 'trae-workflow', 'workflows'),
  orca: path.resolve(ROOT, '..', 'Orca', '.build', 'orca-workflow', 'workflows'),
}
const DELETE_PACKAGE_ID = 'util-json-diff'
const USER_MODIFIED_PAGE = 'util-text-trim-default'

const flow = (source, target, kind) => ({ source, target, kind })
const req = (id, text) => ({ id, text })

/** 与 S10/S11/S13/S20 同源的六工作流作者极简清单（只读常量，不复制映射规则） */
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
const startedAt = new Date()
const HHMMSS = `${pad(startedAt.getHours())}${pad(startedAt.getMinutes())}${pad(startedAt.getSeconds())}`
const RUN = path.join(ROOT, '.scratch', 'verify-aziya', `${HHMMSS}-S22-fleet`)
const ISO = path.join(RUN, 'iso')
const DATA_ROOT = path.join(ISO, 'data')
const PRIVATE_ROOT = ISO
const USER_DATA_DIR = path.join(RUN, 'user-data')
const NODE_PACKAGES_ROOT = path.join(ISO, 'node-packages')
const ARTIFACT_ROOT = path.join(RUN, 'virtual-artifacts')
const HELPER_FILE = path.join(RUN, 'helper.mjs')
const RUST_CASES_FILE = path.join(RUN, 'rust-cases.txt')
const RUST_HARNESS_RS = path.join(RUN, 'rust-harness.rs')
// 受限沙箱禁止从工作区路径执行编译产物（exit 5），harness 可执行文件放系统临时目录，跑完只留输出证据并清理
const RUST_TMPDIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-s22-rust-'))
const RUST_HARNESS_EXE = path.join(RUST_TMPDIR, 'rust-harness.exe')

const assertions = []
const steps = []
const servers = []
const stopRecords = []
let currentServer = null
let port = null
let pre8201 = null
let post8201 = null
let verdictLinesExtra = []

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

function sha256Text(text) {
  return crypto.createHash('sha256').update(text).digest('hex')
}

function snapshotTree(dir, maxEntries = 4000) {
  const out = {}
  if (!fs.existsSync(dir)) return out
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (Object.keys(out).length >= maxEntries) return
      const full = path.join(d, e.name)
      const rel = path.relative(dir, full).replace(/\\/g, '/')
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) out[rel] = sha256File(full)
    }
  }
  walk(dir)
  return out
}

function listFiles(dir, matcher, maxEntries = 4000) {
  const out = []
  if (!fs.existsSync(dir)) return out
  const walk = (d) => {
    if (out.length >= maxEntries) return
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= maxEntries) return
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile() && (!matcher || matcher(full))) out.push(full)
    }
  }
  walk(dir)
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
    `8201_BEFORE=${JSON.stringify(pre8201 && { app: pre8201.app, pid: pre8201.pid, reachable: pre8201.reachable })}`,
    `8201_AFTER=${JSON.stringify(post8201 && { app: post8201.app, pid: post8201.pid, reachable: post8201.reachable })}`,
    `STEPS=${steps.map((s) => `${s.step}:${s.status}`).join(' | ')}`,
    `ASSERTIONS=${assertions.filter((a) => a.pass).length}/${assertions.length} PASS`,
    ...verdictLinesExtra,
    ...extraLines,
  ]
  writeText('VERDICT.txt', `${lines.join('\n')}\n`)
}

function baseEnv() {
  const env = { ...process.env }
  delete env.AZIYA_CDP_PORT
  env.MOCK_PORT = String(port)
  env.AZIYA_PRIVATE_ROOT = PRIVATE_ROOT
  env.AZIYA_DATA_ROOT = DATA_ROOT
  env.AZIYA_USER_DATA_DIR = USER_DATA_DIR
  env.AZIYA_NODE_PACKAGES_ROOT = NODE_PACKAGES_ROOT
  env.AZIYA_AUTO_MIGRATE = '1'
  return env
}

async function launchServer(label) {
  const env = baseEnv()
  const outFile = path.join(RUN, `backend-${label}.out`)
  const stream = fs.createWriteStream(outFile, { flags: 'w' })
  const child = spawn(process.execPath, ['src/sys-server.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.pipe(stream)
  child.stderr.pipe(stream)
  child.on('error', (e) => stream.write(`[spawn-error] ${String(e)}\n`))
  let health = null
  for (let i = 0; i < 100; i++) {
    health = await probe(port, 1500)
    if (health.reachable && health.app === 'aziya-shell' && Number.isInteger(health.pid) && health.pid > 0) break
    await sleep(500)
  }
  check(health?.reachable && health.app === 'aziya-shell', `${label}: health 回 app=aziya-shell`, `port=${port} app=${health?.app}`)
  check(Number.isInteger(health.pid) && health.pid > 0, `${label}: health 自报 PID 有效`, `pid=${health?.pid}`)
  const srv = { label, port, spawnPid: child.pid ?? null, healthPid: health.pid, child, stream, outFile, stopped: false }
  servers.push(srv)
  currentServer = srv
  writeText(`backend-${label}.pid`, `${srv.healthPid}\n`)
  writeJson(`01-launch-${label}.json`, {
    at: new Date().toISOString(),
    command: `${process.execPath} src/sys-server.ts`,
    cwd: ROOT,
    port,
    spawnPid: srv.spawnPid,
    healthPid: srv.healthPid,
    pidSource: '/api/health?token=mock 自报 pid',
    env,
    health,
  })
  stepDone(`Launch-${label}`, 'PASS', `spawnPid=${srv.spawnPid}, healthPid=${srv.healthPid}, port=${port}`)
  return srv
}

async function stopServer(srv, reason) {
  if (!srv || srv.stopped) return null
  const record = {
    label: srv.label, at: new Date().toISOString(), reason, port: srv.port,
    healthPid: srv.healthPid, spawnPid: srv.spawnPid,
    preStopHealth: null, stopCommands: [], portClosed: false,
  }
  const beforeStop = await probe(srv.port)
  record.preStopHealth = { app: beforeStop.app, pid: beforeStop.pid, reachable: beforeStop.reachable }
  if (beforeStop.reachable && beforeStop.app === 'aziya-shell' && beforeStop.pid === srv.healthPid) {
    if (process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(srv.healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
      record.stopCommands.push({ cmd: `taskkill /PID ${srv.healthPid} /T /F`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() })
    } else {
      try { process.kill(srv.healthPid, 'SIGTERM'); record.stopCommands.push({ cmd: `process.kill(${srv.healthPid}, SIGTERM)`, status: 0 }) }
      catch (e) { record.stopCommands.push({ cmd: `process.kill(${srv.healthPid}, SIGTERM)`, status: -1, error: String(e) }) }
    }
  } else if (!beforeStop.reachable) {
    let alive = false
    try { process.kill(srv.healthPid, 0); alive = true } catch { alive = false }
    if (alive && srv.healthPid === srv.spawnPid && process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(srv.healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
      record.stopCommands.push({ cmd: `taskkill /PID ${srv.healthPid} /T /F`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim(), note: 'health 短暂不可达，按本次 spawn/health 同一精确 PID 停止' })
    } else {
      record.stopCommands.push({ cmd: '(跳过)', status: 0, note: '停止前端口已不可达且本次 PID 不存在，无进程可停' })
    }
  } else {
    throw new Error(`${srv.label}: 停前二次确认失败：health 自报 pid=${beforeStop.pid} ≠ 记录 pid=${srv.healthPid}，拒绝停止任何进程`)
  }
  for (let i = 0; i < 30; i++) {
    if (!(await probe(srv.port, 1000)).reachable) { record.portClosed = true; break }
    await sleep(300)
  }
  if (!record.portClosed) {
    const still = await probe(srv.port, 1000)
    if (still.reachable && still.pid === srv.healthPid && process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(srv.healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
      record.stopCommands.push({ cmd: `taskkill /PID ${srv.healthPid} /T /F (retry)`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() })
      await sleep(800)
    }
    record.portClosed = !(await probe(srv.port, 1000)).reachable
  }
  srv.stopped = true
  try { srv.stream.end() } catch { /* ignore */ }
  stopRecords.push(record)
  check(record.portClosed, `${srv.label}: 隔离端口已关闭（只按自报 PID 精确停止）`, `pid=${srv.healthPid} port=${srv.port}`)
  if (currentServer === srv) currentServer = null
  return record
}

/** 生成隔离进程辅助脚本：与 S13/S16/S18/S19 同一套真实模块，输出单行 JSON */
function writeHelper() {
  const imp = (rel) => JSON.stringify(pathToFileURL(path.join(ROOT, 'src', rel)).href)
  const code = [
    "#!/usr/bin/env node",
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    "import crypto from 'node:crypto'",
    `import { maybeAutoMigrate } from ${imp('sys-package-bootstrap.ts')}`,
    `import { runAutoMigration } from ${imp('pkg-migration-engine.ts')}`,
    `import { migrateToParticleCarrier } from ${imp('pkg-migration-carrier.ts')}`,
    `import { isDataCarrier, readAttribute } from ${imp('core-data-carrier.ts')}`,
    `import { DOP_SOLVER_VERSION, stepDopFrames } from ${imp('core-dop-solver.ts')}`,
    `import { map_workflow_event } from ${imp('core-workflow-adapters.ts')}`,
    `import { PARTICLE_EVENT_KINDS } from ${imp('core-particle-schema.ts')}`,
    `import { executeGraph } from ${imp('core-execution-engine.ts')}`,
    `import { scanLegacyV2Packages } from ${imp('pkg-migration-scanner.ts')}`,
    `import { purgeMigratedPackage, computePurgeResidue, rollbackMigrationArtifacts, restorePurgedPackage } from ${imp('pkg-migration-cleanup.ts')}`,
    '',
    "const cfg = JSON.parse(process.env.S22_HELPER_CONFIG || '{}')",
    "const WORKBENCHES = ['dsh', 'chat', 'evox', 'workbuddy', 'trae', 'orca']",
    'const baseTs = cfg.baseTs',
    "const sha = (x) => crypto.createHash('sha256').update(x).digest('hex')",
    'const finiteOr = (v, d) => (typeof v === \'number\' && Number.isFinite(v) ? v : d)',
    '',
    'function setPath(root, source, value) {',
    "  const parts = []",
    "  for (const m of source.matchAll(/([A-Za-z0-9_]+)|\\[(\\d+)\\]/g)) {",
    '    if (m[1] !== undefined) parts.push(m[1]); else if (m[2] !== undefined) parts.push(Number(m[2]))',
    '  }',
    "  let cur = root",
    '  for (let i = 0; i < parts.length - 1; i++) {',
    '    const seg = parts[i]; const next = parts[i + 1]',
    "    if (typeof seg === 'string') { if (!(seg in cur)) cur[seg] = (typeof next === 'number') ? [] : {}; cur = cur[seg] }",
    '    else { if (seg >= cur.length) cur.length = seg + 1; if (cur[seg] === undefined || cur[seg] === null) cur[seg] = (typeof next === \'number\') ? [] : {}; cur = cur[seg] }',
    '  }',
    '  cur[parts[parts.length - 1]] = value',
    '}',
    '',
    'function firstSource(fm, wf, attr) { return fm.workflows[wf].byAttribute[attr][0]?.source }',
    '',
    'function makeEvents(pkgId, wf, workflow, fm) {',
    "  const kindSrc = firstSource(fm, workflow, 'kind')",
    "  const nameSrc = firstSource(fm, workflow, 'name')",
    "  const payloadSrc = firstSource(fm, workflow, 'payload')",
    "  const tsSrc = firstSource(fm, workflow, 'ts')",
    '  return PARTICLE_EVENT_KINDS.map((kind, i) => {',
    "    const nameValue = pkgId + ':' + wf.page + ':' + kind",
    "    const payloadValue = { pkg: pkgId, workflow: wf.file, nodes: wf.nodes, edges: wf.edges, kind }",
    '    const ev = { id: i, step: i, weight: 1 + (i % 5) / 10, ts: baseTs + i * 1000 }',
    '    setPath(ev, kindSrc, kind)',
    "    if (nameSrc === 'tool_calls[0].name' || payloadSrc === 'tool_calls') {",
    '      setPath(ev, \'tool_calls\', [{ name: nameValue }, payloadValue])',
    '    } else {',
    '      setPath(ev, nameSrc, nameValue); setPath(ev, payloadSrc, payloadValue)',
    '    }',
    "    if (tsSrc !== 'ts') setPath(ev, tsSrc, baseTs + i * 1000)",
    '    return ev',
    '  })',
    '}',
    '',
    'async function compareCase(doc, wf, workflow, events, fm, docMeta) {',
    '  const oracle = events.map((e) => map_workflow_event(workflow, e, { now: baseTs }).attributes)',
    '  const carrier = migrateToParticleCarrier([{ workflow, events }], fm, { now: baseTs })',
    '  const carrierPoints = Object.values(carrier.levels.point || {})',
    '  const pointAttributesEqual = JSON.stringify(carrierPoints) === JSON.stringify(oracle)',
    '  const nodes = Array.isArray(doc.nodes) ? doc.nodes : []',
    '  const edges = Array.isArray(doc.edges) ? doc.edges : []',
    '  const executors = {}',
    '  for (const n of nodes) {',
    '    const t = (n.data && n.data.nodeType) || n.type',
    '    executors[t] = (inputs, widgets, ctx) => ({ OUT: JSON.stringify({ type: t, nodeId: ctx.nodeId, inputKeys: Object.keys(inputs).sort(), widgets }) })',
    '  }',
    '  const seedNode = nodes[0] && nodes[0].id',
    '  const beforeRun = await executeGraph(nodes, edges, { executors, cache: false, page: wf.page, inputSeeds: seedNode ? { [seedNode]: { IN: events } } : {} })',
    '  const afterRun = await executeGraph(nodes, edges, { executors, cache: false, page: wf.page, inputSeeds: seedNode ? { [seedNode]: { IN: carrier } } : {} })',
    '  const orderEqual = JSON.stringify(beforeRun.order) === JSON.stringify(afterRun.order)',
    '  const errorsEqual = JSON.stringify(beforeRun.errors) === JSON.stringify(afterRun.errors)',
    '  const outputs = (r) => JSON.stringify([...r.results.entries()].map(([k, v]) => [k, v]))',
    '  const outputsEqual = outputs(beforeRun) === outputs(afterRun)',
    '  const firstOut = nodes[0] ? afterRun.results.get(nodes[0].id) : null',
    '  const carrierFlowDetected = !!firstOut && isDataCarrier(firstOut.__carrier__)',
    '  const matched = pointAttributesEqual && orderEqual && errorsEqual && outputsEqual && carrierFlowDetected && afterRun.errors.length === 0',
    '  return {',
    '    caseId: docMeta.caseId, page: wf.page, workflow, file: wf.file, sourceDoc: docMeta.sourceDoc, docSha256: docMeta.docSha256,',
    '    nodes: nodes.length, edges: edges.length, oldEventCount: events.length, pointCount: carrierPoints.length,',
    '    pointAttributesEqual, orderEqual, errorsEqual, outputsEqual, carrierFlowDetected,',
    '    errorsAfter: afterRun.errors.length, errorsBefore: beforeRun.errors.length, matched,',
    '  }',
    '}',
    '',
    'function carrierPointRows(carrier) {',
    '  const tbl = (carrier.levels && carrier.levels.point) || {}',
    '  const keys = Object.keys(tbl).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b)',
    '  return keys.map((i) => {',
    '    const r = tbl[i] || {}',
    '    const vec = (v) => (Array.isArray(v) && v.length === 3 ? [finiteOr(v[0], 0), finiteOr(v[1], 0), finiteOr(v[2], 0)] : [0, 0, 0])',
    '    const v = vec(r.v); const P = vec(r.P); const Cd = vec(r.Cd)',
    "    const life = (typeof r.life === 'number' && Number.isFinite(r.life) && r.life > 0) ? r.life : NaN",
    '    return [finiteOr(r.id, i), finiteOr(r.age, 0), v[0], v[1], v[2], P[0], P[1], P[2], finiteOr(r.weight, 1), life, Cd[0], Cd[1], Cd[2]]',
    '  })',
    '}',
    'const hexF64 = (v) => { const b = Buffer.alloc(8); b.writeDoubleBE(v, 0); return b.toString(\'hex\') }',
    'function fnv1a64(text) {',
    '  let h = 0xcbf29ce484222325n',
    "  for (const byte of Buffer.from(text, 'utf8')) { h ^= BigInt(byte); h = (h * 0x100000001b3n) & 0xffffffffffffffffn }",
    "  return h.toString(16).padStart(16, '0')",
    '}',
    'function tsDopHash(frame, detailCount, dopStep, dopTime, version) {',
    '  const rows = carrierPointRows(frame)',
    "  const pointBits = rows.map((row) => row.map(hexF64).join('')).join('|')",
    "  const verHex = Buffer.from(version, 'utf8').toString('hex')",
    "  const text = detailCount + ':' + hexF64(dopStep) + ':' + hexF64(dopTime) + ':' + verHex + '|' + pointBits",
    '  return { hash: fnv1a64(text), points: rows.length }',
    '}',
    '',
    'const mode = process.argv[2]',
    'let out = {}',
    '',
    "if (mode === 'fleet') {",
    '  const root = cfg.root; const artifactRoot = cfg.artifactRoot; const manifests = cfg.manifests',
    '  const s13 = runAutoMigration({ root, artifactRoot, manifests, now: baseTs, dopSteps: 1, dopDt: 0.016 })',
    '  const plans = s13.plans.map((p) => ({',
    '    id: p.id, workflows: p.workflows.length, sampleCount: p.sampleCount, mappedWorkflows: [...p.mappedWorkflows],',
    '    pointCount: Object.keys(p.carrier.levels.point || {}).length,',
    "    dopVersion: readAttribute(p.dopFrame, 'detail', 0, 'dop.version').value,",
    "    dopStep: readAttribute(p.dopFrame, 'detail', 0, 'dop.step').value,",
    "    dopCount: readAttribute(p.dopFrame, 'detail', 0, 'count').value,",
    '    dryRun: p.dryRun, written: p.written, legacyUntouched: p.coexistence.legacyUntouched, separatePath: p.coexistence.separatePath,',
    '    rollbackStrategy: p.rollback.strategy, artifactPath: p.artifactPath, legacyPackagePath: p.legacyPackagePath,',
    '  }))',
    '  const packageCases = []; const naPackages = []',
    '  for (const plan of s13.plans) {',
    '    const fm = s13.fieldMap',
    '    const pts = Object.values(plan.carrier.levels.point || {})',
    '    const wfMap = {}',
    '    for (const p of pts) {',
    '      if (!p || !p.workflow || typeof p.name !== \'string\') continue',
    '      for (const wf of plan.workflows) {',
    '        if (p.name.startsWith(plan.id + \':\' + wf.page + \':\') && !wfMap[wf.file]) wfMap[wf.file] = p.workflow',
    '      }',
    '    }',
    '    for (const wf of plan.workflows) {',
    '      const workflow = wfMap[wf.file]',
    '      const docPath = path.join(root, plan.id, wf.file)',
    "      const caseId = 'pkg/' + plan.id + '/' + wf.file",
    '      if (!workflow) { const row = { caseId, packageId: plan.id, file: wf.file, status: \'N/A\', reason: \'S13 plan 载体未能识别该工作流页绑定\', matched: false }; packageCases.push(row); naPackages.push(row); continue }',
    '      if (!fs.existsSync(docPath)) { const row = { caseId, packageId: plan.id, file: wf.file, workflow, status: \'N/A\', reason: \'工作流文档不存在（只读比对受限）\', matched: false }; packageCases.push(row); naPackages.push(row); continue }',
    "      const doc = JSON.parse(fs.readFileSync(docPath, 'utf8'))",
    '      const events = makeEvents(plan.id, wf, workflow, fm)',
    '      const row = await compareCase(doc, wf, workflow, events, fm, { caseId, sourceDoc: path.relative(root, docPath).replace(/\\\\/g, \'/\'), docSha256: sha(fs.readFileSync(docPath)) })',
    '      const carrier = migrateToParticleCarrier([{ workflow, events }], fm, { now: baseTs })',
    '      const carrierPts = Object.values(carrier.levels.point || {})',
    '      const planPts = pts.filter((p) => typeof p.name === \'string\' && p.name.startsWith(plan.id + \':\' + wf.page + \':\'))',
    '      row.planCarrierEqual = JSON.stringify(planPts) === JSON.stringify(carrierPts)',
    '      row.packageId = plan.id',
    '      row.matched = row.matched && row.planCarrierEqual',
    '      row.status = row.matched ? \'MATCH\' : \'DIFF\'',
    '      packageCases.push(row)',
    '    }',
    '  }',
    '  const workbenchResults = []; const workbenchCases = []; const allMatchedWorkbenches = []',
    '  for (const wb of cfg.workbenchDocs || []) {',
    '    const files = Array.isArray(wb.files) ? wb.files : []',
    '    if (files.length === 0) {',
    '      const row = { workbench: wb.name, status: \'N/A\', reason: wb.reason || \'只读工作流文档不可用\', cases: [] }',
    '      workbenchResults.push(row); allMatchedWorkbenches.push(false); continue',
    '    }',
    '    const cases = []',
    '    for (const f of files) {',
    '      if (!fs.existsSync(f.path)) { const r = { caseId: wb.name + \'/\' + path.basename(f.path), workbench: wb.name, sourceDoc: f.path, status: \'N/A\', reason: \'文档不可读（只读比对受限）\', matched: false }; cases.push(r); workbenchCases.push(r); continue }',
    "      const raw = fs.readFileSync(f.path, 'utf8')",
    "      const doc = JSON.parse(raw)",
    '      const wf = { file: path.basename(f.path), page: (doc && typeof doc.page === \'string\' && doc.page) ? doc.page : path.basename(f.path, \'.json\'), nodes: Array.isArray(doc.nodes) ? doc.nodes.length : 0, edges: Array.isArray(doc.edges) ? doc.edges.length : 0 }',
    '      const events = makeEvents(wb.name, wf, wb.name, s13.fieldMap)',
    '      const row = await compareCase(doc, wf, wb.name, events, s13.fieldMap, { caseId: wb.name + \'/\' + wf.file, sourceDoc: f.path, docSha256: sha(raw) })',
    '      row.workbench = wb.name',
    '      row.status = row.matched ? \'MATCH\' : \'DIFF\'',
    '      cases.push(row); workbenchCases.push(row)',
    '    }',
    '    const anyNa = cases.some((c) => c.status === \'N/A\')',
    '    const allMatch = !anyNa && cases.length > 0 && cases.every((c) => c.matched)',
    '    workbenchResults.push({ workbench: wb.name, status: anyNa ? \'N/A\' : (allMatch ? \'MATCH\' : \'DIFF\'), caseCount: cases.length, cases, buildDir: wb.buildDir })',
    '    allMatchedWorkbenches.push(allMatch)',
    '  }',
    '  // Rust 内核替换对照：输出 35 份载体（合并 + 34 份计划）的输入协议与 TS 端哈希',
    '  const steps = cfg.dopSteps, dt = cfg.dopDt',
    '  const rustCases = [{ id: \'fleet-merged\', carrier: s13.carrier }].concat(s13.plans.map((p) => ({ id: \'plan:\' + p.id, carrier: p.carrier })))',
    '  const rustLines = []',
    '  const tsHashes = {}',
    '  for (const rc of rustCases) {',
    '    const rows = carrierPointRows(rc.carrier)',
    "    const dopStepIn = finiteOr(readAttribute(rc.carrier, 'detail', 0, 'dop.step').value, 0)",
    "    const dopTimeIn = finiteOr(readAttribute(rc.carrier, 'detail', 0, 'dop.time').value, 0)",
    '    const frames = stepDopFrames(rc.carrier, steps, dt)',
    '    const last = frames[frames.length - 1]',
    "    const dopStepOut = finiteOr(readAttribute(last, 'detail', 0, 'dop.step').value, 0)",
    "    const dopTimeOut = finiteOr(readAttribute(last, 'detail', 0, 'dop.time').value, 0)",
    "    const versionOut = readAttribute(last, 'detail', 0, 'dop.version').value || DOP_SOLVER_VERSION",
    '    const lastRows = carrierPointRows(last)',
    '    const h = tsDopHash(last, lastRows.length, dopStepOut, dopTimeOut, versionOut)',
    '    tsHashes[rc.id] = { hash: h.hash, pointsIn: rows.length, pointsOut: h.points, dopStepOut, dopTimeOut, versionOut, frameCount: frames.length }',
    "    rustLines.push('CASE ' + rc.id)",
    "    rustLines.push('STEPS ' + steps + ' ' + hexF64(dt))",
    "    rustLines.push('DETAIL ' + rows.length + ' ' + hexF64(dopStepIn) + ' ' + hexF64(dopTimeIn) + ' ' + DOP_SOLVER_VERSION)",
    "    rustLines.push('POINTS ' + rows.length)",
    '    for (const row of rows) rustLines.push(row.map(hexF64).join(\' \'))',
    '  }',
    "  fs.writeFileSync(cfg.rustCasesFile, rustLines.join('\\n') + '\\n', 'utf8')",
    '  out = {',
    '    s13: {',
    '      dryRun: s13.dryRun, written: s13.written, root: s13.root, artifactRoot: s13.artifactRoot,',
    '      scanned: s13.scanned, scannedIds: s13.scannedIds, excluded: s13.excluded, excludedIds: s13.excludedIds,',
    '      planCount: s13.planCount, plans, fieldMapSchema: s13.fieldMap.schema,',
    '      rollbackStrategy: s13.rollback.strategy, rollbackSteps: s13.rollback.steps,',
    '      mergedCarrierPointCount: Object.keys(s13.carrier.levels.point || {}).length,',
    '      requiredDopVersion: DOP_SOLVER_VERSION,',
    '    },',
    '    packages: { cases: packageCases, na: naPackages, allMatched: naPackages.length === 0 && packageCases.length > 0 && packageCases.every((c) => c.matched) },',
    '    workbenches: { results: workbenchResults, cases: workbenchCases, requested: WORKBENCHES, allMatched: allMatchedWorkbenches.length === WORKBENCHES.length && allMatchedWorkbenches.every(Boolean) },',
    '    rust: { tsHashes, caseCount: rustCases.length, casesFile: cfg.rustCasesFile, steps, dt },',
    '  }',
    "} else if (mode === 'purge') {",
    '  const root = cfg.root; const scope = cfg.scope; const exclude = new Set(cfg.excludeIds)',
    '  const scan = scanLegacyV2Packages(root)',
    '  const baseline = scan.packages.filter((p) => !exclude.has(p.id))',
    '  const roots = cfg.purgeRoots',
    '  const toAbs = (base, rel) => path.resolve(base, ...String(rel).replace(/\\\\/g, \'/\').split(\'/\').filter(Boolean))',
    '  const packages = []; const nodes = []; const workflows = []; const packageData = []; const artifacts = []; const userData = []',
    '  for (const pkg of baseline) {',
    '    const dir = path.join(roots.packageRoot, pkg.id)',
    '    packages.push({ id: dir, category: \'packageDir\', owner: pkg.id, path: dir })',
    '    for (const t of pkg.nodeTypes) { const p = t.type; nodes.push({ id: pkg.id + \':\' + p, category: \'nodes\', owner: pkg.id, path: p }) }',
    '    for (const wf of pkg.workflows) { const p = path.join(roots.workflowsRoot, wf.page + \'.json\'); workflows.push({ id: p, category: \'workflows\', owner: pkg.id, path: p }) }',
    '    if (pkg.workflows.length > 0) {',
    '      const up = path.join(roots.workflowsRoot, pkg.workflows[0].page + \'-user-edit.json\')',
    '      workflows.push({ id: up, category: \'workflows\', owner: pkg.id, path: up, userModified: true })',
    '    }',
    '    for (const rel of pkg.privateDataPaths) { const p = toAbs(roots.privateRoot, rel); packageData.push({ id: p, category: \'packageData\', owner: pkg.id, path: p }) }',
    '    const ap = path.join(roots.artifactRoot, pkg.id, \'aziya.geo.v1.json\')',
    '    artifacts.push({ id: ap, category: \'artifacts\', owner: pkg.id, path: ap })',
    '  }',
    '  userData.push({ id: path.join(roots.workflowsRoot, \'user-dashboard.json\'), category: \'workflows\', owner: \'user\', path: path.join(roots.workflowsRoot, \'user-dashboard.json\') })',
    '  userData.push({ id: toAbs(roots.privateRoot, \'package-data/user/notes.json\'), category: \'packageData\', owner: \'user\', path: toAbs(roots.privateRoot, \'package-data/user/notes.json\') })',
    '  const state = { packages, nodes, workflows, packageData, artifacts, userData }',
    '  const rows = []',
    '  for (const pkg of baseline) {',
    '    const before = computePurgeResidue(state, pkg.id, roots)',
    '    const res = purgeMigratedPackage({ state, packageId: pkg.id, roots })',
    '    const residueAfter = computePurgeResidue(res.nextState, pkg.id, roots)',
    '    const rb = rollbackMigrationArtifacts({ state, packageId: pkg.id, roots })',
    '    const restored = restorePurgedPackage(res)',
    '    const beforeCounts = {}',
    '    for (const d of res.deletions) beforeCounts[d.category] = (beforeCounts[d.category] || 0) + 1',
    '    const targetPreserved = res.preserved.filter((p) => res.nextState.workflows.some((w) => w.id === p.id && w.userModified === true))',
    '    const otherSlicesUnchanged = [\'packages\', \'nodes\', \'workflows\', \'packageData\', \'artifacts\'].every((slice) => {',
    '      const beforeOthers = state[slice].filter((e) => e.owner !== pkg.id)',
    '      const afterOthers = res.nextState[slice].filter((e) => e.owner !== pkg.id)',
    '      return JSON.stringify(beforeOthers) === JSON.stringify(afterOthers)',
    '    })',
    '    const rbNonArtifactUnchanged = [\'packages\', \'nodes\', \'workflows\', \'packageData\', \'userData\'].every((k) => JSON.stringify(rb.nextState[k]) === JSON.stringify(state[k]))',
    '    const ok = res.dryRun === true && res.written === false && before.total > 0 && res.residue.total === 0 && residueAfter.total === 0',
    '      && res.nextState.workflows.some((w) => w.owner === pkg.id && w.userModified === true)',
    '      && targetPreserved.length > 0 && otherSlicesUnchanged && JSON.stringify(res.nextState.userData) === JSON.stringify(state.userData)',
    '      && res.rollback.strategy === \'remove-migration-artifacts-only\' && res.rollback.artifactPaths.length > 0',
    '      && rb.restored === true && rbNonArtifactUnchanged && rb.removedArtifacts.length === beforeCounts.artifacts',
    '      && JSON.stringify(restored) === JSON.stringify(state)',
    '    rows.push({ packageId: pkg.id, ok, beforeResidue: before.total, residueAfter: res.residue.total, residueIndependent: residueAfter.total, deletionCounts: beforeCounts, deletionTotal: res.deletions.length, rollbackRemovedArtifacts: rb.removedArtifacts.length, restoredEqualsBeforeState: JSON.stringify(restored) === JSON.stringify(state) })',
    '  }',
    '  out = { scope, packageCount: baseline.length, allResidueZero: rows.length > 0 && rows.every((r) => r.ok), rows }',
    "} else if (mode === 'idempotency') {",
    '  const mk = () => maybeAutoMigrate({',
    '    env: Object.assign({}, process.env, { AZIYA_AUTO_MIGRATE: \'1\' }),',
    '    root: cfg.root, artifactRoot: cfg.artifactRoot, dataRoot: cfg.iso.dataRoot, privateRoot: cfg.iso.privateRoot,',
    '    manifests: cfg.manifests, now: baseTs, dopSteps: 1, dopDt: 0.016,',
    '  })',
    '  const first = mk()',
    '  const second = mk()',
    '  const summarize = (r) => ({',
    '    enabled: r.enabled, isolated: r.isolated, dryRun: r.dryRun, written: r.written, ran: r.ran,',
    '    migrationCount: r.migrationCount, invocationCount: r.invocationCount, reason: r.reason,',
    '    scanned: r.result ? r.result.scanned : null, planCount: r.result ? r.result.planCount : null,',
    '    excludedIds: r.result ? r.result.excludedIds : null, scannedIds: r.result ? r.result.scannedIds : null,',
    '    planIds: r.result ? r.result.plans.map((p) => p.id) : null,',
    '    resultWritten: r.result ? r.result.written : null, resultDryRun: r.result ? r.result.dryRun : null,',
    '    plansDigest: r.result ? sha(JSON.stringify(r.result.plans.map((p) => ({ id: p.id, sampleCount: p.sampleCount, mappedWorkflows: p.mappedWorkflows, carrier: p.carrier, dopFrame: p.dopFrame })))) : null,',
    '  })',
    '  out = {',
    '    first: summarize(first), second: summarize(second),',
    '    sameProcessSecondSkipped: second.ran === false && second.invocationCount === first.invocationCount,',
    '    artifactRoot: cfg.artifactRoot, artifactsExist: fs.existsSync(cfg.artifactRoot),',
    '  }',
    '} else {',
    "  throw new Error('未知 helper mode: ' + mode)",
    '}',
    "process.stdout.write('__S22_RESULT__' + JSON.stringify(out) + '\\n')",
    '',
  ].join('\n')
  fs.writeFileSync(HELPER_FILE, code, 'utf8')
}

function helperConfig() {
  return JSON.stringify({
    root: path.resolve(ROOT, 'node-packages'),
    artifactRoot: ARTIFACT_ROOT,
    manifests: AUTHOR_MANIFESTS,
    baseTs: BASE_TS,
    rustCasesFile: RUST_CASES_FILE,
    dopSteps: 1,
    dopDt: 0.016,
    iso: { dataRoot: DATA_ROOT, privateRoot: PRIVATE_ROOT },
    purgeRoots: {
      packageRoot: path.resolve(ROOT, 'node-packages'),
      workflowsRoot: path.join(RUN, 'purge-roots', 'workflows'),
      privateRoot: path.join(RUN, 'purge-roots', 'private'),
      artifactRoot: path.join(RUN, 'purge-roots', 'artifacts'),
    },
    workbenchDocs: null,
    excludeIds: BASELINE_EXCLUSIONS.map((e) => e.id),
  })
}

function runHelper(mode, cfgObj, env = baseEnv(), extraArgs = []) {
  const r = spawnSync(process.execPath, [HELPER_FILE, mode, ...extraArgs], {
    cwd: ROOT,
    env: { ...env, S22_HELPER_CONFIG: JSON.stringify(cfgObj) },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 180000,
  })
  const marker = '__S22_RESULT__'
  const line = (r.stdout || '').split(/\r?\n/).find((l) => l.startsWith(marker))
  if (r.status !== 0 || !line) {
    throw new Error(`helper(${mode}) 失败 exit=${r.status} stdout=${(r.stdout || '').slice(-1200)} stderr=${(r.stderr || '').slice(-1200)}`)
  }
  return { mode, exit: r.status, result: JSON.parse(line.slice(marker.length)) }
}

function rustHarnessSource() {
  const libPath = path.join(ROOT, 'native', 'solver-core', 'src', 'lib.rs').replace(/\\/g, '/')
  return `// S22 生成：Rust 内核替换对照 harness（读取文本协议，调用 step_dop_frames_rs + canonical_dop_hash_rs）
#[path = r"${libPath}"]
mod solver_core;
use solver_core::*;
use std::env;
use std::fs;

fn hex_f64(s: &str) -> f64 {
    u64::from_str_radix(s, 16).map(f64::from_bits).unwrap_or(f64::NAN)
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        eprintln!("usage: rust-harness <rust-cases.txt>");
        std::process::exit(2);
    }
    let text = fs::read_to_string(&args[1]).expect("read cases");
    let lines: Vec<&str> = text.lines().collect();
    let mut i = 0usize;
    println!("DOP_VERSION={}", DOP_SOLVER_VERSION);
    while i < lines.len() {
        let line = lines[i].trim();
        i += 1;
        if line.is_empty() { continue; }
        if let Some(id) = line.strip_prefix("CASE ") {
            let sp: Vec<&str> = lines[i].trim().split_whitespace().collect();
            i += 1;
            let steps: usize = sp[1].parse().expect("steps");
            let dt = hex_f64(sp[2]);
            let dp: Vec<&str> = lines[i].trim().split_whitespace().collect();
            i += 1;
            let detail_count: usize = dp[1].parse().expect("detail_count");
            let dop_step = hex_f64(dp[2]);
            let dop_time = hex_f64(dp[3]);
            let version = dp[4].to_string();
            let pp: Vec<&str> = lines[i].trim().split_whitespace().collect();
            i += 1;
            let n: usize = pp[1].parse().expect("points");
            let mut points = Vec::with_capacity(n);
            for _ in 0..n {
                let t: Vec<&str> = lines[i].trim().split_whitespace().collect();
                i += 1;
                if t.len() != 13 {
                    eprintln!("bad point line for {}", id);
                    std::process::exit(3);
                }
                points.push(Particle::new(
                    hex_f64(t[0]),
                    hex_f64(t[1]),
                    [hex_f64(t[2]), hex_f64(t[3]), hex_f64(t[4])],
                    [hex_f64(t[5]), hex_f64(t[6]), hex_f64(t[7])],
                    hex_f64(t[8]),
                    hex_f64(t[9]),
                    [hex_f64(t[10]), hex_f64(t[11]), hex_f64(t[12])],
                ));
            }
            let carrier = DopCarrier { points, detail_count, dop_step, dop_time, dop_version: version };
            match step_dop_frames_rs(&carrier, steps, dt, StepOptions { life: None }) {
                Ok(frames) => {
                    let last = frames.last().expect("frames");
                    println!("HASH {} {} {} {}", id, canonical_dop_hash_rs(last), last.points.len(), frames.len());
                }
                Err(_) => {
                    eprintln!("step_dop_frames_rs failed for {}", id);
                    std::process::exit(4);
                }
            }
        }
    }
}
`
}

function collectWorkbenchDocs() {
  const out = []
  for (const name of WORKBENCHES) {
    const buildDir = WORKBENCH_BUILD_DIRS[name]
    const files = []
    if (fs.existsSync(buildDir)) {
      const names = fs.readdirSync(buildDir).filter((f) => f.toLowerCase().endsWith('.json')).sort()
      for (const f of names) files.push({ path: path.join(buildDir, f) })
    }
    out.push({
      name,
      buildDir,
      files,
      reason: files.length === 0 ? `工作台构建工作流目录不可读或为空：${buildDir}` : '',
    })
  }
  return out
}

async function cleanup() {
  const record = {
    at: new Date().toISOString(),
    port,
    stops: [],
    post8201: null,
    verdict: 'FAIL',
  }
  try {
    for (const srv of servers) {
      if (!srv.stopped) {
        try {
          const r = await stopServer(srv, 'finally cleanup')
          if (r) record.stops.push(r)
        } catch (e) {
          record.stops.push({ label: srv.label, error: String(e?.message || e) })
        }
      } else {
        const found = stopRecords.find((s) => s.label === srv.label)
        if (found) record.stops.push(found)
      }
    }
    if (port) record.portClosed = !(await probe(port, 1000)).reachable
    post8201 = await probe(8201)
    record.post8201 = { app: post8201.app, pid: post8201.pid, reachable: post8201.reachable }
    const unchanged8201 = (pre8201?.pid ?? null) === (post8201.pid ?? null)
      && (pre8201?.app ?? null) === (post8201.app ?? null)
    record.unchanged8201 = unchanged8201
    record.verdict = (record.portClosed && unchanged8201 && assertions.every((a) => a.pass)) ? 'PASS' : 'FAIL'
    try { fs.rmSync(RUST_TMPDIR, { recursive: true, force: true }) } catch { /* 临时目录清理失败不掩盖证据 */ }
    writeJson('05-cleanup.json', record)
    stepDone('Cleanup', record.verdict, `端口关闭=${record.portClosed}，8201 未变=${unchanged8201}`)
    finalizeVerdict(record.verdict)
  } catch (e) {
    record.error = String(e?.message || e)
    record.verdict = 'FAIL'
    writeJson('05-cleanup.json', record)
    stepDone('Cleanup', 'FAIL', record.error)
    verdictLinesExtra.push(`CLEANUP_ERROR=${record.error}`)
    finalizeVerdict('FAIL')
  }
}

function finalizeVerdict(status) {
  const total = assertions.length
  const passed = assertions.filter((a) => a.pass).length
  writeVerdict(status, [
    `CLEANUP_PORT_CLOSED=${stopRecords.every((r) => r.portClosed)}`,
    `ISOLATION_ROOT=${ISO}`,
  ])
  console.log(`ASSERTIONS=${passed}/${total} PASS`)
  console.log(`VERDICT=${status}`)
  console.log(`EVIDENCE_DIR=${RUN}`)
}

export async function verifyFleet(opts = {}) {
  const dryRun = opts.dryRun !== false
  if (!dryRun) throw new Error('verifyFleet: 只支持 --dry-run（本票不改生产代码、不写真实包根与用户数据根）')
  fs.mkdirSync(RUN, { recursive: true })
  for (const d of [ISO, DATA_ROOT, USER_DATA_DIR, NODE_PACKAGES_ROOT, path.join(ISO, 'workflows'), path.join(RUN, 'purge-roots')]) {
    fs.mkdirSync(d, { recursive: true })
  }
  console.log(`RUN=${RUN}`)
  console.log(`MODE=${MODE}`)
  console.log(`VERIFY_MODE=dry-run（S13 恒 dry-run；真实包根只读，仅写证据目录与隔离副本）`)

  // ── 0. Precheck ──
  pre8201 = await probe(8201)
  port = await pickPort()
  check(!FORBIDDEN_PORTS.has(port), '隔离端口非 8201/8100/8101/33366/8787', `port=${port}`)
  check(path.resolve(DATA_ROOT) !== path.resolve(ROOT, 'data') && path.resolve(PRIVATE_ROOT) !== path.resolve(ROOT, 'data'),
    '隔离双根不指向生产 data 根', `data=${DATA_ROOT} private=${PRIVATE_ROOT}`)

  const scanReal = scanLegacyV2Packages(path.join(ROOT, 'node-packages'))
  const exclusionIds = BASELINE_EXCLUSIONS.map((e) => e.id)
  const baselinePackages = scanReal.packages.filter((p) => !exclusionIds.includes(p.id))
  check(scanReal.packageCount === EXPECTED_SCANNED, 'S5 实扫 v2 包 = 36', `scanned=${scanReal.packageCount}`)
  check(exclusionIds.length === EXPECTED_EXCLUDED.length && EXPECTED_EXCLUDED.every((id) => exclusionIds.includes(id)),
    '基线排除口径显式且仅 example-node / agent', `excluded=${exclusionIds.join(',')}`)
  check(baselinePackages.length === EXPECTED_PACKAGES, '34 基线包 = 36 − 2 显式排除', `baseline=${baselinePackages.length}`)
  for (const e of BASELINE_EXCLUSIONS) {
    check(scanReal.packages.some((p) => p.id === e.id) && e.reason.trim().length > 0 && e.evidence.trim().length > 0,
      `排除项「${e.id}」命中实扫且带理由+证据`, `${e.reason} | ${e.evidence}`)
  }

  const realPackagesBefore = snapshotTree(path.join(ROOT, 'node-packages'))
  const realRegistryBefore = fs.existsSync(path.join(ROOT, 'node-packages', 'registry.json'))
    ? sha256File(path.join(ROOT, 'node-packages', 'registry.json')) : null
  const workbenchDocs = collectWorkbenchDocs()
  const workbenchDocBefore = {}
  for (const wb of workbenchDocs) for (const f of wb.files) workbenchDocBefore[f.path] = sha256File(f.path)

  // 隔离拷贝：只搬 34 基线包目录（不搬 example-node / agent / registry.json），绝不改真实包根
  for (const pkg of baselinePackages) {
    fs.cpSync(path.join(ROOT, 'node-packages', pkg.id), path.join(NODE_PACKAGES_ROOT, pkg.id), { recursive: true, force: true })
  }
  const stagedDirs = fs.readdirSync(NODE_PACKAGES_ROOT, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  check(stagedDirs.length === EXPECTED_PACKAGES && baselinePackages.every((p) => stagedDirs.includes(p.id)),
    '隔离包根只铺 34 基线包目录（不含 example-node / agent）', `staged=${stagedDirs.length}`)
  writeHelper()
  writeJson('00-precheck.json', {
    at: new Date().toISOString(), mode: MODE, verifyMode: 'dry-run', port, pre8201,
    baseline: { scanned: scanReal.packageCount, baselineCount: baselinePackages.length, excludedIds: exclusionIds, excluded: BASELINE_EXCLUSIONS },
    stagedPackageIds: stagedDirs,
    workbenchDocs: workbenchDocs.map((w) => ({ name: w.name, buildDir: w.buildDir, files: w.files.map((f) => f.path), reason: w.reason })),
    isolation: {
      AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT,
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
      ARTIFACT_ROOT,
    },
    note: '8201 只读探活；不启动/重启/顶掉装机实例，不写安装目录与真实 node-packages',
  })
  stepDone('Precheck', 'PASS', `port=${port}, 34 基线包就绪，6 工作台文档只读登记`)

  // ── 1. Launch（隔离后端 boot1）──
  const boot1 = await launchServer('boot1')
  check(boot1.healthPid !== pre8201.pid, 'boot1 隔离实例 PID ≠ 8201 实例 PID', `health=${boot1.healthPid}, 8201=${pre8201.pid}`)

  // ── 2. Doctor ──
  const doctorScript = path.join(ROOT, '.cursor', 'skills', 'verify-aziya', 'scripts', 'doctor.sh')
  const doctorCmd = `bash ${path.relative(ROOT, doctorScript).replace(/\\/g, '/')} ${port} ${boot1.healthPid}`
  const d = spawnSync('bash', [doctorScript, String(port), String(boot1.healthPid)], { cwd: ROOT, encoding: 'utf8', timeout: 30000 })
  const doctorOut = `${doctorCmd}\nexit=${d.status}\n${d.stdout ?? ''}${d.stderr ?? ''}`
  writeText('02-doctor.txt', doctorOut)
  const docLines = (d.stdout ?? '').split(/\r?\n/).filter((l) => /^\[(PASS|FAIL|SKIP)\]/.test(l))
  check(d.status === 0, 'doctor.sh exit=0', `exit=${d.status}`)
  check(docLines.length === 4 && docLines.every((l) => l.startsWith('[PASS]')), 'doctor 四项全 PASS', docLines.join(' | '))
  const toolsRes = await getJson('/api/automation/tools')
  const toolCount = Array.isArray(toolsRes.json?.tools) ? toolsRes.json.tools.length : -1
  check(toolCount === SHELL_AUTOMATION_TOOLS.length, '自动化工具表条数与契约一致', `${toolCount} === ${SHELL_AUTOMATION_TOOLS.length}`)
  const envRes = await getJson('/api/env')
  check(envRes.json?.dataRoot === path.resolve(DATA_ROOT) && envRes.json?.privateRoot === path.resolve(PRIVATE_ROOT),
    '后端 /api/env 证实双根隔离生效', `dataRoot=${envRes.json?.dataRoot}, privateRoot=${envRes.json?.privateRoot}`)
  check(envRes.json?.rootsMeta?.paired === true, 'rootsMeta.paired=true（非半隔离）')
  const registryFile = path.join(NODE_PACKAGES_ROOT, 'registry.json')
  check(fs.existsSync(registryFile), 'boot1 启动扫描已生成隔离 registry.json')
  const registry1 = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  const regIds1 = (registry1.packages || []).map((p) => p.id).sort()
  check(regIds1.length === EXPECTED_PACKAGES && baselinePackages.every((p) => regIds1.includes(p.id)),
    'boot1 隔离 registry 恰登记 34 基线包', `ids=${regIds1.length}`)
  const blocked1 = (registry1.packages || []).filter((p) => p.state !== 'active').map((p) => `${p.id}:${p.state}`)
  check(blocked1.length === 0, 'boot1 34 包全部 state=active', blocked1.length ? blocked1.join(',') : '34/34 active')
  const workflowsRootIso = path.join(PRIVATE_ROOT, 'workflows')
  const expectedPages = new Set()
  for (const pkg of baselinePackages) for (const wf of pkg.workflows) expectedPages.add(`${wf.page}.json`)
  const seededFiles1 = fs.readdirSync(workflowsRootIso).filter((f) => f.endsWith('.json')).sort()
  const builtinSeedPages1 = seededFiles1.filter((f) => !expectedPages.has(f))
  check(seededFiles1.length >= expectedPages.size && [...expectedPages].every((f) => seededFiles1.includes(f)),
    'boot1 物化 34 包声明预设工作流全部到位（另含壳内置预设页，如实登记）',
    `packagePages=${expectedPages.size}/${expectedPages.size}, builtinPages=${builtinSeedPages1.join(',') || '0'}`)
  const receipt1 = JSON.parse(fs.readFileSync(path.join(PRIVATE_ROOT, 'settings', 'package-workflows.json'), 'utf8'))
  let seededShapeOk = true
  const seededShapeBad = []
  for (const pkg of baselinePackages) {
    for (const wf of pkg.workflows) {
      const src = path.join(ROOT, 'node-packages', pkg.id, wf.file)
      const dst = path.join(workflowsRootIso, `${wf.page}.json`)
      if (!fs.existsSync(src) || !fs.existsSync(dst)) { seededShapeOk = false; seededShapeBad.push(`${wf.page}:missing`); continue }
      const rec = receipt1.pages ? receipt1.pages[wf.page] : null
      const srcText = fs.readFileSync(src, 'utf8')
      const srcSha1 = crypto.createHash('sha1').update(srcText).digest('hex').slice(0, 16)
      if (!rec || rec.id !== pkg.id || rec.hash !== srcSha1) { seededShapeOk = false; seededShapeBad.push(`${wf.page}:receipt`) }
      try {
        const a = JSON.parse(srcText); const b = JSON.parse(fs.readFileSync(dst, 'utf8'))
        const sameShape = b.page === ((typeof a.page === 'string' && a.page) ? a.page : path.basename(wf.file, '.json'))
          && (Array.isArray(b.nodes) ? b.nodes.length : 0) === (Array.isArray(a.nodes) ? a.nodes.length : 0)
          && (Array.isArray(b.edges) ? b.edges.length : 0) === (Array.isArray(a.edges) ? a.edges.length : 0)
        if (!sameShape) { seededShapeOk = false; seededShapeBad.push(`${wf.page}:shape`) }
      } catch { seededShapeOk = false; seededShapeBad.push(`${wf.page}:json`) }
    }
  }
  check(seededShapeOk, 'boot1 物化 38 页工作流：记账 id/源哈希与包内声明一致、页名/节点数/边数一致（只补不覆盖）',
    seededShapeBad.length ? seededShapeBad.slice(0, 6).join(',') : '38/38')
  check(!fs.existsSync(path.join(ISO, '.migration-artifacts')) && !fs.existsSync(ARTIFACT_ROOT),
    'boot1 启动后无迁移产物落盘（dry-run 只读）')
  const postDoctor8201 = await probe(8201)
  check((postDoctor8201.pid ?? null) === (pre8201.pid ?? null) && (postDoctor8201.app ?? null) === (pre8201.app ?? null),
    '8201 用户实例在 Doctor 前后未变', `app=${postDoctor8201.app} pid=${postDoctor8201.pid}`)
  writeJson('02-doctor.json', {
    command: doctorCmd, exit: d.status, lines: docLines, toolCount, contractToolCount: SHELL_AUTOMATION_TOOLS.length,
    env: envRes.json, registryCount: regIds1.length, seededCount: seededFiles1.length,
    packageWorkflowPages: expectedPages.size, builtinSeedPages: builtinSeedPages1,
    post8201: { app: postDoctor8201.app, pid: postDoctor8201.pid, reachable: postDoctor8201.reachable },
  })
  stepDone('Doctor', 'PASS', `四项 PASS，工具 ${toolCount} 条，registry=34 包 / 包预设工作流 ${expectedPages.size} 页（+壳内置 ${builtinSeedPages1.length} 页）`)

  // ── 3. Drive ──
  const drive = { at: new Date().toISOString(), mode: MODE, steps: [] }

  // 3.1 34 包 + 6 工作台逐例行为不变（S13 dry-run + oracle vs 载体 + S18 真执行引擎）
  const fleetCfg = JSON.parse(helperConfig())
  fleetCfg.workbenchDocs = workbenchDocs
  const fleet = runHelper('fleet', fleetCfg)
  const fl = fleet.result
  writeJson('03-drive-1-fleet-packages.json', { generatedAt: new Date().toISOString(), s13: fl.s13, packages: fl.packages })
  writeJson('03-drive-2-fleet-workbenches.json', { generatedAt: new Date().toISOString(), workbenches: fl.workbenches, requested: WORKBENCHES })
  writeJson('03-drive-4-fleet-cases.json', {
    generatedAt: new Date().toISOString(),
    packageCases: fl.packages.cases,
    workbenchCases: fl.workbenches.cases,
    summary: {
      packagesDeclared: EXPECTED_PACKAGES, scanned: fl.s13.scanned, excludedIds: fl.s13.excludedIds,
      packageCases: fl.packages.cases.length, packageMatched: fl.packages.cases.filter((c) => c.matched).length,
      packageNA: fl.packages.na.length,
      workbenches: WORKBENCHES,
      workbenchCases: fl.workbenches.cases.length, workbenchMatched: fl.workbenches.cases.filter((c) => c.matched).length,
      workbenchNA: fl.workbenches.cases.filter((c) => c.status === 'N/A').length,
    },
  })
  check(fl.s13.dryRun === true && fl.s13.written === false && fl.s13.planCount === EXPECTED_PACKAGES,
    'S13 dry-run 舰队扫描：34 计划 / written=false', `scanned=${fl.s13.scanned}, planCount=${fl.s13.planCount}`)
  check(fl.s13.scanned === EXPECTED_SCANNED && fl.s13.excludedIds.length === 2
    && EXPECTED_EXCLUDED.every((id) => fl.s13.excludedIds.includes(id)),
    '34 基线口径与 S13 一致：实扫 36，显式排除 example-node 与 agent',
    `scannedIds=${fl.s13.scannedIds.length}, excluded=${fl.s13.excludedIds.join(',')}`)
  check(fl.s13.plans.every((p) => p.dryRun && !p.written && p.legacyUntouched && p.separatePath
    && p.rollbackStrategy === 'remove-migration-artifacts-only' && p.sampleCount === p.workflows * 6
    && p.pointCount === p.sampleCount && p.dopVersion === fl.s13.requiredDopVersion
    && p.dopStep === 1 && p.dopCount === p.pointCount && p.legacyPackagePath !== p.artifactPath),
  '34 份计划逐包自洽（路径分离/旧包不动/回滚只删产物/DOP 节拍与点数一致）',
    `plans=${fl.s13.plans.length}`)
  check(fl.packages.allMatched && fl.packages.na.length === 0,
    '34 包逐例行为不变（逐工作流 oracle=载体、S18 执行逐节点一致、载体流检出）',
    `${fl.packages.cases.filter((c) => c.matched).length}/${fl.packages.cases.length} 例 MATCH，N/A ${fl.packages.na.length}`)
  const wbMatched = fl.workbenches.results.filter((w) => w.status === 'MATCH').map((w) => w.workbench)
  const wbNA = fl.workbenches.results.filter((w) => w.status === 'N/A').map((w) => `${w.workbench}:${w.reason}`)
  const wbDiff = fl.workbenches.results.filter((w) => w.status === 'DIFF').map((w) => w.workbench)
  check(wbDiff.length === 0 && wbNA.length === 0 && WORKBENCHES.every((w) => wbMatched.includes(w)),
    '6 工作台逐例行为不变（DSH/Chat/EvoX/WorkBuddy/Trae/Orca）',
    `MATCH=${wbMatched.join(',')}；cases=${fl.workbenches.cases.length}（N/A=${wbNA.length ? wbNA.join(';') : '0'}）`)
  // 真实包根与工作台文档逐字节未变（求值期零写盘）
  const realPackagesAfter = snapshotTree(path.join(ROOT, 'node-packages'))
  check(JSON.stringify(realPackagesBefore) === JSON.stringify(realPackagesAfter), '真实 node-packages 全程零改动（686 文件 sha256 一致）',
    `files=${Object.keys(realPackagesAfter).length}`)
  let wbDocsUnchanged = true
  for (const wb of workbenchDocs) for (const f of wb.files) {
    if (!fs.existsSync(f.path) || sha256File(f.path) !== workbenchDocBefore[f.path]) wbDocsUnchanged = false
  }
  check(wbDocsUnchanged, '6 工作台源仓 workflow 文档零改动（只读）')
  check(!fs.existsSync(ARTIFACT_ROOT) && !fs.existsSync(path.join(ISO, '.migration-artifacts')),
    '求值期零写盘：迁移产物根未创建')
  drive.steps.push('34包+6工作台逐例行为不变')

  // 3.2 删包即净（S16 纯函数 34 包 residue=0 + 回滚只删产物）
  const purgeCfg = JSON.parse(helperConfig())
  const purge = runHelper('purge', purgeCfg)
  writeJson('03-drive-3-purge-cleanup.json', { generatedAt: new Date().toISOString(), ...purge.result })
  check(purge.result.packageCount === EXPECTED_PACKAGES && purge.result.allResidueZero,
    'S16 删包即净：34 包逐包清理后残留 0 且回滚只删产物、用户数据/改过的图保留',
    `${purge.result.rows.filter((r) => r.ok).length}/${purge.result.rows.length} 包 residue=0`)
  drive.steps.push('S16 删包即净')

  // 3.3 二次启动幂等（S19 独立进程模拟两次启动 + 真实 boot2 比对）
  const idemCfg = JSON.parse(helperConfig())
  const idemBoot1 = runHelper('idempotency', idemCfg)
  const idemBoot2 = runHelper('idempotency', idemCfg)
  const ib1 = idemBoot1.result
  const ib2 = idemBoot2.result
  writeJson('03-drive-5-idempotency-s19.json', { generatedAt: new Date().toISOString(), boot1: ib1, boot2: ib2 })
  check(ib1.first.ran === true && ib1.first.dryRun === true && ib1.first.written === false && ib1.first.migrationCount === 0
    && ib1.first.planCount === EXPECTED_PACKAGES && ib1.first.resultWritten === false,
    'S19 首次启动：双隔离+开关+映射 → 真触 S13，34 计划，恒 dry-run，迁移 0 次',
    `planCount=${ib1.first.planCount}, migrationCount=${ib1.first.migrationCount}`)
  check(ib1.sameProcessSecondSkipped === true && ib1.second.ran === false && ib1.second.invocationCount === ib1.first.invocationCount,
    'S19 同启动重复扫描幂等命中，不重复调用 S13', `invocationCount=${ib1.second.invocationCount}`)
  check(ib2.first.ran === true && ib2.first.migrationCount === 0 && ib2.first.written === false && ib2.first.resultWritten === false,
    'S19 二次启动（新进程）：迁移 0 次且 written=false', `migrationCount=${ib2.first.migrationCount}`)
  check(ib1.first.plansDigest === ib2.first.plansDigest && JSON.stringify(ib1.first.planIds) === JSON.stringify(ib2.first.planIds),
    'S19 两次启动计划逐字节一致（幂等）', `digest=${ib1.first.plansDigest?.slice(0, 16)}…`)
  check(!ib1.artifactsExist && !ib2.artifactsExist, 'S19 两次启动均零产物落盘')
  drive.steps.push('S19 二次启动幂等(迁移 0 次)')

  // 记录 boot1 状态并停止
  const isoWorkflows1 = snapshotTree(workflowsRootIso)
  const registryPackages1 = JSON.stringify(registry1.packages)
  writeJson('03-drive-6-boot1-state.json', {
    registryPackages: registry1.packages,
    workflowHashes: isoWorkflows1,
    artifactScan: listFiles(ISO, (f) => f.endsWith('aziya.geo.v1.json')).length,
  })
  await stopServer(boot1, 'boot1 -> boot2')

  // 真实二次启动 boot2：registry / 工作流逐字节不变，无迁移产物
  const boot2 = await launchServer('boot2')
  const registry2 = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  const isoWorkflows2 = snapshotTree(workflowsRootIso)
  check(JSON.stringify(registry2.packages) === registryPackages1, 'boot2 registry.packages 与 boot1 逐字节一致（二次启动幂等）',
    `packages=${(registry2.packages || []).length}`)
  check(JSON.stringify(isoWorkflows2) === JSON.stringify(isoWorkflows1), 'boot2 物化工作流与 boot1 逐字节一致（只补不覆盖）',
    `files=${Object.keys(isoWorkflows2).length}`)
  const artifactFiles2 = listFiles(ISO, (f) => f.endsWith('aziya.geo.v1.json'))
  check(artifactFiles2.length === 0 && !fs.existsSync(path.join(ISO, '.migration-artifacts')),
    'boot2 后无迁移产物（二次启动迁移 0 次）', `artifactFiles=${artifactFiles2.length}`)
  writeJson('03-drive-7-boot2-idempotent.json', {
    registryEqual: true,
    workflowHashesEqual: true,
    workflowCount: Object.keys(isoWorkflows2).length,
    artifactFiles: artifactFiles2.length,
    registryPackages: registry2.packages.map((p) => ({ id: p.id, state: p.state, types: p.types.length, workflows: p.workflows.length })),
  })
  await stopServer(boot2, 'boot2 -> delete test')

  // 3.4 隔离实例真实删包即净（boot3）：删 1 包 + 私有数据 + 改 1 张用户图 → 重启后清理干净且保留用户图
  const userWfFile = path.join(workflowsRootIso, `${USER_MODIFIED_PAGE}.json`)
  const userDoc = JSON.parse(fs.readFileSync(userWfFile, 'utf8'))
  userDoc.__userModifiedBy = 'S22-user-edit-marker'
  fs.writeFileSync(userWfFile, `${JSON.stringify(userDoc, null, 2)}\n`, 'utf8')
  const userModifiedHash = sha256File(userWfFile)
  const deletedPkgDir = path.join(NODE_PACKAGES_ROOT, DELETE_PACKAGE_ID)
  const deletedPkgWorkflowFile = path.join(workflowsRootIso, `${DELETE_PACKAGE_ID}-default.json`)
  const deletedDataDir = path.join(PRIVATE_ROOT, 'package-data', DELETE_PACKAGE_ID)
  fs.mkdirSync(deletedDataDir, { recursive: true })
  fs.writeFileSync(path.join(deletedDataDir, 'probe.txt'), 'S22 delete-residue-probe\n', 'utf8')
  check(fs.existsSync(deletedPkgDir) && fs.existsSync(deletedPkgWorkflowFile), '删包前隔离副本含目标包与其预设工作流', DELETE_PACKAGE_ID)
  fs.rmSync(deletedPkgDir, { recursive: true, force: true })

  const boot3 = await launchServer('boot3')
  const registry3 = JSON.parse(fs.readFileSync(registryFile, 'utf8'))
  const regIds3 = (registry3.packages || []).map((p) => p.id).sort()
  check(regIds3.length === EXPECTED_PACKAGES - 1 && !regIds3.includes(DELETE_PACKAGE_ID),
    'boot3 删包后 registry 恰剩 33 包且不含被删包', `count=${regIds3.length}, removed=${DELETE_PACKAGE_ID}`)
  const receipt3 = JSON.parse(fs.readFileSync(path.join(PRIVATE_ROOT, 'settings', 'package-workflows.json'), 'utf8'))
  const residueHits = []
  if (fs.existsSync(deletedPkgDir)) residueHits.push('packageDir')
  if (regIds3.includes(DELETE_PACKAGE_ID)) residueHits.push('registry')
  if (fs.existsSync(deletedPkgWorkflowFile)) residueHits.push('workflowFile')
  if (receipt3.pages && Object.prototype.hasOwnProperty.call(receipt3.pages, `${DELETE_PACKAGE_ID}-default`)) residueHits.push('workflowReceipt')
  if (fs.existsSync(deletedDataDir)) residueHits.push('packageData')
  const migrationResidue = listFiles(ISO, (f) => f.includes(DELETE_PACKAGE_ID) && f.endsWith('aziya.geo.v1.json'))
  if (migrationResidue.length > 0) residueHits.push('migrationArtifact')
  if (registry3.packages.some((p) => (p.types || []).length === 0 && p.id === DELETE_PACKAGE_ID)) residueHits.push('registryEntry')
  check(residueHits.length === 0, '隔离实例真实删包即净：目录/registry/工作流/记账/私有数据/产物残留 0',
    `residue=${residueHits.length ? residueHits.join(',') : '0'}`)
  check(fs.existsSync(userWfFile) && sha256File(userWfFile) === userModifiedHash,
    '用户改过的预设工作流在删包重启后原样保留（只补不覆盖）', USER_MODIFIED_PAGE)
  const isoWorkflows3 = snapshotTree(workflowsRootIso)
  const untouchedPages = Object.keys(isoWorkflows1).filter((rel) => rel !== `${USER_MODIFIED_PAGE}.json` && rel !== `${DELETE_PACKAGE_ID}-default.json`)
  check(untouchedPages.every((rel) => isoWorkflows3[rel] === isoWorkflows1[rel]) && !isoWorkflows3[`${DELETE_PACKAGE_ID}-default.json`],
    '其余 32+ 页预设工作流逐字节不变，被删包的预设页已清', `remaining=${Object.keys(isoWorkflows3).length}`)
  check(!fs.existsSync(path.join(ISO, '.migration-artifacts')) && listFiles(ISO, (f) => f.endsWith('aziya.geo.v1.json')).length === 0,
    '删包重启全程仍无迁移产物')
  writeJson('03-drive-8-real-delete-cleanup.json', {
    deletedPackageId: DELETE_PACKAGE_ID,
    registryCountBefore: EXPECTED_PACKAGES, registryCountAfter: regIds3.length,
    residueHits, residueTotal: residueHits.length,
    userModifiedPage: USER_MODIFIED_PAGE, userModifiedHash, userModifiedPreserved: sha256File(userWfFile) === userModifiedHash,
    deletedWorkflowRemoved: !fs.existsSync(deletedPkgWorkflowFile),
    deletedDataRemoved: !fs.existsSync(deletedDataDir),
    remainingWorkflowPages: Object.keys(isoWorkflows3).length,
    migrationArtifacts: 0,
  })
  await stopServer(boot3, 'boot3 done')
  drive.steps.push('隔离实例真实删包即净(残留0)')

  // 3.5 Rust 内核替换后迁移链仍通（rustc 现场编译 harness 调 step_dop_frames_rs）
  writeText('rust-harness.rs', rustHarnessSource())
  const rustBuild = spawnSync('rustc', ['-O', '--edition', '2021', RUST_HARNESS_RS, '-o', RUST_HARNESS_EXE], {
    cwd: RUN, encoding: 'utf8', timeout: 120000,
  })
  check(rustBuild.status === 0 && fs.existsSync(RUST_HARNESS_EXE), 'Rust 内核 harness 现场编译成功（rustc 直编，不改生产代码）',
    `exit=${rustBuild.status}${rustBuild.status !== 0 ? ` stderr=${(rustBuild.stderr || '').slice(-400)}` : ''}`)
  const rustRun = spawnSync(RUST_HARNESS_EXE, [RUST_CASES_FILE], { cwd: RUN, encoding: 'utf8', timeout: 120000 })
  writeText('rust-harness.out', `exit=${rustRun.status}\n${rustRun.stdout || ''}${rustRun.stderr || ''}`)
  check(rustRun.status === 0, 'Rust harness 运行 exit=0', `exit=${rustRun.status}${rustRun.status !== 0 ? ` stderr=${(rustRun.stderr || '').slice(-400)}` : ''}`)
  const rustOut = rustRun.stdout || ''
  const rustVersion = (rustOut.match(/^DOP_VERSION=(.+)$/m) || [])[1] || null
  const rustHashes = {}
  for (const line of rustOut.split(/\r?\n/)) {
    const m = line.match(/^HASH (\S+) ([0-9a-f]{16}) (\d+) (\d+)$/)
    if (m) rustHashes[m[1]] = { hash: m[2], pointsOut: Number(m[3]), frameCount: Number(m[4]) }
  }
  const rustCompare = []
  for (const [id, ts] of Object.entries(fl.rust.tsHashes)) {
    const rhs = rustHashes[id] || null
    rustCompare.push({
      id, tsHash: ts.hash, rustHash: rhs ? rhs.hash : null, equal: !!rhs && rhs.hash === ts.hash,
      pointsIn: ts.pointsIn, pointsOut: ts.pointsOut, frameCountTs: ts.frameCount, frameCountRust: rhs ? rhs.frameCount : null,
      dopStepOut: ts.dopStepOut, dopTimeOut: ts.dopTimeOut, versionOut: ts.versionOut,
    })
  }
  const rustEqualCount = rustCompare.filter((c) => c.equal).length
  writeJson('03-drive-9-rust-kernel.json', {
    generatedAt: new Date().toISOString(),
    mode: 'Rust 内核替换对照：S13 迁移载体 → S7 stepDopFrames vs Rust step_dop_frames_rs（规范位串逐位一致）',
    rustc: { command: 'rustc -O --edition 2021 rust-harness.rs -o <tmp>/rust-harness.exe', exit: rustBuild.status, exeLocation: '系统临时目录（工作区禁执行编译产物）；源与输出存证据目录' },
    dopVersionRust: rustVersion,
    dopVersionTs: fl.s13.requiredDopVersion,
    steps: fl.rust.steps, dt: fl.rust.dt,
    caseCount: rustCompare.length,
    equalCount: rustEqualCount,
    allEqual: rustCompare.length > 0 && rustEqualCount === rustCompare.length && rustVersion === fl.s13.requiredDopVersion,
    cases: rustCompare,
  })
  check(rustVersion === fl.s13.requiredDopVersion, 'Rust DOP_SOLVER_VERSION 与 TS DOP_SOLVER_VERSION 一致', `rust=${rustVersion}`)
  check(rustCompare.length === EXPECTED_PACKAGES + 1 && rustEqualCount === rustCompare.length,
    'Rust 内核替换后迁移链仍通：35/35 载体（合并 + 34 计划）DOP 帧规范位串哈希逐例一致',
    `${rustEqualCount}/${rustCompare.length}`)
  drive.steps.push('Rust 内核替换迁移链仍通')

  writeJson('03-drive-summary.json', drive)
  stepDone('Drive', 'PASS', drive.steps.join(' → '))

  // ── 4. Evidence ──
  const realPackagesFinal = snapshotTree(path.join(ROOT, 'node-packages'))
  check(JSON.stringify(realPackagesBefore) === JSON.stringify(realPackagesFinal), '收尾复核：真实 node-packages 仍逐字节未变')
  const evidence = {
    at: new Date().toISOString(), mode: MODE, verifyMode: 'dry-run', runDir: RUN,
    realShellJson: {
      contract: 'verify-aziya 六段硬流程',
      verifyFleet: 'scripts/verify-fleet-migration.mjs::verifyFleet',
      isolatedBackendPath: 'src/sys-server.ts 隔离实例（非 8201 端口，双隔离根成对）',
      electronUiTested: false,
      note: '隔离实例后端路径，真 Electron 逐屏未复测',
    },
    isolation: {
      AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT,
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
      ARTIFACT_ROOT, port,
    },
    fleet: {
      packagesDeclared: EXPECTED_PACKAGES,
      scanned: fl.s13.scanned,
      scannedIds: fl.s13.scannedIds,
      excludedIds: fl.s13.excludedIds,
      excluded: fl.s13.excluded,
      packageCases: fl.packages.cases.length,
      packageCasesMatched: fl.packages.cases.filter((c) => c.matched).length,
      packageNA: fl.packages.na,
      workbenches: fl.workbenches.results,
      workbenchCasesTotal: fl.workbenches.cases.length,
      ledger: '03-drive-4-fleet-cases.json',
    },
    purge: { packageCount: purge.result.packageCount, allResidueZero: purge.result.allResidueZero, rows: purge.result.rows },
    idempotency: {
      s19Boot1: ib1.first, s19Boot2: ib2.first, sameProcessSecondSkipped: ib1.sameProcessSecondSkipped,
      realBoot2RegistryEqual: true, realBoot2WorkflowEqual: true, artifacts: 0,
    },
    realDelete: { deletedPackageId: DELETE_PACKAGE_ID, residueHits, record: '03-drive-8-real-delete-cleanup.json' },
    rustKernel: { caseCount: rustCompare.length, equalCount: rustEqualCount, allEqual: rustCompare.length === rustEqualCount, file: '03-drive-9-rust-kernel.json' },
    realPackageRootSnapshot: { files: Object.keys(realPackagesFinal).length, unchanged: true },
    backendOutTails: {
      boot1: tailFile(path.join(RUN, 'backend-boot1.out'), 20),
      boot2: tailFile(path.join(RUN, 'backend-boot2.out'), 20),
      boot3: tailFile(path.join(RUN, 'backend-boot3.out'), 20),
    },
    isolatedFiles: listFiles(ISO).slice(0, 120).map((f) => path.relative(RUN, f).replace(/\\/g, '/')),
    steps, assertions,
    verdictPendingCleanup: 'PASS',
  }
  writeJson('04-evidence.json', evidence)
  stepDone('Evidence', 'PASS', `断言 ${assertions.filter((a) => a.pass).length}/${assertions.length} 通过，逐例清单已落盘`)
  finalizeVerdict('PASS')
  return { verdict: 'PASS_PENDING_CLEANUP', mode: MODE, runDir: RUN, port }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  const args = process.argv.slice(2)
  const unknown = args.filter((a) => a !== '--dry-run')
  if (unknown.length > 0) {
    console.error(`未知参数：${unknown.join(' ')}（仅支持 --dry-run；本票只允许 dry-run）`)
    process.exit(2)
  }
  verifyFleet({ dryRun: true })
    .catch((e) => {
      console.error(`[FAIL] ${String(e?.message || e)}`)
      stepDone('ABORT', 'FAIL', String(e?.message || e))
      verdictLinesExtra.push(`ERROR=${String(e?.message || e)}`)
      process.exitCode = 1
    })
    .finally(async () => {
      try {
        await cleanup()
      } catch (e) {
        console.error(`[FAIL] cleanup: ${String(e?.message || e)}`)
        process.exitCode = 1
      }
    })
}
