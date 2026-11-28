/**
 * fs-checkpoint.ts — AI 写盘检查点（Trae 吸收第二刀，2026-11-02）
 * ============================================================================
 * 一句话：agent 每次 write/edit 落盘前，原文件自动留一份快照，改坏了一键回去。
 *
 * 数据形态（真相源只有这一处）：
 *   `<隐私根>/checkpoints/index.jsonl`   —— 索引，一行一条 JSON 追加（只追加不改历史）
 *   `<隐私根>/checkpoints/<yyyyMMdd>/<纳秒>-<basename>` —— 内容副本
 * 索引行：{ at, kind:'modify'|'create', path, backup:string|null, bytes, sessionId? }
 *
 * 语义三条（判据在 tests/unit/fs-checkpoint.test.ts）：
 *   ① modify（目标已存在）→ 落副本 + 索引；create（目标不存在）→ 无副本，索引记 create；
 *   ② restoreCheckpoint：modify = 把副本内容写回目标；create = 删除目标（回到不存在）；
 *   ③ **保险坏了不拦生活**：快照任何失败只返回 {ok:false}，绝不抛 —— 写路径零阻断
 *      （检查点是增益项，与画像段「绝不阻断发送」同口径；fail-closed 是沙箱那条线的事）。
 *
 * 诚实边界（§1.6：不夸大覆盖面）：
 *   - 覆盖 = fs-tools 的 write / edit 两条工具路径；**shell 命令改的文件不进检查点**
 *     （命令的副作用面无法在写前拿到旧像，硬拦等于把所有命令拖进快照成本，第一刀不做）。
 *   - 索引只追加不裁剪 —— 磁盘回收走后设的人工清理，本模块不做自动删除（不替人编策略）。
 *
 * 落点常量住 runtime-data.ts（宪法 §4：数据路径只在一处定义）；测试经 setCheckpointRoot 注入。
 */

export interface CheckpointEntry {
  at: number
  kind: 'modify' | 'create'
  path: string
  /** modify 才有：内容副本的绝对路径；create 恒 null */
  backup: string | null
  /** 快照正文的 UTF-8 字节数（create 恒 0） */
  bytes: number
  sessionId?: string
}

export type SnapshotResult = { ok: true } | { ok: false; error: string }

/** 检查点根（模块级注入点，默认懒取 runtime-data 的 AGENT_CHECKPOINT_ROOT —— 后端单侧） */
let rootOverride: string | null = null

/** 测试/多根场景用：显式指定检查点根（传 null 回默认） */
export function setCheckpointRoot(root: string): void {
  rootOverride = root
}

/** 测试用：恢复默认根 */
export function resetCheckpointRoot(): void {
  rootOverride = null
}

async function checkpointRoot(): Promise<string> {
  if (rootOverride) return rootOverride
  const { AGENT_CHECKPOINT_ROOT } = await import('./core-runtime-data.ts')
  return AGENT_CHECKPOINT_ROOT
}

async function fsps(): Promise<typeof import('node:fs/promises')> {
  return import('node:fs/promises')
}

async function pathMod(): Promise<typeof import('node:path')> {
  return import('node:path')
}

function indexFile(root: string): string {
  return `${root}/index.jsonl`
}

/** 解析一行索引（坏行跳过 —— 手改过的行不炸读数，与 board.md 三方比对同精神） */
function parseLine(line: string): CheckpointEntry | null {
  try {
    const v = JSON.parse(line) as CheckpointEntry
    if (v && typeof v === 'object' && (v.kind === 'modify' || v.kind === 'create') && typeof v.path === 'string') return v
    return null
  } catch {
    return null
  }
}

/**
 * 写前快照：prior = 目标当前正文（不存在传 null）。
 * 全程吞错（返回 ok:false），调用方（fs-tools 的 write/edit）不需要 try。
 */
export async function snapshotBeforeWrite(
  absPath: string,
  prior: string | null,
  opts: { sessionId?: string; now?: () => number } = {},
): Promise<SnapshotResult> {
  try {
    const root = await checkpointRoot()
    const path = await pathMod()
    const fs = await fsps()
    const now = opts.now ? opts.now() : Date.now()
    await fs.mkdir(root, { recursive: true })
    let backup: string | null = null
    let bytes = 0
    if (prior !== null) {
      // 副本名：纳秒时刻 + 目标 basename（同毫秒多次写不撞名；同名文件按时间排可读）
      const stamp = `${now}-${process.hrtime.bigint().toString(36)}`
      const dayDir = path.join(root, new Date(now).toISOString().slice(0, 10).replace(/-/g, ''))
      await fs.mkdir(dayDir, { recursive: true })
      backup = path.join(dayDir, `${stamp}-${path.basename(absPath)}`)
      await fs.writeFile(backup, prior, 'utf8')
      bytes = Buffer.byteLength(prior, 'utf8')
    }
    const entry: CheckpointEntry = {
      at: now,
      kind: prior === null ? 'create' : 'modify',
      path: absPath,
      backup,
      bytes,
      ...(opts.sessionId ? { sessionId: opts.sessionId } : {}),
    }
    await fs.appendFile(indexFile(root), `${JSON.stringify(entry)}\n`, 'utf8')
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

/** 读索引（坏行跳过；可按 path 过滤） */
export async function listCheckpoints(filter?: { path?: string }): Promise<CheckpointEntry[]> {
  try {
    const root = await checkpointRoot()
    const fs = await fsps()
    const raw = await fs.readFile(indexFile(root), 'utf8')
    const out: CheckpointEntry[] = []
    for (const line of raw.split('\n')) {
      const e = parseLine(line.trim())
      if (!e) continue
      if (filter?.path && e.path !== filter.path) continue
      out.push(e)
    }
    return out
  } catch {
    // 索引不存在 / 不可读 = 还没有任何检查点（首次使用零门槛）
    return []
  }
}

/**
 * 恢复一条检查点：modify = 副本内容写回目标；create = 删除目标（回到「AI 动手之前」）。
 * 目标目录不存在时自动补（副本在、目录被手动清了也要能回）。失败如实抛（恢复是显式动作，错了要让人看见）。
 */
export async function restoreCheckpoint(entry: CheckpointEntry): Promise<void> {
  const fs = await fsps()
  const path = await pathMod()
  if (entry.kind === 'create') {
    await fs.rm(entry.path, { force: true })
    return
  }
  if (!entry.backup) throw new Error(`检查点 ${entry.at} 缺副本路径（索引损坏），无法恢复`)
  const content = await fs.readFile(entry.backup, 'utf8')
  await fs.mkdir(path.dirname(entry.path), { recursive: true })
  await fs.writeFile(entry.path, content, 'utf8')
}
