/**
 * node-packages/common/skill-source.ts — 「技能加载器」那颗的执行语义（两侧共读）
 * ============================================================================
 * 为什么住在 common 这片叶：这颗节点的产物要同时被画布的 executeGraph 与后端的 run-surface
 * 读到，而它还得在推理那颗的执行器里被解开 —— 两个运行时共读一份判据（宪法 §1.6），
 * 所以这里**不许**出现浏览器专属 API（FileReader 那一起见 call-enhance.ts 头部）。
 *
 * 语义出处 = 本机装着的那份一手实现（不是截图、不是我猜的）：
 * `custom_nodes/comfyUI-llama-TE/skill_loader.py`（246 行可读 Python）与
 * `nodes.py` 的 `_自动选择图像skill` / `_构建图像skill系统提示词` / `_构建图像内联skill系统提示词`。
 * 逐字照抄的是**注入进系统提示词的那几句原文** —— 用户看得见的那段提示词换词就是换行为。
 *
 * 与上游的两处**如实**差异（不是漏，是盘上事实）：
 * 1. 我们的技能库真相源是 `<私有根>/skills/<名>/SKILL.md`（一技能一份正文，见 mock/skill-store.ts），
 *    导入器从不收 references 子目录 ⇒ 技能恒等于「没有 references」那一档，
 *    所以注入文本里那一行永远列的是「- 无」（上游空目录时也打这一行，形状一致）。
 * 2. 上游的 skill id 是相对路径（`<目录>` 或 `<目录>/SKILL.md`），我们的技能没有目录名与文件名的
 *    两套身份 ⇒ id 就用技能名，label 也就是它（不造一个 `名字 [名字]` 的重复串）。
 */
import { getHttpBase } from '../../src/core-connection-config.ts'
// engine-network.ts 是 @ts-nocheck 文件 ⇒ strict 消费方在此做一次性本地契约声明（同 call-enhance.ts）
import * as engineNetwork from '../../src/core-engine-network.ts'
const fetchWithTimeout = engineNetwork.fetchWithTimeout as unknown as (
  url: string,
  options?: Record<string, unknown>,
  timeoutMs?: number,
  signal?: AbortSignal,
) => Promise<Response>
const engineAuthHeaders = engineNetwork.engineAuthHeaders as unknown as () => Record<string, string>
// 候选的形状判据与「自动选择」那一档的名字 = 下拉那一侧共读的同一份（：一能力一件）
import { SKILL_AUTO, skillChoicesFrom, type SkillChoice } from '../skill/core/skill-choices.ts'
// think 块清洗共读推理那一族那一份（判据只住 enhance-core 一处；它是两侧都安全的叶子）
import { stripThinkBlocks } from './enhance-core.ts'

export { SKILL_AUTO }

/** 句柄的识别位：端口类型是 STRING，靠这一格区分「技能句柄」与「一段裸文本技能规范」 */
export const SKILL_HANDLE_MARKER = '__aziyaSkillHandle'

/** 内联文件的上游边界（`skill_loader.py:9/:185-187`）：只收 .md/.txt，且不超过 4 MB */
const INLINE_MAX_BYTES = 4 * 1024 * 1024

export interface SkillEntry {
  /** = 技能名（见文件头差异 2） */
  id: string
  name: string
  description: string
}

export interface SkillInlineFile {
  name: string
  content: string
}

export interface SkillHandle {
  /** 固定选中的技能 id；空 = 自动选择（上游 `run()` 里 selected 同样是空串） */
  selected: string
  skills: SkillEntry[]
  inlineFile: SkillInlineFile | null
}

/** 上游那段「单次推理」收尾指令（`nodes.py:972` 与 `_构建图像skill系统提示词` 的第三段） */
const ONCE_INSTRUCTION = (subject: string): string =>
  `这是一次单次图像/文本推理。请直接根据${subject}完成用户任务，不要输出 qwen_te_state 状态标记。`

/**
 * GET /api/skills 的真清单（用户的技能库，不是演示种子数据）。
 * 失败**不静默**：读不到库就说读不到，退化成空清单会让「技能加载器」看起来像一颗没用的节点。
 */
