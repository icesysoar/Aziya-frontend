/**
 * run-readiness.ts — 工作流「依赖预检」（ready / blockedBy）
 * ============================================================================
 * 病：`capabilities()` 里的 `runnable` 只回答「后端有没有这套执行器」。
 * 有执行器 ≠ 材料齐备 —— 缺 ComfyUI / 缺模型 / 归档目录不可写时它照样绿，
 * 客户点「运行」才发现跑不了。这是最伤信任的一类错（2026-11-05 审计）。
 *
 * 口径（两件事分开说，`runnable` 语义**不动**，既有断言继续绿）：
 *   · `runnable` = 有没有执行器（原义）；
 *   · `ready`    = runnable 且本文件判定的依赖全部满足；
 *   · `blockedBy` = 人话原因数组：缺什么 + 去哪配 + 试过哪些路径。
 *
 * 依赖声明只覆盖本轮点名的两条事实：comp 合成链的媒体目录/输入图，
 * 以及 chat / krea2 那条 ComfyUI / LLM 通道。**ComfyUI 对 comp 是可选/可降级**：
 * `comfyui-nodes/load-image` 只把它当第二读取通道，comp/* 全是纯 TS 算子 + 本地落盘，
 * 缺 ComfyUI 不影响出图，因此不登记进 COMfy_REQUIRED。
 *
 * 零抛出：探测异常一律折成人话原因（与本仓 videoio / comfy-models 同口径）。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { execFileSync } from 'node:child_process'
import { defaultComfyRoot, resolveComfyRoot, type ComfyRootResolution } from '../../comfy/core/comfy-models.ts'
import { readDirsDoc, resolveVideoInputDir } from '../../media/core/media-videoio.ts'
import { MEDIA_ROOT, PRIVATE_ROOT, settingsFile } from '../../../src/core-runtime-data.ts'
import { BRIDGE_ROOT, loadConfig } from '../../bridge/core/bridge-store.ts'
import { findBrainCredentials } from '../../agent/core/agent-brain-node.ts'
// verify-browser 包已移除 —— 浏览器可执行件探查桩
//
// ⚠️ 形状照原文（2026-11-23）：原文 findBrowserExecutable 返回 **string**（找不到就**抛**，
//   调用方 browserState 用 try/catch 接）。桩成 `string | null` 且恒 null ⇒
//   「浏览器不可用」这条判据恒为「有浏览器」读不出真相，且 tsc 报 TS2322（detail 要 string）。
const findBrowserExecutable = (): string => {
  const envPath = String(process.env.AZIYA_BROWSER_PATH || '').trim()
  if (envPath) {
    if (!fs.existsSync(envPath)) {
      throw new Error(`AZIYA_BROWSER_PATH 指向的可执行文件不存在：${envPath} —— 请修正或撤销该环境变量（拒绝悄悄改用别的浏览器冒充配置）`)
    }
    return envPath
  }
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const lf = process.env['LOCALAPPDATA'] || pathMod.join(pf, 'fallback')
  const candidates: string[] = [
    pathMod.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    pathMod.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    pathMod.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pathMod.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    pathMod.join(lf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ]
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c
  }
  throw new Error('找不到可用的浏览器可执行文件 —— 请设 AZIYA_BROWSER_PATH 指向 Edge/Chrome（真机探针拒绝在无浏览器环境装测过）')
}

// comfyui-nodes 包已移除 —— 媒体文件定位桩
//
// ⚠️ 形状照原文（2026-11-23）：原文 mediaFileOf 返回 **string**（没填就是空串），
//   两个键 image / file 都认（合并前后两种键并存）。桩成 `string | null` 且恒 null ⇒
//   读图节点的「文件在不在」判据恒为「没选文件」，那类缺口永远不会报出来。
const mediaFileOf = (wv: Record<string, unknown> | undefined | null): string => {
  const bag = wv || {}
  // 空串**算「没填」**而不是「填了一个空值」（两个键并存时按 `image ?? file` 判会交回那个空串）。
  const pick = (v: unknown): string => {
    const s = typeof v === 'string' ? v : String(v ?? '')
    return s.trim()
  }
  return pick(bag.image) || pick(bag.file)
}
type Env = Record<string, string | undefined>
type AnyNode = Record<string, unknown>

/** 读图节点（comp 链的入口，也是 chat / krea2 的入口） */
const MEDIA_READ_TYPES = new Set(['comfyui-nodes/load-image'])
/** 落盘节点：comp 的输出写回媒体归档目录（真相源），ComfyUI input 那份只是尽力副本 */
const MEDIA_WRITE_TYPES = new Set(['comp/output'])
/** comfyui-nodes 里这两颗是本地件，不把 ComfyUI 安装根算成依赖 */
const COMFY_LOCAL_NODES = new Set(['comfyui-nodes/load-image', 'comfyui-nodes/te-text-display'])
/** krea2r 里走 LLM / 纯文本的那几颗不提交 ComfyUI 图（chat 的唯一链路） */
const KREA2_LOCAL_TYPES = new Set([
  'krea2r/QwenTE_ModelLoader',
  'krea2r/QwenTE_SkillLoader',
  'krea2r/QwenTE_ImageInfer',
  'krea2r/TE_prompt_text',
  'krea2r/TE_text_display',
])
/** 真正要 ComfyUI 安装根（模型库/提交器）的节点类型 */
function needsComfy(type: string): boolean {
  if (COMFY_LOCAL_NODES.has(type)) return false
  if (type.startsWith('comfyui-nodes/')) return true
  if (type.startsWith('krea2r/')) return !KREA2_LOCAL_TYPES.has(type)
  return false
}
/**
 * 要 LLM 供应商/Key 的节点类型（chat 的 QwenTE 推理走 /api/agent/llm，不走 ComfyUI）。
 * 只登记「缺 LLM 就硬失败」的节点：kb.absorb / kb.compile 缺模型会落规则精炼（诚实降级），
 * nv.* 缺模型会回落到结构段，两者不算依赖缺失（否则会把本来能跑的图误判成红）。
 */
