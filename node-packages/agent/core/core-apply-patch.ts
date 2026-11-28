/**
 * apply-patch.ts — 多文件补丁工具（对齐 DSH `apply_patch` · 2026-11-13）
 * ============================================================================
 * 为什么要有：DSH 的模型面里，跨文件 / 跨段落的改动是**一次 apply_patch**，不是十次 edit。
 * 少了这一件，长任务里模型只能来回读同一份文件、逐个字面量替换 —— 轮次预算全花在往返上。
 *
 * 语法（与 DSH / Codex 同形，自写解析与应用）：
 *   *** Begin Patch
 *   *** Add File: <path>
 *   +新行
 *   *** Update File: <path>
 *   *** Move to: <newPath>          （可选）
 *   @@ 可选锚点
 *    上下文行
 *   -删除行
 *   +新增行
 *   *** End of File                 （可选：把这一 hunk 钉在文件末尾）
 *   *** Delete File: <path>
 *   *** End Patch
 *
 * 三条硬规矩：
 *   ① **先全量预检再落盘**：语法、每段 oldLines 能不能匹配、文件在不在、观察策略过不过，
 *      全部过了才动第一笔 —— 被拒的补丁一个字节都不改（DSH 同一条）。
 *   ② 落盘复用 `write` / `edit` 那一套闸：plan 模式重定向、cwd 沙箱、路径闸、技能门禁、
 *      写前快照、read-before-write 全都在（不另开一条无闸的写路）。
 *   ③ 落盘顺序执行，第一笔失败即停、**不回滚**（与 DSH 一致）；结果里逐文件列出动了什么。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { assertPathGuard, assertWithinSandbox, fileVersion, getObserved, resolveInputPath } from '../../../src/core-fs-common.ts'
import { planGate, sandboxRootsFor, writeTool } from './core-fs-tools.ts'
import { snapshotBeforeWrite } from '../../../src/core-fs-checkpoint.ts'
import { measureLineChanges } from '../../../src/dev-line-diff.ts'
export interface PatchHunk {
  /** 这一段在补丁输入里的行号（1 基；报错用） */
  line: number
  context?: string
  /** 上下文 + 删除行（不含前缀） */
  oldLines: string[]
  /** 上下文 + 新增行（不含前缀） */
  newLines: string[]
  /** 钉在文件末尾（`*** End of File`） */
  endOfFile: boolean
}

export type PatchOperation =
  | { kind: 'add'; path: string; line: number; content: string }
  | { kind: 'delete'; path: string; line: number }
  | { kind: 'update'; path: string; line: number; moveTo?: string; hunks: PatchHunk[] }

const BEGIN = '*** Begin Patch'
const END = '*** End Patch'
const ADD = '*** Add File: '
const DELETE = '*** Delete File: '
const UPDATE = '*** Update File: '
const MOVE = '*** Move to: '
const EOF = '*** End of File'

/** 解析失败带行号（模型据此能改；笼统一句「补丁无效」等于让它猜） */
export class PatchParseError extends Error {
  readonly line: number
  constructor(line: number, reason: string) {
    super(`补丁第 ${line} 行：${reason}`)
    this.name = 'PatchParseError'
    this.line = line
  }
}

