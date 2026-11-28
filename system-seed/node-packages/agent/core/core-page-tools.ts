/**
 * page-tools.ts — 「操作前端页面功能」的 agent 工具面（`page_command`）。缺口是实测坐实的：`createAgentTools()` 那 29 件
 * 没有一件碰得到前端页面，接管的控制器只能拿 `http_request` 自己拼 URL 与鉴权（拼错一个 query 就静默拿到空列表）。四条约束都在锁里有对应断言：
 *  ① **动作是枚举，不是 URL 透传**：让模型自填 path 就把本件退化成一件带鉴权的 http_request，§2.7 B1「不许改图」被一句话穿过去；
 *     所以是一张 ACTION 表（动作名 → 固定 method + 固定 path + 参数消毒），**表外的路径一律不可达**。
 *  ② **零新端点**：每条落点都是既有 REST（§2.7 把 /api/wq/* 冻成「只许减」，账见任务账 ）；此前零消费者的孤儿端点
 *     /api/wq/stats、/api/wq/alphas/pull/history 在这里接上读者 —— 孤儿比新端点便宜，且不减计数。
 *  ③ **执行实现住后端、schema 住这里**（与 `workflow-tools.ts` / `kb-tool.ts` 同一分工）：本件会被 `remote.ts` 打进浏览器包 ⇒ 不许顶层引 node 模块；未登记宿主 = 诚实抛错（§1.6）。
 *  ④ **返回体带结构位**（`structuredToolResult`，见 ./structured-result.ts）：本件的主要读者就是程序，只回一句人话等于逼它正则人话（/记过，本轮在 quota_read 上又复现）。
 * 宿主拿到的是一次**指向自己**的 HTTP 调用（把进程自己的基址注入 `globalThis.__ICESY_CONFIG__`）⇒ 浏览器点的与工具走的同一条实现、同一道鉴权。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
// P5：这一件是**值**（时限常量），不能只走 `import type` —— 那样类型闸一声不响、
// 跑起来才 ReferenceError（本仓 `jobMark`/`isApiKeyMask`/agent-loop 那一族同病，已有锁）。
import { BACKEND_CALL_DEADLINE_MS } from '../../tool/core/tool-registry.ts'
import { readout, structuredToolResult } from '../../../src/core-structured-result.ts'
/** 后端登记的执行宿主：`call(method, path, body?)` 打自己这台后端的既有端点 */
export interface PageCommandHost {
  call(method: string, path: string, body?: unknown): Promise<unknown> | unknown
}

let host: PageCommandHost | null = null

/** 后端注册页面动作宿主（传 null 注销，测试/降级用） */
export function registerPageCommandHost(h: PageCommandHost | null): void {
  host = h
}

function needHost(): PageCommandHost {
  if (!host) throw new Error('页面动作宿主未注册（本宿主没有后端 REST 面）')
  return host
}

/** 动作表的一项：固定落点 + 该动作允许的 query 键 */
interface PageAction {
  method: 'GET' | 'POST' | 'PUT'
  path: string
  /** 这条动作用不上的参数一律丢掉并点名（不是静默忽略 —— 静默会让调用方以为传成功了） */
  allow?: string[]
  /** 写动作：必须显式 `confirm`，见下 */
  write?: boolean
  /** 固定随请求带上的键（例：试算那一档强制 `dryRun:true` —— 不给调用方关掉它的余地） */
  fixed?: Record<string, unknown>
  /** 把 `patch` 摊平到 body 顶层（既有端点 `POST /api/stock/riskplan` 读的是顶层字段） */
  spread?: boolean
  /** 一句话说明这个动作在界面上对应哪个按钮/哪一块 */
  note: string
}