export async function listSkillDocs(
  opts: { base?: string; signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<SkillChoice[]> {
  const base = String(opts.base || (getHttpBase as unknown as () => string)()).replace(/\/+$/, '')
  const call = opts.fetchImpl || ((u: string, o?: Record<string, unknown>) =>
    fetchWithTimeout(u, { ...(o || {}), headers: { ...(o && (o.headers as Record<string, string>)) || {}, ...engineAuthHeaders() } }, opts.timeoutMs || 20000, opts.signal))
  const resp = await call(`${base}/api/skills`)
  if (!resp.ok) throw new Error(`技能加载器：读技能库失败（HTTP ${resp.status}）。请确认后端在跑，再重跑这一颗。`)
  const json = await resp.json()
  const list = skillChoicesFrom(json)
  if (!Array.isArray(json) && !Array.isArray((json as { skills?: unknown[] })?.skills)) {
    throw new Error('技能加载器：技能库回包形状不对（既不是数组也没有 skills）。')
  }
  return list
}

export function buildSkillHandle(h: SkillHandle): string {
  return JSON.stringify({ [SKILL_HANDLE_MARKER]: 1, selected: h.selected, skills: h.skills, inlineFile: h.inlineFile })
}

/** 认句柄；不认（一段裸文本 / Qwen 模型句柄 / 空）回 null —— 调用侧据此退回「文本即技能」的老口径 */
export function parseSkillHandle(value: unknown): SkillHandle | null {
  const raw = typeof value === 'string' ? value.trim() : value && typeof value === 'object'
    ? (Object.prototype.hasOwnProperty.call(value, SKILL_HANDLE_MARKER) ? JSON.stringify(value) : '') : ''
  if (!raw || !raw.startsWith('{') || !raw.includes(SKILL_HANDLE_MARKER)) return null
  let parsed: Record<string, unknown>
  try { parsed = JSON.parse(raw) as Record<string, unknown> } catch { return null }
  if (parsed[SKILL_HANDLE_MARKER] !== 1) return null
  const skills = Array.isArray(parsed.skills)
    ? (parsed.skills as Array<Record<string, unknown>>).map((s) => ({
      id: String(s?.id || ''), name: String(s?.name || ''), description: String(s?.description || ''),
    })).filter((s) => s.id)
    : []
  const inline = parsed.inlineFile as Record<string, unknown> | null | undefined
  return {
    selected: String(parsed.selected || ''),
    skills,
    inlineFile: inline && typeof inline === 'object' && String(inline.content || '').trim()
      ? { name: String(inline.name || 'loaded_skill.txt'), content: String(inline.content) }
      : null,
  }
}

/**
 * 固定/自动选中技能时注入的那一段（`nodes.py:_构建图像skill系统提示词` 的第二段，逐字）。
 * base_system 与收尾指令由调用侧拼（推理那颗才知道模式），这里只出技能本体那段。
 */
export function skillBlockText(entry: { id: string; name: string }, body: string, fileLabel = 'SKILL.md'): string {
  return `当前 Skill：${entry.name} (${entry.id})\n`
    + '可用 references（本节点为单次推理，不会自动加载未请求的 reference）：\n- 无\n\n'
    + `===== ${fileLabel} =====\n${body}`
}

/** 浏览器临时加载的那个文件（`skill_loader.py:163 构建内联skill系统提示词`） */
export function inlineSkillBlockText(file: SkillInlineFile): string {
  const name = String(file.name || 'loaded_skill.txt').split(/[\\/]/).pop() || 'loaded_skill.txt'
  return `当前加载文件：${name}\n===== ${name} =====\n${String(file.content || '').trim()}`
}

/** 收尾指令出口（推理侧拼在最后一段，上游也是最后一段） */
export const skillOnceInstruction = (kind: 'skill' | 'inline' = 'skill'): string =>
  ONCE_INSTRUCTION(kind === 'inline' ? '当前加载文件' : '当前 Skill')

/** 自动选择那一次的请求形状（`nodes.py:925-954`：目录 + 任务，参数一律钉死成确定性） */
export function autoSelectRequest(skills: SkillEntry[], userText: string): {
  messages: Array<Record<string, string>>
  params: Record<string, unknown>
} {
  const catalogue = skills.map((item) => `- ${item.id}: ${item.name}；${item.description.slice(0, 500)}`).join('\n')
  return {
    messages: [
      { role: 'system', content: '根据用户任务选择唯一最匹配的 Skill。只输出 Skill ID，不解释，不添加标点。' },
      { role: 'user', content: `可用 Skills：\n${catalogue}\n\n用户任务：\n${userText}` },
    ],
    params: { max_tokens: 80, temperature: 0, top_p: 1, top_k: 1, seed: 0, stream: false },
  }
}

/** 模型回的那一句 → 技能 id（上游 `:947-953`：先剥壳，再精确比，再退化成"回包含着某个 id"）。
 *  think 块的清洗**不在这里重写** —— 共读推理那一族用的同一份 `stripThinkBlocks`。 */
export function pickSkillId(skills: SkillEntry[], answer: string): string {
  const cleaned = stripThinkBlocks(String(answer || '')).trim()
    .replace(/^["'`\s.,，。]+|["'`\s.,，。]+$/g, '')
  const ids = new Set(skills.map((s) => s.id))
  if (ids.has(cleaned)) return cleaned
  const hit = skills.find((s) => s.id && cleaned.includes(s.id))
  return hit ? hit.id : ''
}

/**
 * 把句柄解成「注入进系统提示词的那一段」（三种档：内联文件 > 固定技能 > 自动选择）。
 * `askLlm` / `listDocs` 由调用侧注入 ⇒ 这一份只出文本，不碰传输（传输两条口按句柄来源分，
 * 那判据住 call-enhance.ts，不在这里重写）。
 */
export async function resolveSkillInjection(
  handle: SkillHandle,
  spec: {
    userText: string
    askLlm?: (req: { messages: Array<Record<string, string>>; params: Record<string, unknown> }) => Promise<string>
    listDocs?: () => Promise<SkillChoice[]>
    log?: (m: string) => void
  },
): Promise<string> {
  const blocks: string[] = []
  if (handle.inlineFile) blocks.push(inlineSkillBlockText(handle.inlineFile), skillOnceInstruction('inline'))
  const docs = handle.selected || handle.skills.length ? await (spec.listDocs || (() => listSkillDocs()))() : []
  if (handle.selected) {
    const hit = docs.find((d) => d.id === handle.selected)
    if (!hit) throw new Error(`技能加载器：句柄里选中的技能「${handle.selected}」在技能库里已经不存在了（现有 ${docs.length} 个）。请重新选一次。`)
    blocks.push(skillBlockText(hit, hit.body), skillOnceInstruction('skill'))
    return blocks.join('\n\n')
  }
  if (!handle.skills.length) return blocks.join('\n\n')
  // 自动选择：先让模型在**这颗节点当场列出的那份目录**里挑一个
  if (!spec.askLlm) {
    throw new Error(`技能加载器：「${SKILL_AUTO}」需要模型来挑技能，而这次没有可用的模型句柄（先把「Qwen llama TE 模型加载器」连上）。`)
  }
  const req = autoSelectRequest(handle.skills, spec.userText)
  const answer = await spec.askLlm(req)
  const pickedId = pickSkillId(handle.skills, answer)
  if (!pickedId) {
    throw new Error(`自动选择 Skill 失败，模型返回：${String(answer || '').slice(0, 120)}。请手动选择 Skill。`)
  }
  const hit = docs.find((d) => d.id === pickedId) || handle.skills.find((s) => s.id === pickedId)
  if (!hit) throw new Error(`自动选择 Skill 失败：模型选了「${pickedId}」，但技能库里取不到它。`)
  spec.log?.(`[技能加载器] 自动选中 ${pickedId}`)
  blocks.push(skillBlockText(hit, (hit as { body?: string }).body || ''), skillOnceInstruction('skill'))
  return blocks.join('\n\n')
}

/** 内联那一格的上游校验（`skill_loader.py:176-189`）：只收 .md/.txt、不空、≤4 MB */
export function normalizeInlineFile(name: unknown, content: unknown): SkillInlineFile | null {
  const text = String(content || '')
  if (!text.trim()) return null
  let base = String(name || '').trim().split(/[\\/]/).pop() || ''
  if (!base) base = 'loaded_skill.txt'
  const dot = base.lastIndexOf('.')
  const ext = dot >= 0 ? base.slice(dot).toLowerCase() : ''
  if (ext !== '.md' && ext !== '.txt') throw new Error('加载 Skill/提示词只支持 .md 或 .txt 文件。')
  if (new TextEncoder().encode(text).length > INLINE_MAX_BYTES) throw new Error('加载 Skill/提示词文件不能超过 4 MB。')
  return { name: base, content: text }
}

/**
 * 技能加载器的执行语义（唯一一份）：列真技能 → 定名或留空（=自动选择）→ 带内联文件 → 出句柄。
 * 固定选中的名字在库里没有 ⇒ **当场点名**（上游 `:242-243` 也是抛），不静默退成自动选择。
 */
export async function callSkillLoaderExecutor(
  inputs: Record<string, unknown>,
  wv: Record<string, unknown>,
  ctx: {
    base?: string; signal?: AbortSignal; fetchImpl?: typeof fetch
    listDocs?: () => Promise<SkillChoice[]>
    log?: (m: string) => void
  } = {},
): Promise<{ skill加载器: string }> {
  const ins = inputs || {}
  const bag = wv || {}
  const picked = String(ins.skill ?? bag.skill ?? '').trim()
  const docs = await (ctx.listDocs || (() => listSkillDocs({ base: ctx.base, signal: ctx.signal, fetchImpl: ctx.fetchImpl })))()
  const skills: SkillEntry[] = docs.map((d) => ({ id: d.id, name: d.name, description: d.description }))
  let selected = ''
  if (picked && picked !== SKILL_AUTO) {
    const hit = skills.find((s) => s.id === picked || s.name === picked)
    if (!hit) {
      const names = skills.map((s) => s.name)
      throw new Error(`找不到 Skill：${picked}，请刷新节点后重新选择。`
        + (names.length ? `技能库里现有 ${names.length} 个：${names.slice(0, 8).join('、')}${names.length > 8 ? '…' : ''}` : '技能库现在是空的。'))
    }
    selected = hit.id
  }
  const inlineFile = normalizeInlineFile(ins.加载文件名 ?? bag.加载文件名, ins.加载文件内容 ?? bag.加载文件内容)
  ctx.log?.(`[技能加载器] ${selected ? `固定 ${selected}` : SKILL_AUTO}（库里 ${skills.length} 个${inlineFile ? ' + 1 份内联文件' : ''}）`)
  return { skill加载器: buildSkillHandle({ selected, skills, inlineFile }) }
}