const LLM_TYPES = new Set([
  'krea2r/QwenTE_ImageInfer',
  'LLM调用',
  'prompt-enhancer/enhancer',
  'prompt-enhancer/qwen-infer',
  'qwen21/prompt-enhance',
])
/** 平台接入节点：收/发都要先有 bridge 配置与凭据 */
const BRIDGE_TYPES = new Set(['bridge.receive', 'bridge.send'])
/** WQ 因子研究节点：真实通道要 BRAIN 凭据 + 本地 Python（缺则只能降级 mock） */
const WQ_PREFIX = 'wq/'
/** 炒股看板节点：真实行情/账户通道要妙想 MX 凭据 */
const STOCK_PREFIX = 'st.'
/** 引用媒体资产的 3D 节点（资产落在 <媒体根>/geo3d/ 下） */
const ASSET_TYPES = new Set(['geo/import-gltf', 'geo/import-bridge'])

function nodeType(n: AnyNode): string {
  const d = n?.data as { nodeType?: unknown } | undefined
  return String(d?.nodeType ?? n?.type ?? '')
}
function nodeId(n: AnyNode): string {
  return String(n?.id ?? '')
}
function widgetValues(n: AnyNode): Record<string, unknown> {
  const wv = (n?.data as { widgetValues?: unknown } | undefined)?.widgetValues
  return wv && typeof wv === 'object' && !Array.isArray(wv) ? (wv as Record<string, unknown>) : {}
}
/** 扁平化页面节点（容器子图里的节点同样要体检，否则依赖被藏起来） */
function flatten(nodes: unknown[], out: AnyNode[] = []): AnyNode[] {
  for (const raw of nodes) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const n = raw as AnyNode
    out.push(n)
    const sub = (n?.data as { subgraph?: { nodes?: unknown } } | undefined)?.subgraph
    if (sub && Array.isArray(sub.nodes)) flatten(sub.nodes, out)
  }
  return out
}

