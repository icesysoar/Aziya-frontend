/**
 * skills.ts — 本地 Skill 注册表（Y4）：三来源合并（builtin 已清零保留类型位 / extension 动态 import /
 * custom 用户上传，盘上真相源）。
 * 设计：模块级单例响应式；registerSkill 供运行期注册；extension 只登记元信息+loader，真正加载在 get/apply，
 * 避免首屏把所有 skill 打进包。
 * ：自定义技能与启停/删除名单改走磁盘 —— 真相源 = <私有根>/skills/<名>/SKILL.md + settings/skills-state.json
 * （经 REST，mock/skill-store.ts）；本模块保持同步读 API + hydrateSkills 水合，localStorage 仅是离线兜底与首启迁移源。
 */

import { ref, computed } from 'vue'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import { logger } from '../../../src/core-logger.ts'
export type SkillSource = 'builtin' | 'extension' | 'custom'

export interface Skill {
  name: string
  description: string
  /** 注入输入框的提示词模板 (选中后不自动发送, 可二次编辑) */
  template: string
  enabled: boolean
  source: SkillSource
  /** extension 来源的懒加载入口 */
  load?: () => Promise<{ template?: string; description?: string } | undefined>
}

/**
 * 三份数据的 localStorage 键。起它们只是**离线兜底缓存**：
 * 开机先按缓存渲染（不闪断），水合成功后以盘上为准并回写缓存；仅在后端不可达时
 * 才单独承担持久化职责。`MIGRATED_KEY` = 「旧缓存首次上盘」的一次性闸门。
 */
const ENABLED_KEY = 'openaziya.skills.enabled'
const CUSTOM_KEY = 'openaziya.skills.custom'
const REMOVED_KEY = 'openaziya.skills.removed'
const MIGRATED_KEY = 'openaziya.skills.migrated'

function loadRemovedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(REMOVED_KEY)
    const arr = raw ? (JSON.parse(raw) as string[]) : []
    return new Set(Array.isArray(arr) ? arr.filter(Boolean) : [])
  } catch {
    return new Set()
  }
}
function saveRemovedSet(set: Set<string>) {
  try {
    localStorage.setItem(REMOVED_KEY, JSON.stringify([...set]))
  } catch {
    /* 隐私模式静默 */
  }
}
const removedSet = ref<Set<string>>(loadRemovedSet())

// ─── 状态 ─────────────────────────────────────────────────────────────────

function loadEnabledMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(ENABLED_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

function saveEnabledMap(map: Record<string, boolean>) {
  try {
    localStorage.setItem(ENABLED_KEY, JSON.stringify(map))
  } catch {
    /* 隐私模式静默 */
  }
}

const enabledMap = ref<Record<string, boolean>>(loadEnabledMap())
// 空壳裁定（同 PLUGINS_SEED / builtinTemplates 一条口径）：原先这里灌 5 条硬编码「内置预设」，
// 界面据此喊「有 5 个技能」而盘上 `data/skills/` 一条文档都没有 = 演示数据冒充用户资产，
// 已于 2026-09-27 删除。清单唯一来源改为盘上 custom + extensions/skills 扩展，`hydrateSkills()` 落盘为准。
// SkillSource 仍留 'builtin' 类型位：盘上名单与 localStorage 兜底缓存里的旧记录仍带这个值。
const skills = ref<Skill[]>([])

function persist() {
  const map: Record<string, boolean> = {}
  for (const s of skills.value) map[s.name] = s.enabled
  enabledMap.value = map
  saveEnabledMap(map)
}

// 应用持久化状态
function applyPersisted() {
  for (const s of skills.value) {
    if (typeof enabledMap.value[s.name] === 'boolean') {
      s.enabled = enabledMap.value[s.name]
    }
  }
}
applyPersisted()

// ─── custom 来源（设置页「技能管理」：用户上传 / 手动添加）────────────────────
// 真相源 = 盘上 `<私有根>/skills/<名>/SKILL.md`（经 REST 读写，见 mock/skill-store.ts）。
// 这里的数组只是「服务端清单 + 离线兜底缓存」的内存镜像；聊天 `/` 斜杠、技能面板、
// 右栏清单共用同一注册表，添加即全局生效。
function loadCustomCache(): Skill[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY)
    if (!raw) return []
    const arr = JSON.parse(raw) as Array<{ name?: string; description?: string; template?: string }>
    return (Array.isArray(arr) ? arr : [])
      .filter((x) => x && x.name)
      .map((x) => ({
        name: x.name!,
        description: x.description || '',
        template: x.template || '',
        enabled: true,
        source: 'custom' as SkillSource,
      }))
  } catch {
    return []
  }
}

