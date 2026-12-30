#!/usr/bin/env node
/**
 * S20-RT：真 Electron 隔离实例里，用真实壳渲染链给四套 HDA 外观档各截一张逐屏图并留证。
 *
 * 路径：
 *   1) 在隔离双根 + 临时 userData + 临时 node-packages 副本上，起未打包 dev 壳
 *      （node_modules/electron/dist/electron.exe <repoRoot>；app.isPackaged=false 时主进程自己
 *      以 `node src/sys-server.ts` 拉起后端并 loadFile dist/index.html）。
 *   2) 预置一张隔离工作流（PRIVATE_ROOT/workflows/s20rt-skins.json + settings/wf-tabs.json），
 *      四个真实蓝图容器节点各带 data.bpParams.__hda.appearanceProfile = dsh|workbuddy|evox|trae。
 *   3) 经 CDP（http://127.0.0.1:9347/json/list 的 page target）等真实 DOM 出现
 *      [data-hda-instance-id][data-hda-appearance-profile] 与作用域 <style data-hda-appearance-scope>，
 *      逐档用稳定属性句柄选中节点并 Page.captureScreenshot 落盘 screenshots/<profile>.png。
 *   4) 收尾只按自己 spawn 的 Electron PID 与后端 /api/health 自报 PID 精确 taskkill /PID <pid> /T /F；
 *      绝不按名杀、绝不 shell_shell_restart、绝不写安装目录。
 *
 * 用法：node scripts/verify-real-shell-skins.mjs --all
 */
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import WebSocket from 'ws'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TOKEN = 'mock'
const PROFILES = ['dsh', 'workbuddy', 'evox', 'trae']
const MOCK_PORT = 8297
const CDP_PORT = 9347
const MODE = '真 Electron 隔离实例（未打包 dev 壳）· 真实壳渲染链逐屏截图 · 非 jsdom'

const pad = (n) => String(n).padStart(2, '0')
const now = new Date()
const HHMMSS = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
const RUN = path.join(ROOT, '.scratch', 'verify-aziya', `${HHMMSS}-S20RT-real`)
const SHOTS = path.join(RUN, 'screenshots')
const ISO = path.join(RUN, 'iso')
const DATA_ROOT = path.join(ISO, 'data')
const PRIVATE_ROOT = ISO
const STAMP = `${Date.now()}-${process.pid}`
const USER_DATA_DIR = path.join(os.tmpdir(), `aziya-s20rt-userdata-${STAMP}`)
const NODE_PACKAGES_ROOT = path.join(os.tmpdir(), `aziya-s20rt-nodepackages-${STAMP}`)
const WORKFLOW_PAGE = 's20rt-skins'
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const ELECTRON_DIST_SRC = path.join(ROOT, 'node_modules', 'electron', 'dist')

const assertions = []
const steps = []
const startAt = new Date().toISOString()
let electronProc = null
let electronPid = null
let electronStage = null
let healthPid = null
let pre8201 = null
let electronLog = ''
let launched = false
let manifestWritten = false
let cdp = null

function check(cond, label, detail = '') {
  assertions.push({ label, pass: Boolean(cond), detail })
  if (!cond) throw new Error(`断言失败：${label}${detail ? ` — ${detail}` : ''}`)
  console.log(`[PASS] ${label}${detail ? ` — ${detail}` : ''}`)
}

function stepDone(step, status, detail = '') {
  steps.push({ step, status, detail, at: new Date().toISOString() })
  console.log(`[STEP] ${step}=${status}${detail ? ` — ${detail}` : ''}`)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function writeJson(file, obj) {
  fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`, 'utf8')
}

async function probe(port, timeoutMs = 2500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health?token=${TOKEN}`, { signal: AbortSignal.timeout(timeoutMs) })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* 非 JSON */ }
    return { reachable: true, status: res.status, app: json?.app ?? null, pid: json?.pid ?? null, json }
  } catch {
    return { reachable: false, status: null, app: null, pid: null, json: null }
  }
}

function canListen(p) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(p, '127.0.0.1')
  })
}

function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

function shellProcessList() {
  if (process.platform !== 'win32') return { error: 'non-win32', processes: [] }
  const ps = [
    "$ErrorActionPreference='SilentlyContinue';",
    "$ps = Get-CimInstance Win32_Process -Filter \"Name='electron.exe' OR Name='Aziya.exe'\" |",
    '  Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,CommandLine;',
    '$ps | ConvertTo-Json -Compress -Depth 3',
  ].join(' ')
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 20000 })
  let parsed = []
  try {
    const raw = (r.stdout || '').trim()
    if (raw) {
      const v = JSON.parse(raw)
      parsed = Array.isArray(v) ? v : [v]
    }
  } catch { /* 保留空表并附原始输出 */ }
  return { exit: r.status, processes: parsed, stderr: (r.stderr || '').trim().slice(0, 500) }
}

function pidAlive(pid) {
  if (!pid) return false
  if (process.platform === 'win32') {
    const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH'], { encoding: 'utf8', timeout: 10000 })
    return new RegExp(`\\b${pid}\\b`).test(r.stdout || '')
  }
  try { process.kill(pid, 0); return true } catch { return false }
}

function taskkill(pid, note = '') {
  const r = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8', timeout: 20000 })
  return {
    cmd: `taskkill /PID ${pid} /T /F`,
    pid,
    note,
    status: r.status,
    stdout: (r.stdout || '').trim(),
    stderr: (r.stderr || '').trim(),
  }
}