/** 解析补丁文本 → 有序文件操作。只做语法，不碰盘。 */
export function parseApplyPatch(input: string): PatchOperation[] {
  const rawLines = String(input || '').split(/\r?\n/)
  // 去掉首尾空行（保留内部空行：`+` 前缀的空白行也是内容）
  let from = 0
  let to = rawLines.length
  while (from < to && rawLines[from].trim() === '') from++
  while (to > from && rawLines[to - 1].trim() === '') to--
  const lines = rawLines.slice(from, to)
  if (!lines.length || lines[0].trim() !== BEGIN) throw new PatchParseError(from + 1, `补丁必须以 ${BEGIN} 开头`)
  if (lines[lines.length - 1].trim() !== END) throw new PatchParseError(to, `补丁必须以 ${END} 结尾`)

  const ops: PatchOperation[] = []
  let i = 1
  const lineNo = (idx: number): number => from + idx + 1
  while (i < lines.length - 1) {
    const line = lines[i]
    if (line.trim() === '') { i++; continue }
    if (line.startsWith(ADD)) {
      const path = line.slice(ADD.length).trim()
      if (!path) throw new PatchParseError(lineNo(i), 'Add File 缺路径')
      const content: string[] = []
      i++
      while (i < lines.length - 1 && !lines[i].startsWith('*** ')) {
        if (!lines[i].startsWith('+')) throw new PatchParseError(lineNo(i), 'Add File 的每一行都必须以 + 开头')
        content.push(`${lines[i].slice(1)}\n`)
        i++
      }
      ops.push({ kind: 'add', path, line: lineNo(i - content.length - 1), content: content.join('') })
      continue
    }
    if (line.startsWith(DELETE)) {
      const path = line.slice(DELETE.length).trim()
      if (!path) throw new PatchParseError(lineNo(i), 'Delete File 缺路径')
      ops.push({ kind: 'delete', path, line: lineNo(i) })
      i++
      continue
    }
    if (line.startsWith(UPDATE)) {
      const path = line.slice(UPDATE.length).trim()
      if (!path) throw new PatchParseError(lineNo(i), 'Update File 缺路径')
      const op: Extract<PatchOperation, { kind: 'update' }> = { kind: 'update', path, line: lineNo(i), hunks: [] }
      i++
      if (i < lines.length - 1 && lines[i].startsWith(MOVE)) {
        op.moveTo = lines[i].slice(MOVE.length).trim() || undefined
        i++
      }
      // 收集 hunk：`@@` 起新段；`*** End of File` 收当前段；其它前缀行归当前段
      let cur: PatchHunk | null = null
      const flush = (): void => {
        if (!cur) return
        if (!cur.oldLines.length && !cur.newLines.length) { cur = null; return }
        op.hunks.push(cur)
        cur = null
      }
      while (i < lines.length - 1) {
        const l = lines[i]
        if (l.startsWith('*** ') && l.trim() !== EOF) break
        if (l.trim() === EOF) {
          if (!cur) throw new PatchParseError(lineNo(i), '*** End of File 前没有任何 hunk 内容')
          cur.endOfFile = true
          flush()
          i++
          continue
        }
        if (l.startsWith('@@')) {
          flush()
          cur = { line: lineNo(i), context: l.slice(2).trim() || undefined, oldLines: [], newLines: [], endOfFile: false }
          i++
          continue
        }
        if (!cur) cur = { line: lineNo(i), oldLines: [], newLines: [], endOfFile: false }
        const prefix = l.slice(0, 1)
        const body = l.slice(1)
        if (prefix === ' ') { cur.oldLines.push(body); cur.newLines.push(body) }
        else if (prefix === '-') cur.oldLines.push(body)
        else if (prefix === '+') cur.newLines.push(body)
        else if (l === '') { cur.oldLines.push(''); cur.newLines.push('') }
        else throw new PatchParseError(lineNo(i), 'hunk 行必须以空格 / + / - 开头')
        i++
      }
      flush()
      if (!op.hunks.length && !op.moveTo) throw new PatchParseError(op.line, 'Update File 至少要有一个 hunk 或 Move to')
      ops.push(op)
      continue
    }
    throw new PatchParseError(lineNo(i), `认不出的指令：${line.slice(0, 60)}`)
  }
  return ops
}

/** 在一段文本里按行匹配一个 hunk 的 oldLines；返回起始行号（0 基），-1 = 找不到 */
function findBlock(lines: string[], pattern: string[], from: number): number {
  if (!pattern.length) return Math.min(from, lines.length)
  const last = lines.length - pattern.length
  for (let at = Math.max(0, from); at <= last; at++) {
    let ok = true
    for (let k = 0; k < pattern.length; k++) {
      if (lines[at + k] !== pattern[k]) { ok = false; break }
    }
    if (ok) return at
  }
  return -1
}

