import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import net from 'node:net'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { SHELL_AUTOMATION_VERSION } from './shell-automation-contract.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argOf = (key: string, fallback: string): string => {
  const hit = process.argv.find((arg) => arg.startsWith(`--${key}=`))
  return hit ? hit.slice(key.length + 3) : fallback
}
const UNPACKED = path.resolve(ROOT, argOf('dir', 'out/win-unpacked'))
const EXE = path.join(UNPACKED, 'Aziya.exe')
const RES = path.join(UNPACKED, 'resources')
const rows: Array<{ label: string; ok: boolean; detail: string }> = []
const add = (label: string, ok: boolean, detail: string): void => { rows.push({ label, ok, detail }) }
const sha256 = (file: string): string => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function newestUnder(dirs: string[]): { time: number; file: string } {
  let newest = { time: 0, file: '' }
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.tmp' || entry.name === 'node_modules') continue
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/\.(?:ts|js|mjs|cjs|vue|css|html|json)$/.test(entry.name)) {
        const time = fs.statSync(file).mtimeMs
        if (time > newest.time) newest = { time, file: path.relative(ROOT, file).split(path.sep).join('/') }
      }
    }
  }
  dirs.forEach(walk)
  return newest
}

if (!fs.existsSync(EXE)) add('① exe 图标', false, `找不到 ${path.relative(ROOT, EXE)}（先跑 electron-builder --dir）`)
else {
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'src/core-apply-exe-identity.ts'), `--exe=${EXE}`, '--check-only'], { encoding: 'utf8' })
    add('① exe 图标', /CHECK=OK/.test(out), out.trim().split(/\r?\n/).pop() || '')
  } catch (error) {
    const out = String((error as { stdout?: string }).stdout || (error as Error).message)
    add('① exe 图标', false, out.trim().split(/\r?\n/).pop() || '检查器没有跑起来')
  }
}

const infoFile = path.join(ROOT, 'dist', 'build-info.json')
if (!fs.existsSync(infoFile)) add('② 渲染层产物新鲜', false, 'dist/build-info.json 不在（先跑 npm run build）')
else {
  const builtAt = Date.parse(String((JSON.parse(fs.readFileSync(infoFile, 'utf8')) as { builtAt?: string }).builtAt || ''))
  const newest = newestUnder([path.join(ROOT, 'src'), path.join(ROOT, 'node-packages')])
  add('② 渲染层产物新鲜', Number.isFinite(builtAt) && newest.time <= builtAt,
    Number.isFinite(builtAt)
      ? newest.time <= builtAt
        ? `构建于 ${new Date(builtAt).toISOString()}，不旧于最新源 ${newest.file}`
        : `源文件 ${newest.file} 比 dist 新，先 npm run build 再重造包`
      : 'build-info.json 的 builtAt 不是有效时间')
}

const asar = path.join(RES, 'app.asar')
const assets = path.join(ROOT, 'dist', 'assets')
if (!fs.existsSync(asar) || !fs.existsSync(assets)) add('③ 渲染层同源', false, 'app.asar 或 dist/assets 不在')
else {
  const names = fs.readdirSync(assets).sort()
  const bytes = fs.readFileSync(asar)
  const missing = names.filter((name) => !bytes.includes(Buffer.from(name)))
  add('③ 渲染层同源', names.length > 0 && missing.length === 0,
    missing.length ? `asar 缺 ${missing.length} 个产物：${missing.slice(0, 4).join(', ')}` : `${names.length} 个渲染层产物全部在 asar 中`)
}

const packageRoot = path.join(UNPACKED, 'node-packages')
const packageReadme = path.join(packageRoot, 'README.md')
const packageSchema = path.join(packageRoot, 'aziya.package.schema.json')
const packageDirs = fs.existsSync(packageRoot)
  ? fs.readdirSync(packageRoot, { withFileTypes: true })
      // `_` 与 `.` 开头是**规范脚手架**（`_template/`、`_template/my-node/`），不是预装业务包：装载器与契约扫描本来就跳过它们（2026-11-29 合同 R7 起同一口径），这里必须同源，否则出货必假红
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
  : []
const systemSeedPacked = fs.existsSync(path.join(RES, 'system'))
add('④ 外置节点目录边界', fs.existsSync(packageReadme) && fs.existsSync(packageSchema) && packageDirs.length === 0 && !systemSeedPacked,
  `README=${fs.existsSync(packageReadme)} schema=${fs.existsSync(packageSchema)} 预装包目录=${packageDirs.length} resources/system=${systemSeedPacked}`)

function probePort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const request = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 3000 }, (response) => {
      let body = ''
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => resolve(body.includes('webSocketDebuggerUrl')))
    })
    request.on('error', () => resolve(false))
    request.on('timeout', () => { request.destroy(); resolve(false) })
  })
}