/**
 * `state_apply` 允许改的 STATE 键。**判据只有一条**：改它影响的只是「下一轮怎么打算」，
 * 不改动「已经发生了什么」。
 *  - 可改：`path`（换搜索路径）、`excluded_datasets`（解禁一族 —— 人类说了「这条路我再试一次」
 *    时控制器得有办法执行它）、`family_pass_count`、`round`/`no_pass_streak`（连败计数：
 *任务账 记过「一次回测都没跑却 +1」这类账，修好后仍可能需要人纠正一次）。
 *  - **不可改**：`submittable` 与 `total_backtests/total_passed/total_failed/total_quota_remaining` ——
 *    这些是既成事实的账（过了线的候选、真烧掉的配额）。`wq/memory` 每轮自己会累加与去重，
 *    控制器手写一份就是**替平台与替研究记录编产出**，而 STOP 判据与面板都按这份数字当真话读。
 *    后端 `POST /api/wq/state/apply` 本身是**整袋合并、不看键名**的（routes-wq-run.ts），
 *    所以这道名单只能在工具面拦 —— 拦在这里并且**点名**，比让调用方以为写成了要紧。
 * 名单与 `createEmptyWqState()` 的一致性由 `page-store-tools.test.ts` 对账（防它漂成第二份真相）。
 */
export const STATE_PATCH_KEYS = ['path', 'excluded_datasets', 'family_pass_count', 'round', 'no_pass_streak']

/** 键各自的形状判据：不合规就点名拒，不夹一个「看着像」的值替用户决定 */
const STATE_KEY_CHECKS: Record<string, (v: unknown) => string | null> = {
  path: (v) => (v === 'A' || v === 'B' || v === 'C' ? null : `path 只能是 A / B / C，收到「${String(v)}」`),
  excluded_datasets: (v) => (Array.isArray(v) && v.every((x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string')))
    ? null : 'excluded_datasets 必须是 [dataset, region] 二元组的数组（形状照 STATE 里那一份，不是字符串列表）',
  family_pass_count: (v) => (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((n) => typeof n === 'number'))
    ? null : 'family_pass_count 必须是 {dataset:region: 数字} 的映射',
  round: (v) => (Number.isInteger(v) && Number(v) >= 0 ? null : `round 必须是非负整数，收到 ${JSON.stringify(v)}`),
  no_pass_streak: (v) => (Number.isInteger(v) && Number(v) >= 0 ? null : `no_pass_streak 必须是非负整数，收到 ${JSON.stringify(v)}`),
}

/**
 * 炒股风控（`stock_risk_apply`）允许改的键。判据与 STATE 那一族同一条：只改「下一期怎么打算」，
 * 不改已经发生的事 —— 委托簿、账户、票面、回测读数一处都不在这张表里。
 * ⚠ **真下单 / 撤单（`/api/stock/mx/trade`、`/api/stock/mx/cancel`）刻意不进表**：
 *    钱的那一步只由人在界面上点（执行交易节点 → 试算/实弹二次确认）；
 *    工具面最多驱动到 `stock_rebalance_dry`（dryRun 由动作钉死，调用方关不掉）。
 */
const STOCK_RISK_KEYS = ['stopLossPct', 'takeProfitPct', 'maxPosPct', 'maxTotalPct', 'overlayOn', 'overlayMa', 'overlayCut', 'sleevePct', 'sleeveCodes']

const STOCK_RISK_CHECKS: Record<string, (v: unknown) => string | null> = {
  stopLossPct: (v) => (typeof v === 'number' && v <= 0 && v >= -0.5 ? null : `stopLossPct 要 0~-0.5 之间的数（-0.05 = 亏 5% 清仓），收到 ${JSON.stringify(v)}`),
  takeProfitPct: (v) => (typeof v === 'number' && v >= 0 && v <= 2 ? null : `takeProfitPct 要 0~2 的数，收到 ${JSON.stringify(v)}`),
  maxPosPct: (v) => (typeof v === 'number' && v > 0 && v <= 1 ? null : `maxPosPct 要 0~1 的数（单票上限），收到 ${JSON.stringify(v)}`),
  maxTotalPct: (v) => (typeof v === 'number' && v > 0 && v <= 1 ? null : `maxTotalPct 要 0~1 的数（总投入上限），收到 ${JSON.stringify(v)}`),
  overlayOn: (v) => (typeof v === 'boolean' ? null : 'overlayOn 只能是 true/false'),
  overlayMa: (v) => (Number.isInteger(v) && Number(v) >= 5 && Number(v) <= 250 ? null : `overlayMa 要 5~250 的整数，收到 ${JSON.stringify(v)}`),
  overlayCut: (v) => (typeof v === 'number' && v >= 0 && v <= 1 ? null : `overlayCut 要 0~1 的数（风险态股票那一档的仓位），收到 ${JSON.stringify(v)}`),
  sleevePct: (v) => (typeof v === 'number' && v >= 0 && v <= 0.5 ? null : `sleevePct 要 0~0.5 的数（债基常驻仓），收到 ${JSON.stringify(v)}`),
  sleeveCodes: (v) => (Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && /^\d{6}$/.test(s)) ? null : 'sleeveCodes 必须是六位代码的数组（如 ["511010","511260"]）'),
}

/** 风控补丁消毒：名单外点名拒、形状不对点名拒、空补丁拒（不给「什么都没改但 ok:true」） */
function sanitizeStockRiskPatch(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('stock_risk_apply 的 patch 必须是对象（键见 ' + STOCK_RISK_KEYS.join(' / ') + '）')
  }
  const src = raw as Record<string, unknown>
  const refused = Object.keys(src).filter((k) => !STOCK_RISK_KEYS.includes(k))
  if (refused.length) {
    throw new Error(`这些风控键不许由工具面改：${refused.join(' / ')}。可改的只有 ${STOCK_RISK_KEYS.join(' / ')}；`
      + '委托簿 / 账户 / 当日票面是既成事实，真下单与撤单根本不在本工具的动作表里（钱的那一步只由人在界面上点）')
  }
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(src)) {
    const bad = STOCK_RISK_CHECKS[k]?.(v)
    if (bad) throw new Error(`stock_risk_apply 的 ${k} 不合格：${bad}`)
    patch[k] = v
  }
  if (!Object.keys(patch).length) throw new Error('patch 里一个键都没有 —— 这次调用不会改任何东西，别让它回一句成功')
  return patch
}

