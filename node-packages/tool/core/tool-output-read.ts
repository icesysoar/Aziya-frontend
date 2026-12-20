/**
 * tool-output-read.ts — 被预算收窄过的工具输出，**回得去**的那一件工具
 * ============================================================================
 * 参照物 DSH 的做法是把全文写进临时文件，省略标记里给一个路径，让模型用现成的 `read` 分段取。
 * 2026-11-07 起我们也落盘（`result-budget.ts` → 仓库临时区 `.tmp/tool-results/`）；这一件仍然保留：
 * 本轮内存快取读起来不用扫盘，而且渲染进程写不了盘时它是唯一那条路。
 * 只读本轮自己产出的东西：这个工具本身不碰文件系统、不联网、不吃工作工具档位（与频道三工具同族 ——
 * 它展开的是模型刚刚失去的那一段，不是新能力）。
 */
import type { AgentTool } from './tool-registry.ts'
import { recallToolOutput, listRecalledIds } from '../../agent/core/core-result-budget.ts'
/** 这件工具的名字（省略标记与 `toolResultMessage` 共用这一份，不另写第二遍字符串） */
export const TOOL_OUTPUT_READ = 'tool_output_read'

const DEFAULT_LINES = 80
const MAX_LINES = 400

export function createToolOutputReadTool(): AgentTool {
  return {
    name: TOOL_OUTPUT_READ,
    description:
      '把这一回合里**被预算收窄过**的工具输出取回来。工具结果里若出现「…（省略 N 字…）」，'
      + '那一条的省略标记里带着 call_id：用它取回被省掉的段。offset 是行号（1 基），limit 是行数'
      + `（缺省 ${DEFAULT_LINES}，最多 ${MAX_LINES}）。只认本轮之内的工具输出，不读文件、不联网。`
      + '全文同时也落盘在省略标记给的**工作区路径**里，要整段就直接用 read 读那个文件。',
    parameters: {
      type: 'object',
      properties: {
        call_id: { type: 'string', description: '省略标记里写的那个 tool_call id' },
        offset: { type: 'integer', description: `从第几行开始（1 基），缺省 1` },
        limit: { type: 'integer', description: `取多少行，缺省 ${DEFAULT_LINES}，最多 ${MAX_LINES}` },
      },
      required: ['call_id'],
    },
    concurrencySafe: true,
    execute(args: Record<string, unknown>) {
      const id = String(args?.call_id ?? '').trim()
      if (!id) return { ok: false, reason: '没带 call_id —— 被收窄的那条工具结果里，省略标记最后写着它' }
      const stored = recallToolOutput(id)
      if (!stored) {
        const known = listRecalledIds()
        return {
          ok: false,
          reason: known.length
            ? `本轮没有这一条（id："${id}"）。现在还能取回的只有：${known.join('、')}。`
              + '没收窄过的调用本来就没有副本 —— 它的原文当回合就整条给你了。'
            : `本轮没有还能取回的工具输出（id："${id}"）。没有省过东西，就没有要取回的段。`,
        }
      }
      const lines = stored.text.split('\n')
      const from = Math.max(1, Number(args?.offset) || 1)
      const count = Math.min(MAX_LINES, Math.max(1, Number(args?.limit) || DEFAULT_LINES))
      const page = lines.slice(from - 1, from - 1 + count)
      const lastLine = from - 1 + page.length
      return {
        ok: true,
        tool: stored.name,
        call_id: id,
        totalLines: lines.length,
        // 行号区间一定要给：模型下一步要「接着往下读」靠的就是这一个数，不给它就只能重头再来
        lines: page.length ? `${from}..${lastLine}` : '(这一行号上没有内容)',
        text: page.join('\n'),
        ...(lastLine < lines.length
          ? { more: `后面还有 ${lines.length - lastLine} 行，接着读用 offset=${lastLine + 1}` }
          : {}),
      }
    },
  }
}
