/**
 * agent-store.ts — 助手信息目录化落盘存储层（mock/server.ts 接线，本层可单测）
 * ============================================================================
 * （数据本地化 F）：助手元数据/配置曾住 `data/agents.json` +
 * `data/agent-configs.json` 两个扁平整包（workflow-store 升级前同款形态）→
 * 升级为「每个助手一个家」——与 knowledge/skills/memory 等同住 `data/agents/<id>/`：
 *   data/agents/<id>/agent.json    元数据（id/name/englishName/yuan/isPrimary/chatModel）
 *   data/agents/<id>/config.json   详细配置（agent 块 + identity/ishiki/pins/记忆/技能/…）
 * 启动语义（对齐 workflow/knowledge-store）：目录有文档 → 文档为真相源（删除不复活）；
 * 无文档而 legacy 整包在 → 自动拆分迁移、整包改名 *.migrated；两者皆无 → 回退种子。
 * 助手 id 可来自用户输入，进目录名前必须过安全化（防 `..`/分隔符穿越）。
 * S3（V4）：本层再加**整档案导出包 / 导入落盘**（`buildAgentBundle`/`applyAgentBundle`）
 * —— 档案 + 配置 + 头像字节 + 私有知识库 md 一并成包，导入按英文名撞车自动改派，两端对称。
 * S4（V5）：再加**双文档孤儿键归一**（`normalizeAgentDoc`）—— 同一字段曾在
 * `config` 顶层与 `config.agent` 各存一份、`agent.json` 里还 duplicated 一份 style，
 * 读侧已只认 `agent` 块，故启动扫描与每次写盘都过这一唯一归一点并就地回写（变更清单交调用方打日志）。
 */

import fs from 'node:fs'
import pathMod from 'node:path'
import { AGENT_HOME_ROOT, AGENT_SUBDIRS, ensureDir, agentAvatarDir, mediaAbsOf, mediaUrlPath } from '../../../src/core-runtime-data.ts'
import { safeKbFilename, writeKbDoc } from '../../kb/core/kb-knowledge-store.ts'
import { safeFileSegment } from '../../../src/core-fs-segment.ts'
// identity 的取数/派生唯一口径（：盘上有对象形状的 identity，旧写法各自 String() 会漂）
import { signatureOf } from './agent-identity.ts'
import { deriveAgentId, englishNameOfAgentDoc, slugOf } from './agent-id.ts'
// 原子写那一句只有一份：./atomic-write.ts（tmp 命名 .tmp-<pid>-<ts> 是各 store 跳半截产物认的那一种）
import { writeAtomic } from '../../../src/core-atomic-write.ts'
export interface AgentDoc {
  meta: Record<string, unknown>
  config: Record<string, unknown>
}

/* ══ S4（V5）：助手双文档孤儿键归一 ═══════════════════════════════ */

/**
 * 历史上同一字段存在两份真相：`config.json` 顶层与 `config.agent` 块各写一份
 * （只清了 `style` 一个键），`agent.json` 里还躺着 `style`/`homeFolder`。
 * 任一处单独写就会漂移，表现为「设置页改了、右栏还是旧值」这类观感 bug。
 * 读侧（`agentProfileView`）已收口成**只认 `agent` 块**、签名进一步由 `identity` 首行派生
 * → 顶层/元数据里那几份成了零消费方的死数据。
 *
 * `normalizeAgentDoc` 是唯一归一点，写侧（`writeAgentDoc`）与读侧（`scanAgentHomes`
 * 启动扫描）都过它；`normalizeAgentConfig` 是它的配置半段，供 server 维护内存态时复用：
 *   - `agent` 块缺该字段时先把孤儿值**搬进去**（agent 块已有值则胜出，不覆盖）；
 *   - 孤儿键一律删除；
 *   - `signature` 只审计不搬家（读侧已改派生，搬进 agent 块只会再长出一个新孤儿）。
 * 纯函数：无变更时 `changed=false` 且原样返回入参引用，调用方据此跳过回写。
 */
const ORPHAN_TOP_KEYS = ['name', 'yuan', 'chatModel', 'style', 'signature', 'homeFolder'] as const

function hasValue(v: unknown): boolean {
  if (v === undefined || v === null) return false
  if (typeof v === 'string') return v.trim() !== ''
  if (Array.isArray(v)) return v.length > 0
  if (isPlainRecord(v)) return Object.keys(v).length > 0
  return true
}

