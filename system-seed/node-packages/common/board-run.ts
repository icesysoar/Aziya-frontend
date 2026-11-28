// ============================================================================
// common/board-run.ts — 应用态 (mode:'use') 板块「就地运行」唯一入口 (P0 ②)
// ============================================================================
// 背景: 只读流水线板块 (kb.source / kb.extract / kb.compile / kb.absorb 的 Board.vue)
//   此前只读 ui.executionResults
//   的只读快照, 板块本身没有任何运行入口 —— 不先切编排态跑一遍, 使用态永远是空板,
//   用户不知道该怎么用。
//
// 口径 (与画布 Ctrl+Enter / useWorkflowRunner.onRun 同一引擎管线, 零新增真相源):
//   1) executeGraph(nodes, edges, { targetIds: [本节点] }) —— 引擎按「目标 ∪ 全部祖先」
//      自动补跑上游, 不会跑整张图;
//   2) 结果上收 ui.setPageResults(..., { merge: true, dropIds: bypassed }) ——
//      本轮没执行的节点保留旧结果, 被「忽略」的必须删掉 (挂着上次输出就是假话);
//   3) 状态回调 (onNodeStart/onNodeProgress/onNodeDone) 与画布逐字节同口径,
//      运行锁走 ui.setRunning —— 应用态同样禁二次并发。
import { ref, type Ref } from 'vue'
import { useUiStore } from '../../src/ui-store.ts'
import { executeGraph } from '../../src/core-execution-engine.ts'
import { currentPageKey } from '../../src/wf-workflow-storage.ts'
import {
  addExecutionLog,
  setRunScope,
  clearNodeProgress,
  clearTransientStatuses,
  clearRunFinishStatuses,
  resetNodeStatuses,
  setNodeProgress,
  setNodeStatus,
  noteNodeOutcome,
} from '../../src/core-execution-status.ts'
import { logger } from '../../src/core-logger.ts'
import { nodeOutcomeStatus } from '../../src/core-replica-fragment.ts'
// P0: 应用态「就地运行」与画布 Ctrl+Enter 共用同一份「用户输入」提交值（没提交 ⇒ undefined）
import { userMessageForRun, inputSeedsForRun } from '../task/core/task-user-input-draft.ts'

export interface BoardRunApi {
  /** 本板自己的运行中标记 (与全局 ui.isRunning 同为忙判据) */
  busy: Ref<boolean>
  /** 就地运行本节点 (自动先补跑它的全部上游) */
  runSelf: () => Promise<void>
}

export function useBoardRun(getNodeId: () => string | undefined): BoardRunApi {
  const ui = useUiStore()
  const busy = ref(false)

  async function runSelf(): Promise<void> {
    const id = getNodeId()
    if (!id || busy.value || ui.isRunning) return
    const allNodes = (ui.nodes || []) as any[]
    if (!allNodes.some((n) => n?.id === id)) {
      ui.setErrorMessage('该节点不在当前工作流画布上，无法就地运行', 6000)
      return
    }
    busy.value = true
    ui.setRunning(true)
    resetNodeStatuses()
    try {
      // 2026-11-06 端口契约（42cf2fe8）：`用户输入` 只读入端口 INPUT，三条运行口都要把
      // 同一份提交值从端口投进去（只给 userMessage ⇒ 这条就地运行仍会停①）。
      const userMessage = userMessageForRun(allNodes)
      const { results, logs, errors, duration, bypassed } = await executeGraph(
        allNodes,
        (ui.edges || []) as any[],
        {
          targetIds: [id],
          userMessage,
          inputSeeds: inputSeedsForRun(allNodes, userMessage),
          sessionId: 'wf:' + currentPageKey(),
          onLog: (msg: string) => logger.info('[Engine]', msg),
          onNodeLog: (entry: any) => addExecutionLog(entry),
          onNodeStart: (nodeId: string) => setNodeStatus(nodeId, 'running'),
          // 蓝图壳那圈进度环的分母（容器内部本轮跑哪几颗，见 execution-engine 的 onNestedRunOrder）。
          // 不传 ⇒ 壳只能按「它自己一颗在跑」画，里面跑了八格屏上也看不出来。
          onNestedRunOrder: (containerId: string, ids: string[]) => setRunScope(containerId, ids),
          onNodeProgress: (nodeId: string, p: { value: number; max: number } | null) => {
            if (!p) { clearNodeProgress(nodeId); return }
            setNodeProgress(nodeId, p)
          },
          onNodeDone: (nodeId: string, _t: string, out?: unknown, err?: unknown) => {
            noteNodeOutcome(nodeId, out, err)
            clearNodeProgress(nodeId)
          },
        },
      )
      ui.setPageResults(
        results as unknown as Map<string, Record<string, unknown>>,
        logs, errors, duration,
        { merge: true, dropIds: (bypassed || []) as string[] },
      )
      if (errors.length) ui.setErrorMessage(`运行失败：${errors.length} 个节点出错`, 8000)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      logger.error('[BoardRun]', msg)
      ui.setErrorMessage('运行失败：' + msg, 8000)
    } finally {
      busy.value = false
      ui.setRunning(false)
      clearRunFinishStatuses()
    }
  }

  return { busy, runSelf }
}
