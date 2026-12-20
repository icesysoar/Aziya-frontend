/**
 * tool-usage.ts — 已装配工具的「用法契约」（系统提示词 L1 工具手册的唯一文本源）
 * ============================================================================
 * 病：此前工具清单只是一个名字列表（`- 当前可用工具：read、write、…`），模型知道有这件工具，
 * 却不知道「什么时候用、边界在哪」；而 108 件全塞进 prompt 又会把本地 8k 窗口顶满。
 *
 * 这一格的做法对齐 dsh 的 `tool description` 语义：每件工具 1–3 句「用法契约」，
 * 并且**只渲染本轮真正装配进 `tools` 参数的那几件**（没装配的写法一个都不许出现，
 * 否则模型会去调一件它根本没有的工具 —— 那是提示词层面的假话）。
 *
 * 三条纪律：
 *  ① 契约表只是**缺省文本**：工具自己带 `usage` 时优先用它（AgentTool.usage，新增可选字段）；
 *  ② 表里没有的按需工具，取 description 首句（不再手写一张永远补不全的全量表）；
 *  ③ 本模块纯函数、零 I/O、零 node 依赖 —— 前端可达图会 import 它。
 */

/**
 * 常驻核心工具（本地小窗口也绝不裁）：用户授权范围是 read/write/edit/apply_patch/glob/grep/bash + 目标类。
 * `apply_patch` 本仓目前没有这件工作工具 —— 名单里保留它，装配时按「真的在 tools 里」才出现。
 * 这张名单同时是 `llm-call/remote.ts` 预算裁剪的常驻集（判据只在这里定义一份）。
 */
export const CORE_RESIDENT_TOOLS: readonly string[] = [
  'read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'bash',
  'create_goal', 'get_goal', 'update_goal',
]

/**
 * 按场景补装的优先顺序（核心之后、其余之前）。预算装不下全部时，按这张名单先补「多步干活最常用」
 * 的那几件；剩下的按注册顺序能塞几件塞几件。
 */
export const SECONDARY_TOOL_PRIORITY: readonly string[] = [
  'todo_write', 'todo_create', 'todo_get', 'todo_update', 'todo_list',
  'ask_user_question', 'skill', 'now',
  'subagent', 'subagent_fork', 'subagent_job', 'job_list', 'job_output', 'job_kill',
  'web_search', 'web_fetch', 'run_python', 'http_request',
]

/** 参考形状：本模块只读这三格（AgentTool 的结构子集，不 import 注册表以避免循环依赖） */
export interface ToolUsageEntry {
  name?: string
  usage?: string
  description?: string
}

/**
 * 用法契约的缺省文本（每件 1–3 句）。
 * ⚠ 这张表**不是**全量工具名册：只写「值得多说一句」的那些；其余走 description 首句。
 */
