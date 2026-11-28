/**
 * present-tool.ts — 交付文件声明（对齐 DSH `tool-present` · 2026-11-13）
 * ============================================================================
 * 为什么要有：DSH 里模型把「最终成品」以一张文件卡交给用户，靠的是 `present` 这件工具 ——
 *   `{ files: [{ path, description? }] }` → 校验是**已存在的普通文件** → 回一句
 *   `Presented <path>`；宿主在**回合结束之后**才把这几张卡摆出来（中途用户还要答问时，
 *   应该直接在消息里给链接，而不是先 present）。
 *
 * 与 DSH 对齐的几处硬口径：
 *   - 相对路径按**会话工作目录**解析；绝对路径可以指向工作区外（下载目录、临时目录都算交付物来源）；
 *   - 只读元数据、**不读内容、不复制** —— 用户打开的就是当前那份文件；
 *   - 单次 1–8 个（DSH maxFiles=8），并且提示词建议 1–2 个、最多 4 个；
 *   - 目录 / 不存在的路径 / 符号链接末端不是普通文件 → 整次拒绝（不做「部分成功」，
 *     否则模型会以为剩下的也交了）。
 *
 * 模型面文本刻意走 `__text`（`Presented <path>` 一行一个），与 DSH 的 `render` 同形；
 * `__structured` 留给 UI / HTTP 工具面读，两边不各拼一份。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
/** 单次调用上限（DSH `maxFiles` 默认值，也是它 enforced ceiling 的同一条） */
const MAX_FILES = 8
/** 单条描述的字数上限：描述会随会话文档落盘，不能让它变成第二份正文 */
const MAX_DESCRIPTION = 200

export interface PresentedFileEntry {
  path: string
  description?: string
}

/**
 * present — 把已存在的文件声明为本次交付物。
 * 失败即整次抛错：DSH 同样是「一个不合法 → 整次拒绝」。
 */
export const presentTool: AgentTool = {
  name: 'present',
  description:
    'Declare existing files as final deliverables for the user. '
    + 'Hosts may show presented files only after your turn ends, so call it once the files are final. '
    + 'If the user needs to review files earlier, such as before a tool call that waits for their answer, link them in your message instead. '
    + 'Use it when the user needs a separate file, especially Office documents, spreadsheets, and slide decks; '
    + 'prefer your final response when that suffices. The user opens the current files; their contents are not copied.',
  parameters: {
    type: 'object',
    properties: {
      files: {
        type: 'array',
        description: 'Usually the 1-2 most important deliverables; at most 4 per call.',
        items: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Path of an existing regular file. Relative paths use the Session working directory.',
            },
            description: { type: 'string', description: 'Brief description for the user.' },
          },
          required: ['path'],
        },
      },
    },
    required: ['files'],
  },
  // 只读元数据、不写盘；但它是「对外交付」这个动作本身，不做成只读档（readonly 只影响界面分组）
  dangerous: false,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const list = Array.isArray(args.files) ? args.files : []
    if (list.length === 0 || list.length > MAX_FILES) {
      throw new Error(`present accepts 1 to ${MAX_FILES} files（收到 ${list.length} 个）`)
    }
    const path = await import('node:path')
    const fsp = await import('node:fs/promises')
    const cwd = ctx?.cwd || process.cwd()
    const files: PresentedFileEntry[] = []
    for (const raw of list) {
      const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
      const given = String(item.path ?? '').trim()
      if (!given) throw new Error('present requires a non-empty file path')
      const abs = path.isAbsolute(given) ? path.normalize(given) : path.resolve(cwd, given)
      const stat = await fsp.stat(abs).catch(() => null)
      // 悬空符号链接 / 不存在：交给模型自己 read 或创建后重试（措辞对齐 DSH 的 FsError）
      if (!stat) {
        throw new Error(`Cannot present ${given}: file not found. Check the path, create the file if needed, and retry.`)
      }
      if (!stat.isFile()) throw new Error(`Cannot present ${given}: not a regular file`)
      const desc = String(item.description ?? '').trim().slice(0, MAX_DESCRIPTION)
      files.push({ path: abs, ...(desc ? { description: desc } : {}) })
    }
    return {
      // 模型读到的就是 DSH 那几行 —— 一行一个已交付路径
      __text: files.map((f) => `Presented ${f.path}`).join('\n'),
      __structured: { files },
    }
  },
}
