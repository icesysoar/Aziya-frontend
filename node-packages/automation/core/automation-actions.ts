/**
 * nodes/automation-actions.ts — 自动化动作词汇表（nodes-53 迁点: 原 workflow-engine/automation-node-defs.ts）
 * 动作表 = 唯一真相源：一个动作条目同时产出 ① 节点契约 auto-<name>/node.json 的**内容**
 * （buildNodeDef 生成一次落盘；运行期只读落盘那份+包内 capability，本表不持定义，漂移由 npm run diff:node 守）；
 * ② 前端执行器（automation-executors.ts 按本表批量注册；已入包动作由包 capability.executor 定稿）。
 * 设计原则（宪法 §1 公理 2 + 用户 2026-09-03「只增不改」）：1. 纯增量——新动作只在本表加条目+生成 node.json；
 * 2. 默认 dry_run——每动作自带 dry_run widget 默认 'true'（演练绝不真实执行）；
 * 3. 执行在前端——真实执行 POST /api/automation/execute 走 Node 后端，node.json 声明
 * "executor_scope": "frontend"，后端 EXECUTOR_MAP 不装配执行器。
 */

/** 自动化动作族分类 */
const AUTOMATION_CATEGORY = '自动化';

/** 自动化节点统一配色（对齐 ai-shadowbot 画布「浏览器/自动化」族配色） */
const AUTOMATION_COLOR = '#6C5CE7';

/**
 * 自动化动作词汇表（对齐 ai-shadowbot actions.py 的 ACTION_TYPES 思路）
 *
 * @type {Array<{
 *   action: string,          // 节点类型（画布唯一键，前缀 auto. 避免与既有节点冲突）
 *   label: string,           // 画布显示名
 *   family: string,          // 动作族（网络/文件/系统/数据/桌面/浏览器...）
 *   description: string,     // 节点说明
 *   params: Array<{name:string, type:'STRING'|'COMBO', default:*, options?:string[], multiline?:boolean}>,
 *   outputs: string[]        // 输出端口名（第一个为主输出）
 * }>}
 */
