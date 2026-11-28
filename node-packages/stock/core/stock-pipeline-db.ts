/**
 * stock-pipeline-db.ts — 炒股流水线 sqlite 存储层（，2026-10-04）
 * ============================================================================
 * 三张表（落 data/stock-pipeline/pipeline.db；node:sqlite 内置库，加载口**唯一**走
 * sqlite-runtime.ts —— `import 'node:sqlite'` 形式会被 vite-node 剥成裸名崩掉，
 * 先例 routes-wq-db.ts / wq-platform.ts）：
 *   pipeline_runs    每次容器运行一条（哪颗容器 / 机器面还是画布代跑 / 成败 / 耗时 / 拓扑序）
 *   pipeline_stages  每个子节点一条（ports_json 全量端口 JSON / error），UNIQUE(run_id, node_id)
 *   daily_kline      real 行情沉淀（UNIQUE(code, trade_date)，INSERT OR REPLACE —— 与原型
 *                    Z:\炒股系统\src\data_store.py 同口径）。**mock 序列拒绝入库**防污染真实历史
 *                    （判据在 upsertDailyKline：source 必须 real: 前缀，即 的 real:CODE 标注）。
 *
 * 纪律：本文件只管存取、不懂业务 —— 「什么值得落库」由 stock-pipeline-container.ts 决定；
 *       测试走 openStockPipelineDb({ file: ':memory:' }) 隔离，绝不写生产盘
 *       （record* 一族用「当前打开的那个库」：测试先开 :memory:，生产无预开则走默认落点）。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
// sqlite 绑定值的合法形状（node:sqlite 的 SQLInputValue）—— 类型别名照抄 routes-wq-db.ts
type SQLInputValue = string | number | bigint | null | Uint8Array
import { sqliteModule } from '../../../src/core-sqlite-runtime.ts'
import { STOCK_PIPELINE_ROOT, STOCK_PIPELINE_SQLITE_FILE } from '../../../src/core-runtime-data.ts'
const SCHEMA = `
CREATE TABLE IF NOT EXISTS pipeline_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL UNIQUE,
  page TEXT,
  container_node_id TEXT,
  container_name TEXT,
  source TEXT NOT NULL CHECK(source IN ('machine','canvas-proxy')),
  ok INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  order_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pipeline_stages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  node_type TEXT NOT NULL,
  stage_order INTEGER NOT NULL,
  ports_json TEXT,
  error TEXT,
  UNIQUE(run_id, node_id)
);
CREATE INDEX IF NOT EXISTS idx_stages_run ON pipeline_stages(run_id);
CREATE TABLE IF NOT EXISTS daily_kline (
  code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  open REAL,
  high REAL,
  low REAL,
  close REAL,
  volume REAL,
  amount REAL,
  source TEXT NOT NULL,
  as_of TEXT,
  UNIQUE(code, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_kline_code ON daily_kline(code, trade_date);
CREATE TABLE IF NOT EXISTS daily_kline_adj (
  code TEXT NOT NULL,
  trade_date TEXT NOT NULL,
  close REAL NOT NULL,
  source TEXT NOT NULL,
  as_of TEXT,
  UNIQUE(code, trade_date)
);
CREATE INDEX IF NOT EXISTS idx_kline_adj_code ON daily_kline_adj(code, trade_date);
CREATE TABLE IF NOT EXISTS alpha_registry (
  id TEXT PRIMARY KEY,
  expression TEXT NOT NULL,
  sharpe REAL,
  source TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  date TEXT NOT NULL,
  alpha_id TEXT NOT NULL,
  value REAL,
  price REAL,
  hit INTEGER,
  settled_at TEXT,
  UNIQUE(code, date, alpha_id)
);
CREATE INDEX IF NOT EXISTS idx_signals_code ON signals(code, date);
CREATE TABLE IF NOT EXISTS portfolio_targets (
  date TEXT PRIMARY KEY,
  portfolio_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS backtest_grid (
  week TEXT PRIMARY KEY,
  combos_json TEXT NOT NULL,
  best_json TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS schedule_state (
  phase TEXT PRIMARY KEY,
  last_run TEXT NOT NULL,
  last_ok INTEGER
);
CREATE TABLE IF NOT EXISTS loop_state (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_pool (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  market TEXT,
  secu_type TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  source TEXT,
  updated TEXT NOT NULL
);
`

let _db: DatabaseSync | null = null
let _dbFile: string | null = null

/**
 * 打开库（按 file 路径做进程内复用）。默认落生产盘 STOCK_PIPELINE_SQLITE_FILE；
 * 测试传 { file: ':memory:' }（配合 closeStockPipelineDb() 在 beforeEach 换新库）。
 * 显式换 file 会关掉旧连接 —— 这是刻意的：误连到别的库比报错更糟。
 */
