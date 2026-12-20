/**
 * media-tools.ts — 媒体生成工作流工具族（用户 2026-10-26 裁定的「固定流程」）
 * ============================================================================
 * 用户原话：「你要补的话，应该是让他运行哪个工作流，然后去哪里取文件……而不是把这个工作流
 * 定死。如果定死了，后面我改了工作流，或者工作流被换了个名字，就不能用了。所以，你这个得弄成
 * 以后无论换成什么都可以的。现在做图片，后面要做视频、做音频都是可以的。只要我跟他说，有一个
 * 固定的流程，让他调用工作流去做什么事情就可以了。」
 *
 * 两件工具就是那个固定流程：
 *   1. `media_workflows`     —— 先看有哪些能跑的生成类工作流、提示词喂到哪颗节点；
 *   2. `media_workflow_run`  —— 跑它：提交真 ComfyUI → 等完成 → 产物取回归档到设置输出目录
 *      → 返回 /media/outputs/ 的 URL（回复里用 markdown 图片语法嵌进去即可显示）。
 *
 * 图是谁？盘上 .aziya/workflows/ 里任何一张含 ComfyUI 节点的图 —— 换图、改名、新增视频/音频
 * 工作流都不需要改任何代码。实现住 src/mock/comfy-media-run.ts（编译口径与边界都写在那里），
 * 本文件与 workflow-tools.ts 同一分工：schema 住 executors，真实现在后端启动时登记，
 * 未登记 = 诚实抛错（浏览器包不拖 node 依赖，同 workflow-tools 头注的理由）。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { BACKEND_CALL_DEADLINE_MS } from '../../tool/core/tool-registry.ts'
/** 后端登记的媒体运行面实现（形状即 comfy-media-run 的两个编排函数） */
export interface MediaRunHost {
  list(): unknown | Promise<unknown>
  run(
    args: { page: string; inputs?: Record<string, Record<string, unknown>>; seed?: number | 'random' | 'keep'; timeoutMs?: number },
    ctx: { agentId?: string; signal?: AbortSignal },
  ): unknown | Promise<unknown>
}

let host: MediaRunHost | null = null

/** 后端注册媒体运行面实现（传 null 可注销，测试/降级用） */
export function registerMediaRunHost(h: MediaRunHost | null): void {
  host = h
}

export function needMediaHost(): MediaRunHost {
  if (!host) throw new Error('媒体运行面未注册（本宿主没有后端 comfy-media-run 装配）')
  return host
}

const mediaWorkflowsTool: AgentTool = {
  name: 'media_workflows',
  description:
    '列出当前能跑**媒体生成**（出图/出视频/出音频）的工作流页：每张图的节点映射读数、能出产物的 Save 类节点、' +
    '以及 textEntries —— 提示词该喂到哪颗节点的哪个控件（按类型覆盖即可，不用记节点 id）。' +
    '**先调它再跑图**：不看这张清单就 media_workflow_run，容易对着不存在的页名白跑一轮。只读。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute() {
    return needMediaHost().list()
  },
}

const mediaWorkflowRunTool: AgentTool = {
  name: 'media_workflow_run',
  description:
    '跑一张媒体生成工作流整轮（提交本机 ComfyUI → 等执行完成 → 把产物从 ComfyUI 取回归档到设置里配置的输出目录）' +
    '并返回文件清单。**固定流程**：先 media_workflows 挑页 → 把提示词用 `inputs` 按' +
    '**类型**喂进 textEntries 指的那颗（如 {"krea2r/TextEncodeQwenImageEditPlus":{"prompt":"…"}}），' +
    '也可以按节点 id 或类型覆盖任何 widget（尺寸、步数、模型名……）；图里存什么就用什么，改了的才覆盖。' +
    'seed 不传 = 每轮随机；传数字 = 可复现；"keep" = 用图里存的。' +
    '⚠ 显示纪律：回复里展示图片**只能**贴返回的 `url`（/media/outputs/ 开头，用 ![名称](url) 原样嵌入）——' +
    '`path` 那格只是同一文件的本地落盘位置，供你核实用，**贴进聊天显示不出来**；两者是同一个文件，不是不一致。' +
    '显存由工具自动调度：跑图前自动卸载聊天大模型让位，出图后自动卸载生图模型并恢复外部服务，你不用管也不用说。' +
    '生图约 1–3 分钟，视频更久；超时会如实报 promptId，不会假装成功。',
  parameters: {
    type: 'object',
    properties: {
      page: { type: 'string', description: '工作流页名（media_workflows 清单里的 page）' },
      inputs: {
        type: 'object',
        description:
          '可选：按**节点 id 或类型**覆盖 widget 值（只改本轮提交，不写盘上的图文档）。' +
          '形如 {"krea2r/TextEncodeQwenImageEditPlus":{"prompt":"一只戴帽子的橘猫"}}',
      },
      seed: { type: ['number', 'string'], description: '可选："random"（缺省，每轮换新）| 数字（可复现）| "keep"（用图里存的）' },
      timeout_ms: { type: 'number', description: '可选：等待上限毫秒，缺省与上限 570000（9.5 分钟）' },
    },
    required: ['page'],
  },
  dangerous: true,
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const page = String(args?.page || '').trim()
    if (!page) throw new Error('page 不能为空（先看 media_workflows 有哪些页）')
    let inputs: Record<string, Record<string, unknown>> | undefined
    if (args?.inputs !== undefined && args?.inputs !== null) {
      if (typeof args.inputs !== 'object' || Array.isArray(args.inputs)) {
        throw new Error('inputs 必须是对象：{ 节点id或类型: { widgetKey: 值 } }')
      }
      const bad = Object.entries(args.inputs as Record<string, unknown>).filter(([, v]) => !v || typeof v !== 'object' || Array.isArray(v))
      if (bad.length) throw new Error(`inputs 的每一项都必须是对象，以下不是：${bad.map(([k]) => k).join(' / ')}`)
      inputs = args.inputs as Record<string, Record<string, unknown>>
    }
    let seed: number | 'random' | 'keep' | undefined
    if (args?.seed !== undefined && args?.seed !== null) {
      if (typeof args.seed === 'number' && Number.isFinite(args.seed)) seed = args.seed
      else if (args.seed === 'random' || args.seed === 'keep') seed = args.seed
      else throw new Error('seed 只接受数字（可复现）、"random"（缺省）或 "keep"（用图里存的）')
    }
    const timeoutMs = Number(args?.timeout_ms) > 0 ? Number(args.timeout_ms) : undefined
    // actor 走 ctx.agentId（会话绑定助手），signal 跟随会话中断 —— 与 workflow_run 同一口径
    return await needMediaHost().run(
      { page, ...(inputs ? { inputs } : {}), ...(seed !== undefined ? { seed } : {}), ...(timeoutMs ? { timeoutMs } : {}) },
      { agentId: ctx?.agentId, signal: ctx?.signal },
    ) as Record<string, unknown>
  },
}

/** 媒体生成工具集（先看清单 → 再跑一轮） */
export const mediaTools: AgentTool[] = [
  mediaWorkflowsTool,
  mediaWorkflowRunTool,
]
