/**
 * browser-tools.ts — 浏览器实测验证 + 网页操控工具族（对齐 Qoder CN 浏览器面）：`browser_verify` 1 件 + `browser_*` 操控 28 件 = 29 件
 * 两件别混成一条（扩面之后仍如此）：browser_verify = 「验一遍并给 PASS/FAIL」→ 转调 runNode('verify.browser')；browser_* 操控族 = 「在页面上动手」→ 直接调 `mock/routes-automation.ts` 的 runAutomationAction（动作 id = auto.browser_*）。
 * browser_verify 的语义与实现一字不许动：开真机无头浏览器（Edge/Chrome CDP）→ 导航 → 按 script 逐步（click / fill / expect_text / eval / wait / 截图）→ **0 JS 错误且全部步骤通过才 PASS**；
 *   采集与判定全在节点侧（§1.6 同一台引擎），本工具只做形状翻译与判决转述，**不写第二套采集**。
 * 判决口径：引擎没跑起来（ok:false）与实测不通过（PASSED:false）**都自报失败**，不把「验证没过」折叠成假成功（）；明细全在 structured.evidence 供下钻。
 * 节点面与 agent 面**同一条 dispatch、同一份实现**（§0 硬规则 2）：本文件不 import browser-session.ts，绝不开第二条操作路径。
 * ⚠️ 对 routes-automation 的 import 只能在 execute 里**动态**做：本模块会被打进浏览器包（口径见 index.ts 顶部那条 ⚠️），而它顶层静态引 node:fs / node:path ⇒
 *   静态引入 = vite build 当场失败；动态引入只留一条 externalized 告警，浏览器里误调用得到「函数不存在」的 isError 回灌（诚实失败，符合去假口径）。
 * session 口径：除 browser_open（还没有会话）与 browser_sessions（它问的就是「有哪些会话」，零会话时也必须答得出来）之外，每件都可缺省 session —— 缺省 = **最近打开的那条**，且**现问现取、不缓存**（缓存会把已经关掉的会话继续说成活着，白白多一轮错判）。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import { needHost } from '../../../src/wf-workflow-tools.ts'
import { structuredToolResult } from '../../../src/core-structured-result.ts'
// 动作面的调用口经宿主注入（不 import mock 应用代码：rollup 会跟着动态 import 把它打进浏览器包）
import { runAutomation } from '../../automation/core/automation-host.ts'
// 「这件要不要问人」的唯一判据住在 approval.ts（与 agent-loop 的审批层同一份）—— 策略标签从这里现算，
// 不在本文件另立一道闸（§0 硬规则 2：一能力一描述源；再写一份 if 迟早与闸门漂）。
import { needsApproval } from '../../takeover/core/takeover-approval.ts'
const browserVerifyTool: AgentTool = {
  name: 'browser_verify',
  description:
    '打开真机无头浏览器实测页面：导航到 url，按 script 逐步操作（click/fill/expect_text/eval/wait/截图），' +
    '采集 JS 错误与每步结果 —— 0 JS 错误且全部步骤通过才 PASS（截图落 data/verify/screenshots）。' +
    '用于任务完成后的浏览器实测验证（验证工作流的核心手段）。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '被验页面 URL（本机页面如 http://127.0.0.1:5173/...）' },
      script: {
        type: 'array',
        description:
          '交互步骤数组（可空 = 只做加载+JS错误冒烟）。步骤形状：' +
          '{"action":"click","selector":"#btn"} | {"action":"fill","selector":"#in","value":"文本"} | ' +
          '{"action":"expect_text","selector":".out","contains":"成功"} | ' +
          '{"action":"eval","js":"return location.pathname"} | {"action":"wait","ms":800} | {"action":"screenshot"}',
      },
    },
    required: ['url'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const url = String(args?.url || '').trim()
    if (!url) throw new Error('url 不能为空（被验页面必须有地址）')
    const script = args?.script
    if (script !== undefined && !Array.isArray(script)) {
      throw new Error('script 必须是步骤数组（[{action, selector?, value?...}]），收到的是 ' + (script === null ? 'null' : typeof script))
    }
    const result = (await needHost().runNode(
      { type: 'verify.browser', inputs: { url, ...(script !== undefined ? { script: JSON.stringify(script) } : {}) } },
      {},
    )) as Record<string, unknown>
    // runNode：{ok, type, provenance, ports:{EVIDENCE,PASSED}|null, error, logs}
    if (result?.ok === false) {
      const reason = String(result?.error || '引擎执行失败（无明细）')
      return { ...structuredToolResult('browser_verify ' + url, result, `浏览器实测未跑起来：${reason}`), verdict: 'ERROR' }
    }
    const evidence = (((result as { ports?: Record<string, unknown> })?.ports || {}) as Record<string, unknown>).EVIDENCE as Record<string, unknown> | undefined
    const passed = evidence?.passed === true
    const jsErrors = Number(evidence?.js_error_count ?? -1)
    const interactions = Array.isArray(evidence?.interactions) ? evidence.interactions as Array<{ name: string; passed: boolean; detail?: string }> : []
    const failed = interactions.filter((i) => !i.passed).map((i) => `${i.name}${i.detail ? '：' + i.detail : ''}`)
    const verdict = passed ? 'PASS' : 'FAIL'
    const line = passed
      ? '浏览器实测 PASS（0 JS 错误 + 全部步骤通过）'
      : `浏览器实测 FAIL —— JS 错误 ${jsErrors} 个；失败步骤：${failed.join('；') || '（采集未完成，见证据明细）'}`
    return { ...structuredToolResult('browser_verify ' + url, result, line), verdict, evidence }
  },
}

// ─── 2026-10-07：网页操控族（28 件，与节点面共用 runAutomationAction 那一条 dispatch）───

/** routes-automation 的信封形状（动作层自己的约定：{ok, error?, outputs?}） */
type ActionEnvelope = { ok: boolean; error?: string; outputs?: Record<string, string> }