export function openStockPipelineDb(opts: { file?: string } = {}): DatabaseSync {
  const file = opts.file ?? STOCK_PIPELINE_SQLITE_FILE
  if (_db && _dbFile === file) return _db
  closeStockPipelineDb()
  if (file !== ':memory:') fs.mkdirSync(pathMod.dirname(file), { recursive: true })
  const { DatabaseSync } = sqliteModule()
  const db = new DatabaseSync(file)
  // 2026-10-30 09:31 自动腿补跑实测：影子日更写库时盯盘正在另一个进程里读，rollback journal 下
  // 读锁把写顶成 `database is locked`（busy_timeout 实测 = 0，一秒都不等）⇒ 整条 shadow daily 红。
  // WAL 让读不挡写、写不挡读；busy_timeout 兜住写-写相撞。两条都幂等，:memory: 不支持 WAL 就跳过。
  db.exec('PRAGMA busy_timeout = 8000')
  if (file !== ':memory:') {
    try { db.exec('PRAGMA journal_mode = WAL') } catch { /* 有别的连接正读写时切不过去：下次启动再试，busy_timeout 仍是兜底 */ }
    try { db.exec('PRAGMA synchronous = NORMAL') } catch { /* 同上：会话级设置，失败不拖垮开库 */ }
  }
  db.exec(SCHEMA)
  // 存量库的列迁移（CREATE TABLE IF NOT EXISTS 不会给已存在的表加列）：daily_kline.amount
  // 是 2026-10-06 旧项目数据移植时加的（妙想/东财源带成交额，新浪源不带给 null）
  const klineCols = db.prepare('PRAGMA table_info(daily_kline)').all() as Array<{ name: string }>
  if (!klineCols.some((c) => c.name === 'amount')) db.exec('ALTER TABLE daily_kline ADD COLUMN amount REAL')
  // alpha_registry 的回测读数（2026-10-28 用户「按 WQ 那样把回撤过的阿尔法存起来，每条都能看曲线」）：
  // 老库只有 id/expression/sharpe/source/enabled —— 指标列按需补，缺哪列加哪列（幂等）。
  const alphaCols = db.prepare('PRAGMA table_info(alpha_registry)').all() as Array<{ name: string }>
  const want: Array<[string, string]> = [
    ['bt_annual', 'REAL'], ['bt_sharpe', 'REAL'], ['bt_maxdd', 'REAL'], ['bt_turnover', 'REAL'],
    ['bt_ir', 'REAL'], ['bt_winrate', 'REAL'], ['bt_passed', 'INTEGER'], ['bt_from', 'TEXT'], ['bt_to', 'TEXT'],
    ['bt_universe', 'INTEGER'], ['bt_updated', 'TEXT'], ['bt_years', 'TEXT'], ['kind', 'TEXT'],
  ]
  for (const [col, ty] of want) {
    if (!alphaCols.some((c) => c.name === col)) db.exec(`ALTER TABLE alpha_registry ADD COLUMN ${col} ${ty}`)
  }
  _db = db
  _dbFile = file
  return db
}

function currentDb(): DatabaseSync {
  return _db ?? openStockPipelineDb()
}

/**
 * 把一批写包成单个事务（BEGIN IMMEDIATE → fn → COMMIT；fn 抛错 ROLLBACK）。
 * 大批量导入必备：逐行 autocommit = 每行一次 fsync（28k 行 = 分钟级），且给并发读的
 * 进程留下 28k 个抢写锁的缝隙；单事务一次 fsync、原子可见。
 */
export function withStockTransaction<T>(fn: () => T): T {
  const db = currentDb()
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    try { db.exec('ROLLBACK') } catch { /* 回滚失败不掩盖原错 */ }
    throw e
  }
}

/** 关闭并复位（测试隔离用；生产进程不主动关） */
export function closeStockPipelineDb(): void {
  if (!_db) return
  try { _db.close() } catch { /* 已关闭的重复 close 不算失败 */ }
  _db = null
  _dbFile = null
}

export interface PipelineRunRecord {
  runId: string
  page?: string
  containerNodeId?: string
  containerName?: string
  source: 'machine' | 'canvas-proxy'
  ok: boolean
  durationMs: number
  /** 子图拓扑序（executeGraph 的 order） */
  order?: string[]
  createdAt?: string
}