function saveCustomCache() {
  try {
    const customs = skills.value.filter((s) => s.source === 'custom')
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(customs.map((s) => ({ name: s.name, description: s.description, template: s.template }))))
  } catch {
    /* 隐私模式静默 */
  }
}

const customSkills = ref<Skill[]>(loadCustomCache())

/**
 * 刷新注册表 = 非 custom 条目（按盘上删除名单摘除）+ custom 清单（同名让位给扩展）。
 * 扩展技能没有正文文档，删除只体现在名单里 —— 水合后必须在这里生效。
 */
function syncCustoms() {
  const next = skills.value.filter((s) => s.source === 'custom' ? false : !removedSet.value.has(s.name))
  for (const c of customSkills.value) {
    if (removedSet.value.has(c.name)) continue
    if (next.some((s) => s.name === c.name)) continue
    next.push({ ...c })
  }
  skills.value = next
  applyPersisted()
}
syncCustoms()

// ─── extension 来源 (动态 import, 按需懒加载) ──────────────────────────────
// 目录不存在时 Vite 返回空对象, 不会报错。

// platform-12 顺手修复（既有构建阻断）: glob 用根相对 '/extensions/...' 时 rollup 在
// Windows + 中文路径下会把绝对路径错误相对化（../../../../../f:/...）导致 build/vitest 全挂；
// 改为相对本文件的路径（src/lib/ → 项目根/extensions/skills/），dev 与 build 行为一致。
const extensionLoaders = import.meta.glob<{
  default?: { name?: string; description?: string; template?: string }
}>('../../extensions/skills/*.js', { eager: false })

/**
 * 运行时扩展加载器表（name -> loader）。Vite 的 import.meta.glob 是模块求值期固化的
 * **静态映射**，其轮询/扫描无法纳入新建文件（新文件仅靠 Vite dev glob-HMR 失效重载本模块
 * 后重新求值才会进入该映射）。为让「新增扩展 .js 免重启出现」不再单一依赖 Vite 重载，
 * 这里把加载器迁入可运行期扩展的 Map：任何运行时来源（IPC / 后端文件列表轮询 / 侦听器）
 * 都可经 registerExtensionLoader() 即时注入新文件加载器，rescanExtensions 随之登记新技能。
 */
const runtimeLoaders = new Map<string, () => Promise<unknown>>()

// 种子映射：模块求值期把 Vite 静态 glob 结果灌入运行时表（dev 下 glob-HMR 重载本模块会重新 seed）
for (const [path, loader] of Object.entries(extensionLoaders)) {
  const name = path.split('/').pop()?.replace(/\.js$/, '')
  if (name) runtimeLoaders.set(name, loader)
}

/** 扫描运行时加载器表 (glob-seeded + 运行期注入), 登记为懒加载技能 (不立即执行模块代码) */
function rescanExtensions(): number {
  let added = 0
  for (const [name, loader] of runtimeLoaders) {
    if (removedSet.value.has(name)) continue // 用户已删除的扩展不再出现
    if (skills.value.some((s) => s.name === name && s.source === 'extension')) continue
    skills.value.push({
      name,
      description: `扩展技能（${name}）`,
      template: '',
      enabled: enabledMap.value[name] ?? true,
      source: 'extension',
      load: async () => {
        const mod = await loader()
        const def = (mod as { default?: { description?: string; template?: string } }).default
        return def ? { description: def.description, template: def.template } : undefined
      },
    })
    added++
  }
  return added
}

rescanExtensions()
applyPersisted()

// ─── Y7.1: extensions/ 运行时文件监听热重载 ──────────────────────────────
// Vite dev 下 import.meta.glob 命中目录新增文件会触发本模块 HMR 重载(module 顶层
// rescanExtensions 自动登记); 此处额外提供轮询兜底: 周期重扫并回调, 使技能面板无需
// 干预即可同步新扩展 (Electron 打包态需主进程 fs watcher, 本前端 watcher 先覆盖 dev)。
const _extWatcherTimer: ReturnType<typeof setInterval> | null = null