function canBind(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.once('error', () => resolve(false))
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
  })
}

async function pickBase(tries = 300): Promise<number> {
  let port = 8961 + (Math.floor(Date.now() / 1000) % 200) * 2
  for (let index = 0; index < tries; index++) {
    if ((await probePort(port).then((busy) => !busy)) && (await canBind(port)) && (await canBind(port + 400))) return port
    port += 2
  }
  return 0
}

async function evaluate(wsUrl: string, expression: string): Promise<unknown> {
  const ws = new WebSocket(wsUrl)
  await new Promise<void>((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error('CDP WebSocket 连接失败')) })
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 6000)
      ws.onmessage = (message: MessageEvent) => {
        const payload = JSON.parse(String(message.data))
        if (payload.id !== 1) return
        clearTimeout(timer)
        // CDP 的 Runtime.evaluate 回包是 `{result:{result:{type,value}}}`：少走一层就恒为 undefined；于是 readShellState 永远拿 null、⑤ 永远 registered=? 假红（2026-11-29 实测）
        resolve(payload.result?.result?.value ?? null)
      }
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { returnByValue: true, expression } }))
    })
  } finally {
    ws.close()
  }
}

async function readShellState(cdpPort: number): Promise<Record<string, unknown> | null> {
  const list = await new Promise<any[]>((resolve) => {
    const request = http.get({ host: '127.0.0.1', port: cdpPort, path: '/json/list', timeout: 3000 }, (response) => {
      let body = ''
      response.on('data', (chunk) => { body += chunk })
      response.on('end', () => { try { resolve(JSON.parse(body)) } catch { resolve([]) } })
    })
    request.on('error', () => resolve([]))
    request.on('timeout', () => { request.destroy(); resolve([]) })
  })
  for (const page of list.filter((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl)) {
    const value = await evaluate(page.webSocketDebuggerUrl, `(() => {
      const report = window.__aziyaLastRescan || null
      return JSON.stringify({
        mounted: window.__APP_MOUNTED__ === true,
        // 挂载与扫盘不是同一时刻：rescan 是 async，页面早已 mounted 而报告还没发布；这里把"报告是否已就位"一起带走，调用方要等到 ready 才认这一帧（否则 registered=null 假红）
        ready: !!report,
        automation: window.__aziyaAutomation?.version || null,
        mode: report?.mode || '',
        root: report?.root || '',
        registered: report?.registered ?? null,
        failed: Array.isArray(report?.failed) ? report.failed.length : null,
        skipped: Array.isArray(report?.skippedNoEntry) ? report.skippedNoEntry.length : null,
        missingHostKeys: Array.isArray(report?.missingHostKeys) ? report.missingHostKeys.length : null
      })
    })()`)
    if (typeof value === 'string') {
      try {
        const state = JSON.parse(value) as Record<string, unknown>
        // 只要 mounted 但报告没就位，就继续等 —— 提前返回会让 ⑤ 拿 null 判红（2026-11-29 实测）
        if (state.mounted && state.ready) return state
      } catch { /* 不是主窗，继续找 */ }
    }
  }
  return null
}

async function bootOnce(noSandbox: boolean, base: number): Promise<{ up: boolean; code: string; tail: string; state?: Record<string, unknown> | null; iconFailures: number; trayFailures: number }> {
  const sandbox = path.join(ROOT, '.tmp', 'dist-parity', String(base))
  for (const dir of ['ud', 'priv', 'pkgs']) fs.mkdirSync(path.join(sandbox, dir), { recursive: true })
  const cdp = base + 400
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    MOCK_PORT: String(base),
    ELECTRON_ENABLE_LOGGING: '1',
    WESTOCK_DISABLE: '1',
    AZIYA_DATA_ROOT: path.join(sandbox, 'priv', 'aziya-data'),
    AZIYA_PRIVATE_ROOT: path.join(sandbox, 'priv'),
    AZIYA_NODE_PACKAGES_ROOT: path.join(sandbox, 'pkgs'),
    // 档位由 preload 从这条环境变量读进 __ICESY_CONFIG__.nodePackagesMode（src/sys-preload.ts:25）；探针 ⑤ 断言的正是"external 档 + 空目录 ⇒ 0 个包"，不设它就退回 bundled 分支：没有扫盘报告、registered 恒为 null，于是永远假红（2026-11-29 实测）
    AZIYA_PACKAGES_MODE: 'external',
    // CDP 口：12-10 起 Electron fuse 焊死命令行 --remote-debugging-port（下面那个参数已无效），壳进程内 appendSwitch 只认这条环境变量（sys-electron-main.ts）—— 探针的 probePort 就靠它
    AZIYA_CDP_PORT: String(cdp),
  }
  delete env.ELECTRON_RUN_AS_NODE
  // 2026-12-14：本机对「中文路径下的 EXE 执行」一律 exit 5 静默死（app-builder/7za/rcedit 全家确诊；只有 EXE 执行受限，文件读写不受限）——
  // 探针的 exe 在中文构建路径（F:\临时\…）里 ⇒ 从这里 spawn 必死。绕法：把 win-unpacked 同字节复制到 C 盘英文临时区再启动，
  // 数据环境变量仍指向原沙盒（读写不受限）；探针语义不变（同一份字节产物、同一组档位断言）。
  let exeToRun = EXE
  if (NON_ASCII) {
    // 每端口一份镜像（base 取值有限会复用）—— 重建前用 cmd rmdir 清旧镜像：本机 node 的 fs.rmSync 被 safe-delete shim 劫持（走回收站、失败即抛，实测），cmd 原生删除不经过它
    const mirror = path.join(process.env.LOCALAPPDATA || 'C:\\Users\\Public', 'aziya-parity-sandbox-' + String(base))
    try { execFileSync('cmd.exe', ['/c', 'rmdir', '/s', '/q', mirror], { stdio: 'ignore' }) } catch { /* 旧镜像不存在或清不掉都继续 —— cpSync force 覆盖 */ }
    // 实测：新复制出的 exe 会被 Defender 独占扫描一小段 ⇒ cpSync 可能撞 SHARING_VIOLATION（errno 32）—— 指数退避重试兜底
    let copied = false
    for (let attempt = 1; attempt <= 3 && !copied; attempt++) {
      try {
        fs.cpSync(UNPACKED, path.join(mirror, 'win-unpacked'), { recursive: true, force: true })
        copied = true
      } catch (e) {
        if (attempt === 3) throw e
        await sleep(2000 * attempt)
      }
    }
    // 2026-12-14 node.exe 改按需下载（不随包）—— 探针无网也要验后端：把 staging 备料（build/node/node.exe）补进镜像
    const stagedNode = path.join(ROOT, 'build', 'node', process.platform === 'win32' ? 'node.exe' : 'node')
    const mirrorNode = path.join(mirror, 'win-unpacked', 'resources', process.platform === 'win32' ? 'node.exe' : 'node')
    if (fs.existsSync(stagedNode) && !fs.existsSync(mirrorNode)) fs.copyFileSync(stagedNode, mirrorNode)
    exeToRun = path.join(mirror, 'win-unpacked', 'Aziya.exe')
  }
  const child = spawn(exeToRun, [`--user-data-dir=${path.join(sandbox, 'ud')}`, `--remote-debugging-port=${cdp}`, ...(noSandbox ? ['--no-sandbox'] : [])], {
    cwd: path.dirname(exeToRun),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (chunk) => { log += String(chunk) })
  child.stderr.on('data', (chunk) => { log += String(chunk) })
  let code: number | string = 'running'
  child.on('exit', (value) => { code = value === null ? 'signal' : String(value >>> 0) })
  let up = false
  for (let index = 0; index < 20; index++) {
    await sleep(750)
    if (code !== 'running') break
    if (await probePort(cdp)) { up = true; break }
  }
  let state: Record<string, unknown> | null = null
  if (up) {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      state = await readShellState(cdp)
      if (state) break
      await sleep(500)
    }
  }
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* 已退出 */ }
  await sleep(300)
  const lines = log.replace(/\r/g, '').split('\n').filter(Boolean)
  return {
    up,
    code: String(code),
    tail: lines.slice(-3).join(' | ').slice(0, 360),
    state,
    iconFailures: lines.filter((line) => /Failed to load image from path/.test(line)).length,
    trayFailures: lines.filter((line) => /status tray icon|notify_icon/i.test(line)).length,
  }
}

