#!/usr/bin/env node
/**
 * S21：四套原版外观档（dsh / workbuddy / evox / trae）独立比对与逐屏差异取证。
 *
 * 证据来源（全部只读）：
 *   · S20-RT 真 Electron 隔离实例逐档截图：.scratch/verify-aziya/143931-S20RT-real（manifest + screenshots/*.png）
 *   · H6 DSH 1:1 对照：.scratch/verify-aziya/112332-H6-dsh/dsh-1to1-comparison.json
 *   · H9 四档 1:1 对照：.scratch/verify-aziya/120834-H9-four-profiles/（four-profiles-1to1-comparison.json + scoped-*.css）
 *   · 当前来源真源：src/hda-appearance-registry.ts / src/hda-appearance-generator.ts / src/ui-hda-appearance-injector.ts
 *   · 原版仓只读真源：../DSH、../WorkBuddy、../EvoX、../Trae（只读文件与样式，不改一个字节）
 *
 * 纪律：
 *   · compareSkins() 求值期零写盘 / 零联网 / 零定时（只做只读读取与纯计算，写证据只在 CLI main 收尾）
 *   · 不写死硬编码色值 / 私有 CSS 变量；所有值都从文件或登记表读取
 *   · 每档独立比对、独立证据文件（dsh.json / workbuddy.json / evox.json / trae.json），互不共用输出文件
 *   · 原版无对应界面/样式元素时如实标 N/A 并写明依据，不伪造 1:1；已登记映射与原版值的差异如实列为 delta
 *
 * 用法：node scripts/compare-original-skins.mjs --all
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_CANONICAL_SLOTS,
  DSH_TOKEN_MAP,
  DSH_ORIGINAL_METRICS,
  TRAE_ORIGINAL_METRICS,
  TRAE_TOKEN_MAP,
  WORKBUDDY_ORIGINAL_METRICS,
  WORKBUDDY_TOKEN_MAP,
  EVOX_ORIGINAL_METRICS,
  EVOX_TOKEN_MAP,
  loadDshProfile,
  loadHdaProfile,
  loadMigratedProfile,
} from '../src/hda-appearance-registry.ts'
import {
  generateSkinProfile,
  validateSkinProfileGeneration,
} from '../src/hda-appearance-generator.ts'
import {
  buildScopedProfileCss,
  HDA_INSTANCE_SCOPE_ATTR,
  HDA_APPEARANCE_PROFILE_ATTR,
  HDA_APPEARANCE_SLOT_ATTR,
  HDA_APPEARANCE_ACCENT_ATTR,
} from '../src/ui-hda-appearance-injector.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NODE_ROOT = path.resolve(ROOT, '..')
const PROFILES = [...HDA_APPEARANCE_PROFILE_IDS]
const SLOTS = [...HDA_CANONICAL_SLOTS]
const SLOT_LABELS = {
  sessionList: '会话列表',
  conversation: '对话区',
  composer: '输入区',
  context: '上下文/轨迹',
}
const S20RT_RUN = '143931-S20RT-real'
const H6_DIR = '112332-H6-dsh'
const H9_DIR = '120834-H9-four-profiles'
const PX_PER_REM = 16

const abs = (...p) => path.join(...p)
const scratch = (...p) => abs(ROOT, '.scratch', 'verify-aziya', ...p)
const sourceRoots = {
  dsh: abs(NODE_ROOT, 'DSH'),
  workbuddy: abs(NODE_ROOT, 'WorkBuddy'),
  evox: abs(NODE_ROOT, 'EvoX'),
  trae: abs(NODE_ROOT, 'Trae'),
}
const sourceRootRel = {
  dsh: '../DSH',
  workbuddy: '../WorkBuddy',
  evox: '../EvoX',
  trae: '../Trae',
}

const round = (n, d = 3) => (typeof n === 'number' && Number.isFinite(n) ? Number(n.toFixed(d)) : n)

function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex')
}
function sha256File(file) {
  return sha256(fs.readFileSync(file))
}
function readText(file) {
  return fs.readFileSync(file, 'utf8')
}
function readJson(file) {
  return JSON.parse(readText(file))
}
function fileRecord(file) {
  if (!fs.existsSync(file)) return { path: file, exists: false }
  const buf = fs.readFileSync(file)
  return {
    path: file,
    exists: true,
    bytes: buf.length,
    sha256: sha256(buf),
  }
}
function relNode(p) {
  return path.relative(NODE_ROOT, p).replace(/\\/g, '/')
}
function relRoot(p) {
  return path.relative(ROOT, p).replace(/\\/g, '/')
}

// ── CSS 文本解析（与 H9 测试同口径） ─────────────────────────────────────────
function stripComments(css) {
  return String(css).replace(/\/\*[\s\S]*?\*\//g, '')
}
function parseDecls(body) {
  const out = {}
  for (const part of String(body).split(';')) {
    const line = part.trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx < 0) continue
    out[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim()
  }
  return out
}
function rulesOf(css) {
  const out = []
  for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    out.push({ selector: m[1].trim(), declarations: parseDecls(m[2]) })
  }
  return out
}
function ruleOf(css, selector) {
  const hit = rulesOf(css).find((r) => r.selector === selector)
  if (!hit) throw new Error(`未找到规则 ${selector}`)
  return hit.declarations
}
function parseCustomProps(css) {
  const out = {}
  const clean = stripComments(css)
  for (const m of clean.matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+);/g)) {
    out[m[1]] = m[2].trim()
  }
  return out
}
function normalizePxValue(raw) {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  let m = /^(-?\d*\.?\d+)rem$/.exec(s)
  if (m) return round(Number(m[1]) * PX_PER_REM)
  m = /^(-?\d*\.?\d+)px$/.exec(s)
  if (m) return round(Number(m[1]))
  return null
}
function extractFirstPx(raw) {
  if (typeof raw !== 'string') return null
  const m = /(-?\d*\.?\d+)(px|rem)\b/.exec(raw)
  if (!m) return null
  const n = Number(m[1])
  return round(m[2] === 'rem' ? n * PX_PER_REM : n)
}
function parsePxList(raw) {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  const parts = s.split(/\s+/)
  const px = []
  for (const p of parts) {
    let m = /^(-?\d*\.?\d+)px$/.exec(p)
    if (m) { px.push(round(Number(m[1]))); continue }
    m = /^(-?\d*\.?\d+)rem$/.exec(p)
    if (m) { px.push(round(Number(m[1]) * PX_PER_REM)); continue }
    return null
  }
  return px
}
const pxEqual = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.001)

/** 壳 --an-* 度量 token 表（只读 src 两份样式真源；rem 以 16px 折算） */
function loadShellTokenTables() {
  const designCss = readText(abs(ROOT, 'src', 'node-alpha-design-tokens.css'))
  const typoCss = readText(abs(ROOT, 'src', 'ui-typography.css'))
  const wbCss = readText(abs(ROOT, 'src', 'workbench-tokens.css'))
  const vars = { ...parseCustomProps(designCss), ...parseCustomProps(wbCss), ...parseCustomProps(typoCss) }
  return {
    files: [
      fileRecord(abs(ROOT, 'src', 'node-alpha-design-tokens.css')),
      fileRecord(abs(ROOT, 'src', 'workbench-tokens.css')),
      fileRecord(abs(ROOT, 'src', 'ui-typography.css')),
    ],
    vars,
  }
}
function rawOfToken(tokenRef, vars) {
  const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(String(tokenRef).trim())
  if (!m) return null
  return vars[m[1]] ?? null
}
function resolveTokenPx(tokenRef, vars, depth = 0) {
  if (tokenRef == null || depth > 4) return null
  const s = String(tokenRef).trim()
  const direct = normalizePxValue(s)
  if (direct !== null) return direct
  const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(s)
  if (!m) return null
  const raw = vars[m[1]]
  if (raw == null) return null
  return resolveTokenPx(raw, vars, depth + 1)
}
function tokenRefEqual(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.trim() === b.trim()
}
/** 沿 var(--an-*) 别名链解析到叶子值（最多 6 跳），用于判定两个 token 引用是否等价 */
function resolveTokenLeaf(value, vars, depth = 0) {
  if (value == null || depth > 6) return value
  const s = String(value).trim()
  const m = /^var\((--an-[a-z0-9-]+)\)$/.exec(s)
  if (!m) return s
  const raw = vars[m[1]]
  if (raw == null) return s
  return resolveTokenLeaf(raw, vars, depth + 1)
}
function relationOf(originalValue, injectedValue, vars) {
  const injectedPx = resolveTokenPx(injectedValue, vars)
  const injectedLeaf = resolveTokenLeaf(injectedValue, vars)
  if (originalValue == null) return { relation: 'n/a', originalPx: null, injectedPx, injectedResolved: injectedLeaf }
  const originalPx = resolveTokenPx(originalValue, vars)
  const originalLeaf = resolveTokenLeaf(originalValue, vars)
  if (tokenRefEqual(originalValue, injectedValue)) return { relation: 'equal', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
  if (originalLeaf != null && injectedLeaf != null && originalLeaf === injectedLeaf && parsePxList(originalValue) == null) {
    return { relation: 'equal', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf, viaAlias: true }
  }
  const op = parsePxList(stripImportant(originalValue))
  if (originalPx != null && injectedPx != null) {
    if (Math.abs(originalPx - injectedPx) < 0.001) return { relation: 'equal', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
    return { relation: 'different', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
  }
  if (op != null && injectedPx != null) {
    if (op.every((v) => Math.abs(v - injectedPx) < 0.001)) return { relation: 'equal', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
    return { relation: 'different', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
  }
  return { relation: 'different', originalPx, injectedPx, originalResolved: originalLeaf, injectedResolved: injectedLeaf }
}
function stripImportant(raw) {
  return typeof raw === 'string' ? raw.replace(/\s*!important\s*$/i, '').trim() : raw
}

// ── H9 同口径逐项对照（纯字符串 + 登记表） ───────────────────────────────────
const DSH_SLOT_SOURCES = [
  { slot: 'sessionList', rel: 'dsh-sidebar-original.css', selector: '.dsh-sess .root' },
  { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .convRoot' },
  { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .header' },
  { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .mdBody' },
  { slot: 'conversation', rel: 'dsh-chat-original.css', selector: '.dsh-chat .composerStack' },
  { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .root' },
  { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .dock' },
  { slot: 'composer', rel: 'dsh-inputbar-original.css', selector: '.dsh-in .notice' },
  { slot: 'context', rel: 'dsh-trajectory-original.css', selector: '.dsh-tl .root' },
  { slot: 'context', rel: 'dsh-trajectory-original.css', selector: '.dsh-tl .inner' },
]
function originalRuleOfDsh(rel, selector) {
  const text = stripComments(readText(abs(sourceRoots.dsh, 'src', 'styles', rel)))
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() === selector) return parseDecls(m[2])
  }
  throw new Error(`DSH 原版样式未找到 ${rel} :: ${selector}`)
}
function mapDshOriginalDeclaration(prop, value, dsh) {
  if (dsh.originalMetrics[prop]) return dsh.originalMetrics[prop]
  return value.replace(/var\((--[a-z0-9-]+)(?:,[^)]*)?\)/gi, (whole, name) => dsh.originalMetrics[name] ?? dsh.tokenMap[name] ?? whole)
}
function comparisonsForDsh(instanceId, css) {
  const dsh = loadDshProfile()
  const scope = `[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`
  const out = []
  for (const { slot, rel, selector } of DSH_SLOT_SOURCES) {
    const scopedSelector = `${scope} ${selector}`
    const injected = ruleOf(css, scopedSelector)
    const original = originalRuleOfDsh(rel, selector)
    for (const [prop, value] of Object.entries(injected)) {
      const has = Object.prototype.hasOwnProperty.call(original, prop)
      const expected = has ? mapDshOriginalDeclaration(prop, original[prop], dsh) : null
      out.push({
        slot,
        source: `DSH/src/styles/${rel}`,
        selector,
        property: prop,
        originalValue: has ? original[prop] : null,
        mappedValue: expected,
        injectedValue: value,
        match: has && value === expected,
      })
    }
  }
  return out
}

const MIGRATED_SOURCES = {
  trae: {
    originalMetrics: TRAE_ORIGINAL_METRICS,
    tokenMap: TRAE_TOKEN_MAP,
    source: 'src/hda-appearance-registry.ts::TRAE_ORIGINAL_METRICS / TRAE_TOKEN_MAP（Trae 原版四板块消费壳 --an-* 语义令牌）',
  },
  workbuddy: {
    originalMetrics: WORKBUDDY_ORIGINAL_METRICS,
    tokenMap: WORKBUDDY_TOKEN_MAP,
    source: 'src/hda-appearance-registry.ts::WORKBUDDY_ORIGINAL_METRICS / WORKBUDDY_TOKEN_MAP（WorkBuddy 原版四板块无包内 CSS）',
  },
  evox: {
    originalMetrics: EVOX_ORIGINAL_METRICS,
    tokenMap: EVOX_TOKEN_MAP,
    source: 'EvoX/src/styles/evox.css + src/hda-appearance-registry.ts::EVOX_ORIGINAL_METRICS / EVOX_TOKEN_MAP',
  },
}
function comparisonsForMigrated(id, instanceId, css) {
  const profile = loadHdaProfile(id)
  const { originalMetrics, tokenMap, source } = MIGRATED_SOURCES[id]
  const scope = `[${HDA_INSTANCE_SCOPE_ATTR}="${instanceId}"]`
  const out = []
  const divergences = []

  for (const [role, mapped] of Object.entries(tokenMap)) {
    const inProfile = role === 'accent'
      ? profile.accentToken
      : profile.semanticTokens[role]
    const item = {
      slot: 'semanticTokens',
      source,
      selector: `profile.semanticTokens.${role}`,
      property: role,
      originalValue: mapped,
      mappedValue: mapped,
      injectedValue: String(inProfile ?? ''),
      match: inProfile === mapped,
    }
    if (item.match) out.push(item)
    else divergences.push(item)
  }

  const metricToProfileKey = {
    'trae.inspect-row.gap': 'gap',
    'trae.inspect-row.padding': 'padding',
    'trae.inspect-row.radius': 'radius',
    'trae.inspect-row.badge-padding': 'padding',
    'wb.panel.gap': 'gap',
    'wb.panel.padding': 'padding',
    'wb.composer.height': 'height',
    'wb.panel.radius': 'radius',
    'evox.root.radius': 'radius',
    'evox.sidebar.padding': 'padding',
    'evox.chat.gap': 'gap',
    'evox.chat.padding': 'padding',
    'evox.trajectory.height': 'height',
  }
  const radiusTokenOf = (radius) => `var(--an-radius-${radius})`
  const metricPropOf = { gap: 'gap', padding: 'padding', radius: 'border-radius', height: 'min-height' }
  for (const [metricKey, original] of Object.entries(originalMetrics)) {
    const key = metricToProfileKey[metricKey]
    const mapped = key === 'radius' ? radiusTokenOf(profile.metrics.radius) : profile.metrics[key ?? '']
    if (!mapped || !key) continue
    const prop = metricPropOf[key]
    const slot = prop === 'min-height' ? 'composer' : 'sessionList'
    const injectedActual = ruleOf(css, `${scope} [${HDA_APPEARANCE_SLOT_ATTR}="${slot}"]`)[prop] ?? ''
    const item = {
      slot: 'metrics',
      source,
      selector: `${metricKey} → profile.metrics.${key} → ${prop}`,
      property: metricKey,
      originalValue: original,
      mappedValue: mapped,
      injectedValue: injectedActual,
      match: original === mapped && injectedActual === mapped,
    }
    if (item.match) out.push(item)
    else divergences.push(item)
  }

  const slotExpected = {
    background: profile.semanticTokens.surface,
    color: profile.semanticTokens.text,
    'border-color': profile.semanticTokens.border,
    'border-radius': radiusTokenOf(profile.metrics.radius),
    gap: profile.metrics.gap,
    padding: profile.metrics.padding,
    'min-height': profile.metrics.height,
  }
  for (const slot of HDA_CANONICAL_SLOTS) {
    const selector = `${scope} [${HDA_APPEARANCE_SLOT_ATTR}="${slot}"]`
    const injected = ruleOf(css, selector)
    for (const [prop, expected] of Object.entries(slotExpected)) {
      if (prop === 'min-height' && slot !== 'composer') continue
      const actual = injected[prop] ?? ''
      out.push({
        slot,
        source,
        selector,
        property: prop,
        originalValue: expected,
        mappedValue: expected,
        injectedValue: actual,
        match: actual === expected,
      })
    }
  }
  const accentSelector = `${scope} [${HDA_APPEARANCE_ACCENT_ATTR}]`
  const accentInjected = ruleOf(css, accentSelector).color
  out.push({
    slot: 'accent',
    source,
    selector: accentSelector,
    property: 'color',
    originalValue: tokenMap.accent,
    mappedValue: profile.accentToken,
    injectedValue: accentInjected,
    match: accentInjected === tokenMap.accent && profile.accentToken === tokenMap.accent,
  })
  return { comparisons: out, divergences }
}

// ── S20-RT 真实截图像素核验（pngjs 解码，纯读） ─────────────────────────────
function analyzeScreenshots(manifest) {
  const byProfile = {}
  const rawPng = {}
  for (const rec of manifest.profiles) {
    const file = rec.screenshot?.path || scratch(S20RT_RUN, 'screenshots', `${rec.profile}.png`)
    const exists = fs.existsSync(file)
    if (!exists) {
      byProfile[rec.profile] = { file, exists: false }
      continue
    }
    const buf = fs.readFileSync(file)
    const actualSha = sha256(buf)
    const png = PNG.sync.read(buf)
    rawPng[rec.profile] = { png, rec }
    const r = rec.rect
    const x0 = Math.max(0, Math.round(r.x))
    const y0 = Math.max(0, Math.round(r.y))
    const w = Math.min(png.width - x0, Math.round(r.w))
    const h = Math.min(png.height - y0, Math.round(r.h))
    const raw = Buffer.alloc(w * h * 4)
    const colors = new Set()
    let sumR = 0
    let sumG = 0
    let sumB = 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const si = ((y0 + y) * png.width + (x0 + x)) * 4
        const di = (y * w + x) * 4
        png.data.copy(raw, di, si, si + 4)
        const rr = png.data[si]
        const gg = png.data[si + 1]
        const bb = png.data[si + 2]
        sumR += rr
        sumG += gg
        sumB += bb
        colors.add((rr << 16) | (gg << 8) | bb)
      }
    }
    const n = w * h
    byProfile[rec.profile] = {
      manifest: {
        path: rec.screenshot.path,
        relative: rec.screenshot.relative,
        bytes: rec.screenshot.bytes,
        sha256: rec.screenshot.sha256,
        png: rec.screenshot.png,
      },
      exists: true,
      actual: {
        path: file,
        bytes: buf.length,
        sha256: actualSha,
        png: { width: png.width, height: png.height },
      },
      bytesMatch: buf.length === rec.screenshot.bytes,
      sha256Match: actualSha === rec.screenshot.sha256,
      pngSizeMatch: png.width === rec.screenshot.png?.width && png.height === rec.screenshot.png?.height,
      pixel: {
        scope: 'S20-RT 截图内该档节点矩形裁切（rect 取整，项目对齐）',
        rectRounded: { x: x0, y: y0, w, h },
        pixels: n,
        distinctColors: colors.size,
        meanRGB: { r: round(sumR / n, 3), g: round(sumG / n, 3), b: round(sumB / n, 3) },
        cropSha256: sha256(raw),
        fullFrame: { width: png.width, height: png.height, pixels: png.width * png.height },
      },
      _raw: raw,
      _w: w,
      _h: h,
      _png: png,
    }
  }

  const pairwise = {}
  const ids = Object.keys(byProfile).filter((id) => byProfile[id].exists)
  for (const a of ids) {
    pairwise[a] = []
    for (const b of ids) {
      if (a === b) continue
      const A = byProfile[a]
      const B = byProfile[b]
      // 整屏逐像素（RGB 任一通道不等即计 1）
      let fullDiff = 0
      const W = Math.min(A.actual.png.width, B.actual.png.width)
      const H = Math.min(A.actual.png.height, B.actual.png.height)
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * A._png.width + x) * 4
          const j = (y * B._png.width + x) * 4
          if (A._png.data[i] !== B._png.data[j] || A._png.data[i + 1] !== B._png.data[j + 1] || A._png.data[i + 2] !== B._png.data[j + 2]) fullDiff++
        }
      }
      // 节点裁切逐像素（通道最大差 > 2 计 1）；并做 ±2px 平移对齐取最优
      const w = Math.min(A._w, B._w)
      const h = Math.min(A._h, B._h)
      let cropDiff = 0
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * A._w + x) * 4
          const j = (y * B._w + x) * 4
          let d = 0
          for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(A._raw[i + c] - B._raw[j + c]))
          if (d > 2) cropDiff++
        }
      }
      let best = null
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          let diff = 0
          let tot = 0
          for (let y = Math.max(0, dy); y < Math.min(A._h, h + dy); y++) {
            for (let x = Math.max(0, dx); x < Math.min(A._w, w + dx); x++) {
              const i = (y * A._w + x) * 4
              const j = ((y - dy) * B._w + (x - dx)) * 4
              let d = 0
              for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(A._raw[i + c] - B._raw[j + c]))
              tot++
              if (d > 2) diff++
            }
          }
          const ratio = tot ? diff / tot : 0
          if (!best || ratio < best.ratio) best = { dx, dy, diffPixels: diff, comparedPixels: tot, ratio: round(ratio, 6) }
        }
      }
      pairwise[a].push({
        otherProfile: b,
        fullFrame: {
          comparedPixels: W * H,
          diffPixels: fullDiff,
          diffRatio: round(fullDiff / (W * H), 6),
        },
        nodeCrop: {
          comparedPixels: w * h,
          diffPixels: cropDiff,
          diffRatio: round(cropDiff / (w * h), 6),
          channelThreshold: 2,
          alignedBestShift: best,
        },
      })
    }
  }
  for (const id of Object.keys(byProfile)) {
    if (!byProfile[id].exists) continue
    byProfile[id].pixel.pairwise = pairwise[id] || []
    delete byProfile[id]._raw
    delete byProfile[id]._png
    delete byProfile[id]._w
    delete byProfile[id]._h
  }
  return byProfile
}