/** 落一条运行记录。run_id 冲突（同 id 重放）如实抛 —— 重放该换新 id，不该静默覆盖账。 */
export function recordPipelineRun(run: PipelineRunRecord): void {
  const db = currentDb()
  db.prepare(
    `INSERT INTO pipeline_runs (run_id, page, container_node_id, container_name, source, ok, duration_ms, order_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    run.runId,
    run.page ?? null,
    run.containerNodeId ?? null,
    run.containerName ?? null,
    run.source,
    run.ok ? 1 : 0,
    Math.max(0, Math.round(run.durationMs)),
    JSON.stringify(run.order ?? []),
    run.createdAt ?? new Date().toISOString().slice(0, 19),
  )
}

export interface PipelineStageRecord {
  nodeId: string
  nodeType: string
  /** 拓扑序里的位次（0 起） */
  order: number
  /** 该子节点执行后的全量端口输出（JSON 序列化落库） */
  ports?: unknown
  error?: string | null
}

/** 落一条运行的全部子节点结果（UNIQUE(run_id, node_id)：同一 run 重放同节点如实抛）。 */
export function recordPipelineStages(runId: string, stages: PipelineStageRecord[]): void {
  const db = currentDb()
  const stmt = db.prepare(
    `INSERT INTO pipeline_stages (run_id, node_id, node_type, stage_order, ports_json, error)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  for (const s of stages) {
    stmt.run(
      runId,
      s.nodeId,
      s.nodeType,
      s.order,
      s.ports === undefined ? null : JSON.stringify(s.ports ?? null),
      s.error ?? null,
    )
  }
}

export interface KlineRow {
  code: string
  tradeDate: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  /** 成交额（元）。东财/妙想源带，新浪源不带给 null——F4 量比只吃 volume，amount 暂为沉淀字段 */
  amount?: number | null
  /** 必须是 `real:` 或 `legacy:` 前缀 —— mock 序列拒绝入库；legacy: = 旧项目
   *  （Z:\炒股系统 trading_data.db）迁移进来的真实历史，非本轮通道拉的也算真数据 */
  source: string
  asOf?: string
}

/**
 * 沉淀 real 日 K。**mock 门禁在这层**：source 不带 real:/legacy: 前缀的行整行拒收
 * （seed42 确定性样本混进真实历史，回测就是拿假数据自欺 —— 宁可少存不可存假）。
 * 同 (code, trade_date) 重写 = REPLACE（收盘后复权修正属正常更新，不是脏数据）。
 * @returns 实际入库行数（调用方据此知道有没有真沉淀）
 */
export function upsertDailyKline(rows: KlineRow[]): number {
  const real = rows.filter((r) => /^(real|legacy):/.test(String(r.source || '')))
  if (!real.length) return 0
  const db = currentDb()
  const stmt = db.prepare(
    `INSERT INTO daily_kline (code, trade_date, open, high, low, close, volume, amount, source, as_of)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(code, trade_date) DO UPDATE SET
       open=excluded.open, high=excluded.high, low=excluded.low, close=excluded.close,
       volume=excluded.volume, amount=COALESCE(excluded.amount, daily_kline.amount), source=excluded.source, as_of=excluded.as_of`,
  )
  let n = 0
  for (const r of real) {
    const code = String(r.code || '').trim()
    const date = String(r.tradeDate || '').trim()
    const close = Number(r.close)
    if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close)) continue
    const num = (v: unknown): SQLInputValue => (Number.isFinite(Number(v)) ? Number(v) : null)
    const params: SQLInputValue[] = [code, date, num(r.open), num(r.high), num(r.low), close, num(r.volume), num(r.amount), String(r.source), r.asOf ?? null]
    stmt.run(...params)
    n++
  }
  return n
}

export interface PipelineRunRow {
  runId: string
  page: string | null
  containerNodeId: string | null
  containerName: string | null
  source: 'machine' | 'canvas-proxy'
  ok: boolean
  durationMs: number
  order: string[]
  createdAt: string
}

/** 最近 N 条运行记录（新→旧）。测试与将来的 history 面共读这一个读口。 */
export function listPipelineRuns(limit = 20): PipelineRunRow[] {
  const db = currentDb()
  const rows = db
    .prepare(`SELECT * FROM pipeline_runs ORDER BY id DESC LIMIT ?`)
    .all(Math.max(1, Math.min(500, Math.round(limit)))) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    runId: String(r.run_id),
    page: (r.page as string | null) ?? null,
    containerNodeId: (r.container_node_id as string | null) ?? null,
    containerName: (r.container_name as string | null) ?? null,
    source: r.source as 'machine' | 'canvas-proxy',
    ok: Number(r.ok) === 1,
    durationMs: Number(r.duration_ms) || 0,
    order: JSON.parse(String(r.order_json || '[]')) as string[],
    createdAt: String(r.created_at),
  }))
}

export interface PipelineStageRow {
  nodeId: string
  nodeType: string
  order: number
  ports: unknown | null
  error: string | null
}

/** 某次运行的子节点结果（按 stage_order 升序）。 */
export function listPipelineStages(runId: string): PipelineStageRow[] {
  const db = currentDb()
  const rows = db
    .prepare(`SELECT * FROM pipeline_stages WHERE run_id = ? ORDER BY stage_order ASC`)
    .all(runId) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    nodeId: String(r.node_id),
    nodeType: String(r.node_type),
    order: Number(r.stage_order),
    ports: r.ports_json == null ? null : (JSON.parse(String(r.ports_json)) as unknown),
    error: (r.error as string | null) ?? null,
  }))
}

/** 读某标的已沉淀日 K（早→晚）。当前没有写入方之外的大消费者，测试与核对用。 */
export function readDailyKline(code: string): Array<{ tradeDate: string; close: number; volume: number | null; source: string }> {
  const db = currentDb()
  const rows = db
    .prepare(`SELECT trade_date, close, volume, source FROM daily_kline WHERE code = ? ORDER BY trade_date ASC`)
    .all(String(code || '')) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    tradeDate: String(r.trade_date),
    close: Number(r.close),
    volume: r.volume == null ? null : Number(r.volume),
    source: String(r.source),
  }))
}

export interface DailyOhlcBar {
  tradeDate: string
  open: number
  high: number
  low: number
  close: number
  volume: number | null
  source: string
}

/**
 * 本地日 K 的 OHLC（K 线图用；零额度）。`readDailyKline` 只吐收盘价，画不了蜡烛；
 * 同一张 daily_kline 表里 open/high/low 本来就有，这里单开一个读口，不动旧读口的形状。
 */
