// @ts-nocheck
//；platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/* 执行状态门面（候选 1）：实现已拆进 core-node-status（离散状态/运行时/进度/输出/单步）与 core-execution-log（日志/跨窗/落盘）。
   本文件只做两件事：re-export 保持 25 处调用者零改动；noteNodeOutcome 作为跨两块的唯一编排口。 */
export * from './core-node-status.ts'
export * from './core-execution-log.ts'

import { nodeOutcomeStatus } from './core-replica-fragment.ts'
import { setNodeStatus, setNodeOutputs, setNodeErrorText, clearNodeErrorText } from './core-node-status.ts'
import { addExecutionLog } from './core-execution-log.ts'

/** 这颗这一轮的结果怎么写：状态 + 错因 + 输出一起落，四条运行入口共用这一个口。 */
export function noteNodeOutcome(id: string, out?: unknown, err?: unknown): void {
  setNodeStatus(id, nodeOutcomeStatus(out, err))
  if (out !== undefined && out !== null && typeof out === 'object' && !Array.isArray(out)) setNodeOutputs(id, out as Record<string, unknown>)
  else if (out === undefined || out === null) setNodeOutputs(id, null)
  else setNodeOutputs(id, { value: out })
  if (err) {
    setNodeErrorText(id, err)
    addExecutionLog({ type: '节点', level: 'error', nodeId: String(id), message: `节点 ${id} 运行失败：${String((err as Error)?.message || err).slice(0, 200)}` })
  }
  else clearNodeErrorText(id)
}
