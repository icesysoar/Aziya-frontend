/**
 * fs-tools.ts — 文件工作工具：read / write / edit（）
 * ============================================================================
 * 规格对齐 deepseek-harness（packages/fs/tool-fs/*），但**代码自写**（宪法 §1.3 不复刻）：
 *   - read ：带行号前缀 `N: text`、offset/limit 分页、单行 2000 字符截断、输出 50KB 上限、
 *            尾部给出 `(Showing lines a-b of T…)` / `(End of file - total T lines)` 续读提示。
 *   - edit ：**精确字面量替换**（非整文件重写）；old_string 必须唯一（除非 replace_all）；
 *            **要求先 read**（观测策略，防凭记忆盲改）。
 *   - write：创建或整体写入；目标已存在但本进程未读过 → 拒绝（防盲覆盖）。
 *   - 三者都尊重 `ctx.cwd` 沙箱边界（写类越界 → 结构化错误）。
 *
 * 工具结果统一走 `{ __text }` 约定 → agent-loop 直接以该文本作为工具结果回灌（不做 JSON
 * 转义），模型读起来与 dsh 的渲染结果同形。失败一律抛错（由 agent-loop 转 isError 回灌）。
 */

import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
import { agentRootsReady } from './agent-state-root.ts'
import { measureLineChanges } from '../../../src/dev-line-diff.ts'
import { assertPathGuard, assertWithinSandbox, fileVersion, getObserved, markObserved, pathGuardVerdict, resolveInputPath } from '../../../src/core-fs-common.ts'
// 三条边界之二（2026-10-23）：自进化技能必须过验收门禁。写/改两条路都过同一处判据 ——
// 技能每轮都会被当指令注入，所以它落盘前必须判形状/自我授权/指令覆写（判据住 lib/skill-gate.ts）。
import { judgeSkillText, skillDenyText, SKILL_DOC_PATH_RE } from '../../skill/core/skill-gate.ts'
// Trae 吸收第二刀（2026-11-02）：AI 写盘检查点 —— write/edit 落盘前原文件自动留快照（改坏一键回去）。
// 覆盖面诚实边界：shell 命令改的文件不进（拿不到写前旧像）；快照失败不阻断写（保险坏了不拦生活）。
import { snapshotBeforeWrite } from '../../../src/core-fs-checkpoint.ts'
/** 只对 skills/<名>/SKILL.md 生效；其余文件一字不查（不把门禁摊成通用内容审查） */
function assertSkillDocOk(abs: string, text: string): void {
  if (!SKILL_DOC_PATH_RE.test(abs)) return
  const v = judgeSkillText(text, abs)
  if (!v.ok) throw new Error(skillDenyText(v, abs))
}

const READ_DEFAULT_LIMIT = 2000
const READ_MAX_LIMIT = 2000
const READ_MAX_LINE_CHARS = 2000
const READ_MAX_BYTES = 10 * 1024 * 1024
const READ_MAX_OUTPUT_BYTES = 50 * 1024

async function fs(): Promise<typeof import('node:fs/promises')> {
  return import('node:fs/promises')
}

/**
 * ★ 计划模式的写路径重写闸（对齐 Qoder CN 的 `BJe` @24463300 —— 那才是计划模式真正的机械闸，
 * 不是工具黑名单）。规则只有一条：**在计划模式里，除了 plans 目录与 memory 根，没有别的地方可写**，
 * 于是落点被**改写**成 `join(plansDir, basename(target))` 而不是被拒。
 *
 * 两个不那么显然的决定，都写在这儿免得下一个人"顺手修好"：
 *  1. **改写而不是报错**。计划文件本身也是一次 write —— 拦下就等于让模型写不出计划，
 *     而提示词那句「this is the only file you are allowed to edit」会变成假话（宪法 §1.6）。
 *  2. **改写之后不再走 cwd 沙箱**。这不是把边界放开，恰恰相反：落点从「工作目录内的任意处」
 *     被**收窄**到一个我们自己拥有的目录（plans 目录在隐私根，不在项目里）。真按沙箱拦它，
 *     计划模式就自相矛盾了 —— 闸要求它写那里，沙箱不许它写那里，两边都拒绝，回合卡死。
 *
 * ⚠ 动态 import（与 fs-common.ts 头注那条同一纪律）：`plan-store.ts` 带 `node:fs` 与隐私根常量，
 *   本文件会被打进浏览器包，静态引入即 build 崩。判据本身（`redirectWritePath`）是纯函数，
 *   住在 `runtime/agent/plan-store.ts` 一处 —— 这里只搬运，不复写。
 */