export function readDailyKlineOhlc(code: string, limit = 300): DailyOhlcBar[] {
  const db = currentDb()
  const rows = db
    .prepare(`SELECT trade_date, open, high, low, close, volume, source FROM daily_kline WHERE code = ? ORDER BY trade_date ASC`)
    .all(String(code || '')) as Array<Record<string, unknown>>
  const out: DailyOhlcBar[] = []
  for (const r of rows) {
    const close = Number(r.close)
    if (!Number.isFinite(close) || !(close > 0)) continue
    const open = Number(r.open)
    const high = Number(r.high)
    const low = Number(r.low)
    out.push({
      tradeDate: String(r.trade_date),
      open: Number.isFinite(open) && open > 0 ? open : close,
      high: Number.isFinite(high) && high > 0 ? high : close,
      low: Number.isFinite(low) && low > 0 ? low : close,
      close,
      volume: r.volume == null ? null : Number(r.volume),
      source: String(r.source),
    })
  }
  const n = Math.max(1, Math.floor(Number(limit) || 300))
  return out.slice(-n)
}

// ── 前复权日 K（：回测吃的是连续价，不是交易所那种含份额折算/除息的原始价）──────
// 单独一张表，raw 那一张逐字不动 —— 行情商的原始沉淀永远是真相源，派生层随时可重建。

export interface AdjKlineRow {
  code: string
  tradeDate: string
  close: number
  source: string
  asOf?: string
}

/** 沉淀复权收盘；source 同样必须 real:/legacy: 前缀（与 daily_kline 一条门禁口径） */
export function upsertAdjKline(rows: AdjKlineRow[]): number {
  const real = rows.filter((r) => /^(real|legacy):/.test(String(r.source || '')))
  if (!real.length) return 0
  const db = currentDb()
  const stmt = db.prepare(
    `INSERT INTO daily_kline_adj (code, trade_date, close, source, as_of)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(code, trade_date) DO UPDATE SET close=excluded.close, source=excluded.source, as_of=excluded.as_of`,
  )
  let n = 0
  for (const r of real) {
    const code = String(r.code || '').trim()
    const date = String(r.tradeDate || '').trim()
    const close = Number(r.close)
    if (!code || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(close) || !(close > 0)) continue
    stmt.run(code, date, close, String(r.source), r.asOf ?? null)
    n++
  }
  return n
}

/** 读某标的的复权收盘（早→晚）；没有这一档就给空数组，调用方退回启发式复权 */
export function readAdjKline(code: string): Array<{ tradeDate: string; close: number; source: string }> {
  const db = currentDb()
  const rows = db
    .prepare(`SELECT trade_date, close, source FROM daily_kline_adj WHERE code = ? ORDER BY trade_date ASC`)
    .all(String(code || '')) as Array<Record<string, unknown>>
  return rows.map((r) => ({ tradeDate: String(r.trade_date), close: Number(r.close), source: String(r.source) }))
}

/** 复权档覆盖情况（体检/门禁用）：有几根、最新一根到哪天 */
export function adjCoverage(): Map<string, { bars: number; lastDate: string | null }> {
  const db = currentDb()
  const rows = db
    .prepare('SELECT code, COUNT(*) AS bars, MAX(trade_date) AS last_date FROM daily_kline_adj GROUP BY code')
    .all() as Array<{ code: string; bars: number; last_date: string | null }>
  const m = new Map<string, { bars: number; lastDate: string | null }>()
  for (const r of rows) m.set(String(r.code), { bars: Number(r.bars) || 0, lastDate: r.last_date ? String(r.last_date) : null })
  return m
}

// ── 标的池（旧项目 stocks 表移植，2026-10-06）─────────────────────────────────

export interface PoolRow {
  code: string
  name: string
  market?: string | null
  secuType?: string | null
  active: boolean
  source?: string | null
  updated?: string
}

/** 登记标的池成员（同 code 覆盖名字/活跃位；code 必须 6 位数字）。 */
export function upsertPoolRows(rows: PoolRow[]): number {
  const db = currentDb()
  const stmt = db.prepare(
    `INSERT INTO stock_pool (code, name, market, secu_type, active, source, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(code) DO UPDATE SET
       name=excluded.name, market=excluded.market, secu_type=excluded.secu_type,
       active=excluded.active, source=excluded.source, updated=excluded.updated`,
  )
  let n = 0
  for (const r of rows) {
    const code = String(r.code || '').trim()
    if (!/^\d{6}$/.test(code)) continue
    stmt.run(
      code,
      String(r.name || code),
      r.market ?? null,
      r.secuType ?? null,
      r.active === false ? 0 : 1,
      r.source ?? null,
      r.updated ?? new Date().toISOString().slice(0, 19),
    )
    n++
  }
  return n
}

/** 启用（或全部）池成员代码。空池 = 导入没跑过，调用方回落持仓口径。 */
export function listPoolCodes(opts: { activeOnly?: boolean } = {}): string[] {
  const db = currentDb()
  const rows = (
    opts.activeOnly
      ? db.prepare('SELECT code FROM stock_pool WHERE active = 1 ORDER BY code').all()
      : db.prepare('SELECT code FROM stock_pool ORDER BY code').all()
  ) as Array<{ code: string }>
  return rows.map((r) => String(r.code))
}

export function listPoolRows(): PoolRow[] {
  const db = currentDb()
  const rows = db.prepare('SELECT * FROM stock_pool ORDER BY code').all() as Array<Record<string, unknown>>
  return rows.map((r) => ({
    code: String(r.code),
    name: String(r.name),
    market: (r.market as string | null) ?? null,
    secuType: (r.secu_type as string | null) ?? null,
    active: Number(r.active) === 1,
    source: (r.source as string | null) ?? null,
    updated: r.updated == null ? undefined : String(r.updated),
  }))
}

