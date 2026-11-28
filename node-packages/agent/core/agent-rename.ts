/**
 * agent-rename.ts — 出厂种子助手 id 的一次性 rekey（续；server 启动调用，本层可单测）
 * ============================================================================
 * 背景（用户 2026-09-20 三轮口径）：「文件夹以它的**英文名**命名，界面只显示中文名」。
 * 但 `athena/boreas/cygnus/drake` 是**代码出厂种子 id**（希腊星名），不是用户眼里的那个英文名
 * —— 用户的英文名在档案 `name` 的 ASCII 段里（`夏梓亚Aziya` → Aziya）。
 * 故启动时把「种子 id 且有英文名」的助手整体换键：目录名 = id = 英文名（小写 slug），
 * 英文名取法见 englishNameOfAgentDoc（**显式 englishName 字段优先**，其次显示名的 ASCII 段），
 * 换键后把英文名回写为显式字段（stampEnglishName），并把
 * **所有引用面**一并改写（详见 rekeyString 四条规则与 rekeySeedAgents 的①~④步）。
 *
 * 三条刻意收窄的边界（防误伤，勿放宽）：
 *  1. 只认 SEED_AGENT_IDS 名单 —— 用户自建助手的 id 是他显式填的（或新建时已按同规则派生），绝不动；
 *  2. 幂等 —— 换键后目录不再等于任何种子 id，第二次跑 plans 为空（skipped=not_found），零副作用；
 *  3. 撞名即跳过并报告 —— 目标目录/目标媒体目录已存在时不覆盖、不合并（宁可留着旧键让人来看）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import { englishNameOfAgentDoc, explicitEnglishNameField, slugOf } from './agent-id.ts'
import { PRIVATE_AGENT_HOME_ROOT } from '../../../src/core-runtime-data.ts'
import { describeJsonDoc, readJsonDoc } from './agent-store.ts'
// 原子写那一句只有一份：./atomic-write.ts（tmp 命名 .tmp-<pid>-<ts> 是各 store 跳半截产物认的那一种）
import { writeAtomic } from '../../../src/core-atomic-write.ts'
/** 代码里出厂即带的四个星名 id（server.ts seedAgents 同源）—— 只有它们会被改名 */
const SEED_AGENT_IDS = ['athena', 'boreas', 'cygnus', 'drake']

/** 全局引用面目录（相对 dataRoot）：知识库 md、群聊、单聊、工作流（助手节点 widget 可能绑 id） */
const GLOBAL_REF_DIRS = ['knowledge', 'channels', 'sessions', 'workflows']

export interface RekeyPlan {
  from: string
  to: string
}
export interface RekeySkip {
  from: string
  to: string
  why: string
}
export interface RekeyReport {
  plans: RekeyPlan[]
  skipped: RekeySkip[]
  /** 形如 `athena → aziya`（助手之家整户搬家） */
  movedDirs: string[]
  /** 形如 `athena → aziya`（头像媒体目录） */
  movedMediaDirs: string[]
  /** 显式 englishName 字段落档的助手（形如 `athena→aziya`；含不换键只补字段的） */
  stampedEnglishNames: string[]
  /** 改写过的文件（相对 dataRoot，斜杠分隔） */
  rewrittenFiles: string[]
}

/**
 * 读取口与 `agent-store` 同源（，2026-09-27）：这里原来是仓内**第二份**「catch 就 return null」
 * 的reader，把「坏了」压成「没有」。现在坏档照样给 null（本模块所有写口都
 * 只在拿到对象时才动文件，所以降级是安全的），但必须留痕 —— 静默 null 曾让一次 rekey
 * 悄悄跳过一个解析失败的档案，没人知道它没被改。
 */
function readJson(p: string): unknown {
  const r = readJsonDoc(p)
  if (r.status === 'ok') return r.value
  if (r.status !== 'missing') console.error(`[agent-rename] ${describeJsonDoc(p, r)} —— 本次不碰该文件`)
  return null
}

