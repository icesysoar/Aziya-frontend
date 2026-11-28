/**
 * workflow-tools.ts — 工作流驱动 Agent 工具族（§2.10 规则 2「能力优先经通用运行面暴露」）
 * ============================================================================
 * 让聊天里的助手能驱动工作流，而不只是聊工作流。四件工具全部转调
 * `src/mock/run-surface.ts` —— 那张表在 §2.7 里写得很清楚：**后端运行装配的唯一实现**，
 * `/api/run/*` 四个通用端点与 `mcp-aziya-server.ts` 五个 `aziya_*` 工具都是它的读者。
 * 所以这里既不开新端点（§2.7「禁止一域一个 run 端点」），也不自己再拼一台引擎。
 *
 * ⚠️ 为什么走「宿主注入 handler」而不是 `await import('../node-packages/task/core/task-run-surface.ts')`：
 *   `createAgentTools()` 会被 `remote.ts` 打进**浏览器包**（`call-llm.ts` 在 app-core chunk 里），
 *   而 run-surface 顶层静态引 `node:fs` / `node:path` 与整棵 wq 执行器树。动态 import 也只是
 *   把它挪进一个异步 chunk —— 浏览器里那段 chunk 永远执行不到，却要在构建期解析、在 dist 里
 *   留一份死货。同 `self-profile-tool.ts`（）的分工：schema 住在 executors，
 *   真实现在后端启动时登记。未登记 = 诚实抛错，不伪装成功（§1.6）。
 *
 * 权限边界照 §2.7 B1：**只读 + 运行**，四件里没有一件能改图（增删节点 / 连线 / 写 workflow 文档）。
 * 复位 STATE（`aziya_reset_state` 那一件）刻意不做成 agent 工具 —— 它会清空已提交记录与排除族，
 * 属于重跑准备，需要人明确在场，不归模型自主决定的范围。
 */
import type { AgentTool } from '../node-packages/tool/core/tool-registry.ts'
// P5：值导入（写成 import type 就是跑起来才 ReferenceError，判据见 tool-deadline 锁 ⑤-4）
import { BACKEND_CALL_DEADLINE_MS } from '../node-packages/tool/core/tool-registry.ts'
import { structuredToolResult } from './core-structured-result.ts'
/** 调用者身份（正向授权要读它；由 ctx.agentId 透传，模型无法伪称他人） */
export interface WorkflowRunActor {
  agentId?: string
}

/** 后端登记的运行面实现（形状即 run-surface 导出的四个函数 + 授权裁决，见 mock/server.ts 注册处） */
export interface WorkflowRunHost {
  capabilities(): unknown
  // `inputs` 是按 nodeId/type 覆盖 widgetValues 的那条口（run-surface 早已支持、
  // REST 的 /api/run/workflow 也一直在传）。此前工具面**独独不能传** ⇒ 同一个整链运行，
  // 人从 REST 能喂参数、控制器从工具喂不进去，只能退化成「跑一轮默认参数」。
  // 这是 §1.6「人机同一契约」上的一个真实缺口，2026-09-29 补齐。
  runWorkflow(page: string, opts?: { allowPartial?: boolean, inputs?: Record<string, Record<string, unknown>>, /** 「单独输出」：目标 ∪ 全部祖先；与浏览器面 executeGraph 同一个参数名 */ targetIds?: string[] }, actor?: WorkflowRunActor): Promise<unknown> | unknown
  runNode(body: { type?: unknown; inputs?: unknown; widgetValues?: unknown }, actor?: WorkflowRunActor): Promise<unknown> | unknown
  getRunState(page: string): unknown
}

let host: WorkflowRunHost | null = null

/** 后端注册运行面实现（传 null 可注销，测试/降级用） */
export function registerWorkflowRunHost(h: WorkflowRunHost | null): void {
  host = h
}

export function needHost(): WorkflowRunHost {
  if (!host) throw new Error('工作流运行面未注册（本宿主没有后端 /api/run 装配）')
  return host
}

/**
 * 失败时的散文行：从 `errors` 派生（单一真相源，不另拼第二份事实）。
 * 运行面整链一轮里**单节点抛错不会中止全图**（错误收进 `errors[]`，其余节点照跑）——
 * 所以外层必须把「哪些节点、为什么」说到句面上，调用方才反应得过来（比如换一张卡再领）。
 * 成功时返回 undefined ⇒ `structuredToolResult` 落回 `readout(data)` 兜底。
 */
function runFailureLine(result: Record<string, unknown>): string | undefined {
  const errs = Array.isArray(result?.errors) ? (result.errors as Array<Record<string, unknown>>) : []
  if (!errs.length) return undefined
  const detail = errs
    .map((e) => `[${String(e?.nodeType ?? e?.nodeId ?? '?')}] ${String(e?.error ?? '')}`)
    .join('；')
    .slice(0, 400)
  return `本轮 ${errs.length} 个节点失败：${detail}`
}

