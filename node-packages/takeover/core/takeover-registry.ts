/**
 * takeover-registry.ts — 接管者登记处（，落盘单点）
 * ============================================================================
 * 为什么要这张表：接管者「是谁」此前是每次请求里自报的一个字符串，服务器不记 ——
 * 于是「Workbuddy」每轮都要重填名字，而「豆包自称是 Workbuddy」也没人防。
 * 用户 2026-09-29 把这件事说成两条：「注册后直接就在那个」+「已经注册的 Agent 能自己续他
 * 自己的约…他不可能去续约其他人的」。登记一次 + 一次性口令，把「他自己」变成一个可核对的东西。
 *
 * 三条边界写在这里，别让下一个人以为这张表管得比它管的宽：
 * ① **口令只存 sha256**，明文只在登记成功那一次响应里出现。没有找回口 —— 造一个「凭 id 换回口令」
 *    的路，就是把 批评过的「身份即凭据」重新请回来；口令丢了就重新登记一次。
 * ② 它管的是**接管面上**的动作：续自己的约 / 借她的口在群里发言 / 主动发起 / 能占多久 /
 *    能用哪些模式。`/api/agent/tool` **不看这张表**（判据在 runtime/agent/tool-perms.ts，
 *    对身份无感）⇒ 这里配的档案拦不住「他让她自己干活」，那仍归助手档案的 `tools.allow`
 *    与危险闸（b / / ）。界面与手册必须把这句话说全，不许只说前一半。
 * ③ 文档落 `data/memory-state/takeover-registry.json`，被 `.gitignore` 的 `data/*` 罩住。
 *    **口令类东西绝不进 `data/agents/<id>/config.json`** —— 那份档案是入库上云的（§2.2 订正过）。
 */
import crypto from 'node:crypto'
import { MEMORY_STATE_ROOT } from '../../../src/core-runtime-data.ts'
// 读走 `readState`（纯读不播种）：一次 GET 不该在盘上造出一个文档；写才落盘。
import { readState, persistState } from '../../memory/core/memory-state-store.ts'
import { isJunkControllerName } from './takeover.ts'
import { takeoverModeRefusal, takeoverModeSpec, type TakeoverModeId } from './takeover-modes.ts'
/** 落盘域名（memory-state-store 的白名单形状：a-z0-9-） */
const DOMAIN = 'takeover-registry'

const NAME_MAX = 80
const KIND_MAX = 32
/** 备注是给人看的，不是给人写小作文的：超了这个长度就拒并点名（悄悄截断会让人以为写完） */
const NOTE_MAX = 200
/** 全局硬顶（秒）。内核 `MAX_TTL_MS` 也是 2 小时，这里再夹一层是**档案档**的上限 ——
 *  不能让人把自己登记成「我可以占一整天」，那等于把硬顶挪到可编辑的位置。 */
const GLOBAL_MAX_TTL_SECONDS = 2 * 60 * 60
/** 口令字节数（base64url 后 32 字符）—— 只给一次的东西，短了会被撞 */
const TOKEN_BYTES = 24

/** 档案里可以配的四键（**白名单即语义**：名单外的键一律拒并点名，不静默收下） */
const PROFILE_KEYS = [
  'maxTtlSeconds', 'defaultTtlSeconds', 'defaultMode', 'allowModes', 'allowGroupSend', 'allowInitiate',
] as const

export interface TakeoverControllerProfile {
  /** 他一次最多能占这位助手多久（秒）—— acquire/renew 的 ttl 先过这一层再进内核硬顶 */
  maxTtlSeconds?: number
  /** 他没带 ttlSeconds 时按这个给（秒） */
  defaultTtlSeconds?: number
  /** 他没带 mode 时按这个给（必须也是 allowModes 里的） */
  defaultMode?: TakeoverModeId
  /** 他允许用哪些接管模式；名单外 ⇒ acquire 拒（400，填错了） */
  allowModes?: TakeoverModeId[]
  /** 能不能以她的名义在群里发言（真拦在 routes-channels 的代发判据里） */
  allowGroupSend?: boolean
  /** 能不能不请自来（`initiate:true` 的主动发起；真拦在出件箱入队之前） */
  allowInitiate?: boolean
}