/** 启动扩展目录轮询监听; 返回 stop()。可重复调用(幂等)。 */

// ─── 服务端同步（：盘上文档 = 真相源）───────────────────────────────

interface ServerSkill {
  name?: string
  description?: string
  template?: string
  enabled?: boolean
}
interface SkillsFullResp {
  ok?: boolean
  skills?: ServerSkill[]
  enabled?: Record<string, boolean>
  removed?: string[]
  groups?: Record<string, string[]>
}

/** 技能 REST 结果：rejected = 服务端明确回了非 2xx（数据该回滚），否则视为后端不可达（离线兜底） */
export interface SkillOp {
  ok: boolean
  error?: string
  rejected?: boolean
}

/** 最近一次同步失败原因（'' = 正常）；设置页据此提示「本地缓存中，未落盘」 */
export const skillSyncError = ref('')
/** 是否已完成过一次成功的盘上水合 */
const skillsHydrated = ref(false)
/** 盘上分组镜像（2026-10-24 分组 UI）：键 = 组名，值 = 成员技能名清单；水合时覆盖 */
export const skillGroups = ref<Record<string, string[]>>({})

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function skillsApi(path: string, opts: { method?: string; body?: unknown } = {}): Promise<SkillOp> {
  try {
    const resp = (await restFetch(buildConnectionConfig(), path, { method: opts.method, body: opts.body })) as
      | { ok?: boolean; error?: string }
      | null
    if (resp && resp.ok === false) return { ok: false, error: String(resp.error || '服务端拒绝'), rejected: true }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `后端不可达，改动仅存本地缓存：${errText(e)}` }
  }
}

/** 写失败统一处理：记同步错误 + 弹一次全局提示（不阻断界面，数据仍在 localStorage 兜底） */
function noteSync(result: SkillOp) {
  if (result.ok) {
    skillSyncError.value = ''
    return
  }
  skillSyncError.value = result.error || '技能落盘失败'
  logger.warn('skills', skillSyncError.value)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('alpha-toast', { detail: { level: 'warning', text: skillSyncError.value } }))
  }
}

/** 盘上清单 → custom 数组（同名内置/扩展由 syncCustoms 负责让位） */
function toCustomSkills(list: ServerSkill[]): Skill[] {
  const out: Skill[] = []
  for (const r of list) {
    const name = String(r?.name || '').trim()
    if (!name) continue
    out.push({
      name,
      description: String(r.description || ''),
      template: String(r.template || ''),
      enabled: r.enabled !== false,
      source: 'custom',
    })
  }
  return out
}

function applyServerState(resp: SkillsFullResp) {
  if (resp?.enabled && typeof resp.enabled === 'object') {
    enabledMap.value = { ...resp.enabled }
    saveEnabledMap(enabledMap.value)
  }
  removedSet.value = new Set(Array.isArray(resp?.removed) ? resp.removed.filter(Boolean) : [])
  saveRemovedSet(removedSet.value)
  customSkills.value = toCustomSkills(Array.isArray(resp?.skills) ? resp.skills : [])
  skillGroups.value = resp?.groups && typeof resp.groups === 'object' ? { ...resp.groups } : {}
  syncCustoms()
  // 离线镜像要跟盘上对齐，否则断网开机读到的是上一代缓存正文
  saveCustomCache()
}

/**
 * 首启一次性迁移：老浏览器的技能只存在于 localStorage（本次改动前上传的都在这儿）。
 * 把缓存里的正文/启停/删除名单逐项推上盘（服务端按名字幂等：已存在即 409，不覆盖盘上值）。
 * 返回 false = 中途后端不可达 → 闸门不写，下次开机重跑，缓存不丢。
 */