/** 能力面如实投影：provenance 表是装配自检用的，喂给模型只会占注意力，剥掉 */
function projectCapabilities(raw: unknown, page?: string): unknown {
  const c = raw as {
    workflows?: Array<Record<string, unknown>>
    runnableTypes?: string[]
    unrunnableTypes?: string[]
    notes?: string[]
  }
  const all = Array.isArray(c?.workflows) ? c.workflows : []
  return {
    workflows: page ? all.filter((w) => String(w?.page) === page) : all,
    runnableTypeCount: c?.runnableTypes?.length ?? 0,
    runnableTypes: c?.runnableTypes ?? [],
    unrunnableTypes: c?.unrunnableTypes ?? [],
    notes: c?.notes ?? [],
  }
}

const workflowCapabilitiesTool: AgentTool = {
  name: 'workflow_capabilities',
  description:
    '列出机器调用面当前能驱动哪些工作流与节点类型：每张图的节点/边数、是否可整链运行、缺哪些执行器，' +
    '以及 runnableTypes / unrunnableTypes 全集。**先调它再决定跑什么** —— 九张图里目前只有少数能被后端整链跑通，' +
    '不看能力面就下手，只会拿到一句「该图含 N 个后端无执行器的节点类型」。只读，不改任何东西。',
  parameters: {
    type: 'object',
    properties: {
      page: { type: 'string', description: '可选：只看某一张图（页名，如 wq / minimax-h3）' },
    },
    required: [],
  },
  concurrencySafe: true,
  // P5：与 workflow_run 同一族（同一个后端宿主，挂住就整轮等不到回话）。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>) {
    const page = String(args?.page || '').trim() || undefined
    return projectCapabilities(needHost().capabilities(), page)
  },
}

const workflowRunTool: AgentTool = {
  name: 'workflow_run',
  description:
    '跑指定页工作流整链一轮（与前端「运行整链」同一台引擎、同一口径）。默认**先体检**：' +
    '图里只要有一个类型后端没有执行器就拒绝整链运行，并点名缺哪些类型 —— 跑一半把 STATE 记错' +
    '比不跑更糟（wq/memory 这类节点会写轮次账本）。确需观察半成品才传 allowPartial:true。' +
    '返回含拓扑序 order、各节点出端口 results、errors 与 logs。不提供任何改图能力：' +
    '`inputs` 只改**本轮内存里**各节点的 widget 值，图文档（data/workflows/<page>.json）一字不动。' +
    '若你的档案设了「负责的工作流」，则只能跑清单内的页；被拒时理由会列出你的专责清单。',
  parameters: {
    type: 'object',
    properties: {
      page: { type: 'string', description: '工作流页名（data/workflows/<page>.json 的 <page>）' },
      allowPartial: { type: 'boolean', description: '默认 false；true 才允许在缺执行器时跑半成品' },
      inputs: {
        type: 'object',
        description:
          '可选：按 **节点 id 或节点类型** 覆盖该节点的 widgetValues（只改本轮内存执行，不写盘）。' +
          '形如 {"wq/digging":{"region":"KOR","universe":"TOP600"}} —— 用类型就不依赖图内随机 id。',
      },
      targetIds: {
        type: 'array',
        description:
          '可选「单独输出」：只跑这些节点 **及其全部上游**，其余这一轮不执行（与画布浮窗那颗 ▶ 同一个语义）。' +
          '形如 ["chat-output-1"]。范围外的节点不参与体检（它的类型缺执行器与这一轮无关，' +
          '不再因此拒跑整链）。不给就是整链。',
      },
    },
    required: ['page'],
  },
  dangerous: true,
  // P5：整链一轮实测 101–170s（任务账 /的读数），所以时限必须宽于
  //        任何一条合法运行，又不能高过回合看门狗 —— 口径只在 BACKEND_CALL_DEADLINE_MS 一处。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: string }) {
    const page = String(args?.page || '').trim()
    if (!page) throw new Error('page 不能为空（先看 workflow_capabilities 有哪些页）')
    // inputs 的形状必须是「字符串 → 对象」：传进来的是模型给的 JSON，形状不对时
    // **不能静默丢掉**（丢掉 = 这一轮跑的还是默认参数，而调用方以为自己指定过），
    // 也不能原样透传（引擎会把它当值袋读，坏形状会静默少覆盖几个节点）。
    let inputs: Record<string, Record<string, unknown>> | undefined
    if (args?.inputs !== undefined && args?.inputs !== null) {
      if (typeof args.inputs !== 'object' || Array.isArray(args.inputs)) {
        throw new Error('inputs 必须是对象：{ 节点id或类型: { widgetKey: 值 } }')
      }
      const bad = Object.entries(args.inputs as Record<string, unknown>).filter(([, v]) => !v || typeof v !== 'object' || Array.isArray(v))
      if (bad.length) throw new Error(`inputs 的每一项都必须是对象，以下不是：${bad.map(([k]) => k).join(' / ')}`)
      inputs = args.inputs as Record<string, Record<string, unknown>>
    }
    // 「单独输出」的机器面。给坏了**必须报错**而不是丢掉 —— 丢掉就变成「你以为只跑到
    // 这几颗，实际整链跑了一轮」，而那正可能是烧掉配额的那一种（与 inputs 同一条纪律）。
    let targetIds: string[] | undefined
    if (args?.targetIds !== undefined && args?.targetIds !== null) {
      if (!Array.isArray(args.targetIds)) throw new Error('targetIds 必须是节点 id 的数组，如 ["chat-output-1"]')
      const bad = args.targetIds.filter((x: unknown) => typeof x !== 'string' || !x.trim())
      if (bad.length) throw new Error(`targetIds 的每一项都必须是非空字符串，收到 ${bad.length} 项不是`)
      targetIds = (args.targetIds as string[]).map((s) => s.trim())
      if (targetIds.length === 0) throw new Error('targetIds 是空数组：没有终点就没有要跑的节点（要跑整链就别传这个参数）')
    }
    // actor 走 ctx.agentId（后端注入的会话绑定助手），模型传什么都改不了它 ——
    // 与 update_self_profile 同一口径，专责裁决因此不可被提示词绕过。
    // 返回必须走 structuredToolResult：运行面回 `ok:false`（单节点错误收进 errors，
    // 整链照跑完）时工具面要**自报失败**（同一口径、page_command 同一实现）——
    // 2026-09-30 接管实测 wf-tasks：换 id 重跑时 task/claim 抛了「已被 …领取」，外层却
    // ok:true，把领取冲突折叠成假成功（§1.6）。
    const result = (await needHost().runWorkflow(
      page,
      { allowPartial: args?.allowPartial === true, ...(inputs ? { inputs } : {}), ...(targetIds ? { targetIds } : {}) },
      { agentId: ctx?.agentId },
    )) as Record<string, unknown>
    return structuredToolResult(`workflow_run ${page}`, result, runFailureLine(result))
  },
}