/** platform-29 同款 tmp+rename 原子写 */

function escRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 换键后把英文名**写成显式字段**（用户 2026-09-20：「设置名称的里面添加一个英文名，
 * 那个英文名就是我们这个文件夹名」）。此前英文名只藏在显示名的 ASCII 段里
 * （`夏梓亚Aziya`），改名/换显示名即失去文件夹名的出处 —— 落一份显式值做锚。
 * 写面：agent.json 顶层 + config.json 的 `agent` 块（GET /api/agents/:id/config 读后者）。
 */
function stampEnglishName(home: string, englishName: string): boolean {
  let changed = false
  const metaPath = pathMod.join(home, 'agent.json')
  const meta = readJson(metaPath)
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    const o = meta as Record<string, unknown>
    if (o.englishName !== englishName) {
      writeAtomic(metaPath, JSON.stringify({ ...o, englishName }, null, 2))
      changed = true
    }
  }
  const cfgPath = pathMod.join(home, 'config.json')
  const cfg = readJson(cfgPath)
  if (cfg && typeof cfg === 'object' && !Array.isArray(cfg)) {
    const o = cfg as Record<string, unknown>
    const agent = o.agent
    if (agent && typeof agent === 'object' && !Array.isArray(agent) && (agent as Record<string, unknown>).englishName !== englishName) {
      writeAtomic(cfgPath, JSON.stringify({ ...o, agent: { ...(agent as Record<string, unknown>), englishName } }, null, 2))
      changed = true
    }
  }
  return changed
}

/** 原子写的半截产物（`x.json.tmp-<pid>-<ts>`）不是文档，跳过 */
function isTempArtifact(name: string): boolean {
  return /\.tmp-/.test(name)
}

/**
 * 字符串叶子的四条替换规则（互不重叠，顺序无关）：
 *  ① 整值等于旧 id —— id / agentId / peerId / members[] / sender[] / launchAgentId 等所有主键位
 *  ② `@旧id` —— 群聊提及 token（历史正文里的 `@athena` 必须跟着换，否则唤醒矩阵再也点不亮）
 *  ③ `agent:旧id` —— 助手长期记忆的 key 前缀
 *  ④ `/agents/旧id` —— 媒体与资产 URL（`/media/agents/athena/avatar-x.jpg`）
 * ②③④ 都带 `(?![A-Za-z0-9_-])` 尾界，`@athenax` 这类更长 token 不误伤。
 */
function rekeyString(s: string, from: string, to: string): string {
  if (s === from) return to
  const f = escRe(from)
  let out = s.replace(new RegExp(`@${f}(?![A-Za-z0-9_-])`, 'g'), `@${to}`)
  out = out.replace(new RegExp(`agent:${f}(?![A-Za-z0-9_-])`, 'g'), `agent:${to}`)
  out = out.replace(new RegExp(`/agents/${f}(?![A-Za-z0-9_-])`, 'g'), `/agents/${to}`)
  return out
}

/** JSON 树递归改写；返回是否发生变化（未变则不重写文件） */
function rekeyNode(node: unknown, from: string, to: string): { value: unknown; changed: boolean } {
  if (typeof node === 'string') {
    const v = rekeyString(node, from, to)
    return { value: v, changed: v !== node }
  }
  if (Array.isArray(node)) {
    let changed = false
    const out = node.map((c) => {
      const r = rekeyNode(c, from, to)
      if (r.changed) changed = true
      return r.value
    })
    return { value: out, changed }
  }
  if (node && typeof node === 'object') {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const r = rekeyNode(v, from, to)
      if (r.changed) changed = true
      out[k] = r.value
    }
    return { value: out, changed }
  }
  return { value: node, changed: false }
}

/** 只认 frontmatter 里「值为单个裸 id」的助手归属键（tags/related 等数组不动，正文散文不动） */
const FM_OWNER_KEYS = ['owner', 'source_agent', 'author', 'agent']