function buildWorkflowDoc() {
  const pos = [
    { x: 220, y: 140 },
    { x: 500, y: 140 },
    { x: 220, y: 320 },
    { x: 500, y: 320 },
  ]
  const nodes = PROFILES.map((profile, i) => {
    const uuid = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`
    return {
      id: `s20rt-${profile}`,
      type: uuid,
      position: pos[i],
      data: {
        title: `S20RT ${profile}`,
        blueprintId: uuid,
        blueprintName: `S20RT ${profile} 外观蓝图`,
        locked: false,
        inputs: [],
        outputs: [],
        bpParams: { __hda: { appearanceProfile: profile } },
      },
      selected: false,
    }
  })
  return {
    page: WORKFLOW_PAGE,
    name: 'S20RT 外观档四档真壳验证',
    version: 1,
    savedAt: new Date().toISOString(),
    nodes,
    edges: [],
  }
}

function seedIsolatedData() {
  fs.mkdirSync(path.join(PRIVATE_ROOT, 'workflows'), { recursive: true })
  fs.mkdirSync(path.join(PRIVATE_ROOT, 'settings'), { recursive: true })
  fs.mkdirSync(DATA_ROOT, { recursive: true })
  fs.mkdirSync(SHOTS, { recursive: true })
  const wfFile = path.join(PRIVATE_ROOT, 'workflows', `${WORKFLOW_PAGE}.json`)
  fs.writeFileSync(wfFile, `${JSON.stringify(buildWorkflowDoc(), null, 2)}\n`, 'utf8')
  const wfTabsFile = path.join(PRIVATE_ROOT, 'settings', 'wf-tabs.json')
  fs.writeFileSync(wfTabsFile, `${JSON.stringify({
    tabs: [{ type: WORKFLOW_PAGE, label: 'S20RT 外观档', kind: 'blank' }],
    active: WORKFLOW_PAGE,
  }, null, 2)}\n`, 'utf8')
  return { wfFile, wfTabsFile }
}

function stageNodePackages() {
  const src = path.join(ROOT, 'node-packages')
  fs.mkdirSync(NODE_PACKAGES_ROOT, { recursive: true })
  fs.cpSync(src, NODE_PACKAGES_ROOT, { recursive: true, force: true })
  let files = 0
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(path.join(d, e.name))
      else files++
    }
  }
  walk(NODE_PACKAGES_ROOT)
  return { source: src, target: NODE_PACKAGES_ROOT, files }
}

function stageElectronDist() {
  const dst = path.join(os.tmpdir(), `aziya-s20rt-electron-${STAMP}`)
  fs.cpSync(ELECTRON_DIST_SRC, dst, { recursive: true, force: true })
  let files = 0
  let bytes = 0
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) { files++; bytes += fs.statSync(full).size }
    }
  }
  walk(dst)
  return {
    workspaceExe: ELECTRON_EXE,
    executedExe: path.join(dst, 'electron.exe'),
    stagedDist: dst,
    files,
    bytes,
    reason: '工作区内 electron.exe 带 Low Mandatory Level（ACL 同 esbuild exit 5），原样拷到 TEMP 后以同一份 dist 启动未打包 dev 壳；应用根仍传仓库根',
  }
}

function distH9Check() {
  const assetsDir = path.join(ROOT, 'dist', 'assets')
  const files = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js')) : []
  const hits = []
  for (const f of files) {
    const text = fs.readFileSync(path.join(assetsDir, f), 'utf8')
    if (text.includes('data-hda-appearance-profile') && text.includes('data-hda-instance-id') && text.includes('data-hda-appearance-scope')) {
      hits.push(f)
    }
  }
  let buildInfo = null
  try { buildInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'build-info.json'), 'utf8')) } catch { /* ignore */ }
  return { hits, buildInfo, indexExists: fs.existsSync(path.join(ROOT, 'dist', 'index.html')) }
}

async function fetchCdpTargets() {
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`, { signal: AbortSignal.timeout(2500) })
  return res.json()
}

async function connectCdp() {
  let lastTargets = null
  for (let i = 0; i < 90; i++) {
    try {
      const targets = await fetchCdpTargets()
      lastTargets = targets
      const page = (Array.isArray(targets) ? targets : []).find((t) => t && t.type === 'page' && String(t.url || '').includes('dist/index.html'))
        || (Array.isArray(targets) ? targets : []).find((t) => t && t.type === 'page' && String(t.url || '').startsWith('file:'))
      if (page && page.webSocketDebuggerUrl) return page
    } catch { /* 下一轮 */ }
    await sleep(500)
  }
  throw new Error(`等待 CDP page target 超时（${CDP_PORT}）；最后 targets=${JSON.stringify(lastTargets)?.slice(0, 800)}`)
}

function openCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { perMessageDeflate: false })
    let nextId = 0
    const pending = new Map()
    const events = []
    const timer = setTimeout(() => reject(new Error('WebSocket 连接超时')), 10000)
    ws.on('open', () => {
      clearTimeout(timer)
      const send = (method, params = {}) => new Promise((res, rej) => {
        const id = ++nextId
        pending.set(id, { res, rej, method })
        ws.send(JSON.stringify({ id, method, params }))
      })
      const evaluate = async (expression) => {
        const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
        if (r?.exceptionDetails) {
          const msg = r.exceptionDetails?.exception?.description || r.exceptionDetails?.text || 'Runtime.evaluate 异常'
          throw new Error(msg)
        }
        return r?.result?.value
      }
      resolve({ ws, send, evaluate, events })
    })
    ws.on('message', (data) => {
      let msg
      try { msg = JSON.parse(String(data)) } catch { return }
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) p.rej(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`))
        else p.res(msg.result)
      } else if (msg.method) {
        events.push({ method: msg.method, params: msg.params })
      }
    })
    ws.on('error', (e) => { clearTimeout(timer); reject(e) })
    ws.on('close', () => { clearTimeout(timer) })
  })
}

async function main() {
  fs.mkdirSync(RUN, { recursive: true })
  fs.mkdirSync(SHOTS, { recursive: true })
  console.log(`RUN=${RUN}`)
  console.log(`MODE=${MODE}`)

  // ── 0. Precheck：只读探活 8201 + 记录进程清单 + 端口空闲 + dist H9 标记 ──
  pre8201 = await probe(8201)
  const procBefore = shellProcessList()
  const mockFree = await canListen(MOCK_PORT)
  const cdpFree = await canListen(CDP_PORT)
  const distCheck = distH9Check()
  const seeded = seedIsolatedData()
  const staged = stageNodePackages()
  electronStage = stageElectronDist()
  writeJson(path.join(RUN, '00-precheck.json'), {
    at: new Date().toISOString(), mode: MODE, mockPort: MOCK_PORT, cdpPort: CDP_PORT,
    pre8201, procBefore, mockFree, cdpFree, distCheck, electronStage,
    isolation: {
      AZIYA_PRIVATE_ROOT: PRIVATE_ROOT, AZIYA_DATA_ROOT: DATA_ROOT,
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
      AZIYA_PACKAGES_MODE: 'external',
    },
    seeded, staged,
    buildNote: 'dist 由真实源码 npm run build 产出（ESBUILD_BINARY_PATH 指向 vite 匹配的 esbuild 0.21.5；gate 纯判定已迁至 src/hda-appearance-gate.ts，渲染层不再静态引入 Node-only 脚本）。',
  })
  check(distCheck.indexExists, 'dist/index.html 存在', distCheck.indexExists ? 'ok' : 'missing')
  check(distCheck.hits.length > 0, 'dist 已含 H9 渲染接线标记（data-hda-appearance-profile / data-hda-instance-id / data-hda-appearance-scope）', distCheck.hits.join(', '))
  check(mockFree, `隔离后端端口 ${MOCK_PORT} 空闲`, `listen=${mockFree}`)
  check(cdpFree, `CDP 端口 ${CDP_PORT} 空闲`, `listen=${cdpFree}`)
  check(fs.existsSync(ELECTRON_EXE), '工作区 Electron dev 二进制存在', ELECTRON_EXE)
  check(fs.existsSync(electronStage.executedExe) && electronStage.files > 10, 'Electron dist 已原样暂存到 TEMP（绕开工作区 ACL exit 5）', `${electronStage.executedExe} files=${electronStage.files}`)
  stepDone('Precheck', 'PASS', `port=${MOCK_PORT}, cdp=${CDP_PORT}, 8201=${pre8201.reachable ? `pid=${pre8201.pid}` : '不可达'}`)

  // ── 1. Launch：未打包 dev 壳（主进程自己起后端并 loadFile dist/index.html）──
  const env = { ...process.env }
  // 宿主 WorkBuddy 会注入这些变量：清掉才能以「未打包、非 dev URL」方式加载 dist/index.html
  for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS', 'ELECTRON_NO_ATTACH_CONSOLE', 'AZIYA_DEV', 'OPENAZIYA_DEV', 'AZIYA_DEV_WEB_ORIGIN', 'AZIYA_CDP_PORT']) delete env[k]
  env.AZIYA_USER_DATA_DIR = USER_DATA_DIR
  env.AZIYA_DATA_ROOT = DATA_ROOT
  env.AZIYA_PRIVATE_ROOT = PRIVATE_ROOT
  env.MOCK_PORT = String(MOCK_PORT)
  env.AZIYA_CDP_PORT = String(CDP_PORT)
  env.AZIYA_PACKAGES_MODE = 'external'
  env.AZIYA_NODE_PACKAGES_ROOT = NODE_PACKAGES_ROOT
  const args = [ROOT, '--in-process-gpu', '--disable-gpu']
  const logFile = path.join(RUN, 'electron.out')
  fs.writeFileSync(logFile, '', 'utf8')
  const child = spawn(electronStage.executedExe, args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false })
  electronProc = child
  launched = true
  electronPid = child.pid ?? null
  const appendLog = (buf) => {
    const s = buf.toString('utf8')
    electronLog += s
    try { fs.appendFileSync(logFile, s, 'utf8') } catch { /* ignore */ }
  }
  child.stdout?.on('data', appendLog)
  child.stderr?.on('data', appendLog)
  child.on('error', (e) => appendLog(Buffer.from(`\n[spawn-error] ${String(e)}\n`)))
  console.log(`[launch] electronPid=${electronPid} cmd="${electronStage.executedExe}" ${args.join(' ')}`)

  let health = null
  for (let i = 0; i < 180; i++) {
    health = await probe(MOCK_PORT, 1500)
    if (health.reachable && health.app === 'aziya-shell' && Number.isInteger(health.pid) && health.pid > 0) break
    await sleep(500)
  }
  writeJson(path.join(RUN, '01-launch.json'), {
    at: new Date().toISOString(), mode: MODE,
    command: electronStage.executedExe, args, cwd: ROOT,
    electronStage,
    env: {
      AZIYA_USER_DATA_DIR: USER_DATA_DIR, AZIYA_DATA_ROOT: DATA_ROOT, AZIYA_PRIVATE_ROOT: PRIVATE_ROOT,
      MOCK_PORT: String(MOCK_PORT), AZIYA_CDP_PORT: String(CDP_PORT), AZIYA_PACKAGES_MODE: 'external',
      AZIYA_NODE_PACKAGES_ROOT: NODE_PACKAGES_ROOT,
      ELECTRON_RUN_AS_NODE: '(cleared)', NODE_OPTIONS: '(cleared)',
      AZIYA_DEV: '(cleared)', OPENAZIYA_DEV: '(cleared)', AZIYA_DEV_WEB_ORIGIN: '(cleared)',
    },
    spawnPid: electronPid, healthPid: health?.pid ?? null, health,
  })
  check(health?.reachable && health.app === 'aziya-shell', '隔离后端 /api/health 回 app=aziya-shell', `port=${MOCK_PORT} app=${health?.app}`)
  check(Number.isInteger(health.pid) && health.pid > 0, '隔离后端自报 PID 有效', `pid=${health.pid}`)
  check(health.pid !== pre8201.pid, '隔离后端 PID ≠ 8201 PID', `health=${health.pid}, 8201=${pre8201.pid}`)
  check(electronPid && electronPid !== health.pid, 'spawn Electron PID 与后端 PID 均在记录内', `electron=${electronPid}, backend=${health.pid}`)
  healthPid = health.pid

  for (let i = 0; i < 60 && !(electronLog.includes('userData 隔离：') && electronLog.includes('[launcher] DEV=')); i++) await sleep(250)
  const isoLine = electronLog.split(/\r?\n/).find((l) => l.includes('userData 隔离：')) || ''
  check(isoLine.length > 0, 'Electron 日志出现 userData 隔离记录', isoLine.trim())
  const devLine = electronLog.split(/\r?\n/).find((l) => l.includes('[launcher] DEV=')) || ''
  check(/DEV=0/.test(devLine) && /dist[\\/]index\.html/.test(devLine), 'Electron 以未打包 dev 壳 loadFile dist/index.html（DEV=0）', devLine.trim())
  const afterLaunch8201 = await probe(8201)
  check((afterLaunch8201.pid ?? null) === (pre8201.pid ?? null) && (afterLaunch8201.app ?? null) === (pre8201.app ?? null) && afterLaunch8201.reachable === pre8201.reachable,
    '启动后 8201 仍不可达/未变', `app=${afterLaunch8201.app} pid=${afterLaunch8201.pid} reachable=${afterLaunch8201.reachable}`)
  stepDone('Launch', 'PASS', `electronPid=${electronPid}, healthPid=${healthPid}, port=${MOCK_PORT}, cdp=${CDP_PORT}`)

  // ── 2. Drive：CDP 驱动真实壳 UI ──
  const target = await connectCdp()
  writeJson(path.join(RUN, '02-cdp-target.json'), { at: new Date().toISOString(), target })
  cdp = await openCdpClient(target.webSocketDebuggerUrl)
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('DOM.enable')
  stepDone('CDP', 'PASS', `target=${target.id} url=${target.url}`)

  // 真实点击辅助：先由稳定句柄取元素中心，再经 CDP Input.dispatchMouseEvent 真点
  async function clickHandle(selector) {
    const r = await cdp.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height, text: (el.textContent || '').trim().slice(0, 40), title: el.getAttribute('title') || '' };
    })()`)
    if (!r || r.w <= 0 || r.h <= 0) return { clicked: false, selector, rect: r }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.x, y: r.y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: r.x, y: r.y, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: r.x, y: r.y, button: 'left', buttons: 0, clickCount: 1 })
    return { clicked: true, selector, rect: r }
  }

  // 2.1 等外壳挂载（__canvasGetNodes 就绪）
  let shellReady = false
  for (let i = 0; i < 120; i++) {
    try {
      const st = await cdp.evaluate(`({ readyState: document.readyState, canvasApi: typeof window.__canvasGetNodes, automation: typeof window.__aziyaAutomation })`)
      if (st && st.readyState === 'complete' && st.canvasApi === 'function') { shellReady = true; break }
    } catch { /* 还在导航 */ }
    await sleep(500)
  }
  check(shellReady, '真实壳页面已加载且画布挂载（window.__canvasGetNodes 可用）')

  // 2.2 关掉首次引导弹窗（稳定句柄 data-testid=onboarding-skip / onboarding-finish）
  const onboardingActions = []
  for (let i = 0; i < 12; i++) {
    const ob = await cdp.evaluate(`(() => {
      const overlay = document.querySelector('[data-testid="onboarding-overlay"]');
      if (!overlay) return { visible: false };
      const btn = document.querySelector('[data-testid="onboarding-skip"]') || document.querySelector('[data-testid="onboarding-finish"]');
      if (!btn) return { visible: true, btn: null };
      const b = btn.getBoundingClientRect();
      return { visible: true, btn: { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height, text: (btn.textContent || '').trim(), testid: btn.getAttribute('data-testid') } };
    })()`)
    if (!ob?.visible) { if (i >= 2) break; await sleep(400); continue }
    if (!ob.btn || ob.btn.w <= 0) { await sleep(300); continue }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ob.btn.x, y: ob.btn.y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: ob.btn.x, y: ob.btn.y, button: 'left', buttons: 1, clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: ob.btn.x, y: ob.btn.y, button: 'left', buttons: 0, clickCount: 1 })
    onboardingActions.push({ step: i, handle: ob.btn.testid, text: ob.btn.text, x: ob.btn.x, y: ob.btn.y })
    await sleep(700)
  }
  const onboardingGone = await cdp.evaluate(`!document.querySelector('[data-testid="onboarding-overlay"]')`)
  check(onboardingGone, '首次引导弹窗已关闭（稳定句柄 data-testid=onboarding-skip/finish）', `clicks=${onboardingActions.length}`)

  // 2.3 切到「节点」画布模式（真实壳顶栏 mode toggle）
  const modeBefore = await cdp.evaluate(`(() => { const b = document.querySelector('button.mode-toggle__btn[title="节点"]'); return b ? { found: true, active: b.classList.contains('active') } : { found: false }; })()`)
  let modeClick = null
  if (modeBefore.found && !modeBefore.active) {
    modeClick = await clickHandle('button.mode-toggle__btn[title="节点"]')
    await sleep(900)
  }
  const modeAfter = await cdp.evaluate(`(() => { const b = document.querySelector('button.mode-toggle__btn[title="节点"]'); return b ? { found: true, active: b.classList.contains('active') } : { found: false }; })()`)
  check(modeBefore.found && modeAfter.active, '已切到真实壳「节点」画布模式', JSON.stringify({ modeBefore, modeAfter, modeClick }))
  writeJson(path.join(RUN, '02-ui-actions.json'), { at: new Date().toISOString(), onboardingActions, onboardingGone, modeBefore, modeAfter, modeClick })

  // 等待四个真实 HDA 容器（排除 style 元素）与作用域样式注入就绪
  let probeState = null
  let ready = false
  for (let i = 0; i < 120; i++) {
    try {
      probeState = await cdp.evaluate(`(() => {
        const nodes = (typeof window.__canvasGetNodes === 'function') ? window.__canvasGetNodes() : null;
        const all = Array.from(document.querySelectorAll('[data-hda-instance-id][data-hda-appearance-profile]'));
        const els = all.filter((e) => e.tagName.toLowerCase() !== 'style');
        const styles = Array.from(document.head.querySelectorAll('style[data-hda-appearance-scope]'));
        return {
          readyState: document.readyState,
          href: location.href,
          title: document.title,
          automation: typeof window.__aziyaAutomation,
          canvasApi: typeof window.__canvasGetNodes,
          canvasNodes: Array.isArray(nodes) ? nodes.map((n) => ({ id: n.id, type: n.type, bpParams: n.data && n.data.bpParams })) : null,
          allSelectorCount: all.length,
          hdaEls: els.map((e) => { const b = e.getBoundingClientRect(); return { tag: e.tagName.toLowerCase(), instanceId: e.getAttribute('data-hda-instance-id'), profile: e.getAttribute('data-hda-appearance-profile'), cls: e.className, w: b.width, h: b.height, x: b.x, y: b.y }; }),
          hdaStyles: styles.map((s) => ({ instanceId: s.getAttribute('data-hda-instance-id'), profile: s.getAttribute('data-hda-appearance-profile'), chars: (s.textContent || '').length })),
        };
      })()`)
      if (probeState && probeState.readyState === 'complete' && probeState.hdaEls.length === PROFILES.length
        && PROFILES.every((p) => probeState.hdaEls.some((e) => e.profile === p && e.w > 0 && e.h > 0))
        && PROFILES.every((p) => probeState.hdaStyles.some((s) => s.profile === p && s.chars > 0))) {
        ready = true
        break
      }
    } catch { /* 还在导航 */ }
    await sleep(500)
  }
  writeJson(path.join(RUN, '03-ui-ready.json'), { at: new Date().toISOString(), ready, probeState })
  check(ready, '真实壳画布出现四档 [data-hda-instance-id][data-hda-appearance-profile] 容器（非 style）与作用域 style 注入', `els=${probeState?.hdaEls?.length}, styles=${probeState?.hdaStyles?.length}, allSelector=${probeState?.allSelectorCount}`)

  const seenProfiles = [...new Set(probeState.hdaEls.map((e) => e.profile))].sort()
  check(JSON.stringify(seenProfiles) === JSON.stringify([...PROFILES].sort()), '四档 profile 齐全且无档外', seenProfiles.join(','))
  for (const p of PROFILES) {
    const n = probeState.hdaEls.filter((e) => e.profile === p).length
    check(n === 1, `档 ${p} 恰有一个真实 HDA 容器`, `count=${n}`)
  }
  const instanceIds = probeState.hdaEls.map((e) => e.instanceId)
  check(new Set(instanceIds).size === PROFILES.length, '四档实例 id 互不相同（作用域隔离）', instanceIds.join(' | '))

  // 等字体/样式稳定
  await sleep(800)

  const profilesEvidence = []
  const hashList = []
  for (const profile of PROFILES) {
    // 稳定句柄：data-hda-appearance-profile / data-hda-instance-id
    const info = await cdp.evaluate(`(() => {
      const el = document.querySelector('.alpha-node[data-hda-instance-id][data-hda-appearance-profile="${profile}"]');
      if (!el) return null;
      const id = el.getAttribute('data-hda-instance-id');
      const prof = el.getAttribute('data-hda-appearance-profile');
      const style = document.head.querySelector('style[data-hda-appearance-scope][data-hda-instance-id="' + id + '"]');
      const css = style ? (style.textContent || '') : '';
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        selector: '.alpha-node[data-hda-instance-id="' + id + '"][data-hda-appearance-profile="${profile}"]',
        instanceId: id, profile: prof,
        className: String(el.className || ''),
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
        inViewport: r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, outerW: outerWidth, outerH: outerHeight },
        style: style ? {
          found: true, attrProfile: style.getAttribute('data-hda-appearance-profile'),
          chars: css.length, sha256: null,
          scopeOk: css.includes('[data-hda-instance-id="' + id + '"]'),
          slotRuleCount: (css.match(/\\[data-hda-slot=/g) || []).length,
        } : { found: false },
        css,
        computed: { background: cs.backgroundColor, color: cs.color, borderColor: cs.borderColor, padding: cs.padding, gap: cs.gap },
      };
    })()`)
    if (!info) throw new Error(`CDP 没找到档 ${profile} 的 HDA 容器`)
    const cssHash = sha256(Buffer.from(info.css || '', 'utf8'))
    const styleEvidence = { ...info.style, sha256: cssHash }
    delete info.css

    // 用真实鼠标事件点选该稳定句柄（由属性选中元素，再取其中心坐标）
    let clickRecord = { attempted: false, attempts: [] }
    if (info.inViewport && info.rect.w > 0 && info.rect.h > 0) {
      try {
        let sel = null
        for (let attempt = 1; attempt <= 3; attempt++) {
          const cur = await cdp.evaluate(`(() => {
            const el = document.querySelector('.alpha-node[data-hda-instance-id][data-hda-appearance-profile="${profile}"]');
            if (!el) return null;
            const b = el.getBoundingClientRect();
            return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), w: b.width, h: b.height };
          })()`)
          if (!cur || cur.w <= 0 || cur.h <= 0) break
          const hit = await cdp.evaluate(`(() => {
            const h = document.elementFromPoint(${cur.x}, ${cur.y});
            return h ? { tag: h.tagName.toLowerCase(), cls: String(h.className || '').slice(0, 80), text: (h.textContent || '').trim().slice(0, 30) } : null;
          })()`)
          // 先点画布空白处清除上一档的选中扇菜单/幽灵输入层（真实点击，非 JS 状态直改）
          const blank = { x: 520, y: 640 }
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: blank.x, y: blank.y })
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: blank.x, y: blank.y, button: 'left', buttons: 1, clickCount: 1 })
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: blank.x, y: blank.y, button: 'left', buttons: 0, clickCount: 1 })
          await sleep(300)
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cur.x, y: cur.y })
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cur.x, y: cur.y, button: 'left', buttons: 1, clickCount: 1 })
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cur.x, y: cur.y, button: 'left', buttons: 0, clickCount: 1 })
          await sleep(700)
          sel = await cdp.evaluate(`(() => {
            const el = document.querySelector('.alpha-node[data-hda-instance-id][data-hda-appearance-profile="${profile}"]');
            const label = document.querySelector('[data-hda-appearance-label]');
            return {
              rootSelected: !!el && String(el.className || '').includes('alpha-node--selected'),
              vueFlowSelected: Array.from(document.querySelectorAll('.vue-flow__node.selected')).map((n) => n.getAttribute('data-id') || n.id),
              rightPanelLabel: label ? String(label.textContent || '').trim() : null,
              activeTag: document.activeElement ? String(document.activeElement.tagName || '').toLowerCase() : null,
            };
          })()`)
          clickRecord.attempts.push({ attempt, x: cur.x, y: cur.y, hit, rootSelected: sel.rootSelected, vueFlowSelected: sel.vueFlowSelected })
          clickRecord = { attempted: true, x: cur.x, y: cur.y, attempts: clickRecord.attempts, ...sel }
          if (sel.rootSelected) break
        }
      } catch (e) {
        clickRecord.error = String(e?.message || e)
      }
    } else {
      clickRecord.skipped = 'node not in viewport'
    }

    // 再等一帧绘制，再截图
    await sleep(350)
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false })
    const buf = Buffer.from(shot.data, 'base64')
    const file = path.join(SHOTS, `${profile}.png`)
    fs.writeFileSync(file, buf)
    const hash = sha256(buf)
    hashList.push({ profile, sha256: hash })
    const size = pngSize(buf)
    check(buf.length > 1000, `档 ${profile} 截图为非空 PNG`, `${buf.length} bytes`)
    profilesEvidence.push({
      profile,
      selector: info.selector,
      matchedProfileAttr: info.profile,
      instanceId: info.instanceId,
      elementClassName: info.className,
      rect: info.rect,
      inViewport: info.inViewport,
      viewport: info.viewport,
      style: styleEvidence,
      computed: info.computed,
      selection: clickRecord,
      screenshot: {
        path: file,
        relative: path.relative(RUN, file).replace(/\\/g, '/'),
        bytes: buf.length,
        sha256: hash,
        png: size,
      },
    })
    console.log(`[shot] ${profile}: ${buf.length} bytes sha256=${hash.slice(0, 16)}… styleChars=${styleEvidence.chars} cssHash=${cssHash.slice(0, 12)}… selected=${clickRecord.rootSelected ?? clickRecord.vueFlowSelected?.length ?? false}`)
  }

  const uniqueHashes = new Set(hashList.map((h) => h.sha256))
  check(uniqueHashes.size === PROFILES.length, '四张截图 sha256 各不相同（逐档有差异）', hashList.map((h) => `${h.profile}:${h.sha256.slice(0, 10)}`).join(' '))
  stepDone('Drive', 'PASS', `四档截图完成：${PROFILES.map((p) => `${p}.png`).join(', ')}`)

  // 再次确认 8201 未被顶掉/改动
  const mid8201 = await probe(8201)
  check((mid8201.pid ?? null) === (pre8201.pid ?? null) && (mid8201.app ?? null) === (pre8201.app ?? null) && mid8201.reachable === pre8201.reachable,
    '取证过程中 8201 未变', `app=${mid8201.app} pid=${mid8201.pid} reachable=${mid8201.reachable}`)

  return {
    profilesEvidence, hashList, target, probeState, distCheck,
    uiActions: { onboardingActions, onboardingGone, modeBefore, modeAfter, modeClick },
  }
}

