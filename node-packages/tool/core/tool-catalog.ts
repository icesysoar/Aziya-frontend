/**
 * tool-catalog.ts — Agent 工具的唯一描述源（§2.10 规则 1 + §2.11「三张工具清单不同源」的清偿，触发条件即同轮挂机器锁）。
 * 治的是什么：AssistantProfileCard.vue 曾自抄 OPTIONAL_TOOLS（只有 3 格，实有二十几件）⇒「x/3 已允许」是假数，每加一件要记得改第二份清单。
 * 分工：本文件只手写中文名/分组/语义只读三件；`dangerous` 与 `concurrencySafe` 一律从 createAgentTools() 派生，绝不重抄（漂移后果 = 界面说危险、闸门当安全）。
 * 未编目工具不抛错不隐身：落「未编目」分组带 `uncatalogued` 标（启动链抛错锁死整页；静默漏掉是 §1.6 禁的空结果冒充完整）。
 */
import { createAgentTools } from '../../agent/core/agent-tools.ts'
/** 分组档位（档案卡按此顺序分区渲染）；'MCP' 一档只被 mcpCatalogEntries() 的动态条目使用 */
export const TOOL_GROUPS = [
  '工作流', '应用', '文件', '检索', '网络', '执行', '操控', '节点包', '任务与技能', '自我', '协作', '基础', 'MCP',
] as const

export type ToolGroup = (typeof TOOL_GROUPS)[number]

/** 未编目工具的兜底分组 —— 它必须一眼看得出来，不能混进正常档位 */
const UNCATEGORISED_GROUP: ToolGroup = '基础'

/** 目录里的一项手写声明（运行期事实不在此，见文件头分工说明） */
export interface ToolMeta {
  /** 中文标签（界面显示用；工具名对模型更重要，对人则相反） */
  label: string
  group: ToolGroup
  /** 语义只读 = 不改动任何外部状态。与 `dangerous` 正交：
   *  `read_image` 就是「只读但仍需审批」（沙箱外读盘），两者不是一回事。 */
  readonly: boolean
}

