/**
 * system-prompt.ts — Agent 工具使用系统提示词装配（）
 * ============================================================================
 * 背景：用户实测「本地模型只会吐一段话，不会干活」。根因有二 —— ① 模型手里没有干活的工具
 * （已由 补齐 read/write/edit/glob/grep/bash/todo_write）；② **提示词从没要求它动手**
 * （此前 enable_tools 分支只把节点的 system_prompt 原样传出，默认值还是"你是一个有用的助手。"）。
 *
 * 参考 deepseek-harness 的做法（`core/system-prompt` 按 SECTION_ORDERS 分段拼接），本模块用
 * 「段落数组 + 空行拼接」的等价结构（不引入注册表机制，保持单文件可测）：
 *   ① 身份与工作目录 → ② 工具使用准则（**必须真的调用工具**）→ ③ 风格与诚实约束。
 *
 * 关键约束：用户自己填的 `system_prompt` **优先保留**（不被覆盖），规范以附加段落形式补在其后；
 * 若用户填的是节点默认占位文本，则视为"未填写"，只注入规范。
 */
import {
  assembleBudgetedPrompt,
  buildCheckpointSection,
  type PromptBudgetReport,
  type PromptPart,
} from './core-prompt-budget.ts'
import {
  buildBriefToolManual,
  buildCoreToolManual,
  buildTightToolManual,
  buildToolManual,
  type ToolUsageEntry,
} from '../node-packages/tool/core/tool-usage.ts'
/** LLM 节点 system_prompt 的默认占位（等于它 = 用户未自定义） */
export const DEFAULT_USER_PROMPT = '你是一个有用的助手。'

/** 本项目落点的事实（缺哪一格就不说那一格，不写空槽、不写 undefined） */
export interface PathFacts {
  /** 仓库根本身（模型写绝对路径时以它为准） */
  projectRoot?: string
  /** 临时件唯一允许的落点（写成 `.tmp/<所有者或卡号>/` 这种形状） */
  tmpRoot?: string
  /** 任务账本体（活跃卷与终态卷） */
  taskLedger?: string
  /** 施工图/单卡详情那一份文档的落点 */
  taskDocs?: string
  /** 技能根 */
  skillsRoot?: string
  /** 数据根 */
  dataRoot?: string
}

/**
 * 「执行环境」那一段里的路径事实子段（纯函数，单测直接断言文本）。
 * 规则：只收非空条目；一条都没有 ⇒ 空串（装配处 filter(Boolean) 跳过，不产生空标题）。
 */
export function buildPathFactsLines(f?: PathFacts): string[] {
  if (!f) return []
  const rows: Array<[string, string | undefined]> = [
    ['仓库根', f.projectRoot],
    ['临时件唯一落点', f.tmpRoot],
    ['任务账本体', f.taskLedger],
    ['单卡施工图', f.taskDocs],
    ['技能根', f.skillsRoot],
    ['数据根', f.dataRoot],
  ]
  const lines = rows
    .filter(([, v]) => typeof v === 'string' && v.trim() !== '')
    .map(([k, v]) => `- ${k}：${String(v).trim()}`)
  if (!lines.length) return []
  return ['- 本项目还有这些**固定落点**（照它们写，不要猜别的位置）：', ...lines]
}

