#!/usr/bin/env node
/**
 * S6：作者产物文档判据（纯函数 verifyDocs + 只读 CLI + --self-test 负例证伪）。
 *
 * 事实来源（唯一真相源，不复制闭表）：
 *   · src/author-metadata-schema.ts：作者极简清单四字段 / 数据流目标白名单 / 覆盖四格 / 校验函数
 *   · src/hda-appearance-registry.ts：HDA 规范四槽 / 四档闭表 / 面板九型 / 度量白名单 / 语义 token
 *   · scripts/run-verify-smoke.mjs + CLAUDE.md：迁移验证六段硬流程 / 双根隔离 / 8201 边界 / 门禁线
 *
 * 纪律：verifyDocs 为纯函数，求值期零写盘 / 零联网 / 零定时；入参只读不改。
 * 默认模式在 S23 三份文档未落地前明确报 MISSING_DOCS 并判 FAIL，不冒充通过。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AUTHOR_APPEARANCE_PROFILES,
  AUTHOR_DATA_FLOW_TARGETS,
  AUTHOR_WHITELIST_OVERRIDE_KEYS,
  validateAuthorManifest,
} from '../src/author-metadata-schema.ts'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_CANONICAL_SLOTS,
  HDA_METRIC_WHITELIST,
  HDA_PANEL_VARIANT_IDS,
  HDA_PROFILE_ACCENT_TOKENS,
} from '../src/hda-appearance-registry.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 三份待验文档（S23 落地） */
export const DOC_PATHS = Object.freeze([
  'docs/migration-verify-script.md',
  'docs/author-metadata-template.md',
  'docs/hda-slot-spec.md',
])

/** 六段硬流程顺序（与 run-verify-smoke.mjs 同源） */
const VERIFY_STEPS = Object.freeze(['Precheck', 'Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup'])