/**
 * 动作全集。**刻意不含**任何改图面（`/api/workflow/default`、`/api/workflow/state`、
 * `/api/nodes`、`/api/edges`）与 STATE **复位**（`/api/wq/state/reset`）：
 * 前者属 §2.7 B1「只读 + 运行」之外；后者会清空已提交记录与排除族，
 * 那条「需要人明确在场」的既有裁定（workflow-tools.ts 头注）在这里一并沿用。
 */
export const PAGE_ACTIONS: Record<string, PageAction> = {
  // —— Alpha 库同步：板块上那对「拉取 / 停止」按钮 ——
  pull_start: { method: 'POST', path: '/api/wq/alphas/pull/start', allow: ['mode'], write: true, note: '从 BRAIN 账号拉取 Alpha 入库（mode=incremental|full）' },
  pull_stop: { method: 'POST', path: '/api/wq/alphas/pull/stop', allow: [], write: true, note: '停止正在跑的拉取任务' },
  pull_status: { method: 'GET', path: '/api/wq/alphas/pull/status', allow: [], note: '拉取进度（读了不取走任何状态）' },
  pull_history: { method: 'GET', path: '/api/wq/alphas/pull/history', allow: [], note: '最近拉取任务记录' },
  // —— 点亮矩阵（Pyramid）：板块的「运行 = 刷新」与挂载预览 ——
  matrix_refresh: { method: 'POST', path: '/api/wq/digging', allow: ['pyramid_matrix'], note: '向平台拉实时点亮矩阵快照（零仿真）' },
  matrix_preview: { method: 'POST', path: '/api/wq/digging', allow: ['pyramid_cache'], note: '只读盘上缓存快照，不打平台' },
  // —— 库与配额的读数 ——
  quota_read: { method: 'GET', path: '/api/wq/quota', allow: [], note: '平台配额 limit/remaining/resetAt' },
  db_stats: { method: 'GET', path: '/api/wq/stats', allow: [], note: 'Alpha 库聚合统计（条数、过线数、按区分布）' },
  db_query: { method: 'GET', path: '/api/wq/alphas', allow: ['region', 'min_sharpe', 'q', 'order_by', 'limit', 'offset'], note: '按条件查 Alpha 库（分页与排序同板块表头）' },
  // —— 工作流运行状态（读 + 打补丁；复位不在表内）——
  state_read: { method: 'GET', path: '/api/wq/state', allow: [], note: '读 WQ 运行期 STATE（round/streak/submittable/配额）' },
  state_apply: { method: 'POST', path: '/api/wq/state/apply', allow: ['patch'], write: true, note: `改「下一轮怎么打算」那几个键（${STATE_PATCH_KEYS.join('/')}）；已发生的账（submittable 与 total_*）点名拒绝，不复位、不改图` },
  // —— 前端页面自身状态：标签条与板块白名单键 ——
  tabs_read: { method: 'GET', path: '/api/wf-tabs', allow: [], note: '读工作流标签条（开了哪些页、当前页）' },
  ui_state_read: { method: 'GET', path: '/api/ui-state', allow: [], note: '读界面镜像状态文档的白名单键' },
  // —— 炒股工作流（接管实测：夏星遥 seira 是 stock 图的 owner，但她原先只能拿 http_request 自己拼 URL + 鉴权）——
  // 读类（零确认、零妙想额度或只吃缓存）
  stock_board_read: { method: 'GET', path: '/api/stock/boarddata', allow: [], note: '数据承载那一屏：主站回测 + 调仓单 + 风控参数 + 账户/额度 + portfolio（累计盈亏 = 总资产 − 平台初始资金）' },
  stock_backtest_read: { method: 'GET', path: '/api/stock/portfolio/backtest', allow: [], note: '读盘上最近一次主站回测读数（不重跑）' },
  stock_backtest_params: { method: 'GET', path: '/api/stock/portfolio/backtest/params', allow: [],
    note: '回测参数契约：可调参数的名称/类型/单位/范围/缺省/影响环节 + 三组已知冲突（前端迭代策略用）' },
  stock_backtest_readings: { method: 'GET', path: '/api/stock/portfolio/backtest/readings', allow: ['limit'],
    note: '历次回测读数摘要（每次重跑追加一行：参数指纹 + 收益/回撤/胜率/换手 + 停牌涨停计数），用于「上一版 vs 这一版」对照' },
  stock_plan_read: { method: 'GET', path: '/api/stock/portfolio/rebalance', allow: [], note: '读当前主站调仓单（目标/下单/权重/note）' },
  stock_alphas_read: { method: 'GET', path: '/api/stock/alphalib', allow: [], note: '阿尔法库：台账成员、各自回测读数、WQ 大脑统计' },
  stock_risk_read: { method: 'GET', path: '/api/stock/riskplan', allow: ['stops'], note: '读风控参数；stops=1 顺带用缓存账户算一遍止盈止损触发名单（不 fresh，省额度）' },
  stock_account_read: { method: 'GET', path: '/api/stock/account', allow: [], note: '妙想模拟账户：总资产/可用/持仓（读一次真接口）' },
  stock_quota_read: { method: 'GET', path: '/api/stock/mx/quota', allow: [], note: '妙想各端点今日消耗与日额度' },
  stock_rev_read: { method: 'GET', path: '/api/stock/rev', allow: [], note: '板块数据版本：写动作成功后自增；各板靠它决定要不要重读（本地零额度）' },
  stock_brief_read: { method: 'GET', path: '/api/stock/brief', allow: [], note: '盘前那两句：自动腿四态 + 择时态（只读本地作业表与日 K，零额度）' },
  stock_equity_read: { method: 'GET', path: '/api/stock/equity', allow: [], note: '实盘走势：今天的总资产曲线 + 今日盈亏 + 持仓浮盈亏（只读本地账，零妙想额度）' },
  stock_orders_read: { method: 'GET', path: '/api/stock/mx/orders', allow: [], note: '真实委托簿（含状态与撤单结果）' },
  stock_quote_read: { method: 'GET', path: '/api/stock/quote', allow: ['code'], note: '单标的实时报价' },
  stock_kline_read: { method: 'GET', path: '/api/stock/kline', allow: ['code', 'days'], fixed: { source: 'real' },
    note: '单标的日 K（**钉死 source=real**：不带 source 的那条路回的是 numpy 确定性样本，助手拿样本当行情报就是假读数）' },
  stock_universe_read: { method: 'GET', path: '/api/stock/universe/status', allow: [], note: '全 A 宇宙灌库进度与覆盖' },
  stock_shadow_read: { method: 'GET', path: '/api/stock/shadow', allow: [], note: '影子票面与命中率读数' },
  stock_kline_series: { method: 'GET', path: '/api/stock/kline-series', allow: ['code', 'period', 'limit'],
    note: '多周期 K 线（day/5day/week/month/year/10m/15m/120m）：日线走本地日K聚合、分钟走新浪真分钟K，每根带 fromTime/toTime' },
  stock_equity_history: { method: 'GET', path: '/api/stock/equity/history', allow: ['days'],
    note: '按日收盘的实盘净值走势（本地账，零妙想额度）；`stock_equity_read` 只回今天这一条' },
  stock_wq_vote: { method: 'GET', path: '/api/stock/wq-vote', allow: ['code'],
    note: 'F7 票面：这只票在不在最近一份主策略票面上（缺 code 直接 400，不做 510300 兜底）' },
  stock_alpha_curve: { method: 'POST', path: '/api/stock/alphalib/curve', allow: ['id'], note: '点开某条阿尔法重算净值曲线与逐年读数（界面上就是那一行点开）' },
  // 写类（必须 confirm）
  stock_backtest_run: { method: 'POST', path: '/api/stock/portfolio/backtest', allow: ['ids', 'maxNames', 'includeWq', 'params'], write: true, note: '重跑主站组合回测并落盘（成员缺省读台账 enabled=1）；params 走参数契约，不合法回 422' },
  stock_rebalance_plan: { method: 'POST', path: '/api/stock/portfolio/rebalance', allow: ['q', 'capital', 'maxNames', 'includeWq'], write: true, note: '按当前主站成员重算调仓单（读真实持仓；会落 latest.json/md 与当日票面）' },
  stock_rebalance_dry: { method: 'POST', path: '/api/stock/portfolio/rebalance/execute', allow: ['maxOrders'], fixed: { dryRun: true }, write: true, note: '调仓单**试算**：逐笔回执但不下单（dryRun 由本动作钉死，调用方关不掉）' },
  stock_alpha_eval: { method: 'POST', path: '/api/stock/alphalib/eval', allow: ['expression'], write: true, note: '手填表达式试算（跨截面引擎判档，不入台账）' },
  stock_alpha_enable: { method: 'POST', path: '/api/stock/alphalib/enable', allow: ['id', 'enabled'], write: true, note: '启用/停用一条阿尔法（=改主站成员；启用的腿会进下一次调仓单与自动实弹）' },
  stock_alpha_add: { method: 'POST', path: '/api/stock/alphalib/add', allow: ['id', 'expression', 'source'], write: true, note: '把一条表达式入档到阿尔法库（enabled=0 留档，不进主站组合）' },
  stock_screen_run: { method: 'POST', path: '/api/stock/alpha/screen', allow: ['limit'], write: true, note: '跑一轮候选筛选并回写台账读数' },
  stock_wq_screen: { method: 'POST', path: '/api/stock/alpha/wq-cross', allow: ['limit', 'maxNames'], write: true, note: 'WQ 台账表达式在 A 股宇宙上批量判档（过档留档 enabled=0）' },
  stock_shadow_run: { method: 'POST', path: '/api/stock/shadow/run', allow: ['code'], write: true, note: '跑一次影子票面（记录信号与后续结算）' },
  stock_risk_apply: { method: 'POST', path: '/api/stock/riskplan', allow: ['patch'], spread: true, write: true, note: `改风控参数里「下一期怎么打算」那几个键（${STOCK_RISK_KEYS.join('/')}）` },
}

