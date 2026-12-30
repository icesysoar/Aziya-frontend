// hda-appearance-gate.ts — H5 HDA 外观档闸纯判定（浏览器/Node 共用，零 IO、零 Node-only 依赖）
// 口径唯一真源：src/hda-appearance-registry.ts（H1 四档闭表 + 度量/语义/变体白名单、H2 DSH 原版映射与原生控件例外）
// 迁出 scripts/aziya-gates.mjs 的原因：渲染层 ui-hda-appearance-injector.ts 需复用同一判定，
// 而脚本含 node:url/fileURLToPath 等 Node-only 依赖，被浏览器构建静态引入会失败（单点真源不复制规则）。
import {
  HDA_METRIC_WHITELIST, HDA_SEMANTIC_TOKEN_ROLES, HDA_SHARED_SEMANTIC_TOKENS,
  getHdaAppearanceProfile, isAllowedHdaMetric, isAllowedHdaPanelVariant,
  isHdaAppearanceProfileId, loadDshProfile, resolveHdaSemanticToken,
  validateHdaAppearanceProfile,
} from './hda-appearance-registry.ts'
import { isRawColorValue, isShellTokenColor } from './node-appearance-contract.ts'

const PRIVATE_VAR_RE = /^var\((--[a-zA-Z0-9-]+)\)$/

export interface HdaGateViolation {
  code: string
  message: string
  where: string
  [key: string]: unknown
}

export interface HdaGateVerdict {
  ok: boolean
  profileId: string
  registered: boolean
  allow: string[]
  violations: HdaGateViolation[]
  counts: { allowed: number; rejected: number; byCode: Record<string, number> }
}

export interface HdaGateSelfCheckCase {
  name: string
  ok: boolean
  codes: string[]
}

type Declaration = Record<string, unknown>

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function hdaProfileWhitelist(profileId: string) {
  const dsh = loadDshProfile()
  const profile = profileId === 'dsh' ? dsh : getHdaAppearanceProfile(profileId)
  if (!profile) return null
  const shellTokens = new Set<string>([
    ...Object.values(HDA_SHARED_SEMANTIC_TOKENS),
    ...Object.values(profile.semanticTokens),
    ...HDA_METRIC_WHITELIST.tokens.map((t) => `var(${t})`),
  ])
  const privateNames = new Map<string, string>()
  if (profileId === 'dsh') {
    for (const [name, target] of Object.entries(dsh.tokenMap)) {
      privateNames.set(name, target)
      shellTokens.add(target)
    }
    for (const [name, target] of Object.entries(dsh.originalMetrics)) {
      privateNames.set(name, target)
      shellTokens.add(target)
    }
  }
  return { profile, shellTokens, privateNames }
}

/**
 * 纯判定函数：按 HDA 外观档白名单审一组外观声明，不改入参、零 IO。
 * 档外三类负例：UNREGISTERED_PROFILE / RAW_COLOR / PRIVATE_VAR，一律判红。
 */