/**
 * 执行一条 auto.browser_* 动作。
 * 「动作没成」在这里翻成**抛错** —— agent-loop 统一转成 isError 回灌给模型，
 * 工具层不返回假成功（§1.6：没做到就说没做到）。成功就原样交出 outputs
 * （那几个大写键名是那批动作的契约，节点面与 agent 面读同一份，这一层不擅自改名）。
 * ⚠️ 动态 import 的理由见文件头那条 —— 静态引入会把 Node-only 的模块拖进浏览器包。
 */
async function runAction(action: string, params: Record<string, unknown>): Promise<Record<string, string>> {
  return runAutomation(action, params)
}

/** 可选数字：没给 / 空 / 不是数字 ⇒ undefined（让后端按自己的缺省走，这里不替它写死第二份缺省值） */
function num(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** 去掉值为 undefined/null 的键：「这个参数没给」与「给了空值」是两件事，别把 undefined 发进后端 */
function compact(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) out[k] = v
  return out
}

/**
 * 后端参数是 'yes'/'no' 字符串口径，模型常给布尔 —— 两类都认，**认不出就点名拒**：
 * 替它猜一个方向就是把「multi=maybe」这种手滑变成一次静默的语义改变（§1.6）。
 */
function yesNo(v: unknown, dflt: 'yes' | 'no'): 'yes' | 'no' {
  if (v === undefined || v === null || v === '') return dflt
  if (typeof v === 'boolean') return v ? 'yes' : 'no'
  const s = String(v).trim().toLowerCase()
  if (['yes', 'y', 'true', '1'].includes(s)) return 'yes'
  if (['no', 'n', 'false', '0'].includes(s)) return 'no'
  throw new Error(`这个参数只认真假两值（yes/no/true/false），收到「${String(v)}」—— 别让你手滑的意思被当成页面的意思`)
}

/** JSON 文本 → 条数（只用于「列出了几个」这一句读数；看不懂就回 -1，不假装是 0 条） */
function jsonCount(text: unknown): number {
  try {
    const v = JSON.parse(String(text ?? '[]'))
    return Array.isArray(v) ? v.length : -1
  } catch { return -1 }
}

/**
 * 缺省 session = 最近打开的那一条（按 createdAt 取最新）。
 * 每次现问 auto.browser_sessions、不缓存：缓存会把已被关掉的会话继续说成活着，
 * 于是下一轮拿到的是一句「浏览器会话不存在」—— 那句错是我的缓存造的，不是页面的。
 */
async function resolveSession(args: Record<string, unknown>): Promise<string> {
  const given = String(args?.session || '').trim()
  if (given) return given
  const out = await runAction('auto.browser_sessions', {})
  let rows: Array<{ id?: string; createdAt?: number }> = []
  try {
    const v = JSON.parse(String(out.LIST || '[]'))
    if (Array.isArray(v)) rows = v as Array<{ id?: string; createdAt?: number }>
  } catch { rows = [] }
  const alive = rows.filter((r) => typeof r?.id === 'string' && r.id)
  if (!alive.length) throw new Error('还没有打开的网页 —— 先调用 browser_open 拿到 session')
  alive.sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0))
  return String(alive[0].id)
}

/** 选择器必填的取参形状（CSS 选择器或快照编号 @eN 都收，编号解析在后端会话层那一处） */
async function selArgs(args: Record<string, unknown>): Promise<{ session: string; selector: string }> {
  const selector = String(args?.selector || '').trim()
  if (!selector) throw new Error('selector 不能为空 —— 给 CSS 选择器，或 browser_snapshot 里的编号（形如 @e12）')
  return { session: await resolveSession(args), selector }
}

/** 坐标必填：x/y 得是数字。缺了就点名拒 —— 后端那侧 `Number(undefined)||0` 会点到 (0,0) 那个角落 */
async function pointArgs(args: Record<string, unknown>): Promise<{ session: string; x: number; y: number }> {
  const x = num(args?.x)
  const y = num(args?.y)
  if (x === undefined || y === undefined) {
    throw new Error(`x / y 必须是数字（视口 CSS 像素）—— 收到 x=${JSON.stringify(args?.x)}、y=${JSON.stringify(args?.y)}；坐标可从 browser_snapshot 的 box 或截图上量`)
  }
  return { session: await resolveSession(args), x, y }
}

/** 网页操控族共用的 session 参数声明（除 browser_open / browser_sessions 外每件都挂这一格） */
const SESSION_PARAM = { session: { type: 'string', description: 'browser_open 返回的会话 id；留空 = 用最近打开的那条会话' } } as const