/** 把 hunks 应用到一段文本（纯函数；匹配失败抛错，**不改半截**） */
export function applyHunksToText(text: string, hunks: PatchHunk[], filePath: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  let cursor = 0
  for (const h of hunks) {
    let at: number
    if (h.endOfFile) {
      at = lines.length - h.oldLines.length
      const ok = at >= 0 && findBlock(lines, h.oldLines, at) === at
      if (!ok) {
        throw new Error(`apply_patch: ${filePath} 第 ${h.line} 行的 hunk 匹配不到文件末尾`
          + (h.oldLines[0] ? `（首行：${JSON.stringify(h.oldLines[0])}）` : ''))
      }
    } else {
      at = findBlock(lines, h.oldLines, cursor)
      if (at < 0 && cursor > 0) at = findBlock(lines, h.oldLines, 0)
      if (at < 0) {
        throw new Error(`apply_patch: ${filePath} 第 ${h.line} 行的 hunk 匹配不到`
          + (h.oldLines[0] ? `（首行：${JSON.stringify(h.oldLines[0])}）` : `（${h.oldLines.length} 行上下文）`))
      }
    }
    lines.splice(at, h.oldLines.length, ...h.newLines)
    cursor = at + h.newLines.length
  }
  return lines.join(eol)
}

/** 一条操作预检后的落点与内容（预检全过之后才执行，确保被拒的补丁一个字节都不改） */
type Planned =
  | { kind: 'add'; op: Extract<PatchOperation, { kind: 'add' }>; abs: string; content: string }
  | { kind: 'delete'; op: Extract<PatchOperation, { kind: 'delete' }>; abs: string; before: string }
  | { kind: 'update'; op: Extract<PatchOperation, { kind: 'update' }>; abs: string; moveAbs?: string; before: string; content: string }

/** 路径过闸（plan 模式重定向 / cwd 沙箱 / 路径闸）—— 与 write/edit 同一条口 */
async function gatePath(raw: string, ctx: ToolExecutionContext | undefined, opName: string): Promise<{ abs: string; redirected: boolean; sanctioned: boolean }> {
  const requested = await resolveInputPath(raw, ctx?.cwd)
  const gate = await planGate(requested, ctx)
  if (!gate.sanctioned) {
    await assertWithinSandbox(gate.abs, await sandboxRootsFor(ctx), opName)
    await assertPathGuard(gate.abs, 'write')
  }
  return gate
}

async function planOperations(ops: PatchOperation[], ctx?: ToolExecutionContext): Promise<Planned[]> {
  const fsp = await import('node:fs/promises')
  const out: Planned[] = []
  for (const op of ops) {
    const gate = await gatePath(op.path, ctx, 'apply_patch')
    const abs = gate.abs
    if (op.kind === 'add') {
      if (gate.redirected) throw new Error('plan 模式下不能新增文件：计划文件请用 write')
      if (await fileVersion(abs) !== null) throw new Error(`apply_patch: ${abs} 已存在（Add 要求新文件）`)
      out.push({ kind: 'add', op, abs, content: op.content })
      continue
    }
    if (op.kind === 'delete') {
      if (gate.redirected) throw new Error('plan 模式下不能删除文件')
      const stat = await fsp.stat(abs).catch(() => null)
      if (!stat || !stat.isFile()) throw new Error(`apply_patch: 要删除的文件不存在：${abs}`)
      const ver = await fileVersion(abs)
      const seen = getObserved(abs)
      if (!seen || seen.version !== ver) throw new Error(`apply_patch: 删除前必须先 read ${abs}`)
      out.push({ kind: 'delete', op, abs, before: await fsp.readFile(abs, 'utf8') })
      continue
    }
    // update
    const stat = await fsp.stat(abs).catch(() => null)
    if (!stat || !stat.isFile()) throw new Error(`apply_patch: 要更新的文件不存在：${abs}（新建请用 Add File）`)
    const ver = await fileVersion(abs)
    const seen = getObserved(abs)
    if (!seen || seen.version !== ver) throw new Error(`apply_patch: 更新前必须先 read ${abs}`)
    const before = await fsp.readFile(abs, 'utf8')
    const content = applyHunksToText(before, op.hunks, abs)
    let moveAbs: string | undefined
    if (op.moveTo) {
      const target = await gatePath(op.moveTo, ctx, 'apply_patch')
      if (target.redirected) throw new Error('plan 模式下不能移动文件')
      if (await fileVersion(target.abs) !== null) throw new Error(`apply_patch: 移动目标已存在：${target.abs}`)
      moveAbs = target.abs
    }
    out.push({ kind: 'update', op, abs, moveAbs, before, content })
  }
  return out
}