// ── 原版仓只读扫描与度量核查 ─────────────────────────────────────────────────
function listFilesRecursive(dir) {
  const out = []
  if (!fs.existsSync(dir)) return out
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) out.push(full)
    }
  }
  walk(dir)
  return out
}
function scanSourceTree(rootDir) {
  const files = listFilesRecursive(rootDir)
  const cssExts = ['.css', '.scss', '.less', '.sass']
  const cssFiles = files.filter((f) => cssExts.includes(path.extname(f).toLowerCase()))
  const usedTokens = new Set()
  for (const f of files) {
    let text = ''
    try { text = readText(f) } catch { continue }
    for (const m of text.matchAll(/--an-[a-z0-9-]+/g)) usedTokens.add(m[0])
  }
  return {
    root: rootDir,
    files: files.length,
    cssFiles: cssFiles.length,
    cssFileList: cssFiles.map((f) => path.relative(NODE_ROOT, f).replace(/\\/g, '/')),
    anTokensUsed: [...usedTokens].sort(),
  }
}

function auditDshOriginal(vars, shellTok) {
  const dshRoot = sourceRoots.dsh
  const files = [
    fileRecord(abs(dshRoot, 'src', 'styles', 'dsh-sidebar-original.css')),
    fileRecord(abs(dshRoot, 'src', 'styles', 'dsh-chat-original.css')),
    fileRecord(abs(dshRoot, 'src', 'styles', 'dsh-inputbar-original.css')),
    fileRecord(abs(dshRoot, 'src', 'styles', 'dsh-trajectory-original.css')),
    fileRecord(abs(dshRoot, '.build', 'shell-dsh-tokens.css')),
    fileRecord(abs(dshRoot, 'scripts', 'dsw-to-an.mjs')),
    fileRecord(abs(dshRoot, '.tmp', 'main-shell.css')),
  ]
  const tokenProps = parseCustomProps(readText(abs(dshRoot, '.build', 'shell-dsh-tokens.css')))
  const mainShellProps = parseCustomProps(readText(abs(dshRoot, '.tmp', 'main-shell.css')))
  const metricAudit = []
  for (const [key, mapped] of Object.entries(DSH_ORIGINAL_METRICS)) {
    const origFromToken = tokenProps[key]
    const origFromShell = mainShellProps[key]
    const origRaw = origFromToken ?? origFromShell ?? null
    const origFile = origFromToken != null ? 'DSH/.build/shell-dsh-tokens.css' : (origFromShell != null ? 'DSH/.tmp/main-shell.css' : null)
    const origPx = extractFirstPx(origRaw)
    const mappedToken = /^var\((--an-[a-z0-9-]+)\)$/.exec(mapped)?.[1] ?? null
    const mappedRaw = mappedToken ? shellTok.vars[mappedToken] ?? null : null
    const mappedPx = resolveTokenPx(mapped, shellTok.vars)
    const deltaPx = origPx != null && mappedPx != null ? round(mappedPx - origPx) : null
    metricAudit.push({
      metricKey: key,
      originalFile: origFile,
      originalValueRaw: origRaw,
      originalPx: origPx,
      mappedToken: mapped,
      mappedTokenRaw: mappedRaw,
      mappedPx,
      deltaPx,
      equalPx: origPx != null && mappedPx != null && Math.abs(deltaPx) < 0.001,
    })
  }
  // DSW_TO_AN 原版脚本交叉核对
  const dswText = readText(abs(dshRoot, 'scripts', 'dsw-to-an.mjs'))
  const dswMap = {}
  for (const m of dswText.matchAll(/'([^']+)':\s*'([^']+)'/g)) dswMap[m[1]] = m[2]
  const tokenAudit = Object.entries(DSH_TOKEN_MAP).map(([key, value]) => {
    const orig = dswMap[key] ?? null
    const expected = orig ? `var(${orig})` : null
    return { key, registryValue: value, originalScriptValue: expected, equal: expected === value }
  })
  return {
    files,
    originalMetrics: {
      registeredCount: Object.keys(DSH_ORIGINAL_METRICS).length,
      pxEqualCount: metricAudit.filter((m) => m.equalPx).length,
      pxDeltaCount: metricAudit.filter((m) => !m.equalPx).length,
      entries: metricAudit,
    },
    tokenMap: {
      registeredCount: Object.keys(DSH_TOKEN_MAP).length,
      originalScriptEntryCount: Object.keys(dswMap).length,
      equalCount: tokenAudit.filter((t) => t.equal).length,
      mismatchEntries: tokenAudit.filter((t) => !t.equal),
      entries: tokenAudit,
    },
  }
}

