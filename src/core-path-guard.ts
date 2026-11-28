/**
 * path-guard.ts — 路径访问四级闸判据（吸收 IcesyAgent 四级语义，不搬代码；2026-10-24 裁「扩档，不新建子系统」）。
 * 在 fs 工具面既有 cwd 写边界（fs-common.assertWithinSandbox）上加可配置区域档位，落 `.aziya/settings/path-guard.json`；OS 级沙盒不强搬（fs 工具跑在后端进程内，没有命令执行面）。
 * 四级：blocked 读也不许（密钥/隐私目录）/ read-only 可读不可写（默认档）/ read-write 工作目录 / full 语义独立但当前与 read-write 同效（预留给执行/删目录）。
 * 匹配：区域前缀最长者胜、按目录段匹配（F:/a/b 不算 F:/a/bc 的前缀）、Windows 大小写不敏感、分隔符统一 `/`；无匹配落 defaultLevel。零 I/O、零时钟，判据只此一份。
 */

import pathMod from 'node:path'

export type PathGuardLevel = 'blocked' | 'read-only' | 'read-write' | 'full'

export const PATH_GUARD_LEVELS: PathGuardLevel[] = ['blocked', 'read-only', 'read-write', 'full']

export interface PathZone {
  /** 目录前缀（绝对路径；`*` 通配不支持 —— 前缀语义足够，通配是第二套真相源） */
  path: string
  level: PathGuardLevel
}

export interface PathGuardPolicy {
  defaultLevel: PathGuardLevel
  zones: PathZone[]
}

export type PathOp = 'read' | 'write'

const LEVEL_RANK: Record<PathGuardLevel, number> = { blocked: 0, 'read-only': 1, 'read-write': 2, full: 3 }

/** 归一：分隔符统一 `/`、压掉尾分隔符、Windows 大小写折叠（非 Windows 也折叠——保守一致） */
export function normalizeZonePath(p: string): string {
  let s = String(p || '').replace(/\\/g, '/').trim()
  if (/^[A-Za-z]:/.test(s)) s = s[0].toLowerCase() + s.slice(1)
  s = s.replace(/\/+/g, '/').replace(/\/$/, '')
  return s.toLowerCase()
}

/** 容错解析：坏条目丢弃如实计数；level 不合形丢弃；path 非绝对丢弃 */
export function parsePathGuardPolicy(raw: unknown): { policy: PathGuardPolicy; dropped: number } {
  const v = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawDefault = String(v.defaultLevel || '').trim()
  const defaultLevel: PathGuardLevel = PATH_GUARD_LEVELS.includes(rawDefault as PathGuardLevel)
    ? (rawDefault as PathGuardLevel)
    : 'read-only'
  const zones: PathZone[] = []
  let dropped = 0
  if (Array.isArray(v.zones)) {
    for (const z of v.zones) {
      const o = z && typeof z === 'object' ? (z as Record<string, unknown>) : null
      const p = o ? String(o.path || '').trim() : ''
      const lv = o ? String(o.level || '').trim() : ''
      if (!p || !PATH_GUARD_LEVELS.includes(lv as PathGuardLevel) || (!p.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(p))) {
        dropped++
        continue
      }
      zones.push({ path: normalizeZonePath(p), level: lv as PathGuardLevel })
    }
  }
  return { policy: { defaultLevel, zones }, dropped }
}

export interface PathZoneMatch {
  level: PathGuardLevel
  /** 命中的区域路径（无命中 = 缺省档，不给） */
  zone?: string
}

/** 区域匹配：最长前缀胜；`F:/a/b` 不匹配 `F:/a/bc`（目录段语义） */
export function matchPathZone(policy: PathGuardPolicy, targetAbs: string): PathZoneMatch {
  const t = normalizeZonePath(targetAbs)
  let best: PathZone | null = null
  for (const z of policy.zones) {
    const zp = z.path
    if (t === zp || t.startsWith(zp.endsWith('/') ? zp : `${zp}/`)) {
      if (!best || zp.length > best.path.length) best = z
    }
  }
  return best ? { level: best.level, zone: best.path } : { level: policy.defaultLevel }
}

export interface PathVerdict {
  ok: boolean
  level: PathGuardLevel
  zone?: string
  /** 拒绝时必给的可诊断理由（谁、为什么、怎么改，§1.6） */
  reason?: string
}

const OP_LABEL: Record<PathOp, string> = { read: '读取', write: '写入' }

/** 一次路径操作的裁决：read 需 ≥ read-only；write 需 ≥ read-write */
export function decidePathOp(policy: PathGuardPolicy, op: PathOp, targetAbs: string): PathVerdict {
  const m = matchPathZone(policy, targetAbs)
  const need: PathGuardLevel = op === 'read' ? 'read-only' : 'read-write'
  if (LEVEL_RANK[m.level] >= LEVEL_RANK[need]) return { ok: true, level: m.level, ...(m.zone ? { zone: m.zone } : {}) }
  const hint = op === 'read'
    ? '把该路径的区域档位调到 read-only 及以上（设置 → path-guard），或改用工作目录内的路径'
    : '把该路径的区域档位调到 read-write 及以上，或把写入目标挪进工作目录'
  return {
    ok: false,
    level: m.level,
    ...(m.zone ? { zone: m.zone } : {}),
    reason: `路径闸拒绝${OP_LABEL[op]}："${targetAbs}" 落在档位「${m.level}」${m.zone ? `（区域 ${m.zone}）` : '（缺省档）'}，${OP_LABEL[op]}需要「${need}」及以上 —— ${hint}`,
  }
}

/**
 * 「一个**已解出来**的绝对路径还在这一根内吗」—— 硬包含闸（2026-11-21 合并：这条判断原先逐字写在 5 处：
 * automation-scheduler.ts、kb-assets.ts 两处、sys-server.ts 两处）。
 * ⚠ 它与上面的 `matchPathZone` 不是同一条，与 `kb-knowledge-store.ts` 的 `insideKbRoot` 也不是一条：
 * 这一条**大小写敏感、按 pathMod.sep 比**，是安全边界；`matchPathZone`/`insideKbRoot` 折平分隔符与大小写，
 * 是策略/读数。把三者并起来会把「仅大小写不同」的路径从拒变成收 —— 那是放宽安全边界，属人的裁定，
 * 所以这里只并等价的 5 处，另两处保留原样，并由 `src/request-guard.test.ts` ⑤ 钉住这个差。
 */
export function isInsideRoot(root: string, abs: string): boolean {
  return abs === root || abs.startsWith(root + pathMod.sep)
}