export const AUTOMATION_ACTIONS = [
  {
    action: 'auto.http_request',
    label: 'HTTP 请求',
    family: '网络',
    description: '发起 HTTP 请求（GET/POST/PUT/DELETE），输出响应体与状态码',
    params: [
      { name: 'url', type: 'STRING', default: 'https://api.github.com' },
      { name: 'method', type: 'COMBO', options: ['GET', 'POST', 'PUT', 'DELETE'], default: 'GET' },
      { name: 'headers', type: 'STRING', default: '{}' },
      { name: 'body', type: 'STRING', default: '', multiline: true },
      { name: 'timeout_ms', type: 'STRING', default: '10000' },
    ],
    outputs: ['RESPONSE', 'STATUS'],
  },
  {
    action: 'auto.fs_read',
    label: '读取文件',
    family: '文件',
    description: '读取项目内相对路径文件（越权路径被拒绝）。encoding=text 取文本；base64 / dataurl 取二进制编码，'
      + 'dataurl 直接给 data:image/png;base64,… 这种可以接进「LLM调用」的 IMAGES 口（视觉采集那一步就靠它）',
    params: [
      { name: 'path', type: 'STRING', default: 'package.json' },
      // 2026-10-09 加的两格：没有 encoding 这一档时这颗节点只能读文本 ⇒ 截图进不了任何下游（视觉那一档断在这）。
      // max_bytes 是阀门而不是装饰：base64/dataurl 两档**超了就直接红**，绝不静默截断 ——
      // 截过一半的 base64 会作为"合法的图"发给模型，换来一句看不懂的 upstream 400，那是最难查的一类错。
      { name: 'encoding', type: 'COMBO', options: ['text', 'base64', 'dataurl'], default: 'text' },
      { name: 'max_bytes', type: 'STRING', default: '200000' },
    ],
    outputs: ['CONTENT', 'OK'],
  },
  {
    action: 'auto.fs_write',
    label: '写入文件',
    family: '文件',
    danger: true,
    description: '写入或追加内容到项目内相对路径文件（危险动作，需将 confirm 置为 yes）',
    params: [
      { name: 'path', type: 'STRING', default: 'data/automation-out.txt' },
      { name: 'content', type: 'STRING', default: 'hello openaziya', multiline: true },
      { name: 'mode', type: 'COMBO', options: ['overwrite', 'append'], default: 'overwrite' },
      { name: 'confirm', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.fs_list',
    label: '列出目录',
    family: '文件',
    description: '列出项目内相对路径目录下的条目',
    params: [{ name: 'path', type: 'STRING', default: '.' }],
    outputs: ['LIST', 'OK'],
  },
  {
    action: 'auto.wait',
    label: '等待',
    family: '系统',
    description: '等待指定秒数（上限 60 秒，防止流程挂死）',
    params: [{ name: 'seconds', type: 'STRING', default: '1' }],
    outputs: ['OK'],
  },
  {
    action: 'auto.log_print',
    label: '打印日志',
    family: '系统',
    description: '把消息写入执行日志（info/warn/error），供流程排查',
    params: [
      { name: 'message', type: 'STRING', default: '流程执行到这里', multiline: true },
      { name: 'level', type: 'COMBO', options: ['info', 'warn', 'error'], default: 'info' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.get_time',
    label: '获取时间',
    family: '系统',
    description: '按格式串输出当前时间（YYYY/MM/DD/HH/mm/ss 占位符）',
    params: [{ name: 'format', type: 'STRING', default: 'YYYY-MM-DD HH:mm:ss' }],
    outputs: ['TIME', 'OK'],
  },
  {
    action: 'auto.set_var',
    label: '设置变量',
    family: '数据',
    description: '在运行期定义变量 name=value，供后续动作的 ${name} 占位解析',
    params: [
      { name: 'name', type: 'STRING', default: 'foo' },
      { name: 'value', type: 'STRING', default: 'bar' },
    ],
    outputs: ['OK', 'VALUE'],
  },
  {
    action: 'auto.json_parse',
    label: 'JSON 解析',
    family: '数据',
    description: '把 JSON 文本解析为对象输出（解析失败返回错误不中断流程）。给了 `pick` 就顺手取那一格：`VALUE` 是它的标量文本（对象/数组给 JSON 文本），点不到的键**如实报现有键**，不静默给空串 —— 表单那种「一次提交多个字段、下游各取一格」就靠这一格接上',
    params: [
      { name: 'text', type: 'STRING', default: '{"a":1}', multiline: true },
      { name: 'pick', type: 'STRING', default: '' },
    ],
    outputs: ['RESULT', 'VALUE', 'OK'],
  },
  // ─── 期 A：剪贴板 / 纯函数节点族（nodes-22-1，参数基准=shadowbot-node-spec.md §1）──
  {
    action: 'auto.clipboard_read',
    label: '读取剪贴板',
    family: '剪贴板',
    description: '读取系统剪贴板文本（dry_run 下绝不触碰剪贴板）',
    params: [],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.clipboard_write',
    label: '写入剪贴板',
    family: '剪贴板',
    description: '把文本写入系统剪贴板（dry_run 下只出计划不真写）',
    params: [{ name: 'text', type: 'STRING', default: 'hello openaziya' }],
    outputs: ['OK'],
  },
  {
    action: 'auto.base64_encode',
    label: 'Base64 编码',
    family: '数据',
    description: '把文本编码为 Base64（dry_run 统一纪律：只出计划不计算）',
    params: [{ name: 'text', type: 'STRING', default: 'hello', multiline: true }],
    outputs: ['RESULT', 'OK'],
  },
  {
    action: 'auto.base64_decode',
    label: 'Base64 解码',
    family: '数据',
    description: '把 Base64 文本解码为原文（非法输入返回错误不中断流程）',
    params: [{ name: 'text', type: 'STRING', default: 'aGVsbG8=' }],
    outputs: ['RESULT', 'OK'],
  },
  {
    action: 'auto.json_dump',
    label: 'JSON 序列化',
    family: '数据',
    description: '把 JSON 对象文本规范化序列化输出（json_parse 的反向）',
    params: [{ name: 'obj', type: 'STRING', default: '{"a":1}', multiline: true }],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.regex_match',
    label: '正则匹配',
    family: '数据',
    description: '按正则匹配文本，输出匹配组列表（非法正则返回错误不中断流程）',
    params: [
      { name: 'text', type: 'STRING', default: 'a1 b2 c3', multiline: true },
      { name: 'pattern', type: 'STRING', default: '([a-z])(\\d)' },
      { name: 'flags', type: 'STRING', default: 'g' },
    ],
    outputs: ['MATCHES', 'OK'],
  },
  {
    action: 'auto.regex_replace',
    label: '正则替换',
    family: '数据',
    description: '按正则替换文本内容（默认全部替换）',
    params: [
      { name: 'text', type: 'STRING', default: 'a1 b2', multiline: true },
      { name: 'pattern', type: 'STRING', default: '\\d' },
      { name: 'replacement', type: 'STRING', default: '#' },
    ],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.zip_archive',
    label: '压缩归档',
    family: '文件',
    danger: true,
    description: '把路径压缩为 zip 归档（写类动作；真实执行需 L5 引擎，mock 环境明确未实现）',
    params: [
      { name: 'src', type: 'STRING', default: 'data' },
      { name: 'dst', type: 'STRING', default: 'data/archive.zip' },
    ],
    outputs: ['OK', 'FILES'],
  },
  {
    action: 'auto.zip_extract',
    label: '解压归档',
    family: '文件',
    danger: true,
    description: '解压 zip 归档到目标目录（写类动作；真实执行需 L5 引擎，mock 环境明确未实现）',
    params: [
      { name: 'src', type: 'STRING', default: 'data/archive.zip' },
      { name: 'dst', type: 'STRING', default: 'data/unzip' },
    ],
    outputs: ['OK', 'FILES'],
  },
  {
    action: 'auto.get_date',
    label: '获取日期',
    family: '系统',
    description: '按格式串输出当前日期（默认 YYYY-MM-DD）',
    params: [{ name: 'format', type: 'STRING', default: 'YYYY-MM-DD' }],
    outputs: ['DATE', 'OK'],
  },
  {
    action: 'auto.is_workday',
    label: '是否工作日',
    family: '系统',
    description: '判断日期是否工作日（mock 按周一至周五近似；节假日表正式走 L5）',
    params: [{ name: 'date', type: 'STRING', default: '' }],
    outputs: ['BOOL', 'OK'],
  },
  {
    action: 'auto.table_write',
    label: '写出表格',
    family: '文件',
    danger: true,
    description: '把行数据写成表格文件（当前落地 CSV，零依赖；Excel 需另引库后再扩）。给了 `table`（会话级表格的名字）就以那张累积表为行来源，此时 `rows` 忽略 —— 范本第⑬步"保存表格"保存的正是累积到现在的表，不是某一次抓取的返回值',
    params: [
      { name: 'rows', type: 'STRING', default: '[]', multiline: true },
      { name: 'path', type: 'STRING', default: 'data/automation-report.csv' },
      { name: 'header', type: 'STRING', default: '' },
      { name: 'mode', type: 'COMBO', options: ['overwrite', 'append'], default: 'overwrite' },
      { name: 'table', type: 'STRING', default: '' },
      { name: 'confirm', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
          { name: 'format', type: 'COMBO', options: ['csv', 'xlsx'], default: 'csv' },
      { name: 'filename', type: 'STRING', default: '' },
      { name: 'allow_empty', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
    ],
    outputs: ['PATH', 'COUNT', 'OK'],
  },
  {
    action: 'auto.table_append',
    label: '表格加行',
    family: '文件',
    description: '把若干行追加进一张**按名字累积的会话级表格**（落隐私根 tables/<名>.json），跨节点、跨页不丢 —— 范本⑩.2 写表头与⑪"每页加一行"靠的就是这一件。表已存在且给了不同的表头时当场拒（不悄悄改列）。`extras` 可一次盖多列（键=列名），盖的列必须在 `header` 里',
    params: [
      { name: 'table', type: 'STRING', default: '抓取结果' },
      { name: 'rows', type: 'STRING', default: '[]', multiline: true },
      { name: 'header', type: 'STRING', default: '', multiline: true },
          { name: 'extra', type: 'STRING', default: '' },
      { name: 'extra_column', type: 'STRING', default: '页' },
      { name: 'extras', type: 'STRING', default: '', multiline: true },
    ],
    outputs: ['COUNT', 'TOTAL', 'OK'],
  },
  {
    action: 'auto.table_clear',
    label: '清空表格',
    family: '文件',
    description: '把那张会话级表格清空（范本⑩.1「清空数据表格」）。表不存在时清 0 行也算成功 —— 这一步的语义就是"从这里开始重新记"，不是"必须先有一张表"',
    params: [
      { name: 'table', type: 'STRING', default: '抓取结果' },
    ],
    outputs: ['REMOVED', 'OK'],
  },
  {
    action: 'auto.dedupe',
    label: '删除重复',
    family: '数据',
    description: '按键值对行集合去重（影刀功能零件「删除重复」的通用化）：保留首次出现，输出仍是行集合。多键 = 所有键的值都相同才算重复；缺键或键值为空会当场点名，不静默并成一条',
    params: [
      { name: 'rows', type: 'STRING', default: '[]', multiline: true },
      { name: 'keys', type: 'STRING', default: '链接' },
    ],
    outputs: ['ROWS', 'COUNT', 'REMOVED', 'OK'],
  },
  {
    // 人生规划两颗（）：拆解出建议（零写库）+ 人工改过后 confirm 入库（唯一写口）。
    // 执行住 mock/automation-actions/task-plan-actions.ts；LLM 执行体由 server.ts 注入。
    action: 'auto.task.decompose',
    label: '任务拆解建议',
    family: '任务',
    timeout_ms: 180000,
    description: '取账上一张计划卡（planLevel=year/month），按维度相关性约束 + rule-power 模型卡清单让 LLM 拆出下一层计划建议。建议零写库 —— SUGGESTIONS JSON 人工改过后接「任务建议入库」才落账',
    params: [
      { name: 'TASK_ID', type: 'STRING', default: '' },
      { name: 'TARGET_LEVEL', type: 'STRING', default: 'month' },
      { name: 'EXTRA_HINT', type: 'STRING', default: '', multiline: true },
      { name: 'CARDS_DIR', type: 'STRING', default: '' },
    ],
    outputs: ['SUGGESTIONS', 'COUNT', 'DROPPED', 'PARENT', 'TARGET', 'MATERIAL', 'OK'],
  },
  {
    action: 'auto.task.commit',
    label: '任务建议入库',
    family: '任务',
    description: '把人工改过的 SUGGESTIONS JSON 写进任务账。CONFIRM=false 只预览（dry 列表）；true 才走 editBoardCard 唯一写口并把新卡号回写父卡 children',
    params: [
      { name: 'SUGGESTIONS', type: 'STRING', default: '[]', multiline: true },
      { name: 'CONFIRM', type: 'STRING', default: 'false' },
      { name: 'PARENT_ID', type: 'STRING', default: '' },
    ],
    outputs: ['ADDED', 'WOULD', 'COUNT', 'CONFIRMED', 'OK'],
  },
  {
    // N2f SMART 校验（）：五要素判定建议读数，不写账（卡上标记归人手改）
    action: 'auto.task.smart',
    label: '目标 SMART 校验',
    family: '任务',
    timeout_ms: 180000,
    description: '按 SMART 五要素判定一张目标卡，逐要素给证据与修改建议。判定只作建议读数（VERDICT/REPORT/SCORE 输出），不在账上写第二份结论',
    params: [
      { name: 'TASK_ID', type: 'STRING', default: '' },
    ],
    outputs: ['VERDICT', 'OVERALL', 'REPORT', 'SCORE', 'OK'],
  },
  {
    // 人生台账·记收益（）：动钱，CONFIRM 闸与 auto.task.commit 同一口径
    action: 'auto.income.add',
    label: '记一笔收益',
    family: '任务',
    description: '把一笔收益写进人生台账（~/.aziya/life/income.json）。CONFIRM=false 只出 dry 预览；金额正数/日期 YYYY-MM-DD 判据在 life-ledger-store 一处',
    params: [
      { name: 'AMOUNT', type: 'STRING', default: '' },
      { name: 'SOURCE', type: 'STRING', default: '其他' },
      { name: 'DATE', type: 'STRING', default: '' },
      { name: 'NOTE', type: 'STRING', default: '' },
      { name: 'CONFIRM', type: 'STRING', default: 'false' },
    ],
    outputs: ['WOULD', 'ENTRY', 'ID', 'OK'],
  },
  {
    // 人生台账·记学习（）：不动钱，无 CONFIRM，照吃引擎 dry_run 铁律
    action: 'auto.study.add',
    label: '记学习时长',
    family: '任务',
    description: '把一条学习时长写进人生台账（study.json）。分钟正数；done=true 同时计入「完成课程」指标',
    params: [
      { name: 'MINUTES', type: 'STRING', default: '' },
      { name: 'COURSE', type: 'STRING', default: '' },
      { name: 'DONE', type: 'STRING', default: 'false' },
      { name: 'DATE', type: 'STRING', default: '' },
      { name: 'CONFIRM', type: 'STRING', default: 'true' },
    ],
    outputs: ['WOULD', 'ENTRY', 'ID', 'OK'],
  },
  {
    action: 'auto.fallback_guard',
    label: '回落守卫',
    family: '数据',
    description: '本轮末尾连续 N 条详情页回落（标题「闲鱼 - 闲不住？上闲鱼！」/ URL 回根路径 / 无店铺名）即终止本轮并报 `REASON=疑似限流`。只数末尾连续——中间夹一条正常就清零，不把偶发单条失败当限流',
    params: [
      { name: 'table', type: 'STRING', default: '商品详情' },
      { name: 'limit', type: 'STRING', default: '5' },
    ],
    outputs: ['STREAK', 'LIMIT', 'ROWS', 'OK'],
  },
  {
    action: 'auto.top_rows',
    label: '按输入顺序取前N',
    family: '数据',
    description: '进循环前的**按输入顺序截断**：`top_n` > 0 取前 N 行；`top_n` = 0（默认）不截断。**不按值过滤、也不按值排序** —— 上游数值列在进循环前还是空的，按值过滤会让 C 列全空的输入直接 SELECTED=0；真正的阈值过滤/降序排序留到 loop 之后（原版 process5 末尾按 C 列降序）',
    params: [
      { name: 'rows', type: 'STRING', default: '[]', multiline: true },
      { name: 'top_n', type: 'STRING', default: '0' },
    ],
    outputs: ['ROWS', 'TOTAL', 'SELECTED', 'OK'],
  },
  {
    action: 'auto.md_write',
    label: '写出 Markdown 表格',
    family: '文件',
    description: '从会话表读行、拼 Markdown 表格落盘。**本轮结果无效**（行数低于 min_rows，或 fallback_column 里等于「链接删除了」的行占比超过 max_fallback_rate）时**不覆盖**已有产物，改写成同目录带时间戳的 `*.failed.md`，并把判定结论从 DECISION / REASON 显式报出来 —— 限流那轮 40 行占位值不会再盖掉上一份真实数据',
    params: [
      { name: 'table', type: 'STRING', default: '抓取结果' },
      { name: 'path', type: 'STRING', default: 'output/表格.md' },
      { name: 'min_rows', type: 'STRING', default: '1' },
      { name: 'fallback_column', type: 'STRING', default: '' },
      { name: 'max_fallback_rate', type: 'STRING', default: '0.5' },
    ],
    outputs: ['PATH', 'DECISION', 'REASON', 'ROWS', 'OK'],
  },
  // ─── 期 2：网页操作族（复用 verify-browser 的 CDP 底座；open/click/fill/extract/eval/screenshot/close）───
  {
    action: 'auto.browser_open',
    label: '打开网页',
    family: '浏览器',
    description: '打开一个网页并返回会话 id（后续 click/fill/extract 共用）；dry_run 只出计划不开浏览器。where=shell 落在应用壳自己那扇「AI 浏览器」独立窗口，where=external 落在我们自己拉起的外部 Chrome/Edge',
    params: [
      { name: 'url', type: 'STRING', default: 'https://example.com' },
      { name: 'headless', type: 'COMBO', options: ['yes', 'no'], default: 'yes' },
      { name: 'where', type: 'COMBO', options: ['external', 'shell'], default: 'external' },
      { name: 'profile', type: 'STRING', default: '' },
    ],
    outputs: ['SESSION', 'TITLE', 'OK'],
  },
  {
    action: 'auto.browser_click',
    label: '点击元素',
    family: '浏览器',
    description: '在会话里按选择器点击元素（需先 open 拿 session）。支持 button 与 clicks 两格：clicks=2 即双击（范本里「双击输入框」那一步用的就是它）；选择器可写 `库:元素名` 复用元素库存档',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
      { name: 'button', type: 'COMBO', options: ['left', 'right', 'middle'], default: 'left' },
      { name: 'clicks', type: 'STRING', default: '1' },
    ],
    outputs: ['SESSION', 'OK'],
  },
  {
    action: 'auto.browser_dismiss_popup',
    label: '关闭弹窗遮罩',
    family: '浏览器',
    description: '按一串候选选择器把站点自己弹出来的遮罩/登录窗关掉：只点有尺寸的那几颗、有次数上限，出口 CLOSED = 实际关掉几层（不是"命令发出去了"）。视觉采集前先把这一层去掉，否则模型看到的是弹窗而不是列表。走 DOM 的 el.click()（isTrusted=false），站点校验真实鼠标事件时可能关不动 —— 那种情况把下面「出错怎么办」留 ignore、靠重试壳兜',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selectors', type: 'STRING', default: '[class*=close],[class*=Close],[aria-label*=关闭],[class*=dialog-close]', multiline: true },
      { name: 'max', type: 'STRING', default: '5' },
    ],
    outputs: ['CLOSED', 'OK'],
  },
  {
    action: 'auto.browser_fill',
    label: '填写表单',
    family: '浏览器',
    description: '在会话里按选择器给输入框赋值（真实派发 input/change 事件）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
      { name: 'value', type: 'STRING', default: '', multiline: true },
    ],
    outputs: ['SESSION', 'OK'],
  },
  {
    action: 'auto.browser_extract',
    label: '提取内容',
    family: '浏览器',
    description: '在会话里按选择器提取文本或属性；multi=yes 时提取全部匹配成数组',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
      { name: 'attr', type: 'STRING', default: '' },
      { name: 'multi', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
    ],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.browser_extract_rows',
    label: '提取记录列表',
    family: '浏览器',
    description: '按「条目选择器」把列表页抓成结构化记录数组（一条记录多个字段，采集流程的核心一步）。fields 是 JSON 对象：列名 → 条目内的子选择器，子选择器可带 `::attr(href)` 取属性（不带 = 取 innerText）。link_abs=yes 时 href 按当前页地址补成绝对链接',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'item_selector', type: 'STRING', default: '' },
      { name: 'fields', type: 'STRING', default: '{"title":"","price":".price::attr(title)"}', multiline: true },
      { name: 'limit', type: 'STRING', default: '60' },
      { name: 'link_abs', type: 'COMBO', options: ['no', 'yes'], default: 'yes' },
    ],
    outputs: ['ROWS', 'COUNT', 'OK'],
  },
  {
    action: 'auto.text_template',
    label: '文本模板',
    family: '数据',
    description: '把带 {{变量}} 的模板按 vars（JSON 对象）渲染成文本 —— 拼搜索网址、拼输出文件名都走这一件，改参数即改采集目标，不必动图。encode=yes 时对每个变量值做 URL 编码（中文关键词必须编）',
    params: [
      { name: 'template', type: 'STRING', default: 'https://example.com/search?q={{keyword}}', multiline: true },
      { name: 'vars', type: 'STRING', default: '{"keyword":"iPhone 13","page":"1"}', multiline: true },
      { name: 'encode', type: 'COMBO', options: ['no', 'yes'], default: 'yes' },
    ],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.browser_eval',
    label: '执行 JS',
    family: '浏览器',
    description: '在会话里执行一段 JS 表达式，返回值（真值/对象）作为 RESULT',
    params: [{ name: 'session', type: 'STRING', default: '' }, { name: 'js', type: 'STRING', default: 'document.title', multiline: true }],
    outputs: ['RESULT', 'OK'],
  },
  {
    action: 'auto.browser_screenshot',
    label: '网页截图',
    family: '浏览器',
    description: '在会话里截一张图落到项目内相对路径（默认 data/automation-screenshot.png）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'path', type: 'STRING', default: 'data/automation-screenshot.png' },
    ],
    outputs: ['PATH', 'OK'],
  },
  {
    action: 'auto.browser_close',
    label: '关闭网页',
    family: '浏览器',
    description: '关闭并释放一个浏览器会话（杀进程 + 清 user-data-dir）',
    params: [{ name: 'session', type: 'STRING', default: '' }],
    outputs: ['OK'],
  },
  // ─── 期 3：元素拾取器（取稳定选择器；可视高亮 UI 在应用形态，此处为逻辑/数据层）───
  {
    action: 'auto.browser_pick',
    label: '拾取元素',
    family: '浏览器',
    description: '在会话里按 finder（text=文本 / css=选择器）定位元素，返回稳定 CSS 选择器与 XPath 供后续步骤复用',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'finder', type: 'STRING', default: 'text=登录' },
    ],
    outputs: ['SELECTOR', 'XPATH', 'TEXT', 'OK'],
  },
  // ─── 影刀化期·「捕获元素」= 拾取 + 按名存进元素库（拾取元素只给当次用的定位符；
  //     范本「抓取搜索词」那 7 个元素是**跨步骤、跨翻页**反复点的，靠的就是存名复用）───
  {
    action: 'auto.browser_capture',
    label: '捕获元素',
    family: '浏览器',
    description: '在会话里定位一个元素并**按名字存进元素库**，后续任何节点写 `库:名字` 就能复用这一条定位（翻页/重新导航之后仍在）。name 为空当场拒——没有名字的档后续节点引用不到',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'finder', type: 'STRING', default: 'text=登录' },
      { name: 'name', type: 'STRING', default: '' },
      { name: 'group', type: 'STRING', default: '' },
      { name: 'criteria', type: 'STRING', default: '' },
    ],
    outputs: ['SELECTOR', 'XPATH', 'TEXT', 'OK'],
  },
  // ─── 影刀化期·「调用子流程」（范本 ⑧⑨ 步：滑块验证 / 登录窗口 各是一张独立小图）───
  {
    action: 'auto.flow_call',
    label: '调用子流程',
    family: '流程',
    description: '按图名（page）同步调起另一张工作流并等它跑完，把子图每颗节点的出口值回给本图。inputs 按 nodeId **或节点型名**覆盖参数（键一个都没命中会整次拒绝，不"照跑成功"）。一张图不许调它自己或调它的调用方 —— 循环引用当场拒',
    params: [
      { name: 'page', type: 'STRING', default: '' },
      { name: 'inputs', type: 'STRING', default: '{}' },
      { name: 'allow_partial', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
    ],
    outputs: ['RESULT', 'COUNT', 'OK'],
  },
  //     结构化快照 / 读文本 / 上传 / 弹窗应答 / 等条件 / 控制台与网络读数）——除 sessions 外都先接 session ───
  {
    action: 'auto.browser_sessions',
    label: '会话清单',
    family: '浏览器',
    description: '列出本机当前活着的浏览器会话（id / url / 建立时间），不需要 session 入参，用于找回丢掉的会话号；filter 按网址片段筛（如 goofish），limit 只留最近 N 条（0 = 全部）',
    params: [
      { name: 'filter', type: 'STRING', default: '' },
      { name: 'limit', type: 'STRING', default: '0' },
    ],
    outputs: ['LIST', 'OK'],
  },
  {
    action: 'auto.browser_navigate',
    label: '网页跳转',
    family: '浏览器',
    description: '让会话里的当前页面跳转到新地址并等加载完成（需先 open 拿 session）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'url', type: 'STRING', default: 'https://example.com' },
    ],
    outputs: ['TITLE', 'OK'],
  },
  {
    action: 'auto.browser_pages',
    label: '页面清单',
    family: '浏览器',
    description: '列出会话里的所有标签页（序号/标题/地址/是否当前页），JSON 文本输出（需先 open 拿 session）',
    params: [{ name: 'session', type: 'STRING', default: '' }],
    outputs: ['PAGES', 'OK'],
  },
  {
    action: 'auto.browser_page_new',
    label: '新建页面',
    family: '浏览器',
    description: '在会话里新开一个标签页并切过去，返回新页面的 target id（需先 open 拿 session）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'url', type: 'STRING', default: 'about:blank' },
    ],
    outputs: ['TARGET', 'OK'],
  },
  {
    action: 'auto.browser_page_select',
    label: '切换页面',
    family: '浏览器',
    description: '把会话切到指定页面（which = 从 1 起的页码 / target id / 标题或地址片段 / last·first），后续动作都作用在它上面',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'which', type: 'STRING', default: '1' },
    ],
    outputs: ['TARGET', 'TITLE', 'OK'],
  },
  {
    action: 'auto.browser_page_close',
    label: '关闭页面',
    family: '浏览器',
    description: '关掉会话里的指定页面并返回剩余页数（不杀浏览器进程，只收这一页）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'which', type: 'STRING', default: '1' },
    ],
    outputs: ['REMAINING', 'OK'],
  },
  {
    action: 'auto.browser_snapshot',
    label: '页面快照',
    family: '浏览器',
    description: '把页面可交互元素编号列成快照（@e1/@e2…），编号可直接当后续 click/fill 的 selector 用；换页或导航后会失效需重拍',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'max', type: 'STRING', default: '120' },
    ],
    outputs: ['TEXT', 'ITEMS', 'OK'],
  },
  {
    action: 'auto.browser_hover',
    label: '悬停元素',
    family: '浏览器',
    description: '把鼠标移到指定元素中心派发真实 mouseMoved（悬浮菜单这类只在 hover 时出现的界面靠它）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_drag',
    label: '页面拖拽',
    family: '浏览器',
    description: '在页面内从一端拖到另一端；两端都可给选择器、快照编号 @eN，或坐标写法 xy:120,340',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'from', type: 'STRING', default: '' },
      { name: 'to', type: 'STRING', default: '' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_click_at',
    label: '坐标点击',
    family: '浏览器',
    description: '在视口 CSS 像素坐标上派发真实鼠标点击（button=left/right/middle，clicks=2 即双击），选择器找不到的东西用它',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'button', type: 'COMBO', options: ['left', 'right', 'middle'], default: 'left' },
      { name: 'clicks', type: 'STRING', default: '1' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_press_key',
    label: '按下按键',
    family: '浏览器',
    description: '往页面当前聚焦元素敲一个键或组合键（Enter / Tab / Ctrl+A 这类写法），需先点中或用 wait 保证焦点',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'combo', type: 'STRING', default: 'Enter' },
    ],
    outputs: ['SESSION', 'OK'],
  },
  {
    action: 'auto.browser_selftest',
    label: '浏览器自测',
    family: '浏览器',
    description: '用固定实验页跑一张完整操控矩阵（输入/富文本/下拉/点击/双击/右键/悬停/键盘/拖拽/滑块/滚动/上传/截图/标签/导航/弹窗），回 PASSED/FAILED/SKIPPED/MATRIX',
    params: [
      { name: 'where', type: 'COMBO', options: ['auto', 'shell', 'external'], default: 'auto' },
      { name: 'keep_open', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
      { name: 'on_error', type: 'COMBO', options: ['fail', 'ignore'], default: 'fail' },
    ],
    outputs: ['PASSED', 'FAILED', 'SKIPPED', 'SESSION', 'REPORT', 'MATRIX', 'OK'],
  },
  {
    action: 'auto.browser_click_text',
    label: '按文本点击',
    family: '浏览器',
    description: '按可见文本点元素（自定义卡片/列表项没有 role 也能点）；exact=yes 时要求文本完全相等',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'text', type: 'STRING', default: '' },
      { name: 'exact', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
      { name: 'on_error', type: 'COMBO', options: ['fail', 'ignore'], default: 'fail' },
    ],
    outputs: ['MATCHED', 'OK'],
  },
  {
    action: 'auto.browser_reload',
    label: '刷新页面',
    family: '浏览器',
    description: '刷新当前页并等加载完成，回新的 URL / TITLE',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'on_error', type: 'COMBO', options: ['fail', 'ignore'], default: 'fail' },
    ],
    outputs: ['URL', 'TITLE', 'OK'],
  },
  {
    action: 'auto.browser_back',
    label: '浏览器后退',
    family: '浏览器',
    description: '浏览器后退一步并等新页落定，回 URL / TITLE / MOVED（没有可退历史时 MOVED=false）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'on_error', type: 'COMBO', options: ['fail', 'ignore'], default: 'fail' },
    ],
    outputs: ['URL', 'TITLE', 'MOVED', 'OK'],
  },
  {
    action: 'auto.browser_forward',
    label: '浏览器前进',
    family: '浏览器',
    description: '浏览器前进一步并等新页落定，回 URL / TITLE / MOVED',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'on_error', type: 'COMBO', options: ['fail', 'ignore'], default: 'fail' },
    ],
    outputs: ['URL', 'TITLE', 'MOVED', 'OK'],
  },
  {
    action: 'auto.browser_type_text',
    label: '输入文本',
    family: '浏览器',
    description: '往页面当前聚焦元素逐字输入文本（走 insertText，中文与符号原样进，不需要选择器）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'text', type: 'STRING', default: '', multiline: true },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_scroll',
    label: '滚动页面',
    family: '浏览器',
    description: '按像素增量滚动当前页面并返回滚动后的 Y 坐标（dy 正数向下）',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'dx', type: 'STRING', default: '0' },
      { name: 'dy', type: 'STRING', default: '300' },
    ],
    outputs: ['SESSION', 'Y', 'OK'],
  },
  {
    action: 'auto.browser_read_text',
    label: '读取文本',
    family: '浏览器',
    description: '读页面纯文本（selector 留空读整页正文），比截图便宜，用于先判断页面状态再动手',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
    ],
    outputs: ['TEXT', 'OK'],
  },
  {
    action: 'auto.browser_upload_file',
    label: '上传文件',
    family: '浏览器',
    description: '给 file input 元素挂上本地文件；files 用逗号或换行分隔多个路径，文件不存在会点名报错不静默',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: 'input[type=file]' },
      { name: 'files', type: 'STRING', default: '', multiline: true },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_dialogs',
    label: '弹窗清单',
    family: '浏览器',
    description: '列出会话里正挂着的原生弹窗（alert / confirm / prompt 的类型与文案），不列出来就一直阻塞页面',
    params: [{ name: 'session', type: 'STRING', default: '' }],
    outputs: ['LIST', 'OK'],
  },
  {
    action: 'auto.browser_dialog_answer',
    label: '应答弹窗',
    family: '浏览器',
    description: '应答当前原生弹窗（accept=yes 点确定 / no 点取消，text 是 prompt 要填的答案）；没有弹窗时会报错',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'accept', type: 'COMBO', options: ['yes', 'no'], default: 'yes' },
      { name: 'text', type: 'STRING', default: '' },
    ],
    outputs: ['OK'],
  },
  {
    action: 'auto.browser_wait_for',
    label: '等待条件',
    family: '浏览器',
    description: '等页面条件成立（selector 出现 / text 出现 / url 片段匹配 / js 真值，只 ms 则是纯等）；超时返回失败并说明等了什么，不抛异常。`mode=exists` 是另一档语义：**现在查一次，成不成立都是合法读数**（OK 恒 true，结果看 FOUND）—— 范本那条「IF 网页包含 手机扫码安全登录」要的就是这一档，没命中也要继续往下走',
    params: [
      { name: 'session', type: 'STRING', default: '' },
      { name: 'selector', type: 'STRING', default: '' },
      { name: 'text', type: 'STRING', default: '' },
      { name: 'url', type: 'STRING', default: '' },
      { name: 'js', type: 'STRING', default: '', multiline: true },
      { name: 'ms', type: 'STRING', default: '0' },
      { name: 'timeout', type: 'STRING', default: '8000' },
      { name: 'mode', type: 'COMBO', options: ['wait', 'exists'], default: 'wait' },
    ],
    outputs: ['SESSION', 'OK', 'FOUND'],
  },
  {
    action: 'auto.browser_console',
    label: '控制台读数',
    family: '浏览器',
    description: '取会话攒下的浏览器控制台消息（级别 + 文本，上限 500 条），用于判断这页到底报错没有',
    params: [{ name: 'session', type: 'STRING', default: '' }],
    outputs: ['LOGS', 'OK'],
  },
  {
    action: 'auto.browser_network',
    label: '网络读数',
    family: '浏览器',
    description: '取会话攒下的网络请求（地址 / 方法 / 状态码 / 是否失败），用于定位是哪个接口没回',
    params: [{ name: 'session', type: 'STRING', default: '' }],
    outputs: ['REQUESTS', 'OK'],
  },
  // ─── 期 4：办公与调度 ───
  {
    action: 'auto.table_read',
    label: '读取表格',
    family: '文件',
    description: '把 CSV（或带表头的表格文件）读成行数组（零依赖；Excel 需另引库后再扩）',
    params: [
      { name: 'path', type: 'STRING', default: 'data/automation-report.csv' },
      { name: 'header', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
    ],
    outputs: ['ROWS', 'OK'],
  },
  // ─── 期 4·调度：定时触发（登记作业，scheduler ticker 到点自动跑指定画布）───
  // 2026-10-21 照 IcesyAgent lib/desk/cron-store.ts 补成三档排程：cron=表达式 / every=分钟间隔 /
  // at=一次性时刻。参数名从 cron 改成 **schedule**（三档共用一格，cron 只是其中一档的取值格式）；
  // 存量图里那份 widgetValues.cron 由后端在 schedule 缺失时回读一次（旧图不重画也能跑）。
  {
    action: 'auto.schedule',
    label: '定时触发',
    family: '系统',
    description: '登记一个定时作业，到点自动跑指定画布工作流（后端 ticker 驱动；dry_run 只登记不跑）。排程三档共用 `schedule` 这一格：cron 写 5 段表达式、every 写分钟数（≥1）、at 写一个时刻',
    params: [
      { name: 'name', type: 'STRING', default: 'daily-report' },
      { name: 'type', type: 'COMBO', options: ['cron', 'every', 'at'], default: 'cron' },
      { name: 'schedule', type: 'STRING', default: '0 9 * * *' },
      { name: 'workflow', type: 'STRING', default: 'rpa-demo' },
      { name: 'enabled', type: 'COMBO', options: ['yes', 'no'], default: 'yes' },
    ],
    outputs: ['JOB_ID', 'NEXT_RUN', 'OK'],
  },
  {
    action: 'auto.schedule_list',
    label: '计划任务清单',
    family: '系统',
    description: '列出本机登记的定时作业（名字 / 排程 / 启停 / 上一次结果 / 下一次时刻），用于「先看账再动手」；filter 按名字或工作流名片段筛，limit 只留前 N 条（0 = 全部）',
    params: [
      { name: 'filter', type: 'STRING', default: '' },
      { name: 'limit', type: 'STRING', default: '0' },
    ],
    outputs: ['LIST', 'COUNT', 'OK'],
  },
  {
    action: 'auto.schedule_control',
    label: '管理计划任务',
    family: '系统',
    description: '对一颗已登记的作业做一次动作：启用 / 停用 / 立即试跑一次（不动排程游标）/ 改排程 / 删除（连它那份运行历史一起删）。job_id 取自「定时触发」或「计划任务清单」',
    params: [
      { name: 'job_id', type: 'STRING', default: '' },
      { name: 'action', type: 'COMBO', options: ['enable', 'disable', 'run_now', 'update', 'remove'], default: 'enable' },
      { name: 'schedule', type: 'STRING', default: '' },
      { name: 'workflow', type: 'STRING', default: '' },
    ],
    outputs: ['RESULT', 'OK'],
  },
  {
    action: 'auto.schedule_status',
    label: '计划任务读数',
    family: '系统',
    description: '读一颗作业现在的样子（RESULT：排程 / 启停 / 连续失败次数 / 下一次时刻）与它最近的运行历史（LIST：每条含成功失败、耗时、错误）。界面上「上次跑成什么样」就是这一颗送出去的',
    params: [
      { name: 'job_id', type: 'STRING', default: '' },
      { name: 'limit', type: 'STRING', default: '10' },
    ],
    outputs: ['RESULT', 'LIST', 'LAST_STATUS', 'NEXT_RUN', 'OK'],
  },
  {
    action: 'auto.heartbeat',
    label: '心跳巡检',
    family: '系统',
    description: '登记一次心跳巡检：到点自动跑指定画布工作流。与「定时触发」的差别是它**对齐网格**（下一次永远落在 interval 的整数倍节拍点上），单次最多 5 分钟、上一轮没跑完的同一拍直接丢、手动补一次有 2 分钟冷却（照 IcesyAgent lib/desk/heartbeat.ts）',
    params: [
      { name: 'name', type: 'STRING', default: 'patrol' },
      { name: 'workflow', type: 'STRING', default: 'rpa-demo' },
      { name: 'interval_min', type: 'STRING', default: '31' },
      { name: 'enabled', type: 'COMBO', options: ['yes', 'no'], default: 'yes' },
    ],
    outputs: ['HB_ID', 'NEXT_CHECK', 'OK'],
  },
  // ─── 2026-10-07 桌面操控族（对齐 Qoder CN 电脑操控面）：靶子是操作系统桌面而不是页面，
  //     驱动是 PowerShell 调 user32/UI Automation（见 mock/desktop-control.ts），只落地 Windows。
  //     读屏类不动输入设备故不标 danger；凡真动鼠标键盘/起程序的都标 danger ───
  {
    action: 'auto.os_screen',
    label: '屏幕读数',
    family: '桌面',
    // 这条动作**只有 agent 工具面**（computer_* 要用），画布上不摆节点：
    // 它天然零参数，而「零参数的节点」是用户明确不要的东西（2026-10-08 口径）⇒
    // 同一份读数并进了「屏幕截图」的 SCREEN 出口（坐标本来就要配合图看）。别替它再造包。
    description: '读屏幕分辨率、虚拟桌面范围与当前光标位置（所有桌面坐标都以这里的像素为准；无需任何参数）。画布侧请用「屏幕截图」的 SCREEN 出口，本条只服务 agent 工具面',
    params: [],
    outputs: ['INFO', 'OK'],
  },
  {
    action: 'auto.os_list_apps',
    label: '程序清单',
    family: '桌面',
    description: '列出本机正在运行的程序（按进程名归组，带 pid 数与主窗口标题），用于确认目标程序开着没有；filter 按进程名或窗口标题片段筛，limit 只留前 N 条（0 = 全部）',
    params: [
      { name: 'filter', type: 'STRING', default: '' },
      { name: 'limit', type: 'STRING', default: '0' },
    ],
    outputs: ['APPS', 'OK'],
  },
  {
    action: 'auto.os_list_windows',
    label: '窗口清单',
    family: '桌面',
    description: '列出桌面上可见且有标题的窗口（句柄 / 标题 / 类名 / pid / 矩形 / 是否前台），后续 which 参数就填这里的句柄或标题片段；filter 按标题片段筛、only_foreground=yes 只留当前活动的那个、limit 只留前 N 条',
    params: [
      { name: 'filter', type: 'STRING', default: '' },
      { name: 'only_foreground', type: 'COMBO', options: ['no', 'yes'], default: 'no' },
      { name: 'limit', type: 'STRING', default: '0' },
    ],
    outputs: ['WINDOWS', 'OK'],
  },
  {
    action: 'auto.os_get_window',
    label: '获取窗口',
    family: '桌面',
    description: '取单个窗口的读数；which 可为句柄、pid、标题或进程名片段，留空取当前前台窗口',
    params: [{ name: 'which', type: 'STRING', default: '' }],
    outputs: ['INFO', 'OK'],
  },
  {
    action: 'auto.os_get_window_state',
    label: '窗口控件树',
    family: '桌面',
    description: '走 UI Automation 读出窗口内的控件树（名称 + 控件类型 + 屏幕矩形），是给桌面版「先看清再动手」的快照；max 控条数，截断时会点名',
    params: [
      { name: 'which', type: 'STRING', default: '' },
      { name: 'max', type: 'STRING', default: '80' },
    ],
    outputs: ['INFO', 'ELEMENTS', 'OK'],
  },
  {
    action: 'auto.os_activate_window',
    label: '激活窗口',
    family: '桌面',
    description: '把窗口带到前台（最小化时先还原）；这一步会真的抢走用户当前焦点，危险动作（danger）',
    params: [{ name: 'which', type: 'STRING', default: '' }],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_capture',
    label: '捕获桌面元素',
    family: '桌面',
    description: '走 UI Automation 在窗口控件树里按定位符找那一颗（`control=Edit`、`name=确定`、`index=12`，`type=` 是 `control=` 的别名），'
      + '找到了才存进元素库并回规范化后的定位符；找不到**如实列出窗口里现有的控件**且不存档。影刀「捕获元素」在桌面侧的那一半。',
    params: [
      { name: 'which', type: 'STRING', default: '' },
      { name: 'finder', type: 'STRING', default: '' },
      { name: 'name', type: 'STRING', default: '' },
      { name: 'group', type: 'STRING', default: '' },
    ],
    outputs: ['SELECTOR', 'ID', 'INFO', 'OK'],
  },
  {
    action: 'auto.os_click_element',
    label: '点击桌面元素',
    family: '桌面',
    description: '按 `库:名字`（或裸定位符）**现读**窗口控件树，命中的那颗自己算中心点再派发真实点击 ⇒ 图上一个坐标都不留，'
      + '窗口挪动/换分辨率都不影响。命中了但拿不到可用矩形就判无法执行，绝不猜坐标；会真动鼠标（danger）',
    params: [
      { name: 'which', type: 'STRING', default: '' },
      { name: 'element', type: 'STRING', default: '' },
      { name: 'button', type: 'COMBO', options: ['left', 'right', 'middle'], default: 'left' },
      { name: 'clicks', type: 'STRING', default: '1' },
      { name: 'offset_x', type: 'STRING', default: '0' },
      { name: 'offset_y', type: 'STRING', default: '0' },
    ],
    danger: true,
    outputs: ['X', 'Y', 'INFO', 'OK'],
  },
  {
    action: 'auto.os_launch_app',
    label: '启动程序',
    family: '桌面',
    description: '用程序名或可执行路径起一个本地程序，args 作为命令行参数整串传入，返回新进程 pid；会真开程序（danger）',
    params: [
      { name: 'target', type: 'STRING', default: 'notepad' },
      { name: 'args', type: 'STRING', default: '' },
    ],
    danger: true,
    outputs: ['PID', 'OK'],
  },
  {
    action: 'auto.os_move_mouse',
    label: '移动鼠标',
    family: '桌面',
    description: '把系统光标移到屏幕绝对坐标，或移到「捕捉对象」中心再微调（element=库:名字/定位符 + offset_x/offset_y，对应影刀「移到捕捉对象+微调坐标」），不点击；会真动用户的鼠标（danger）',
    params: [
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'element', type: 'STRING', default: '' },
      { name: 'which', type: 'STRING', default: '' },
      { name: 'offset_x', type: 'STRING', default: '0' },
      { name: 'offset_y', type: 'STRING', default: '0' },
    ],
    danger: true,
    outputs: ['X', 'Y', 'INFO', 'OK'],
  },
  {
    action: 'auto.os_click',
    label: '桌面点击',
    family: '桌面',
    description: '在屏幕绝对坐标上派发真实系统鼠标事件（button=left/right/middle，clicks=2 即双击），是全桌面坐标操作的主力；会真动鼠标键盘（danger）',
    params: [
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'button', type: 'COMBO', options: ['left', 'right', 'middle'], default: 'left' },
      { name: 'clicks', type: 'STRING', default: '1' },
    ],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_drag',
    label: '桌面拖拽',
    family: '桌面',
    description: '从 (x1,y1) 按下、按 steps 步插值移动到 (x2,y2) 再抬起（真正的按下-移动-抬起，不是移动后再点击）；会真动鼠标（danger）',
    params: [
      { name: 'x1', type: 'STRING', default: '0' },
      { name: 'y1', type: 'STRING', default: '0' },
      { name: 'x2', type: 'STRING', default: '0' },
      { name: 'y2', type: 'STRING', default: '0' },
      { name: 'steps', type: 'STRING', default: '12' },
    ],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_scroll',
    label: '桌面滚轮',
    family: '桌面',
    description: '先把光标移到 (x,y) 再滚滚轮 amount 格（正数向上、负数向下）；会真动鼠标（danger）',
    params: [
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'amount', type: 'STRING', default: '3' },
    ],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_type_text',
    label: '桌面输入',
    family: '桌面',
    description: '往系统当前焦点输入文本（SendInput 的 Unicode 路径，中文原样进且不碰系统剪贴板）；需先点中目标输入框，会真动键盘（danger）',
    params: [{ name: 'text', type: 'STRING', default: '', multiline: true }],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_press_key',
    label: '桌面按键',
    family: '桌面',
    description: '向当前焦点发一个键或组合键（Enter / Tab / Alt+F4 / Ctrl+A 这类写法，支持字母数字与 F1-F12）；会真动键盘（danger）',
    params: [{ name: 'combo', type: 'STRING', default: 'Enter' }],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_set_value',
    label: '桌面赋值',
    family: '桌面',
    description: '点 (x,y) 拿焦点后 Ctrl+A + Delete 清旧值再输入 text（做的是「把字打进去」，不保证改到控件真值）；会真动鼠标键盘（danger）',
    params: [
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'text', type: 'STRING', default: '', multiline: true },
    ],
    danger: true,
    outputs: ['OK'],
  },
  {
    action: 'auto.os_screenshot',
    label: '屏幕截图',
    family: '桌面',
    description: '截整个虚拟桌面或 which 指定的那个窗口，落 PNG 并返回实际路径；path 留空由驱动落到它自己的隐私临时目录（窗口最小化时尺寸为零会报错）。顺带把屏幕读数一并送出（SCREEN：分辨率 / 虚拟桌面范围 / 光标）—— 桌面坐标以它为准，所以这两件事同住一颗节点，不必再单独摆一颗零参数的读数件',
    params: [
      { name: 'path', type: 'STRING', default: '' },
      { name: 'which', type: 'STRING', default: '' },
    ],
    outputs: ['PATH', 'SCREEN', 'OK'],
  },
  {
    action: 'auto.os_secondary_action',
    label: '次级动作',
    family: '桌面',
    description: '主点击之外的那一半能力面：右键菜单 / 双击 / 中键 / 上滚 / 下滚 / 移动光标 / 读控件树，按 action 选一种，其余参数按需给；会真动鼠标键盘（danger）',
    params: [
      { name: 'action', type: 'COMBO', options: ['right_click', 'double_click', 'middle_click', 'scroll_up', 'scroll_down', 'move_mouse', 'read_elements'], default: 'right_click' },
      { name: 'x', type: 'STRING', default: '0' },
      { name: 'y', type: 'STRING', default: '0' },
      { name: 'amount', type: 'STRING', default: '3' },
      { name: 'which', type: 'STRING', default: '' },
      { name: 'max', type: 'STRING', default: '80' },
    ],
    danger: true,
    outputs: ['RESULT', 'OK'],
  },
  {
    action: 'auto.os_run_steps',
    label: '桌面步骤串',
    family: '桌面',
    description: '把多个桌面动作按顺序一次跑完（steps 是 [{"op":"click","args":{"x":100,"y":200}}] 这样的 JSON 数组，op 名同本族动作后缀）；某一步失败就停下并说明停在第几步，不假装全做完（danger）',
    params: [{ name: 'steps', type: 'STRING', default: '[{"op":"screen","args":{}}]', multiline: true }],
    danger: true,
    outputs: ['RESULT', 'OK'],
  },
];