export interface KlineCoverage {
  code: string
  bars: number
  lastDate: string | null
}

/** 全库 K 线覆盖读数（保鲜判据只查这一张 map，不做逐标的 COUNT）。 */
export function klineCoverage(): Map<string, KlineCoverage> {
  const db = currentDb()
  const rows = db
    .prepare('SELECT code, COUNT(*) AS bars, MAX(trade_date) AS last_date FROM daily_kline GROUP BY code')
    .all() as Array<{ code: string; bars: number; last_date: string | null }>
  const m = new Map<string, KlineCoverage>()
  for (const r of rows) {
    m.set(String(r.code), { code: String(r.code), bars: Number(r.bars) || 0, lastDate: r.last_date ? String(r.last_date) : null })
  }
  return m
}

/** 批量取若干代码的本地日 K 最新收盘（dry 清单补现价用；只读、不触网） */
export function latestCloses(codes: string[]): Record<string, { close: number; date: string }> {
  const list = [...new Set((codes || []).map((c) => String(c).slice(0, 6)).filter(Boolean))]
  if (!list.length) return {}
  const db = currentDb()
  const ph = list.map(() => '?').join(',')
  const rows = db.prepare(`
    SELECT d.code AS code, d.close AS close, d.trade_date AS trade_date
    FROM daily_kline d
    JOIN (SELECT code, MAX(trade_date) AS md FROM daily_kline WHERE code IN (${ph}) GROUP BY code) x
      ON d.code = x.code AND d.trade_date = x.md
  `).all(...list) as Array<{ code: string; close: number; trade_date: string }>
  const out: Record<string, { close: number; date: string }> = {}
  for (const r of rows) {
    const c = String(r.code).slice(0, 6)
    if (Number(r.close) > 0) out[c] = { close: Number(r.close), date: String(r.trade_date) }
  }
  return out
}

/**
 * 最近 N 个「全库交易日」里，哪些票中间缺行（末端还在更新，只是某些日常断了）。
 * 幸存者画像只盯 lastDate（停更/退市），看不见「上周有 4 天没抓到」这种**中间缺口**：
 * 2026-11-07 审计撞上 21 只 ETF 缺 11-02..11-05，而 stale=0 完全没报。
 * 只把「窗口开始前就在库里」的票算进来 —— 中途上市（f > since）不是缺口。
 *
 * B-02（2026-11-07）：光给只数和前 8 只会让人无法定位。这里逐只给出**缺哪些交易日**，
 * 并给全体缺口票的最早/最晚缺失日（界面可直接写「21 只缺 11-02~11-05」）。
 */
export function klineRecentGaps(recentDays = 10): {
  codes: number
  /** details 的总条数（= codes；details 只列前 20 条，这个数是全量口径，2026-11-07 复验修复） */
  detailsTotal: number
  /** details 是否被截断（true ⇒ 界面不能写「共 N 只」只按 details.length 数） */
  detailsTruncated: boolean
  sample: string[]
  details: Array<{ code: string; missingFrom: string; missingTo: string; missingDays: number; missingDates: string[] }>
  missingFrom: string
  missingTo: string
} {
  const empty = { codes: 0, detailsTotal: 0, detailsTruncated: false, sample: [], details: [], missingFrom: '', missingTo: '' }
  const db = currentDb()
  const cal = db
    .prepare(`SELECT trade_date d FROM daily_kline GROUP BY trade_date HAVING COUNT(*) >= 100 ORDER BY d DESC LIMIT ?`)
    .all(recentDays) as Array<{ d: string }>
  const dates = cal.map((r) => String(r.d)).sort()
  if (dates.length < 2) return empty
  const since = dates[0]
  const newest = dates[dates.length - 1]
  const rows = db
    .prepare(`SELECT code, COUNT(*) n, MIN(trade_date) f, MAX(trade_date) l FROM daily_kline WHERE trade_date >= ? GROUP BY code`)
    .all(since) as Array<{ code: string; n: number; f: string; l: string }>
  const bad = rows.filter((r) => String(r.f) <= since && (Number(r.n) < dates.length || String(r.l) < newest)).map((r) => String(r.code))
  if (!bad.length) return empty
  // 每只在窗口内实际有的交易日 → 缺的就是日历里有、它没有的那几天
  const have = new Map<string, Set<string>>()
  for (let i = 0; i < bad.length; i += 200) {
    const chunk = bad.slice(i, i + 200)
    const ph = chunk.map(() => '?').join(',')
    const rs = db
      .prepare(`SELECT code, trade_date FROM daily_kline WHERE trade_date >= ? AND code IN (${ph})`)
      .all(since, ...chunk) as Array<{ code: string; trade_date: string }>
    for (const r of rs) {
      const s = have.get(String(r.code)) ?? new Set<string>()
      s.add(String(r.trade_date))
      have.set(String(r.code), s)
    }
  }
  const details = bad.map((code) => {
    const has = have.get(code) ?? new Set<string>()
    const missingDates = dates.filter((d) => !has.has(d))
    return {
      code,
      missingFrom: missingDates[0] ?? '',
      missingTo: missingDates[missingDates.length - 1] ?? '',
      missingDays: missingDates.length,
      missingDates,
    }
  }).sort((a, b) => b.missingDays - a.missingDays || a.code.localeCompare(b.code))
  const allMissing = details.flatMap((d) => d.missingDates).sort()
  const DETAIL_LIMIT = 20
  return {
    codes: details.length,
    detailsTotal: details.length,
    detailsTruncated: details.length > DETAIL_LIMIT,
    sample: details.slice(0, DETAIL_LIMIT).map((d) => d.code),
    details: details.slice(0, DETAIL_LIMIT),
    missingFrom: allMissing[0] ?? '',
    missingTo: allMissing[allMissing.length - 1] ?? '',
  }
}