export function checkHdaAppearanceGate(candidate: unknown): HdaGateVerdict {
  const input = obj(candidate)
  const profileId = input.profileId
  const declarations = Array.isArray(input.declarations) ? (input.declarations as unknown[]) : []
  const violations: HdaGateViolation[] = []
  const allow: string[] = []
  const add = (code: string, message: string, where?: unknown): void => {
    violations.push({ code, message, where: where ? String(where) : '' })
  }

  const registered = isHdaAppearanceProfileId(profileId)
  if (!registered) {
    add('UNREGISTERED_PROFILE', `未登记档名：${String(profileId)}（H1 四档闭表：dsh/workbuddy/evox/trae）`)
    for (const raw of declarations) {
      const d = obj(raw)
      add('OUT_OF_PROFILE', `未登记档名 ${String(profileId)} 下的一切外观声明档外判红：${String(d.kind || '?')}`, d.where)
    }
    return {
      ok: false, profileId: String(profileId), registered: false, allow, violations,
      counts: { allowed: 0, rejected: violations.length, byCode: { UNREGISTERED_PROFILE: 1 } },
    }
  }

  const wl = hdaProfileWhitelist(String(profileId))!
  const profileErrors = validateHdaAppearanceProfile(wl.profile)
  for (const e of profileErrors) add('PROFILE_INVALID', `${profileId} 档描述符越权：${e}`)

  for (const raw of declarations) {
    const d = obj(raw)
    const where = String(d.where || '')
    const kind = String(d.kind || '')
    const label = where ? `${where} ` : ''
    if (kind === 'native-control') {
      const scope = profileId === 'dsh' ? loadDshProfile().nativeControlExceptions[String(d.node)] : undefined
      const ok = !!scope
        && scope.renderAlias === d.renderAlias
        && scope.components.includes(String(d.component))
        && scope.tags.includes(String(d.tag))
      if (ok) allow.push(`${label}原生控件例外 ${String(d.node)}/${String(d.component)}/${String(d.renderAlias)}('${String(d.tag)}')`)
      else add('NATIVE_CONTROL_OUT_OF_PROFILE', `${label}裸原生控件 ${String(d.renderAlias || 'h')}('${String(d.tag)}') 不在 ${String(profileId)} 档已登记例外内`, where)
      continue
    }
    if (kind === 'private-var') {
      const name = String(d.name || '')
      const target = wl.privateNames.get(name)
      const mappedTo = d.mappedTo === undefined ? target : d.mappedTo
      const ok = name.startsWith('--') && target && mappedTo === target && wl.shellTokens.has(target)
      if (ok) allow.push(`${label}档内已登记私有变量 ${name} → ${target}`)
      else add('PRIVATE_VAR', `${label}档外私有 CSS 变量 ${name || '(空)'}（${String(profileId)} 档未登记映射到壳 --an-* token）`, where)
      continue
    }
    if (kind === 'metric') {
      const key = String(d.key || '')
      const value = d.value
      const enums = (HDA_METRIC_WHITELIST.enums as Record<string, readonly string[] | undefined>)[key]
      const ok = isAllowedHdaMetric(key, value)
        && (enums ? enums.includes(String(value)) : wl.shellTokens.has(String(value)))
      if (ok) allow.push(`${label}档内白名单度量 ${key}=${String(value)}`)
      else add('METRIC_OUT_OF_PROFILE', `${label}度量越权 ${key}=${String(value)}（只认 H1 度量白名单与 ${String(profileId)} 档已登记壳 token）`, where)
      continue
    }
    if (kind === 'semantic') {
      const role = String(d.role || '')
      const expected = resolveHdaSemanticToken(String(profileId), role)
      const value = d.value
      if (HDA_SEMANTIC_TOKEN_ROLES.includes(role as never) && expected !== null && value === expected) {
        allow.push(`${label}档内语义 token ${role}=${String(value)}`)
      } else if (typeof value === 'string' && !value.startsWith('var(') && isRawColorValue(value)) {
        add('RAW_COLOR', `${label}语义角色 ${role} 出现硬编码颜色/裸色值 ${JSON.stringify(value)}`, where)
      } else {
        add('SEMANTIC_OUT_OF_PROFILE', `${label}语义角色 ${role}=${String(value)} 不是 ${String(profileId)} 档登记的壳语义 token`, where)
      }
      continue
    }
    if (kind === 'panel-variant') {
      const variant = String(d.variant || '')
      if (isAllowedHdaPanelVariant(variant) && (wl.profile.panelVariants as readonly string[]).includes(variant)) {
        allow.push(`${label}档内面板变体 ${variant}`)
      } else {
        add('PANEL_VARIANT_OUT_OF_PROFILE', `${label}面板变体 ${variant} 不在 ${String(profileId)} 档已登记白名单内`, where)
      }
      continue
    }
    if (kind === 'color') {
      const value = d.value
      if (isShellTokenColor(value) && wl.shellTokens.has(String(value))) {
        allow.push(`${label}档内壳语义色 ${String(value)}`)
      } else if (typeof value === 'string' && PRIVATE_VAR_RE.test(value.trim())) {
        add('PRIVATE_VAR', `${label}档外私有 CSS 变量 ${value}（未登记到 ${String(profileId)} 档壳语义 token）`, where)
      } else {
        add('RAW_COLOR', `${label}硬编码颜色/裸色值 ${JSON.stringify(value)}（颜色归壳，禁止写死色值）`, where)
      }
      continue
    }
    add('UNKNOWN_DECLARATION', `${label}未知外观声明类型 ${kind}`, where)
  }

  const byCode: Record<string, number> = {}
  for (const v of violations) byCode[v.code] = (byCode[v.code] || 0) + 1
  return {
    ok: violations.length === 0,
    profileId: String(profileId),
    registered: true,
    allow,
    violations,
    counts: { allowed: allow.length, rejected: violations.length, byCode },
  }
}