/** 注册表工具的手写声明（键 = 注册表里的 `AgentTool.name`） */
const REGISTRY_META: Record<string, ToolMeta> = {
  // —— 工作流驱动（§2.7 通用运行面的 agent 面）——
  workflow_capabilities: { label: '工作流能力面', group: '工作流', readonly: true },
  workflow_run: { label: '运行整条工作流', group: '工作流', readonly: false },
  workflow_run_node: { label: '运行单个节点', group: '工作流', readonly: false },
  workflow_state: { label: '读工作流状态', group: '工作流', readonly: true },
  // —— 媒体生成族（2026-10-26 用户裁定「固定流程」：跑哪张图、去哪取件，图不绑死）——
  // 列清单只读；跑一轮会提交真 ComfyUI 并落产物文件，与 workflow_run 同为写语义。
  media_workflows: { label: '列生成类工作流', group: '工作流', readonly: true },
  media_workflow_run: { label: '跑生成工作流出图/出片', group: '工作流', readonly: false },
  // —— 应用自身两面（2026-09-29 接管能力补齐；此前 29 件里零件能碰前端功能/应用数据）——
  // 两面刻意分开：做事（点板块按钮）与改账（读写盘上数据）语义层级不同，
  // 合成一件会让模型在一次误选里既烧配额又改数据。
  page_command: { label: '操作页面功能', group: '应用', readonly: false },
  // —— 应用壳操作族（2026-10-04）：与 page_command 的分工是「状态面 vs 数据面」。
  // page_command 打后端既有 REST 端点（Alpha 库/配额/标签条），这一族直接改画布状态
  // （切工作流页签 / 改节点 widget 值）。四件里两件只读、两件写语义，故 readonly 分开标。
  app_read_state: { label: '读应用状态', group: '应用', readonly: true },
  app_get_canvas_state: { label: '读画布实时图', group: '应用', readonly: true },
  app_switch_workflow: { label: '切换工作流', group: '应用', readonly: false },
  app_set_node_param: { label: '改节点参数', group: '应用', readonly: false },
  // 转发口：后端进程那份工具表摸不到画布时走它把动作送到渲染层执行。
  app_bridge: { label: '转发应用壳操作', group: '应用', readonly: false },
  shell_capabilities: { label: '发现壳自动化能力', group: '应用', readonly: true },
  shell_snapshot: { label: '读壳画布全图', group: '应用', readonly: true },
  shell_workflow_list: { label: '列壳工作流', group: '应用', readonly: true },
  shell_workflow_open: { label: '打开壳工作流', group: '应用', readonly: false },
  shell_node_catalog: { label: '列节点与端口', group: '应用', readonly: true },
  shell_node_add: { label: '添加壳节点', group: '应用', readonly: false },
  shell_node_update: { label: '改壳节点参数与位置', group: '应用', readonly: false },
  shell_node_remove: { label: '删除壳节点', group: '应用', readonly: false },
  shell_edge_connect: { label: '连接壳节点', group: '应用', readonly: false },
  shell_edge_disconnect: { label: '断开壳连线', group: '应用', readonly: false },
  shell_run: { label: '运行壳工作流', group: '应用', readonly: false },
  shell_save: { label: '保存壳工作流', group: '应用', readonly: false },
  shell_undo: { label: '撤销壳画布操作', group: '应用', readonly: false },
  shell_redo: { label: '重做壳画布操作', group: '应用', readonly: false },
  shell_verify: { label: '验证壳画布结构', group: '应用', readonly: true },
  shell_batch: { label: '批量执行壳操作', group: '应用', readonly: false },
  data_store: { label: '读写应用数据', group: '应用', readonly: false },
  task_update: { label: '改任务清单', group: '应用', readonly: false },
  app_open_settings: { label: '打开设置窗口', group: '应用', readonly: false },
  app_extensions: { label: '浏览器扩展管理', group: '应用', readonly: false },
  browser_verify: { label: '浏览器实测验证', group: '应用', readonly: false },
  // —— 文件 ——
  read: { label: '读文件', group: '文件', readonly: true },
  write: { label: '写文件', group: '文件', readonly: false },
  edit: { label: '改文件', group: '文件', readonly: false },
  // 2026-11-13（对齐 DSH apply_patch）：一次补丁改多文件/多段落
  apply_patch: { label: '批量补丁', group: '文件', readonly: false },
  // 2026-11-13（对齐 DSH present）：把已存在的成品文件声明为交付物（只读元数据，不改内容）
  present: { label: '交付文件', group: '文件', readonly: true },
  read_image: { label: '读图片', group: '文件', readonly: true },
  // —— 检索 ——
  glob: { label: '按名字找文件', group: '检索', readonly: true },
  grep: { label: '按内容搜索', group: '检索', readonly: true },
  // 2026-09-28 接管实测：助手在对话里此前够不到知识库（只有 workflow_run_node 绕引擎一条路）。
  // 两件都只读：kb_search 查、kb_read 精读；写侧不开口子（唯一写者仍是 REST/界面）。
  kb_search: { label: '检索知识库', group: '检索', readonly: true },
  kb_read: { label: '读知识库文档', group: '检索', readonly: true },
  // —— 网络 ——
  web_fetch: { label: '抓取网页', group: '网络', readonly: true },
  web_search: { label: '全网搜索', group: '网络', readonly: true },
  http_request: { label: '发 HTTP 请求', group: '网络', readonly: false },
  // —— 执行与后台任务 ——
  bash: { label: '执行命令', group: '执行', readonly: false },
  // P2（2026-11-13，对齐 DSH tool-bash-persistent）：常驻 shell —— cd / 环境变量跨调用保留。
  // 与 bash 的差别只在「有没有状态」，命令面契约同形（同样的 [exit code: N] 状态标记）。
  terminal: { label: '常驻终端', group: '执行', readonly: false },
  run_python: { label: '运行 Python', group: '执行', readonly: false },
  job_list: { label: '列后台任务', group: '执行', readonly: true },
  job_output: { label: '读任务输出', group: '执行', readonly: true },
  job_kill: { label: '终止后台任务', group: '执行', readonly: false },
  // —— 操控（2026-10-07 对齐 Qoder CN 的浏览器面与电脑面）——
  // 两族都只把后端 auto.browser_* / auto.os_* 那批动作翻成 agent 工具（唯一 dispatch 是
  // mock/routes-automation.ts 的 runAutomationAction，与节点面同一份实现，§0 硬规则 2）。
  // readonly 只给「读一份现成状态、外部世界一个字都不动」的那 12 件（列会话 / 列标签页 / 快照 /
  // 读文本 / 控制台 / 网络 / 列弹窗 / 屏幕读数 / 列程序 / 列窗口 / 读窗口 / 读控件树）；
  // 其余每一件都会动页面、动鼠标键盘、起进程或落文件 —— 包括「只是截一张图」那两件，
  // 它们往盘上写 png，所以不标只读（标了就是界面替用户说「这个不会改东西」，而它会）。
  // browser_verify 不在这一段：它是质检语义（走 verify.browser 节点），留在上面「应用」组没动。
  // —— 网页操控族（28 件）——
  browser_open: { label: '打开网页', group: '操控', readonly: false },
  browser_navigate: { label: '页面导航', group: '操控', readonly: false },
  browser_click_text: { label: '按文本点击', group: '操控', readonly: false },
  browser_selftest: { label: '浏览器自测', group: '操控', readonly: false },
  browser_reload: { label: '刷新页面', group: '操控', readonly: false },
  browser_back: { label: '浏览器后退', group: '操控', readonly: false },
  browser_forward: { label: '浏览器前进', group: '操控', readonly: false },
  browser_sessions: { label: '列浏览器会话', group: '操控', readonly: true },
  browser_pages: { label: '列标签页', group: '操控', readonly: true },
  browser_page_new: { label: '新开标签页', group: '操控', readonly: false },
  browser_page_select: { label: '切标签页', group: '操控', readonly: false },
  browser_page_close: { label: '关标签页', group: '操控', readonly: false },
  browser_snapshot: { label: '页面结构化快照', group: '操控', readonly: true },
  browser_click: { label: '点击页面元素', group: '操控', readonly: false },
  browser_click_at: { label: '按坐标点击页面', group: '操控', readonly: false },
  browser_hover: { label: '悬停页面元素', group: '操控', readonly: false },
  browser_drag: { label: '页面拖拽', group: '操控', readonly: false },
  browser_fill: { label: '填写输入框', group: '操控', readonly: false },
  browser_press_key: { label: '页面敲键', group: '操控', readonly: false },
  browser_type_text: { label: '页面输入文本', group: '操控', readonly: false },
  browser_scroll: { label: '滚动页面', group: '操控', readonly: false },
  browser_extract: { label: '提取页面内容', group: '操控', readonly: false },
  browser_read_text: { label: '读页面文本', group: '操控', readonly: true },
  browser_evaluate: { label: '页面执行 JS', group: '操控', readonly: false },
  browser_upload_file: { label: '上传文件到页面', group: '操控', readonly: false },
  browser_dialogs: { label: '列原生弹窗', group: '操控', readonly: true },
  browser_dialog_answer: { label: '应答原生弹窗', group: '操控', readonly: false },
  browser_wait_for: { label: '等页面条件', group: '操控', readonly: false },
  browser_console: { label: '读控制台消息', group: '操控', readonly: true },
  browser_network: { label: '读网络请求', group: '操控', readonly: true },
  browser_pick: { label: '拾取元素选择器', group: '操控', readonly: false },
  browser_screenshot: { label: '页面截图', group: '操控', readonly: false },
  browser_close: { label: '关浏览器会话', group: '操控', readonly: false },
  // —— 桌面操控族（17 件，目前只落地 Windows）——
  computer_screen_info: { label: '读屏幕信息', group: '操控', readonly: true },
  computer_list_apps: { label: '列运行程序', group: '操控', readonly: true },
  computer_list_windows: { label: '列桌面窗口', group: '操控', readonly: true },
  computer_get_window: { label: '读单个窗口', group: '操控', readonly: true },
  computer_get_window_state: { label: '读窗口控件树', group: '操控', readonly: true },
  computer_activate_window: { label: '带窗口到前台', group: '操控', readonly: false },
  computer_launch_app: { label: '启动程序', group: '操控', readonly: false },
  computer_move_mouse: { label: '移动鼠标', group: '操控', readonly: false },
  computer_click: { label: '屏幕点击', group: '操控', readonly: false },
  computer_drag: { label: '屏幕拖拽', group: '操控', readonly: false },
  computer_scroll: { label: '屏幕滚动', group: '操控', readonly: false },
  computer_type_text: { label: '桌面输入文本', group: '操控', readonly: false },
  computer_press_key: { label: '桌面敲键', group: '操控', readonly: false },
  computer_set_value: { label: '改输入框的值', group: '操控', readonly: false },
  computer_screenshot: { label: '屏幕截图', group: '操控', readonly: false },
  computer_secondary_action: { label: '桌面次级动作', group: '操控', readonly: false },
  computer_run_steps: { label: '连跑桌面步骤', group: '操控', readonly: false },
  // —— 节点包装卸（Agent 自主造血）——
  list_node_packages: { label: '列节点包', group: '节点包', readonly: true },
  install_node_package: { label: '装节点包', group: '节点包', readonly: false },
  uninstall_node_package: { label: '卸节点包', group: '节点包', readonly: false },
  // —— 任务清单与技能 ——
  todo_write: { label: '写任务清单', group: '任务与技能', readonly: false },
  todo_create: { label: '建任务卡', group: '任务与技能', readonly: false },
  todo_get: { label: '读任务卡', group: '任务与技能', readonly: true },
  todo_update: { label: '改任务卡', group: '任务与技能', readonly: false },
  todo_list: { label: '列任务清单', group: '任务与技能', readonly: true },
  // —— 跨轮目标（会话级，与项目任务账是两件事）——
  create_goal: { label: '立目标', group: '任务与技能', readonly: false },
  get_goal: { label: '读目标', group: '任务与技能', readonly: true },
  update_goal: { label: '收目标', group: '任务与技能', readonly: false },
  skill: { label: '加载技能说明', group: '任务与技能', readonly: true },
  // —— 共享团队任务板（G9，对 DSH team_task_*）：多智能体共享的认领/依赖/写域卡，
  // 落点 .aziya/memory-state/team-tasks.json（见 runtime-data.ts TEAM_TASKS_FILE）。
  // 与项目任务账（task_update）和会话待办（todo_*）是**两本账**，都只本地、全不打危险星也不联网。
  team_task_create: { label: '建共享任务卡', group: '任务与技能', readonly: false },
  team_task_list: { label: '列共享任务', group: '任务与技能', readonly: true },
  team_task_get: { label: '读共享任务卡', group: '任务与技能', readonly: true },
  team_task_update: { label: '改共享任务（认领/依赖/写域）', group: '任务与技能', readonly: false },
  // 收件箱族（对齐 DSH agent-team：team-session-mode / task-inbox）
  team_mode_set: { label: '开/关团队模式', group: '任务与技能', readonly: false },
  team_inbox_read: { label: '读成员收件箱', group: '任务与技能', readonly: true },
  // —— G12：用户/助手定时提示（对 DSH `schedule_*`）：落 .aziya/memory-state/schedules.json
  // 与「工作流 cron」（list_scheduled_runs）两件事；CRUD 件都不打危险星也不联网；
  // 子代理拒闸（subagentDepth>0）在工具 execute 内。
  schedule_create: { label: '登记定时提示', group: '任务与技能', readonly: false },
  schedule_list: { label: '列定时提示', group: '任务与技能', readonly: true },
  schedule_view: { label: '看定时提示', group: '任务与技能', readonly: true },
  schedule_edit: { label: '改定时提示（含重算下触发）', group: '任务与技能', readonly: false },
  schedule_delete: { label: '删定时提示', group: '任务与技能', readonly: false },
  // —— 自我档案 ——
  update_self_profile: { label: '更新自身档案', group: '自我', readonly: false },
  // 长期记忆读写（2026-09-28，WorkBuddy 式记忆对齐）：save/list/search/update/forget，
  // scope=self 落 agent:<id> 长期记忆、scope=user 落用户记忆管理库（带溯源），
  // 写入面限定 ctx.agentId 定靶自己
  memory: { label: '记忆读写（自己/用户）', group: '自我', readonly: false },
  // 过往会话检索（2026-10-25 吸收 DSH 的 history 检索）：只搜这位助手自己的会话，
  // 别人的会话结构上读不到 —— 把它端出来就是造一句她没说过的「我们聊过」。
  history_search: { label: '检索自己的过往会话', group: '检索', readonly: true },
  history_read: { label: '读自己过往会话的一段', group: '检索', readonly: true },
  // —— 协作 ——
  // （2026-09-27）：外部工具面的子代理后台件（接管者可代跑委派）；
  // 2026-09-28 改名 `subagent` → `subagent_job`：过去与会话侧注入件同名，导致
  // `activeTools` 里出现两个 `subagent`、`agent-loop` 按 find() 取第一个 ⇒ 前台 runner
  // 被后台件遮蔽、会话里委派永远只回一个 job_id。一件一义，分工见 subagent-job-tool.ts 头注。
  subagent_job: { label: '委派子代理（后台）', group: '协作', readonly: false },
  // 2026-10-25：主助手主动私聊另一位助手（参照物 `dm`）。只有主助手能用，判据在后端 bus.dm 一处。
  dm: { label: '私聊另一位助手', group: '协作', readonly: false },
  // G8：分身树管控四件（对 dsh list_agents/send_message/interrupt_agent/wait_agent）。
  // 只读为主（wait_agent 轮询 job，不算"改账"）；标签统一用"分身"说法（用户裁定）。
  list_agents: { label: '列分身（谁在跑）', group: '协作', readonly: true },
  send_message: { label: '给分身发消息/追问', group: '协作', readonly: false },
  interrupt_agent: { label: '终止一个分身', group: '协作', readonly: false },
  wait_agent: { label: '等一个分身的结论', group: '协作', readonly: true },
  // —— 基础 ——
  now: { label: '当前时间', group: '基础', readonly: true },
  check_runtime_env: { label: '检查运行环境', group: '基础', readonly: true },
  // 起本地预览：readonly 给 false —— 它确实占了一个端口（改了运行期状态），界面上不该读成"纯查一下"
  serve_preview: { label: '起本地预览', group: '执行', readonly: false },
  // 只读那一面：它不改调度状态，界面上该读成「查一下」（①）
  list_scheduled_runs: { label: '列定时运行', group: '执行', readonly: true },
  preview_check: { label: '起预览并收控制台报错', group: '执行', readonly: false },
}

