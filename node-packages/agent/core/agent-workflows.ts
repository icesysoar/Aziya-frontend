/**
 * lib/agent-workflows.ts — 「工作流清单 + 专责授权」的界面侧读口
 * ============================================================================
 * 为什么单独一个文件：档案卡的「负责的工作流」多选需要一张页名清单，而清单的真相源
 * 是 `GET /api/workflows/index`（`listWorkflowDocs` 现算）。
 *
 * ⚠️ 不用 `/api/workflow/list` 与 `/api/workflows`：那两条今天**硬回空数组**
 *   （`routes-workflow.ts:62` 与 `:57` 各一行 `return rsend(res, 200, [])`），
 *   是 §1.6 意义上的假端点 —— 拿它做数据源会让分区永远显示「没有可授权的图」，
 *   看着像配好了但一条没有。已挂账（见任务账 行的括注）。
 *
 * 解析专责清单走 `workflow-ownership.parseOwnedWorkflows` —— 与后端执行时的裁决
 * 同一个函数，界面显示「主责 wq」而执行侧按另一套口径放行，就是又一次人机不一致。
 */
import type { ConnectionConfig } from '../../../src/core-types.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import { parseOwnedWorkflows, type OwnedWorkflow, type WorkflowRole } from '../../../src/wf-workflow-ownership.ts'
export interface WorkflowSummary {
  page: string
  name: string
  nodeCount: number
  edgeCount: number
}

interface WorkflowsIndexResp {
  workflows?: Array<Record<string, unknown>>
}

/** 全部工作流文档（按最后修改倒序，与节点库「工作流」Tab 同源同序） */
export async function workflowsIndex(cfg: ConnectionConfig): Promise<WorkflowSummary[]> {
  const r = (await restFetch(cfg, '/api/workflows/index').catch(() => null)) as WorkflowsIndexResp | null
  const list = Array.isArray(r?.workflows) ? r!.workflows! : []
  return list.map((w) => ({
    page: String(w?.page ?? ''),
    name: String(w?.name ?? w?.page ?? ''),
    nodeCount: Number(w?.nodeCount) || 0,
    edgeCount: Number(w?.edgeCount) || 0,
  })).filter((w) => w.page)
}

/** 档案 → 专责清单（容错解析：坏条目丢掉但计数留痕，界面要能说「有 N 条读不懂」） */
export function ownedFromConfig(cfg: unknown): { owned: OwnedWorkflow[]; dropped: unknown[] } {
  const raw = (cfg as { workflows?: { owned?: unknown } } | undefined)?.workflows?.owned
  return parseOwnedWorkflows(raw)
}

/** 一页在这一份档案里的角色（未授权 = null） */
export function roleForPage(owned: OwnedWorkflow[], page: string): WorkflowRole | null {
  return owned.find((o) => o.page === page)?.role ?? null
}

/** 三态标签（界面分段按钮与拒绝理由共用） */
export const WORKFLOW_ROLE_CHOICES: Array<{ value: '' | WorkflowRole; label: string; hint: string }> = [
  { value: '', label: '不负责', hint: '这位助手不参与该图' },
  { value: 'owner', label: '主责', hint: '该图的主要负责人' },
  { value: 'support', label: '协助', hint: '辅助主负责人' },
]
