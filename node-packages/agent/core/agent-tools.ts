/**
 * agent-tools.ts — Agent 内置真实工具（platform-08-1 V3），本文件是工具名册的装配口。
 * 名册真相源始终是 `createAgentTools()` 本身（界面与机器锁从它派生，不抄注释里的数字）；
 * ask_user_question / subagent 由 execution-engine 在会话侧注入，不进本表（要拿前端 UI handler / 父会话模型通道）。
 * 设计约束：尊重 ToolExecutionContext.signal；失败抛错（agent-loop 统一转 isError），不返回假成功；
 * 危险工具 dangerous:true 由 agent-loop V4 审批闸拦截，本层只做二次校验；纯 TS，只依赖 node 内建。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
// : 工作工具（对齐 dsh 的 tool-fs / tool-fs-search / tool-bash / tool-todo 规格，自写实现）
import { editTool, readTool, writeTool } from '../../agent/core/core-fs-tools.ts'
// 2026-11-13（对齐 DSH apply_patch）：跨文件的一次性补丁工具
import { applyPatchTool } from '../../agent/core/core-apply-patch.ts'
// 2026-11-13（对齐 DSH present）：把成品文件以交付卡交出去
import { presentTool } from '../../agent/core/core-present-tool.ts'
import { globTool, grepTool } from '../../tool/core/tool-search-tools.ts'
import { bashTool, terminalTool } from '../../../src/sys-shell-tools.ts'
import { todoWriteTool } from '../../task/core/task-todo-tools.ts'
import { todoListTools } from '../../task/core/task-list-tools.ts'
import { goalTools } from '../../agent/core/core-goal-tools.ts'
// platform-08-1 V8: 第二批工作工具（对齐 dsh tool-web / tool-jobs / tool-skill / read_image）
// ⚠️ ask_user_question 不在此注册 —— 它是**前端本地工具**（需 UI 交互），由 execution-engine 注入
import { readImageTool } from '../../media/core/media-image-tools.ts'
import { historySearchTool, historyReadTool } from '../../agent/core/core-history-tools.ts'
import { jobKillTool, jobListTool, jobOutputTool } from '../../task/core/task-jobs-tools.ts'
import { previewCheckTool, servePreviewTool } from '../../agent/core/core-preview-tools.ts'
import { checkRuntimeEnvTool } from '../../agent/core/core-env-tools.ts'
import { listScheduledRunsTool } from '../../task/core/task-schedule-tools.ts'
// G12: 用户/助手定时提示 CRUD（对 DSH schedule_*），宿主由 server 注册
import { scheduleTools } from '../../task/core/task-schedule-dsh-tools.ts'
import { skillTool } from '../../skill/core/skill-tool.ts'
import { webFetchTool, webSearchTool } from '../../net/core/net-web-tools.ts'
// MS-2 nodes-62: 节点包装卸工具（Agent 自主造血；与画布 meta.install/meta.uninstall 同源编排）
import { metaTools } from '../../agent/core/core-meta-tools.ts'
// : 外部工具面子代理委派（后端 job 化；执行实现由 mock server 启动时 registerSubagentJobHost 登记）
import { subagentJobTool } from './agent-subagent-job-tool.ts'
// G8: 分身树管控四件（对齐 dsh list_agents/send_message/interrupt_agent/wait_agent）——
// 读进程内分身树账（subagent-tree.ts），前台/后台登记各自在委派件里发生
import { subAgentControlTools } from './agent-subagent-control-tools.ts'
// : 自主档案调整工具（identity/ishiki 写回会话绑定助手；handler 由后端注册）
import { updateSelfProfileTool } from '../../agent/core/core-self-profile-tool.ts'
// WorkBuddy 式记忆对齐（2026-09-28）：长期记忆 save/list/search/forget，
// 落点=既有 agent:<id> 单一真相源；handler 由后端注册（同 self-profile 惯例）
import { memoryTool } from '../../memory/core/memory-tool.ts'
// 工作流驱动族（转调 §2.7 通用运行面的唯一实现；handler 同样由后端注册）
import { workflowTools } from '../../../src/wf-workflow-tools.ts'
// 媒体生成族（2026-10-26 用户裁定的「固定流程」：跑哪张图、去哪取件，图不绑死；
// 实现 = mock/comfy-media-run.ts，宿主由后端启动时登记 —— 同 workflowTools 的分工）
import { mediaTools } from '../../media/core/media-tools.ts'
import { browserTools } from '../../net/core/net-browser-tools.ts'
// 桌面操控族（2026-10-07）：与 browser_* 同一条后端 dispatch（runAutomationAction），
// 靶子从页面换成操作系统桌面。实现住 mock/desktop-control.ts，本层只有 schema 与参数消毒。
import { computerTools } from '../../net/core/net-computer-tools.ts'
// 2026-09-29 接管能力补齐：两件「碰应用自己」的面 —— 此前 29 件里**没有一件**能
// 操作前端页面功能或改应用存储数据（实测：接管者只能拿 http_request 自己拼 URL 与鉴权）。
// page_command = 做事（板块上的按钮动作，枚举、不含改图），data_store = 改账（读写盘上数据）。
import { pageTools } from '../../agent/core/core-page-tools.ts'
import { appTools, appBridgeTools } from '../../agent/core/core-app-tools.ts'
import { shellAutomationTools } from '../../../src/shell-automation-tools.ts'
import { storeTools } from '../../agent/core/core-store-tools.ts'
// 任务清单面（用户 2026-10-02：「Agent 和助手们也都有权限去修改任务」）：schema 与透传住这里，实现由 server.ts 注入宿主
import { taskTools } from '../../task/core/task-tools.ts'
import { teamTaskTools } from './agent-team-task-tools.ts'
// 知识库检索/阅读两件只读工具（2026-09-28 接管实测：此前助手在对话里够不到知识库；
// 取数实现住 mock/knowledge-runtime.ts，由后端启动时 registerKbToolHost 登记）
import { kbTools } from '../../kb/core/kb-tool.ts'
// 主助手主动私聊另一位助手（2026-10-25，参照物 lib/tools/dm-tool.ts）：频道数据那一侧经 channel-bus
import { dmTool } from '../../agent/core/core-dm-tool.ts'
// ⚠️ node:child_process / node:fs/promises 一律在 execute 函数内**动态 import** ——
// execution-engine 会被打进浏览器（Electron renderer/WebView）包，顶层静态引入 Node 内建
// 模块会让 vite build 直接失败（"execFile is not exported by __vite-browser-external"）。
// 动态引入后：浏览器构建仅告警 externalized；真正执行只发生在 Node 侧（mock-server/主进程），
// 浏览器里误调用会得到「函数不存在」的 isError 回灌 —— 诚实失败，符合去假口径。

/** execFile 的 Promise 封装（带输出上限与超时） */
async function runProcess(bin: string, args: string[], input: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  const cp = await import('node:child_process')
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('The operation was aborted.', 'AbortError'))
      return
    }
    const child = cp.execFile(bin, args, { timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${bin} failed: ${(err && err.message) || ''}${stderr ? ` | ${String(stderr).slice(0, 400)}` : ''}`))
      else resolve(String(stdout))
    })
    if (input) {
      child.stdin?.write(input)
      child.stdin?.end()
    }
    signal?.addEventListener('abort', () => {
      try { child.kill() } catch { /* ignore */ }
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    }, { once: true })
  })
}

/** 内置能力：当前时间（安全工具，供模型免审批获取时间基准） */
const nowTool: AgentTool = {
  name: 'now',
  description: '获取当前本地时间（ISO 8601，含时区偏移）。无需参数。',
  parameters: { type: 'object', properties: {}, required: [] },
  // : 纯读时钟 → 可并行
  concurrencySafe: true,
  execute() {
    const d = new Date()
    const off = -d.getTimezoneOffset()
    const sign = off >= 0 ? '+' : '-'
    const pad = (n: number) => String(Math.abs(n)).padStart(2, '0')
    return {
      iso: d.toISOString(),
      local: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`,
    }
  },
}