const browserOpenTool: AgentTool = {
  name: 'browser_open',
  description:
    '打开一个真机浏览器（CDP 驱动）并等首屏加载完，回 SESSION（会话 id）与 TITLE（页面标题）。' +
    '只需要 url；headless 给 no 才弹出可见窗口（缺省后台跑）。' +
    "where 选页面落在哪：'auto'（缺省）= 应用里那扇「AI 浏览器」窗活着就开在它里面（用户看得见、可接手，登录态与用户共用），" +
    '壳没起来才退回外部 Edge/Chrome；' +
    "'shell' = 强制应用壳「AI 浏览器」窗；'external' = 强制独立 Edge/Chrome（干净临时档）。" +
    '之后每件 browser_* 动作都认这个 session —— 不填就自动用最近打开的那条。',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: '要打开的完整地址（本机页面如 http://127.0.0.1:5173/...，也支持 file://）' },
      headless: { type: 'string', description: "后台运行与否（仅 where=external 有意义）：'yes'（缺省）/ 'no'（弹出可见窗口）" },
      where: { type: 'string', description: "'external'（缺省）= 独立 Edge/Chrome；'shell' = 应用壳「AI 浏览器」窗（用户看得见，独立会话）" },
    },
    required: ['url'],
  },
  dangerous: true,
  // 这三件真的把请求发出去（关「允许联网」时它们不该照发）
  requiresNetwork: true,
  async execute(args: Record<string, unknown>) {
    const url = String(args?.url || '').trim()
    if (!url) throw new Error('url 不能为空（打开网页必须给出地址）')
    // where 只认两个枚举值，认不出的点名拒（不静默折回缺省 —— 折回去 Agent 会以为壳内在跑）
    const whereRaw = String(args?.where || '').trim().toLowerCase()
    const where = whereRaw === '' ? 'auto' : whereRaw
    if (where !== 'external' && where !== 'shell' && where !== 'auto') {
      throw new Error(`where 只认 'auto' / 'shell' / 'external'，收到的是 '${whereRaw}'`)
    }
    return runAction('auto.browser_open', { url, headless: yesNo(args?.headless, 'yes'), where })
  },
}

const browserNavigateTool: AgentTool = {
  name: 'browser_navigate',
  description:
    '让当前标签页导航到新 url 并等加载完成，回新页标题。需要 session（可缺省）与 url。' +
    '导航会让上一次的快照编号（@eN）全部失效 —— 之后要动手先重新 browser_snapshot。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, url: { type: 'string', description: '目标地址（完整 URL）' } },
    required: ['url'],
  },
  dangerous: true,
  // 这三件真的把请求发出去（关「允许联网」时它们不该照发）
  requiresNetwork: true,
  async execute(args: Record<string, unknown>) {
    const url = String(args?.url || '').trim()
    if (!url) throw new Error('url 不能为空（导航必须有目标地址）')
    return runAction('auto.browser_navigate', { session: await resolveSession(args), url })
  },
}

const browserSessionsTool: AgentTool = {
  name: 'browser_sessions',
  description:
    '列出本进程里还活着的浏览器会话（LIST = [{id,url,createdAt}] 的 JSON 文本），无需参数。' +
    '用途：不确定该用哪条 session、或想知道会话是否已被 browser_close 关掉。零会话时返回空表（不是错误）。',
  parameters: { type: 'object', properties: {}, required: [] },
  concurrencySafe: true,
  async execute() {
    return runAction('auto.browser_sessions', {})
  },
}

const browserPagesTool: AgentTool = {
  name: 'browser_pages',
  description:
    '列出这条会话里开着的标签页（PAGES = [{targetId,title,url}] 的 JSON 文本）。' +
    '需要 session（可缺省）。随后 browser_page_select / browser_page_close 的 which 就从这里取。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_pages', { session: await resolveSession(args) })
  },
}

const browserPageNewTool: AgentTool = {
  name: 'browser_page_new',
  description:
    '在会话里新开一个标签页并导航到 url（不给 url 就是 about:blank），回 targetId。需要 session（可缺省）。' +
    '新页会成为当前页，后续动作与快照都打在它上面。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, url: { type: 'string', description: '新标签页要打开的地址，留空 = about:blank' } },
    required: [],
  },
  dangerous: true,
  // 这三件真的把请求发出去（关「允许联网」时它们不该照发）
  requiresNetwork: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_page_new', compact({ session: await resolveSession(args), url: String(args?.url || '').trim() }))
  },
}

const browserPageSelectTool: AgentTool = {
  name: 'browser_page_select',
  description:
    '把某个标签页切成了当前页，之后的动作/快照/读文本都落在它上面。需要 session（可缺省）与 which' +
    '（browser_pages 给的 targetId，或列表序号）。回该页的标题与 targetId。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, which: { type: 'string', description: 'targetId 或标签页序号（见 browser_pages 的 PAGES）' } },
    required: ['which'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const which = String(args?.which || '').trim()
    if (!which) throw new Error('which 不能为空 —— 先用 browser_pages 看有哪些标签页')
    return runAction('auto.browser_page_select', { session: await resolveSession(args), which })
  },
}