async function migrateLocalCache(): Promise<boolean> {
  for (const c of loadCustomCache()) {
    const r = await skillsApi('/api/skills', { method: 'POST', body: { name: c.name, description: c.description, template: c.template } })
    if (!r.ok && !r.rejected) return false
  }
  for (const [name, enabled] of Object.entries(loadEnabledMap())) {
    if (typeof enabled !== 'boolean') continue
    const r = await skillsApi(`/api/skills/${encodeURIComponent(name)}`, { method: 'PATCH', body: { enabled } })
    if (!r.ok && !r.rejected) return false
  }
  for (const name of loadRemovedSet()) {
    const r = await skillsApi(`/api/skills/${encodeURIComponent(name)}`, { method: 'DELETE' })
    if (!r.ok && !r.rejected) return false
  }
  try {
    localStorage.setItem(MIGRATED_KEY, '1')
  } catch {
    /* 隐私模式写不进闸门 → 下次开机重跑一遍幂等迁移，无副作用 */
  }
  return true
}

async function fetchSkillsFull(): Promise<SkillsFullResp> {
  const resp = (await restFetch(buildConnectionConfig(), '/api/skills?full=1')) as SkillsFullResp | null
  if (!Array.isArray(resp?.skills)) throw new Error('技能清单响应格式不正确')
  return resp
}

let hydrateInFlight: Promise<boolean> | null = null

/**
 * 开机水合：GET /api/skills?full=1 → 盘上清单覆盖内存镜像。
 * 失败（后端未起）时静默保留 localStorage 缓存语义，界面照常用离线数据。
 */
export function hydrateSkills(): Promise<boolean> {
  if (hydrateInFlight) return hydrateInFlight
  hydrateInFlight = (async () => {
    try {
      const resp = await fetchSkillsFull()
      let state = resp
      if (!localStorage.getItem(MIGRATED_KEY)) {
        if (await migrateLocalCache()) state = await fetchSkillsFull() // 迁移后盘上多了东西，重取
      }
      applyServerState(state)
      skillsHydrated.value = true
      skillSyncError.value = ''
      return true
    } catch (e) {
      skillSyncError.value = `后端不可达，技能用本地缓存：${errText(e)}`
      logger.warn('skills', skillSyncError.value)
      return false
    } finally {
      hydrateInFlight = null
    }
  })()
  return hydrateInFlight
}

// ─── 对外 API ─────────────────────────────────────────────────────────────

/** Y7 自扩展入口: 运行期注册新技能 (若已存在则覆盖元信息, 保留 enabled) */
function registerSkill(skill: Omit<Skill, 'enabled'> & { enabled?: boolean }): void {
  const idx = skills.value.findIndex((s) => s.name === skill.name)
  if (idx >= 0) {
    const prev = skills.value[idx]
    skills.value[idx] = { ...skill, enabled: skill.enabled ?? prev.enabled }
  } else {
    skills.value.push({ enabled: true, ...skill })
  }
  applyPersisted()
}

// ─── 设置页「技能管理」CRUD（custom 来源；本地即时生效 + 落盘，失败退离线缓存）──
/** 添加自定义技能（重名先本地拦，服务端 409 兜并发）；成功即注册表可见并写进盘上文档 */
export async function addCustomSkill(skill: { name: string; description?: string; template?: string }): Promise<SkillOp> {
  const name = String(skill?.name || '').trim()
  if (!name) return { ok: false, rejected: true, error: '技能名不能为空' }
  if (skills.value.some((s) => s.name === name)) {
    return { ok: false, rejected: true, error: `技能「${name}」已存在，请先删除旧技能再上传` }
  }
  const entry: Skill = {
    name,
    description: String(skill.description || '').trim(),
    template: String(skill.template || ''),
    enabled: true,
    source: 'custom',
  }
  customSkills.value = [...customSkills.value.filter((c) => c.name !== name), entry]
  syncCustoms()
  saveCustomCache()
  const r = await skillsApi('/api/skills', { method: 'POST', body: { name, description: entry.description, template: entry.template } })
  if (!r.ok) {
    if (r.rejected) {
      // 服务端明确拒绝（如并发重名）→ 回滚内存态，界面上不留盘上没有的技能
      customSkills.value = customSkills.value.filter((c) => c.name !== name)
      syncCustoms()
    }
    saveCustomCache()
  }
  noteSync(r)
  return r
}