/** 网络能力：真实 HTTP fetch（dangerous） */
const httpRequestTool: AgentTool = {
  name: 'http_request',
  description: '发起一次 HTTP 请求并返回状态码与响应文本（截断至 4000 字符）。用于调用外部 API。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '完整 URL（须 http/https）' },
      method: { type: 'string', description: 'GET/POST/PUT/DELETE，默认 GET' },
      headers: { type: 'object', description: '请求头键值对（可选）' },
      body: { type: 'string', description: '请求体（POST/PUT 时可选）' },
    },
    required: ['url'],
  },
  dangerous: true,
  // 界面「允许联网」的真实消费者（同 web-tools 两件）：注册表声明，判定在 tool-perms
  requiresNetwork: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const url = String(args.url || '')
    if (!/^https?:\/\//i.test(url)) throw new Error('url 必须以 http/https 开头')
    const method = String(args.method || 'GET').toUpperCase()
    const headers = (args.headers && typeof args.headers === 'object' ? args.headers : {}) as Record<string, string>
    const body = args.body != null ? String(args.body) : undefined
    const resp = await fetch(url, { method, headers, body, signal: ctx?.signal })
    const text = await resp.text()
    return { status: resp.status, ok: resp.ok, contentType: resp.headers.get('content-type') || '', body: text.slice(0, 4000) }
  },
}