/** gate 主链自检：四档白名单放行 + 三类档外负例判红（真实输入不经文件 IO，确定性） */
export function checkHdaAppearanceGateSelfCheck(): { ok: boolean; results: HdaGateSelfCheckCase[] } {
  const dsh = loadDshProfile()
  const cases: { name: string; expectOk: boolean; expectCode?: string; candidate: unknown }[] = []
  for (const id of ['dsh', 'workbuddy', 'evox', 'trae'] as const) {
    const p = dsh.id === id ? dsh : getHdaAppearanceProfile(id)!
    cases.push({
      name: `档内放行:${id}`,
      expectOk: true,
      candidate: {
        profileId: id,
        declarations: [
          { kind: 'semantic', role: 'accent', value: p.accentToken },
          { kind: 'metric', key: 'density', value: 'normal' },
          { kind: 'panel-variant', variant: p.panelVariants[0] },
        ],
      },
    })
  }
  cases.push({
    name: '档内放行:DSH 原生控件例外 + 原版度量/语义 token 映射',
    expectOk: true,
    candidate: {
      profileId: 'dsh',
      declarations: [
        { kind: 'native-control', node: 'dsh.start', component: 'dshStart__TimelineAnnotations', renderAlias: '_dshH', tag: 'textarea' },
        { kind: 'private-var', name: '--dsh-chat-flow-gap', value: '12px', mappedTo: dsh.originalMetrics['--dsh-chat-flow-gap'] },
        { kind: 'private-var', name: '--dsw-alias-bg-base', mappedTo: dsh.tokenMap['--dsw-alias-bg-base'] },
      ],
    },
  })
  cases.push({
    name: '判红①:档外硬编码色值',
    expectOk: false, expectCode: 'RAW_COLOR',
    candidate: { profileId: 'dsh', declarations: [{ kind: 'color', value: 'rgb(240,240,240)' }] },
  })
  cases.push({
    name: '判红②:未登记档名',
    expectOk: false, expectCode: 'UNREGISTERED_PROFILE',
    candidate: { profileId: 'fifth', declarations: [] },
  })
  cases.push({
    name: '判红③:档外私有 CSS 变量',
    expectOk: false, expectCode: 'PRIVATE_VAR',
    candidate: { profileId: 'workbuddy', declarations: [{ kind: 'private-var', name: '--dsw-alias-bg-base', mappedTo: 'var(--an-card)' }] },
  })
  cases.push({
    name: '判红:档外原生控件例外',
    expectOk: false, expectCode: 'NATIVE_CONTROL_OUT_OF_PROFILE',
    candidate: {
      profileId: 'trae',
      declarations: [{ kind: 'native-control', node: 'dsh.start', component: 'dshStart__TimelineAnnotations', renderAlias: '_dshH', tag: 'textarea' }],
    },
  })
  const results = cases.map((c) => {
    const verdict = checkHdaAppearanceGate(c.candidate)
    const codes = verdict.violations.map((v) => v.code)
    const ok = verdict.ok === c.expectOk && (!c.expectCode || codes.includes(c.expectCode))
    return { name: c.name, ok, codes }
  })
  return { ok: results.every((r) => r.ok), results }
}