/**
 * 前端本地注入的件：它们不住在 `createAgentTools()` 里 ——
 * `ask_user_question` 要与人交互（handler 由宿主注入，见 call-llm.ts），
 * `subagent` 是父会话模型循环里的**前台**件（runner = 拿父会话模型通道的闭包，HTTP 面起不来）。
 * 但档案的 `tools.disabled` 同样能摘掉它们
 * （call-llm.ts 里那处 `if (!agentDisabled.includes(...))` 早已成立），
 * 所以目录必须收进来，否则「已允许 N/M」的分母又是一次界面失真。
 */
export const INJECTED_META: Record<string, ToolMeta> = {
  ask_user_question: { label: '反问用户', group: '协作', readonly: true },
  subagent: { label: '委派子代理', group: '协作', readonly: false },
  // G10：fork 版 —— 继承本会话已完成轮次（同模型换条路）；与 subagent 同为会话侧注入（origin:'injected'）
  subagent_fork: { label: '分叉分身（继承本会话历史）', group: '协作', readonly: false },
}

export interface ToolCatalogEntry extends ToolMeta {
  name: string
  /** 派生自注册表；injected 两项按其工厂事实（由契约锁比对，见测试） */
  dangerous: boolean
  concurrencySafe: boolean
  /** 派生自注册表的 `requiresNetwork`（界面上标「· 联网」，并解释「允许联网」那个开关管谁） */
  requiresNetwork: boolean
  /** `mcp:<server>` = 来自 MCP 连接器声明的工具（），非注册表件 */
  origin: 'registry' | 'injected' | `mcp:${string}`
  /** false = 此刻不可执行（如 MCP 连接器停用/未连接）。界面据此置灰，不伪装成可执行（§1.6） */
  available: boolean
  /** true = 注册表里有这件、目录却没编目（界面据此点名，不藏） */
  uncatalogued: boolean
}