/**
 * 「出错怎么办」这一格统一补给每一件自动化动作（2026-10-10 #15 收假成功洞）。
 *
 * 原来的形状：动作在后端返回 ok:false（会话没了、选择器没找到、站点挡了…）时，执行器只 warn 一句、
 * 把 error: … 塞进次出口，**节点仍算执行成功** ⇒ 整图绿、CSV 空。这与「0 行被整图当成成功」
 * （docs §20/§47）是同一个洞，只是换了个位置。
 *
 * 为什么做成一格可调参数、而不是在执行器里一律抛错：
 *  - 一律抛错会把「故意容忍失败」的接法（比如重试壳外面那颗预等待门控）一起判红，那是替别人决定语义；
 *  - 影刀那类工具本来就是每颗节点选「出错停止 / 出错继续」，用户可调整性要的正是这一格。
 * 缺省 fail（出错就算这颗节点失败）—— 沉默的绿不该是缺省。
 * 每个动作发自己那份对象而不是共用引用：这张表被契约、面板、执行器三方共读，
 * 谁顺手改一下参数就会把 68 颗一起改了。
 */
export const ON_ERROR_PARAM = {
  name: 'on_error',
  type: 'COMBO',
  options: ['fail', 'ignore', 'continue'],
  default: 'fail',
  help: '这一颗出错时算不算失败：fail = 标红并计入整图错误（缺省）；ignore = 只留日志、整图继续；continue = 继续但把失败写进运行记录的「按 on_error=continue 继续」清单（收尾动作专用，不静默）',
};
for (const a of AUTOMATION_ACTIONS) {
  if (!Array.isArray(a.params)) a.params = [];
  if (!a.params.some((q) => q.name === ON_ERROR_PARAM.name)) a.params.push({ ...ON_ERROR_PARAM });
}