/**
 * 这一会话此刻在不在计划模式（改写闸与放行例外都读它）。
 *
 * ⚠ 为什么不直接信 `ctx.plan`：工具那条口 `remote.ts` 的请求体里**没有 plan 这一格**
 * （只带 cwd / perms / sessionId / agentId），所以后端执行 write 时 `ctx.plan` 是 undefined。
 * 只认那一位布尔的结果是：应用主路径（循环在渲染进程、执行在后端）上的每一次写都读成"不在计划模式"
 * ⇒ 「计划模式里只有 plans 目录可写」这条规则**静默不生效**，模型一句 write 直接落进项目里 ——
 * 而界面上那颗钮明明亮着。所以这里按 sessionId 现问那份 manager（唯一主人）。
 *
 * 宿主显式给了 `false` 时**不再去问**：那是循环自己的读数，而它是从同一份 manager 现算的
 * （`agent-loop.ts` 的 `plan:` 那一格），两处答案不可能相反。
 * 没有落点的进程（浏览器里本地执行那一族）不去问 manager —— 那一句 `requireAgentRoots()` 会抛。
 */
async function inPlanWorkState(ctx?: ToolExecutionContext): Promise<boolean> {
  if (ctx?.plan?.active === true) return true
  if (ctx?.plan?.active === false) return false
  if (!agentRootsReady() || !ctx?.sessionId) return false
  const { isPlanModeActive } = await import('../../task/core/task-plan-store.ts')
  return isPlanModeActive(ctx.sessionId)
}

/**
 * 这一会话此刻有哪些工作根。宿主给了就用给的；没给则按 sessionId 现问盘上那一条会话文档 ——
 * 与上面 inPlanWorkState 同一条理由：`remote.ts` 的请求体只带 cwd / sessionId，
 * 任何"读 ctx 里那一格"的后端判据在应用主路径上都是惰性的。
 */
export async function referenceRoots(): Promise<string[]> {
  // 只读参考根（§2.12 兼容：read 可过，write/edit 仍禁）。来源优先级：env AZIYA_REFERENCE_DIRS（逗号/分号/换行分隔） > 内置 DSH 根。
  // 默认内置 DSH 实现检出路径，让 Agent 开箱就能读 DSH 资料而不解锁写；env 覆盖/追加均可。
  const envDirs = process.env.AZIYA_REFERENCE_DIRS
    ? process.env.AZIYA_REFERENCE_DIRS.split(/[,;\n\r]+/).map((d) => d.trim()).filter(Boolean)
    : []
  const builtin = ['E:/WorkBuddy/Agent/deepseek-harness'].map((d) => d.trim()).filter(Boolean)
  const all = [...envDirs, ...builtin].filter((d, i, a) => a.indexOf(d) === i)
  return all
}

export async function sandboxRootsFor(ctx?: ToolExecutionContext): Promise<string[] | string | undefined> {
  const given = Array.isArray(ctx?.roots) ? ctx.roots.filter(Boolean) : []
  if (given.length) return [ctx?.cwd, ...given].filter(Boolean) as string[]
  if (!agentRootsReady() || !ctx?.sessionId) return ctx?.cwd
  try {
    const { SESSIONS_ROOT } = await import('../../../src/core-runtime-data.ts')
    const { readSessionDoc } = await import('../../session/core/session-sessions-store.ts')
    const { getChatSessionWorkspaceRoots } = await import('../../../src/core-workspace-roots.ts')
    const doc = readSessionDoc(SESSIONS_ROOT, ctx.sessionId).doc
    const list = getChatSessionWorkspaceRoots(doc as never).map((r) => r.path).filter(Boolean)
    return list.length ? list : ctx?.cwd
  } catch {
    return ctx?.cwd // 问不到就只认一个根：宁可不放宽，也不放宽到一个读不到的地方
  }
}