/** md 顶部 `---` 块的归属字段改写；正文里的英文名是散文，故意不碰 */
function rekeyMarkdownFrontmatter(
  src: string,
  from: string,
  to: string,
): { text: string; changed: boolean } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(src)
  if (!m) return { text: src, changed: false }
  const lines = m[1].split(/\r?\n/)
  const keyRe = new RegExp(`^(\\s*(?:${FM_OWNER_KEYS.join('|')})\\s*:\\s*)(["']?)(${escRe(from)})\\2(\\s*)$`)
  let changed = false
  for (let i = 0; i < lines.length; i++) {
    const lm = keyRe.exec(lines[i])
    if (!lm) continue
    lines[i] = `${lm[1]}${lm[2]}${to}${lm[2]}${lm[4]}`
    changed = true
  }
  if (!changed) return { text: src, changed: false }
  const rebuilt = `---\n${lines.join('\n')}\n---`
  return { text: src.slice(0, m.index) + rebuilt + src.slice(m.index + m[0].length), changed: true }
}

/** 递归列出目录下的文件（跳过 .tmp- 半截产物；目录不存在返回空） */
function walkFiles(dir: string, out: string[] = []): string[] {
  let ents: fs.Dirent[] = []
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of ents) {
    const p = pathMod.join(dir, e.name)
    if (e.isDirectory()) walkFiles(p, out)
    else if (!isTempArtifact(e.name)) out.push(p)
  }
  return out
}

/** 按扩展名改写单个文件；返回是否真的写了 */
function rewriteFile(p: string, from: string, to: string): boolean {
  if (p.endsWith('.json')) {
    let rawText = ''
    try {
      rawText = fs.readFileSync(p, 'utf-8')
    } catch {
      return false
    }
    let raw: unknown = null
    try {
      raw = JSON.parse(rawText)
    } catch (e) {
      console.error(`[agent-rename] ${p} 解析失败（${e instanceof Error ? e.message : String(e)}）—— 坏 JSON 不猜，原样留着，本次 rekey 跳过该文件`)
      return false
    }
    const r = rekeyNode(raw, from, to)
    if (!r.changed) return false
    // 保持该文件原有排版（群聊文档是单行紧凑、助手/会话文档是 2 空格缩进），避免整包重排噪音
    const indent = rawText.includes('\n  ') ? 2 : 0
    writeAtomic(p, JSON.stringify(r.value, null, indent))
    return true
  }
  if (p.endsWith('.md')) {
    let src = ''
    try {
      src = fs.readFileSync(p, 'utf-8')
    } catch {
      return false
    }
    const r = rekeyMarkdownFrontmatter(src, from, to)
    if (!r.changed) return false
    writeAtomic(p, r.text)
    return true
  }
  return false
}

/**
 * 给「已有正确目录名、但档案里缺 englishName 字段」的助手补盖章（用户 2026-09-20：
 * 「检查配置文件，没有英文名字段就添加，值 = 文件夹名」）。
 * 与 rekeySeedAgents 的分工：那里换键（目录名变），这里只填字段（目录名/id 一律不动）——
 * 所以它覆盖**全部**助手（含换键前就已用英文名建好的、以及历史遗留的 noop 户）。
 * 边界：目录名 ≠ 档案 id 的（`_enc_` 安全化目录）不猜，显式字段已在的不覆盖。
 * @returns 补盖章的 id 列表
 */
export function ensureEnglishNames(agentsRoot: string): string[] {
  const stamped: string[] = []
  let ents: fs.Dirent[] = []
  try {
    ents = fs.readdirSync(agentsRoot, { withFileTypes: true })
  } catch {
    return stamped
  }
  for (const e of ents) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    const home = pathMod.join(agentsRoot, e.name)
    const meta = readJson(pathMod.join(home, 'agent.json')) as Record<string, unknown> | null
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) continue
    if (typeof meta.id !== 'string' || meta.id !== e.name) continue
    if (explicitEnglishNameField(meta)) continue
    const slug = slugOf(meta.id)
    if (!slug) continue
    if (stampEnglishName(home, slug)) stamped.push(slug)
  }
  return stamped
}