/** 每份文档的章节级可校验判据：章节标题 + 必含项 + 可选语义判据 */
export const DOC_CRITERIA = Object.freeze({
  'docs/migration-verify-script.md': Object.freeze([
    {
      id: 'M1-六段硬流程',
      label: '六段硬流程齐全且有序',
      requires: [...VERIFY_STEPS],
      semantic: (body) => {
        const pos = VERIFY_STEPS.map((s) => body.indexOf(s))
        const ordered = pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1]))
        return ordered ? { pass: true } : { pass: false, detail: '六段顺序错乱或缺段' }
      },
    },
    {
      id: 'M2-双根隔离',
      label: '双数据根同时给且禁半隔离',
      requires: ['AZIYA_DATA_ROOT', 'AZIYA_PRIVATE_ROOT', '半隔离', '隔离根'],
    },
    {
      id: 'M3-8201 与端口边界',
      label: '8201 只读探活且验证实例用隔离端口',
      requires: ['8201', '只读探活', '不顶掉', '隔离端口'],
    },
    {
      id: 'M4-dry-run 与写盘边界',
      label: '默认 dry-run 并禁写安装目录与 app.asar',
      requires: ['dry-run', '安装目录', 'app.asar'],
    },
    {
      id: 'M5-证据与判红出口',
      label: '落盘证据与 VERDICT/exit 判红出口',
      requires: ['VERDICT', 'EVIDENCE', 'exit'],
    },
    {
      id: 'M6-门禁验收线',
      label: '共同验收线命令齐全',
      requires: ['check:package', 'typecheck', 'npm test', 'gate:aziya'],
    },
  ]),
  'docs/author-metadata-template.md': Object.freeze([
    {
      id: 'A1-四字段必填',
      label: '四字段必填且 appearance 显式声明',
      requires: ['workflow', 'requirements', 'dataFlow', 'appearance', '显式'],
    },
    {
      id: 'A2-闭表事实来源',
      label: '六个工作流/六类事件闭表事实来源',
      requires: ['src/core-particle-schema.ts', 'src/core-workflow-adapters.ts', '六个工作流', '六类事件'],
    },
    {
      id: 'A3-需求与映射结构',
      label: '需求项与数据流转映射字段及目标白名单齐全',
      requires: [
        'requirements[].id', 'requirements[].text',
        'dataFlow[].source', 'dataFlow[].target', 'dataFlow[].kind',
        'AUTHOR_DATA_FLOW_TARGETS', ...AUTHOR_DATA_FLOW_TARGETS,
      ],
    },
    {
      id: 'A4-外观档与无档规则',
      label: '四套原版外观档与 chat/orca 显式 null 规则',
      requires: [...AUTHOR_APPEARANCE_PROFILES, 'chat / orca', 'null'],
    },
    {
      id: 'A5-白名单覆盖四格',
      label: '白名单覆盖四格及无档禁覆盖',
      requires: [...AUTHOR_WHITELIST_OVERRIDE_KEYS, 'appearance 为 null 时不允许白名单覆盖'],
    },
    {
      id: 'A6-合法清单示例',
      label: '含通过 validateAuthorManifest 的合法 JSON 示例',
      requires: ['validateAuthorManifest', 'parseAuthorManifest'],
      semantic: (body) => {
        const blocks = [...body.matchAll(/```json\s*\r?\n([\s\S]*?)\r?\n```/g)]
        let parsed = null
        for (const m of blocks) {
          try { parsed = JSON.parse(m[1]); break } catch { /* 跳过非 JSON 块 */ }
        }
        if (parsed === null) return { pass: false, detail: '缺少可解析的 json 示例块' }
        const errors = validateAuthorManifest(parsed)
        return errors.length
          ? { pass: false, detail: `示例清单判红：${errors.join('；')}` }
          : { pass: true }
      },
    },
  ]),
  'docs/hda-slot-spec.md': Object.freeze([
    {
      id: 'H1-规范四槽',
      label: '规范 HDA 四槽与来源齐全',
      requires: [...HDA_CANONICAL_SLOTS, 'src/h6-canonical-alias.ts', 'node-packages/h6-canonical-nodes'],
    },
    {
      id: 'H2-四套原版外观档闭表',
      label: '四套原版外观档闭表与真相源',
      requires: [...HDA_APPEARANCE_PROFILE_IDS, 'HDA_APPEARANCE_PROFILE_IDS', 'src/hda-appearance-registry.ts'],
    },
    {
      id: 'H3-官方面板九型与变体白名单',
      label: '官方面板九型与变体白名单',
      requires: [...HDA_PANEL_VARIANT_IDS, 'HDA_ALLOWED_PANEL_VARIANTS'],
    },
    {
      id: 'H4-度量白名单',
      label: '度量白名单键与 isAllowedHdaMetric 判据',
      requires: ['HDA_METRIC_WHITELIST', 'isAllowedHdaMetric', ...HDA_METRIC_WHITELIST.keys],
    },
    {
      id: 'H5-壳语义 token 与强调色',
      label: '四档强调色与壳语义 token，禁硬编码色值与私有变量',
      requires: [
        ...Object.values(HDA_PROFILE_ACCENT_TOKENS),
        'HDA_SHARED_SEMANTIC_TOKENS', 'resolveHdaSemanticToken',
        '语义角色', '硬编码色值', '私有 CSS 变量',
      ],
      semantic: (body) => {
        if (/#[0-9a-fA-F]{3,8}\b/.test(body)) return { pass: false, detail: '出现硬编码色值' }
        if (/var\(\s*--(?!an-)/.test(body)) return { pass: false, detail: '出现私有 CSS 变量' }
        return { pass: true }
      },
    },
    {
      id: 'H6-壳边界与判红',
      label: '外观全归壳与契约判红出处',
      requires: ['PACKAGE-CONTRACT.md', '§9.4.1', '外观全归壳', '判红'],
    },
  ]),
})

/** 解析二级标题分节，返回 章节标题 → 正文 的 Map（只读文本，不写全局状态） */
function parseSections(text) {
  const sections = new Map()
  const lines = text.split(/\r?\n/)
  let current = null
  let buf = []
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) {
      if (current !== null) sections.set(current, buf.join('\n'))
      current = m[1].trim()
      buf = []
    } else if (current !== null) {
      buf.push(line)
    }
  }
  if (current !== null) sections.set(current, buf.join('\n'))
  return sections
}

/**
 * 纯函数校验三份作者产物文档判据：入参为 文档相对路径 → 文档正文（缺失传 null/undefined）。
 * 返回逐章节逐项的判定明细；任一缺文档或任一判据失败即 ok=false，不冒充通过。
 * 求值期零写盘 / 零联网 / 零定时；不改入参。
 */