function privateRootFor(env: Env): string {
  const override = String(env.AZIYA_PRIVATE_ROOT || '').trim()
  return override ? pathMod.resolve(override) : PRIVATE_ROOT
}

/** 读 comfy-settings.json 的 installDir（与 comp-media-node / videoio 同一口径，不 import server.ts） */
function readComfyInstallDir(env: Env): string {
  try {
    const v = JSON.parse(fs.readFileSync(settingsFile(privateRootFor(env), 'comfy-settings.json'), 'utf-8')) as Record<string, unknown>
    return String(v?.installDir || '')
  } catch {
    return ''
  }
}

/** 最近的可写探测落点：不存在的目录在它的上级探（不替用户建目录，探测完即删） */
function nearestExistingDir(p: string): string | null {
  let cur = p
  for (;;) {
    try {
      if (fs.statSync(cur).isDirectory()) return cur
    } catch { /* 不存在/不可读 = 继续往上 */ }
    const parent = pathMod.dirname(cur)
    if (parent === cur) return null
    cur = parent
  }
}

export interface WriteProbe {
  ok: boolean
  /** 探测真正动过的路径（报错时原样列出，别只说"不可写"） */
  tried: string[]
  reason?: string
}

/**
 * 归档目录可写性：真写一个探针文件再删掉（Windows 下 access(W_OK) 对目录不可靠）。
 * 目录不存在时探其最近存在的上级 —— saveInputDoc 会 mkdir -p，能建就算可写。
 */
export function probeWritableDir(dir: string): WriteProbe {
  const target = pathMod.resolve(dir)
  let stat: fs.Stats | null = null
  try {
    stat = fs.statSync(target)
  } catch {
    stat = null
  }
  if (stat && !stat.isDirectory()) {
    return { ok: false, tried: [target], reason: '该路径上是一个文件，不是目录' }
  }
  const probeRoot = stat ? target : nearestExistingDir(target)
  if (!probeRoot) {
    return { ok: false, tried: [target], reason: '该目录不存在，且上级路径也不存在（盘符或上级目录不可达，无法自动创建）' }
  }
  const probe = pathMod.join(probeRoot, `.aziya-ready-probe-${process.pid}-${Date.now()}`)
  const tried = stat ? [target, probe] : [target, `${probeRoot}（上级探测）`, probe]
  try {
    fs.writeFileSync(probe, '')
    fs.unlinkSync(probe)
    return { ok: true, tried }
  } catch (e) {
    return { ok: false, tried, reason: (e as Error)?.message || String(e) }
  }
}

function comfyBlockedReason(env: Env, res: ComfyRootResolution): string {
  const envDir = String(env.COMFY_INSTALL_DIR || '').trim()
  const settingsDir = readComfyInstallDir(env)
  const def = defaultComfyRoot(env)
  const source = res.source === 'env' ? 'COMFY_INSTALL_DIR' : res.source === 'settings' ? '设置 installDir' : 'Desktop 默认'
  return (
    `未配置 ComfyUI：${res.root} 不存在（来源 ${source}）` +
    `—— 在 设置 → 本地 → ComfyUI 安装目录 配置，或设 COMFY_INSTALL_DIR。` +
    `试过: COMFY_INSTALL_DIR=${envDir || '未设'} ; 设置 installDir=${settingsDir || '未设'} ; 默认根=${def}`
  )
}

interface LlmState {
  ok: boolean
  file: string
  detail: string
}

