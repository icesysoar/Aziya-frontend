// core-evox-data.ts — REQ-03 `~/.evox` 受控只读查询（contract-11 纯加法，r17）
// 真实路径闸门由壳统一持有；包只经 context.evoxData 只读白名单文件/SQLite，写路径一律不开放。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sqliteModule } from './core-sqlite-runtime.ts'

export interface EvoxDataApi {
  read: (relPath: string, opts?: { maxBytes?: number }) => string | null
  querySql: (dbRelPath: string, sql: string, params?: unknown[]) => { columns: string[]; rows: Array<Record<string, unknown>> }
  settings: (name: string) => unknown
  list: (relDir?: string) => string[]
}

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024
const MAX_SQL_BYTES = 8192
const MAX_ROWS = 500
const FORBIDDEN = /(^|[\\/])(auth[^\\/]*|.*token.*|device-id|.*\.key|.*\.pem|.*\.env)(\.|$)/i

const DIRECT_FILES = new Set([
  'agent/settings.json',
  'agent/state.json',
  'agent/feature_flags.json',
  'agent/onboarding.json',
  'agent/instance-model-catalogs.json',
  'agent/personality_state.json',
  'agent/active-evolution-status.json',
  'agent/energy-mode.json',
  'agent/safe-boot-state.json',
  'agent/gateway.endpoint.json',
  'agent/affective-state.json',
  'openai_endpoint_support.json',
])

export function resolveEvoxRoot(): string {
  return process.env.EVOX_HOME ? path.resolve(process.env.EVOX_HOME) : path.join(os.homedir(), '.evox')
}

function isAllowedRel(rel: string): boolean {
  if (!rel || path.isAbsolute(rel) || rel.includes('\\')) return false
  const parts = rel.split('/')
  if (parts.some((p) => p === '..' || p === '.' || !p)) return false
  if (FORBIDDEN.test(rel)) return false
  if (DIRECT_FILES.has(rel)) return true
  if (parts.length === 3 && parts[0] === 'agent' && parts[1] === 'sessions' && /\.(sqlite|jsonl)$/.test(parts[2])) return true
  if (parts.length === 3 && parts[0] === 'agent' && parts[1] === 'memory' && parts[2].endsWith('.db')) return true
  if (parts.length === 4 && parts[0] === 'agent' && parts[1] === 'evolver' && parts[2] === 'proxy' && parts[3].endsWith('.db')) return true
  if (parts.length === 2 && parts[0] === 'codebase-index' && parts[1].endsWith('.db')) return true
  return false
}

/** 真实路径闸门：解析后必须在 ~/.evox 内，且符号链接不得逃出 */
function safeAbs(rel: string, root: string): string | null {
  if (!isAllowedRel(rel)) return null
  const candidate = path.resolve(root, rel)
  if (!candidate.startsWith(root + path.sep)) return null
  try {
    const realRoot = fs.realpathSync(root)
    const realParent = fs.realpathSync(path.dirname(candidate))
    if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) return null
    // 文件不存在时允许返回 null（read 侧按需处理）；存在则连符号链接目标一并闸在 root 内
    if (fs.existsSync(candidate)) {
      const real = fs.realpathSync(candidate)
      if (!real.startsWith(realRoot + path.sep)) return null
    }
    return path.join(realParent, path.basename(candidate))
  } catch { return null }
}

function validateSql(sql: string): boolean {
  const s = String(sql || '').trim()
  if (!s || s.length > MAX_SQL_BYTES || s.includes(';')) return false
  if (!/^(SELECT|WITH)\b/i.test(s)) return false
  return !/\b(ATTACH|DETACH|PRAGMA|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK)\b/i.test(s)
}

export function createEvoxDataApi(root: string = resolveEvoxRoot()): EvoxDataApi {
  const safe = (rel: string) => safeAbs(rel, root)
  return {
    read(relPath, opts) {
      const abs = safe(String(relPath || ''))
      if (!abs) throw new Error('evoxData.read 路径不在只读白名单内')
      if (!fs.existsSync(abs)) return null
      const st = fs.statSync(abs)
      if (!st.isFile()) return null
      const max = Math.min(DEFAULT_MAX_BYTES, Math.max(1, Number(opts?.maxBytes) || DEFAULT_MAX_BYTES))
      if (st.size > max) throw new Error(`evoxData.read 超过大小上限 ${max} 字节`)
      return fs.readFileSync(abs, 'utf8')
    },
    querySql(dbRelPath, sql, params = []) {
      const abs = safe(String(dbRelPath || ''))
      if (!abs || !/\.(sqlite|db)$/i.test(abs)) throw new Error('evoxData.querySql 数据库路径不在只读白名单内')
      if (!validateSql(sql)) throw new Error('evoxData.querySql 只允许单条 SELECT/WITH 只读查询')
      const { DatabaseSync } = sqliteModule()
      const db = new DatabaseSync(abs, { readOnly: true })
      try {
        const stmt = db.prepare(sql)
        const raw = Array.isArray(params) && params.length ? stmt.all(...(params as any[])) : stmt.all()
        const rows = (raw || []).slice(0, MAX_ROWS).map((r: any) => {
          const o: Record<string, unknown> = {}
          for (const k of Object.keys(r || {})) o[k] = r[k]
          return o
        })
        const columns = rows.length ? Object.keys(rows[0]) : []
        return { columns, rows }
      } finally { db.close() }
    },
    settings(name) {
      const key = String(name || '')
      if (!/^[A-Za-z0-9._-]{1,64}$/.test(key)) throw new Error('evoxData.settings 名称非法')
      const text = this.read(`agent/${key}.json`)
      if (!text) return null
      try { return JSON.parse(text) } catch { return null }
    },
    list(relDir = 'agent/sessions') {
      const dir = String(relDir || '')
      const allow = dir === 'agent/sessions' || dir === 'agent/memory' || dir === 'codebase-index'
      if (!allow || !fs.existsSync(path.join(root, dir))) throw new Error('evoxData.list 目录不在只读白名单内')
      const realRoot = fs.realpathSync(root)
      const parent = fs.realpathSync(path.join(root, dir))
      if (!parent.startsWith(realRoot + path.sep)) return []
      return fs.readdirSync(parent, { withFileTypes: true })
        .filter((d) => d.isFile())
        .map((d) => `${dir}/${d.name}`)
        .filter(isAllowedRel)
    },
  }
}