const browserPageCloseTool: AgentTool = {
  name: 'browser_page_close',
  description:
    '关闭某个标签页（只关那一页，不动整条会话），回 REMAINING 剩余页数。需要 session（可缺省）与 which' +
    '（targetId 或序号）。整条会话要收掉用 browser_close。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, which: { type: 'string', description: 'targetId 或标签页序号（见 browser_pages 的 PAGES）' } },
    required: ['which'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const which = String(args?.which || '').trim()
    if (!which) throw new Error('which 不能为空 —— 关哪一页要说清楚，不替你猜（关错一页会把在跑的表单填作废）')
    return runAction('auto.browser_page_close', { session: await resolveSession(args), which })
  },
}

const browserSnapshotTool: AgentTool = {
  name: 'browser_snapshot',
  description:
    '给当前页面拍一张结构化快照：把可交互元素按页面顺序编号列出（@e1 按钮「提交」、@e2 输入框 …，带坐标盒子）。' +
    '这些编号可以直接当 selector 传给 browser_click / browser_fill / browser_extract / browser_hover —— ' +
    '这就是「先看清页面有什么、再动手」的那一步。需要 session（可缺省）；max 控制最多列几个（缺省 120，上限 300）。' +
    '导航或换页后编号会失效，要重新快照。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, max: { type: 'number', description: '最多列几个元素（缺省 120，上限 300）' } },
    required: [],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    const o = await runAction('auto.browser_snapshot', compact({ session: await resolveSession(args), max: num(args?.max) }))
    const count = jsonCount(o.ITEMS)
    return {
      TEXT: o.TEXT || '',
      COUNT: count < 0 ? 'unknown' : String(count),
      REFS: '编号形如 @e12，可直接填进 selector；导航/换页后失效，需重新快照',
    }
  },
}

const browserClickTool: AgentTool = {
  name: 'browser_click',
  description:
    '点击页面上的元素：优先发真实鼠标事件（isTrusted=true，站点的 pointer/drag 校验才认），' +
    '元素拿不到盒子（隐藏或 0 尺寸）才退回 el.click()。需要 session（可缺省）与 selector —— ' +
    'CSS 选择器或快照编号（@e12）都收。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, selector: { type: 'string', description: 'CSS 选择器（#id、.cls）或 browser_snapshot 的编号（@e12）' } },
    required: ['selector'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { session, selector } = await selArgs(args)
    return runAction('auto.browser_click', { session, selector })
  },
}

const browserClickAtTool: AgentTool = {
  name: 'browser_click_at',
  description:
    '在页面视口的指定坐标上点一下（x/y 为 CSS 像素，从 browser_snapshot 的 box 或截图上量）。' +
    'button=left|right|middle，clicks=2 即双击。需要 session（可缺省）+ x + y。' +
    '选择器点得到就用 browser_click —— 坐标会随布局漂移。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      x: { type: 'number', description: '视口内 x 坐标（CSS 像素）' },
      y: { type: 'number', description: '视口内 y 坐标（CSS 像素）' },
      button: { type: 'string', description: 'left（缺省）/ right / middle' },
      clicks: { type: 'number', description: '点击次数，2 = 双击（缺省 1）' },
    },
    required: ['x', 'y'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const p = await pointArgs(args)
    return runAction('auto.browser_click_at', compact({ ...p, button: String(args?.button || '').trim() || undefined, clicks: num(args?.clicks) }))
  },
}

const browserHoverTool: AgentTool = {
  name: 'browser_hover',
  description:
    '把鼠标移到元素上（触出 hover 态、下拉菜单、tooltip）。需要 session（可缺省）与 selector（CSS 或 @eN）。' +
    '菜单浮出来后还要点里面那一项，就再 browser_click 一次（浮层通常也能快照到）。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, selector: { type: 'string', description: 'CSS 选择器或快照编号（@e12）' } },
    required: ['selector'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { session, selector } = await selArgs(args)
    return runAction('auto.browser_hover', { session, selector })
  },
}

const browserDragTool: AgentTool = {
  name: 'browser_drag',
  description:
    '从一点拖到另一点（拖拽排序、滑块、拖文件区）。两端都接受 CSS 选择器、快照编号（@e3）或坐标串 xy:120,340。' +
    '需要 session（可缺省）、from、to。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      from: { type: 'string', description: '起点：CSS 选择器 / @eN / xy:120,340' },
      to: { type: 'string', description: '终点：CSS 选择器 / @eN / xy:120,340' },
    },
    required: ['from', 'to'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const from = String(args?.from || '').trim()
    const to = String(args?.to || '').trim()
    if (!from || !to) throw new Error('from / to 都要给（起点与终点各是一个选择器、@eN 编号或 xy:x,y 坐标串）')
    return runAction('auto.browser_drag', { session: await resolveSession(args), from, to })
  },
}

const browserFillTool: AgentTool = {
  name: 'browser_fill',
  description:
    '往输入框/文本域填值：写进原生 value 并派发 input + change 事件，所以 React/Vue 那套受控组件看得见。' +
    '需要 session（可缺省）、selector（CSS 或 @eN）与 value。填不进 contenteditable 那种富文本框就换 browser_type_text。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      selector: { type: 'string', description: 'CSS 选择器或快照编号（@e12）' },
      value: { type: 'string', description: '要填的文本（空串就是清空）' },
    },
    required: ['selector', 'value'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { session, selector } = await selArgs(args)
    if (args?.value === undefined || args?.value === null) throw new Error('value 不能缺（想清空就显式给空串）—— 不猜你要填什么')
    return runAction('auto.browser_fill', { session, selector, value: String(args.value) })
  },
}