/** 盘上一条登记 */
export interface RegisteredController {
  id: string
  name: string
  kind: string
  /** 用户给的备注（这位是谁、干什么活的）—— 与 name 分开：名字是要被喊的，备注是给人记的 */
  note?: string
  /**
   * 登记口那一格「软件名」（用户 2026-10-22：「由哪个软件来接管，就报上该软件的接管名作为注册名」）。
   * 存原文（折过版本号的那份），id 由它现算 ⇒ 同一个软件的第二、第三次登记落回同一条记录。
   */
  app?: string
  /** 软件版本（只作读数，不参与 id —— 「无论哪个版本都算同一个注册」） */
  version?: string
  /** **口令不落明文**，只落这个；任何读口都不外带（界面拿不到它就拿不到凭据） */
  tokenHash: string
  createdAt: number
  updatedAt: number
  lastAcquiredAt: number
  /**
   * 他报这个 id 接手的次数（带口令与只报 id 都算 —— 这是**一条读数，不是一条凭据**）。
   * 界面 ② 行「接管过 N 次」读它；刻意不去区分「真凭据」与「只报了 id」，因为那会让用户
   * 自己从界面发起的那几次永远是 0，等于这条读数只统计别人不统计他。
   */
  acquireCount: number
  profile: TakeoverControllerProfile
}

/** 面向界面/响应的外观：逐键构造，防止将来加字段时顺手把 tokenHash 漏出去 */
export type ControllerView = Pick<
  RegisteredController,
  'id' | 'name' | 'kind' | 'note' | 'app' | 'version' | 'createdAt' | 'updatedAt' | 'lastAcquiredAt' | 'acquireCount'
> & { profile: TakeoverControllerProfile }

export type RegistryResult<T = unknown> =
  | ({ ok: true } & T)
  | { ok: false; reason: string; badRequest?: boolean }

type RegistryDoc = { controllers: Record<string, RegisteredController> }

/** 读盘（每次现读：这张表可能同时被界面与外部进程改，缓存一份 = 又一次「内存陈旧覆盖」，/） */
function readDoc(): RegistryDoc {
  const raw = readState(MEMORY_STATE_ROOT, DOMAIN)
  const controllers = (raw && typeof raw === 'object' && raw.controllers && typeof raw.controllers === 'object')
    ? raw.controllers as Record<string, RegisteredController>
    : {}
  // 手改档防御：非对象条目、缺 id 的一律当没有这个人（绝不带着半截登记去判权限）
  const clean: Record<string, RegisteredController> = {}
  for (const [k, v] of Object.entries(controllers)) {
    if (!v || typeof v !== 'object' || typeof v.tokenHash !== 'string' || !String(v.name || '').trim()) continue
    const fixed = readNote(v.note)
    clean[String(k)] = {
      ...v,
      id: String(k),
      // 手改档防御：计数与时刻只认有限非负数，其余归 0（界面「接管过 N 次」不许 NaN 上屏）
      acquireCount: Math.max(0, Math.floor(Number(v.acquireCount) || 0)),
      lastAcquiredAt: Math.max(0, Math.floor(Number(v.lastAcquiredAt) || 0)),
      profile: sanitizeProfile(v.profile || {}).profile,
    }
    if (fixed) clean[String(k)].note = fixed
    else delete clean[String(k)].note
  }
  return { controllers: clean }
}

function writeDoc(doc: RegistryDoc): void {
  persistState(MEMORY_STATE_ROOT, DOMAIN, { controllers: doc.controllers })
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(String(token)).digest('hex')
}