/** 动作名清单（给描述与拒因用；真相源就是那张表，不另抄一份名单） */
export const PAGE_ACTION_NAMES = Object.keys(PAGE_ACTIONS)

/**
 * 写动作**改前**的那一份从哪读（只有能整份读回来的动作才列在这里）。
 * 为什么要这一格：`task_update` 与 `data_store` 早就定了「写成功必须回带 before 与 after ——
 * 说不出改了什么就是缺陷」。炒股这边她改的是风控档，改完拿不到旧值就只能凭记忆恢复，
 * 而「帮忙」的另一半是**给得起撤销材料**。
 */
const WRITE_BEFORE_ENDPOINT: Record<string, string> = { stock_risk_apply: '/api/stock/riskplan' }

/** 写动作名单从表里现算（描述里手抄一份就是第二真相，迟早和表打脸） */
const PAGE_WRITE_ACTION_NAMES = PAGE_ACTION_NAMES.filter((n) => !!PAGE_ACTIONS[n].write)

/** 只留这条动作允许的键；丢掉的键**必须点名**，否则调用方会以为参数生效了 */
function pickArgs(action: PageAction, args: Record<string, unknown>): { kept: Record<string, unknown>; dropped: string[] } {
  const allow = action.allow || []
  const kept: Record<string, unknown> = {}
  const dropped: string[] = []
  for (const [k, v] of Object.entries(args || {})) {
    if (k === 'action' || k === 'confirm') continue
    if (allow.includes(k)) kept[k] = v
    else dropped.push(k)
  }
  return { kept, dropped }
}