export async function planGate(abs: string, ctx?: ToolExecutionContext): Promise<{ abs: string; redirected: boolean; sanctioned: boolean }> {
  if (!(await inPlanWorkState(ctx))) return { abs, redirected: false, sanctioned: false }
  const { redirectWritePath, isUnderRoot, PLANS_DIR } = await import('../../task/core/task-plan-store.ts')
  const next = redirectWritePath(abs, { plansDir: PLANS_DIR })
  // `sanctioned` = 这一格的落点由计划模式自己担保（改写过去的，或本来就在那一个目录里的）。
  // 少了这一维就会自相矛盾：模型按提示词去改**它那一篇计划**（一个 plans 目录内的绝对路径），
  // 闸说"这里合法"，cwd 沙箱说"不在工作目录里"—— 于是重入计划模式后谁都改不动那篇计划。
  return { abs: next.path, redirected: next.redirected, sanctioned: next.redirected || isUnderRoot(next.path, PLANS_DIR) }
}

/** 这条路径是不是我们自己那一个 plans 目录里的（读它不需要 cwd 批准） */
async function underPlansDir(abs: string): Promise<boolean> {
  const { isUnderRoot, PLANS_DIR } = await import('../../task/core/task-plan-store.ts')
  return isUnderRoot(abs, PLANS_DIR)
}

/** 找不到文件时不去翻的那些目录：翻进 node_modules 只会把候选淹在依赖里（而且慢） */
const SUGGEST_SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.venv', '__pycache__', '.next', '.nuxt', '.workbuddy'])
const SUGGEST_MAX_HITS = 3
/**
 * 兜底那一圈有界遍历的预算（2026-10-23 离盘实例上量出来的教训）：
 * 只按「条目数」封顶时，真实仓库里 4000 条**还没扫到 src 深处就花完**了 ——
 * 单元测试那棵三层的临时树把这一格藏得死死的（锁的样本必须取自生产，不是取自我编的形状）。
 * 所以这里改成**时间**封顶（每 128 个条目看一眼钟），并只把**文件**计入预算：
 * 一次失败的读不许比一次成功的读更贵，但也不许在真仓库里必然空手而归。
 */
const SUGGEST_BUDGET_MS = 250
const SUGGEST_MAX_FILES = 20000
const SUGGEST_MAX_DEPTH = 8

/**
 * 从「猜错的路径」本身推几条候选出来直接 stat —— 这一档**不遍历任何东西**，
 * 却正好盖住她那一屏的真实错法：文件名记得、目录记错。
 *   · 少一层：`src/mock/routes-llm.ts` 记成 `mock/routes-llm.ts`
 *   · 多一层 / 重了一层：`knowledge/knowledge/001-x.md`（截图里那六连败就是这个形状）
 *   · 只剩文件名：`tool-perms.ts`
 */
async function derivedCandidates(root: string, abs: string): Promise<string[]> {
  const pathMod = await import('node:path')
  const fsp = await fs()
  const rel = pathMod.relative(root, abs)
  if (!rel || rel.startsWith('..') || pathMod.isAbsolute(rel)) return []
  const parts = rel.split(pathMod.sep).filter(Boolean)
  const outs: string[] = []
  const seen = new Set<string>()
  const tryHit = async (cand: string[]): Promise<void> => {
    if (!cand.length) return
    const joined = pathMod.join(root, ...cand)
    if (seen.has(joined)) return
    seen.add(joined)
    try {
      const st = await fsp.stat(joined)
      if (st.isFile()) outs.push(cand.join('/'))
    } catch { /* 不在，下一条 */ }
  }
  await tryHit(parts)
  // 去掉任意一层目录（最后一段是文件名，不动它）
  for (let i = 0; i < parts.length - 1; i++) await tryHit(parts.filter((_, k) => k !== i))
  // 连续重复的那一层塌掉（`a/a/b` → `a/b`）
  for (let i = 1; i < parts.length - 1; i++) {
    if (parts[i] === parts[i - 1]) await tryHit(parts.filter((_, k) => k !== i))
  }
  if (parts.length > 1) await tryHit([parts[parts.length - 1]])
  return outs.slice(0, SUGGEST_MAX_HITS)
}