/** 一个名字在目录里怎么呈现 —— 注册表项与 injected 项共用同一形状 */
function toEntry(name: string, meta: ToolMeta | undefined, origin: 'registry' | 'injected', dangerous: boolean, concurrencySafe: boolean, requiresNetwork: boolean): ToolCatalogEntry {
  return {
    name,
    label: meta?.label || name,
    group: meta?.group || UNCATEGORISED_GROUP,
    readonly: meta?.readonly ?? false,
    dangerous,
    concurrencySafe,
    requiresNetwork,
    origin,
    available: true,
    uncatalogued: !meta,
  }
}

/**
 * 全量目录（注册表顺序在前、injected 在后 —— 与模型实见的工具顺序一致，
 * 模型对靠前的工具更敏感，这个次序是 `index.ts` 里刻意排的，界面跟着它走）。
 */
export function toolCatalog(): ToolCatalogEntry[] {
  const registry = createAgentTools().map((t) =>
    toEntry(t.name, REGISTRY_META[t.name], 'registry', t.dangerous === true, t.concurrencySafe === true, t.requiresNetwork === true),
  )
  const injected = Object.keys(INJECTED_META).map((n) =>
    toEntry(n, INJECTED_META[n], 'injected', false, false, false),
  )
  return [...registry, ...injected]
}