/** 更新自定义技能的描述/模板（仅 custom 来源可改） */
export async function updateCustomSkill(name: string, patch: { description?: string; template?: string }): Promise<SkillOp> {
  const s = skills.value.find((x) => x.name === name)
  if (!s || s.source !== 'custom') return { ok: false, rejected: true, error: `技能「${name}」不可编辑` }
  if (patch.description !== undefined) s.description = String(patch.description)
  if (patch.template !== undefined) s.template = String(patch.template)
  customSkills.value = customSkills.value.map((c) => (c.name === name ? { ...c, ...s } : c))
  saveCustomCache()
  const r = await skillsApi(`/api/skills/${encodeURIComponent(name)}`, {
    method: 'PATCH',
    body: { description: s.description, template: s.template },
  })
  noteSync(r)
  return r
}

/**
 * 删除技能（任意来源：内置/扩展/自定义）。
 * custom → 服务端删掉 `<私有根>/skills/<名>/SKILL.md` 目录；内置/扩展无正文文档 → 记入
 * 盘上删除名单，重启不再出现（原先这份名单只在浏览器里）。
 */
export async function removeSkill(name: string): Promise<SkillOp> {
  const idx = skills.value.findIndex((s) => s.name === name)
  if (idx < 0) return { ok: false, rejected: true, error: `技能「${name}」不存在` }
  skills.value.splice(idx, 1)
  customSkills.value = customSkills.value.filter((c) => c.name !== name)
  const next = new Set(removedSet.value)
  next.add(name)
  removedSet.value = next
  saveRemovedSet(next)
  saveCustomCache()
  applyPersisted()
  const r = await skillsApi(`/api/skills/${encodeURIComponent(name)}`, { method: 'DELETE' })
  noteSync(r)
  return r
}

/** 删除自定义技能（custom 来源专用别名） */

/**
 * Y7.1: 运行期登记扩展加载器 (自扩展 / 热加载新入口)。
 * 任何运行时来源（IPC / 后端目录文件列表 / 事件侦听器）发现新增扩展 .js 后调用，
 * 技能面板即刻出现新技能，不依赖 Vite import.meta.glob 的静态映射。
 * 幂等：同名注入会覆盖 loader 但不会重复登记技能。返回本次新增技能数。
 */
function registerExtensionLoader(
  name: string,
  loader: () => Promise<unknown>,
): number {
  if (!name || typeof loader !== 'function') return 0
  runtimeLoaders.set(name, loader)
  return rescanExtensions()
}

// ─── : 助手级技能作用域（per-agent 过滤层）────────────────────────
// 数据源 = agentConfig.skills.enabled（右栏「技能」勾选 / 设置页保存），由 App.vue 在
// 每次发送前按会话绑定的助手注入。**空数组或 null = 不限制**（零降级，行为同改动前），
// 避免「新建助手默认 enabled:[]」被误读成「一个技能都不许用」。
let agentSkillScope: string[] | null = null

/** 设置当前助手的技能作用域；null / 空数组 = 不限制 */
export function setAgentSkillScope(names: string[] | null): void {
  agentSkillScope = names && names.length ? [...names] : null
}
/** 取当前助手技能作用域（null = 未限制） */
function inAgentScope(name: string): boolean {
  return !agentSkillScope || agentSkillScope.includes(name)
}
/** 当前助手范围内、且已启用的技能（提示词注入 / 面板展示用） */

export function listSkills(): Skill[] {
  return skills.value
}

export const enabledSkills = computed(() => skills.value.filter((s) => s.enabled))

/**
 * 按前缀匹配（供 `/` 浮层 / 技能面板 skills/Board / 群聊 composer 过滤）；空 query 返回全部已启用技能。
 *
 * 2026-10-12 用户裁定：这一族统一改用「全库已启用」口径，**不再叠加助手白名单**。
 * 病因是实测出来的，不是口味问题：`.aziya/agents/sample-user/config.json` 的 `skills.enabled`
 * 停在早年技能库只有三个时勾的那三笔，而库后来涨到 42 个 —— **白名单不会自己跟着长**，
 * 于是设置页（列全库 42 条）与人打 `/` 时能选到的（3 条）永远对不上账，用户看到的就是
 * 「我明明有这么多技能，聊天框里怎么就这几个」。
 * 三个消费面（chat-input / skills 面板 / group-composer）同读本函数 = 口径一处说了算。
 *
 * 白名单（`agentSkillScope`）**没有作废**，只是退回它本来那条边界：**只约束模型能自动调用
 * 哪些技能工具**（`listSkillTools` / `execSkillTool` 侧仍看 `inAgentScope`），
 * 不再替人决定「这一格你能不能敲」。空 / 未配 = 不限制的零降级语义一条没动。
 * 判据沿用上方 `enabledSkills`（同一事实只在一处定义，不在这里重写一遍 `s.enabled`）。
 */
