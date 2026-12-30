#!/usr/bin/env node
/**
 * S3 冒烟：按 verify-aziya 六段硬流程，在隔离端口 + 双数据根 + 临时用户数据根上
 * 实跑本仓 src/sys-server.ts 真实后端，落五步证据（Launch → Doctor → Drive → Evidence → Cleanup）。
 *
 * 模式如实标注：后端冒烟，真 Electron UI 未实测。
 * 隔离铁律：非 8201；AZIYA_DATA_ROOT + AZIYA_PRIVATE_ROOT 同时给；临时 AZIYA_USER_DATA_DIR；
 * 绝不重启/顶掉/按名杀任何 Aziya 进程；Cleanup 只按 health 自报 PID 精确停止。
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { SHELL_AUTOMATION_TOOLS } from '../src/shell-automation-contract.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TOKEN = 'mock'
const FORBIDDEN_PORTS = new Set([8201, 8100, 8101, 33366, 8787])
const PORT_CANDIDATES = [
  8299, 8291, 8292, 8293, 8294, 8295, 8296, 8297, 8298,
  8391, 8392, 8393, 8394, 8395, 8396, 8397, 8398, 8399,
]

const pad = (n) => String(n).padStart(2, '0')
const now = new Date()
const HHMMSS = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
const RUN = path.join(ROOT, '.scratch', 'verify-aziya', `${HHMMSS}-S3-smoke`)
const ISO = path.join(RUN, 'iso')
const DATA_ROOT = path.join(ISO, 'data')
const PRIVATE_ROOT = ISO
const USER_DATA_DIR = path.join(RUN, 'user-data')
const NODE_PACKAGES_ROOT = path.join(ISO, 'node-packages')
const MODE = '后端冒烟，真 Electron UI 未实测'

const assertions = []
const steps = []
let healthPid = null
let spawnPid = null
let port = null
let portOpened = false
let backendOutStream = null
let pre8201 = null
let launched = false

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function probe(portToProbe, timeoutMs = 2500) {
  try {
    const res = await fetch(`http://127.0.0.1:${portToProbe}/api/health?token=${TOKEN}`, {
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON 响应 */ }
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
    const h = await probe(candidate, 1200)
    if (h.reachable) continue
    return candidate
  }
  throw new Error('没有找到空闲的隔离端口（候选段 8291-8299 / 8391-8399 均不可用）')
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
  const all = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  return all.slice(-lines)
}

function writeVerdict(status, extraLines = []) {
  const lines = [
    `VERDICT=${status}`,
    `MODE=${MODE}`,
    `RUN=${RUN}`,
    `PORT=${port ?? '(未选)'}`,
    `HEALTH_PID=${healthPid ?? '(未取得)'}`,
    `SPAWN_PID=${spawnPid ?? '(未启动)'}`,
    `8201_BEFORE=${JSON.stringify(pre8201)}`,
    `STEPS=${steps.map((s) => `${s.step}:${s.status}`).join(' | ')}`,
    `ASSERTIONS=${assertions.filter((a) => a.pass).length}/${assertions.length} PASS`,
    ...extraLines,
  ]
  writeText('VERDICT.txt', `${lines.join('\n')}\n`)
}

function stepDone(step, status, detail = '') {
  steps.push({ step, status, detail, at: new Date().toISOString() })
  console.log(`[STEP] ${step}=${status}${detail ? ` — ${detail}` : ''}`)
}