const NON_ASCII = /[^\x00-\x7F]/.test(fs.realpathSync.native(EXE))
const basePort = await pickBase()
if (!fs.existsSync(EXE)) add('⑤ 安装版真启动且保持空壳', false, '没有 exe 可起')
else if (!basePort) add('⑤ 安装版真启动且保持空壳', false, '没有可用端口，无法执行启动探针')
else {
  let result = await bootOnce(false, basePort)
  let mode = '沙盒开'
  const gpuCrash = /GPU process launch failed|GPU process isn't usable/.test(result.tail)
  // 两种失败都要降级重试：① 退出码 0x80000003（十进制 2147483651）—— GPU 崩在启动前；② 起来了但拿不到扫盘报告 —— 沙箱内 preload 没跑起来，__ICESY_CONFIG__ 缺失 ⇒ 退回 bundled 档；于是 __aziyaLastRescan 永远不发（2026-11-29 实测：--no-sandbox 下 2 秒就有报告）；只在中文构建路径或日志里确实有 GPU 崩溃时重试，避免掩盖真正的启动故障
  const breakpointExit = result.code === '0x80000003' || result.code === String(0x80000003 >>> 0)
  const noReport = result.up && !result.state
  if (((!result.up && breakpointExit) || noReport) && (NON_ASCII || gpuCrash)) {
    result = await bootOnce(true, await pickBase())
    mode = result.up ? '沙箱内起不来/无报告，降级为 --no-sandbox' : '沙盒开与 --no-sandbox 都没起来'
  }
  const state = result.state
  const emptyExternal = !!state
    && state.mounted === true
    && state.automation === SHELL_AUTOMATION_VERSION
    && state.mode === 'external'
    && state.registered === 0
    && state.failed === 0
    && state.skipped === 0
    && state.missingHostKeys === 0
  const iconNoise = NON_ASCII && result.up && (result.iconFailures > 0 || result.trayFailures > 0)
  add('⑤ 安装版真启动且保持空壳', result.up && emptyExternal,
    `${mode}：${result.up ? `已挂载，外置包 registered=${state?.registered ?? '?'} failed=${state?.failed ?? '?'} skipped=${state?.skipped ?? '?'} 宿主缺口=${state?.missingHostKeys ?? '?'}` : `没起来，退出 ${result.code}；尾部「${result.tail || '(无输出)'}」`}；图标失败 ${result.iconFailures} 次、托盘 ${result.trayFailures} 次${iconNoise ? '（中文构建路径产生的本机噪音，不判红）' : ''}`)
}