/** 删除一条文件（已过预检；补一份写前快照，恢复口与 write 同一条） */
async function deleteFile(abs: string, ctx?: ToolExecutionContext): Promise<void> {
  const fsp = await import('node:fs/promises')
  const prior = await fsp.readFile(abs, 'utf8')
  await snapshotBeforeWrite(abs, prior, { sessionId: ctx?.sessionId })
  await fsp.unlink(abs)
}

export const applyPatchTool: AgentTool = {
  name: 'apply_patch',
  description:
    'Create, update, delete, or move UTF-8 text files with one patch. Prefer it over multiple edit calls when a ' +
    'change spans several files or separated regions. Patch text starts with "*** Begin Patch" and ends with ' +
    '"*** End Patch"; use "*** Add File: path" with + lines, "*** Update File: path" (optionally "*** Move to: path") ' +
    'with @@ anchors and space/+/- prefixed lines, "*** End of File" to anchor the last hunk, and "*** Delete File: path". ' +
    'The whole patch is checked before anything is written; a rejected patch changes nothing. Files must be read before ' +
    'update/delete (read-before-write policy).',
  parameters: {
    type: 'object',
    properties: {
      input: { type: 'string', description: '补丁全文（*** Begin Patch … *** End Patch）' },
    },
    required: ['input'],
  },
  usage: '跨文件或跨段落的改动优先用它（一次补丁胜过多次 edit）；单文件小改仍用 edit。补丁先整体校验，被拒时一个字节都不改。',
  dangerous: true,
  requiresNetwork: false,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const input = String(args.input ?? '')
    if (!input.trim()) throw new Error('input 不能为空')
    const ops = parseApplyPatch(input)
    if (!ops.length) throw new Error('补丁里没有任何文件操作')
    const planned = await planOperations(ops, ctx)

    const rows: string[] = []
    let added = 0
    let removed = 0
    for (const p of planned) {
      if (p.kind === 'add') {
        await writeTool.execute({ file_path: p.abs, content: p.content }, ctx)
        rows.push(`Added ${p.abs}`)
        added += measureLineChanges(null, p.content).added
        continue
      }
      if (p.kind === 'delete') {
        await deleteFile(p.abs, ctx)
        rows.push(`Deleted ${p.abs}`)
        removed += measureLineChanges(p.before, '').removed
        continue
      }
      await writeTool.execute({ file_path: p.moveAbs || p.abs, content: p.content }, ctx)
      if (p.moveAbs) {
        await deleteFile(p.abs, ctx)
        rows.push(`Moved ${p.abs} -> ${p.moveAbs}`)
      } else {
        rows.push(`Updated ${p.abs}`)
      }
      const d = measureLineChanges(p.before, p.content)
      added += d.added
      removed += d.removed
    }
    return {
      __text: `Applied patch: ${planned.length} operation(s)\n${rows.join('\n')}`,
      __diff: { added, removed },
    }
  },
}