/** 按 `TOOL_GROUPS` 顺序分组（空组不出现） */
export function toolCatalogGroups(): Array<{ group: ToolGroup; entries: ToolCatalogEntry[] }> {
  const all = toolCatalog()
  return TOOL_GROUPS
    .map((group) => ({ group, entries: all.filter((e) => e.group === group) }))
    .filter((g) => g.entries.length > 0)
}

/** 目录与注册表的对账结果（测试与界面都读这一口，不再各写一份正则） */
export function catalogDrift(): { uncatalogued: string[]; phantom: string[] } {
  const names = new Set(createAgentTools().map((t) => t.name))
  return {
    uncatalogued: [...names].filter((n) => !REGISTRY_META[n]),
    /** 目录编了目、注册表里却没有的工具名 = 界面会长出一根关不动任何事的开关 */
    phantom: Object.keys(REGISTRY_META).filter((n) => !names.has(n)),
  }
}

/** 目录里的全部工具名（档案判定「这条 disabled 还有效吗」用） */
export function catalogToolNames(): string[] {
  return toolCatalog().map((e) => e.name)
}

/* ──────────────────────────── MCP 连接器条目（）────────────────────────────
 * MCP server 声明的工具也进目录形状，但**不进** `toolCatalog()`（那是档案卡「已允许 N/M」的分母，
 * MCP 件的开关走 /api/mcp/bind 那条绑定面，不归 tools.disabled 管 —— 混进去分母又失真一次）。
 * 消费方拿这份条目自己并表（MCP 面板 / 将来的工具总览），来源一栏永远标 `mcp:<server>`。
 */