export function verifyDocs(docs) {
  const input = docs && typeof docs === 'object' ? docs : {}
  const missingDocs = []
  const docReports = []
  const failedCriteria = []
  let totalCriteria = 0
  let passedCriteria = 0

  for (const docPath of DOC_PATHS) {
    const raw = input[docPath]
    const present = typeof raw === 'string' && raw.trim().length > 0
    if (!present) missingDocs.push(docPath)
    const sections = present ? parseSections(raw) : new Map()
    const criteria = []
    for (const criterion of DOC_CRITERIA[docPath]) {
      totalCriteria++
      const reasons = []
      if (!present) {
        reasons.push('缺文档（S23 待落地，不冒充通过）')
      } else {
        const body = sections.get(criterion.id)
        if (body === undefined) {
          reasons.push(`缺章节 ## ${criterion.id}`)
        } else {
          if (body.trim().length < 20) reasons.push('章节正文过短')
          const missing = criterion.requires.filter((token) => !body.includes(token))
          if (missing.length) reasons.push(`缺项：${missing.join('、')}`)
          if (criterion.semantic) {
            const semantic = criterion.semantic(body)
            if (!semantic.pass) reasons.push(semantic.detail)
          }
        }
      }
      const pass = reasons.length === 0
      const entry = {
        doc: docPath,
        id: criterion.id,
        label: criterion.label,
        pass,
        detail: pass ? '齐全' : reasons.join('；'),
      }
      criteria.push(entry)
      if (pass) passedCriteria++
      else failedCriteria.push(entry)
    }
    docReports.push({
      path: docPath,
      present,
      criteria,
      passed: criteria.filter((c) => c.pass).length,
      total: criteria.length,
    })
  }

  const ok = failedCriteria.length === 0
  return {
    ok,
    verdict: ok ? 'PASS' : 'FAIL',
    status: ok ? 'PASS' : (missingDocs.length ? 'MISSING_DOCS' : 'CRITERIA_FAIL'),
    missingDocs,
    docs: docReports,
    failedCriteria,
    totalCriteria,
    passedCriteria,
  }
}

// ---- 以下为 --self-test 测试夹具与断言（先写定，不为迁就实现改动） ----
function fixtureMigrationScript() {
  return `# 迁移验证脚本说明（S23）

## M1-六段硬流程
按 verify-aziya 六段硬流程顺序执行：Precheck → Launch → Doctor → Drive → Evidence → Cleanup；每段独立留证，任一段失败即中止。

## M2-双根隔离
必须同时给出 AZIYA_DATA_ROOT 与 AZIYA_PRIVATE_ROOT，禁止半隔离；所有临时产物仅落在隔离根内，与用户数据根物理分开。

## M3-8201 与端口边界
对 8201 仅做只读探活，不顶掉、不重启装机实例；验证实例使用 127.0.0.1 上的独立隔离端口，端口候选避开禁用段。

## M4-dry-run 与写盘边界
自动迁移默认 dry-run，只出计划不写盘；绝不写入安装目录或 resources/app.asar，也不改用户数据根。

## M5-证据与判红出口
落盘 EVIDENCE 证据与 VERDICT.txt，命令行输出明确的 exit 码；缺项、越权、8201 漂移一律判红。

## M6-门禁验收线
共同验收线：npm run check:package、npm run typecheck、npm test、npm run gate:aziya 全绿；迁移包另按八步 Agent 验收逐项留证。
`
}

function fixtureAuthorTemplate() {
  return `# 作者元数据模板（极简清单）

## A1-四字段必填
一份清单只声明四件事：workflow、requirements、dataFlow、appearance；appearance 是显式必填字段，无外观档时须显式写 null，不得省略。

## A2-闭表事实来源
六个工作流闭表与六类事件闭表以 src/core-particle-schema.ts 为唯一真相源；六个工作流字段分派口径见 src/core-workflow-adapters.ts；闭表外一律判红。

## A3-需求与映射结构
requirements[].id 清单内唯一，requirements[].text 一句话必填；dataFlow[].source 为点分/数组下标路径，dataFlow[].target 取白名单 AUTHOR_DATA_FLOW_TARGETS：id、kind、workflow、step、ts、age、weight、name、payload、v、Cd、P；dataFlow[].kind 取六类事件闭表。

## A4-外观档与无档规则
四套原版外观档：dsh、workbuddy、evox、trae，与 workflow 一一对应；chat / orca 无外观档，appearance 必须为 null，禁止猜测。

## A5-白名单覆盖四格
白名单覆盖只准四格：panelVariants、metrics、semanticRoles、accentToken；appearance 为 null 时不允许白名单覆盖，多一格即判红。

## A6-合法清单示例
以下示例通过 validateAuthorManifest 校验，parseAuthorManifest 返回深度冻结清单：

\`\`\`json
{
  "workflow": "dsh",
  "requirements": [{ "id": "r1", "text": "保留会话列表与四槽结构" }],
  "dataFlow": [{ "source": "payload.id", "target": "id", "kind": "session" }],
  "appearance": "dsh",
  "whitelistOverrides": {
    "panelVariants": ["sessionList"],
    "metrics": { "density": "compact" },
    "semanticRoles": ["accent"],
    "accentToken": "var(--an-el-deepseek-accent)"
  }
}
\`\`\`
`
}