function llmState(env: Env): LlmState {
  const file = settingsFile(privateRootFor(env), 'providers.json')
  if (String(env.LLM_API_KEY || '').trim()) return { ok: true, file, detail: 'LLM_API_KEY 环境变量已设' }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    if (!raw || typeof raw !== 'object') throw new Error('不是对象')
    let providers = 0
    let usable = 0
    for (const [id, v] of Object.entries(raw)) {
      if (id === '_deleted' || !v || typeof v !== 'object') continue
      providers++
      const p = v as Record<string, unknown>
      // api_key 盘上是信封字符串；非空即"用户填过"。Ollama 一类 auth_type=optional 无需 Key。
      if (String(p.api_key || '').trim() || p.auth_type === 'optional' || p.type === 'llamacpp') usable++
    }
    if (usable > 0) return { ok: true, file, detail: `${usable} 个供应商可用` }
    return { ok: false, file, detail: providers ? `${providers} 个供应商都没有可用 api_key` : '文件里没有任何供应商' }
  } catch {
    return { ok: false, file, detail: '文件不存在或不是合法 JSON' }
  }
}

/** providers.json 里的供应商条目（只为解析「本地端点」用，不改 llmState 的判定语义） */
function providerEntries(env: Env): Array<Record<string, unknown> & { id: string }> {
  const file = settingsFile(privateRootFor(env), 'providers.json')
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, unknown>
    if (!raw || typeof raw !== 'object') return []
    return Object.entries(raw)
      .filter(([id, v]) => id !== '_deleted' && v && typeof v === 'object')
      .map(([id, v]) => ({ id, ...(v as Record<string, unknown>) }))
  } catch {
    return []
  }
}

/** base_url → {host, port}；空串/非法值按默认端口处理（探测失败也只记「不可用」） */
function parseLocalEndpoint(raw: string, fallbackPort: number): { host: string; port: number } {
  const s = String(raw || '').trim()
  if (!s) return { host: '127.0.0.1', port: fallbackPort }
  try {
    const u = new URL(s.includes('://') ? s : `http://${s}`)
    return { host: u.hostname || '127.0.0.1', port: Number(u.port) || fallbackPort }
  } catch {
    return { host: '127.0.0.1', port: fallbackPort }
  }
}

interface LocalLlmEndpoint {
  kind: 'ollama' | 'llamacpp'
  host: string
  port: number
  /** 把这条依赖带出来的节点 id（人话原因里点名，别让人猜是哪颗节点） */
  ids: string[]
}

/** 从「要 LLM 的节点」的 provider 值解析出本地端点（ollama 11434 / llamacpp 8081） */
function localLlmEndpoints(nodes: AnyNode[], env: Env): LocalLlmEndpoint[] {
  const entries = providerEntries(env)
  const byId = new Map(entries.map((e) => [e.id, e]))
  const out: LocalLlmEndpoint[] = []
  const merge = (kind: 'ollama' | 'llamacpp', ep: { host: string; port: number }, id: string): void => {
    const hit = out.find((x) => x.kind === kind && x.host === ep.host && x.port === ep.port)
    if (hit) {
      if (id && !hit.ids.includes(id)) hit.ids.push(id)
      return
    }
    out.push({ kind, host: ep.host, port: ep.port, ids: id ? [id] : [] })
  }
  for (const n of nodes) {
    const provider = String(widgetValues(n).provider || '').trim()
    if (provider === 'ollama') {
      merge('ollama', { host: '127.0.0.1', port: 11434 }, nodeId(n))
      continue
    }
    const e = byId.get(provider)
    if (!e) continue
    const type = String(e.type || '').toLowerCase()
    const api = String(e.api || '').toLowerCase()
    const base = String(e.base_url || '')
    if (type === 'llamacpp' || api === 'llamacpp' || /:8081(\/|$)/.test(base)) {
      merge('llamacpp', parseLocalEndpoint(base, 8081), nodeId(n))
    } else if (type === 'ollama' || api === 'ollama' || /:11434(\/|$)/.test(base)) {
      merge('ollama', parseLocalEndpoint(base, 11434), nodeId(n))
    }
  }
  return out
}

const endpointProbeCache = new Map<string, { at: number; ok: boolean }>()

/**
 * 同步 TCP 可达性探测（廉价、有界）：短超时 + 结果缓存 5s。
 * 为什么同步：capabilities() 是同步出口，改异步会牵动既有调用方（本片只允许加法）。
 * 为什么起子进程：Node 没有同步 connect API；这里只连 localhost 一小下，超时 600ms。
 * 任何异常（含沙箱 EPERM）都折成 false，绝不抛出。
 */