/** 定长比较（长度不同直接否；不给「前缀对上了」留余地） */
function hashEquals(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf-8')
  const bb = Buffer.from(b, 'utf-8')
  if (ba.length !== bb.length) return false
  return crypto.timingSafeEqual(ba, bb)
}

/** 名字与内核 acquire 那条同一口径（内部空白折叠成单空格），不许拿软件名当名字 */
function normalizeName(raw: unknown): { name?: string; reason?: string } {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (!name) return { reason: '接管者必须有 name（界面与审计都要能指出是谁在接管）' }
  if (name.length > NAME_MAX) return { reason: `name 超过 ${NAME_MAX} 字符 —— 写你 agent 的本名，不是自我介绍` }
  if (isJunkControllerName(name)) {
    return { reason: `name「${name}」是软件/工具名 —— 请写你自己 agent 的名字（界面与审计都要能指出是谁在接管）` }
  }
  return { name }
}

/**
 * 备注（**写侧**）：给长了就拒并点名 —— 悄悄截断等于让他以为那段说明写进去了。
 * 空串 = 删备注（界面上留个空引号比没有更难看）。
 */
function normalizeNote(raw: unknown): { note?: string; reason?: string } {
  if (raw === undefined || raw === null) return {}
  const note = String(raw).replace(/\s+/g, ' ').trim()
  if (!note) return { note: '' }
  if (note.length > NOTE_MAX) return { reason: `备注 ${note.length} 字符，超过 ${NOTE_MAX} 上限 —— 这是给人记的一行话，不是文档` }
  return { note }
}

