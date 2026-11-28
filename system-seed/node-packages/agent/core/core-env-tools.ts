/**
 * env-tools.ts —— 让助手自己问得出「这台机器的运行环境配了没、缺哪样、去哪儿配」（）
 *
 * 形状读实自 Trae CN 那对 `initializeRuntimeEnvironment` / `checkRuntimeEnvInitializeStatus`
 * （装机取证 `ai_agent.dll` 偏移 162329536 / 162329688）：它把"环境就绪与否"做成一条**可轮询的读数**，
 * 而不是等人去猜某条命令为什么报 ENOENT。**本件只做只读那一半** —— "自动装"属危险能力，
 * 要单独授权（这张卡上写明了），这里一个进程都不起。
 *
 * ⚠ 读数只取 `src/lib/dev-env-store.ts` 那份**盘上镜像**。另一份 `src/lib/dev-env.ts` 的
 * `getDevEnvConfig()` 住在 `localStorage`，而工具执行口 `/api/agent/tool` 跑在 Node 里 ——
 * 拿它做读数会永远回"什么都没配"，那是把读错源的假话端给模型与人（`dev-env-store.ts` 文件头
 * 也写了它**只允许被动态 import**，静态进前端可达图会让 vite build 失败）。
 */
import type { AgentTool, ToolExecutionContext } from '../../tool/core/tool-registry.ts'
export interface RuntimeEnvSelection { pythonPath: string; nodePath: string }
export type ExistsImpl = (p: string) => boolean

const KINDS = ['python', 'node'] as const

/**
 * 把一份选择读成人话。**纯函数 + 注入 `exists`**：判据要能在没有真盘的进程里测，
 * 也不许为了测试去 stat 别人机器上的路径。
 * 空串 = 「跟随系统」是**一条真实的读数**（PATH 兜底），不是"没配所以不知道"——两种说法在锁里分开钉。
 */
export function formatRuntimeEnvReadout(
  sel: RuntimeEnvSelection,
  exists: ExistsImpl,
  whereToFix = '设置页「开发环境」',
): { text: string; missing: string[] } {
  const lines: string[] = []
  const missing: string[] = []
  for (const kind of KINDS) {
    const p = String(kind === 'python' ? sel.pythonPath : sel.nodePath || '').trim()
    if (!p) { lines.push(`${kind}: 跟随系统（没点具体路径，走 PATH 兜底）`); continue }
    let ok = false
    try { ok = exists(p) === true } catch { ok = false }
    if (!ok) { missing.push(kind); lines.push(`${kind}: ${p} —— 盘上没有这一条（去${whereToFix}换成真存在的路径，或清空改回跟随系统）`) }
    else lines.push(`${kind}: ${p} —— 在盘上`)
  }
  const head = missing.length
    ? `运行环境读数：${missing.length} 样配了路径但找不到（${missing.join('、')}）。`
    : '运行环境读数：配了的路径都在盘上。'
  return { text: `${head}\n${lines.join('\n')}`, missing }
}

/**
 * 工作区那一面的读数（量到的一条真缺口，做法与它不同：这里**不改判**，只把判据的输入报出来）。
 *
 * 为什么要这一句：`fs-tools` 那三道 `assertWithinSandbox(abs, await sandboxRootsFor(ctx), op)` 拦得住，
 * 但"这次到底给了哪几个根"模型与人一侧都读不到 —— 于是外部口写一个界面加过的附加目录被拒时，
 * 唯一线索是那半句 `沙箱拒绝：…不在本会话的任何一个工作目录内`，而没人知道"这次带来的"里有几个目录。
 * ⚠ 措辞刻意说成**这次调用带进来的输入**而不是"可写清单"：真正的判定在 `sandboxRootsFor` 那一份里
 * （它还会去读会话档，并且有一堆豁免），在这一处复述那份规则就是造第二份判据（审计 小节 25 刚为这件事否掉一条做法）。
 */
export interface WorkspaceFacts { cwd?: string; roots?: string[]; sessionId?: string }

export function formatWorkspaceReadout(f: WorkspaceFacts): string {
  const cwd = String(f.cwd || '').trim()
  const extra = (f.roots || []).map((r) => String(r || '').trim()).filter(Boolean)
  const sid = String(f.sessionId || '').trim()
  if (!cwd && !extra.length) {
    return '工作区读数：这条口**没带工作目录也没带附加根** —— 写盘类工具这一轮不受目录限制（沙箱此刻没有承载物）。'
  }
  const head = cwd ? `工作目录 = ${cwd}` : '工作目录：这条口没带进来'
  // ⚠ 这一段只说"**这次直接带了**什么"，不说"能写到哪"：执行器那侧的 `sandboxRootsFor` 还会按
  // sessionId 去会话档里读那份工作区根清单（离盘实测：外部口不转发 `roots`，而写/改照样认得到
  // 界面上加的那几个附加目录）。把"没带"讲成"只有一个根"就是一条假读数。
  const how = sid
    ? `（真正的根清单由执行器按 sessionId=${sid} 去会话档里读，读到几个算几个）`
    : '（没有 sessionId 可问 ⇒ 执行器那侧只会用工作目录这一个根）'
  const tail = extra.length
    ? `这条口直接带了附加根 ${extra.length} 个：${extra.join(' · ')}`
    : `这条口没直接带附加根${' —— 不代表只有一个根' + how}`
  return `工作区读数（报的是**这次调用直接带进来的输入**，判定与根清单都在执行器那侧）：${head}；${tail}。`
}

/** check_runtime_env —— 只读那一半（不安装、不执行、不起进程） */
export const checkRuntimeEnvTool: AgentTool = {
  name: 'check_runtime_env',
  description:
    'Report which Python / Node.js paths this workstation is configured to use, whether each configured path ' +
    'exists on disk, and where to change it. It also reports the workspace inputs carried by THIS call ' +
    '(working directory plus any extra roots passed in), which is what the sandbox of write/edit tools is anchored on. ' +
    'Read-only: it installs nothing and runs nothing. Use it before ' +
    'concluding that a missing interpreter is a bug in the app.',
  parameters: { type: 'object', properties: {} },
  concurrencySafe: true,
  async execute(_args: Record<string, unknown>, ctx?: ToolExecutionContext) {
    // 工作区那一面**先算且独立成段**：它只吃这次调用带进来的输入（`ctx.cwd` / `ctx.roots`），
    // 不需要读盘 ⇒ 运行环境那份镜像读不到的时候，这一段照样是真的（合并成一条 fallback 就会把
    // 一个有效读数一起说成"读不到"）。
    const ws = formatWorkspaceReadout({ cwd: ctx?.cwd, roots: ctx?.roots, sessionId: ctx?.sessionId })
    try {
      const store = await import('../../../src/dev-env-store.ts')
      const sel = await store.readDevEnvSelection()
      const fsMod = await import('node:fs')
      return { __text: `${formatRuntimeEnvReadout(sel, (p) => fsMod.existsSync(p)).text}\n${ws}` }
    } catch (e) {
      // 浏览器侧执行 / 读盘失败：说得清"这一面读不到"，不拿空读数冒充"什么都没配"
      return { __text: `读不到运行环境读数（这一执行面拿不到盘上镜像：${String((e as Error)?.message || e)}）—— 请在后端/桌面侧问这一件，别据此判定环境没配\n${ws}` }
    }
  },
}