/**
 * `state_apply` 的补丁消毒：名单外的键**拒并点名**（不是静默丢掉 —— 静默会让控制器以为
 * 那份 `submittable` 写进去了），形状不对也拒。
 * 全空补丁同样拒：那是一次「什么都没改但回了 ok:true」的假成功。
 */
function sanitizeStatePatch(raw: unknown): { patch: Record<string, unknown> } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('state_apply 的 patch 必须是对象（键见 ' + STATE_PATCH_KEYS.join(' / ') + '）')
  }
  const src = raw as Record<string, unknown>
  const refused = Object.keys(src).filter((k) => !STATE_PATCH_KEYS.includes(k))
  if (refused.length) {
    throw new Error(`这些 STATE 键不许由工具面改：${refused.join(' / ')}。`
      + '可改的只有 ' + STATE_PATCH_KEYS.join(' / ') + '（判据：改了只影响「下一轮怎么打算」）；'
      + '而 submittable 与 total_* 是既成事实的账，由 wq/memory 每轮自己累加 —— 手写它们等于替研究记录编产出')
  }
  const patch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(src)) {
    const bad = STATE_KEY_CHECKS[k]?.(v)
    if (bad) throw new Error(`state_apply 的 ${k} 不合格：${bad}`)
    patch[k] = v
  }
  if (Object.keys(patch).length === 0) throw new Error('patch 里一个键都没有 —— 这次调用不会改任何东西，别让它回一句成功')
  return { patch }
}