export function normalizeAgentConfig(config: Record<string, unknown>): {
  config: Record<string, unknown>
  changed: boolean
  changes: string[]
} {
  const hits = ORPHAN_TOP_KEYS.filter((k) => k in config)
  if (!hits.length) return { config, changed: false, changes: [] }
  const out: Record<string, unknown> = { ...config }
  const agent: Record<string, unknown> = isPlainRecord(config.agent) ? { ...config.agent } : {}
  const changes: string[] = []
  for (const k of hits) {
    const legacy = config[k]
    if (k === 'signature') {
      // 签名现由 identity 首行派生：同值 = 纯冗余，不同值 = 旧值过期，两种都删，只回报差异供启动日志审计
      // 派生实现只此一处转发（`signatureOf` 在 lib/agent-identity.ts）——曾在本文件内联抄过一份
      const derived = signatureOf(config.identity)
      changes.push(hasValue(legacy) && String(legacy).trim() !== derived ? 'drop:signature(≠identity首行)' : 'drop:signature')
      delete out[k]
      continue
    }
    if (!hasValue(agent[k]) && hasValue(legacy)) {
      agent[k] = legacy
      changes.push(`agent.${k}<-${k}`)
    } else {
      changes.push(`drop:${k}`)
    }
    delete out[k]
  }
  out.agent = agent
  return { config: out, changed: true, changes }
}

/**
 * 双文档归一（`agent.json` + `config.json`）：先走配置半段，再清元数据侧的两处重复 ——
 *   - `meta.homeFolder`：恒为 null 且全仓零消费方（唯一出现处是 `Agent` 类型声明）→ 删；
 *   - `meta.style`：`config.agent.style` 的历史双份（花名册类型里没有该字段，无人读）→
 *     `agent.style` 缺失时先搬过去，再删。
 */
export function normalizeAgentDoc(
  meta: Record<string, unknown>,
  config: Record<string, unknown>,
): { meta: Record<string, unknown>; config: Record<string, unknown>; changed: boolean; changes: string[] } {
  const cfg = normalizeAgentConfig(config)
  const changes = [...cfg.changes]
  let out = meta
  if ('homeFolder' in meta) {
    if (out === meta) out = { ...out }
    delete out.homeFolder
    changes.push('meta.drop:homeFolder')
  }
  if ('style' in meta) {
    const agent = (isPlainRecord(cfg.config.agent) ? cfg.config.agent : {}) as Record<string, unknown>
    if (!hasValue(agent.style) && hasValue(meta.style)) {
      agent.style = meta.style
      changes.push('agent.style<-meta.style')
    } else {
      changes.push('meta.drop:style')
    }
    if (out === meta) out = { ...out }
    delete out.style
    cfg.config = { ...cfg.config, agent }
  }
  // 头像单源：agent.json 的 yuan（名册/列表读）与 config.agent.yuan（档案/编辑读）必须恒等。
  // 两处都读、任一漂移 ⇒ 同一助手在名册与编辑里各显各的头像。规则：以 config.agent.yuan
  // 为准（头像上传 handler 与 PUT /config 都写这一格，它是详情真相源），缺则回退元数据侧；
  // 然后两侧同步成同一值。这样所有落盘都走同一值，杜绝两套数据。
  const agentBlock = isPlainRecord(cfg.config.agent) ? cfg.config.agent : {}
  const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
  const metaName = s(meta.name), cfgName = s(agentBlock.name)
  const metaYuan = s(meta.yuan), cfgYuan = s(agentBlock.yuan)
  const metaModel = s(meta.chatModel), cfgModel = s(agentBlock.chatModel)
  if (
    metaName !== cfgName ||
    metaYuan !== cfgYuan ||
    metaModel !== cfgModel
  ) {
    if (out === meta) out = { ...out }
    const pick = (m: string | null, c: string | null) => (c ?? m)
    if (metaName !== cfgName) out.name = pick(metaName, cfgName)
    if (metaYuan !== cfgYuan) out.yuan = pick(metaYuan, cfgYuan)
    if (metaModel !== cfgModel) out.chatModel = pick(metaModel, cfgModel)
    const nextAgent = { ...agentBlock }
    if (metaName !== cfgName) nextAgent.name = cfgName ?? metaName
    if (metaYuan !== cfgYuan) nextAgent.yuan = cfgYuan ?? metaYuan
    if (metaModel !== cfgModel) nextAgent.chatModel = cfgModel ?? metaModel
    cfg.config = { ...cfg.config, agent: nextAgent }
    if (metaName !== cfgName) changes.push('name.meta<-config')
    if (metaYuan !== cfgYuan) changes.push('yuan.meta<-config')
    if (metaModel !== cfgModel) changes.push('chatModel.meta<-config')
    if (metaName !== cfgName || metaYuan !== cfgYuan || metaModel !== cfgModel) {
      changes.push('agent.config<-meta')
    }
  }
  const changed = changes.length > 0
  return {
    meta: changed ? out : meta,
    config: changed ? cfg.config : config,
    changed,
    changes,
  }
}

/**
 * 从旧全量档推导新 meta（顶层 id）。
 * 旧档形状（11-15 资产快照即此）：`agent.json`/`config.json` 是同一份全量 JSON，
 * `name`/`englishName` 全嵌套在 `agent` 子对象里，**无顶层 id** —— 故被新扫描器
 * （要求 `typeof agent.json.id === 'string'`）认作「非助手」跳过，用户面就「0 助手」。
 * 这里取 agent 子对象的 name/englishName（缺则兜底目录名），产出顶层 `id`（=目录名），
 * 由扫描侧就地升格为新 meta，回写 agent.json；嵌套内容已在本格 config.json，不动。
 */