/** 有界遍历兜底：派生没命中时，才在工作目录里找同名文件（时间 + 文件数双封顶） */
async function walkForName(root: string, wantLower: string): Promise<string[]> {
  const pathMod = await import('node:path')
  const fsp = await fs()
  const deadline = Date.now() + SUGGEST_BUDGET_MS
  const hits: string[] = []
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }]
  let files = 0
  while (stack.length && hits.length < SUGGEST_MAX_HITS) {
    const { dir, depth } = stack.pop() as { dir: string; depth: number }
    let items: Array<{ name: string; isDirectory(): boolean }>
    try { items = await fsp.readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const it of items) {
      if (hits.length >= SUGGEST_MAX_HITS) break
      // ⚠ 封顶必须放在**每个条目**上：放在「命中之后」等于只对匹配的那些条目看钟 ——
      // 离盘实例实测那样一次失败读花了 1.0s（250ms 的预算形同虚设）。
      if (Date.now() > deadline) return hits
      if (it.isDirectory()) {
        if (!SUGGEST_SKIP.has(it.name) && depth < SUGGEST_MAX_DEPTH) stack.push({ dir: pathMod.join(dir, it.name), depth: depth + 1 })
        continue
      }
      if (++files > SUGGEST_MAX_FILES) return hits
      if (it.name.toLowerCase() !== wantLower) continue
      hits.push(pathMod.relative(root, pathMod.join(dir, it.name)).split(pathMod.sep).join('/'))
      if (hits.length >= SUGGEST_MAX_HITS) break
    }
  }
  return hits
}

/**
 * 「文件不存在」那句后面的**同名候选**（2026-10-23 接管实测：她 131 张失败卡里有 12 张是
 * 猜路径猜出来的「文件不存在」，是修掉两大类之后的第一名）。
 *
 * 为什么值得加这一格：猜错路径的模型看不见**真落点**，于是换一种猜法再试一次 —— 一次回合里
 * 连错三四条是常态（截图那一屏就是这个形状）。给三条候选，比让她自己 glob 一轮省一整轮。
 *
 * 三条边界：① **只在沙箱根里找**（没有 cwd 就一个字都不猜 —— 那等于为一次失败去遍历整块盘）；
 * ② 先走「从猜错的路径本身派生 + 直接 stat」这一档（零遍历，盖住真实错法），
 *    派生不中才走有界遍历（时间与文件数双封顶，跳开依赖目录）；
 * ③ 只改**措辞**不改判定：文件确实不存在仍然抛错，`文件不存在：` 那句原样在前。
 */
async function notFoundHint(abs: string, cwd?: string): Promise<string> {
  const root = String(cwd || '').trim()
  if (!root) return '。这一会话没设工作目录，先用 glob 按名字找（pattern 传文件名）'
  const pathMod = await import('node:path')
  const base = pathMod.basename(abs)
  if (!base) return ''
  let hits = await derivedCandidates(root, abs)
  if (!hits.length) hits = await walkForName(root, base.toLowerCase())
  if (!hits.length) return `。工作目录里没有同名文件 —— 别接着猜，用 glob 按名字找（pattern "${base}"）`
  return `。工作目录里能找到同名文件：${hits.map((h) => `「${h}」`).join('、')} —— 换成这一条再读，别继续猜`
}