async function cleanup() {
  if (!launched) return
  const cleanupRecord = {
    at: new Date().toISOString(),
    port,
    healthPid,
    spawnPid,
    preStopHealth: null,
    stopCommands: [],
    portClosed: false,
    post8201: null,
    verdict: 'FAIL',
  }
  try {
    if (healthPid && port) {
      const beforeStop = await probe(port)
      cleanupRecord.preStopHealth = { app: beforeStop.app, pid: beforeStop.pid, reachable: beforeStop.reachable }
      // 二次确认：health 自报 pid 仍等于本次记录才停；不一致绝不杀
      if (beforeStop.reachable && beforeStop.app === 'aziya-shell' && beforeStop.pid === healthPid) {
        if (process.platform === 'win32') {
          const r = spawnSync('taskkill', ['/PID', String(healthPid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 })
          cleanupRecord.stopCommands.push({ cmd: `taskkill /PID ${healthPid} /T /F`, status: r.status, stdout: r.stdout?.trim(), stderr: r.stderr?.trim() })
          if (r.status !== 0) {
            try {
              process.kill(healthPid, 'SIGTERM')
              cleanupRecord.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: 0 })
            } catch (e) {
              cleanupRecord.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: -1, error: String(e) })
            }
          }
        } else {
          process.kill(healthPid, 'SIGTERM')
          cleanupRecord.stopCommands.push({ cmd: `process.kill(${healthPid}, SIGTERM)`, status: 0 })
        }
      } else if (!beforeStop.reachable) {
        cleanupRecord.stopCommands.push({ cmd: '(跳过)', status: 0, note: '停止前端口已不可达，无进程可停' })
      } else {
        throw new Error(`停前二次确认失败：health 自报 pid=${beforeStop.pid} ≠ 记录 pid=${healthPid}，拒绝停止任何进程`)
      }
    } else if (spawnPid) {
      // 未能取得 health 自报 pid：只精确停止本次 spawn 的直接子进程，绝不按名杀
      try {
        process.kill(spawnPid, 'SIGTERM')
        cleanupRecord.stopCommands.push({ cmd: `process.kill(${spawnPid}, SIGTERM)`, status: 0, note: '仅本次 spawn 的精确 PID' })
      } catch (e) {
        cleanupRecord.stopCommands.push({ cmd: `process.kill(${spawnPid}, SIGTERM)`, status: -1, error: String(e) })
      }
    }

    if (port) {
      for (let i = 0; i < 20; i++) {
        const h = await probe(port, 1000)
        if (!h.reachable) { cleanupRecord.portClosed = true; break }
        await sleep(300)
      }
      cleanupRecord.portClosed = cleanupRecord.portClosed || !(await probe(port, 1000)).reachable
    }

    cleanupRecord.post8201 = await probe(8201)
    const pBefore = pre8201?.pid ?? null
    const pAfter = cleanupRecord.post8201.pid
    const unchanged8201 = pBefore === pAfter
      && (pre8201?.app ?? null) === (cleanupRecord.post8201.app ?? null)
    cleanupRecord.verdict = (cleanupRecord.portClosed && unchanged8201) ? 'PASS' : 'FAIL'
    writeJson('05-cleanup.json', cleanupRecord)
    stepDone('Cleanup', cleanupRecord.verdict, `pid=${healthPid} 精确停止，端口关闭=${cleanupRecord.portClosed}，8201 未变=${unchanged8201}`)
    writeVerdict(cleanupRecord.verdict === 'PASS' && assertions.every((a) => a.pass) ? 'PASS' : 'FAIL', [
      `CLEANUP_PORT_CLOSED=${cleanupRecord.portClosed}`,
      `CLEANUP_8201_UNCHANGED=${unchanged8201}`,
      `ISOLATION_ROOT=${ISO}`,
    ])
  } catch (e) {
    cleanupRecord.error = String(e?.message || e)
    cleanupRecord.verdict = 'FAIL'
    writeJson('05-cleanup.json', cleanupRecord)
    stepDone('Cleanup', 'FAIL', cleanupRecord.error)
    writeVerdict('FAIL', [`CLEANUP_ERROR=${cleanupRecord.error}`])
  }
}