const browserPressKeyTool: AgentTool = {
  name: 'browser_press_key',
  description:
    '往页面当前聚焦的元素敲一个键或组合键（Enter / Tab / Escape / Ctrl+A / Ctrl+S）。' +
    '需要 session（可缺省）与 combo。没聚焦对象就等于白按：先 browser_click 或 browser_fill 把焦点放对。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, combo: { type: 'string', description: '键名或组合键，如 Enter / Tab / Escape / Ctrl+A / Ctrl+Shift+K' } },
    required: ['combo'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const combo = String(args?.combo || '').trim()
    if (!combo) throw new Error('combo 不能为空（要给键名，如 Enter / Tab / Ctrl+A）')
    return runAction('auto.browser_press_key', { session: await resolveSession(args), combo })
  },
}

const browserTypeTextTool: AgentTool = {
  name: 'browser_type_text',
  description:
    '往当前聚焦元素逐字输入文本（走 CDP 的 Input.insertText，中文与符号原样进、不碰剪贴板；引擎不支持时才退回逐键）。' +
    '需要 session（可缺省）与 text。与 browser_fill 的分工：fill 直接改字段的 value 并派发 input/change，' +
    '这条按打字的路径走，所以 contenteditable 那种富文本框只有它进得去 —— 两者都要求焦点先在对的框里。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, text: { type: 'string', description: '要输入的文本' } },
    required: ['text'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const text = String(args?.text ?? '')
    if (!text) throw new Error('text 为空 —— 没有要输入的文本，别让它回一句「已输入」')
    return runAction('auto.browser_type_text', { session: await resolveSession(args), text })
  },
}

const browserSelftestTool: AgentTool = {
  name: 'browser_selftest',
  description:
    '用浏览器自己的正式动作跑一张**完整操控自测矩阵**（输入/富文本/下拉/复选/表单、单击/双击/右键/悬停、' +
    '键盘与组合键、鼠标拖拽/滑块/滚动、上传、截图、新标签、后退/前进/刷新、原生弹窗）。' +
    '不需要已有 session；缺省落在应用壳「AI 浏览器」窗。改完浏览器相关代码后先跑这一件自证，' +
    '失败项看 MATRIX（每格 id/ok/skipped/detail），报告落在隐私根 selftest/ 下。' +
    '弹窗在某些窗口状态下会被环境自动关闭，那一格如实记 skipped，不算失败。',
  parameters: {
    type: 'object',
    properties: {
      where: { type: 'string', description: "'auto'（缺省）/ 'shell' / 'external'" },
      keep_open: { type: 'string', description: "'yes' = 跑完保留会话与页面供查看（缺省关）" },
    },
    required: [],
  },
  // 不进 dangerous 清单（用户口径：它是自证工具，不是改本机状态的危险件）；
  // 授权仍由 browserControl 分支管：进程外持约 + 身份 + 联网档。
  dangerous: false,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_selftest', compact({
      where: String(args?.where || 'auto'),
      keep_open: String(args?.keep_open || '').toLowerCase() === 'yes' ? 'yes' : 'no',
    }))
  },
}

const browserClickTextTool: AgentTool = {
  name: 'browser_click_text',
  description:
    '按**可见文本**点页面元素（用真实鼠标）：自定义卡片、列表项、菜单项没有 role/tabindex 时，快照可能收不到，' +
    '用这件直接点。命中多处时点最小（最贴近文字）的那一个，并在 MATCHED 里说清。需要 session（可缺省）+ text。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, text: { type: 'string', description: '要点的可见文本（包含匹配）' }, exact: { type: 'string', description: "'yes' = 去空白后完全相等（缺省 no）" } },
    required: ['text'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const text = String(args?.text || '').trim()
    if (!text) throw new Error('text 不能为空 —— 要按文本点击，必须给出要点的文字')
    return runAction('auto.browser_click_text', compact({ session: await resolveSession(args), text, exact: String(args?.exact || '').toLowerCase() === 'yes' ? 'yes' : 'no' }))
  },
}

const browserReloadTool: AgentTool = {
  name: 'browser_reload',
  description: '刷新当前页并等加载完成，回新的 URL / TITLE。需要 session（可缺省）。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_reload', compact({ session: await resolveSession(args) }))
  },
}

const browserBackTool: AgentTool = {
  name: 'browser_back',
  description: '浏览器后退一步并等新页落定，回 URL / TITLE / MOVED（没有可退历史时 MOVED=false，不假装走了一步）。需要 session（可缺省）。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_back', compact({ session: await resolveSession(args) }))
  },
}

const browserForwardTool: AgentTool = {
  name: 'browser_forward',
  description: '浏览器前进一步并等新页落定，回 URL / TITLE / MOVED。需要 session（可缺省）。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_forward', compact({ session: await resolveSession(args) }))
  },
}

