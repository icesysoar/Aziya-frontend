/**
 * automation-host.ts — 自动化动作面在 Agent 工具侧的唯一调用口（宿主注入）。
 * 为什么：两族工具曾在 execute 里动态 import routes-automation，而 rollup 跟着动态 import 一起打 ⇒ runtime-data 的 fileURLToPath 进浏览器包、vite build 当场红。
 * 解法同 registerWorkflowRunHost / registerKbToolHost / subagent-job-tool：执行器层只持函数引用，由 mock/server.ts 启动时登记实现；渲染层无宿主就诚实抛「未注册」，不静默返回空（§1.6）。
 * 单一 dispatch 点没变多：动作实现仍只有 routes-automation.ts:runAutomationAction 一处，节点面/REST 面/工具面三条路都收敛到它（§0 硬规则 2）。
 */

/** 动作层的信封形状（routes-automation 自己的约定：{ok, error?, outputs?}） */
export interface AutomationEnvelope {
  ok?: boolean
  error?: string
  outputs?: Record<string, string>
}

export type AutomationExec = (action: string, params: Record<string, unknown>) => Promise<AutomationEnvelope>

let host: AutomationExec | null = null

/** 后端登记动作实现（传 null 可注销，测试/降级用） */
export function registerAutomationHost(fn: AutomationExec | null): void {
  host = fn
}

export function needAutomationHost(): AutomationExec {
  if (!host) {
    throw new Error('自动化动作面未注册（本进程没有后端 /api/automation 装配）—— 操控类工具只在带后端的进程里能真执行')
  }
  return host
}

/**
 * 两族工具共同的调用口：跑一个动作，失败就把原因抛到句面上。
 * 失败绝不折叠成「成功但空」：outputs 里少一格也是失败，因为调用方（模型）据此判断页面状态。
 */
export async function runAutomation(action: string, params: Record<string, unknown>): Promise<Record<string, string>> {
  const r = await needAutomationHost()(action, params)
  if (!r || r.ok !== true) throw new Error(String(r?.error || `动作 ${action} 未成功（无明细）`))
  return r.outputs || {}
}

/** 只读读数用的宽容版：动作本身 ok:false 也要把 outputs 带回去（快照的 TEXT 在失败时同样有意义） */
export async function readAutomation(action: string, params: Record<string, unknown>): Promise<AutomationEnvelope> {
  return needAutomationHost()(action, params)
}