function legacyAgentMetaOf(docA: unknown, docB: unknown, dirName: string): Record<string, unknown> | null {
  const asRecord = (v: unknown): Record<string, unknown> | null =>
    v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  const source = asRecord(docA) ?? asRecord(docB)
  if (!source) return null
  const agent = asRecord(source.agent) ?? {}
  const meta: Record<string, unknown> = { id: dirName }
  if (typeof agent.name === 'string' && agent.name) meta.name = agent.name
  if (typeof agent.englishName === 'string' && agent.englishName) meta.englishName = agent.englishName
  if (typeof agent.yuan === 'string' && agent.yuan) meta.yuan = agent.yuan
  if (typeof agent.chatModel === 'string' && agent.chatModel) meta.chatModel = agent.chatModel
  if (typeof agent.isPrimary === 'boolean') meta.isPrimary = agent.isPrimary
  return meta
}

/**
 * 旧全量档就地升格（11-15 快照形状）—— 扫描侧与一次性迁移脚本共用的**唯一**判据/写口。
 * 条件：agent.json 在盘上、是普通对象、且无顶层 id（字段全嵌 agent/ 的老格式）。
 * 动作：id 取目录名、name/englishName 从 agent 子对象带出顶层 meta；归一化后回写 agent.json
 * （以及 config.json）。幂等 —— 已有顶层 id 的新格式、agent.json 缺失的 config 孤儿都不动。
 * 返回 { promoted, changes }。
 */
export function promoteLegacyAgentHome(home: string): { promoted: boolean; changes: string[] } {
  const metaPath = pathMod.join(home, 'agent.json')
  const configPath = pathMod.join(home, 'config.json')
  const metaRead = readJsonDoc(metaPath)
  if (metaRead.status !== 'ok') return { promoted: false, changes: [] }
  const rawMeta = metaRead.value
  if (!isPlainRecord(rawMeta)) return { promoted: false, changes: [] }
  if ('id' in rawMeta && typeof rawMeta.id === 'string') return { promoted: false, changes: [] }
  const metaIn = legacyAgentMetaOf(rawMeta, null, pathMod.basename(home))
  if (!metaIn) return { promoted: false, changes: [] }
  const configRead = readJsonDoc(configPath)
  const cfgIn =
    configRead.status === 'ok' && isPlainRecord(configRead.value) ? configRead.value : null
  const n = normalizeAgentDoc(metaIn, cfgIn ?? {})
  writeAtomic(metaPath, JSON.stringify(n.meta, null, 2))
  if (cfgIn) writeAtomic(configPath, JSON.stringify(n.config, null, 2))
  return { promoted: true, changes: n.changes.length ? n.changes : ['legacy.agent->meta'] }
}

/** id → 助手目录名：白名单直用；不命中走 `_enc_`+base64url（判据住 fs-segment.ts 一份） */
export function agentDirName(id: string): string {
  return safeFileSegment(id)
}

/** platform-29 同款 tmp+rename 原子写（崩在中间不留半截 JSON） */

/**
 * 一份 JSON 文档的读取结果 —— **形状必须能把「没有」与「坏了」分开**。
 *
 * 为什么要专门造这个类型（，2026-09-27）：旧实现 `readJson()` 把「文件不存在」「权限被拒」
 * 「半个逗号都没写对」全压成同一个 `null`，于是坏档在调用方眼里与「这位助手还没配过」一模一样 ——
 * 下游的 `agentConfigs[id] || {}` 与启动期归一化回写就顺手把那份**只是坏了**的档案覆盖成空对象。
 * 星痕翼（WQ 专责助手）的 `identity/ishiki` 差点就是这么没的（八位种子助手的 config.json **在** git 里，无备份可恢复。
 * 分开后：`missing` 照旧走「无档 = 空配置」，`corrupt` 一律**不进归一化、且写侧当场拒写**。
 */
export type JsonDoc =
  | { status: 'ok'; value: unknown; /** §2.9 禁 BOM，但只带 BOM 的档不该被判成坏档：剥掉能读就如实读，并留标记 */ bom?: boolean }
  | { status: 'missing' }
  | { status: 'corrupt'; error: string; bytes: number }
  | { status: 'unreadable'; error: string; bytes: 0 }

const BOM = '\uFEFF'