export function probeTcpEndpoint(host: string, port: number, timeoutMs = 600): boolean {
  const key = `${host}:${port}`
  const now = Date.now()
  const cached = endpointProbeCache.get(key)
  if (cached && now - cached.at < 5000) return cached.ok
  const script =
    `const net=require('net');const s=net.connect({host:${JSON.stringify(host)},port:${Number(port)}});` +
    `const t=setTimeout(()=>{s.destroy();process.exit(1)},${Math.max(100, timeoutMs)});` +
    `s.on('connect',()=>{clearTimeout(t);s.destroy();process.exit(0)});` +
    `s.on('error',()=>{clearTimeout(t);process.exit(1)});`
  let ok = false
  try {
    execFileSync(process.execPath, ['-e', script], {
      timeout: Math.max(100, timeoutMs) + 800,
      stdio: 'ignore',
      windowsHide: true,
      // Electron 作为宿主时，借同一个可执行文件跑纯 Node 脚本（与 dist-parity 同口径）
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    ok = true
  } catch {
    ok = false
  }
  endpointProbeCache.set(key, { at: Date.now(), ok })
  return ok
}

function localEndpointReason(ep: LocalLlmEndpoint): string {
  const url = `http://${ep.host}:${ep.port}`
  const ids = ep.ids.length ? `节点 ${ep.ids.join(' / ')}` : '节点未点名'
  if (ep.kind === 'ollama') {
    return (
      `Ollama 端点不可达：${url}（${ids} 指定 provider=ollama）` +
      `—— 先启动 Ollama（ollama serve），或在 设置 → 模型服务 把该供应商地址改成能连的端点`
    )
  }
  return (
    `llama.cpp 端点不可达：${url}（${ids} 指向的供应商类型=llamacpp）` +
    `—— 内置引擎由 node-llama-cpp 在 8787 后端进程内提供：确认后端已启动且该依赖已装好（npx node-llama-cpp download --cuda），或在 设置 → 模型服务 改地址`
  )
}

interface SimpleState {
  ok: boolean
  detail: string
}

/** 平台接入：config.json 里该平台必须 enabled 且至少填了一项凭据 */
function bridgeState(platform: string): SimpleState {
  const p = platform || ''
  let cfg: Record<string, { enabled?: unknown; credentials?: unknown }>
  try {
    cfg = loadConfig() as unknown as Record<string, { enabled?: unknown; credentials?: unknown }>
  } catch (e) {
    return { ok: false, detail: `读 ${pathMod.join(BRIDGE_ROOT, 'config.json')} 失败：${(e as Error)?.message || String(e)}` }
  }
  const okPlatform = (id: string): boolean => {
    const c = cfg[id]
    const creds = c?.credentials && typeof c.credentials === 'object' ? (c.credentials as Record<string, unknown>) : {}
    return c?.enabled === true && Object.values(creds).some((v) => String(v ?? '').trim())
  }
  if (!p) {
    const hit = Object.keys(cfg).find(okPlatform)
    return hit
      ? { ok: true, detail: `平台接入已启用：${hit}` }
      : { ok: false, detail: `${pathMod.join(BRIDGE_ROOT, 'config.json')} 里没有任何 enabled 且有凭据的平台` }
  }
  const label = p === 'wechat' ? '微信' : p
  return okPlatform(p)
    ? { ok: true, detail: `${label} 平台接入已启用` }
    : {
        ok: false,
        detail:
          `${label} bridge 未配置：${pathMod.join(BRIDGE_ROOT, 'config.json')} 不存在，` +
          `或 ${p}.enabled=false / 凭据为空`,
      }
}

/** WQ BRAIN 凭据：WQ_USERNAME/WQ_PASSWORD 或 <隐私根>/wq-brain/credentials.json */
function wqCredsState(env: Env): SimpleState {
  const c = findBrainCredentials(env as NodeJS.ProcessEnv)
  if (c.email && c.password) return { ok: true, detail: 'WQ_USERNAME/WQ_PASSWORD 或凭据文件已配置' }
  return {
    ok: false,
    detail: `未找到 WQ 凭据：${pathMod.join(privateRootFor(env), 'wq-brain', 'credentials.json')} 不存在或缺少 email/password`,
  }
}

/** PATH / 绝对路径 / WorkBuddy venv 里找解释器（只做文件存在性判断，不实跑 import） */
function commandOnPath(cmd: string, env: Env): string | null {
  const raw = cmd.trim().replace(/^"|"$/g, '')
  if (!raw) return null
  if (pathMod.isAbsolute(raw)) {
    try { return fs.existsSync(raw) ? raw : null } catch { return null }
  }
  const pathVar = String(env.PATH || env.Path || process.env.PATH || '')
  const exts = String(env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
  for (const dir of pathVar.split(';').filter(Boolean)) {
    for (const ext of ['', ...exts]) {
      if (ext && raw.toLowerCase().endsWith(ext.toLowerCase())) continue
      const p = pathMod.join(dir, raw + ext)
      if (fs.existsSync(p)) return p
    }
  }
  return null
}

/** WQ 子进程需要的本地 Python（brain_client.py 依赖 requests；这里只判解释器存在，不实跑） */
function pythonState(env: Env): SimpleState {
  const home = String(env.HOME || env.USERPROFILE || '').trim()
  const win = process.platform === 'win32'
  const cands = [
    String(env.WQ_BRAIN_PY || '').trim(),
    win ? 'py' : 'python3',
    win ? 'python' : 'python',
    win ? 'python3' : 'python3',
    home
      ? pathMod.join(home, '.workbuddy', 'binaries', 'python', 'envs', 'default', win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python')
      : '',
  ].filter(Boolean)
  for (const c of cands) {
    const hit = commandOnPath(c, env)
    if (hit) return { ok: true, detail: hit }
  }
  return {
    ok: false,
    detail: '未找到 python / py 解释器（试过 WQ_BRAIN_PY、py、python、python3、WorkBuddy venv）',
  }
}

/** 妙想 MX 凭据：env MX_APIKEY / MX_API_KEY，或 <隐私根>/mx-brain/credentials.json 的 apikey */
function mxCredsState(env: Env): SimpleState {
  if (String(env.MX_APIKEY || env.MX_API_KEY || '').trim()) return { ok: true, detail: 'MX_APIKEY 环境变量已设' }
  const file = pathMod.join(privateRootFor(env), 'mx-brain', 'credentials.json')
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, '')) as Record<string, unknown>
    const apikey = String(doc.apikey || doc.mx_apikey || '').trim()
    if (apikey) return { ok: true, detail: '妙想凭据文件已配置 apikey' }
    return { ok: false, detail: `${file} 里没有 apikey` }
  } catch {
    return { ok: false, detail: `${file} 不存在或不是合法 JSON` }
  }
}

/** 浏览器 CDP：只判本机有没有可用的 Edge/Chrome（发现逻辑复用 verify-browser 的唯一实现） */
function browserState(): SimpleState {
  try {
    return { ok: true, detail: findBrowserExecutable() }
  } catch (e) {
    return { ok: false, detail: (e as Error)?.message || String(e) }
  }
}

export interface WorkflowReadinessOptions {
  env?: Env
  /** `runnable` 为 false 时由调用方传进来，blockedBy 里也要说清为什么跑不了 */
  missingExecutors?: string[]
  /** 测试注入：跳过真实探测 */
  mediaDir?: string
  comfyRoot?: ComfyRootResolution
  llm?: LlmState
  /** 测试注入：LLM 本地端点探测（默认 probeTcpEndpoint） */
  llmEndpoint?: (host: string, port: number) => boolean
  /** 测试注入：平台接入 / WQ 凭据 / WQ Python / 妙想凭据 / 浏览器 */
  bridge?: SimpleState
  wqCreds?: SimpleState
  wqPython?: SimpleState
  mxCreds?: SimpleState
  browser?: SimpleState
  /** 测试注入：3D 资产根（默认真实媒体根） */
  mediaRoot?: string
}

/**
 * 页面依赖预检。`ready` 只回答「依赖齐不齐」——调用方仍须与 `runnable` 取与，
 * 这样 `runnable` 的原语义一个字都没改。
 */
export function workflowReadiness(nodes: unknown[], opts: WorkflowReadinessOptions = {}): { ready: boolean; blockedBy: string[] } {
  const env = opts.env || process.env
  const flat = flatten(Array.isArray(nodes) ? nodes : [])
  const blockedBy: string[] = []
  const seen = new Set<string>()
  const push = (reason: string): void => {
    if (seen.has(reason)) return
    seen.add(reason)
    blockedBy.push(reason)
  }

  if (opts.missingExecutors?.length) {
    push(`缺执行器：${opts.missingExecutors.join(' / ')}（后端没有对应 executor，点运行只会报未实现）`)
  }

  // ComfyUI：只对真需要它的节点判；comp 的 load-image 不在名单里 ⇒ 缺 ComfyUI 仍 ready
  if (flat.some((n) => needsComfy(nodeType(n)))) {
    const res = opts.comfyRoot || resolveComfyRoot(env, { installDir: readComfyInstallDir(env) })
    if (!res.exists) push(comfyBlockedReason(env, res))
  }

  // LLM：chat 的 QwenTE 推理走 /api/agent/llm；配了供应商还不够，本地端点（Ollama/llama.cpp）得真的起着
  const llmNodes = flat.filter((n) => LLM_TYPES.has(nodeType(n)))
  if (llmNodes.length) {
    const s = opts.llm || llmState(env)
    if (!s.ok) {
      push(`未配置 LLM 供应商/Key：${s.file}（${s.detail}）—— 在 设置 → 模型服务 添加供应商并填 Key，或设 LLM_API_KEY`)
    } else {
      const probe = opts.llmEndpoint || probeTcpEndpoint
      for (const ep of localLlmEndpoints(llmNodes, env)) {
        if (!probe(ep.host, ep.port)) push(localEndpointReason(ep))
      }
    }
  }

  // 平台接入：收/发消息的节点要 bridge 配置真的存在且凭据齐全（否则点下去收不到也发不出）
  const bridgeNodes = flat.filter((n) => BRIDGE_TYPES.has(nodeType(n)))
  if (bridgeNodes.length) {
    const platforms = [...new Set(bridgeNodes.map((n) => String(widgetValues(n).platform || '').trim()))]
    for (const p of platforms) {
      const s = opts.bridge || bridgeState(p)
      if (!s.ok) push(`平台接入不可用：${s.detail} —— 在 设置 → 平台接入 启用对应平台并填凭据`)
    }
  }

  // WQ：真实通道要 BRAIN 凭据 + 本地 Python（缺任一，digging 只能降级成 mock，不能算"完全可用"）
  if (flat.some((n) => nodeType(n).startsWith(WQ_PREFIX))) {
    const c = opts.wqCreds || wqCredsState(env)
    if (!c.ok) {
      push(`WQ BRAIN 凭据缺失：${c.detail} —— 在 设置 → WQ/BRAIN 填账号密码，或设 WQ_USERNAME/WQ_PASSWORD`)
    }
    const py = opts.wqPython || pythonState(env)
    if (!py.ok) {
      push(`wq 子进程缺本地 Python：${py.detail} —— 安装 Python 3.11 + requests，或设 WQ_BRAIN_PY 指向解释器`)
    }
  }

  // 炒股看板：真实行情/账户通道要妙想 MX 凭据
  if (flat.some((n) => nodeType(n).startsWith(STOCK_PREFIX))) {
    const s = opts.mxCreds || mxCredsState(env)
    if (!s.ok) push(`妙想 MX 凭据缺失：${s.detail} —— 在 设置 → 数据源/妙想 填 apikey，或设 MX_APIKEY`)
  }

  // 浏览器 CDP：自动操作 / 浏览器探针没有可用浏览器就起不来
  if (flat.some((n) => nodeType(n) === 'verify.browser' || nodeType(n).startsWith('auto.browser_'))) {
    const b = opts.browser || browserState()
    if (!b.ok) push(`浏览器 CDP 不可用：${b.detail} —— 安装 Edge/Chrome，或设 AZIYA_BROWSER_PATH 指向浏览器可执行文件`)
  }

  // 3D 引用资产：节点写了 geo3d/xx.glb 就必须能在媒体根里找到（空值 = 还没选，不挡）
  const mediaRoot = opts.mediaRoot ? pathMod.resolve(opts.mediaRoot) : MEDIA_ROOT
  for (const n of flat) {
    if (!ASSET_TYPES.has(nodeType(n))) continue
    const ref = String(widgetValues(n).asset || '').trim().replace(/\\/g, '/')
    if (!ref) continue
    if (ref.startsWith('/') || /^[A-Za-z]:/.test(ref) || ref.split('/').includes('..')) {
      push(`3D 资产引用非法：${ref}（节点 ${nodeId(n)}）—— 必须写媒体相对路径（如 geo3d/box.glb），禁绝对路径 / ..`)
      continue
    }
    const abs = pathMod.join(mediaRoot, ref)
    if (fs.existsSync(abs)) continue
    push(
      `缺 3D 资产：${ref}（节点 ${nodeId(n)}）—— 试过: ${abs}；` +
        `把文件放到 ${pathMod.join(mediaRoot, 'geo3d')}（3D 资产根 ${mediaRoot}），或在节点上重新选资产`,
    )
  }

  const media = opts.mediaDir
    ? { dir: pathMod.resolve(opts.mediaDir), source: 'default' as const }
    : resolveVideoInputDir(env, readDirsDoc(env))
  const mediaSourceText = media.source === 'env'
    ? 'COMFY_INPUT_DOCS_DIR'
    : media.source === 'settings' ? '设置 inputDir' : '默认目录'

  // 落盘节点：归档目录必须可写（ComfyUI input 副本是尽力项，缺它不挡）
  if (flat.some((n) => MEDIA_WRITE_TYPES.has(nodeType(n)))) {
    const w = probeWritableDir(media.dir)
    if (!w.ok) {
      push(
        `媒体归档目录不可写：${media.dir}（来源 ${mediaSourceText}；${w.reason}；试过: ${w.tried.join(' ; ')}）` +
          `—— 在 设置 → 本地 → 输入文档目录 或 COMFY_INPUT_DOCS_DIR 指向一个可写目录（留空 = 默认 <隐私根>/media/inputs）`,
      )
    }
  }

  // 读图节点：选了文件就必须能在「归档目录」或「ComfyUI input」里找到；
  // 空值算"还没选"，不挡（comp 出厂页就是这样，选图在运行时给）。
  const comfyForRead = opts.comfyRoot || resolveComfyRoot(env, { installDir: readComfyInstallDir(env) })
  for (const n of flat) {
    if (!MEDIA_READ_TYPES.has(nodeType(n))) continue
    const file = mediaFileOf(widgetValues(n))
    if (!file) continue
    const rel = file.replace(/\\/g, '/')
    const tried = [
      ...(rel.includes('/') ? [] : [pathMod.join(media.dir, rel)]),
      pathMod.join(comfyForRead.root, 'input', rel),
    ]
    if (tried.some((p) => { try { return fs.existsSync(p) } catch { return false } })) continue
    push(
      `缺输入图：${file}（节点 ${nodeId(n)}）—— 试过: ${tried.join(' ; ')}；` +
        `把图放进 ${media.dir}（设置 → 本地 → 输入文档目录 / COMFY_INPUT_DOCS_DIR），或在节点上重新选图`,
    )
  }

  return { ready: blockedBy.length === 0, blockedBy }
}