function auditWorkbuddyOriginal(vars) {
  const scan = scanSourceTree(abs(sourceRoots.workbuddy, 'src'))
  const metricAudit = []
  for (const [key, mapped] of Object.entries(WORKBUDDY_ORIGINAL_METRICS)) {
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(mapped)?.[1] ?? null
    metricAudit.push({
      metricKey: key,
      originalFile: null,
      originalValueRaw: null,
      originalPx: null,
      mappedToken: mapped,
      mappedTokenRaw: tokenName ? vars[tokenName] ?? null : null,
      mappedPx: resolveTokenPx(mapped, vars),
      deltaPx: null,
      equalPx: null,
      note: 'N/A：WorkBuddy 原版四板块无包内 CSS（实扫 src 无样式文件），原版真源为壳官方四板块 + --an-wb-* 语义令牌（H8 登记）',
    })
  }
  const tokenAudit = Object.entries(WORKBUDDY_TOKEN_MAP).map(([role, value]) => {
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(value)?.[1] ?? null
    return {
      role,
      registryValue: value,
      tokenName,
      tokenRaw: tokenName ? vars[tokenName] ?? null : null,
      presentInOriginalCss: false,
      note: 'N/A：原版 src 无 CSS；原版通过壳官方面板消费 --an-wb-* 令牌，H8 登记为语义映射',
    }
  })
  return {
    files: [fileRecord(abs(sourceRoots.workbuddy, 'PACKAGE-CONTRACT.md')), fileRecord(abs(sourceRoots.workbuddy, 'package.manifest.json'))],
    scan,
    originalMetrics: {
      registeredCount: Object.keys(WORKBUDDY_ORIGINAL_METRICS).length,
      pxEqualCount: null,
      pxDeltaCount: null,
      entries: metricAudit,
    },
    tokenMap: {
      registeredCount: Object.keys(WORKBUDDY_TOKEN_MAP).length,
      originalScriptEntryCount: null,
      equalCount: null,
      mismatchEntries: [],
      entries: tokenAudit,
    },
  }
}