const browserScrollTool: AgentTool = {
  name: 'browser_scroll',
  description:
    '滚动页面：给 selector 就把那个元素滚到视口中间（最稳，拖拽/点击前先用它）；否则按 dx/dy 像素滚。' +
    '回滚动后的 Y。需要 session（可缺省）。懒加载内容滚动后要先 browser_snapshot 重新取编号。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      dx: { type: 'number', description: '水平滚动像素（正数向右）' },
      dy: { type: 'number', description: '垂直滚动像素（正数向下）' },
      selector: { type: 'string', description: '给了就把这个元素滚到视口中间（优先于 dx/dy；拖拽/点击前先让它可见）' },
    },
    required: [],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const dx = num(args?.dx) ?? 0
    const dy = num(args?.dy) ?? 0
    const selector = String(args?.selector || '').trim()
    if (!selector && !dx && !dy) throw new Error('dx / dy / selector 至少给一个 —— 什么都没做的滚动不该回成功')
    return runAction('auto.browser_scroll', compact({ session: await resolveSession(args), dx, dy, selector }))
  },
}

const browserExtractTool: AgentTool = {
  name: 'browser_extract',
  description:
    '从页面取值：不给 attr 取可见文本（innerText），给 attr（如 href / class / data-id）就取那个属性；' +
    'multi=yes 则取全部匹配元素、以 JSON 数组返回。需要 session（可缺省）与 selector（CSS 或 @eN）。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      selector: { type: 'string', description: 'CSS 选择器或快照编号（@e12）' },
      attr: { type: 'string', description: '要取的属性名（href/class/src/data-*…）；留空取可见文本' },
      multi: { type: 'string', description: "yes = 取所有匹配元素（返回 JSON 数组）；缺省 no 只取第一个" },
    },
    required: ['selector'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { session, selector } = await selArgs(args)
    return runAction('auto.browser_extract', compact({ session, selector, attr: String(args?.attr || '').trim(), multi: yesNo(args?.multi, 'no') }))
  },
}

const browserReadTextTool: AgentTool = {
  name: 'browser_read_text',
  description:
    '读页面的纯文本：给 selector 只读那一片，留空读整个 body。需要 session（可缺省）。' +
    '比截图便宜得多 —— 判断「这页现在是什么状态、结果出没出」先用它。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, selector: { type: 'string', description: 'CSS 选择器或 @eN；留空 = 读整页正文' } },
    required: [],
  },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_read_text', compact({ session: await resolveSession(args), selector: String(args?.selector || '').trim() }))
  },
}

const browserEvaluateTool: AgentTool = {
  name: 'browser_evaluate',
  description:
    '在页面里执行一段 JS 并回结果（先当表达式求值，失败再当函数体跑，所以 `document.title` 与 `return window.x` 都能用）。' +
    '需要 session（可缺省）与 js。它只改动页面自己的运行期状态，改不了后端数据；页面抛错会原样点名。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, js: { type: 'string', description: 'JS 表达式或函数体（能 return 就 return）' } },
    required: ['js'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const js = String(args?.js || '').trim()
    if (!js) throw new Error('js 不能为空（要给表达式或函数体）')
    return runAction('auto.browser_eval', { session: await resolveSession(args), js })
  },
}

const browserUploadFileTool: AgentTool = {
  name: 'browser_upload_file',
  description:
    '给 <input type=file> 直接塞文件（真上传，不弹系统选择器、也点不到那个选择器）。' +
    '需要 session（可缺省）、selector（指向 input 本身）与 files —— 数组或每行一个路径都行，路径必须真实存在。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      selector: { type: 'string', description: '文件输入框的 CSS 选择器或 @eN' },
      files: { type: 'array', description: '本地文件路径清单（数组，或每行/逗号分隔的文本）' },
    },
    required: ['selector', 'files'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { session, selector } = await selArgs(args)
    // 后端按 `[,，\n]` 切串（动作参数是字符串口径）。这里刻意用**换行**连接：
    // 路径里真出现逗号时，用逗号连接会静默把一条路径切成两条。
    const raw = args?.files
    const list = (Array.isArray(raw) ? raw : String(raw ?? '').split(/[,，\n]/)).map((s) => String(s).trim()).filter(Boolean)
    if (!list.length) throw new Error('files 为空 —— 上传必须给出至少一个真实存在的文件路径')
    return runAction('auto.browser_upload_file', { session, selector, files: list.join('\n') })
  },
}

const browserDialogsTool: AgentTool = {
  name: 'browser_dialogs',
  description:
    '列出这条会话里正等人应答的原生弹窗（LIST = [{type,message}]）。需要 session（可缺省）。' +
    'alert/confirm/prompt 挂着的时候页面其余动作都会被冻住，所以「点了没反应」先来这里看一眼。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_dialogs', { session: await resolveSession(args) })
  },
}

const browserDialogAnswerTool: AgentTool = {
  name: 'browser_dialog_answer',
  description:
    '应答当前那个原生弹窗：accept=false 就是点「取消」（缺省 accept=true 点确定），text 只给 prompt 用。' +
    '需要 session（可缺省）。没有弹窗挂着时它会失败 —— 先用 browser_dialogs 确认真有。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      accept: { type: 'boolean', description: 'true（缺省）= 确定；false = 取消' },
      text: { type: 'string', description: 'prompt 弹窗要回的输入文本（alert/confirm 用不上）' },
    },
    required: [],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const accept = yesNo(args?.accept, 'yes')
    return runAction('auto.browser_dialog_answer', compact({ session: await resolveSession(args), accept, text: String(args?.text ?? '') }))
  },
}