function fixtureHdaSlotSpec() {
  return `# HDA 插槽规范（四套原版档）

## H1-规范四槽
规范 HDA 四槽：sessionList、conversation、composer、context；来源见 src/h6-canonical-alias.ts::H6_CANONICAL_TYPES 与 node-packages/h6-canonical-nodes/parts.mjs::SLOTS。

## H2-四套原版外观档闭表
四套原版档闭表 HDA_APPEARANCE_PROFILE_IDS：dsh、workbuddy、evox、trae；唯一真相源 src/hda-appearance-registry.ts，档外不猜。

## H3-官方面板九型与变体白名单
官方面板九型：workbench.sourceControl、workbench.editor、workbench.agentChat、workbench.explorer、workbench.terminal、workbench.taskList、workbench.context、workbench.review、workbench.engine；允许登记的面板变体白名单 HDA_ALLOWED_PANEL_VARIANTS = 规范四槽 ∪ 官方面板九型。

## H4-度量白名单
度量白名单 HDA_METRIC_WHITELIST 覆盖键 density、radius、skin、head、welcome、composer、actions、empty、gap、padding、maxWidth、width、height；枚举值与壳度量 token 均须过 isAllowedHdaMetric，禁裸像素。

## H5-壳语义 token 与强调色
语义角色表 HDA_SHARED_SEMANTIC_TOKENS 经 resolveHdaSemanticToken 解析；四档强调色只准 var(--an-el-deepseek-accent)、var(--an-el-workbuddy-accent)、var(--an-el-evox-accent)、var(--an-el-trae-accent)；禁硬编码色值与私有 CSS 变量，颜色只引用壳语义 token。

## H6-壳边界与判红
外观全归壳，包不得自造私有 token 或档外硬编码色值；判据见 node-packages/PACKAGE-CONTRACT.md §9.4.1，违规即判红。
`
}

function positiveFixtures() {
  return {
    'docs/migration-verify-script.md': fixtureMigrationScript(),
    'docs/author-metadata-template.md': fixtureAuthorTemplate(),
    'docs/hda-slot-spec.md': fixtureHdaSlotSpec(),
  }
}

function removeSection(text, id) {
  const lines = text.split(/\r?\n/)
  const out = []
  let skipping = false
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) {
      skipping = m[1].trim() === id
      if (skipping) continue
    }
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

function appendToSection(text, id, extra) {
  const lines = text.split(/\r?\n/)
  const out = []
  let inside = false
  let inserted = false
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) {
      if (inside && !inserted) { out.push(extra); inserted = true }
      inside = m[1].trim() === id
    }
    out.push(line)
  }
  if (inside && !inserted) out.push(extra)
  return `${out.join('\n')}\n`
}

function replaceInSection(text, id, from, to) {
  const lines = text.split(/\r?\n/)
  let inside = false
  return lines.map((line) => {
    const m = /^##\s+(.+?)\s*$/.exec(line)
    if (m) inside = m[1].trim() === id
    return inside ? line.replace(from, to) : line
  }).join('\n')
}