function auditEvoxOriginal(vars) {
  const evoxCssFile = abs(sourceRoots.evox, 'src', 'styles', 'evox.css')
  const evoxCss = readText(evoxCssFile)
  const rules = rulesOf(evoxCss)
  const ruleMap = {}
  for (const r of rules) if (!(r.selector in ruleMap)) ruleMap[r.selector] = r.declarations
  const tokensUsed = [...new Set([...evoxCss.matchAll(/--an-[a-z0-9-]+/g)].map((m) => m[0]))].sort()

  const metricAudit = []
  for (const [key, mapped] of Object.entries(EVOX_ORIGINAL_METRICS)) {
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(mapped)?.[1] ?? null
    const mappedRaw = tokenName ? vars[tokenName] ?? null : null
    const mappedPx = resolveTokenPx(mapped, vars)
    let originalCss = null
    let originalPx = null
    if (key === 'evox.composer.radius') {
      const box = ruleMap['.evox-composer-box'] || {}
      const v = box['border-radius'] ?? null
      originalCss = v ? { selector: '.evox-composer-box', property: 'border-radius', value: v } : null
      originalPx = extractFirstPx(v)
    } else if (key === 'evox.sidebar.padding') {
      const v = ruleMap['.evox-sidebar']?.['padding'] ?? null
      originalCss = v ? { selector: '.evox-sidebar', property: 'padding', value: v } : null
      originalPx = parsePxList(v)
    } else if (key === 'evox.chat.gap') {
      const v = ruleMap['.evox-chat-stack']?.['gap'] ?? null
      originalCss = v ? { selector: '.evox-chat-stack', property: 'gap', value: v } : null
      originalPx = parsePxList(v)
    } else if (key === 'evox.root.radius') {
      originalCss = null // 原版根级圆角基准只出现在注释口径，样式里没有根选择器声明；不编造
    } else if (key === 'evox.chat.padding') {
      originalCss = null // .evox-chat-stack / .evox-card 无 padding 声明
    } else if (key === 'evox.trajectory.height') {
      originalCss = null // 原版三节点无 trajectory/context 选择器
    }
    const origList = Array.isArray(originalPx) ? originalPx : (typeof originalPx === 'number' ? [originalPx] : null)
    const single = origList && origList.length === 1 ? origList[0] : null
    const deltaPx = single != null && mappedPx != null ? round(mappedPx - single) : null
    const equalPx = single != null && mappedPx != null ? Math.abs(mappedPx - single) < 0.001 : null
    metricAudit.push({
      metricKey: key,
      originalFile: originalCss ? 'EvoX/src/styles/evox.css' : null,
      originalValueRaw: originalCss ? originalCss.value : null,
      originalCssSelector: originalCss ? originalCss.selector : null,
      originalPx: originalPx,
      mappedToken: mapped,
      mappedTokenRaw: mappedRaw,
      mappedPx,
      deltaPx,
      equalPx,
      note: originalCss
        ? (Array.isArray(originalPx) && originalPx.length > 1 ? '原版为多值声明，不能与单值 token 做 1:1 数值等价' : undefined)
        : '原版 evox.css 无对应选择器/声明；仅登记表有值',
    })
  }
  const tokenAudit = Object.entries(EVOX_TOKEN_MAP).map(([role, value]) => {
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(value)?.[1] ?? null
    return {
      role,
      registryValue: value,
      tokenName,
      tokenRaw: tokenName ? vars[tokenName] ?? null : null,
      presentInOriginalCss: tokenName ? tokensUsed.includes(tokenName) : false,
    }
  })
  const contextSelectors = rules.map((r) => r.selector).filter((s) => /trajectory|timeline|context/i.test(s))
  return {
    files: [
      fileRecord(evoxCssFile),
      fileRecord(abs(sourceRoots.evox, '.build', 'an-preview-tokens.css')),
    ],
    scan: { cssLines: evoxCss.split(/\r?\n/).length, cssRuleCount: rules.length, anTokensUsedCount: tokensUsed.length, contextSelectors },
    originalMetrics: {
      registeredCount: Object.keys(EVOX_ORIGINAL_METRICS).length,
      entries: metricAudit,
    },
    tokenMap: {
      registeredCount: Object.keys(EVOX_TOKEN_MAP).length,
      entries: tokenAudit,
    },
  }
}