const USAGE_BY_NAME: Record<string, string> = {
  read: '读取文本文件；改文件前先用它看原文。路径按工作目录解析，可用 offset/limit 只取一段。',
  write: '整体写入文件（会覆盖）。只用于新建或整份替换；只改几处请用 edit。',
  edit: '精确字符串替换：old_string 必须在文件里唯一出现。只改局部用它，不要用 write 重写整份。',
  apply_patch: '按补丁批量改多个文件或做带上下文的替换；多文件改动优先用它。',
  glob: '按文件名模式找文件（如 **/*.ts）。找路径用它，不要用 bash 的 ls/find。',
  grep: '按内容正则搜索并返回命中行。搜符号/字符串用它，不要用 bash 的 grep。',
  bash: '执行 shell 命令。用于跑测试、构建、git 只读查询；不要用它改写文件。',
  create_goal: '把跨轮目标登记进目标系统：凡是**需要连续多轮**才能完成、且能一句话说出可验证的完成判据的任务（改/查/修/做/验证/梳理等），开工前先立项登记判据——立项让目标管理器在之后每轮盯住推进与收口；立项不等于完成，立了之后仍要逐轮真调工具把事做完。一句话能答完的问答、或目标说不清才别立。已有活动目标时不要重复立（会被拒）。',
  get_goal: '只读查询当前目标的状态、已用回合与剩余回合。',
  update_goal: '目标收口：只有工具证据表明目标完全达成才用 complete；确实受阻用 blocked 并写清卡点。',
  todo_write: '把本次任务拆成可勾选清单并推进状态；多步任务先列计划，每完成一步更新。',
  todo_create: '新建一条待办项；已有清单时优先用 todo_write 整体更新。',
  todo_get: '读取当前待办清单与各项状态。',
  todo_update: '更新某条待办的状态或正文。',
  todo_list: '列出当前待办清单。',
  ask_user_question: '向用户提问并等待回答——**这一动作会立即停住本回合、把球交给用户**。只在确实无法靠工具证据/已读内容自行判定的决策时用（权限、破坏性/敏感动作、关键信息真缺、需求有多种合理理解且选错代价大）；先自查可用工具与已读文件，能自行推进就别问；**绝不**用它代替"我选一个方向继续做"或"我换个参数/工具再试"。',
  skill: '加载一份技能说明书（方法论/流程）。做领域任务前先看对应技能。',
  now: '读取当前时间（时区与格式由本机决定）。',
  web_search: '联网检索；需要外部最新事实时用，不要凭记忆编。',
  web_fetch: '抓取指定 URL 的正文。',
  subagent: '把独立、自包含的子任务（调研/某范围实现/验证分析）派给子代理，多个独立子任务同一轮并行委派；任务书写全背景与判据（子看不到本会话历史），只回结论，最终答复前收齐结果。',
  subagent_fork: '委派基于本会话上下文的后续活（分析/审查/续做）：孩子继承已完成回合，任务书只写新增要求；完全独立的任务用 subagent。',
  subagent_job: '只委派自包含任务书，拿 job_output 等结论；不共享历史。等待期间继续干别的独立工作，交卷前收齐所有需要的结果。',
  run_python: '在本机 Python 环境执行代码。',
  http_request: '发一次 HTTP 请求（需会话允许联网）。',

  // ── 工作流 / 媒体 / 画布（先读后动；改图参数都要求 dirty=false）────────────
  workflow_capabilities: '跑图前先查能力面，只看不改；缺执行器的类型别硬跑。',
  workflow_run: '整链跑一轮，先看能力面；inputs 只改本轮内存，不动图文档。',
  workflow_run_node: '只复算单个节点，用于调试或省配额；类型须在可跑清单里。',
  workflow_state: '读某页运行期 STATE（轮次/配额/排除族）；只读，不是改账口。',
  media_workflows: '生图前先看能跑的生成图与提示词喂点；只读，不提交任务。',
  media_workflow_run: '按页跑一张生成图，提示词按类型喂 inputs；展示只贴返回 url。',
  page_command: '只认枚举动作打既有端点；写动作必须 confirm，不含改图与真下单。',
  app_read_state: '改参数前先读它看 dirty；只回摘要，不含节点参数值。',
  app_get_canvas_state: '要节点当前参数值才用它；画布未同步会诚实报错。',
  app_switch_workflow: '切页签内工作流，会先存旧图；landed=false 说明没切到。',
  app_set_node_param: '改节点参数须 dirty=false，被拒就让人先保存或撤销。',
  app_open_settings: '只负责打开设置窗，具体点按仍要人做；无桌面壳直接报错。',
  app_extensions: '只在桌面壳渲染层管「AI 浏览器」扩展，启用后可能要重启。',
  app_bridge: '摸不到画布时才转发 app_*，失败原文带回，不二次包装。',
  shell_capabilities: '先发现壳自动化能力、当前工作流与画布是否挂载。',
  shell_snapshot: '读全图画布，包含节点参数、位置与连线。',
  shell_workflow_list: '列当前壳可用工作流；打开前先确认真实 id。',
  shell_workflow_open: '按 id 打开工作流，切换后读快照确认落地。',
  shell_node_catalog: '添加或连线前查节点类型、端口与控件 schema。',
  shell_node_add: '加节点只改内存，加完必须再调 shell_save 保存才落盘（否则重载即丢）；按类型建节点，可带初始参数与坐标。',
  shell_node_update: '改指定节点参数或位置；改完读快照复核。',
  shell_node_remove: '删节点并清理相关连线；不可逆时先保存。',
  shell_edge_connect: '连接两个节点；多端口时必须给准确 handle。',
  shell_edge_disconnect: '按 edge id 删除一条连线。',
  shell_run: '跑当前图或指定节点及祖先；会执行真实节点语义。',
  shell_save: '显式保存当前工作流；shell_node_add 等改完必须调它才落盘，不依赖关窗自动保存。',
  shell_undo: '撤销最近一次画布变更。',
  shell_redo: '重做已撤销的画布变更。',
  shell_verify: '只验结构：节点、端口、重复边与环，不执行工作流。',
  shell_batch: '按顺序批量执行壳命令，默认遇错停止。',
  data_store: '只按枚举目标读写盘上数据；写要 confirm，界面状态两格只读。',
  task_update: '改任务账走枚举动作，状态只走 move；写要 confirm，拖动需身份。',

  // ── 浏览器（先快照拿 @eN，导航后旧编号全失效）─────────────────────────
  browser_verify: '任务完成后验页面，0 错误且步骤全过才 PASS；它不改页面。',
  browser_open: '网页任务第一步开会话；shell 用户可接手，external 是临时干净档。',
  browser_navigate: '同一会话换地址；导航后旧 @eN 全失效，要重新快照。',
  browser_sessions: '不确定用哪条会话时先列；零会话是空账，不是错误。',
  browser_pages: '用 page_select/page_close 前先列标签页取 targetId 或序号。',
  browser_page_new: '需要另起一页时用它，新页会成为当前页。',
  browser_page_select: '把某标签页设为当前页，之后动作与快照都打在它上面。',
  browser_page_close: '只关那一页不动整条会话；收整条用 browser_close。',
  browser_snapshot: '动手前先拍快照拿 @eN；导航换页后编号失效须重拍。',
  browser_click: '有选择器就用它，别退坐标；点后页面会变，须重快照。',
  browser_click_at: '只有拿不到选择器才按坐标点，布局漂移会点错。',
  browser_hover: '用悬停露出菜单或 tooltip，再快照或点其中一项。',
  browser_drag: '拖排序/滑块用两端选择器或 xy；先滚到可见再拖。',
  browser_fill: '受控表单用它填值（派发 input/change）；富文本换 type_text。',
  browser_press_key: '键盘只落在当前焦点，先点或填把焦点放对。',
  browser_type_text: '富文本框或需真实输入时用它；焦点同样要先对准。',
  browser_scroll: '拖点前先把目标滚进视口；懒加载后要重新快照。',
  browser_extract: '取单值给 selector 与 attr；批量才开 multi，别拿它读整页。',
  browser_read_text: '只想知道页面状态就读文本，比截图便宜；留空读整页。',
  browser_evaluate: '只改页面运行期状态，改不了后端数据；抛错原样回。',
  browser_upload_file: '只对 input 文件框直塞真实路径，绕不过系统选择器。',
  browser_dialogs: '「点了没反应」先看弹窗；弹窗挂着会冻住其余动作。',
  browser_dialog_answer: '先确认真有弹窗再答；点取消要给 accept=false。',
  browser_wait_for: '异步结果用条件等待；超时会点名失败，不静默成功。',
  browser_console: '排查没反应先读控制台，它比截图更早说出原因。',
  browser_network: '查接口通没通、登录态在不在，用它读请求清单。',
  browser_pick: '已知要找什么就取稳定选择器；做页面巡检请先快照。',
  browser_screenshot: '需要看图判断才截；只读状态用 read_text 更便宜。',
  browser_close: '网页任务收尾就关，别攒进程；不给会话关最近那条。',
  browser_reload: '刷新后 URL/TITLE 会变，旧快照与选择器都要重取。',
  browser_back: '后退一步；MOVED=false 说明无历史，别当走成了。',
  browser_forward: '前进一页并等落定；无历史不会假装走了一步。',
  browser_click_text: '无 role/tabindex 的自定义元素按文本点，多处取最小。',
  browser_selftest: '改完浏览器代码跑它自证；skipped 格不算失败。',

  // ── 桌面（先激活窗口再给坐标；读控件树比截图便宜）─────────────────────
  computer_screen_info: '动手前先读屏幕范围定坐标；只读，不改桌面。',
  computer_list_apps: '判断某程序开没开用它，拿到 pid 再查窗口。',
  computer_list_windows: '要操作窗口先列清单拿 hwnd 或标题，再填 which。',
  computer_get_window: '只读单窗矩形与前台态；which 留空取前台窗口。',
  computer_get_window_state: '读控件找坐标；w/h 为 0 不可点，rectsUsable=false 改截图。',
  computer_activate_window: '键鼠前先把它带到前台，否则字会打进别的程序。',
  computer_launch_app: '只按给定目标启动，不顺手关窗；拿 PID 再查窗口。',
  computer_move_mouse: '只挪指针不按键；坐标必须给全，漏传会甩到 (0,0)。',
  computer_click: '真点会挪用户鼠标，先激活窗口再给坐标。',
  computer_drag: '拖拽要四个坐标，两端从控件树取，别靠猜。',
  computer_scroll: '滚轮落在坐标处那个控件，位置要对准目标窗口。',
  computer_type_text: '只往焦点敲字、不覆盖原值；改字段值用 set_value。',
  computer_press_key: '按的是全局键盘，后果由调用前确认，焦点须先对。',
  computer_set_value: '改输入框现有值用它；位置点错会写进别的框。',
  computer_screenshot: '需要看桌面现状才截；读控件树比截图便宜。',
  computer_secondary_action: '单步右键/双击/滚动/读元素走它，参数按 action 给。',
  computer_run_steps: '一串桌面动作一次跑完；失败即停，不可逆别排后面。',

  // ── 知识 / 记忆 / 历史 / 跨助手 ─────────────────────────────────────
  kb_search: '不确定事实或写新知识前先查；needs_verification 只当线索。',
  kb_read: '名字从 kb_search 的 hits 取；shared 只读，别承诺改。',
  read_image: '要让视觉模型看图才用；上限 5MB，只认魔数不解码。',
  update_self_profile: '改自己人格字段且整段替换；超限被拒，需人再改回。',
  memory: '只记稳定事实：self 存自己，user 存用户偏好，闲聊不入库。',
  history_search: '想起「上次怎么定」先搜自己的会话；别人的搜不到。',
  history_read: '用 search 给的 session_id 取上下文，正文是裁过尾的。',
  dm: '告知对齐别带 task；要她动手才带 task 建板卡并叫醒。',

  // ── 节点包 / 后台 job / 预览 / 环境 / 定时 ─────────────────────────────
  list_node_packages: '装卸节点包前先列现状；只读，不动节点库。',
  install_node_package: '只用于新造节点；同名包已存在会拒，更新先卸。',
  uninstall_node_package: '卸前确认无画布实例在跑；被拒会点明理由。',
  job_list: '只看特意转后台的任务；读输出请用 job_output。',
  job_output: '用后台命令返回的 job_id；wait=true 会阻塞到结束或超时。',
  job_kill: '结束长任务用它；未确认杀掉就仍算 running。',
  serve_preview: '把构建产物目录起成本地地址；只绑回环、关在三根内。',
  preview_check: '一次问「打开有没有报错」用它；无读数不等于没报错。',
  check_runtime_env: '判「环境没配」前先问它；只读，读的是盘上镜像。',
  list_scheduled_runs: '查定时作业与下次触发；只读，登记暂停不归它。',
}