export function readJsonDoc(p: string): JsonDoc {
  let text: string
  let bytes = 0
  let hadBom = false
  try {
    const buf = fs.readFileSync(p)
    bytes = buf.length
    text = buf.toString('utf-8')
    hadBom = text.startsWith(BOM)
  } catch (e) {
    const code = (e as { code?: unknown }).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'missing' }
    return { status: 'unreadable', error: e instanceof Error ? e.message : String(e), bytes: 0 }
  }
  try {
    return { status: 'ok', value: JSON.parse(text) }
  } catch (e) {
    // 只带 BOM 不是坏档（§2.9 禁的是写侧吐 BOM）：剥掉再试一次，读到了就带着标记返回
    if (hadBom) {
      try {
        return { status: 'ok', value: JSON.parse(text.slice(1)), bom: true }
      } catch { /* 剥了仍坏 ⇒ 落下面的 corrupt，理由按原文件给 */ }
    }
    return {
      status: 'corrupt',
      error: e instanceof Error ? e.message : String(e),
      bytes,
    }
  }
}

/** 坏档的一行人类可读描述（启动日志与拒写异常共用，别再各处第三抄一份措辞） */
export function describeJsonDoc(p: string, r: Exclude<JsonDoc, { status: 'ok' } | { status: 'missing' }>): string {
  return r.status === 'corrupt'
    ? `${p} 解析失败（${r.error}）—— 文件 ${r.bytes} 字节仍在盘上`
    : `${p} 读不上来（${r.error}）—— 未做任何写入`
}

/**
 * 兼容旧调用点的读取口：**只有「文件不存在」才给 null**，其余一律抛。
 * 用它就必须处理抛错；想安静降级请用 `readJsonDoc` 并显式判 `status`（别再拿 null 当万能回落）。
 */
export function readJsonOrThrow(p: string): unknown {
  const r = readJsonDoc(p)
  if (r.status === 'ok') return r.value
  if (r.status === 'missing') return null
  throw new Error(describeJsonDoc(p, r))
}

/**
 * 扫描助手家根目录，读出所有「有档之助手」。
 * 识别规则：`<root>/<dir>/agent.json` 是含 id 的对象 → 该目录是一个助手；
 * 仅存在 config.json（legacy 迁移来的孤儿配置）→ 也认（配置不该比名单长寿而失踪）。
 * 只有子目录（knowledge/memory…）而无任何文档的文件夹 → 忽略（用户数据目录不造假象）。
 * S4（V5）：**读即归一** —— 存量顶层孤儿键（name/yuan/chatModel/style/signature）
 * 与 meta 的零消费字段（homeFolder）在本次扫描内清掉并回写磁盘，返回值 `normalized`
 * 逐助手列出变更项供启动日志审计（不静默改用户数据）。
 *
 * （2026-09-27）：两份文档任一份**解析失败/读不动** ⇒ 该助手整户**停写**（连另一份健康
 * 的也不归一化回写）。原因不是保守：`normalizeAgentDoc` 是「搬进 `agent.*` 再从源字段删掉」的
 * 语义，config 坏了却照样归一，就会把 `meta.style` 从 meta 里删掉、搬进一个永远不落盘的副本
 * —— 那是第二处灭失，与星痕翼那次同源。坏档如实进 `corrupt` 清单，由启动日志大声报出来。
 */
export interface CorruptAgentDoc {
  /** 目录名（可能就是 id，也可能是 `_enc_…`） */
  dir: string
  /** 推断出的助手 id（agent.json 本身坏了时退回目录名） */
  id: string
  file: 'agent.json' | 'config.json'
  path: string
  error: string
  bytes: number
  /** 'corrupt' = 内容解析不了；'unreadable' = 连读都没读上来（权限/占用） */
  kind: 'corrupt' | 'unreadable'
}