function auditTraeOriginal(vars) {
  const stylesFile = abs(sourceRoots.trae, 'src', 'styles.ts')
  const stylesTs = readText(stylesFile)
  const m = /export const CSS = `([\s\S]*?)`/.exec(stylesTs)
  const cssTemplate = m ? m[1] : ''
  const ruleMap = {}
  for (const r of rulesOf(cssTemplate)) if (!(r.selector in ruleMap)) ruleMap[r.selector] = r.declarations
  const tokensUsed = [...new Set([...cssTemplate.matchAll(/--an-[a-z0-9-]+/g)].map((x) => x[0]))].sort()
  const scan = scanSourceTree(abs(sourceRoots.trae, 'src'))

  const metricSpec = {
    'trae.inspect-row.gap': { selector: '.trae-git__inspect-row', property: 'gap' },
    'trae.inspect-row.padding': { selector: '.trae-git__inspect-row', property: 'padding' },
    'trae.inspect-row.radius': { selector: '.trae-git__inspect-row', property: 'border-radius' },
    'trae.inspect-row.font-size': { selector: '.trae-git__inspect-row', property: 'font-size' },
    'trae.inspect-row.badge-radius': { selector: '.trae-git__inspect-badge', property: 'border-radius' },
    'trae.inspect-row.badge-padding': { selector: '.trae-git__inspect-badge', property: 'padding' },
  }
  const metricAudit = []
  for (const [key, mapped] of Object.entries(TRAE_ORIGINAL_METRICS)) {
    const spec = metricSpec[key]
    const raw = spec ? ruleMap[spec.selector]?.[spec.property] ?? null : null
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(mapped)?.[1] ?? null
    const mappedRaw = tokenName ? vars[tokenName] ?? null : null
    const mappedPx = typeof resolveTokenPx(mapped, vars) === 'number' ? resolveTokenPx(mapped, vars) : null
    const origPxList = raw != null ? parsePxList(stripImportant(raw)) : null
    const deltaPx = origPxList && origPxList.length === 1 && mappedPx != null ? round(mappedPx - origPxList[0]) : null
    const equalPx = origPxList && origPxList.length === 1 && mappedPx != null ? Math.abs(mappedPx - origPxList[0]) < 0.001 : (raw != null && mappedRaw === raw)
    metricAudit.push({
      metricKey: key,
      originalFile: raw != null ? 'Trae/src/styles.ts' : null,
      originalCssSelector: spec?.selector ?? null,
      originalCssProperty: spec?.property ?? null,
      originalValueRaw: raw,
      originalPx: origPxList,
      mappedToken: mapped,
      mappedTokenRaw: mappedRaw,
      mappedPx,
      deltaPx,
      equalPx,
    })
  }
  const containerPadding = ruleMap['.trae-git__inspect']?.['padding'] ?? null
  const tokenAudit = Object.entries(TRAE_TOKEN_MAP).map(([role, value]) => {
    const tokenName = /^var\((--an-[a-z0-9-]+)\)$/.exec(value)?.[1] ?? null
    return {
      role,
      registryValue: value,
      tokenName,
      tokenRaw: tokenName ? vars[tokenName] ?? null : null,
      presentInOriginalCss: tokenName ? tokensUsed.includes(tokenName) : false,
    }
  })
  return {
    files: [fileRecord(stylesFile), fileRecord(abs(sourceRoots.trae, 'PACKAGE-CONTRACT.md'))],
    scan: { ...scan, stylesTemplateChars: cssTemplate.length, tokensUsedInStylesTs: tokensUsed, containerPadding },
    originalMetrics: {
      registeredCount: Object.keys(TRAE_ORIGINAL_METRICS).length,
      entries: metricAudit,
    },
    tokenMap: {
      registeredCount: Object.keys(TRAE_TOKEN_MAP).length,
      entries: tokenAudit,
    },
  }
}