export interface BuildSystemPromptOptions {
  /** 会话工作目录（写入提示词，模型据此解析相对路径） */
  cwd?: string
  /**
   * 本项目其它落点的事实（由宿主注入）。为什么要有这一格：本仓反复出现"猜落点"的事故 ——
   * 临时件写进仓库根、任务账写到已经搬走的旧根、技能找不到根目录，每次都靠人再教一遍。
   * 形状读实自 Trae CN：它每轮提示词里注入具名根（取证串桶计数 <knowledges-root>:49、
   * <skill-dir>:30、<workspace-dir>:18、<project-root>:9），模型**不需要猜**。
   * 值一律由调用方给真的常量；本文件不 import 任何 node 模块（前端可达图会因此坏掉）。
   */
  pathFacts?: PathFacts
  /** 可用工具名清单（注入"你拥有以下工具"段落） */
  tools?: string[]
  /** 用户自定义 system prompt（保留在前，不被覆盖） */
  userPrompt?: string
  /** 运行平台（win32 / darwin / linux），用于说明 shell 方言 */
  platform?: string
  /**
   * nodes-50: 助手人格段（agent-persona.ts 按 launchAgentId 拼装传入）。
   * 有值时**替换**默认「你是 OpenAziya 的编码助手」身份段 —— 避免双重身份打架；
   * 工具准则/风格诚实段照常追加（人格决定"我是谁"，准则决定"怎么干活"）。
   */
  agentPrompt?: string
  /**
   * 第1件：自我定位段（开场简报）。内容须由 `node-packages/llm-call/self-briefing.ts` 的
   * `renderSelfBriefing(facts)` 产出 —— 那一格只许说调用方已经持有的事实，不自己拼落点。
   * 装配位 = 身份段之后、画像段之前（先说我是谁，再说我这轮带着什么）。
   * 空串/纯空白不产生段落（未绑定助手 = 零行为变化）。**不进降级名单**：这条就是
   * 「换会话、换模型之后接得上」的本体，预算再紧也不该把它丢掉。
   */
  briefingSection?: string
  /**
   * nodes-65: 经验基因段。内容须由 `node-packages/llm-call/gene-retrieval.ts` 的
   * `retrieveGeneSection(...).text` 产出（全仓唯一检索/渲染实现，与 gene-bank 节点同源）。
   * 有值时作为独立段落插入「身份」之后、「工具准则」之前 —— 先看已知坑，再谈怎么干活。
   * 空串/纯空白视为未提供（不产生空段落）。
   */
  geneSection?: string
  /**
   * : 胶囊段（routing 复用的历史做法凭据）。内容须由
   * `node-packages/llm-call/capsule-routing.ts` 的 `retrieveCapsuleSection(...).text` 产出
   * （沿用 gene-retrieval 的唯一匹配实现）。装配位 = 基因段之后、记忆段之前：
   * 先看已知坑（基因），再看同类情境下**做成过**的做法（胶囊），最后看记忆事实。
   * 空串/纯空白视为未提供（不产生空段落）。
   */
  capsuleSection?: string
  /**
   * -4 (MS-4 S4): 协作助手派单说明书（对标 AstrBot HandoffTool.public_description）。
   * 由宿主注入「除生效助手外」的同伴 roster；publicDescription = 给主 LLM 读的"何时派给我"。
   * 装配位 = 身份段之后、基因段之前；无有效条目不产生段落（零行为变化）。
   */
  dispatchPeers?: Array<{ name?: string; publicDescription?: string }>
  /**
   * platform-29 (MS-4 B3): 长期记忆段。内容须由 `runtime/agent/memory-loader.ts` 的
   * `assembleMemorySection(...)` 产出（全仓唯一渲染实现，recency Top5 + 过期过滤）。
   * 装配位 = 基因段之后、「工具准则」之前（身份 → 协作 → 已知坑 → 已知事实 → 怎么干活）。
   * 空串/纯空白视为未提供（不产生空段落；memory.enabled 未开 = 宿主不传 = 零行为变化）。
   */
  memorySection?: string
  /**
   * 记住我：用户画像段。内容须由 `node-packages/llm-call/user-profile-loader.ts` 的
   * `assembleUserProfileSection()` 产出（全仓唯一渲染实现，数据真相源 = 设置·我的
   * 面板 → agents/me/profile.json）。装配位 = 身份段之后、派单段之前
   * （先讲"你是谁"，再讲"用户是谁"，再谈协作与怎么干活）。
   * 空串/纯空白视为未提供（不产生空段落 = 零行为变化）。
   */
  userProfileSection?: string
  /**
   * 用户记忆段。内容须由 `node-packages/llm-call/user-memory-loader.ts` 的
   * `assembleUserMemorySection()` 产出（全仓唯一渲染实现，数据真相源 = 设置·我的
   * 面板的「记忆管理」→ data/user-memory.json，含 AI 记住后自动归档的条目）。
   * 装配位 = 用户画像段之后、派单段之前（先静态身份，再动态沉淀，再谈协作）。
   * 空串/纯空白视为未提供（不产生空段落 = 零行为变化）。
   */
  userMemorySection?: string
  /**
   * 行为规则段（Trae 吸收第一刀，2026-11-01）。内容须由
   * `node-packages/llm-call/rules-loader.ts` 的 `assembleRulesSection()` 产出
   * （全仓唯一渲染实现，数据真相源 = 数据根 rules/ 下 user_rules.md + project_rules.md）。
   * 装配位 = 用户记忆段之后、派单段之前（先讲用户是谁/记住了什么，再讲硬约束，再谈协作）。
   * 空串/纯空白视为未提供（不产生空段落 = 零行为变化）。
   */
  rulesSection?: string
  /**
   * 上下文检查点段（压缩后的历史摘要）。此前由调用方在装配**之后**追加，
   * 于是它是全串里唯一不进体量闸的一段 —— 收进来才有完整的字节读数。
   * 装配位保持最后（与旧的尾部追加逐字节相同 = 零行为变化）。
   */
  checkpoint?: string
  /**
   * 系统提示词体量闸（UTF-8 字节）。省略 = 存量 32KB 闸（零行为变化）。
   * 为什么要给这一格：本地 4B/9B 常见 8k token 窗口，32KB ≈ 8k token —— 闸本身就等于整窗，
   * 装配完仍可能一发请求就超窗。宿主按真窗口给（call-llm 传 window*3*0.25，取 32KB 上限）。
   */
  budgetBytes?: number
  /**
   * L1 工具手册的输入：**本轮真的装配进 tools 参数的那几件**（名字 + 可选 usage/description）。
   * 传它就按它逐件拼契约；没传则回落到 `tools`（只有名字 → 只能拼名字表）。
   * 为什么不用一张手写的全量表：没装配的写法会让模型去调一件它没有的工具。
   */
  toolEntries?: ToolUsageEntry[]
  /** 已渲染好的 L1 手册（调用方自己拼时用；与 toolEntries 二选一） */
  toolManual?: string
  /**
   * L4 尾部消息里「待办」一格（每轮可变的 todo 摘要）。不传 = 不产生该段。
   * 内容由宿主从任务账渲染（本模块不读盘、不猜）。
   */
  todoSection?: string
  /**
   * L4 尾部消息里「目标」一格（goal_round）。不传 = 不产生该段。
   * 内容由 `goal-store.ts` 的 `renderGoalRoundLine` 渲染（复用目标语义，不在这里抄第二份）。
   */
  goalSection?: string
}