/** 当前日 K 票池的幸存者画像：总代码数 + 最后交易日距今超过 90 天的（退市/停更）条数 + 最近 10 日的中间缺口 */
export function klineUniverseStats(): { codes: number; stale: number; newest: string; cutoff: string; gapCodes: number; gapSample: string[]; gapDetails: Array<{ code: string; missingFrom: string; missingTo: string; missingDays: number; missingDates: string[] }>; gapDetailsTotal: number; gapDetailsTruncated: boolean; gapMissingFrom: string; gapMissingTo: string } {
  const cov = klineCoverage()
  const lasts = [...cov.values()].map((v) => v.lastDate).filter((d): d is string => !!d).sort()
  const newest = lasts.length ? lasts[lasts.length - 1] : ''
  if (!newest) return { codes: 0, stale: 0, newest: '', cutoff: '', gapCodes: 0, gapSample: [], gapDetails: [], gapDetailsTotal: 0, gapDetailsTruncated: false, gapMissingFrom: '', gapMissingTo: '' }
  const cutoff = new Date(Date.parse(`${newest}T00:00:00Z`) - 90 * 86400000).toISOString().slice(0, 10)
  const stale = [...cov.values()].filter((v) => !v.lastDate || v.lastDate < cutoff).length
  const gap = klineRecentGaps(10)
  return { codes: cov.size, stale, newest, cutoff, gapCodes: gap.codes, gapSample: gap.sample, gapDetails: gap.details, gapDetailsTotal: gap.detailsTotal, gapDetailsTruncated: gap.detailsTruncated, gapMissingFrom: gap.missingFrom, gapMissingTo: gap.missingTo }
}

/** 纯函数：把幸存者画像说成一句人话（界面和报告共用一份措辞） */
export function universeBiasNote(s: { codes: number; stale: number } | null | undefined): string {
  if (!s || !(s.codes > 0)) return '宇宙画像读不到'
  return s.stale > 0
    ? `日K ${s.codes} 只，其中 ${s.stale} 只已停更/退市 —— 仍含幸存者偏差`
    : `日K ${s.codes} 只全是当前票池（停更/退市 0）—— 本地数据无法消除幸存者偏差`
}

/** 全库已有 (code, trade_date) 集合 —— fill-gaps 导入用（旧数据只填空档，绝不覆盖新源行）。 */
export function existingKlineDates(): Map<string, Set<string>> {
  const db = currentDb()
  const rows = db.prepare('SELECT code, trade_date FROM daily_kline').all() as Array<{ code: string; trade_date: string }>
  const m = new Map<string, Set<string>>()
  for (const r of rows) {
    let s = m.get(String(r.code))
    if (!s) {
      s = new Set()
      m.set(String(r.code), s)
    }
    s.add(String(r.trade_date))
  }
  return m
}

// ── AI 自动量化组合四表（复刻 Z:\炒股系统 理念，2026-10-06）──────────────────────

export interface AlphaMetrics {
  annual: number | null
  sharpe: number | null
  maxdd: number | null
  turnover: number | null
  ir: number | null
  winrate: number | null
  passed: boolean | null
  from: string | null
  to: string | null
  universe: number | null
  updated: string | null
  years: Array<{ year: string; ret: number; bench: number; beat: boolean }> | null
}

export interface AlphaRecord {
  id: string
  expression: string
  sharpe?: number | null
  source?: string | null
  enabled?: boolean
  kind?: string | null
  metrics?: AlphaMetrics | null
}

/** 登记股票域 alpha（种子 2 枚由 ensureSeedAlphas 灌入；同 id 覆盖表达式）。 */
export function upsertAlpha(a: AlphaRecord): void {
  currentDb()
    .prepare(
      `INSERT INTO alpha_registry (id, expression, sharpe, source, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET expression=excluded.expression, sharpe=excluded.sharpe, source=excluded.source, enabled=excluded.enabled`,
    )
    .run(a.id, a.expression, a.sharpe ?? null, a.source ?? null, a.enabled === false ? 0 : 1)
}