async function main() {
  fs.mkdirSync(RUN, { recursive: true })
  for (const d of [ISO, DATA_ROOT, USER_DATA_DIR, NODE_PACKAGES_ROOT]) fs.mkdirSync(d, { recursive: true })
  console.log(`RUN=${RUN}`)
  console.log(`MODE=${MODE}`)

  // ── Precheck（只读探活 8201，不启动、不重启、不杀它）──
  pre8201 = await probe(8201)
  port = await pickPort()
  check(!FORBIDDEN_PORTS.has(port), '隔离端口非 8201/8100/8101/33366/8787', `port=${port}`)
  writeJson('00-precheck.json', {
    at: new Date().toISOString(),
    mode: MODE,
    port,
    pre8201,
    isolation: { AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT, AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT },
    note: '8201 只读探活；若不可达则记录不可达，不启动装机实例',
  })

  // ── 1. Launch ──
  const env = { ...process.env }
  delete env.AZIYA_CDP_PORT
  env.MOCK_PORT = String(port)
  env.AZIYA_PRIVATE_ROOT = PRIVATE_ROOT
  env.AZIYA_DATA_ROOT = DATA_ROOT
  env.AZIYA_USER_DATA_DIR = USER_DATA_DIR
  env.AZIYA_NODE_PACKAGES_ROOT = NODE_PACKAGES_ROOT
  backendOutStream = fs.createWriteStream(path.join(RUN, 'backend.out'), { flags: 'w' })
  const child = spawn(process.execPath, ['src/sys-server.ts'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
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
  portOpened = true
  writeText('backend.pid', `${healthPid}\n`)
  writeJson('01-launch.json', {
    at: new Date().toISOString(),
    command: `${process.execPath} src/sys-server.ts`,
    cwd: ROOT,
    port,
    spawnPid,
    healthPid,
    pidSource: '/api/health?token=mock 自报 pid',
    env,
    health,
  })
  stepDone('Launch', 'PASS', `spawnPid=${spawnPid}, healthPid=${healthPid}, port=${port}`)

  // ── 2. Doctor（只读体检，四项 + 工具表真值 + 8201 未变）──
  const doctorScript = path.join(ROOT, '.cursor', 'skills', 'verify-aziya', 'scripts', 'doctor.sh')
  const doctorCmd = `bash ${path.relative(ROOT, doctorScript).replace(/\\/g, '/')} ${port} ${healthPid}`
  const d = spawnSync('bash', [doctorScript, String(port), String(healthPid)], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  })
  const doctorOut = `${doctorCmd}\nexit=${d.status}\n${d.stdout ?? ''}${d.stderr ?? ''}`
  writeText('02-doctor.txt', doctorOut)
  const lines = (d.stdout ?? '').split(/\r?\n/).filter((l) => /^\[(PASS|FAIL|SKIP)\]/.test(l))
  check(d.status === 0, 'doctor.sh exit=0', `exit=${d.status}`)
  check(lines.length === 4 && lines.every((l) => l.startsWith('[PASS]')), 'doctor 四项全 PASS', lines.join(' | '))
  const toolsRes = await getJson('/api/automation/tools')
  const toolCount = Array.isArray(toolsRes.json?.tools) ? toolsRes.json.tools.length : -1
  check(toolCount === SHELL_AUTOMATION_TOOLS.length, '自动化工具表条数与契约一致', `${toolCount} === ${SHELL_AUTOMATION_TOOLS.length}`)
  const doc8201 = await probe(8201)
  check((doc8201.pid ?? null) === (pre8201.pid ?? null) && (doc8201.app ?? null) === (pre8201.app ?? null), '8201 用户实例在 Doctor 前后未变', `app=${doc8201.app} pid=${doc8201.pid}`)
  writeJson('02-doctor.json', { command: doctorCmd, exit: d.status, lines, toolCount, contractToolCount: SHELL_AUTOMATION_TOOLS.length, post8201: { app: doc8201.app, pid: doc8201.pid, reachable: doc8201.reachable } })
  stepDone('Doctor', 'PASS', `四项 PASS，工具 ${toolCount} 条`)

  // ── 3. Drive（驱动一个只读功能，留请求体/响应体前后两份）──
  const beforeEnv = await getJson('/api/env')
  const beforeHealth = await getJson('/api/health')
  const driveRequest = {
    action: 'auto.json_parse',
    params: {
      text: JSON.stringify({ probe: 'aziya-s3-smoke', port, pid: healthPid }),
      pick: 'probe',
    },
  }
  writeJson('03-drive-before.json', {
    at: new Date().toISOString(),
    before: {
      env: { url: '/api/env?token=mock', status: beforeEnv.status, json: beforeEnv.json },
      health: { url: '/api/health?token=mock', status: beforeHealth.status, json: beforeHealth.json },
    },
    pendingRequest: { url: '/api/automation/execute?token=mock', method: 'POST', body: driveRequest },
  })
  writeJson('03-drive-request.json', { url: '/api/automation/execute?token=mock', method: 'POST', body: driveRequest })
  const driveResponse = await postJson('/api/automation/execute', driveRequest)
  writeJson('03-drive-response.json', { status: driveResponse.status, json: driveResponse.json, raw: driveResponse.raw })
  check(driveResponse.status === 200 && driveResponse.json?.ok === true, '只读功能 auto.json_parse 真实返回 ok=true', `status=${driveResponse.status}`)
  check(driveResponse.json?.outputs?.OK === 'ok' && driveResponse.json?.outputs?.VALUE === 'aziya-s3-smoke', '功能输出符合预期', `VALUE=${driveResponse.json?.outputs?.VALUE}`)
  check(driveResponse.json?.outputs?.RESULT?.pid === healthPid, '功能结果与本次实例 PID 对齐', `pid=${driveResponse.json?.outputs?.RESULT?.pid}`)
  const afterEnv = await getJson('/api/env')
  const afterHealth = await getJson('/api/health')
  writeJson('03-drive-after.json', {
    at: new Date().toISOString(),
    after: {
      env: { url: '/api/env?token=mock', status: afterEnv.status, json: afterEnv.json },
      health: { url: '/api/health?token=mock', status: afterHealth.status, json: afterHealth.json },
    },
  })
  check(afterEnv.json?.dataRoot === path.resolve(DATA_ROOT) && afterEnv.json?.privateRoot === path.resolve(PRIVATE_ROOT), '后端 /api/env 证实双根隔离生效', `dataRoot=${afterEnv.json?.dataRoot}, privateRoot=${afterEnv.json?.privateRoot}`)
  check(afterEnv.json?.rootsMeta?.paired === true, 'rootsMeta.paired=true（非半隔离）')
  check(afterHealth.json?.pid === healthPid, '驱动后 health PID 未漂移', `pid=${afterHealth.json?.pid}`)
  stepDone('Drive', 'PASS', 'POST /api/automation/execute(auto.json_parse) + /api/env 前后取证')

  // ── 4. Evidence ──
  const evidence = {
    at: new Date().toISOString(),
    mode: MODE,
    runDir: RUN,
    isolation: { AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT, AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT },
    pidAttribution: {
      healthPid,
      spawnPid,
      backendPidFile: path.join(RUN, 'backend.pid'),
      healthPidEqualsSpawnPid: healthPid === spawnPid,
      note: 'PID 以 /api/health 自报为准；Cleanup 只按此 PID 精确停止',
    },
    pre8201,
    doctor: { lines, toolCount, contractToolCount: SHELL_AUTOMATION_TOOLS.length },
    drive: { request: driveRequest, response: driveResponse.json, envDataRoot: afterEnv.json?.dataRoot, envPrivateRoot: afterEnv.json?.privateRoot },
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
}

main()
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