// ── 组装单档证据（纯计算；不写盘） ────────────────────────────────────────────
function buildProfileEvidence(profileId, ctx) {
  const { manifest, shots, shellTok, refs } = ctx
  const profile = loadHdaProfile(profileId)
  const manifestProfile = manifest.profiles.find((p) => p.profile === profileId)
  const checks = []
  const addCheck = (id, label, pass, detail = '') => {
    checks.push({ id, label, pass: Boolean(pass), detail })
    return Boolean(pass)
  }

  // 1) S20-RT 清单层
  addCheck('s20rt-verdict', 'S20-RT 真 Electron 隔离运行 verdict=PASS', manifest.verdict === 'PASS', String(manifest.verdict))
  addCheck('s20rt-profile', 'S20-RT 清单含本档记录', Boolean(manifestProfile), manifestProfile ? `instanceId=${manifestProfile.instanceId}` : 'missing')
  const shot = shots[profileId] || {}
  addCheck('shot-exists', '本档 S20-RT 截图存在', shot.exists === true, shot.actual?.path || 'missing')
  addCheck('shot-sha', '截图 sha256 与 S20-RT 清单一致', shot.sha256Match === true, `${shot.actual?.sha256?.slice(0, 16)} vs ${shot.manifest?.sha256?.slice(0, 16)}`)
  addCheck('shot-bytes', '截图像素字节数与清单一一致', shot.bytesMatch === true, `${shot.actual?.bytes} vs ${shot.manifest?.bytes}`)
  addCheck('shot-size', '截图 PNG 尺寸与清单一一致', shot.pngSizeMatch === true, `${shot.actual?.png?.width}x${shot.actual?.png?.height}`)

  // 2) 真实壳注入 CSS 与 S20-RT 清单逐字节一致（用清单里的真实实例 id 重建 CSS）
  const realCss = manifestProfile ? buildScopedProfileCss(profileId, manifestProfile.instanceId) : ''
  const realCssSha = sha256(Buffer.from(realCss, 'utf8'))
  const realStyle = manifestProfile?.style || {}
  addCheck('real-css-sha', '按真实实例 id 重建的作用域 CSS 与 S20-RT 注入一致（sha256/chars）',
    Boolean(manifestProfile) && realCssSha === realStyle.sha256 && realCss.length === realStyle.chars,
    `chars ${realCss.length}/${realStyle.chars} sha ${realCssSha.slice(0, 12)}/${String(realStyle.sha256 || '').slice(0, 12)}`)
  const slotRuleCount = (realCss.match(/\[data-hda-slot=/g) || []).length
  addCheck('real-css-scope', '重建 CSS 作用域正确（含真实实例 id 且四槽规则=4）',
    Boolean(manifestProfile) && realCss.includes(`[${HDA_INSTANCE_SCOPE_ATTR}="${manifestProfile.instanceId}"]`) && slotRuleCount === 4,
    `slotRules=${slotRuleCount}`)

  // 3) H9 scoped CSS 文件与当前重建一致
  const h9CssPath = scratch(H9_DIR, `scoped-${profileId}.css`)
  const h9Css = readText(h9CssPath)
  const freshH9Css = buildScopedProfileCss(profileId, `hda-h9-${profileId}`)
  addCheck('h9-scoped-css', 'H9 scoped CSS 文件与当前真源重建一致', h9Css === freshH9Css,
    `chars ${h9Css.length}/${freshH9Css.length} sha ${sha256(h9Css).slice(0, 12)}`)

  // 4) 逐项 1:1 对照（H9 同口径重算）
  const h9CssForCompare = freshH9Css
  let fresh
  if (profileId === 'dsh') {
    const comparisons = comparisonsForDsh(`hda-h9-${profileId}`, h9CssForCompare)
    fresh = { comparisons, divergences: [] }
  } else {
    fresh = comparisonsForMigrated(profileId, `hda-h9-${profileId}`, h9CssForCompare)
  }
  const freshMismatches = fresh.comparisons.filter((c) => !c.match)
  addCheck('fresh-comparisons', '当前真源逐项 1:1 对照全部 match（0 mismatch）',
    freshMismatches.length === 0 && fresh.comparisons.length > 10,
    `${fresh.comparisons.length} declarations, mismatch=${freshMismatches.length}`)

  // 5) H9 证据复现
  const h9Block = refs.h9.profiles[profileId]
  const h9ComparisonsSame = JSON.stringify(h9Block?.comparisons) === JSON.stringify(fresh.comparisons)
  const h9DivergencesSame = JSON.stringify(h9Block?.divergences) === JSON.stringify(fresh.divergences)
  addCheck('h9-reproduced', 'H9 记录的 comparisons / divergences 可被当前真源逐项复现',
    h9ComparisonsSame && h9DivergencesSame,
    `comparisons=${h9Block?.comparisons?.length} divergences=${h9Block?.divergences?.length} same=${h9ComparisonsSame}/${h9DivergencesSame}`)

  // 6) H6（仅 DSH）复现
  let h6Ref = null
  if (profileId === 'dsh') {
    const h6 = refs.h6
    const h6Comparisons = h6?.comparisons ?? []
    const proj = (list) => list.map((c) => ({ slot: c.slot, source: c.source, selector: c.selector, property: c.property, originalValue: c.originalValue, mappedValue: c.mappedValue, injectedValue: c.injectedValue, match: c.match }))
    const same = JSON.stringify(proj(h6Comparisons)) === JSON.stringify(proj(fresh.comparisons))
    h6Ref = {
      file: fileRecord(abs(scratch(H6_DIR), 'dsh-1to1-comparison.json')),
      comparedDeclarations: h6?.comparedDeclarations ?? null,
      allMatched: h6?.allMatched ?? null,
      reproducedByFresh: same,
      freshCompared: fresh.comparisons.length,
    }
    addCheck('h6-reproduced', 'H6 DSH 1:1 对照记录可被当前真源逐项复现', same && h6?.allMatched === true,
      `h6=${h6Comparisons.length} fresh=${fresh.comparisons.length}`)
  }
  addCheck('h6-or-h9-scope', 'H6/H9 对照范围覆盖四槽（每槽至少 1 条）', SLOTS.every((s) => fresh.comparisons.some((c) => c.slot === s)),
    SLOTS.map((s) => `${s}:${fresh.comparisons.filter((c) => c.slot === s).length}`).join(' '))

  // 7) 生成器（H1/H8 基线）与登记档一致
  const manifestInput = {
    workflow: profileId,
    requirements: [{ id: `${profileId}.s21`, text: 'S21 原版外观档比对' }],
    dataFlow: [{ source: 'step', target: 'step', kind: 'message' }],
    appearance: profileId,
  }
  const genErrors = validateSkinProfileGeneration(manifestInput)
  let genProfile = null
  let genError = null
  try { genProfile = genErrors.length ? null : generateSkinProfile(manifestInput) } catch (e) { genError = String(e?.message || e) }
  const genMatches = Boolean(genProfile) &&
    JSON.stringify(genProfile.metrics) === JSON.stringify(profile.metrics) &&
    JSON.stringify(genProfile.semanticTokens) === JSON.stringify(profile.semanticTokens) &&
    JSON.stringify(genProfile.panelVariants) === JSON.stringify(profile.panelVariants) &&
    genProfile.accentToken === profile.accentToken
  addCheck('generator-baseline', '外观档生成器由基线重生成的档位与登记档一致',
    genErrors.length === 0 && genError === null && genMatches,
    genError || `errors=${genErrors.length} metrics=${Object.keys(profile.metrics).length} roles=${Object.keys(profile.semanticTokens).length}`)

  // 8) 原版仓只读真源核查
  let orig
  if (profileId === 'dsh') orig = auditDshOriginal(shellTok.vars, shellTok)
  else if (profileId === 'workbuddy') orig = auditWorkbuddyOriginal(shellTok.vars)
  else if (profileId === 'evox') orig = auditEvoxOriginal(shellTok.vars)
  else orig = auditTraeOriginal(shellTok.vars)
  addCheck('original-files', '原版仓只读真源文件均可读且已记 sha256',
    orig.files.every((f) => f.exists),
    orig.files.map((f) => `${relNode(f.path)}:${f.exists ? f.bytes : 'missing'}`).join(' '))

  // 9) 逐屏（四槽）结论
  const screens = SLOTS.map((slot) => {
    const slotComparisons = fresh.comparisons.filter((c) => c.slot === slot)
    const slotMatched = slotComparisons.filter((c) => c.match).length
    const slotDiverged = fresh.divergences.filter((d) => d.slot === slot)
    let originalElement = 'present'
    let nAReason = null
    let parity = 'match'
    let proxy = null
    let anchors = null
    let originalComparisons = null

    if (profileId === 'workbuddy') {
      originalElement = 'N/A'
      parity = 'N/A'
      nAReason = 'WorkBuddy 原版四板块无包内 CSS/样式元素：实扫 WorkBuddy/src 共 ' + orig.scan.files + ' 个源文件，.css/.scss/.less/.sass = ' + orig.scan.cssFiles + ' 个；原版视觉由壳官方四板块与 --an-wb-* 语义令牌承担（H8 登记真源）。'
      proxy = {
        basis: 'H8 WORKBUDDY_ORIGINAL_METRICS / WORKBUDDY_TOKEN_MAP + 注入后四槽声明',
        compared: slotComparisons.length,
        matched: slotMatched,
        result: slotMatched === slotComparisons.length && slotComparisons.length > 0 ? 'match' : 'fail',
      }
    } else if (profileId === 'trae') {
      originalElement = 'N/A'
      parity = 'N/A'
      nAReason = 'Trae 原版四板块已由壳 ctx.panels.* 收编；Trae/src/styles.ts 仅剩 contract-6 临时控件 .trae-git__inspect*（无四槽 .trae-* 选择器），实扫 Trae/src 共 ' + orig.scan.files + ' 个源文件，CSS 文件 = ' + orig.scan.cssFiles + ' 个。'
      proxy = {
        basis: 'H8 TRAE_ORIGINAL_METRICS / TRAE_TOKEN_MAP + 注入后四槽声明',
        compared: slotComparisons.length,
        matched: slotMatched,
        result: slotMatched === slotComparisons.length && slotComparisons.length > 0 ? 'match' : 'fail',
      }
    } else if (profileId === 'dsh') {
      originalElement = 'present'
      parity = slotComparisons.every((c) => c.match) ? 'match' : 'delta'
    } else {
      // evox：逐属性从 EvoX 原版 evox.css 提取锚点声明对照
      const slotAnchors = {
        sessionList: ['.evox-sidebar'],
        conversation: ['.evox-chat-stack', '.evox-card'],
        composer: ['.evox-composer', '.evox-composer-box'],
        context: [],
      }[slot]
      const evoxCss = readText(abs(sourceRoots.evox, 'src', 'styles', 'evox.css'))
      const ruleMap = {}
      for (const r of rulesOf(evoxCss)) if (!(r.selector in ruleMap)) ruleMap[r.selector] = r.declarations
      const slotRule = ruleOf(h9CssForCompare, `[${HDA_INSTANCE_SCOPE_ATTR}="hda-h9-${profileId}"] [${HDA_APPEARANCE_SLOT_ATTR}="${slot}"]`)
      const pickOriginal = (prop) => {
        for (const sel of slotAnchors) {
          const d = ruleMap[sel] || {}
          if (prop === 'border-color') {
            if (d['border-color']) return { selector: sel, property: 'border-color', value: d['border-color'] }
            if (d['border']) {
              const m = /var\(--an-[a-z0-9-]+\)/.exec(d['border'])
              return { selector: sel, property: 'border', value: m ? m[0] : d['border'], raw: d['border'] }
            }
            continue
          }
          if (prop === 'background') {
            if (d['background']) return { selector: sel, property: 'background', value: d['background'] }
            if (d['background-color']) return { selector: sel, property: 'background-color', value: d['background-color'] }
            continue
          }
          if (prop === 'gap') {
            if (d['gap']) return { selector: sel, property: 'gap', value: d['gap'] }
            if (d['row-gap']) return { selector: sel, property: 'row-gap', value: d['row-gap'] }
            continue
          }
          if (prop in d) return { selector: sel, property: prop, value: d[prop] }
        }
        return null
      }
      anchors = slotAnchors.map((sel) => ({ selector: sel, declarations: ruleMap[sel] || null }))
      originalComparisons = Object.entries(slotRule).map(([prop, injectedValue]) => {
        const origHit = pickOriginal(prop)
        const rel = relationOf(origHit ? origHit.value : null, injectedValue, shellTok.vars)
        return {
          property: prop,
          injectedValue,
          originalSelector: origHit ? origHit.selector : null,
          originalProperty: origHit ? origHit.property : null,
          originalValue: origHit ? origHit.value : null,
          originalRaw: origHit?.raw ?? origHit?.value ?? null,
          originalPx: rel.originalPx,
          injectedPx: rel.injectedPx,
          originalResolved: rel.originalResolved ?? null,
          injectedResolved: rel.injectedResolved ?? null,
          relation: origHit ? rel.relation : 'n/a',
        }
      })
      if (!slotAnchors.length) {
        originalElement = 'N/A'
        parity = 'N/A'
        nAReason = 'EvoX 原版三节点（sidebar/chat/files）无 trajectory/context 样式选择器：实扫 EvoX/src/styles/evox.css ' + orig.scan.cssRuleCount + ' 条规则，含 trajectory/timeline/context 的选择器数 = ' + orig.scan.contextSelectors.length + '。'
      } else {
        const evaluated = originalComparisons.filter((c) => c.relation !== 'n/a')
        const different = originalComparisons.filter((c) => c.relation === 'different')
        if (!evaluated.length) {
          originalElement = 'N/A'
          parity = 'N/A'
          nAReason = '原版选择器存在但无与四槽注入属性重叠的声明'
        } else {
          parity = different.length ? 'delta' : 'match'
        }
      }
    }

    const auditPass = profileId === 'evox'
      ? (parity !== 'N/A' || Boolean(nAReason)) && (originalComparisons ? originalComparisons.every((c) => c.relation === 'equal' || c.relation === 'different' || c.relation === 'n/a') : true) && slotComparisons.every((c) => c.match)
      : (proxy ? proxy.result === 'match' : slotComparisons.every((c) => c.match)) && slotComparisons.length > 0

    const conclusion = profileId === 'workbuddy' || profileId === 'trae'
      ? `${SLOT_LABELS[slot]}（${slot}）：原版样式元素 N/A（${nAReason}）→ 以壳语义令牌代理核查 ${proxy.matched}/${proxy.compared} 项一致。`
      : profileId === 'dsh'
        ? `${SLOT_LABELS[slot]}（${slot}）：DSH 原版 CSS 与注入后作用域声明逐项 1:1，${slotMatched}/${slotComparisons.length} 项 match。`
        : parity === 'N/A'
          ? `${SLOT_LABELS[slot]}（${slot}）：N/A（${nAReason}）；H9 注入槽声明 ${slotMatched}/${slotComparisons.length} 项与档描述符一致。`
          : `${SLOT_LABELS[slot]}（${slot}）：原版 evox.css 锚点与注入槽声明逐属性对照 ${originalComparisons.filter((c) => c.relation === 'different').length} 项不同、${originalComparisons.filter((c) => c.relation === 'equal').length} 项一致、${originalComparisons.filter((c) => c.relation === 'n/a').length} 项原版无对应声明；H9 注入槽声明 ${slotMatched}/${slotComparisons.length} 项与档描述符一致。`

    return {
      slot,
      label: SLOT_LABELS[slot],
      originalElement,
      nAReason,
      parity,
      auditVerdict: auditPass ? 'PASS' : 'FAIL',
      basis: profileId === 'dsh' ? 'original-css' : (profileId === 'evox' ? 'original-css + h8-registry' : 'n/a(original-no-style-element) + shell-token-proxy'),
      h9SlotComparisons: { compared: slotComparisons.length, matched: slotMatched, mismatches: slotComparisons.filter((c) => !c.match) },
      proxy,
      originalAnchors: anchors,
      originalComparisons,
      conclusion,
    }
  })
  addCheck('screens-audit', '四槽逐屏比对全部完成且审计 PASS（原版无元素处如实 N/A）',
    screens.length === SLOTS.length && screens.every((s) => s.auditVerdict === 'PASS'),
    screens.map((s) => `${s.slot}:${s.parity}/${s.auditVerdict}`).join(' '))

  // 真实壳画布 DOM 是否挂载四槽属性（源码只读扫描；S20RT 清单亦只记录了根容器）
  const renderFile = abs(ROOT, 'src', 'node-blueprint-container-node.ts')
  const renderText = fs.existsSync(renderFile) ? readText(renderFile) : ''
  const slotAttrRenderers = []
  {
    const walkDir = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) walkDir(full)
        else if (e.isFile() && /\.(ts|vue|mjs|js)$/.test(e.name) && !/\.test\./.test(e.name)) {
          const t = readText(full)
          if (t.includes('data-hda-slot') || t.includes('HDA_APPEARANCE_SLOT_ATTR')) slotAttrRenderers.push(relRoot(full))
        }
      }
    }
    walkDir(abs(ROOT, 'src'))
  }
  const slotDomFinding = {
    s20rtManifestNodeSelector: manifest.seededWorkflow?.nodeSelector || null,
    s20rtHdaElsCount: manifest.uiStateAtReady?.hdaEls?.length ?? null,
    s20rtSlotElementsRecorded: false,
    sourceFilesMentioningDataHdaSlot: slotAttrRenderers,
    s20rtStyleSlotRuleCount: manifestProfile?.style?.slotRuleCount ?? null,
    note: 'S20-RT 清单只记录到四档根容器（[data-hda-instance-id][data-hda-appearance-profile]，4 个）；源码扫描中 data-hda-slot / HDA_APPEARANCE_SLOT_ATTR 只出现在属性常量定义（src/ui-hda-appearance-attrs.ts）与作用域 CSS 选择器生成（src/ui-hda-appearance-injector.ts），未发现渲染组件把该属性挂到 DOM。故真实壳截图中四档差异不能归因于槽样式命中；节点裁切像素差需按下列实测数值解读，不能当作皮肤视觉已区分的证据。',
  }

  // 截图逐屏差异结论（可核验数值）
  const pixelBrief = shot.exists ? {
    screenshot: {
      path: shot.actual.path,
      bytes: shot.actual.bytes,
      sha256: shot.actual.sha256,
      png: shot.actual.png,
      manifestMatch: { bytes: shot.bytesMatch, sha256: shot.sha256Match, pngSize: shot.pngSizeMatch },
    },
    nodeRect: manifestProfile?.rect ?? null,
    crop: shot.pixel ? {
      rectRounded: shot.pixel.rectRounded,
      pixels: shot.pixel.pixels,
      distinctColors: shot.pixel.distinctColors,
      meanRGB: shot.pixel.meanRGB,
      cropSha256: shot.pixel.cropSha256,
    } : null,
    pairwise: shot.pixel?.pairwise ?? [],
    conclusion: (() => {
      if (!shot.pixel) return '截图缺失，无法比对。'
      const fullRatios = shot.pixel.pairwise.map((p) => p.fullFrame.diffRatio)
      const cropRatios = shot.pixel.pairwise.map((p) => p.nodeCrop.diffRatio)
      const range = (arr) => `${(Math.min(...arr) * 100).toFixed(2)}%~${(Math.max(...arr) * 100).toFixed(2)}%`
      return `本档截图整屏与其他三档像素差 ${range(fullRatios)}；节点矩形裁切（${shot.pixel.rectRounded.w}x${shot.pixel.rectRounded.h}）整屏/节点差 ${range(cropRatios)}（含各自选中态、亚像素定位与半透明叠底）。差异数值为本档独立实测；因渲染层未挂载 data-hda-slot，不能把整屏差异当作四档皮肤视觉已区分的证据。`
    })(),
  } : null

  const verdict = checks.every((c) => c.pass) ? 'PASS' : 'FAIL'

  return {
    schema: 's21.compare-original-skins/v1',
    generatedAt: ctx.generatedAt,
    profileId,
    label: profile.label,
    workflow: profile.workflow,
    sourceRoot: sourceRootRel[profileId],
    sourceRootAbs: sourceRoots[profileId],
    method: 'S20-RT 真 Electron 隔离逐屏截图 + H6/H9 逐项 1:1 对照 + 原版仓只读样式/度量真源；静态与像素核验（未新起实例、未联网）',
    verdict,
    checks,
    s20rt: {
      runDir: scratch(S20RT_RUN),
      manifest: fileRecord(scratch(S20RT_RUN, 'manifest.json')),
      manifestVerdict: manifest.verdict,
      mode: manifest.mode,
      runtime: {
        electronPid: manifest.runtime?.spawnElectronPid ?? null,
        backendPid: manifest.runtime?.backendHealthPid ?? null,
        mockPort: manifest.runtime?.mockPort ?? null,
        cdpPort: manifest.runtime?.cdpPort ?? null,
        unchanged8201: manifest.runtime?.unchanged8201 ?? null,
      },
      profileRecord: manifestProfile ? {
        profile: manifestProfile.profile,
        instanceId: manifestProfile.instanceId,
        selector: manifestProfile.selector,
        rect: manifestProfile.rect,
        viewport: manifestProfile.viewport,
        style: manifestProfile.style,
        computed: manifestProfile.computed,
        selection: manifestProfile.selection,
      } : null,
      rebuiltCss: {
        instanceId: manifestProfile?.instanceId ?? null,
        chars: realCss.length,
        sha256: realCssSha,
        matchesManifest: realCssSha === realStyle.sha256 && realCss.length === realStyle.chars,
        slotRuleCount,
      },
      pixel: pixelBrief,
    },
    h6h9: {
      fresh: {
        instanceId: `hda-h9-${profileId}`,
        gateSource: profileId === 'dsh' ? 'DSH/src/styles/*-original.css + loadDshProfile()' : MIGRATED_SOURCES[profileId].source,
        comparedDeclarations: fresh.comparisons.length,
        matchedDeclarations: fresh.comparisons.filter((c) => c.match).length,
        mismatchedDeclarations: freshMismatches,
        divergences: fresh.divergences,
        comparisons: fresh.comparisons,
      },
      h9: {
        dir: scratch(H9_DIR),
        reportFile: fileRecord(scratch(H9_DIR, 'four-profiles-1to1-comparison.json')),
        scopedCssFile: fileRecord(h9CssPath),
        recorded: h9Block ? {
          comparedDeclarations: h9Block.comparedDeclarations,
          registeredMetricCount: h9Block.registeredOriginalMetricCount,
          registeredTokenMapCount: h9Block.registeredTokenMapCount,
          registeredMetricsOutsideFourSlots: h9Block.registeredMetricsOutsideFourSlots,
          allMatched: h9Block.allMatched,
          comparisonsCount: h9Block.comparisons?.length ?? null,
          divergences: h9Block.divergences ?? [],
        } : null,
        reproduced: { comparisons: h9ComparisonsSame, divergences: h9DivergencesSame },
      },
      h6: h6Ref,
    },
    originalSource: orig,
    slotDomFinding,
    screens,
    knownDeltas: {
      divergences: fresh.divergences,
      note: fresh.divergences.length
        ? '以下为 H9 已登记的原版映射与 H1/H8 档描述符不一致项（当前真源复现，原样落证不掩盖）'
        : '无登记映射与档描述符不一致项',
    },
  }
}