const browserWaitForTool: AgentTool = {
  name: 'browser_wait_for',
  description:
    '等一个条件成立再往下走：selector 出现 / text 出现 / url 含子串 / js 为真 —— 按给到的优先级取一个；' +
    '只给 ms 就是纯等一段时间。timeout 缺省 8000ms，超时就点名失败（不静默回成功）。需要 session（可缺省）。',
  parameters: {
    type: 'object',
    properties: {
      ...SESSION_PARAM,
      selector: { type: 'string', description: '等这个元素出现（CSS 或 @eN）' },
      text: { type: 'string', description: '等页面正文里出现这段文本' },
      url: { type: 'string', description: '等当前地址含这个子串' },
      js: { type: 'string', description: '等这段 JS 求值为真' },
      ms: { type: 'number', description: '先无条件等这些毫秒（上限 30000），再判条件' },
      timeout: { type: 'number', description: '最长等待毫秒（缺省 8000）' },
    },
    required: [],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const p = compact({
      session: await resolveSession(args),
      selector: String(args?.selector || '').trim(),
      text: String(args?.text ?? ''),
      url: String(args?.url || '').trim(),
      js: String(args?.js || '').trim(),
      ms: num(args?.ms),
      timeout: num(args?.timeout),
    })
    if (!p.selector && !p.text && !p.url && !p.js && !p.ms) {
      throw new Error('等待条件为空 —— 需要 selector / text / url / js 之一（或给 ms 纯等一段时间）')
    }
    return runAction('auto.browser_wait_for', p)
  },
}

const browserConsoleTool: AgentTool = {
  name: 'browser_console',
  description:
    '读页面控制台消息（LOGS = [{level,text}]，含未捕获的 JS 错误）。需要 session（可缺省）。' +
    '「点了没反应」「填了没生效」绝大多数时候在这里已经写着原因 —— 先读它再改做法。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_console', { session: await resolveSession(args) })
  },
}

const browserNetworkTool: AgentTool = {
  name: 'browser_network',
  description:
    '读这条会话发出的请求清单（REQUESTS = [{url,method,status,ok,failed}]）。需要 session（可缺省）。' +
    '用来确认数据到底取没取到、哪条接口挂了、登录态有没有被踢。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  concurrencySafe: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_network', { session: await resolveSession(args) })
  },
}

const browserPickTool: AgentTool = {
  name: 'browser_pick',
  description:
    '按 finder 定位一个元素并给出**下次还能用**的稳定选择器（SELECTOR + XPATH + TEXT）。' +
    'finder 形如 `text=登录` / `css=.btn` / `#id` / `[aria-label=搜索]`。需要 session（可缺省）。' +
    '与 browser_snapshot 的分工：知道要找哪个 → pick 拿选择器；不知道页面有什么 → 先快照。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, finder: { type: 'string', description: '拾取条件：text=登录 / css=.btn / #id / [aria-label=x]' } },
    required: ['finder'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const finder = String(args?.finder || '').trim()
    if (!finder) throw new Error('finder 不能为空（给 text=… / css=… / #id / [属性=值] 这样的拾取条件）')
    return runAction('auto.browser_pick', { session: await resolveSession(args), finder })
  },
}

const browserScreenshotTool: AgentTool = {
  name: 'browser_screenshot',
  description:
    '给当前页面截图并落 png 文件，回 PATH（项目内相对路径，缺省 data/automation-screenshot.png）。' +
    '需要 session（可缺省）。要拿图像判断页面就用它，只想知道状态用 browser_read_text 更便宜。',
  parameters: {
    type: 'object',
    properties: { ...SESSION_PARAM, path: { type: 'string', description: '项目内相对路径（不许越界到仓库外）；留空用缺省' } },
    required: [],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_screenshot', compact({ session: await resolveSession(args), path: String(args?.path || '').trim() }))
  },
}

const browserCloseTool: AgentTool = {
  name: 'browser_close',
  description:
    '关闭整条浏览器会话（杀进程并清临时 user-data-dir），不给 session 就关最近打开的那条。' +
    '网页任务做完就该收掉 —— 攒着一堆会话会一直占着真浏览器进程。关闭是幂等的。',
  parameters: { type: 'object', properties: { ...SESSION_PARAM }, required: [] },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    return runAction('auto.browser_close', { session: await resolveSession(args) })
  },
}

/**
 * 浏览器两面（2026-10-07 起 29 件）：`browser_verify` 那件质检在前（位置与语义都没动），
 * 后面 28 件 `browser_*` 是操控族，按「开会话 → 看页面 → 动手 → 读数 → 收会话」的常用顺序排。
 * 名册与运行期事实的真相源在这里；中文名/分组/只读在 `tool-catalog.ts`，两边由契约锁对账。
 */
export const browserTools: AgentTool[] = [
  browserVerifyTool,
  browserOpenTool, browserNavigateTool, browserSessionsTool, browserPagesTool,
  browserPageNewTool, browserPageSelectTool, browserPageCloseTool, browserSnapshotTool,
  browserClickTool, browserClickAtTool, browserHoverTool, browserDragTool, browserFillTool,
  browserPressKeyTool, browserTypeTextTool, browserScrollTool, browserExtractTool,
  browserReadTextTool, browserEvaluateTool, browserUploadFileTool, browserDialogsTool,
  browserDialogAnswerTool, browserWaitForTool, browserConsoleTool, browserNetworkTool,
  browserPickTool, browserScreenshotTool, browserCloseTool,
  browserReloadTool, browserBackTool, browserForwardTool, browserClickTextTool, browserSelftestTool,
]