export function matchSkills(query: string): Skill[] {
  const q = query.trim().toLowerCase()
  const pool = enabledSkills.value
  if (!q) return pool
  return pool.filter(
    (s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q),
  )
}

/** 取技能 (extension 来源会在此刻真正加载模块, 拿到模板) */
export async function getSkill(name: string): Promise<Skill | undefined> {
  const s = skills.value.find((x) => x.name === name)
  if (!s) return undefined
  if (s.source === 'extension' && s.load && !s.template) {
    try {
      const loaded = await s.load()
      if (loaded) {
        if (loaded.template) s.template = loaded.template
        if (loaded.description) s.description = loaded.description
      }
    } catch (e) {
      /* 扩展加载失败: 退化为注入 /name */
      logger.warn('skills', `扩展技能加载失败 (${s.name}):`, e)
    }
  }
  return s
}

// ─── 纯文本触发技能（任务 D1：不依赖弹窗，与弹窗同一池）─────────────────────

/** 正文里一个命中并要换成的技能记号 */
export interface SkillTextTokenHit {
  skill: Skill
  /** 原始记号（含前导 `/`） */
  token: string
  /** 在原文中的起止下标（[start, end)） */
  start: number
  end: number
}

export type SkillTextIssueKind = 'unknown' | 'ambiguous' | 'reserved'

/** 一个没被选中的记号 + 一句给人看的说法（不许静默） */
export interface SkillTextIssue {
  kind: SkillTextIssueKind
  token: string
  name: string
  start: number
  end: number
  message: string
  candidates?: string[]
}

export interface SkillTextParseResult {
  /** 命中且应转成技能标签的记号（按出现顺序） */
  hits: SkillTextTokenHit[]
  /** 没被选中的记号（不存在 / 歧义 / 命令词）—— 调用方必须回包 */
  issues: SkillTextIssue[]
  /** 去掉命中记号后的正文（未命中的记号原样保留） */
  cleaned: string
}

/**
 * 纯文本触发：行首或空白后的 `/名字` 即技能记号（`/usr/bin` 这类路径不匹配 —— 名字后紧跟 `/` 不算）。
 *
 * 解析规则（与弹窗同一池，口径见上方 `matchSkills` 的 2026-10-12 裁定）：
 *  ① 全名精确命中优先（大小写不敏感）；
 *  ② 否则按**名字前缀**唯一命中；
 *  ③ 前缀命中多个 = ambiguous（列候选，不替用户猜）；
 *  ④ 一个都不中 = unknown；
 *  ⑤ `opts.reserved`（`goal` / `plan` 这两个命令词）单独归类，不报「技能不存在」。
 *
 * 本函数是纯函数：不读模块状态、不弹提示、不改原文 —— 命中与未命中都交给调用方回包。
 */
