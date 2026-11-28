/**
 * data-io.ts — 数据导入/导出三域（单聊会话/群聊频道/知识库）纯逻辑层（2026-09-21）
 * ============================================================================
 * 背景: 助手已有整档案导出/导入成对通道 (agent-store buildAgentBundle/applyAgentBundle,
 * S3); 本模块把同样的「导出档案 JSON → 可回灌」对称性补到其余三域。
 * 群聊/单聊既有的 Markdown 导出是展示型 (不可再导入), 与本档案通道互补。
 *
 * 冲突口径 (用户已在助手导入认可, 三域沿用): **同名/同 id 撞车自动改派, 绝不覆盖**
 * —— 导入是加法, 坏数据只丢该项、不伤整包 (rejected 计数回报)。
 * 本层零副作用: 校验/改派/拒绝都在这里裁决, server 路由只做落盘接线, 单测直跑。
 */
import { safeKbFilename } from '../node-packages/kb/core/kb-knowledge-store.ts'
// 档案格式那三格（类型标记 / 结构版本 / 清单键名）住 `lib/io-contract.ts` 一处：
// 这里曾经抄过一份，注释写着「改动必须两侧同改」—— 手抄的同步迟早分叉，而分叉不长成报错，
// 长成「档案里没有任何可导入的数据」。（本层只用 `decide*` 三个裁决函数。）

export interface IoResult<T> {
  accepted: T[]
  renamed: Array<{ from: string; to: string }>
  rejected: number
}

/** 单聊会话导入裁决: id+messages 形状校验; id 撞车 → newId() 换派 */
export function decideSessionImports(
  list: unknown,
  existingIds: Set<string>,
  newId: () => string,
): IoResult<Record<string, unknown>> {
  const out: IoResult<Record<string, unknown>> = { accepted: [], renamed: [], rejected: 0 }
  if (!Array.isArray(list)) { out.rejected = 0; return out }
  for (const s of list) {
    const doc = s as Record<string, unknown> | null
    if (!doc || typeof doc.id !== 'string' || !doc.id || !Array.isArray(doc.messages)) { out.rejected++; continue }
    let id = doc.id
    if (existingIds.has(id)) {
      const to = newId()
      out.renamed.push({ from: id, to })
      id = to
    }
    existingIds.add(id)
    out.accepted.push({ ...doc, id })
  }
  return out
}

/** 群聊频道导入裁决: name(查找键)/members/messages 形状校验; 撞名 → 「 (imported-N)」, 撞 id → newId() */
export function decideChannelImports(
  list: unknown,
  taken: { hasName: (n: string) => boolean; hasId: (i: string) => boolean },
  newId: () => string,
  sanitizeSettings: (raw: unknown) => Record<string, unknown>,
): IoResult<Record<string, unknown>> {
  const out: IoResult<Record<string, unknown>> = { accepted: [], renamed: [], rejected: 0 }
  if (!Array.isArray(list)) return out
  for (const raw of list) {
    const c = raw as Record<string, unknown> | null
    if (!c || typeof c.name !== 'string' || !c.name.trim() || !Array.isArray(c.members) || !Array.isArray(c.messages)) {
      out.rejected++
      continue
    }
    let name = c.name.trim()
    if (taken.hasName(name)) {
      const base = name
      let i = 2
      let cand: string
      do { cand = `${base} (imported-${i++})` } while (taken.hasName(cand))
      out.renamed.push({ from: name, to: cand })
      name = cand
    }
    let id = typeof c.id === 'string' && c.id ? c.id : ''
    if (!id || taken.hasId(id)) {
      do { id = newId() } while (taken.hasId(id))
    }
    out.accepted.push({
      id,
      name,
      description: typeof c.description === 'string' ? c.description : '',
      isDM: !!c.isDM,
      peerId: typeof c.peerId === 'string' ? c.peerId : '',
      peerName: typeof c.peerName === 'string' ? c.peerName : '',
      pinned: !!c.pinned,
      members: (c.members as unknown[]).filter((x) => typeof x === 'string'),
      messages: c.messages,
      settings: sanitizeSettings(c.settings),
    })
  }
  return out
}

/**
 * 知识库导入裁决: 文件名必须过 safeKbFilename 白名单 (.md 结尾 + 穿越防护，中文名允许)、body 必须是字符串;
 * 同 owner 下撞文件名 → 基础名加 `-imported-N` 后缀。
 * 归属统一改写为 targetOwner (防幽灵助手目录: 包里的 owner 指向本机不存在的助手时不照抄)。
 */
export function decideKnowledgeImports(
  list: unknown,
  targetOwner: string,
  clash: (filename: string, owner: string) => boolean,
  nowIso: () => string,
): IoResult<Record<string, unknown>> {
  const out: IoResult<Record<string, unknown>> = { accepted: [], renamed: [], rejected: 0 }
  if (!Array.isArray(list)) return out
  for (const raw of list) {
    const c = raw as Record<string, unknown> | null
    const safe = c ? safeKbFilename(c.filename) : null
    if (!safe || typeof (c as { body?: unknown }).body !== 'string') { out.rejected++; continue }
    let filename = safe
    if (clash(filename, targetOwner)) {
      const base = safe.replace(/\.md$/, '')
      let i = 2
      let cand: string
      do { cand = `${base}-imported-${i++}.md` } while (!safeKbFilename(cand) || clash(cand, targetOwner))
      out.renamed.push({ from: safe, to: cand })
      filename = cand
    }
    // 显式标注成 Record<string, unknown>：字面量推导只认写出来的那几个键，
    // 下一行的 delete doc.scope（导入档案里带的 scope 字段不该跟着落盘）就报 TS2339
    const doc: Record<string, unknown> = {
      ...(c as Record<string, unknown>),
      filename,
      owner: targetOwner,
      source_agent: targetOwner === 'global' ? undefined : targetOwner,
      refined_at: nowIso(),
    }
    delete doc.scope
    out.accepted.push(doc)
  }
  return out
}