export function scanAgentHomes(
  root: string = AGENT_HOME_ROOT,
): {
  agents: Record<string, unknown>[]
  configs: Record<string, Record<string, unknown>>
  normalized: Record<string, string[]>
  corrupt: CorruptAgentDoc[]
} {
  const agents: Record<string, unknown>[] = []
  const configs: Record<string, Record<string, unknown>> = {}
  const normalized: Record<string, string[]> = {}
  const corrupt: CorruptAgentDoc[] = []
  let names: string[] = []
  try {
    names = fs.readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
  } catch {
    return { agents, configs, normalized, corrupt }
  }
  for (const dirName of names) {
    if (dirName.startsWith('.')) continue // 点开头 = 内部/备份目录（_enc_ 前缀则须认）
    const home = pathMod.join(root, dirName)
    const metaPath = pathMod.join(home, 'agent.json')
    const configPath = pathMod.join(home, 'config.json')
    const metaRead = readJsonDoc(metaPath)
    const configRead = readJsonDoc(configPath)
    const rawMeta = metaRead.status === 'ok' ? metaRead.value : null
    const rawConfig = configRead.status === 'ok' ? configRead.value : null
    const hasMeta = !!rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta) && typeof (rawMeta as any).id === 'string'
    const hasConfig = !!rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)
    const id = String((hasMeta ? (rawMeta as any).id : dirName) ?? dirName)
    let poisoned = false
    for (const [file, r, p] of [['agent.json', metaRead, metaPath], ['config.json', configRead, configPath]] as const) {
      if (r.status !== 'corrupt' && r.status !== 'unreadable') {
        if (r.status === 'ok' && r.bom) {
          console.warn(`[agent-store] ${p} 带 BOM（§2.9 禁写侧吐 BOM）：已剥掉读到了，但请查是谁写的`)
        }
        continue
      }
      poisoned = true
      corrupt.push({
        dir: dirName,
        id,
        file,
        path: p,
        error: r.error,
        bytes: r.bytes,
        kind: r.status,
      })
    }
    if (!hasMeta && !hasConfig) continue
    // 旧全量档（agent.json 在盘上但无顶层 id、字段全嵌 agent/）：扫盘就地升格成带顶层 id
    // 的新 meta（判据与写口住 promoteLegacyAgentHome），升格后重读入名册。否则整枚助手被
    // 「无顶层 id」判成不是助手、静默跳过 —— 正是 11-15 快照回档后「0 助手」的源。
    // 只升格「agent.json 真在但坏形状」；agent.json 缺失的 config 孤儿仍按 §2.9 旧政策不伪造。
    if (!hasMeta && isPlainRecord(rawMeta)) {
      const res = promoteLegacyAgentHome(home)
      if (res.promoted) {
        normalized[id] = res.changes
        const rMeta = readJsonDoc(metaPath)
        if (rMeta.status === 'ok' && isPlainRecord(rMeta.value)) {
          agents.push(rMeta.value)
          const rCfg = readJsonDoc(configPath)
          if (rCfg.status === 'ok' && isPlainRecord(rCfg.value)) configs[id] = rCfg.value
        }
        continue
      }
    }
    const metaIn = hasMeta ? (rawMeta as Record<string, unknown>) : null
    const cfgIn = hasConfig ? (rawConfig as Record<string, unknown>) : null
    const n = normalizeAgentDoc(metaIn ?? { id }, cfgIn ?? {})
    let meta = metaIn
    let config = cfgIn
    if (n.changed && !poisoned) {
      if (metaIn) {
        meta = n.meta
        writeAtomic(metaPath, JSON.stringify(meta, null, 2))
      }
      if (cfgIn) {
        config = n.config
        writeAtomic(configPath, JSON.stringify(config, null, 2))
      }
      normalized[id] = n.changes
    }
    if (metaIn) agents.push(metaIn)
    if (cfgIn) configs[id] = cfgIn
  }
  return { agents, configs, normalized, corrupt }
}

/** 写单个助手两份文档（tmp+rename 原子）；meta 必须带字符串 id */
export function writeAgentDoc(
  home: string,
  doc: { meta: Record<string, unknown>; config?: Record<string, unknown> | null },
): void {
  if (!doc?.meta || typeof doc.meta.id !== 'string') return
  // （2026-09-27）：写前验盘 —— 目标文件已存在却解析不了，那是「坏了」不是「没有」，
  // 覆盖下去就是灭失。这道闸掐的是全部写口的总闸：名册类写口（PUT /config·/identity·/ishiki·/pinned、
  // 新建、set-primary/排序的 persistAgents）与 agent 工具面 update_self_profile 都汇到
  // `writeAgentById(id, meta, agentConfigs[id] || {})` —— 坏档时那个 `|| {}` 就是当年把
  // 星痕翼的档案清成空对象的那一刀（种子助手的 config.json 在 git 里，可 `git checkout HEAD --` 复原，
  //  但新建助手与 sessions/memory 不在跟踪范围 —— 两种都不该靠事后恢复）。
  for (const p of [pathMod.join(home, 'agent.json'), pathMod.join(home, 'config.json')]) {
    const r = readJsonDoc(p)
    if (r.status === 'corrupt' || r.status === 'unreadable') {
      throw new Error(
        `拒绝覆写解析失败的档案：${describeJsonDoc(p, r)}；请先修好该文件再保存（原地留着才有得救）`,
      )
    }
  }
  ensureDir(home)
  for (const sub of AGENT_SUBDIRS) ensureDir(pathMod.join(home, sub)) // platform-26「助手之家」契约
  // S4（V5）：写侧同样只经归一 —— 孤儿键从此长不回来（PUT 局部更新也走这里）
  const n = normalizeAgentDoc(doc.meta, doc.config ?? {})
  writeAtomic(pathMod.join(home, 'agent.json'), JSON.stringify(n.meta, null, 2))
  writeAtomic(pathMod.join(home, 'config.json'), JSON.stringify(n.config, null, 2))
}

/** 便捷入口：按助手 id 写（目录名安全化在内部完成） */
export function writeAgentById(
  id: string,
  meta: Record<string, unknown>,
  config: Record<string, unknown> | null | undefined,
  root: string = AGENT_HOME_ROOT,
): void {
  writeAgentDoc(pathMod.join(root, agentDirName(id)), { meta, config: config ?? {} })
}

/** 删除助手目录（含元数据/配置/资产子目录）；不存在静默成功 */
export function removeAgentDoc(id: string, root: string = AGENT_HOME_ROOT): void {
  fs.rmSync(pathMod.join(root, agentDirName(id)), { recursive: true, force: true })
}