function runSelfTest() {
  const failures = []
  let cases = 0
  const assert = (cond, label, detail = '') => {
    cases++
    if (cond) console.log(`[PASS] ${label}${detail ? ` — ${detail}` : ''}`)
    else {
      failures.push(`${label}${detail ? ` — ${detail}` : ''}`)
      console.error(`[FAIL] ${label}${detail ? ` — ${detail}` : ''}`)
    }
  }

  const good = positiveFixtures()
  const base = verifyDocs(good)
  assert(base.ok === true && base.verdict === 'PASS' && base.failedCriteria.length === 0,
    '正例：三份文档判据齐全', `criteria=${base.totalCriteria} pass=${base.passedCriteria}`)

  assert(verifyDocs({}).ok === false && verifyDocs({}).status === 'MISSING_DOCS',
    '负例：三份文档全缺 → 判红', 'status=MISSING_DOCS')
  for (const doc of DOC_PATHS) {
    const partial = { ...good }
    delete partial[doc]
    const r = verifyDocs(partial)
    assert(r.ok === false && r.status === 'MISSING_DOCS' && r.missingDocs.includes(doc),
      `负例：缺 ${doc} → 判红`, `failed=${r.failedCriteria.length}`)
  }

  for (const doc of DOC_PATHS) {
    const criteria = DOC_CRITERIA[doc]
    console.log(`[CRITERIA] ${doc} — ${criteria.length} 项`)
    for (const c of criteria) {
      const broken = { ...good, [doc]: removeSection(good[doc], c.id) }
      const r = verifyDocs(broken)
      const hit = r.failedCriteria.find((f) => f.doc === doc && f.id === c.id)
      const only = r.failedCriteria.length === 1
      assert(r.ok === false && Boolean(hit) && only,
        `[RED-EVIDENCE] ${doc}::${c.id} 缺项判红`,
        `failed=${r.failedCriteria.length} detail=${hit?.detail ?? '(未命中)'}`)
    }
  }

  const semanticNegatives = [
    {
      doc: 'docs/migration-verify-script.md', id: 'M1-六段硬流程',
      text: replaceInSection(good['docs/migration-verify-script.md'], 'M1-六段硬流程',
        'Precheck → Launch → Doctor → Drive → Evidence → Cleanup',
        'Cleanup → Precheck → Launch → Doctor → Drive → Evidence'),
      reason: '六段顺序错乱',
    },
    {
      doc: 'docs/author-metadata-template.md', id: 'A6-合法清单示例',
      text: replaceInSection(good['docs/author-metadata-template.md'], 'A6-合法清单示例',
        '"workflow": "dsh"', '"workflow": "unknown"'),
      reason: '示例清单越权',
    },
    {
      doc: 'docs/hda-slot-spec.md', id: 'H5-壳语义 token 与强调色',
      text: appendToSection(good['docs/hda-slot-spec.md'], 'H5-壳语义 token 与强调色',
        '反例：color: #ff0000; var(--private-accent)'),
      reason: '硬编码色值与私有变量',
    },
  ]
  for (const n of semanticNegatives) {
    const r = verifyDocs({ ...good, [n.doc]: n.text })
    const hit = r.failedCriteria.find((f) => f.doc === n.doc && f.id === n.id)
    assert(r.ok === false && Boolean(hit) && r.failedCriteria.length === 1,
      `[RED-EVIDENCE] ${n.doc}::${n.id} 语义缺项判红（${n.reason}）`,
      `detail=${hit?.detail ?? '(未命中)'}`)
  }

  console.log(`SELFTEST_CASES=${cases} FAILED=${failures.length}`)
  console.log(failures.length ? 'VERDICT=FAIL (self-test)' : 'VERDICT=PASS (self-test：三份文档判据齐全，负例全部判红)')
  return failures.length ? 1 : 0
}

function main() {
  const selfTest = process.argv.includes('--self-test')
  if (selfTest) return runSelfTest()

  const docs = {}
  for (const doc of DOC_PATHS) {
    const abs = path.join(ROOT, doc)
    docs[doc] = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null
  }
  const report = verifyDocs(docs)
  for (const d of report.docs) {
    if (!d.present) {
      console.log(`[PENDING] ${d.path} — 缺文档（S23 待落地，不冒充通过）`)
      continue
    }
    for (const c of d.criteria) {
      if (c.pass) console.log(`[PASS] ${d.path}::${c.id} — ${c.label}`)
      else console.error(`[FAIL] ${d.path}::${c.id} — ${c.detail}`)
    }
  }
  if (report.missingDocs.length) console.error(`MISSING_DOCS=${report.missingDocs.join(', ')}`)
  console.log(`CRITERIA=${report.passedCriteria}/${report.totalCriteria} PASS`)
  console.log(`VERDICT=${report.verdict} (${report.status})`)
  return report.ok ? 0 : 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main()
}