/** 取一条契约：工具自带 usage > 契约表 > description 首句 > ''（不编） */
function toolUsageOf(entry: ToolUsageEntry): string {
  const explicit = String(entry && entry.usage ? entry.usage : '').trim()
  if (explicit) return explicit
  const name = String(entry && entry.name ? entry.name : '').trim()
  const known = USAGE_BY_NAME[name]
  if (known) return known
  const desc = String(entry && entry.description ? entry.description : '').trim()
  if (!desc) return ''
  // description 首句：按中英文句末切一刀，最多留 120 字（不把一整段英文说明搬进 prompt）
  const cut = desc.split(/[。.!?！？]\s*/)[0] || desc
  const one = cut.length > 120 ? `${cut.slice(0, 120)}…` : cut
  return one
}

/** 契约行的紧凑档：只留第一句（预算吃紧时用） */
function tighten(text: string): string {
  const cut = String(text || '').split(/[。；;.!?！？]\s*/)[0] || ''
  return cut ? `${cut}。` : String(text || '')
}

function isCore(name: string): boolean {
  return CORE_RESIDENT_TOOLS.includes(name)
}

/** 同一批工具按「核心在前、其余按注册顺序」排（只影响可读性，不改 tools 参数顺序） */
function ordered(entries: ToolUsageEntry[]): ToolUsageEntry[] {
  const valid = (Array.isArray(entries) ? entries : []).filter((t) => String((t && t.name) || '').trim())
  const core = valid.filter((t) => isCore(String(t.name)))
  const secondary = valid.filter((t) => !isCore(String(t.name)))
  return [...core, ...secondary]
}