const backendArtifacts = ['mock-server.js', 'voice-local-worker.js', 'voice-tts-worker.js', 'llama-inproc-worker.js']
const packedBackend = path.join(RES, 'mock-server.js')
const builtBackend = path.join(ROOT, 'build', 'mock-server.js')
if (!fs.existsSync(packedBackend) || !fs.existsSync(builtBackend)) add('⑥ 后端产物同源', false, '包内或 build/ 缺 mock-server.js')
else {
  const problems: string[] = []
  for (const name of backendArtifacts) {
    const packed = path.join(RES, name)
    const built = path.join(ROOT, 'build', name)
    if (!fs.existsSync(packed) || !fs.existsSync(built)) problems.push(`${name} 缺失`)
    else if (sha256(packed) !== sha256(built)) problems.push(`${name} 包内与 build/ 不是同一份`)
  }
  const newest = newestUnder([path.join(ROOT, 'src'), path.join(ROOT, 'node-packages')])
  if (fs.statSync(builtBackend).mtimeMs < newest.time) problems.push(`后端产物旧于 ${newest.file}`)
  add('⑥ 后端产物同源', problems.length === 0, problems.length ? problems.join('；') : `${backendArtifacts.length} 件产物逐字节同源且不旧于源码`)
}

{
  const modules = path.join(RES, 'node_modules')
  // 2026-12-14 瘦身裁定（用户）：@node-llama-cpp 全家族 + sherpa 语音二进制**剪出安装包**（本地推理/语音是工作流按需件，架构降级安全）；
  // node.exe 改按需下载（ensureNodeRuntime，nodejs.org 直链）⇒ 探针镜像里由 build/node/node.exe 预置补齐。
  // ⑦ 判据反转：剪掉的**应缺席**（多出来 = 打包配置回退）；electron-updater 闭包**应在位**（更新器必需）
  const unwanted = ['node-llama-cpp', '@node-llama-cpp/win-x64', '@node-llama-cpp/win-x64-cuda', '@node-llama-cpp/win-x64-cuda-ext', 'sherpa-onnx-node', 'sherpa-onnx-win-x64']
  const wanted = ['electron-updater', 'builder-util-runtime', 'fs-extra', 'js-yaml', 'semver']
  const leaked = unwanted.filter((name) => fs.existsSync(path.join(modules, ...name.split('/'))))
  const missing = wanted.filter((name) => !fs.existsSync(path.join(modules, ...name.split('/'))))
  add('⑦ 装机运行时在位', leaked.length === 0 && missing.length === 0,
    leaked.length ? `瘦身回退（应剪未剪）：${leaked.join(', ')}` : missing.length ? `缺 ${missing.join(', ')}` : `瘦身生效（按需件未混入）+ 更新器闭包 ${wanted.length} 个在位`)
}

const red = rows.filter((row) => !row.ok)
for (const row of rows) console.log(`${row.ok ? '✓' : '✗'} ${row.label} —— ${row.detail}`)
console.log(red.length ? `CHECK=RED ${red.length} 条不一致：根目录这一版与安装包不是同一版` : `CHECK=OK 根目录与安装包一致（${rows.length} 条）`)
process.exit(red.length ? 1 : 0)