/**
 * 这条路径在不在**我们自己的隐私根**里（`~/.aziya`：知识库 knowledge/、任务书 tasks/、记忆、会话）。
 *
 * 为什么读它不该要 cwd 批准（2026-10-23 接管实战，夏梓亚那一屏「执行工具 6 次 失败 × 6」）：
 * 会话工作目录是仓库 `<workspace>/openaziya`，而应用把知识库指在 `~/.aziya/knowledge/` 并让她去读
 * —— 于是 read 每一篇都吃「沙箱拒绝：不在工作目录内」。同一条路径交给 glob 却**放行**
 * （实测列出 4402 个文件）：闸只拦 read 不拦 glob，等于「列得出、读不到」，模型只能反复换路径猜。
 * 放宽的只有**读**：写与改仍然只认 cwd（外加计划模式那一条改写闸），
 * 而 glob / grep 本来就不查这一维 —— 所以这一格没有放出任何新的可见面。
 */
async function underPrivateRoot(abs: string): Promise<boolean> {
  if (!agentRootsReady()) return false
  const { PRIVATE_ROOT } = await import('./agent-state-root.ts')
  if (!PRIVATE_ROOT) return false
  const { isUnderRoot } = await import('../../task/core/task-plan-store.ts')
  return isUnderRoot(abs, PRIVATE_ROOT)
}

/** read — 读文本文件（带行号 / 分页 / 截断提示） */
export const readTool: AgentTool = {
  name: 'read',
  description:
    'Read a UTF-8 text file. Returns lines prefixed with their 1-based line number, and supports paging with ' +
    'offset/limit (default limit 2000). Use this tool — not shell commands like cat/sed/type — to inspect files. ' +
    'Read a file before editing it: edit/write require the file to have been read in this session.',
  parameters: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: '绝对路径，或相对工作目录的路径' },
      offset: { type: 'number', description: '起始行号（1 基，默认 1）' },
      limit: { type: 'number', description: '最多返回行数（默认 2000，上限 2000）' },
    },
    required: ['file_path'],
  },
  // : 只读工具 → 允许同轮并行（多个 read 并发跑）
  concurrencySafe: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const abs = await resolveInputPath(String(args.file_path ?? ''), ctx?.cwd)
    // 本文件头注第 10 行早就写明「三者都尊重 ctx.cwd 沙箱边界」，但 read 漏了这道 ——
    // 实测无批准、无 cwd 的 read 能读出 C:\Users\<u>\.ssh\config（2026-09-27 工具矩阵）。
    // ⚠ 代价如实写明：补上这道断言之后，**沙箱外的文本读取没有缺省出口**
    //（`read_text_file` 这件根本不存在，别信任何这么说的人）—— 只剩会话「完全权限」档
    // （perms.fullAccess，实测可解除）、bash / run_python（危险件，要批准），
    // 以及下面 2026-10-24 那条「显式区域」。
    // 是否再补一件「沙箱外读 + 要批准」与 read_image 对齐 = 任务账 待裁定（未做）。
    //
    // 唯一的放行例外是 plans 目录里的**自己那份计划**（）。为什么必须放：计划模式让模型
    // 把计划写进 `.aziya/plans/<slug>.md`，而那句「先读它、再改它」是这一屏的正当用法 ——
    // 目录在项目之外，沙箱会把它一起挡掉，于是重入计划模式时唯一能读的东西读不到。
    // 这不算放宽：那个目录里只放我们自己生成的计划文件，而且它是**写**的目标（写仍然只限那里）。
    // 2026-10-24（路径闸吸收之后）：**显式区域**是唯一的新出口 —— 用户把某个目录配进
    // path-guard 的 zones（read-only 及以上），就是「批准读这里」；那种路径不再被工作目录
    // 沙箱二次拦回（否则设置页里那格区域对 read 永远是死配置）。没配区域的路径照旧守
    // 工作区根边界 —— 那道有意保留的安全边界没拆：缺省状态下沙箱外仍无工具级出口。
    if (!(await underPlansDir(abs)) && !(await underPrivateRoot(abs))) {
      const guard = await pathGuardVerdict(abs, 'read')
      if (guard && guard.zone) {
        if (!guard.ok) throw new Error(guard.reason || `路径闸拒绝读取："${abs}"`)
      } else {
        await assertWithinSandbox(abs, await sandboxRootsFor(ctx), 'read', await referenceRoots())
        // 路径闸（四级）：策略未配置 = 零行为变化；blocked 档连读都拦
        await assertPathGuard(abs, 'read')
      }
    }
    const fsp = await fs()
    let buf: Buffer | string
    try {
      const st = await fsp.stat(abs)
      if (st.isDirectory()) throw new Error(`"${abs}" 是目录，不是文件（用 glob 列出目录内容）`)
      if (st.size > READ_MAX_BYTES) throw new Error(`文件过大（${st.size} 字节 > 10MB），请用 grep 检索或换小文件`)
      buf = await fsp.readFile(abs, 'utf8')
    } catch (e) {
      const code = (e as { code?: string })?.code
      if (code === 'ENOENT') throw new Error(`文件不存在：${abs}${await notFoundHint(abs, ctx?.cwd)}`, { cause: e })
      throw e
    }
    markObserved(abs, await fileVersion(abs))

    const all = String(buf).split(/\r\n|\n|\r/)
    const total = all.length
    const offset = Math.max(1, Math.floor(Number(args.offset) || 1))
    const limit = Math.min(READ_MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit) || READ_DEFAULT_LIMIT)))
    if (offset > total) throw new Error(`offset ${offset} 超出文件末尾（共 ${total} 行）`)
    const slice = all.slice(offset - 1, offset - 1 + limit)

    const out: string[] = []
    let bytes = 0
    let shown = 0
    for (let i = 0; i < slice.length; i++) {
      let line = slice[i]
      if (line.length > READ_MAX_LINE_CHARS) line = line.slice(0, READ_MAX_LINE_CHARS) + ` ... (line truncated to ${READ_MAX_LINE_CHARS} chars)`
      const rendered = `${offset + i}: ${line}`
      bytes += Buffer.byteLength(rendered, 'utf8') + 1
      if (bytes > READ_MAX_OUTPUT_BYTES) break
      out.push(rendered)
      shown++
    }
    const from = offset
    const to = offset + shown - 1
    const tail =
      to >= total
        ? `(End of file - total ${total} lines)`
        : `(Showing lines ${from}-${to} of ${total}. Use offset=${to + 1} to continue.)`
    return { __text: `${out.join('\n')}\n\n${tail}` }
  },
}