function render(entries: ToolUsageEntry[], tight: boolean, title: string): string {
  const list = ordered(entries)
  if (!list.length) return ''
  const lines = list.map((t) => {
    const name = String(t.name).trim()
    const usage = toolUsageOf(t)
    const body = tight ? tighten(usage) : usage
    return body ? `- ${name}：${body}` : `- ${name}`
  })
  return [
    `# ${title}（${list.length} 件，只列本轮已装配的）`,
    '用法契约说明何时该用、边界在哪；没列出的工具这一轮不在默认清单里，需要时先用 load_tools 装载。',
    ...lines,
  ].join('\n')
}

/**
 * L1 手册·精简档（默认骨架，固定开销治理）：
 * 核心读写/执行件**合并成一行**（逐件边界已在各自的 schema 描述里），目标三件合并一行，
 * 其余一件一行只留第一句。整段从「每件一行 + 两行说明」压到 ~250 token 内，
 * 但常驻件一件不少 —— 省的是排版开销，不是能力。
 */
export function buildBriefToolManual(entries: ToolUsageEntry[]): string {
  const list = ordered(entries).filter((t) => String((t && t.name) || '').trim())
  if (!list.length) return ''
  const names = new Set(list.map((t) => String(t.name)))
  const coreIo = ['read', 'write', 'edit', 'apply_patch', 'glob', 'grep', 'bash', 'run_python'].filter((n) => names.has(n))
  const goals = ['create_goal', 'get_goal', 'update_goal'].filter((n) => names.has(n))
  const lines: string[] = []
  if (coreIo.length) {
    lines.push(`- ${coreIo.join(' / ')}：读写、检索与执行；改前先 read，局部 edit、整份 write，改完必须验证`)
  }
  if (goals.length) {
    lines.push(`- ${goals.join(' / ')}：多步任务开工前立项（判据见「工具使用准则」）；达成或受阻时 update_goal 收口`)
  }
  for (const t of list) {
    const name = String(t.name).trim()
    if (coreIo.includes(name) || goals.includes(name)) continue
    const usage = tighten(toolUsageOf(t))
    lines.push(usage ? `- ${name}：${usage}` : `- ${name}`)
  }
  return [
    `# 工具手册（本轮常驻 ${list.length} 件；其余能力用 load_tools 按需装载）`,
    ...lines,
  ].join('\n')
}

/** L1 手册：全量（核心 + 按需，每件完整契约） */
export function buildToolManual(entries: ToolUsageEntry[]): string {
  return render(entries, false, '工具手册')
}

/** L1 手册：只留核心那几件（预算第一刀砍「非核心工具手册」） */
export function buildCoreToolManual(entries: ToolUsageEntry[]): string {
  const coreOnly = (Array.isArray(entries) ? entries : []).filter((t) => isCore(String((t && t.name) || '')))
  return render(coreOnly, false, '核心工具手册')
}

/** L1 手册：核心 + 每件只留第一句（预算第二刀砍「核心手册长段」） */
export function buildTightToolManual(entries: ToolUsageEntry[]): string {
  const coreOnly = (Array.isArray(entries) ? entries : []).filter((t) => isCore(String((t && t.name) || '')))
  return render(coreOnly, true, '核心工具手册')
}