export function parseSkillText(
  text: string,
  pool: Skill[] = enabledSkills.value,
  opts: { reserved?: string[] } = {},
): SkillTextParseResult {
  const src = String(text ?? '')
  const reserved = new Set((opts.reserved || []).map((x) => String(x).toLowerCase()))
  const hits: SkillTextTokenHit[] = []
  const issues: SkillTextIssue[] = []
  const spans: Array<{ start: number; end: number }> = []
  // 记号 = 行首/空白后的 `/名字`，且名字后必须紧跟空白或结尾（`/usr/bin` 这类路径因此不误判）
  const tokenRe = /(^|\s)\/([^\s/]+)(?=\s|$)/g
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(src))) {
    const token = `/${m[2]}`
    const start = m.index + m[1].length
    const end = start + token.length
    const name = m[2]
    const lower = name.toLowerCase()
    if (reserved.has(lower)) {
      issues.push({ kind: 'reserved', token, name, start, end, message: `「${token}」是命令不是技能` })
      continue
    }
    const exact = pool.find((s) => s.name.toLowerCase() === lower)
    if (exact) {
      hits.push({ skill: exact, token, start, end })
      spans.push({ start, end })
      continue
    }
    const prefixed = pool.filter((s) => s.name.toLowerCase().startsWith(lower))
    if (prefixed.length === 1) {
      hits.push({ skill: prefixed[0], token, start, end })
      spans.push({ start, end })
      continue
    }
    if (prefixed.length > 1) {
      const candidates = prefixed.map((s) => s.name)
      const shown = candidates.slice(0, 5).join('、')
      const more = candidates.length > 5 ? ` 等 ${candidates.length} 个` : ''
      issues.push({
        kind: 'ambiguous', token, name, start, end, candidates,
        message: `「${token}」有歧义：可能是 ${shown}${more}；请写完整技能名`,
      })
      continue
    }
    issues.push({ kind: 'unknown', token, name, start, end, message: `技能「${token}」不存在，未选中（正文原样保留）` })
  }
  // 去记号：顺带吃掉紧跟其后的一个空白，避免留下双空格 / 空行
  let out = ''
  let cursor = 0
  for (const r of spans.sort((a, b) => a.start - b.start)) {
    out += src.slice(cursor, r.start)
    let e = r.end
    if (e < src.length && /\s/.test(src[e])) e += 1
    cursor = Math.max(cursor, e)
  }
  out += src.slice(cursor)
  const cleaned = out.replace(/[ \t]{2,}/g, ' ').trim()
  return { hits, issues, cleaned }
}

/**
 * 发送边界的硬约束（任务 D 修复）：**正文里少掉的技能记号，必须在已挂技能名单里找得到**。
 *
 * 为什么需要它：删字与挂技能是两件事（删字在输入栏、挂技能在 chip 列表），任何一方出了岔子
 * 都会得到「记号没了、技能也没挂」——用户以为挂了技能，实际没挂，比不实现更坏。
 * 本函数不依赖调用顺序：拿「发送前的正文 / 即将发出的正文 / 此刻的技能名单」三件事实对账，
 * 对不上就把原文退回去（违记号原样保留），由调用方提示。
 *
 * 三类都算违规：命中记号被删却没名字、未命中记号（不存在/歧义/命令词）被删、名单对不上。
 */
export function guardSkillTextStrip(
  before: string,
  after: string,
  attachedNames: string[],
  opts: { reserved?: string[]; pool?: Skill[] } = {},
): { ok: boolean; violations: string[]; restored: string } {
  const parsed = parseSkillText(before, opts.pool ?? enabledSkills.value, { reserved: opts.reserved })
  const attached = new Set((attachedNames || []).map((n) => String(n)))
  const violations: string[] = []
  for (const h of parsed.hits) {
    if (after.includes(h.token)) continue
    if (!attached.has(h.skill.name)) violations.push(h.token)
  }
  for (const issue of parsed.issues) {
    // 未命中的记号一律不许被删（它们本来就不该被当成技能处理）
    if (!after.includes(issue.token)) violations.push(issue.token)
  }
  return violations.length
    ? { ok: false, violations, restored: before }
    : { ok: true, violations: [], restored: after }
}

/**
 * 起轮侧按名取正文（任务 D4）：入参只有技能名、没有 `skillPrompt` 原文时的兜底。
 *
 * 输出与输入栏同形（`【技能 名】\n正文`，多条用空行相接），可直接塞进 system 尾部。
 * 取不到正文的名字（不存在 / 未装 / 扩展加载失败 / 无模板）收进 `missing` ——
 * 调用方必须把它说出来，**不许静默当没技能**。
 */
export async function skillPromptFromNames(
  names: string[],
): Promise<{ prompt: string; resolved: string[]; missing: string[] }> {
  const clean = [...new Set((names || []).map((n) => String(n ?? '').trim()).filter(Boolean))]
  const parts: string[] = []
  const resolved: string[] = []
  const missing: string[] = []
  for (const name of clean) {
    const s = await getSkill(name)
    const template = String(s?.template ?? '').trim()
    if (!template) {
      missing.push(name)
      continue
    }
    parts.push(`【技能 ${name}】\n${template}`)
    resolved.push(name)
  }
  return { prompt: parts.join('\n\n'), resolved, missing }
}

/**
 * 启停技能：本地即时生效 + 落盘名单（`settings/skills-state.json`）。
 * 内置/扩展技能没有正文文档，同样靠这份名单持久化（原先只在浏览器 localStorage 里）。
 */