/** shell 能力：真实执行 Python（dangerous；经 stdin 传代码，避免命令行注入） */
const runPythonTool: AgentTool = {
  name: 'run_python',
  description: '执行一段 Python 3 代码（经 stdin 传入，stdout 作为结果返回，截断至 4000 字符）。用于计算/数据处理。',
  parameters: {
    type: 'object',
    properties: {
      code: { type: 'string', description: 'Python 3 源码' },
      input: { type: 'string', description: '作为 stdin 提供给代码的输入（可选）' },
      timeout_ms: { type: 'number', description: '超时毫秒数，默认 20000' },
    },
    required: ['code'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const code = String(args.code || '')
    if (!code.trim()) throw new Error('code 不能为空')
    const timeoutMs = Number(args.timeout_ms) > 0 ? Number(args.timeout_ms) : 20000
    // dev-env（对齐 TraeCode 开发环境）：设置页「开发环境」选了 Python 解释器则用之，
    // 否则跟随系统（PATH 兜底 'python'）。读盘上镜像；读不到 = 零行为变化。
    let pythonBin = 'python'
    try {
      const { readDevEnvSelection } = await import('../../../src/dev-env-store.ts')
      const sel = await readDevEnvSelection()
      if (sel.pythonPath) pythonBin = sel.pythonPath
    } catch {
      /* 配置读不到 = 跟随系统 */
    }
    const out = await runProcess(pythonBin, ['-c', 'import sys;sys.stdout.reconfigure(encoding="utf-8");exec(sys.stdin.read())'], code, timeoutMs, ctx?.signal)
    // Windows 下 stdout 为 CRLF → 归一为 \n（回灌给模型的文本更干净）
    return { stdout: out.replace(/\r\n/g, '\n').slice(0, 4000) }
  },
}

// ─── ：工作工具集（让模型"能干活"的核心）────────────────────────────
/**
 * 文件 / 检索 / shell / 清单四类工作工具。
 * 顺序有意为之：**工作工具排在最前** —— 模型对工具列表中靠前的项更敏感，
 * 且这些名字（read/write/edit/glob/grep/bash）在主流模型训练语料中高频出现，
 * 命中率明显高于自造名（对齐 dsh 命名决策，见任务卡「设计师技术路线」）。
 */
const workTools: AgentTool[] = [
  readTool, writeTool, editTool,
  // DSH `apply_patch`：跨文件/跨段落的一次性补丁；排在 edit 之后（单文件小改仍优先 edit）
  applyPatchTool,
  // DSH `present`：干完活把成品交出去 —— 紧挨文件写族，模型找「交付」时不用翻到后半张表
  presentTool,
  globTool, grepTool, bashTool,
  // P2（2026-11-13）：常驻 shell 紧随 bash —— 同一簇「跑命令」，差别只在有没有状态。
  // 排在 bash 之后：新环境那条是默认建议，模型要先看到它再看到需要长期维护的常驻档。
  terminalTool,
  // 会话级「计划」这一族紧跟 todo_write：整表替换与逐项记账读写的**是同一份清单**，
  // 拆开放就会让模型以为那是两套账（同 Qoder CN 的 TodoWrite / Task* 关系）。
  todoWriteTool, ...todoListTools,
  // 会话级「目标」三件放在清单之后：先有目标、再把它拆成清单，这个顺序与模型的动手顺序一致。
  ...goalTools,
]

/**
 * Agent 全量工具集（`enable_tools` 打开时交给模型）。
 * 不含 `read_text_file`：语义已被 `read` 覆盖，两件同类工具会分散模型注意力。
 * V8 起不含 `ask_user_question`：前端本地工具（UI 交互），由 execution-engine 注入。
 * 顺序有意为之：工作工具在前、内置兜底在后 —— 模型对靠前的工具更敏感（dsh 同口径）。
 * ⚠️ 本函数是工具**名册与运行期事实**（dangerous / concurrencySafe）的真相源；
 *    中文名、分组、语义只读这三件界面事实住在 `tool-catalog.ts`，两边由
 *    `src/tests/unit/tool-catalog-contract.test.ts` 双向对账（漂移当场红）。
 */
export function createAgentTools(): AgentTool[] {
  return [
    ...workTools,
    // 工作流驱动族紧随工作工具之后：它是「助手专责某张图」的执行手段，
    // 排在 read_image/web_* 之前是为了让模型先看到「能干活的对象」再看到辅助能力。
    ...workflowTools,
    // 媒体生成族紧随工作流族：同一簇「跑图出活」的手段（生图/生视频/生音频共用一套固定流程），
    // 助手生图回聊天页走的就是这两件（2026-10-26 用户裁定：图不绑死，跑哪张、去哪取件由助手说）。
    ...mediaTools,
    // 页面动作 + 存储读写紧随工作流族：同属「驱动应用自己」这一簇，排在最前那批
    // 通用工作工具之后、知识库之前，让模型先看到干活的手段再看到取数的手段。
    ...pageTools,
    // 应用壳操作族紧随页面动作之后：同属「驱动应用自己」这一簇，但落点是**状态面**
    // （切工作流页签 / 改节点 widget 值）而非数据面。排在 storeTools 前是因为它更接近
    // 「用户点的那些动作」—— 模型先看到能操作界面本身，再看到能读写文件与存储。
    // ⚠️ 这一族摸的是 Vue store，只在渲染层那份工具表能执行（后端那份会诚实报宿主未注册）；
    //    外部接管走 app_bridge 动作转发过来。详见 app-tools.ts 头注。
    ...appTools,
    // app_bridge 是**转发口**（本进程摸不到画布时才需要那条路）—— 紧随 app_* 之后。
    // 渲染层那份工具表里它基本用不上（直调 app_* 更快），但它无害且实现统一，
    // 避免「同一动作两套语义」在前端分叉。
    ...appBridgeTools,
    ...shellAutomationTools,
    ...storeTools,
    // 任务清单紧随存储族：同属「驱动应用自己」这一簇，而它改的是那份唯一权威清单，
    // 所以排在只读多的两面之后、浏览器实测之前 —— 模型先看到干活手段再看到改账手段。
    ...taskTools,
    // G9 共享团队任务板（对 DSH team_task_*）：多 agent 共用的可认领/带依赖/写域卡。
    // 排在个人项目账 taskTools 之后 —— 是另一张板（多 agent 协作 vs 个人待办），
    // 放同一簇让模型在"记账"手段里看到它，而不会和 todo_* 搞混。
    ...teamTaskTools,
    // goal-2026-10-02：浏览器实测验证紧随存储族 —— 「任务完成后开浏览器实测」的 Agent 调用口，
    // 转调 verify.browser 节点（同一台引擎），采集与判定全在节点侧。
    // 2026-10-07 起这一族还带着 28 件 browser_* 网页操控（同一份 browserTools，同一条
    // runAutomationAction dispatch）：排在改账的 taskTools 之后，是让模型先看到
    // 「干活与记账的手段」，再看到「驱动一个真浏览器的手段」。
    ...browserTools,
    // 桌面操控族紧随浏览器族：两面是同一种「驱动外部世界」的能力，只差靶子（页面 vs 桌面）。
    // 排在网页之后是因为读网页比读屏幕便宜得多 —— 能做就先在页面里做，非要摸桌面才走这一族。
    ...computerTools,
    // 知识库两件只读工具紧随工作流族：与 workflow_run_node 的 kb.* 节点同源（同一份
    // knowledge-runtime），但从「绕一道引擎」变成「对话里直接查」—— 按需自取，非自动 RAG。
    ...kbTools,
    readImageTool,
    webFetchTool,
    webSearchTool,
    skillTool,
    // : 自我档案写回（面板/设置页同一份数据；执行 handler 在后端注册）
    updateSelfProfileTool,
    // 长期记忆读写（紧随自我档案：同属「自我」域，写入面同样限定 ctx.agentId 定靶自己）
    memoryTool,
    // 过往会话检索两件（「检索」域，紧随知识库两件：同一件事 —— 先找得到，再读得动。
    // 靶面只限这位助手自己的会话，判据在两件的 execute 里，身份取 ctx.agentId 不让模型填）
    historySearchTool,
    historyReadTool,
    // 私聊另一位助手（「协作」域；每位助手都能发起，身份/对象判据在 mock 的 bus.dm 那一处）
    dmTool,
    // MS-2 nodes-62: 元节点装卸（画布节点库是 Agent 的产出物，装卸须可被 Agent 自己驱动）
    ...metaTools,
    // : 外部工具面子代理委派（后端 job 化子循环；危险件走双维审批闸）。
    // 名字必须与 call-llm.ts 会话侧注入件**不同**（见上方头注与 subagent-no-shadow.test.ts）。
    subagentJobTool,
    // G8: 分身树管控四件紧挨着"派"它的那件放 —— 模型先看到"派出去"，再看到"管它"（
    // 列/等/停/说），这一簇构成完整的多智能体管理面。只读为主（wait_agent 会轮询 job）。
    ...subAgentControlTools,
    jobListTool,
    jobOutputTool,
    jobKillTool,
    // : 起本地预览排在 jobs 三件之后 —— 它**就是**一条后台任务（服务器句柄挂在 job 上，
    // 看得见、读得回、用 job_kill 关得掉）。放在这里而不是浏览器族旁边，是因为它的对手是"端口与进程归谁管"，
    // 而浏览器族那一头早就有 `browser_console` 在收报错（那条链只差这第一环）。
    servePreviewTool,
    // 对面那条 `open_preview_and_wait_for_error` 的同形：起了就开页、等一拍、把控制台端回来。
    // 紧挨着 serve_preview 放，是让模型先看到"起"再看到"起了顺手查"，两条共用一份措辞与一条实现。
    previewCheckTool,
    nowTool,
    // : 运行环境的只读读数（缺哪样、配在哪、在不在盘上）——排在 now 之前：同属「基础」那一组，
    // 而它比"现在几点"更常在被判成缺陷之前先要问一句（本仓 `soara` 那族技能路径就是被这样误判过的）。
    checkRuntimeEnvTool,
    // ①: 列定时运行紧随运行环境读数 —— 同属「先问一句再下结论」那一类，都是只读。
    // 对面那套 scheduled task 把状态机与约束全说出来了（审计 小节 24.5），我们这侧有调度底盘却一件工具都没有。
    // 只读这一半；登记/暂停/删属政策，等用户点名。
    listScheduledRunsTool,
    // G12: 用户/助手定时提示 CRUD（对 DSH schedule_*）—— 与上方 workflow cron 读数
    // （list_scheduled_runs）是两件事；这一簇可改（create/edit/delete），
    // 子代理拒闸在各自 execute 里（subagentDepth > 0 拒）。
    ...scheduleTools,
    httpRequestTool,
    runPythonTool,
  ]
}
