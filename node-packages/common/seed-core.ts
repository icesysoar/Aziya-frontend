/**
 * src/node-packages/common/seed-core.ts — Seed (rgthree) 的唯一一份求值与登记（用户 2026-10-03：三颗同名种子节点样式/功能不一，要合并成统一的一个）。
 * 从 minimax-h3-blueprint/flow-run.ts 搬到通用件：它是通用件，实现住在某个家族文件里就是把「谁都能用」挂在某个使用者目录下。
 * 求值（rgthree 同款，四档 = ComfyUI 标准 control_after_generate）：randomize 每次新随机数；increment/decrement 在上次排队实际值上 ±1（本进程没跑过用面板值）；
 * fixed 恒用面板值。求值即登记为「上次排队的种子」（入队才固化）。按 nodeId 登记这一轮实际值 —— randomize 二次求值会出两个不同随机数，界面一个、进图另一个。
 */

/**
 * 这一族合并前的全部声明名。与 `src/lib/node-type-names.ts` 的 LEGACY 表互相对账
 * （锁 seed-one-implementation 逐条断言）：迁移表少一条，那张图上的这颗就变成
 * 「未注册类型」而画不出来（那一族）；这份名单多一条，就是有个旧名已经没人用了还挂着。
 */
export const LEGACY_SEED_TYPES: readonly string[] = [
  'minimax-h3/seed',
  'krea2r/Seed',
  'qwen21r/Seed',
]

/** 2^50：ComfyUI 的 INT 控件上限，也是 rgthree 骰子的取值域（三处旧实现同值，合并后只这一处） */
export const SEED_MAX = 1125899906842624

export type SeedControl = 'randomize' | 'increment' | 'decrement' | 'fixed'

/** 下拉的四个档位（板块与契约共用这一份，两处长两份迟早少一项） */
export const SEED_CONTROLS: readonly SeedControl[] = ['randomize', 'increment', 'decrement', 'fixed']

/**
 * 没写 control 时算哪一档 —— **契约声明的那一格**（`data.defaults.control`）。
 * 这条判据是这次合并改到的行为：旧实现把「认不出」和「没给」一律落到 fixed，于是
 * 千问复刻页那颗只有 `seed` 的节点（源图 inventory 实测 widgets 就一项）明明声明的是
 * 「队列执行后 = 随机」，实际每轮重跑同一个数 —— 而板块上的下拉显示的是「随机」。
 * 界面说的与实际做的相反，两种下一步动作也相反（一个以为每轮换新，一个以为恒定）。
 */
export const SEED_DEFAULT_CONTROL: SeedControl = 'randomize'

/** 旧三按钮时代的遗留档位名（画布快照里可能还躺着）→ 标准四档 */
const LEGACY_CONTROL_ALIASES: Record<string, SeedControl> = {
  'randomize each time': 'randomize',
  'new fixed random': 'fixed',
  'use_last_queued_seed': 'fixed',
  'use last queued seed': 'fixed',
}

let lastQueuedSeed: number | null = null

/** 读「上次排队的种子」（null = 本进程还没跑过任何种子求值 —— 不拿 0 冒充「跑过一次」） */
export function getLastQueuedSeed(): number | null {
  return lastQueuedSeed
}

const resolvedSeeds = new Map<string, number>()

/** 执行器求值后登记（nodeId → 本轮实际入队的种子）。坏 id / 非有限数一律不收，不悄悄造一个键。 */
export function rememberResolvedSeed(nodeId: unknown, seed: number): void {
  if (nodeId === undefined || nodeId === null) return
  if (!Number.isFinite(seed)) return
  resolvedSeeds.set(String(nodeId), seed)
}

/** 编译层取用：没登记过就返回 undefined（调用方必须留着原值，不拿 0 冒充「算过了」） */
export function resolvedSeedOf(nodeId: unknown): number | undefined {
  if (nodeId === undefined || nodeId === null) return undefined
  return resolvedSeeds.get(String(nodeId))
}

/** 骰子：一个落在 [0, SEED_MAX) 的整数（板块上「立即换一个随机数」与 randomize 档同一出处） */
export function randomSeedValue(): number {
  return Math.floor(Math.random() * SEED_MAX)
}

/** 认档位：标准四档 + 旧按钮名；**认不出与没给一律走声明的缺省档**（见 SEED_DEFAULT_CONTROL 上方注释） */
export function normalizeSeedControl(v: unknown): SeedControl {
  const s = String(v ?? '').trim().toLowerCase()
  if (!s) return SEED_DEFAULT_CONTROL
  if (SEED_CONTROLS.includes(s as SeedControl)) return s as SeedControl
  const alias = LEGACY_CONTROL_ALIASES[s]
  if (alias) return alias
  return SEED_DEFAULT_CONTROL
}

function asInt(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : 0
}

/**
 * Seed (rgthree)：面板值 + 控制档 → 这一轮实际用的 SEED。
 * 求值即记为「上次排队的种子」（人机两侧都过这里：浏览器 Board 与后端 /api/run/node）。
 */
export function seedValueOf(wv: Record<string, unknown> = {}): { SEED: number } {
  const control = normalizeSeedControl(wv?.control)
  const base = asInt(wv?.seed)
  let out: number
  if (control === 'randomize') {
    out = randomSeedValue()
  } else if (control === 'increment') {
    out = (lastQueuedSeed ?? base) + 1
  } else if (control === 'decrement') {
    out = (lastQueuedSeed ?? base) - 1
  } else {
    out = base
  }
  lastQueuedSeed = out
  return { SEED: out }
}