/**
 * 工具级沙箱升级的**声明参数**（，对齐 DSH `fs-escalation-approved` / `fs-same-mode`）：
 * 只有 write / edit 这两件带落点的写工具吃它（read/glob/grep 不声明 —— 它们没有越界写入可言）。
 * 两个键都**不进 required**：不声明 = 存量行为（越界照旧被执行器那道沙箱拒掉，文案一字不改），
 * 声明了才谈得上「同档直通 / 升档问一次」。判据不住这里 —— 解析与三档判定在
 * `runtime/agent/sandbox-escalation.ts` 一份，这一处只负责让模型看得见这两格。
 * 一份常量而不是两处各抄一遍：同一个能力只许有一处描述源。
 */
const SANDBOX_DECL_PARAMS = {
  sandbox_permissions: {
    type: 'string',
    enum: ['read-only', 'workspace-write', 'danger-full-access'],
    description:
      '本次写入需要的沙箱档（可选）。目标在工作目录内时无需声明；'
      + '目标越界时必须声明，否则按沙箱拒绝。danger-full-access 表示放开到全盘，须同时给 justification。',
  },
  justification: {
    type: 'string',
    description: '一句话说明为什么需要这一档（升档时必填，会原样给人看）。',
  },
}

/** write — 创建或整体写入（已存在且未读过 → 拒绝，防盲覆盖） */
export const writeTool: AgentTool = {
  name: 'write',
  description:
    'Create a new file, or overwrite an existing one with the given content. Parent directories are created as needed. ' +
    'An existing file must have been read first in this session, otherwise the write is rejected. ' +
    'For partial changes prefer edit (exact string replacement) over rewriting the whole file.',
  parameters: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: '绝对路径，或相对工作目录的路径' },
      content: { type: 'string', description: '完整文件内容（可为空字符串）' },
      ...SANDBOX_DECL_PARAMS,
    },
    required: ['file_path', 'content'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const requested = await resolveInputPath(String(args.file_path ?? ''), ctx?.cwd)
    // ★ 计划模式的重写闸在这里，**在沙箱之前**：落点先被收窄进 plans 目录，才谈得上那条边界
    //（见 planGate 的注释第 2 条 —— 反过来就是闸与沙箱互相否决，回合卡在「写不出计划」上）。
    const gate = await planGate(requested, ctx)
    const abs = gate.abs
    if (!gate.sanctioned) {
      // allowance：内核批准过这一次越界（escalated）或会话本来就是全盘档（sessionMode）时放过，
      // 两个都没给就是存量的沙箱拒绝 —— 拒绝文案一字不改（红线）。
      await assertWithinSandbox(abs, await sandboxRootsFor(ctx), 'write', undefined, {
        escalated: ctx?.escalationGranted === true, sessionMode: ctx?.sandboxMode,
      })
      // 路径闸（四级）：计划 sanctioned 的落点同过闸 —— plans 目录在位时按区域档裁决，
      // 策略未配置 = 零行为变化
      await assertPathGuard(abs, 'write')
    }
    const content = args.content == null ? '' : String(args.content)
    // 先过门再落盘（连"覆盖一份坏技能"也拦住）：技能是会被注入的指令，不是普通笔记
    assertSkillDocOk(abs, content)
    const fsp = await fs()
    const before = await fileVersion(abs)
    if (before !== null) {
      const seen = getObserved(abs)
      if (!seen) throw new Error(`cannot modify "${abs}": file has not been read — 先 read 该文件，再重试写入`)
      if (seen.version !== before) throw new Error(`cannot modify "${abs}": file changed since it was read — 重新 read 后再试`)
    }
    const pathMod = await import('node:path')
    await fsp.mkdir(pathMod.dirname(abs), { recursive: true })
    // 行变更要在**覆盖之前**拿旧像：写完再读就没有 before-image 了，
    // 而「覆盖了什么」恰恰是用户唯一想知道的那件事（新建时 prior=null ⇒ 只算增）。
    const prior = before === null ? null : await fsp.readFile(abs, 'utf8')
    // 落盘前留快照（Trae 吸收②）：覆盖/新建两条路都进索引，恢复口在 fs-checkpoint.restoreCheckpoint
    await snapshotBeforeWrite(abs, prior, { sessionId: ctx?.sessionId })
    await fsp.writeFile(abs, content, 'utf8')
    markObserved(abs, await fileVersion(abs))
    return {
      __text: `${before === null ? 'Created' : 'Updated'} file ${abs} (${Buffer.byteLength(content, 'utf8')} bytes)`
        // 改写这件事必须说出来（§1.6）：模型若以为它落在项目里，就会向人汇报「已经改了 src/x.ts」，
        // 而盘上其实只多了一篇计划。路径两个都给，它才知道自己原本要去哪儿。
        + (gate.redirected
          ? ` — plan mode redirected this write here from ${requested}; the plans directory is the only writable target in this work state.`
          : ''),
      __diff: measureLineChanges(prior, content),
    }
  },
}