export function listAlphas(enabledOnly = true): AlphaRecord[] {
  const rows = currentDb()
    .prepare(`SELECT * FROM alpha_registry ${enabledOnly ? 'WHERE enabled = 1' : ''} ORDER BY id`)
    .all() as Array<Record<string, unknown>>
  return rows.map((r) => ({
    id: String(r.id),
    expression: String(r.expression),
    sharpe: r.sharpe == null ? null : Number(r.sharpe),
    source: (r.source as string | null) ?? null,
    enabled: Number(r.enabled) === 1,
    kind: (r.kind as string | null) ?? null,
    metrics: {
      annual: r.bt_annual == null ? null : Number(r.bt_annual),
      sharpe: r.bt_sharpe == null ? null : Number(r.bt_sharpe),
      maxdd: r.bt_maxdd == null ? null : Number(r.bt_maxdd),
      turnover: r.bt_turnover == null ? null : Number(r.bt_turnover),
      ir: r.bt_ir == null ? null : Number(r.bt_ir),
      winrate: r.bt_winrate == null ? null : Number(r.bt_winrate),
      passed: r.bt_passed == null ? null : Number(r.bt_passed) === 1,
      from: (r.bt_from as string | null) ?? null,
      to: (r.bt_to as string | null) ?? null,
      universe: r.bt_universe == null ? null : Number(r.bt_universe),
      updated: (r.bt_updated as string | null) ?? null,
      years: (() => { try { return r.bt_years ? JSON.parse(String(r.bt_years)) : null } catch { return null } })(),
    },
  }))
}

/**
 * 把一次回测的读数写回 alpha 台账（只更新已存在的行 —— 台账是"谁被登记过"的名册，
 * 回测读数不该顺手造出新卡；WQ 候选由 runWqCrossScreen 先 upsert 再写读数）。
 */
export function upsertAlphaMetrics(id: string, m: AlphaMetrics, kind?: string | null): void {
  currentDb()
    .prepare(
      `UPDATE alpha_registry SET bt_annual=?, bt_sharpe=?, bt_maxdd=?, bt_turnover=?, bt_ir=?, bt_winrate=?,
         bt_passed=?, bt_from=?, bt_to=?, bt_universe=?, bt_updated=?, bt_years=?, kind=COALESCE(?, kind)
       WHERE id=?`,
    )
    .run(
      m.annual ?? null, m.sharpe ?? null, m.maxdd ?? null, m.turnover ?? null, m.ir ?? null, m.winrate ?? null,
      m.passed == null ? null : (m.passed ? 1 : 0), m.from ?? null, m.to ?? null, m.universe ?? null,
      m.updated ?? new Date().toISOString(), m.years ? JSON.stringify(m.years) : null, kind ?? null, id,
    )
}

export interface SignalRecord {
  code: string
  date: string
  alphaId: string
  value: number | null
  price: number | null
}

/** 记当日信号快照（同 code+date+alpha 重跑 = 覆盖，不重复记账）。 */
export function recordSignal(s: SignalRecord): void {
  currentDb()
    .prepare(
      `INSERT INTO signals (code, date, alpha_id, value, price)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(code, date, alpha_id) DO UPDATE SET value=excluded.value, price=excluded.price, hit=NULL, settled_at=NULL`,
    )
    .run(s.code, s.date, s.alphaId, s.value ?? null, s.price ?? null)
}

export interface PendingSignal {
  code: string
  date: string
  alphaId: string
  value: number | null
  price: number | null
}

/** 取未结算信号（date <= beforeDate 且尚未回填 hit）。 */
export function pendingSignals(beforeDate: string): PendingSignal[] {
  const rows = currentDb()
    .prepare(`SELECT code, date, alpha_id, value, price FROM signals WHERE hit IS NULL AND date <= ? ORDER BY date`)
    .all(String(beforeDate || '')) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    code: String(r.code),
    date: String(r.date),
    alphaId: String(r.alpha_id),
    value: r.value == null ? null : Number(r.value),
    price: r.price == null ? null : Number(r.price),
  }))
}

/** 回填信号命中（正信号看涨：之后价格涨=hit）。 */
export function settleSignal(code: string, date: string, alphaId: string, hit: boolean): void {
  currentDb()
    .prepare(`UPDATE signals SET hit = ?, settled_at = ? WHERE code = ? AND date = ? AND alpha_id = ?`)
    .run(hit ? 1 : 0, new Date().toISOString().slice(0, 19), code, date, alphaId)
}

export interface SignalHitRate {
  total: number
  settled: number
  hits: number
  /** 命中率 = hits/settled；settled=0 → null（不拿 0% 冒充没数据，§1.6） */
  rate: number | null
}