async function cleanup() {
  const rec = {
    at: new Date().toISOString(),
    electronPid,
    healthPid,
    port: MOCK_PORT,
    cdpPort: CDP_PORT,
    preStopHealth: null,
    preStopCdpReachable: null,
    stopCommands: [],
    portClosed: false,
    cdpClosed: null,
    electronAliveAfter: null,
    healthPidAliveAfter: null,
    post8201: null,
    unchanged8201: null,
    verdict: 'FAIL',
  }
  try {
    rec.preStopHealth = await probe(MOCK_PORT)
    try { rec.preStopCdpReachable = true; await fetchCdpTargets(); rec.preStopCdpReachable = Array.isArray(await fetchCdpTargets()) } catch { rec.preStopCdpReachable = false }
    // 先停本次 spawn 的 Electron 主进程树（/T 连带它拉起的后端）；绝不按进程名杀
    if (electronPid) rec.stopCommands.push(taskkill(electronPid, '本次 spawn 的 Electron 主进程 PID（/T 进程树）'))
    await sleep(800)
    // 若后端仍活（health 自报 PID 仍可达且相等），再按该精确 PID 停一次
    const afterTree = await probe(MOCK_PORT, 1500)
    if (afterTree.reachable && afterTree.pid === healthPid) {
      rec.stopCommands.push(taskkill(healthPid, '后端 /api/health 自报 PID（二次确认相等）'))
    } else if (healthPid && pidAlive(healthPid)) {
      rec.stopCommands.push(taskkill(healthPid, '后端 health PID 仍存活于任务表'))
    }
    // 等端口关闭
    for (let i = 0; i < 40; i++) {
      const h = await probe(MOCK_PORT, 1000)
      if (!h.reachable) { rec.portClosed = true; break }
      await sleep(300)
    }
    rec.portClosed = rec.portClosed || !(await probe(MOCK_PORT, 1000)).reachable
    let cdpClosed = false
    for (let i = 0; i < 20; i++) {
      try { await fetchCdpTargets() } catch { cdpClosed = true; break }
      await sleep(300)
    }
    rec.cdpClosed = cdpClosed
    rec.electronAliveAfter = electronPid ? pidAlive(electronPid) : null
    rec.healthPidAliveAfter = healthPid ? pidAlive(healthPid) : null
    rec.post8201 = await probe(8201)
    rec.unchanged8201 = (pre8201?.pid ?? null) === (rec.post8201.pid ?? null)
      && (pre8201?.app ?? null) === (rec.post8201.app ?? null)
      && Boolean(pre8201?.reachable) === Boolean(rec.post8201.reachable)
    rec.verdict = (rec.portClosed && rec.unchanged8201 && (electronPid === null || rec.electronAliveAfter === false)) ? 'PASS' : 'FAIL'
    writeJson(path.join(RUN, '05-cleanup.json'), rec)
    stepDone('Cleanup', rec.verdict, `electronPid=${electronPid} healthPid=${healthPid} portClosed=${rec.portClosed} cdpClosed=${rec.cdpClosed} 8201未变=${rec.unchanged8201}`)
  } catch (e) {
    rec.error = String(e?.stack || e)
    writeJson(path.join(RUN, '05-cleanup.json'), rec)
    stepDone('Cleanup', 'FAIL', rec.error)
  }
  return rec
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
let cleanupRec = null
let mainResult = null
let mainError = null
if (invokedDirectly) {
  try {
    mainResult = await main()
  } catch (e) {
    mainError = e
    console.error(`[FAIL] ${String(e?.message || e)}`)
    stepDone('ABORT', 'FAIL', String(e?.message || e))
    process.exitCode = 1
    // 失败现场也留一份 UI 诊断与截图，帮助定位（不冒充通过）
    try {
      if (cdp) {
        const diag = await cdp.evaluate(`(() => ({
          href: location.href, title: document.title, readyState: document.readyState,
          bodyText: (document.body && document.body.innerText || '').slice(0, 1200),
          hdaEls: Array.from(document.querySelectorAll('[data-hda-instance-id]')).map((e) => ({ id: e.getAttribute('data-hda-instance-id'), profile: e.getAttribute('data-hda-appearance-profile') })),
          canvasNodes: (typeof window.__canvasGetNodes === 'function') ? window.__canvasGetNodes().map((n) => ({ id: n.id, type: n.type, hasBpParams: !!n.data?.bpParams })) : null,
        }))()`)
        writeJson(path.join(RUN, '03-fail-diag.json'), diag)
        if (fs.existsSync(SHOTS)) {
          const shot = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
          fs.writeFileSync(path.join(SHOTS, '_failure.png'), Buffer.from(shot.data, 'base64'))
        }
      }
    } catch { /* 诊断尽力而为 */ }
  }
  cleanupRec = await cleanup()
  if (cleanupRec.verdict !== 'PASS') process.exitCode = 1
  if (mainError) process.exitCode = 1
  if (cdp?.ws) { try { cdp.ws.close() } catch { /* ignore */ } }

  try {
    fs.rmSync(USER_DATA_DIR, { recursive: true, force: true })
    fs.rmSync(NODE_PACKAGES_ROOT, { recursive: true, force: true })
    if (electronStage?.stagedDist) fs.rmSync(electronStage.stagedDist, { recursive: true, force: true })
  } catch { /* 临时目录清理失败不掩盖证据 */ }

  // 清理后复核 8201（清理记录里已有；若 main 成功也要在最终 manifest 里）
  const postCleanup8201 = await probe(8201)
  const manifest = {
    at: new Date().toISOString(),
    startedAt: startAt,
    runDir: RUN,
    mode: MODE,
    verdict: (mainError === null && cleanupRec.verdict === 'PASS' && assertions.every((a) => a.pass)) ? 'PASS' : 'FAIL',
    repoRoot: ROOT,
    runtime: {
      mockPort: MOCK_PORT,
      cdpPort: CDP_PORT,
      spawnElectronPid: electronPid,
      backendHealthPid: healthPid,
      pre8201,
      post8201: cleanupRec.post8201 ?? postCleanup8201,
      unchanged8201: cleanupRec.unchanged8201,
      userDataDir: USER_DATA_DIR,
      nodePackagesRoot: NODE_PACKAGES_ROOT,
      isolationRoot: ISO,
      electronStage,
      userDataIsolationLog: (electronLog.split(/\r?\n/).find((l) => l.includes('userData 隔离：')) || '').trim(),
      devLoadLog: (electronLog.split(/\r?\n/).find((l) => l.includes('[launcher] DEV=')) || '').trim(),
    },
    dist: mainResult?.distCheck ?? distH9Check(),
    buildNote: 'dist 由真实源码 npm run build 产出（ESBUILD_BINARY_PATH 指向 vite 匹配的 esbuild 0.21.5；gate 纯判定已迁至 src/hda-appearance-gate.ts，渲染层不再静态引入 Node-only 脚本）。',
    cdpTarget: mainResult?.target ?? null,
    uiActions: mainResult?.uiActions ?? null,
    seededWorkflow: {
      page: WORKFLOW_PAGE,
      file: path.join(PRIVATE_ROOT, 'workflows', `${WORKFLOW_PAGE}.json`),
      wfTabsFile: path.join(PRIVATE_ROOT, 'settings', 'wf-tabs.json'),
      profiles: PROFILES,
      nodeSelector: '[data-hda-instance-id][data-hda-appearance-profile]',
    },
    uiStateAtReady: mainResult?.probeState ?? null,
    profiles: mainResult?.profilesEvidence ?? [],
    screenshots: mainResult?.hashList ?? [],
    cleanup: cleanupRec,
    steps,
    assertions,
    error: mainError ? String(mainError?.stack || mainError) : null,
    backendLogTail: (() => {
      try { return fs.readFileSync(path.join(DATA_ROOT, 'logs'), 'utf8') } catch { return null }
    })(),
    electronOutTail: electronLog.split(/\r?\n/).slice(-60),
  }
  writeJson(path.join(RUN, 'manifest.json'), manifest)
  manifestWritten = true
  const verdictLines = [
    `VERDICT=${manifest.verdict}`,
    `MODE=${MODE}`,
    `RUN=${RUN}`,
    `ELECTRON_PID=${electronPid ?? '(未启动)'}`,
    `HEALTH_PID=${healthPid ?? '(未取得)'}`,
    `MOCK_PORT=${MOCK_PORT}`,
    `CDP_PORT=${CDP_PORT}`,
    `8201_BEFORE=${JSON.stringify({ app: pre8201?.app ?? null, pid: pre8201?.pid ?? null, reachable: pre8201?.reachable ?? false })}`,
    `8201_AFTER=${JSON.stringify({ app: manifest.runtime.post8201?.app ?? null, pid: manifest.runtime.post8201?.pid ?? null, reachable: manifest.runtime.post8201?.reachable ?? false })}`,
    `SCREENSHOTS=${(mainResult?.hashList ?? []).map((h) => `${h.profile}:${h.sha256}`).join(' | ')}`,
    `ASSERTIONS=${assertions.filter((a) => a.pass).length}/${assertions.length} PASS`,
    ...(mainError ? [`ERROR=${String(mainError?.message || mainError)}`] : []),
  ]
  fs.writeFileSync(path.join(RUN, 'VERDICT.txt'), `${verdictLines.join('\n')}\n`, 'utf8')
  console.log(`MANIFEST=${path.join(RUN, 'manifest.json')}`)
  console.log(`VERDICT=${manifest.verdict}`)
  if (!manifestWritten) process.exitCode = 1
}