/** **读侧**（手改档）：不炸界面，但也不静默 —— 截了就在文中留一个「截断」标记 */
function readNote(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const note = raw.replace(/\s+/g, ' ').trim()
  if (!note) return undefined
  return note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX)}…（截断）` : note
}

/** id 的形状：能当键、不能穿越、可读（用户会把它写进自己的配置里） */
const ID_SHAPE = /^[a-z0-9][a-z0-9_.-]{1,63}$/

function newControllerId(): string {
  return `ctrl_${crypto.randomBytes(4).toString('hex')}`
}

/**
 * 档案消毒（**唯一一份**）：名单外的键、越界的数值、非注册/未接线的模式一律拒并点名。
 * 返回 rejected 而不是悄悄丢掉：他以为自己配了「不许群聊发言」而实际没生效，
 * 比配错更坏（§1.6「写的必须是真的」）。
 */
function sanitizeProfile(raw: unknown): { profile: TakeoverControllerProfile; rejected: string[] } {
  const profile: TakeoverControllerProfile = {}
  const rejected: string[] = []
  if (raw === undefined || raw === null) return { profile, rejected }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { profile, rejected: ['profile 必须是对象'] }
  }
  const src = raw as Record<string, unknown>
  for (const k of Object.keys(src)) {
    if (!(PROFILE_KEYS as readonly string[]).includes(k)) {
      rejected.push(`未知档案键「${k}」（可用：${PROFILE_KEYS.join(' / ')}）`)
    }
  }
  const secs = (k: string): number | undefined => {
    if (src[k] === undefined || src[k] === null || src[k] === '') return undefined
    const n = Number(src[k])
    if (!Number.isFinite(n) || n <= 0 || n > GLOBAL_MAX_TTL_SECONDS) {
      rejected.push(`${k}=${String(src[k])} 不是 1..${GLOBAL_MAX_TTL_SECONDS} 的秒数`)
      return undefined
    }
    return Math.floor(n)
  }
  const m1 = secs('maxTtlSeconds'); if (m1 !== undefined) profile.maxTtlSeconds = m1
  const d1 = secs('defaultTtlSeconds'); if (d1 !== undefined) profile.defaultTtlSeconds = d1
  const bool = (k: string): boolean | undefined => {
    if (src[k] === undefined || src[k] === null) return undefined
    if (typeof src[k] !== 'boolean') { rejected.push(`${k} 必须是 true/false（收到 ${JSON.stringify(src[k])}）`); return undefined }
    return src[k] as boolean
  }
  const gs = bool('allowGroupSend'); if (gs !== undefined) profile.allowGroupSend = gs
  const gi = bool('allowInitiate'); if (gi !== undefined) profile.allowInitiate = gi
  if (src.defaultMode !== undefined && src.defaultMode !== null && String(src.defaultMode) !== '') {
    const r = takeoverModeRefusal(src.defaultMode)
    if (r) rejected.push(`defaultMode 不合格：${r}`)
    else profile.defaultMode = takeoverModeSpec(src.defaultMode).id
  }
  if (src.allowModes !== undefined && src.allowModes !== null) {
    if (!Array.isArray(src.allowModes)) rejected.push('allowModes 必须是数组')
    else {
      const bad: string[] = []
      const list: TakeoverModeId[] = []
      for (const m of src.allowModes) {
        const r = takeoverModeRefusal(m)
        if (r) bad.push(String(m))
        else if (!list.includes(takeoverModeSpec(m).id)) list.push(takeoverModeSpec(m).id)
      }
      if (bad.length) rejected.push(`allowModes 里有不合格项：${bad.join(' / ')}（名单外的模式他一律用不了，所以宁可现在拒）`)
      else if (!list.length) rejected.push('allowModes 不能是空数组（那等于他谁也用不了 —— 要收窄请点名至少一个模式）')
      else profile.allowModes = list
    }
  }
  // defaultMode 必须在 allowModes 里，否则「缺省 = 一个他被禁止的模式」这种形状会让他自己的登记把自己锁死
  if (profile.defaultMode && profile.allowModes && !profile.allowModes.includes(profile.defaultMode)) {
    rejected.push(`defaultMode=${profile.defaultMode} 不在 allowModes（${profile.allowModes.join('/')}）里`)
    delete profile.defaultMode
  }
  return { profile, rejected }
}

/**
 * 软件名 → 登记身份（用户 2026-10-22：「只要是那个接管软件，无论它是哪一个版本，都算同一个注册」）。
 * 折法一条：**尾随的版本号脱掉**（`Qoder 1.9.3` / `Qoder v1.9` / `Qoder` → 同一条），
 * 剩下的按 id 形状折（小写、非 [a-z0-9._-] 折成 `-`）。纯中文这类折不出 ASCII 的名字
 * 走稳定哈希（`app-<10 位>`）—— 同一名字每次算出来都一样，不会「每次接管另起名」。
 */
export function controllerIdOfApp(app: unknown): { id: string; name: string } | { reason: string } {
  const raw = String(app ?? '').replace(/\s+/g, ' ').trim()
  if (!raw) return { reason: 'app（接管软件名）不能为空 —— 报你所在的软件，例如 "Qoder" / "Trae" / "Claude Code"' }
  if (raw.length > NAME_MAX) return { reason: `软件名太长（${raw.length} > ${NAME_MAX}）` }
  const name = raw.replace(/\s*[vV]?\d+(\.\d+)*\s*$/, '').trim() || raw
  const slug = name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  const id = slug.length >= 2
    ? slug
    : `app-${crypto.createHash('sha1').update(name.toLowerCase()).digest('hex').slice(0, 10)}`
  return { id, name }
}

/** 登记一位接管者。口令**只在这次响应里出现一次**，盘上只有哈希 —— 丢了没有找回口（见头注①）。 */
export function registerController(inp: {
  name?: unknown; kind?: unknown; id?: unknown; note?: unknown; profile?: unknown
  app?: unknown; version?: unknown
}): RegistryResult<{ controller: ControllerView; token: string | null; existing?: boolean }> {
  const { profile, rejected } = sanitizeProfile(inp?.profile)
  if (rejected.length) return { ok: false, reason: `档案被拒：${rejected.join(' ; ')}`, badRequest: true }
  const doc = readDoc()
  const at = Date.now()
  const note = normalizeNote(inp?.note)
  if (note.reason) return { ok: false, reason: note.reason, badRequest: true }
  // ── 报软件名那条路（新缺省）：id 由软件名现算 ⇒ 同一软件重复登记落回同一条记录 ──
  // 判「有没有这一格」用 trim 前的原文：`app:"  "` 是**填错了的 app**，该点名 app，
  // 而不是掉回旧形状回一句「必须有 name」（那会把人指到错的那一格去）。
  if (inp?.app !== undefined && inp?.app !== null && String(inp.app) !== '') {
    const folded = controllerIdOfApp(inp.app)
    if ('reason' in folded) return { ok: false, reason: folded.reason, badRequest: true }
    const version = String(inp?.version ?? '').replace(/\s+/g, ' ').trim().slice(0, 32)
    const held = doc.controllers[folded.id]
    if (held) {
      if (!held.app) {
        // 这条 id 是别人手工挑的（旧形状）—— 不许拿软件名去顶掉一个已存在的身份
        return { ok: false, reason: `登记 id「${folded.id}」已被一条非软件登记占用，请走 PATCH 或换名`, badRequest: true }
      }
      // 沿用原记录：口令**不再发第二次**（发第二次就等于把「只给一次」那句话作废）
      if (version) held.version = version
      held.updatedAt = at
      if (note.note) held.note = note.note
      writeDoc(doc)
      return { ok: true, controller: toView(held), token: null, existing: true }
    }
    const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url')
    const entry: RegisteredController = {
      id: folded.id, name: folded.name,
      kind: String(inp?.kind ?? 'app').replace(/\s+/g, ' ').trim().slice(0, KIND_MAX) || 'app',
      tokenHash: hashToken(token), createdAt: at, updatedAt: at, lastAcquiredAt: 0, acquireCount: 0,
      profile, app: folded.name,
    }
    if (version) entry.version = version
    if (note.note) entry.note = note.note
    doc.controllers[entry.id] = entry
    writeDoc(doc)
    return { ok: true, controller: toView(entry), token }
  }
  // ── 旧形状（只报名字 / 自挑 id）照旧能用：界面「我自己登记一次」那条口走的就是这里 ──
  const name = normalizeName(inp?.name)
  if (name.reason) return { ok: false, reason: name.reason, badRequest: true }
  const kind = String(inp?.kind ?? '').replace(/\s+/g, ' ').trim().slice(0, KIND_MAX) || 'rest'
  let id = String(inp?.id ?? '').trim().toLowerCase()
  if (id && !ID_SHAPE.test(id)) {
    return { ok: false, reason: `id「${id}」形状不合格（只用小写字母、数字与 . _ -，2-64 位；留空则由系统给一个）`, badRequest: true }
  }
  if (!id) {
    do { id = newControllerId() } while (doc.controllers[id])
  } else if (doc.controllers[id]) {
    // 同 id 重复登记**不覆盖**：覆盖了旧口令就失效，而那位正拿着旧口令干活的人不会知道
    return { ok: false, reason: `接管者 id「${id}」已登记（要改名字或档案请走 PATCH，要换口令请 DELETE 后重登）`, badRequest: true }
  }
  const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url')
  const entry: RegisteredController = {
    id, name: name.name!, kind, tokenHash: hashToken(token),
    createdAt: at, updatedAt: at, lastAcquiredAt: 0, acquireCount: 0, profile,
  }
  // 校验过就得真落盘 —— 只在上面验它、这里不写它，就是「他以为自己写了备注」那种假话
  if (note.note) entry.note = note.note
  doc.controllers[id] = entry
  writeDoc(doc)
  return { ok: true, controller: toView(entry), token }
}

/** 清单（**不含 tokenHash**），按登记时间升序 —— 先登记的排前面，界面读数才稳定 */
export function listControllers(): ControllerView[] {
  return Object.values(readDoc().controllers)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(toView)
}

export function controllerView(id: string): ControllerView | null {
  const e = readDoc().controllers[String(id || '').trim().toLowerCase()]
  return e ? toView(e) : null
}

/**
 * 口令核对（**唯一谓词口**）：续期、以登记身份接管、改档案前自证都要走这里。
 * 拒因刻意不回「口令不对还是没这个人」的区分 —— 那种区分只在枚举时有用，
 * 而对一个已经能打到这台后端的进程没有防护价值（一把 `Bearer mock` 的既成事实，§2.12）。
 */
export function verifyController(id: unknown, token: unknown): { ok: boolean; entry?: RegisteredController; reason?: string } {
  const cid = String(id ?? '').trim().toLowerCase()
  const tk = String(token ?? '')
  if (!cid || !tk) return { ok: false, reason: '按登记身份操作必须同时带 controllerId 与 token' }
  const entry = readDoc().controllers[cid]
  if (!entry) return { ok: false, reason: `未登记的接管者 id「${cid}」（先 POST /api/takeover/controllers 登记一次）` }
  if (!hashEquals(entry.tokenHash, hashToken(tk))) return { ok: false, reason: `口令与登记「${cid}」不匹配 —— 口令只在登记那一次给过，没有找回口` }
  return { ok: true, entry }
}

/**
 * 记一次「他来过」并计数（acquire 成功即点）——界面上「最近使用」与「接管过 N 次」读的就是这两个。
 * 报了登记 id 的都算（带口令与只报 id 都一样）：这是**读数**不是凭据，见 `acquireCount` 的注释。
 */
export function touchAcquired(id: string): void {
  const doc = readDoc()
  const e = doc.controllers[String(id || '')]
  if (!e) return
  e.lastAcquiredAt = Date.now()
  e.acquireCount = (Number(e.acquireCount) || 0) + 1
  e.updatedAt = e.lastAcquiredAt
  writeDoc(doc)
}

/**
 * 改一条登记（**唯一写口**）：显示名、备注、档案三样，给哪样改哪样。
 *
 * 为什么改名归用户而登记不归：登记是接管者自己那侧的动作（他拿口令），而「他在界面上
 * 叫什么、我怎么认出他」是用户的地盘（他 2026-09-29：「已经登记上去的接管者，可以给用户
 * 进行改名或备注」）。改名走 `normalizeName` ⇒ 软件名照样被拒，这一格不是自由文本框。
 *
 * **改名不改 id**：id 是归属与分色的键，换 id 等于把正在进行的接管变成别人接的。
 */
export function patchController(id: string, patch: {
  name?: unknown; note?: unknown; profile?: unknown
}): RegistryResult<{ controller: ControllerView; changed: string[] }> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, reason: 'PATCH 必须是一个对象（可给 name / note / profile）', badRequest: true }
  }
  const keys = ['name', 'note', 'profile'].filter((k) => (patch as Record<string, unknown>)[k] !== undefined)
  if (!keys.length) {
    // 「什么都没改」回一次 ok:true 就是假成功 —— 调用方会以为名字生效了
    return { ok: false, reason: '没有要改的东西：name / note / profile 至少给一个', badRequest: true }
  }
  const doc = readDoc()
  const e = doc.controllers[String(id || '')]
  if (!e) return { ok: false, reason: `没有这位登记接管者：${id}`, badRequest: true }
  let renamed: string | undefined
  if (keys.includes('name')) {
    const n = normalizeName(patch.name)
    if (n.reason) return { ok: false, reason: n.reason, badRequest: true }
    renamed = n.name
  }
  let noteOut: { note?: string; reason?: string } | undefined
  if (keys.includes('note')) {
    noteOut = normalizeNote(patch.note)
    if (noteOut.reason) return { ok: false, reason: noteOut.reason, badRequest: true }
  }
  if (keys.includes('profile')) {
    const { profile, rejected } = sanitizeProfile(patch.profile)
    if (rejected.length) return { ok: false, reason: `档案被拒：${rejected.join(' ; ')}`, badRequest: true }
    e.profile = profile
  }
  if (renamed !== undefined) e.name = renamed
  if (noteOut) { if (noteOut.note) e.note = noteOut.note; else delete e.note }
  e.updatedAt = Date.now()
  writeDoc(doc)
  return { ok: true, controller: toView(e), changed: keys }
}

/**
 * 撤销登记。口令立即失效，但**已发出的租约不受影响**（那条约的凭据是 leaseId，
 * 而解除它的权力本来就在人类手上）—— 这句话界面必须说，否则「删除」看着像能把人踢出去。
 */
export function removeController(id: string): RegistryResult<{ removed: ControllerView }> {
  const doc = readDoc()
  const e = doc.controllers[String(id || '')]
  if (!e) return { ok: false, reason: `没有这位登记接管者：${id}`, badRequest: true }
  delete doc.controllers[String(id || '')]
  writeDoc(doc)
  return { ok: true, removed: toView(e) }
}

/** 逐键构造（不用 delete/omit：那会在别人加字段时把新字段一起放出去） */
function toView(e: RegisteredController): ControllerView {
  return {
    id: e.id, name: e.name, kind: e.kind, note: e.note, app: e.app, version: e.version,
    createdAt: e.createdAt, updatedAt: e.updatedAt, lastAcquiredAt: e.lastAcquiredAt,
    acquireCount: Number(e.acquireCount) || 0,
    profile: sanitizeProfile(e.profile || {}).profile,
  }
}

/**
 * 面向界面/推送的接管视图 = 内核视图 + 登记表里的**当前显示名**（改名即时生效的那一步）。这是仓里
 * 唯一允许被 HTTP/WS 层调用的「读接管状态」口 —— 裸 `takeovers.viewOf(` 一律不许出现在它外面，
 * 否则就有第二条路把旧名字发出去（锁：src/mock 里裸调用只许出现在本函数体内）。
 * 盖在出口而不改租约：`lease.controller.name` 是接管那一刻的快照、事后唯一能指出「当时是谁借她的
 * 口」的凭据（takeover.ts 头注立它就是这个理由）；改名是「他现在叫什么」，不是「当时是谁」——
 * 盘上历史一字不动，只有视图换称呼。只覆盖 `controllerName` 不动 `controllerId`：id 是分色键与
 * 归属键，跟着改名走就会把同一个人的约算成两个人。
 */
export function viewTakeover<V extends { controllerId?: string; controllerName?: string }>(
  store: { viewOf(id: string): V }, id: string,
): V {
  const view = store.viewOf(id)
  if (!view || !view.controllerId) return view
  const reg = readDoc().controllers[String(view.controllerId)]
  return reg ? { ...view, controllerName: reg.name } : view
}

/**
 * 档案档夹秒数（**四键里 ttl 那一键的唯一消费口**）：调用方给的 ttl 先过这一层，
 * 再交给内核夹硬顶。没配档案 = 不限制（与 `tools.allow` 同一口径：默认不收紧，
 * 反过来会把存量未登记的接管者当场锁死 = 静默回归）。
 */
export function clampToProfileSeconds(profileTtl: unknown, requestedSeconds: unknown): number | undefined {
  const req = Number(requestedSeconds)
  const cap = Number(profileTtl)
  const has = Number.isFinite(req) && req > 0
  if (!Number.isFinite(cap) || cap <= 0) return has ? req : undefined
  return has ? Math.min(Math.floor(req), Math.floor(cap)) : Math.min(GLOBAL_MAX_TTL_SECONDS, Math.floor(cap))
}