export function signalHitRate(code?: string): SignalHitRate {
  const where = code ? `WHERE code = ?` : ''
  const row = currentDb()
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN hit IS NOT NULL THEN 1 ELSE 0 END) AS settled,
              SUM(CASE WHEN hit = 1 THEN 1 ELSE 0 END) AS hits
       FROM signals ${where}`,
    )
    .get(...(code ? [code] : [])) as Record<string, unknown>
  const total = Number(row.total) || 0
  const settled = Number(row.settled) || 0
  const hits = Number(row.hits) || 0
  return { total, settled, hits, rate: settled > 0 ? hits / settled : null }
}

export interface PortfolioTargetRecord {
  date: string
  portfolio: unknown
}

/** 落当日目标组合（同 date 覆盖——当日重跑以最新为准）。 */
export function recordPortfolioTarget(date: string, portfolio: unknown): void {
  currentDb()
    .prepare(
      `INSERT INTO portfolio_targets (date, portfolio_json, created_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(date) DO UPDATE SET portfolio_json=excluded.portfolio_json, created_at=excluded.created_at`,
    )
    .run(String(date || ''), JSON.stringify(portfolio ?? null))
}

export function getPortfolioTarget(date: string): unknown | null {
  const row = currentDb().prepare(`SELECT portfolio_json FROM portfolio_targets WHERE date = ?`).get(String(date || '')) as
    | { portfolio_json?: string }
    | undefined
  return row?.portfolio_json == null ? null : (JSON.parse(row.portfolio_json) as unknown)
}

/**
 * 最近一份目标组合票面（含它自己的日期，不按「今天」筛 —— 休市日/未跑日用上一份，
 * 但把日期原样带出，让消费侧能说清「这张票是哪天投的」，绝不冒充当日）。
 */
export function latestPortfolioTarget(): PortfolioTargetRecord | null {
  const row = currentDb()
    .prepare(`SELECT date, portfolio_json FROM portfolio_targets ORDER BY date DESC LIMIT 1`)
    .get() as { date?: string; portfolio_json?: string } | undefined
  if (!row?.portfolio_json) return null
  try {
    return { date: String(row.date || ''), portfolio: JSON.parse(row.portfolio_json) as unknown }
  } catch {
    return null
  }
}

export interface GridRecord {
  week: string
  combos: unknown
  best: unknown
}

/** 落周度网格结果（同 week 覆盖）。 */
export function recordGrid(g: GridRecord): void {
  currentDb()
    .prepare(
      `INSERT INTO backtest_grid (week, combos_json, best_json, created_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(week) DO UPDATE SET combos_json=excluded.combos_json, best_json=excluded.best_json, created_at=excluded.created_at`,
    )
    .run(String(g.week || ''), JSON.stringify(g.combos ?? null), JSON.stringify(g.best ?? null))
}

export function getGrid(week: string): { combos: unknown; best: unknown } | null {
  const row = currentDb().prepare(`SELECT combos_json, best_json FROM backtest_grid WHERE week = ?`).get(String(week || '')) as
    | { combos_json?: string; best_json?: string }
    | undefined
  if (!row) return null
  return {
    combos: row.combos_json == null ? null : (JSON.parse(row.combos_json) as unknown),
    best: row.best_json == null ? null : (JSON.parse(row.best_json) as unknown),
  }
}

export interface SignalRow {
  code: string
  date: string
  alphaId: string
  value: number | null
  price: number | null
  hit: boolean | null
}

/** 最近 N 条信号（新→旧；监控台/读数用）。 */
export function listSignals(limit = 20): SignalRow[] {
  const rows = currentDb()
    .prepare(`SELECT code, date, alpha_id, value, price, hit FROM signals ORDER BY id DESC LIMIT ?`)
    .all(Math.max(1, Math.min(200, Math.round(limit)))) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    code: String(r.code),
    date: String(r.date),
    alphaId: String(r.alpha_id),
    value: r.value == null ? null : Number(r.value),
    price: r.price == null ? null : Number(r.price),
    hit: r.hit == null ? null : Number(r.hit) === 1,
  }))
}

export interface GridRow {
  week: string
  best: unknown | null
}

/** 最近 N 条周度网格（新→旧）。 */
export function latestGrids(limit = 5): GridRow[] {
  const rows = currentDb()
    .prepare(`SELECT week, best_json FROM backtest_grid ORDER BY created_at DESC, week DESC LIMIT ?`)
    .all(Math.max(1, Math.min(50, Math.round(limit)))) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    week: String(r.week),
    best: r.best_json == null ? null : (JSON.parse(String(r.best_json)) as unknown),
  }))
}

// ── 自动迭代调度与参数状态（全自动迭代策略，2026-10-06）────────────────────────

/** 记某相位最后一次运行（调度去重依据）。 */
export function setScheduleMark(phase: string, lastRun: string, ok: boolean): void {
  currentDb()
    .prepare(
      `INSERT INTO schedule_state (phase, last_run, last_ok) VALUES (?, ?, ?)
       ON CONFLICT(phase) DO UPDATE SET last_run=excluded.last_run, last_ok=excluded.last_ok`,
    )
    .run(String(phase || ''), String(lastRun || ''), ok ? 1 : 0)
}

export function getScheduleMark(phase: string): { lastRun: string | null; ok: boolean | null } {
  const row = currentDb().prepare(`SELECT last_run, last_ok FROM schedule_state WHERE phase = ?`).get(String(phase || '')) as
    | { last_run?: string; last_ok?: number }
    | undefined
  if (!row) return { lastRun: null, ok: null }
  return { lastRun: (row.last_run as string) ?? null, ok: row.last_ok == null ? null : Number(row.last_ok) === 1 }
}

export function setLoopState(key: string, value: unknown): void {
  currentDb()
    .prepare(
      `INSERT INTO loop_state (key, value_json, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`,
    )
    .run(String(key || ''), JSON.stringify(value ?? null))
}

function getLoopState<T>(key: string): T | null {
  const row = currentDb().prepare(`SELECT value_json FROM loop_state WHERE key = ?`).get(String(key || '')) as
    | { value_json?: string }
    | undefined
  if (!row || row.value_json == null) return null
  try {
    return JSON.parse(String(row.value_json)) as T
  } catch {
    return null
  }
}

export function getLoopStateNumber(key: string, fallback: number): number {
  const v = getLoopState<unknown>(key)
  // Number(null)=0 的经典坑：无记录必须走 fallback，不能把「没配过」读成 0
  if (v === null || v === undefined) return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function getLoopStateBool(key: string, fallback: boolean): boolean {
  const v = getLoopState<unknown>(key)
  return typeof v === 'boolean' ? v : fallback
}