const pageCommandTool: AgentTool = {
  name: 'page_command',
  description:
    '操作应用**前端页面上的功能**（不是文件、不是外部 API）：Alpha 库拉取/停止/进度、点亮矩阵刷新或读缓存、' +
    '读配额与库统计、按条件查库、读或打补丁运行期 STATE、看工作流标签页；' +
    '**炒股工作流那一族**（`stock_*`）：读数据承载/回测/调仓单/阿尔法库/风控/账户/额度/委托簿/报价与日 K，' +
    '重跑主站回测、重算调仓单、试算执行（dryRun 钉死）、手填表达式试算与入档、批量筛选、改风控参数。' +
    `动作是固定枚举（当前 ${PAGE_ACTION_NAMES.length} 个：${PAGE_ACTION_NAMES.join(' / ')}）——` +
    '本工具不接受 URL，所以也**不包含任何改图动作**（增删节点/连线、整机复位 STATE 都不在表内），' +
    '**也不包含真下单与撤单**（`/api/stock/mx/trade`、`/api/stock/mx/cancel` 不在表里）—— 钱的那一步只由人在界面上点。' +
    '带写语义的动作（' + PAGE_WRITE_ACTION_NAMES.join(' / ') + '）' +
    '必须同时传 `confirm:true`，不传就被拒并说明这个动作会改什么。返回体里 `dropped` 非空 ⇒ 你传的参数没生效，换动作或去掉它。' +
    '`stock_risk_apply` 这类写还回带 `before`（改前那一份，撤销材料）—— 要收回就照它写回去；拿不到会明说拿不到。' +
    '结果同时给一份结构位（`structured`，与那句人话同源）：按字段读，别解析人话。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', description: `动作名，取值范围：${PAGE_ACTION_NAMES.join(' | ')}` },
      confirm: { type: 'boolean', description: '写动作显式确认（含 stock_* 那族写类；只读动作不需要）' },
      mode: { type: 'string', description: 'pull_start 用：incremental（只拉新增）或 full（全量对齐）' },
      region: { type: 'string', description: 'db_query 过滤：区（EUR/KOR/…）' },
      min_sharpe: { type: 'number', description: 'db_query 过滤：sharpe 下限' },
      q: { type: 'string', description: 'db_query 全文匹配（表达式或 alpha_id）；stock_rebalance_plan 里是分位（数字 0~1）' },
      order_by: { type: 'string', description: 'db_query 排序列：alpha_id|sharpe|fitness|turnover|returns|discovered_at' },
      limit: { type: 'number', description: 'db_query 单页条数 / stock_screen_run 与 stock_wq_screen 的批量条数' },
      offset: { type: 'number', description: 'db_query 偏移' },
      patch: { type: 'object', description: `state_apply 用：只能含 ${STATE_PATCH_KEYS.join(' / ')}；stock_risk_apply 用：只能含 ${STOCK_RISK_KEYS.join(' / ')}` },
      pyramid_matrix: { type: 'boolean', description: 'matrix_refresh 固定 true（矩阵模式，一条仿真都不提交）' },
      pyramid_cache: { type: 'boolean', description: 'matrix_preview 固定 true（只读缓存，不起子进程）' },
      // —— 炒股那一族 ——
      ids: { type: 'array', description: 'stock_backtest_run 用：指定成员 id 数组（缺省 = 台账 enabled=1 那几条）', items: { type: 'string' } },
      maxNames: { type: 'number', description: '每条腿最多持几只（回测与调仓单同一口径；缺省 20）' },
      includeWq: { type: 'number', description: '把 WQ 台账表达式并入本轮的条数（成员已定时不看它）' },
      params: { type: 'object', description: 'stock_backtest_run 用：参数覆盖体（maxNames/topQuantile/rebalDays/overlayOn/overlayMa/overlayCut/sleevePct/sleeveCodes…；清单见 stock_backtest_params）' },
      maxOrders: { type: 'number', description: 'stock_rebalance_dry 试算最多走几笔（默认 5、上限 50）' },
      expression: { type: 'string', description: 'stock_alpha_eval / stock_alpha_add 的跨截面表达式（如 rank(-ts_std_dev(returns, 60))）' },
      id: { type: 'string', description: 'stock_alpha_curve 点开哪条；stock_alpha_add 想给的 id（可省，省了自动编号）' },
      source: { type: 'string', description: 'stock_alpha_add 的来历说明（写清是谁、为什么入档）' },
      code: { type: 'string', description: 'stock_quote_read / stock_kline_read / stock_shadow_run 的标的代码' },
      days: { type: 'number', description: 'stock_kline_read 取多少根' },
      stops: { type: 'boolean', description: 'stock_risk_read 带 stops=true ⇒ 顺带回当前止盈止损触发名单' },
      capital: { type: 'number', description: 'stock_rebalance_plan 的资金基数（缺省读真实账户总资产）' },
    },
    required: ['action'],
  },
  dangerous: true,
  // P5：这一件走 `callOwnBackend`（一条**没有 signal 也没有超时**的 fetch）。
  // 后端把这条挂住 = 整个回合永远等不到回话，而那正是 /P0 那一族的形状。
  // 数值口径与「为什么是这个数」只写在 tool-registry.ts 的 BACKEND_CALL_DEADLINE_MS 一处。
  deadlineMs: BACKEND_CALL_DEADLINE_MS,
  async execute(args: Record<string, unknown>) {
    const name = String(args?.action || '').trim()
    const action = PAGE_ACTIONS[name]
    if (!action) {
      throw new Error(`未知页面动作「${name}」。可用：${PAGE_ACTION_NAMES.join(' / ')}（本工具只认动作名，不接受 URL）`)
    }
    // 写动作要显式确认：危险闸管的是「这一轮允不允许你调用这件工具」，
    // 而 confirm 管的是「你这次调用是不是真打算改数据」—— 两件事，少一件都会
    // 让一次误传变成真的写（例如把只想看进度的调用打成了 pull_start）。
    if (action.write && args?.confirm !== true) {
      throw new Error(`动作「${name}」会改数据（${action.note}）—— 必须显式带 confirm:true 才执行。只想看就用读类动作（pull_status / quota_read / db_stats）`)
    }
    const { kept, dropped } = pickArgs(action, args as Record<string, unknown>)
    // 动作自带的固定键最后盖上去：调用方传同名键也改不动（`stock_rebalance_dry` 的 dryRun 就是这么钉死的）
    if (action.fixed) Object.assign(kept, action.fixed)
    // STATE 补丁在**打后端之前**消毒：路由那侧是整袋合并、不看键名的（routes-wq-run.ts），
    // 一旦发出去就已经落盘了 —— 这里拦不住就等于没拦。被拒时一个请求都不发（有锁）。
    if (name === 'state_apply') kept.patch = sanitizeStatePatch(kept.patch).patch
    if (name === 'stock_risk_apply') kept.patch = sanitizeStockRiskPatch(kept.patch)
    // 既有端点 POST /api/stock/riskplan 读的是**顶层字段**（saveRiskPlan(json)），不是 {patch:{…}} ——
    // 不摊平就会打出一份「风控没改，但回了 ok:true」的假成功。
    const body = action.spread && kept.patch && typeof kept.patch === 'object' ? (kept.patch as Record<string, unknown>) : kept
    const qs = Object.entries(body)
      .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(typeof v === 'boolean' ? '1' : typeof v === 'object' ? JSON.stringify(v) : String(v))}`)
    // POST 的 body 与 GET 的 query 分两条路：既有端点里读类都是 query 驱动，
    // 写类（pull/start、state/apply）是 body 驱动 —— 混着发会拿到「参数没生效」的静默结果。
    const useBody = action.method !== 'GET' && Object.keys(body).length > 0
    const path = qs.length && !useBody ? `${action.path}?${qs.join('&')}` : action.path
    // 写之前先把「改前那一份」取回来（撤销材料；见 WRITE_BEFORE_ENDPOINT）。取不到要**明说**取不到，
    // 静默省掉这一格就等于让调用方以为没有旧值可回。
    let before: unknown
    if (action.write && WRITE_BEFORE_ENDPOINT[name]) {
      try {
        before = await needHost().call('GET', WRITE_BEFORE_ENDPOINT[name])
      } catch (e) {
        before = { unavailable: `改前读数拿不到：${(e as Error).message.slice(0, 80)}` }
      }
    }
    const out = await needHost().call(action.method, path, useBody ? body : undefined)
    const rec = out && typeof out === 'object' ? (out as Record<string, unknown>) : { result: out }
    const data = {
      action: name,
      method: action.method,
      endpoint: action.path,
      note: action.note,
      ...(dropped.length ? { dropped } : {}),
      ...(before === undefined ? {} : { before }),
      ...rec,
    }
    // 人话那行只报**端点回来的那几个键**：信封里的 method/endpoint 已经在标题说过，
    // 而 `note` 是这条动作的固定说明（每次都复述一遍只会把有用读数挤出 8 格上限）
    return structuredToolResult(
      `页面动作 ${name}｜${action.method} ${action.path}${dropped.length ? `（外来键已丢弃：${dropped.join(' / ')}）` : ''}`,
      data,
      readout(rec),
    )
  },
}

/** 页面动作工具集（一件：动作是枚举，别再长出第二件同类工具） */
export const pageTools: AgentTool[] = [pageCommandTool]