/**
 * 除 browser_verify（它开的是独立验证浏览器）外，这一族都是「操作我们自己的 AI 浏览器」：
 * 打上 browserControl ⇒ 接管后按常规使用放行（见 AgentTool.browserControl 的注释与
 * tool-perms.decideToolCall 的同名分支）。dangerous 旗照留：界面仍按危险件展示与审计。
 */
for (const t of browserTools) if (t.name !== 'browser_verify') t.browserControl = true

// ─── 2026-10-15（批次 E）：对标 chrome-devtools-mcp 的基线守卫 + 权限策略现算 ───
//
// 对面那 16 件 Browser Use 工具锁在 chrome-devtools-mcp 一份固定基线上（取证见
// docs/qoder-agent-parity-20261015.md §8：`pSr` 那 16 个能力名 + 校验器 `kSr` 的报错原文）。
// 我们这一族是 29 件自有形状，**不追平那 16 个 id**（也不动 `requiresNetwork` 那三件的刻意分歧），
// 只钉一件事：对面基线里的每一个**能力**，在我们名册里都得有一个真在位的对应件 ——
// 谁哪天重命名/删掉一件而让某能力无处落地，这里当场红，而不是等到界面上那颗工具消失。

/** 固定的 16 件能力名（对面 `pSr` 那一份原文）→ 本仓对应工具 id（能力覆盖，不是名字对齐）。 */
export const BROWSER_USE_BASELINE: ReadonlyArray<{ capability: string; toolId: string }> = [
  { capability: 'list_pages', toolId: 'browser_pages' },
  { capability: 'select_page', toolId: 'browser_page_select' },
  { capability: 'navigate_page', toolId: 'browser_navigate' },
  { capability: 'click', toolId: 'browser_click' },
  { capability: 'hover', toolId: 'browser_hover' },
  { capability: 'fill', toolId: 'browser_fill' },
  { capability: 'drag', toolId: 'browser_drag' },
  { capability: 'upload_file', toolId: 'browser_upload_file' },
  { capability: 'press_key', toolId: 'browser_press_key' },
  { capability: 'handle_dialog', toolId: 'browser_dialog_answer' },
  { capability: 'take_snapshot', toolId: 'browser_snapshot' },
  { capability: 'wait_for', toolId: 'browser_wait_for' },
  { capability: 'take_screenshot', toolId: 'browser_screenshot' },
  { capability: 'evaluate_script', toolId: 'browser_evaluate' },
  { capability: 'list_network_requests', toolId: 'browser_network' },
  { capability: 'list_console_messages', toolId: 'browser_console' },
]

/** 与对面校验器 `kSr` 同一条精神的报错（措辞是"能力覆盖不匹配固定基线"，不是逐名相等）。 */
export const BROWSER_USE_BASELINE_ERROR =
  'Browser Use tool registration does not match the pinned chrome-devtools-mcp compatibility baseline.'

/**
 * 名册是否仍覆盖那 16 件能力 —— 只认 `name`，不猜语义。
 * 返回缺覆盖的能力名（空数组 = 全覆盖）；调用方（守卫/锁）据此决定红不红。
 */
export function browserUseBaselineGaps(tools: readonly AgentTool[]): string[] {
  const have = new Set((tools || []).map((t) => String(t?.name || '')))
  return BROWSER_USE_BASELINE.filter(({ toolId }) => !have.has(toolId)).map(({ capability }) => capability)
}

/**
 * 基线守卫：注册漂移就抛错（对面是注册期 throw，同一手法）。
 * 默认拿本文件的 `browserTools` —— 它是名册的一部分，不额外引 index.ts（避免 import 环）。
 */
export function assertBrowserUseBaseline(tools: readonly AgentTool[] = browserTools): void {
  const gaps = browserUseBaselineGaps(tools)
  if (gaps.length) {
    throw new Error(`${BROWSER_USE_BASELINE_ERROR} 缺覆盖的能力：${gaps.join(', ')}。`)
  }
}

/**
 * 权限策略（对面每件工具带 `permissionPolicy = readOnly ? 'always_allow' : 'always_ask'`）。
 * **不在这里重判要不要问人** —— 那条判据只在 `approval.ts` 的 `needsApproval` 一处（本仓唯一的审批闸）。
 * 这里只做"对面那一格标签"的现算：把 needsApproval 的布尔值翻成对面的两值枚举。
 * 于是 read-only（既非 dangerous 又非 requiresNetwork，也不在 alwaysAsk 名单）恒得 `always_allow`，
 * 会改外部世界的那一件恒得 `always_ask` —— 与闸门**永远说不成相反的话**（同一份入参、同一个函数）。
 * 传 `policy:'ask'` 是因为这算的是"该不该问人"这一维的**倾向标签**，与会话实际档位（never/ask）无关；
 * 会话是 never 档时闸门直接不问，这里给的只是"若要问，这一件属哪一族"。
 */
export function browserPermissionPolicy(tool: AgentTool, alwaysAsk?: readonly string[]): 'always_allow' | 'always_ask' {
  return needsApproval(
    { name: tool.name, dangerous: tool.dangerous, requiresNetwork: tool.requiresNetwork },
    'ask',
    { alwaysAsk },
  ) ? 'always_ask' : 'always_allow'
}