/** edit — 精确字面量替换（要求唯一匹配 + 先读后改） */
export const editTool: AgentTool = {
  name: 'edit',
  description:
    'Replace an exact string in a file. old_string must be unique in the file unless replace_all is true; ' +
    'include enough surrounding context to make it unique. The file must have been read first in this session. ' +
    'Prefer this over write for partial changes.',
  parameters: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: '绝对路径，或相对工作目录的路径' },
      old_string: { type: 'string', description: '要被替换的原文（须与文件内容逐字符一致）' },
      new_string: { type: 'string', description: '替换后的新文本' },
      replace_all: { type: 'boolean', description: '替换全部出现（默认 false，即要求唯一匹配）' },
      ...SANDBOX_DECL_PARAMS,
    },
    required: ['file_path', 'old_string', 'new_string'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    const requested = await resolveInputPath(String(args.file_path ?? ''), ctx?.cwd)
    // ★ 与 write 同一条重写闸（Qoder CN `BJe` 改的是**写路径**这一族，write / edit 都算）
    const gate = await planGate(requested, ctx)
    const abs = gate.abs
    if (!gate.sanctioned) {
      // 与 write 同一条 allowance（越界未获准 ⇒ 照旧抛那句原文案）
      await assertWithinSandbox(abs, await sandboxRootsFor(ctx), 'edit', undefined, {
        escalated: ctx?.escalationGranted === true, sessionMode: ctx?.sandboxMode,
      })
      // 路径闸（四级，与 write 同一族——编辑即写入）
      await assertPathGuard(abs, 'write')
    }
    const oldStr = String(args.old_string ?? '')
    const newStr = String(args.new_string ?? '')
    if (!oldStr) throw new Error('old_string 不能为空')
    if (oldStr === newStr) throw new Error('old_string 与 new_string 相同，无需修改')

    const before = await fileVersion(abs)
    if (before === null) {
      // 计划模式里改写之后常见的一句：项目里的原文没被搬进 plans 目录（改写改的是**落点**，
      // 不复制内容）。这里不猜它想编辑什么，只把两条真路说清楚（§1.6：失败要说出怎么改）。
      if (gate.redirected) {
        throw new Error(
          `plan mode redirected this edit to ${abs}, but that file is not there — the plans directory holds only plan files. `
          + `To revise the plan: read ${abs} first, or write it if it does not exist yet. Do not edit project files while plan mode is active.`,
        )
      }
      throw new Error(`文件不存在：${abs}`)
    }
    const seen = getObserved(abs)
    if (!seen) throw new Error(`cannot modify "${abs}": file has not been read — 先 read 该文件，再重试编辑`)
    if (seen.version !== before) throw new Error(`cannot modify "${abs}": file changed since it was read — 重新 read 后再试`)

    const fsp = await fs()
    const text = await fsp.readFile(abs, 'utf8')
    const parts = text.split(oldStr)
    const occurrences = parts.length - 1
    if (occurrences === 0) throw new Error(`old_string 未在文件中找到（注意缩进与换行须逐字符一致）`)
    const replaceAll = args.replace_all === true || args.replace_all === 'true'
    if (occurrences > 1 && !replaceAll) {
      throw new Error(`old_string 在文件中出现 ${occurrences} 次（要求唯一）——请提供更长的上下文，或设置 replace_all=true`)
    }
    const next = parts.join(newStr)
    // 改出来的那份同样要过门：把一份合法技能改成自我授权/夹带覆写句，也是同一条边界
    assertSkillDocOk(abs, next)
    // 落盘前留快照（Trae 吸收②）：与 write 同一条保险 —— 编辑前的原文件可一键回
    await snapshotBeforeWrite(abs, text, { sessionId: ctx?.sessionId })
    await fsp.writeFile(abs, next, 'utf8')
    markObserved(abs, await fileVersion(abs))
    return {
      __text: (replaceAll
        ? `All ${occurrences} occurrences were replaced in ${abs}`
        : `The file ${abs} has been updated successfully.`)
        // 与 write 同一句：换过落点就要说出来，否则模型会向人汇报"项目里那个文件改好了"
        + (gate.redirected ? ` (plan mode: redirected from ${requested}; in this work state only the plans directory is writable.)` : ''),
      // 改前改后两份全文此刻都在手上 —— 行数与正文只有在这里一趟算得准（外层拿不到旧像）
      __diff: measureLineChanges(text, next),
    }
  },
}