/**
 * 名册排序（2026-09-25 复刻参考项目「助手卡片堆可拖拽排序」）。
 * `order` 住在各助手 `agent.json` 顶层 —— normalizeAgentDoc 只清 homeFolder/style 两类孤儿键，
 * 未知键原样存活，所以排序不需要第二份索引文件（多一份文件 = 多一处会与目录实态打架的真相源）。
 * 无 order 的（新建/存量）一律排到最后，且彼此保持扫描（目录名）稳定序。
 */
export function sortAgentsByOrder(list: Record<string, unknown>[]): Record<string, unknown>[] {
  const orderOf = (a: Record<string, unknown>): number => {
    const v = a?.order
    return typeof v === 'number' && Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER
  }
  if (!list.some((a) => typeof a?.order === 'number')) return list
  return list.map((a, i) => ({ a, i })).sort((x, y) => orderOf(x.a) - orderOf(y.a) || x.i - y.i).map((e) => e.a)
}

/**
 * legacy 整包（`data/agents.json` / `agent-configs.json`）读取：坏了 ⇒ 大声报出来并跳过本次迁移，
 * **一个文件都不碰**。这两份是迁移来源而非活档，所以可以降级（不像 `writeAgentDoc` 那条必须硬拒）；
 * 但绝不能像旧 `readJson` 那样把坏包冒充成「没有包」——那会让上游落种子，绕一圈又回到覆盖。
 */
function readLegacyBundle(p: string): unknown {
  const r = readJsonDoc(p)
  if (r.status === 'ok') return r.value
  if (r.status === 'missing') return null
  console.error(`[agent-store] ${describeJsonDoc(p, r)} —— 本次启动跳过 legacy 迁移（该文件原样留着，未碰）`)
  return null
}

/**
 * legacy 整包迁移：`<dataDir>/agents.json`（数组）+ 可选 `agent-configs.json`（映射）
 * → 拆成每助手文档；两份整包各改名 `*.migrated` 备份。
 * agents.json 缺失/非数组 → 返回 null（调用方回退种子），不动任何文件。
 * configs 里的孤儿键（不在名单中）也落成文档，宁多勿丢。
 */
export function migrateLegacyAgentBundles(
  dataDir: string,
  root: string = AGENT_HOME_ROOT,
): { agents: Record<string, unknown>[]; configs: Record<string, Record<string, unknown>> } | null {
  const agentsFile = pathMod.join(dataDir, 'agents.json')
  const configsFile = pathMod.join(dataDir, 'agent-configs.json')
  const rawList = readLegacyBundle(agentsFile)
  if (!Array.isArray(rawList)) return null
  const configsRaw = readLegacyBundle(configsFile)
  const configsMap: Record<string, unknown> =
    configsRaw && typeof configsRaw === 'object' && !Array.isArray(configsRaw) ? (configsRaw as Record<string, unknown>) : {}
  const out: { agents: Record<string, unknown>[]; configs: Record<string, Record<string, unknown>> } = { agents: [], configs: {} }
  const seen = new Set<string>()
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const meta = item as Record<string, unknown>
    if (typeof meta.id !== 'string' || !meta.id) continue
    const config = configsMap[meta.id]
    writeAgentDoc(pathMod.join(root, agentDirName(meta.id)), {
      meta,
      config: config && typeof config === 'object' && !Array.isArray(config) ? (config as Record<string, unknown>) : {},
    })
    out.agents.push(meta)
    if (config && typeof config === 'object' && !Array.isArray(config)) out.configs[meta.id] = config as Record<string, unknown>
    seen.add(meta.id)
  }
  for (const [id, config] of Object.entries(configsMap)) {
    if (seen.has(id) || !config || typeof config !== 'object' || Array.isArray(config)) continue
    writeAgentDoc(pathMod.join(root, agentDirName(id)), { meta: { id }, config: config as Record<string, unknown> })
    out.agents.push({ id })
    out.configs[id] = config as Record<string, unknown>
  }
  for (const f of [agentsFile, configsFile]) {
    if (fs.existsSync(f)) fs.renameSync(f, `${f}.migrated`)
  }
  return out
}

/* ══ S3（V4）：整档案导出包 / 导入落盘 ═════════════════════════════ */

/**
 * 助手「整档案」导出包 —— 导出与导入必须对称（用户「添加导入助手功能，与导出助手配套」）。
 * 旧 `exportAgent()` 在前端现场拼 `{...roster项, config}`：不含头像字节（`yuan` 只是 /media/...
 * 相对路径，换一台机器/一个 data 根即指向空文件）、不含助手私有知识库 ⇒ 「导出」其实只是
 * 备份文本配置，无法配套导入。本层把包形态与落盘形态收在一处：
 *   meta      = `data/agents/<id>/agent.json` 原样
 *   config    = config.json 原样（identity/ishiki/pins/记忆技能开关全在里面）
 *   knowledge = 该助手私有知识库文档（owner=id，落 `<id>/knowledge/<fn>.md`）
 *   avatar    = 媒体目录内头像的**字节**（base64）+ 包内相对路径
 * 纯 fs + 传入根目录，故可单测（同本文件其他函数）。
 */