/** 动作白名单（护栏前置：未登记的动作一律拒绝执行） */
export const AUTOMATION_ACTION_IDS = AUTOMATION_ACTIONS.map((a) => a.action);

/**
 * 由动作条目生成节点契约 —— **只是脚手架生成口**，不是运行期定义源。
 * 首个参数为必填 widget，其余为选填；所有动作追加 dry_run 开关（默认 true）。
 * 运行期定义来自各节点包自己的 `nodes/auto-<name>/node.json` (落盘那份即由本函数产出)，
 * 漂移由 `npm run diff:node` 对账守 (旧树时代的 automation-actions.test.ts 未随迁)。
 * ⚠️ 不要在这里再挂一张「动作 → def」聚合表：那等于宿主重新持有节点定义，
 *    曾经的 AUTOMATION_NODE_DEFS 就是这么一份零消费者的死表，已删 (2026-09-24)。
 */
export function buildNodeDef(action: any) {
  const required: Record<string, unknown> = {};
  const optional: Record<string, unknown> = {};
  const inputTypes: Record<string, string> = {};

  action.params.forEach((p: any, idx: number) => {
    const bucket = idx === 0 ? required : optional;
    if (p.type === 'COMBO') {
      bucket[p.name] = [p.options, { default: p.default }];
    } else {
      bucket[p.name] = ['STRING', Object.assign({ default: p.default }, p.multiline ? { multiline: true } : {})];
    }
    inputTypes[p.name] = 'STRING';
  });

  // dry_run 铁律（ai-shadowbot F003 AC3）：默认演练模式，显式置 false 才真实执行
  optional.dry_run = [['true', 'false'], { default: 'true' }];
  inputTypes.dry_run = 'STRING';

  const outputs: string[] = action.outputs && action.outputs.length ? action.outputs : ['OK'];
  const outputTypes: Record<string, string> = {};
  // spec §0 注③：结构化输出（LIST/RESULT/MATCHES/FILES 等）端口类型为 JSON，其余 STRING
  outputs.forEach((n: string) => {
    outputTypes[n] = n === 'LIST' || n === 'RESULT' || n === 'MATCHES' || n === 'FILES' ? 'JSON' : 'STRING';
  });

  // 端口 zone 契约 v1: 输入贴顶 / 输出贴底
  const zones: Record<string, string> = {};
  for (const n of Object.keys(inputTypes)) zones[n] = 'top';
  for (const n of outputs) zones[n] = 'bottom';

  return {
    name: action.action,
    display_name: action.label,
    category: AUTOMATION_CATEGORY,
    description: action.description,
    color: AUTOMATION_COLOR,
    danger: action.danger ? true : false,
    input: { required, optional },
    output: outputs.map((n) => outputTypes[n]),
    output_name: outputs,
    input_order: { required: Object.keys(required), optional: Object.keys(optional) },
    input_port_types: inputTypes,
    output_port_types: outputTypes,
    zones,
    // nodes-53: 执行在**前端** (automation-executors.ts 注册到 execution-engine,
    // 真实执行 POST /api/automation/execute 走 Node 后端) → 后端 EXECUTOR_MAP 不装配执行器。
    executor_scope: 'frontend',
  };
}