/**
 * 纯比对入口（求值期零写盘 / 零联网 / 零定时）。
 * @param {{ profiles?: string[], now?: string }} [options]
 */
export function compareSkins(options = {}) {
  const profiles = options.profiles?.length ? options.profiles : PROFILES
  const generatedAt = options.now || new Date().toISOString()

  const s20rtDir = scratch(S20RT_RUN)
  const manifestPath = abs(s20rtDir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) throw new Error(`S20-RT 清单缺失：${manifestPath}`)
  const manifest = readJson(manifestPath)
  const shots = analyzeScreenshots(manifest)
  const shellTok = loadShellTokenTables()
  const refs = {
    h9: readJson(abs(scratch(H9_DIR), 'four-profiles-1to1-comparison.json')),
    h6: readJson(abs(scratch(H6_DIR), 'dsh-1to1-comparison.json')),
  }

  const results = {}
  for (const id of profiles) {
    results[id] = buildProfileEvidence(id, { manifest, shots, shellTok, refs, generatedAt })
  }
  const allPass = profiles.every((id) => results[id].verdict === 'PASS')
  return {
    schema: 's21.compare-original-skins.summary/v1',
    generatedAt,
    method: 'S21 四套外观档独立比对（每档独立证据文件）',
    profiles: results,
    verdict: allPass ? 'PASS' : 'FAIL',
  }
}