export async function setSkillEnabled(name: string, enabled: boolean): Promise<void> {
  const s = skills.value.find((x) => x.name === name)
  if (!s) return
  s.enabled = enabled
  persist()
  noteSync(await skillsApi(`/api/skills/${encodeURIComponent(name)}`, { method: 'PATCH', body: { enabled } }))
}

// ─── 技能分组（2026-10-24 分组 UI 收尾；后端口在 routes-skills，存储面 SkillState.groups）──

/** 写一个分组（members 原样上盘，服务端归一）；del=true 解散该组 */
export async function saveSkillGroup(name: string, members: string[], del = false): Promise<SkillOp> {
  const gname = String(name || '').trim()
  if (!gname) return { ok: false, rejected: true, error: '组名不能为空' }
  const r = await skillsApi('/api/skills/groups', { method: 'POST', body: del ? { name: gname, delete: true } : { name: gname, skills: members } })
  if (r.ok) {
    if (del) delete skillGroups.value[gname]
    else skillGroups.value[gname] = [...new Set(members.map((m) => String(m || '').trim()).filter(Boolean))]
  }
  return r
}

/** 成组启用/停用：本地镜像即时生效（与单技能启停同语义），再落盘成组口 */
export async function enableSkillGroup(name: string, enabled: boolean): Promise<SkillOp> {
  const gname = String(name || '').trim()
  const members = skillGroups.value[gname]
  if (!Array.isArray(members)) return { ok: false, rejected: true, error: `分组「${gname}」不存在` }
  for (const n of members) {
    const s = skills.value.find((x) => x.name === n)
    if (s) s.enabled = enabled
  }
  persist()
  const r = await skillsApi(`/api/skills/groups/${encodeURIComponent(gname)}/enable`, { method: 'POST', body: { enabled } })
  if (!r.ok) {
    // 落盘失败：回滚本地镜像，别让「屏幕上是开的、盘上是关的」过夜
    for (const n of members) {
      const s = skills.value.find((x) => x.name === n)
      if (s) s.enabled = !enabled
    }
    persist()
  }
  return r
}

/** 重新扫描扩展目录 (Y7 热加载: 新增文件后调用即可生效) */

/**
 * 技能模板渲染: 模板已带引导语与换行, 用户随后继续输入正文,
 * 故直接以模板为前缀; 无模板的远程/扩展技能退化为 `/name `。
 */
function renderSkillPrompt(skill: Skill, userText = ''): string {
  return (skill.template || `/${skill.name} `) + userText
}

// ─── Y7.3: SkillRegistry 自扩展（模型可调 skill 工具，对齐 DeepSeek harness tool-skill） ──
// 把技能注册表暴露为 OpenAI 兼容 function tools；execSkillTool 提供统一调用契约
// （本技能即提示词模板，调用结果返回模板/描述供模型使用；真正 tool_calls 回环留待模型循环接入）。

/** 生成 OpenAI function tools 定义（供 LLM 携带, 模型可选调） */
function listSkillTools() {
  return skills.value.filter((s) => s.enabled && inAgentScope(s.name)).map((s) => ({
    type: 'function',
    function: {
      name: s.name,
      description: s.description || `执行技能 ${s.name}`,
      parameters: {
        type: 'object',
        properties: { input: { type: 'string', description: '技能执行所需的用户输入' } },
        required: [],
      },
    },
  }))
}

/** 统一调用契约：解析并执行技能工具，返回工具输出（扩展会真正加载拿模板）。 */
async function execSkillTool(name: string, args: { input?: string } = {}): Promise<string> {
  const s = await getSkill(name)
  if (!s) throw new Error(`SkillRegistry: 未知技能 "${name}"`)
  if (!s.enabled) throw new Error(`SkillRegistry: 技能 "${name}" 未启用`)
  // : 越权守卫 —— 不在当前助手技能范围内一律拒绝（作用域是硬边界，不是提示）
  if (!inAgentScope(s.name)) throw new Error(`SkillRegistry: 技能 "${name}" 不在当前助手的技能范围内`)
  const input = (args && args.input) || ''
  const rendered = renderSkillPrompt(s, input)
  return rendered.trim() ? rendered : (s.description || name)
}