const workflowRunNodeTool: AgentTool = {
  name: 'workflow_run_node',
  description:
    '跑单个节点（走同一台引擎，造一张单节点图）—— 必填端口校验 / 扇入展平 / 错误形状与整链一致。' +
    '用于调试某一环、或在整链会重复烧配额时只复算一个节点。没有该类型执行器时如实拒绝并指向能力面。',
  parameters: {
    type: 'object',
    properties: {
      type: { type: 'string', description: '节点类型，如 wq/digging、auto.fs_read' },
      inputs: { type: 'object', description: '入站端口值（覆盖上游）' },
      widgetValues: { type: 'object', description: 'widget 值（覆盖面板默认）' },
    },
    required: ['type'],
  },
  dangerous: true,
  // P5：与 workflow_run 同一族（同上）。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: string }) {
    const type = String(args?.type || '').trim()
    if (!type) throw new Error('type 不能为空（见 workflow_capabilities 的 runnableTypes）')
    // 同 workflow_run：运行面回 ok:false ⇒ 自报失败（同一实现、同一判据，§1.6）
    const result = (await needHost().runNode({ type, inputs: args?.inputs, widgetValues: args?.widgetValues }, { agentId: ctx?.agentId })) as Record<string, unknown>
    return structuredToolResult(`workflow_run_node ${type}`, result, runFailureLine(result))
  },
}

const workflowStateTool: AgentTool = {
  name: 'workflow_state',
  description:
    '读某页工作流的运行期 STATE（wq 域 = round / path / excluded_datasets / family_pass_count / ' +
    'submittable / no_pass_streak，四不变量与 STOP 判定的依据）。没有后端 STATE 文档的域如实返回 ' +
    'recorded:false，不会拿空对象冒充「有状态且为空」。只读。',
  parameters: {
    type: 'object',
    properties: {
      page: { type: 'string', description: '页名，默认 wq' },
    },
    required: [],
  },
  concurrencySafe: true,
  // P5：与 workflow_run 同一族（同上）。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>) {
    return needHost().getRunState(String(args?.page || 'wq').trim() || 'wq')
  },
}

/** 工作流驱动工具集（顺序：先看能力 → 再跑整链 → 再调单节点 → 读状态） */
export const workflowTools: AgentTool[] = [
  workflowCapabilitiesTool,
  workflowRunTool,
  workflowRunNodeTool,
  workflowStateTool,
]