/**
 * 执行 rekey（幂等；dryRun 只出计划不碰盘）。
 * @param agentsRoot data/agents
 * @param dataRoot   data（其下有 knowledge/channels/sessions/workflows；**头像已不在其下**）
 * @param mediaAgentsRoot 助手头像根 —— 默认 `.aziya/agents/`（2026-10-04 从 `data/media/agents/`
 *                   迁入隐私根；注入口留给测试造临时盘）
 */
export function rekeySeedAgents(opts: {
  agentsRoot: string
  dataRoot: string
  mediaAgentsRoot?: string
  seedIds?: string[]
  dryRun?: boolean
}): RekeyReport {
  const { agentsRoot, dataRoot, dryRun = false } = opts
  const report: RekeyReport = { plans: [], skipped: [], movedDirs: [], movedMediaDirs: [], stampedEnglishNames: [], rewrittenFiles: [] }
  const rel = (p: string) => pathMod.relative(dataRoot, p).split(pathMod.sep).join('/')
  const mediaRoot = opts.mediaAgentsRoot ?? PRIVATE_AGENT_HOME_ROOT

  for (const from of opts.seedIds || SEED_AGENT_IDS) {
    const home = pathMod.join(agentsRoot, from)
    const metaPath = pathMod.join(home, 'agent.json')
    if (!fs.existsSync(metaPath)) {
      report.skipped.push({ from, to: '', why: fs.existsSync(home) ? 'no_agent_json' : 'not_found' })
      continue
    }
    const meta = readJson(metaPath) as Record<string, unknown> | null
    const to = englishNameOfAgentDoc(meta)
    if (!to) {
      report.skipped.push({ from, to: '', why: 'no_english_name' })
      continue
    }
    // 英文名一律显式落档（哪怕不换键：目录已对、只差字段）
    if (!dryRun && stampEnglishName(home, to)) report.stampedEnglishNames.push(`${from}→${to}`)
    if (to === from) {
      report.skipped.push({ from, to, why: 'noop' })
      continue
    }
    const target = pathMod.join(agentsRoot, to)
    if (fs.existsSync(target)) {
      report.skipped.push({ from, to, why: 'collision' })
      continue
    }
    report.plans.push({ from, to })
    if (dryRun) continue

    // ① 整户搬家：资产子目录（knowledge/memory/skills/…）随行，零拷贝
    fs.renameSync(home, target)
    report.movedDirs.push(`${from} → ${to}`)
    // ② 户内引用（agent.json 的 id 与 yuan、config.json 的 yuan、memory key、私有知识 frontmatter）
    for (const f of walkFiles(target)) if (rewriteFile(f, from, to)) report.rewrittenFiles.push(rel(f))
    // ②' 搬家后再盖章：显式英文名 = 新目录名（noop 分支已在换键前盖过）
    if (stampEnglishName(target, to)) report.stampedEnglishNames.push(`${from}→${to}`)
    // ③ 头像媒体目录（yuan 指过去的物理位置）
    const mFrom = pathMod.join(mediaRoot, from)
    const mTo = pathMod.join(mediaRoot, to)
    if (fs.existsSync(mFrom)) {
      if (fs.existsSync(mTo)) report.skipped.push({ from, to, why: 'media_collision' })
      else {
        fs.renameSync(mFrom, mTo)
        report.movedMediaDirs.push(`${from} → ${to}`)
      }
    }
    // ④ 全局引用面：知识库归属 / 群聊成员与 sender 与 @token / 单聊 launchAgentId / 工作流绑定的 id
    for (const dir of GLOBAL_REF_DIRS) {
      for (const f of walkFiles(pathMod.join(dataRoot, dir))) {
        if (rewriteFile(f, from, to)) report.rewrittenFiles.push(rel(f))
      }
    }
  }
  return report
}