// ── CLI：跑完后才写证据目录（每档独立文件） ─────────────────────────────────
function main(argv) {
  const args = argv.slice(2)
  if (!args.includes('--all') && !args.some((a) => a === '--profile')) {
    console.error('用法：node scripts/compare-original-skins.mjs --all')
    return 2
  }
  let profiles = PROFILES
  const pidx = args.indexOf('--profile')
  if (pidx >= 0 && args[pidx + 1]) {
    if (!PROFILES.includes(args[pidx + 1])) {
      console.error(`未知档：${args[pidx + 1]}`)
      return 2
    }
    profiles = [args[pidx + 1]]
  }

  const pad = (n) => String(n).padStart(2, '0')
  const now = new Date()
  const HHMMSS = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const outDir = scratch(`${HHMMSS}-S21-skins`)

  const summary = compareSkins({ profiles, now: now.toISOString() })
  fs.mkdirSync(outDir, { recursive: true })
  const written = []
  for (const id of profiles) {
    const file = abs(outDir, `${id}.json`)
    fs.writeFileSync(file, `${JSON.stringify(summary.profiles[id], null, 2)}\n`, 'utf8')
    written.push({ profile: id, file, sha256: sha256File(file), bytes: fs.statSync(file).size })
  }
  const summaryOut = {
    schema: 's21.compare-original-skins.index/v1',
    generatedAt: summary.generatedAt,
    outDir,
    verdict: summary.verdict,
    method: summary.method,
    perProfileFiles: written,
    profiles: Object.fromEntries(profiles.map((id) => {
      const ev = summary.profiles[id]
      return [id, {
        verdict: ev.verdict,
        checks: { pass: ev.checks.filter((c) => c.pass).length, total: ev.checks.length },
        screens: ev.screens.map((s) => ({ slot: s.slot, parity: s.parity, auditVerdict: s.auditVerdict, originalElement: s.originalElement })),
        comparedDeclarations: ev.h6h9.fresh.comparedDeclarations,
        matchedDeclarations: ev.h6h9.fresh.matchedDeclarations,
        divergences: ev.h6h9.fresh.divergences.length,
        screenshotSha256: ev.s20rt.pixel?.screenshot?.sha256 ?? null,
        rebuiltCssMatchesManifest: ev.s20rt.rebuiltCss?.matchesManifest ?? false,
      }]
    })),
  }
  const summaryFile = abs(outDir, 'summary.json')
  fs.writeFileSync(summaryFile, `${JSON.stringify(summaryOut, null, 2)}\n`, 'utf8')

  for (const id of profiles) {
    const ev = summary.profiles[id]
    const pass = ev.checks.filter((c) => c.pass).length
    console.log(`[${id.toUpperCase()}] verdict=${ev.verdict} checks=${pass}/${ev.checks.length} shotSha=${String(ev.s20rt.pixel?.screenshot?.sha256 || '').slice(0, 12)} rebuiltCss=${ev.s20rt.rebuiltCss.chars}chars/${ev.s20rt.rebuiltCss.matchesManifest}`)
    console.log(`  h6h9: compared=${ev.h6h9.fresh.comparedDeclarations} matched=${ev.h6h9.fresh.matchedDeclarations} divergences=${ev.h6h9.fresh.divergences.length} h9Reproduced=${ev.h6h9.h9.reproduced.comparisons}/${ev.h6h9.h9.reproduced.divergences}${ev.h6h9.h6 ? ` h6Reproduced=${ev.h6h9.h6.reproducedByFresh}` : ''}`)
    for (const s of ev.screens) console.log(`  screen ${s.slot}: parity=${s.parity} audit=${s.auditVerdict}${s.nAReason ? ' (N/A)' : ''} | ${s.conclusion}`)
    for (const c of ev.checks) if (!c.pass) console.log(`  [FAIL-CHECK] ${c.id}: ${c.label} — ${c.detail}`)
  }
  fs.writeFileSync(abs(outDir, 'VERDICT.txt'), [
    `VERDICT=${summary.verdict}`,
    `DIR=${outDir}`,
    ...profiles.map((id) => `${id.toUpperCase()}=${summary.profiles[id].verdict} screens=${summary.profiles[id].screens.map((s) => `${s.slot}:${s.parity}`).join(',')}`),
    `FILES=${written.map((w) => path.basename(w.file)).join(',')}`,
    '',
  ].join('\n'), 'utf8')
  console.log(`S21_EVIDENCE_DIR=${outDir}`)
  console.log(`S21_VERDICT=${summary.verdict}`)
  return summary.verdict === 'PASS' ? 0 : 1
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) {
  try {
    process.exitCode = main(process.argv)
  } catch (e) {
    console.error(`[FAIL] ${String(e?.stack || e)}`)
    process.exitCode = 1
  }
}