const AGENT_BUNDLE_KIND = 'openaziya-agent'
const AGENT_BUNDLE_VERSION = 1
/** 导入侧防御：包是外部文件，头像按真实照片量级封顶（4MB，与上传闸 MAX_AVATAR_BYTES 同数量级） */
const MAX_BUNDLE_AVATAR_BYTES = 4 * 1024 * 1024

export interface AgentBundle {
  kind: string
  version: number
  exportedAt: string
  meta: Record<string, unknown>
  config: Record<string, unknown>
  knowledge: Record<string, unknown>[]
  /** `path` = 相对媒体根的路径（`agents/<id>/avatar-xxxx.jpg`，由 `mediaAbsOf` 分派物理根） */
  avatar: { path: string; base64: string } | null
}

export interface AgentImportResult {
  ok: boolean
  error?: string
  /** 落盘后的元数据（id 可能已按冲突重派） */
  meta?: Record<string, unknown>
  config?: Record<string, unknown>
  /** owner 已改写为新 id 的知识库文档（已落盘，调用方只需并入内存态） */
  knowledge?: Record<string, unknown>[]
  /** 英文名已被占用 → 本次改派 -2/-3…，值为包内原 id（界面据此提示）；无占用则不给 */
  renamedFrom?: string
  avatarWritten?: boolean
}

function cloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v ?? null)) as T
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

/** `/media/agents/aziya/avatar-x.jpg` → `agents/aziya/avatar-x.jpg`（非本应用媒体路径 → 空串） */
function mediaRelOfUrl(yuan: unknown, urlPrefix: string): string {
  const s = String(yuan ?? '')
  if (!s.startsWith(urlPrefix)) return ''
  return s.slice(urlPrefix.length)
}

/** 头像文件名白名单（包内字段可被外部改写：只允许扁平 avatar-*.<ext>） */
function safeAvatarName(raw: unknown): string {
  const s = pathMod.basename(String(raw ?? ''))
  return /^avatar-[A-Za-z0-9._-]{1,64}\.[A-Za-z]{2,5}$/.test(s) ? s : ''
}

export function buildAgentBundle(input: {
  meta: Record<string, unknown>
  config: Record<string, unknown>
  knowledge?: Record<string, unknown>[]
  /**
   * 按 `yuan` 反查头像字节的**解析器**（传 runtime-data 的 `mediaAbsOf`，本层不重复拼路径）。
   * 为何不收 `mediaRoot` 字符串：头像物理根 2026-10-04 起按 URL 首段分派（三个根），
   * 单个字符串根表达不了 —— 收字符串就会逼调用方把 `.aziya/agents/` 当 `data/media` 传，
   * 然后 `resolveUnder(根, 'agents/<id>/…')` 多拼一层 `agents`，读成永远不存在的路径。
   */
  mediaAbs: (rel: string) => string | null
  /** `/media/` URL 前缀（调用方传 runtime-data 的常量，本层不重复定义） */
  mediaUrlPrefix: string
}): AgentBundle {
  const meta = cloneJson(input.meta)
  const config = isPlainRecord(input.config) ? cloneJson(input.config) : {}
  const agentBlock = isPlainRecord(config.agent) ? config.agent : {}
  const rel = mediaRelOfUrl(agentBlock.yuan || meta.yuan, input.mediaUrlPrefix)
  let avatar: AgentBundle['avatar'] = null
  if (rel) {
    const abs = input.mediaAbs(rel)
    try {
      const buf = abs ? fs.readFileSync(abs) : null
      if (buf && buf.length && buf.length <= MAX_BUNDLE_AVATAR_BYTES) {
        avatar = { path: rel, base64: buf.toString('base64') }
      }
    } catch {
      /* 头像文件缺失（例如只拷了 JSON）→ 包内不带 avatar，导入仍能成功 */
    }
  }
  return {
    kind: AGENT_BUNDLE_KIND,
    version: AGENT_BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    meta,
    config,
    knowledge: Array.isArray(input.knowledge) ? cloneJson(input.knowledge) : [],
    avatar,
  }
}

/**
 * 导入落盘（与 `buildAgentBundle` 对称）：写 `agent.json`+`config.json`+头像字节+知识库 md。
 * 撞车语义（用户「导入走同名/同 id 冲突提示」）：**英文名**已被占用 → 走 `deriveAgentId`
 * 自动改派 `-2/-3…` 并在结果里回报 `renamedFrom`（**不覆盖既有助手**）；主助手标记一律清除，
 * 导入不得把用户现有的主助手抢掉。
 */