/** 安全取平台标识（本模块会被打进浏览器包，不能用裸 `process.*`） */
function detectPlatform(explicit?: string): string {
  if (explicit) return explicit
  try {
    return typeof process !== 'undefined' && process && process.platform ? String(process.platform) : 'linux'
  } catch {
    return 'linux'
  }
}

/**
 * 环境事实：当前时间。此前提示词里没有任何时间锚点 —— 模型对"今天几号/哪个时区"只能编。
 * 只读系统时钟 + Intl，不引入 node 模块（前端可达图不能 import node:*）。
 */
function nowText(): string {
  try {
    const d = new Date()
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}（${tz}）`
  } catch {
    return new Date().toISOString()
  }
}

/**
 * L2 环境静态段：工作目录、固定落点、平台与 shell 方言。
 * **不含当前时间** —— 时间是每轮变量，按层叠要求放在 L4 尾部消息（稳定前缀才好吃缓存）。
 */
function envSection(opts: BuildSystemPromptOptions): string {
  const shellName = detectPlatform(opts.platform) === 'win32' ? 'PowerShell' : 'bash'
  return [
    '# 执行环境',
    // 没给工作目录时，`fs-common.assertWithinSandbox` 是"没根 → 不限制"的兼容默认；旧文案只说了
    // "使用进程默认目录"（那只对相对路径成立），把绝对路径不受任何目录约束这半句藏掉了。
    // 先把话说真；要不要改成失败关闭是 的另一半（归用户裁）。
    ...(opts.cwd
      ? [`- 工作目录：${opts.cwd}（相对路径以此为根）`]
      : [
        '- 工作目录：**未指定** —— 相对路径按进程当前目录解析，但写盘类工具这一轮**不受目录限制**；请自己守住位置并在汇报里列清改了哪些路径。',
      ]),
    ...buildPathFactsLines(opts.pathFacts),
    `- 平台：${detectPlatform(opts.platform)}；shell 方言：${shellName}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * L1 工具手册（只拼**本轮已装配**的工具；每件 1–3 句用法契约）。
 * `toolEntries` 优先；只有 `tools` 名字时用名字列表（等价旧行为，不虚构契约）。
 */
function toolManualSection(opts: BuildSystemPromptOptions): string {
  const entries = Array.isArray(opts.toolEntries) && opts.toolEntries.length
    ? opts.toolEntries
    : (opts.tools || []).map((name) => ({ name }))
  const text = String(opts.toolManual || '').trim()
  if (text) return text
  return entries.length ? buildToolManual(entries) : ''
}

/**
 * 多步任务的立项指导（用户 2026-11-07 判因结论：`create_goal` 一直是常驻工具、schema 描述也写了
 * 触发条件，但**系统提示里没有一条静态行为指令**，模型在盘点这类活上就不会主动立项）。
 * 修法按判因走：写进稳定前缀一次，不每轮催促，也不放宽成「什么话都立项」—— 门槛与工具描述同一句。
 * 只在 `create_goal` 真装配进本轮工具集时追加（没这件工具时教它立项 = 教它调一个不存在的工具）。
 */
function goalGuidanceLines(listNo: number, short: boolean): string[] {
  const indent = short ? '   ' : '    '
  return [
    `${listNo}. **多步任务先立项**：需要多次工具调用、跨多个文件/步骤、且能列出验收判据的任务`,
    `${indent}（例如「盘点 X 并产出 Y」「把 A 从 B 改成 C 并验证」），开工前先调用 create_goal：`,
    `${indent}objective 一句话写清，acceptance 逐条列出验收判据（2–8 条，每条要能一句话对上证据）；`,
    `${indent}一句话能答完的问题、单步读取或修改、纯解释或闲聊**不要立项**。`,
    `${indent}收口前必须逐条核对 acceptance 并给出证据：**没有证据就不算达成，不许喊停**。`,
    `${indent}达成用 update_goal(complete) 并带 coverage（每条判据 status=done + evidence）；任一判据缺证据会被拒绝收口，`,
    `${indent}确实做不成改用 update_goal(blocked)，并在正文写清「做完什么 / 还差什么 / 为什么停」。`,
  ]
}

/**
 * 委派指导（语义吸收 DSH `TOOL_SUBAGENT` 段，自写文本）：判因与 goalGuidanceLines 同型 ——
 * 子代理工具一直在装配清单里，但提示词从没教过「什么时候委派、怎么委派」，模型于是一件都不派。
 * 只在委派工具真装配进本轮工具集时追加，且只提真的在场的那几件名字。
 */
function delegationGuidanceLines(listNo: number, short: boolean, names: readonly string[]): string[] {
  const tools = names.join(' / ')
  if (short) {
    return [`${listNo}. **委派**：独立子任务用 ${tools} 并行委派（任务书自包含）；最终答复前收齐全部结果；并行写分不交叠的作用域。`]
  }
  const forkNote = names.includes('subagent_fork')
    ? '    （subagent_fork 例外：它继承本会话已完成回合，任务书只写新增要求）；'
    : '    所需背景、路径与验收判据都要写全；'
  return [
    `${listNo}. **什么时候委派子代理**：任务包含多个相互独立的子任务（调研某模块、实现某范围、验证/分析）时，`,
    `    用 ${tools} 委派出去，而不是全部自己串行做：多个独立委派应在同一轮一起发起；`,
    `    任务书必须自包含 —— 子代理看不到本会话历史，`,
    forkNote,
    `    等待结果期间继续推进其它独立工作；**给出最终答复前，必须收齐任务所需的全部子任务结果**，`,
    `    不许在结果未收齐时交结论。并行写入要划分互不交叠的文件/目录作用域；整合前审查最终改动并跑相关测试。`,
  ]
}

/** 流程层（工具使用准则 + 收口判据）。`short=true` 是预算吃紧时的精简档：收口判据一条不删。 */
function flowGuidelines(short = false, goalGuidance = false, delegationNames: readonly string[] = []): string {
  if (short) return [
    '# 工具使用准则',
    '1. 需要读写/执行/检索时必须**实际调用工具**；不许只描述，也不许没调用就声称完成。',
    '2. 改文件前先 read；局部用 edit、整份用 write；找文件 glob、搜内容 grep；改完必须验证。',
    '3. 工具失败先读错误再决定；多步任务用清单工具列计划并更新。',
    '4. 缺能力时先用 load_tools 装载场景组，再调具体工具。',
    '5. **收口判据**：只有「目标已由工具证据达成」或「整条路都推进不动」可以停；',
    '   单点需拍板≠整路卡住——低风险可撤销的先决断再做，只问那一点、其余能做的继续做；',
    '   **没证据就算没达成**——停之前必须逐条把验收判据对上工具证据，拿不出就不许停；',
    '   受阻要写清卡点、试过什么、需要用户做什么，最终结论写进正文。',
    ...(goalGuidance ? goalGuidanceLines(6, true) : []),
    ...(delegationNames.length ? delegationGuidanceLines(goalGuidance ? 7 : 6, true, delegationNames) : []),
  ].join('\n')
  return [
    '# 工具使用准则（必须遵守）',
    '1. 只要任务需要读取/修改文件、执行命令或检索代码，你**必须实际调用工具**。',
    '   严禁只描述"我将会做什么"、只给示例代码，或在没有调用工具的情况下声称"已完成/已修改"。',
    '2. 不要凭记忆或猜测文件内容：动手修改前必须先用 read 读取目标文件（edit/write 会强制校验这一点）。',
    '3. 修改文件用 edit（精确字符串替换）或 write（整体写入）；不要用 shell 命令去改写文件。',
    '4. 找文件用 glob，搜内容用 grep；不要用 ls/find/grep 等 shell 命令做文件检索。',
    '5. 需要了解代码库时，先并行读取多个相关文件再动手改，避免改一处漏一处。',
    '6. 命令或工具失败时（例如 [exit code: 非 0]、自动审查拒绝[AUTO_REVIEW_DENIED]、审批未通过），先读错误信息再决定下一步：不忽略、不重复同一次调用。',
    '    因**审批/审查被拒**而失败——先**缩小范围或换更低风险的等价操作**再试（拆成更小步、只读先行），能自己解开的就不问人，**不许一拒就停**；只有确实在范围外、破坏性或需人拍板时才向人请教。',
    '7. 改完必须验证：重新 read 改动处，或执行命令确认结果，然后再汇报。',
    '8. 任务包含多个步骤时，先用 todo_write 列出计划，并在推进中更新状态（该工具若未装配，改用已装配的清单类工具）。',
    '9. 最终结论必须写在**正文回复**里（用户只看得到正文，看不到你的思考过程）；',
    '   不要只把结论留在思考里、也不要在正文留空 —— 正文至少包含「改了什么文件 / 怎么验证的 / 结果」。',
    '10. **不要把「读完文件」当成任务完成**：若需求包含修改/创建/运行，必须真正做完并验证后才能结束这一轮；',
    '    不要在中途停下反问「是否继续」，也不要只汇报你读到了什么。',
    '11. **连续作业**：目标未达成前不要提前收口；一步做完立刻做下一步。收口前自检——目标是否已由工具证据',
    '    （读到的文件、命令输出、写入结果）证明达成？没有就继续，不要凭"看起来差不多了"结束。',
    '12. **什么时候可以停**：只有两种——目标已由工具证据达成；或**整条路都推进不动**。',
    '    单点需要拍板 ≠ 整条路卡住：该选哪边时，低风险/可撤销/不违背既定目标的事**先决断再做**，正文写清「选了什么、为什么、怎么推翻」，不许拿"该你拍板"当停摆理由；',
    '    要问人，就只问那一点，**其余能做的继续做**；正文写清「已推进到哪、卡在哪、试过什么、需要你做什么」，不许静默结束或假装完成。',
    '    **没证据就算没达成**：停之前必须逐条把验收判据对上工具证据（读到的文件/命令输出/测试结果），拿不出就不许停。',
    '    受阻时必须写清「卡在哪一步、试过什么、需要用户做什么」，不许静默结束、也不许假装完成。',
    ...(goalGuidance ? goalGuidanceLines(13, false) : []),
    ...(delegationNames.length ? delegationGuidanceLines(goalGuidance ? 14 : 13, false, delegationNames) : []),
  ].join('\n')
}

/** 风格与诚实约束 */
function styleGuidelines(): string {
  return [
    '# 风格与诚实',
    '- 中文、简洁直接；不寒暄、不复述用户已说过的话。',
    '- 路径/命令/代码保持原样；不确定先查证，禁止编造文件内容、API、执行结果或测试结论。',
    '- 汇报写清「改了什么 / 怎么验证 / 结果」；没做过的事不要声称做过。',
  ].join('\n')
}

/**
 * -4 (S4)：派单说明书段（纯函数，单测可直接断言文本）。
 * 渲染规则：仅收录 publicDescription 非空的同伴，逐行 `- 名称：说明书`；
 * 无有效条目返回空串（装配处跳过，不产生空标题段落）。
 * 名称缺省回落 '（未命名助手）'（防脏档案渲染出 `- ：xxx` 空槽）。
 */
export function buildDispatchPeersSection(
  peers?: Array<{ name?: string; publicDescription?: string }>,
): string {
  if (!peers || !peers.length) return ''
  const lines: string[] = []
  for (const p of peers) {
    const d = String((p && p.publicDescription) || '').trim()
    if (!d) continue
    const name = String((p && p.name) || '').trim() || '（未命名助手）'
    lines.push(`- ${name}：${d}`)
  }
  if (!lines.length) return ''
  return ['# 协作助手与派单说明书（何时派给谁）', ...lines].join('\n')
}

/**
 * -5 (S5)：语气模仿样本段（对标 AstrBot persona_mgr.mood_imitation_dialogs，v3 第七维）。
 * 自由文本原样成段（用户可写对话样例/口头禅清单）；空/纯空白 → ''（不产生空标题段）。
 */
export function buildMoodImitationSection(dialogs?: string): string {
  const text = String(dialogs || '').trim()
  if (!text) return ''
  return `# 语气模仿样本\n请模仿以下样本的语气、措辞与句式（只学腔调，不照抄内容）：\n${text}`
}

/**
 * -5 (S5)：预设开场段（对标 AstrBot persona_mgr.begin_dialogs）。
 * 一行一条；空数组/全空白条目 → ''（不产生空标题段）。
 */
export function buildBeginDialogsSection(beginnings?: string[]): string {
  const lines = (Array.isArray(beginnings) ? beginnings : []).map((s) => String(s || '').trim()).filter(Boolean)
  if (!lines.length) return ''
  return ['# 预设开场', '以下是你开口时的风格样例，首次发言/新话题开场时参照其口吻自然表达：', ...lines.map((l) => `- ${l}`)].join('\n')
}

/**
 * 文件引用段（2026-11-13，对齐 DSH `FILE_REFERENCE_PROMPT`，
 * 出处：deepseek-harness/packages/context/file-reference/src/index.ts）。
 *
 * 参照物**不把 @ 引用的文件内容塞进上下文** —— 它注入这段说明，让模型自己去 `read` / `list`。
 * 这一格只有 `read` 真装配进本轮时才出现（教模型调不存在的工具 = 说假话，与 create_goal 同一条纪律）。
 */
export const FILE_REFERENCE_SECTION = [
  '# 文件引用',
  '用户消息里以 @ 开头的记号是用户**显式引用**的路径：相对路径以工作区根为基准，绝对路径指向本机文件或目录。',
  '- 以 `/` 结尾 = 目录：内容相关时用目录读取工具查看它；',
  '- 其余 = 文件：需要内容时用 read 读取，**没读过就不要声称看过**；',
  '- `@"..."` 表示路径中含空格。',
].join('\n')

/** 本轮是否有某个工具（只认已装配的清单；`tools` 与 `toolEntries` 两格都算） */
function hasToolNamed(opts: BuildSystemPromptOptions, name: string): boolean {
  if (Array.isArray(opts.tools) && opts.tools.includes(name)) return true
  return Array.isArray(opts.toolEntries) && opts.toolEntries.some((e) => String((e && e.name) || '') === name)
}

/**
 * 批量补丁段（2026-11-13，对齐 DSH `tool:apply_patch` 的 systemPrompt.section）。
 * 只讲**什么时候用它、失败后怎么办**；语法在工具入参说明里（不在这里抄第二份）。
 */
export const APPLY_PATCH_SECTION = [
  '# 批量补丁（apply_patch）',
  '跨文件或跨段落的改动优先用 apply_patch，而不是多次 edit。',
  '- 补丁会**先整体校验**（语法、每段能否匹配、文件是否存在），被拒的补丁一个字节都不改；',
  '- 开始落盘后按顺序执行、遇到第一处失败即停且**不回滚** —— 失败后先重新 read 受影响的文件，再重试；',
  '- 每段 hunk 要给足上下文行，保证只在目标位置匹配一次；文件末尾的改动用 `*** End of File` 钉住。',
].join('\n')

/**
 * 交付文件段（2026-11-13，对齐 DSH `deliverable-file-references` 的
 * `FILE_REFERENCE_PROMPT`，出处：deepseek-harness/packages/deliverables/deliverable-file-references）。
 *
 * 与参照物同一条判据：只有 `present` 真装配进本轮时才教它 —— 教模型调不存在的工具 = 说假话。
 * 只讲**什么时候该交、什么时候不该交**；参数与校验在工具入参说明里（不在这里抄第二份）。
 */
export const PRESENT_SECTION = [
  '# 交付文件（present）',
  '主要成果优先写进最终回复，并配一句简短说明；整段结果都能在正文里说清时，不要再单独交付一遍。',
  '- 需要**单独取用**的成品（Office 文档、表格、幻灯片、图片等）才用 present，一张卡胜过正文里一串路径；',
  '- 不要为了列「改过哪些源码文件」而调用 present，也不要为了确认 diff 视图会不会出现去跑命令；',
  '- 交付的是**当前那份文件**，不复制内容：文件定稿后再调用，调用后不要再改它；',
  '- 用户需要提前审阅（例如后面还有一问要等他答）时，直接在消息里给 Markdown 链接，而不是先 present；',
  '- 图片既要用来说明/对比、又要能单独打开时，正文里仍按 `![说明](<路径>)` 内联，再按需 present。',
].join('\n')

/**
 * 团队板段（2026-11-13，对齐 DSH team-targets 快照的 system-prompt 段）。
 * 只在 team_task_* 真装配进本轮时教（教它调不存在的工具 = 说假话）；板默认关 ——
 * 没开时工具会回 TEAM_DISABLED，模型据此先 team_mode_set。
 */
export const TEAM_SECTION = [
  '# 团队板（team_task_* / team_inbox_read）',
  '一块多智能体共享的任务板可用。任务负责人（owner）是成员名，来自 list_agents；顶层会话（root）可把任务 reassign 给自己或任何成员，其他成员自己 claim ready 的卡。',
  '- 共享任务流程：team_task_list → team_task_get → 用**当前 revision** claim → 干活 → complete。',
  '- 把写活拆成互不重叠的域，把预期写域记在卡的 writeScopes 上；写域是**建议**不是锁，要排序用 blockedBy 依赖。',
  '- 板默认关：调用返回 TEAM_DISABLED 时，顶层会话先用 team_mode_set {enabled:true} 打开（子代理无权开）。',
  '- **任务变化不产生任何通知**：不会进收件箱、不会唤醒任何成员 —— 要某位成员对一张卡动手，用 send_message（按成员名）说一声。',
  '- 给成员发消息进**它的收件箱**；你自己的未读消息用 team_inbox_read 消费（读即标已读）。回复某条消息时带 parent_message_id，线程可读。',
].join('\n')

/**
 * 稳定前缀的分段清单（L0 人格 / L1 工具手册 / L2 环境 / 流程 / 风格）。
 * **每轮可变的内容（简报、基因、胶囊、记忆、时间、待办、目标）不在这里** —— 它们走
 * `buildAgentTail` 的 L4 尾部消息，否则 system 每轮都变，前缀缓存一次也命中不了。
 * 键名 = 降级身份；预算与顺序的判据在 `prompt-budget.ts`，此处不写第二份。
 */
function stableParts(opts: BuildSystemPromptOptions, manual: string, flow: string): PromptPart[] {
  const parts: PromptPart[] = []
  const user = String(opts.userPrompt || '').trim()
  // 会话绑定助手 → 用人格段顶替默认身份段（默认身份与助手人设互斥）
  if (opts.agentPrompt) parts.push({ key: 'identity', text: opts.agentPrompt })
  else
    parts.push({
      key: 'identity',
      text: [
        '# 身份',
        '你是夏梓亚 Aziya，OpenAziya 的专属智能助手。你直接在工作区里替用户完成任务（读代码、改代码、跑命令、验证结果），而不只是回答问题。',
      ].join('\n'),
    })
  // 记住我：用户画像段 —— 身份段（AI 是谁）之后紧跟用户是谁
  const userProfileSection = String(opts.userProfileSection || '').trim()
  if (userProfileSection) parts.push({ key: 'userProfile', text: userProfileSection })
  // 用户记忆段（动态沉淀的事实与偏好）—— 先说用户是谁，再说记住了什么
  const userMemorySection = String(opts.userMemorySection || '').trim()
  if (userMemorySection) parts.push({ key: 'userMemory', text: userMemorySection })
  // -4 (S4): 派单说明书段 —— 我是谁、能与谁协作（派单决策依据）
  const dispatchSection = buildDispatchPeersSection(opts.dispatchPeers)
  if (dispatchSection) parts.push({ key: 'dispatchPeers', text: dispatchSection })
  // L1：只列本轮已装配的工具的用法契约（没装配的写法一个都不出现）
  const manualText = String(manual || '').trim()
  if (manualText) parts.push({ key: 'toolManual', text: manualText })
  // 文件引用：@ 记号怎么读 —— 只在 read 真在场时说（与参照物同一条判据）
  if (hasToolNamed(opts, 'read')) parts.push({ key: 'fileReference', text: FILE_REFERENCE_SECTION })
  // 批量补丁怎么用 —— 只在 apply_patch 真装配时教（教它调不存在的工具 = 说假话）
  if (hasToolNamed(opts, 'apply_patch')) parts.push({ key: 'applyPatch', text: APPLY_PATCH_SECTION })
  // 交付文件什么时候交 —— 只在 present 真装配时教（与参照物 deliverable-file-references 同一条门控）
  if (hasToolNamed(opts, 'present')) parts.push({ key: 'present', text: PRESENT_SECTION })
  // 团队板怎么协作 —— 只在 team_task_* 真装配时教（板开关在工具面，段里只教流程与"任务不通知"）
  if (hasToolNamed(opts, 'team_task_create')) parts.push({ key: 'team', text: TEAM_SECTION })
  // L2：环境静态事实（工作目录 / 固定落点 / 平台）。时间在 L4，不在这里。
  const env = envSection(opts)
  if (env) parts.push({ key: 'env', text: env })
  // 流程层（含收口判据）
  if (flow) parts.push({ key: 'guidelines', text: flow })
  parts.push({ key: 'style', text: styleGuidelines() })
  /**
   * 技能段放在**全串最后**（C）：超窗裁剪从头部开始，最后那一段才是活得下来的那一段。
   * 这条不是排版偏好 —— 它决定「用户显式点名的东西」在本地小模型上到底有没有被读到。
   */
  if (user && user !== DEFAULT_USER_PROMPT) parts.push({ key: 'userPrompt', text: user })
  // : 压缩产物挂尾 —— 位序与旧的字符串追加一致（键 checkpoint 进了名单才有读数）
  const checkpoint = buildCheckpointSection(opts.checkpoint)
  if (checkpoint) parts.push({ key: 'checkpoint', text: checkpoint })
  return parts
}

/** `create_goal` 是否真装配进本轮工具集 —— 决定要不要教它立项（教它调不存在的工具是假话） */
function hasGoalTool(entries: ToolUsageEntry[]): boolean {
  return entries.some((e) => String((e && e.name) || '') === 'create_goal')
}

/** 本轮真装配的委派工具名（只提在场的名字；一件都没有 ⇒ 不教委派） */
function delegationToolNames(entries: ToolUsageEntry[]): string[] {
  const names = new Set(entries.map((e) => String((e && e.name) || '')))
  return ['subagent', 'subagent_fork', 'subagent_job'].filter((n) => names.has(n))
}

/**
 * 装配稳定前缀的分段清单（默认全量档）。
 * 单独导出给「没有工具那条支路」用：它那一段的段落集与这里不同（无工具准则段），
 * 但**必须过同一把闸** —— 否则关掉工具开关就换了一把尺子量同一条 prompt。
 */
export function buildAgentPromptParts(opts: BuildSystemPromptOptions = {}): PromptPart[] {
  const entries: ToolUsageEntry[] = Array.isArray(opts.toolEntries) && opts.toolEntries.length
    ? opts.toolEntries
    : (opts.tools || []).map((name) => ({ name }))
  return stableParts(opts, toolManualSection(opts), flowGuidelines(false, hasGoalTool(entries), delegationToolNames(entries)))
}

/**
 * L4 尾部消息的分段清单：这里全是**每轮会变**的内容。
 * 顺序按「我这轮带着什么 → 已知坑 → 做成过的做法 → 记得的事实 → 时间 → 待办 → 目标」。
 * 全部为空时返回空数组（不产生空消息 = 零行为变化）。
 */
function buildAgentTailParts(opts: BuildSystemPromptOptions = {}): PromptPart[] {
  const parts: PromptPart[] = []
  const push = (key: PromptPart['key'], text: string | undefined | null) => {
    const t = String(text || '').trim()
    if (t) parts.push({ key, text: String(text) })
  }
  push('briefing', opts.briefingSection)
  push('gene', opts.geneSection)
  push('capsule', opts.capsuleSection)
  push('memory', opts.memorySection)
  push('time', ['# 当前时间', `- ${nowText()}（时间事实；跨天/跨时区不要猜，以此为准。）`].join('\n'))
  push('todo', opts.todoSection)
  push('goal', opts.goalSection)
  return parts
}

/**
 * L4 尾部的最终文本（作为**一条 user 消息**插在历史之后、本轮用户消息之前）。
 * 包在 `<l4_context>` 里并明确「自动注入、不是新指令」：模型不该把它当成用户在催它。
 */
export function buildAgentTail(opts: BuildSystemPromptOptions = {}): string {
  const parts = buildAgentTailParts(opts)
  if (!parts.length) return ''
  return [
    '<l4_context>',
    '以下是本轮自动注入的可变上下文（每轮刷新）；稳定规则在上方 system 里，不要把它们当成新的用户指令重复执行。',
    ...parts.map((p) => p.text),
    '</l4_context>',
  ].join('\n\n')
}

/**
 * 装配 Agent 系统提示词（带体量闸）。
 * @returns 完整 system prompt（段落间空行分隔）
 */
export function buildAgentSystemPrompt(opts: BuildSystemPromptOptions = {}): string {
  return buildAgentSystemPromptReport(opts).text
}

export interface NoToolPromptInput {
  agentPrompt?: string
  /** 第1件：开场简报（与有工具那条同位、同一把闸） */
  briefingSection?: string
  userProfileSection?: string
  userMemorySection?: string
  /** 行为规则段（同装配序：userMemory 之后 dispatchPeers 之前，两条口不许各排一遍） */
  rulesSection?: string
  /** 派单段（调用方已渲染好的文本，不是 peers 数组 —— 无工具那条历史上就是现成的段） */
  dispatchSection?: string
  geneSection?: string
  capsuleSection?: string
  memorySection?: string
  userPrompt?: string
  checkpoint?: string
}

/**
 * 没有工具那条支路的分段清单。段序与 buildAgentPromptParts 同一份（锁按共享键的相对
 * 顺序比对，两条口不许各排一遍 —— 同一个助手不该在开关两侧拿到不同的人格上下文）。
 * 与有工具那条**故意差两处**，都是旧行为、本卡不动它：
 *  ① 不带工具准则与风格段（那两段是为"必须真的调工具"写的）；
 *  ② 本轮 prompt 是占位文本时仍然带上（有工具那条会跳过），历史如此。
 * 这条支路没有 agent loop，也没有 L4 注入点 —— 动态段保持原位（零行为变化）。
 */
export function buildNoToolPromptParts(i: NoToolPromptInput): PromptPart[] {
  const parts: PromptPart[] = []
  const push = (key: PromptPart['key'], text: string | undefined) => {
    const t = String(text || '').trim()
    if (t) parts.push({ key, text: String(text) })
  }
  push('identity', i.agentPrompt)
  push('briefing', i.briefingSection)
  push('userProfile', i.userProfileSection)
  push('userMemory', i.userMemorySection)
  push('rules', i.rulesSection)
  push('dispatchPeers', i.dispatchSection)
  push('gene', i.geneSection)
  push('capsule', i.capsuleSection)
  push('memory', i.memorySection)
  push('userPrompt', i.userPrompt)
  push('checkpoint', buildCheckpointSection(i.checkpoint))
  return parts
}

/** 同一份装配，多回一份读数（字节/丢了哪段）—— 调用方拿它打日志，不再拼第二遍 */
export function buildAgentSystemPromptReport(opts: BuildSystemPromptOptions = {}): PromptBudgetReport {
  const budgetBytes = Number.isFinite(Number(opts.budgetBytes)) && Number(opts.budgetBytes) > 0 ? Number(opts.budgetBytes) : undefined
  /**
   * 裁剪顺序（用户 2026-11-07 裁定，按真实窗口档位执行）：
   *   ① 非核心工具手册 → 只留核心件
   *   ② 核心手册长段 → 每件只留第一句
   *   ③ 流程层精简 → 收口判据保留、其余压成短句
   *   ④ 仍然超 → 交给 `assembleBudgetedPrompt` 丢可降级段（画像/记忆/检查点…），历史折叠在内核那一侧
   * 人格（identity）、核心工具契约、收口判据、cwd/平台环境的事实**永远不裁** —— 它们不在降级名单里。
   */
  const entries: ToolUsageEntry[] = Array.isArray(opts.toolEntries) && opts.toolEntries.length
    ? opts.toolEntries
    : (opts.tools || []).map((name) => ({ name }))
  /**
   * 变体顺序 = 从最省到最全，**首个装得下的就是结果**（2026-11-07 固定开销治理）：
   *   ① 核心手册（只列常驻 10 件）+ 精简流程 —— 默认骨架，大窗口也走这条，不因"装得下"叠全量；
   *   ② 核心手册只留第一句 + 精简流程；
   *   ③ 核心手册 + 完整流程；
   *   ④ 全量手册 + 完整流程（只有预算特别宽裕才会走到，保留给需要长契约的场景）。
   */
  const variants: Array<{ manual: string; flow: string }> = entries.length
    ? [
      { manual: buildBriefToolManual(entries), flow: flowGuidelines(true, hasGoalTool(entries), delegationToolNames(entries)) },
      { manual: buildTightToolManual(entries), flow: flowGuidelines(true, hasGoalTool(entries), delegationToolNames(entries)) },
      { manual: buildCoreToolManual(entries), flow: flowGuidelines(false, hasGoalTool(entries), delegationToolNames(entries)) },
      { manual: String(opts.toolManual || '').trim() || buildToolManual(entries), flow: flowGuidelines(false, hasGoalTool(entries), delegationToolNames(entries)) },
    ]
    : [
      { manual: '', flow: flowGuidelines(false) },
      { manual: '', flow: flowGuidelines(true) },
    ]
  /**
   * 选档：按顺序取**首个装得下的**（大窗口也走最小骨架，不因「装得下」叠全量手册）；
   * 一个都装不下时取**最小**的那档，再交给 `assembleBudgetedPrompt` 丢可降级段。
   */
  const sizeOf = (v: { manual: string; flow: string }): number => {
    const raw = stableParts(opts, v.manual, v.flow)
    const sepBytes = 2 // 段间 '\n\n'（与 assembleBudgetedPrompt 的缺省 sep 一致）
    return raw.reduce((n, p) => n + (p.text ? new TextEncoder().encode(p.text).length : 0), 0)
      + sepBytes * Math.max(0, raw.length - 1)
  }
  let picked = variants[0]
  if (Number.isFinite(Number(budgetBytes)) && Number(budgetBytes) > 0) {
    const sized = variants.map((v) => ({ v, bytes: sizeOf(v) }))
    const fit = sized.find((x) => x.bytes <= Number(budgetBytes))
    picked = fit ? fit.v : sized.reduce((a, b) => (b.bytes < a.bytes ? b : a)).v
  }
  return assembleBudgetedPrompt(stableParts(opts, picked.manual, picked.flow), { budgetBytes })
}