/** MCP 目录条目的最小输入 —— 就是 .aziya/memory-state/mcp.json 里一个 server 的读侧形状 */
export interface McpCatalogServer {
  name: string
  enabled?: boolean
  /** 读侧状态：本仓未接线时恒为 'not-wired'；'running' 只可能来自将来真实握手（当前无生产者） */
  status?: string
  transport?: string
  tools?: Array<string | { name?: string }>
}

/**
 * MCP server 声明的工具 → 目录条目。
 * - 来源标注：`origin = mcp:<server名>`，分组固定 'MCP'。
 * - 可用性：`available = enabled !== false && status === 'running'`；未连接 ⇒ false，
 *   界面据此显示不可用，**不伪装成可执行**（§1.6：没有握手就的工具清单本来就不该当可调用件渲染）。
 * - `tools` 为空（连接器还没声明清单）⇒ 一条都不出：没声明 ≠ 有工具。
 * - dangerous 一律 true、concurrencySafe false：外部服务的副作用目录不知情，按最保守标；
 *   requiresNetwork 看 transport（http/sse 联网，stdio 本地进程）。
 * - label 就是工具名：MCP 件没有手写中文名，编一个假中文名才是失真。
 */
export function mcpCatalogEntries(servers: readonly McpCatalogServer[]): ToolCatalogEntry[] {
  const out: ToolCatalogEntry[] = []
  for (const s of servers || []) {
    if (!s || !s.name) continue
    const available = s.enabled !== false && s.status === 'running'
    const requiresNetwork = !!s.transport && s.transport !== 'stdio'
    for (const t of s.tools || []) {
      const name = typeof t === 'string' ? t : t?.name
      if (!name) continue
      out.push({
        name,
        label: name,
        group: 'MCP',
        readonly: false,
        dangerous: true,
        concurrencySafe: false,
        requiresNetwork,
        origin: `mcp:${s.name}`,
        available,
        uncatalogued: false,
      })
    }
  }
  return out
}