export function applyAgentBundle(
  bundle: unknown,
  opts: {
    takenIds: Iterable<string>
    agentsRoot?: string
    /** `data/knowledge` 根（助手文档实际落 `<agentsRoot>/<id>/knowledge/`） */
    kbGlobalRoot: string
  },
): AgentImportResult {
  if (!isPlainRecord(bundle)) return { ok: false, error: '不是助手导出包（应为 JSON 对象）' }
  if (bundle.kind !== AGENT_BUNDLE_KIND) return { ok: false, error: '不是助手导出包（kind 不匹配）' }
  if (bundle.version !== AGENT_BUNDLE_VERSION) {
    return { ok: false, error: `导出包版本 ${String(bundle.version)} 不支持（当前 ${AGENT_BUNDLE_VERSION}）` }
  }
  if (!isPlainRecord(bundle.meta)) return { ok: false, error: '导出包缺少档案（meta）' }

  let meta: Record<string, unknown> = cloneJson(bundle.meta)
  let config: Record<string, unknown> = isPlainRecord(bundle.config) ? cloneJson(bundle.config) : {}
  const agentBlock: Record<string, unknown> = isPlainRecord(config.agent) ? config.agent : {}
  const name = String(meta.name || agentBlock.name || '').trim()
  if (!name) return { ok: false, error: '导出包里没有助手名称' }

  const english = englishNameOfAgentDoc(meta) || englishNameOfAgentDoc(agentBlock)
  if (!english) return { ok: false, error: '导出包缺少英文名（= 文件夹名），无法建目录' }
  const agentsRoot = opts.agentsRoot ?? AGENT_HOME_ROOT
  const newId = deriveAgentId(english, opts.takenIds)
  if (!newId) return { ok: false, error: `英文名「${english}」不能用作文件夹名` }
  // 「撞车」只有一种含义：英文名本身已被占用 → deriveAgentId 追加了 -2/-3… 后缀。
  // 包内 id 与英文名本就不同（老包 id=aziya、englishName 被改成 s3probe）不是冲突，
  // 若一并回报会让界面误报「文件夹名已占用」（真机探针实测到的误导）。
  const renamedFrom = newId !== slugOf(english) ? String(meta.id || '') : undefined

  // 头像先落盘（yuan 要指向新目录），再写两份文档
  let yuan = ''
  let avatarWritten = false
  const av = bundle.avatar
  if (isPlainRecord(av) && typeof av.base64 === 'string' && av.base64) {
    const file = safeAvatarName(av.path)
    if (file) {
      let buf: Buffer | null = null
      try {
        buf = Buffer.from(av.base64, 'base64')
      } catch {
        buf = null
      }
      if (buf && buf.length && buf.length <= MAX_BUNDLE_AVATAR_BYTES) {
        const dir = agentAvatarDir(agentDirName(newId))
        try {
          ensureDir(dir)
          fs.writeFileSync(pathMod.join(dir, file), buf)
          yuan = mediaUrlPath('agents', newId, file)
          avatarWritten = true
        } catch {
          /* 头像写失败不废掉整次导入：档案照落，头像回落 emoji */
        }
      }
    }
  }

  meta.id = newId
  meta.name = name
  meta.englishName = newId
  meta.isPrimary = false // 导入不得抢主助手
  if (yuan) meta.yuan = yuan
  else if (typeof meta.yuan !== 'string' || !meta.yuan) meta.yuan = '🤖'

  config.agent = {
    ...agentBlock,
    id: newId,
    name,
    englishName: newId,
    yuan: meta.yuan,
    // ：导入一位没带模型的助手时不再写死 'gpt-4o' —— 那会把一个手抄演示名落到用户档案盘上，
    // 而它大概率不在她的模型服务里。留空 = 「未指定，跟随全局默认」（后端 llmIdentityOf 会如实这么报）。
    chatModel: agentBlock.chatModel || meta.chatModel || '',
  }
  // 存量孤儿键（老包/S4 之前的导出）随导入一并归一：唯一归一点 = normalizeAgentDoc
  // （缺值先搬进 agent 块、顶层再删），不把双份脏数据带进新家。
  const nn = normalizeAgentDoc(meta, config)
  meta = nn.meta
  config = nn.config

  writeAgentById(newId, meta, config, agentsRoot)

  const knowledge: Record<string, unknown>[] = []
  if (Array.isArray(bundle.knowledge)) {
    for (const d of bundle.knowledge) {
      if (!isPlainRecord(d)) continue
      const fn = safeKbFilename(d.filename)
      if (!fn) continue // 非法文件名（含穿越/非 .md）直接丢，宁缺勿脏
      const doc = { ...cloneJson(d), filename: fn, owner: newId } as { filename: string; owner: string; [k: string]: unknown }
      if (writeKbDoc(opts.kbGlobalRoot, agentsRoot, doc)) knowledge.push(doc)
    }
  }

  return { ok: true, meta, config, knowledge, renamedFrom, avatarWritten }
}
