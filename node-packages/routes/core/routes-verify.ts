// @ts-nocheck
/**
 * routes-verify.ts — 校验用例域 (mock/server.ts handle 链拆出，纯搬运行为零改动)。
 * verify 数据域（用例/运行落盘水合）与路由同生命期一并迁入模块级；数组全程原地增删改
 * （push/splice/Object.assign/unshift）保持引用一致、无重绑定。
 * P0 人机一致（2026-10-02，Consensus Loop Thompson 项）：旧 synthRun 按 case id
 * 查表演判决（京都=WARN/debug=REJECT/其余恒 PASS）—— 会伪造证据的验证链比没有更糟，已废。
 * 现在 POST /cases/:id/run 直调 run-surface 的 runWorkflow（与画布同一台引擎、同一份图文档），
 * 门禁只报真测得的 6 项；单轮测不出的 determinism/cost/acceptance 显式列 unmeasured_gates
 * （宁缺不伪造，宪法 1.6 / §1.6 假报告病同口径）。
 */
import crypto from 'node:crypto'
import pathMod from 'node:path'
import { MEMORY_STATE_ROOT } from '../../../src/core-runtime-data.ts'
import { loadOrSeedState, persistState } from '../../memory/core/memory-state-store.ts'
import { verifyAuditQuery, writeAuditEntries, readVerifyExperts, readTrustStateFor, writeTrustStateFor, readTrustStates } from '../../../src/rules-verify-store.ts'
import { runWorkflow, runNode } from '../../task/core/task-run-surface.ts'
import { getVerifyBroadcaster } from '../../net/core/net-ws-server.ts'
import { recordExperience } from '../../experience/core/experience-store.ts'
// goal-2026-10-02：任务书 → 验证用例的桥。任务书住 .aziya/tasks/*.md（TASKS_ROOT，runtime-data 单点），
// frontmatter 带 verify: 判据与（可选）标题；这里只**列**（读），写仍走用例面。
import { TASKS_ROOT, VERIFY_ROOT } from '../../../src/core-runtime-data.ts'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
// 2026-10-02 迭代批：打回任务账（验证 REJECT → 已完成任务退回进行中）走任务台唯一写口
import { moveBoardCard, readBoard, DEFAULT_BOARD_PATHS } from '../../task/core/task-board-store.ts'
import { DEFAULT_TASK_PATHS, appendRun, newFlowId, safeTaskId, readTaskBrief } from '../../task/core/task-store.ts'
import { statusBucket, statusKind } from '../../task/core/task-ledger.ts'
// 信任联动（每用例一个检查点，连胜/连败/锁定）+ 任务类型裁剪 + 自动迭代 —— 三台引擎纯函数直驱
import { evaluateCheckpoint, DEFAULT_TRUST_CONFIG, type TrustCheckpointState } from '../../verify-trust/trust-engine.ts'
import { profileFor, applyProfile, BUILT_IN_PROFILES } from '../../verify-scheduler/scheduler-engine.ts'
import { evaluateLoopStep } from '../../verify-loop/loop-engine.ts'
import { evalRule, parseAssertions } from '../../verify-assert/assert-engine.ts'
/** 列任务书（id=文件名去 .md；title=frontmatter title；verifyCount=verify: 判据条数）。目录缺 → 空表如实。 */
function listTaskBooks(): Array<{ id: string; file: string; title: string; verifyCount: number; hasCase: boolean }> {
  if (!existsSync(TASKS_ROOT)) return []
  const out: Array<{ id: string; file: string; title: string; verifyCount: number; hasCase: boolean }> = []
  for (const f of readdirSync(TASKS_ROOT)) {
    if (!f.endsWith('.md')) continue
    try {
      const text = readFileSync(pathMod.join(TASKS_ROOT, f), 'utf-8')
      const titleM = text.match(/^title:\s*"([^"]+)"/m)
      const verifyM = text.match(/^verify:\s*(\[[\s\S]*?\])\s*$/m)
      let verifyCount = 0
      if (verifyM) { try { verifyCount = (JSON.parse(verifyM[1]) as unknown[]).length } catch { verifyCount = 0 } }
      const id = f.replace(/\.md$/, '')
      // TDD 向（2026-10-02）：hasCase = 该任务书已有绑定用例（tags 含 task:<id>）
      // —— 立卡即设计用例，REJECT 是「未实现」的正常态，完成后真跑转 PASS。
      const hasCase = verifyCases.some((x) => (Array.isArray(x.tags) ? x.tags : String(x.tags || '').split(/[,，]/)).includes('task:' + id))
      out.push({ id, file: f, title: titleM?.[1] || id, verifyCount, hasCase })
    } catch { /* 单文件坏不拦整表（同 audit 坏行口径） */ }
  }
  return out
}

// ---------- Verify（验证 tab：用例 + 运行）----------
// 机器真跑可测门禁：6 项基础 + determinism（用例声明 rounds≥2 时双轮比对，可测）。
// cost（无计费源）/ acceptance（裁判未接）恒显式 unmeasured，不装测过。

/** 专家资产（experts.json）：REJECT 自动开评用。缺盘 → 空名单如实（点评降级为空，不编人）。 */
function readExperts(): { max_per_task: number; experts: Array<{ name: string }>; mappings: Array<{ tag: string; experts: Array<{ name: string }> }> } {
  try {
    const parsed = JSON.parse(readFileSync(pathMod.join(VERIFY_ROOT, 'experts.json'), 'utf-8')) as {
      max_per_task?: number
      experts?: Array<{ name: string }>
      mappings?: Array<{ tag: string; experts: Array<{ name: string }> }>
    }
    return {
      max_per_task: Number(parsed.max_per_task) || 3,
      experts: Array.isArray(parsed.experts) ? parsed.experts : [],
      mappings: Array.isArray(parsed.mappings) ? parsed.mappings : [],
    }
  } catch {
    return { max_per_task: 3, experts: [], mappings: [] }
  }
}
const MEASURED_GATES = [
  { gate_id: 'syntax_valid', name: '语法合法性', severity: 'hard' },
  { gate_id: 'tool_contract', name: '工具契约', severity: 'hard' },
  { gate_id: 'no_crash', name: '无崩溃', severity: 'hard' },
  { gate_id: 'workflow_finished', name: '流程完成', severity: 'hard' },
  { gate_id: 'latency', name: '时延', severity: 'warn' },
  { gate_id: 'coverage_state', name: '状态覆盖', severity: 'warn' },
]
const UNMEASURED_GATE_IDS = ['determinism', 'cost', 'acceptance']

// ── 任务描述 → 判据建议（2026-11-07 第二片：让「要验证的内容」真的参与判据）──
// 这不是自然语言理解，是**规则提取**：只认字面线索（数字/百分比/节点类型名/引号内文本/显式 testid），
// 每条都回带命中的原文片段（`_evidence`）和「为什么给这条」；识别不出来就明说，不编判据。
// 自动建议一律 `_needs_confirm: true` —— 规则给的是候选，采纳与否由人定（UI 上逐条标出）。
const BROWSER_STEP_ACTIONS = ['click', 'fill', 'expect_text', 'wait', 'eval', 'screenshot']
const NODE_TYPE_RE = /`?([a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+)`?/g
// 文件后缀不是节点类型：描述里常出现 `.md` / `.json`，按节点名认会造出一条无靶断言
const NON_NODE_SUFFIXES = new Set(['md', 'ts', 'tsx', 'js', 'jsx', 'json', 'vue', 'css', 'html', 'txt', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'gif', 'py', 'sh', 'yml', 'yaml', 'toml', 'lock'])
const URL_RE = /https?:\/\/[^\s，。；、）」"'<>]+/g

/** 描述片段里的选择器痕迹：显式 testid 优先，其次 #id / .class（都没有就交回空串，等人补） */
function selectorFromSnippet(s: string): string {
  const bracket = /\[data-testid\s*=\s*(?:"|')?([A-Za-z0-9_-]+)(?:"|')?\]/.exec(s)
  if (bracket) return `[data-testid="${bracket[1]}"]`
  const kv = /data-testid\s*[=:：]\s*(?:"|')?([A-Za-z0-9_-]+)/.exec(s)
  if (kv) return `[data-testid="${kv[1]}"]`
  const id = /#([A-Za-z][A-Za-z0-9_-]*)/.exec(s)
  if (id) return '#' + id[1]
  const cls = /\.([A-Za-z][A-Za-z0-9_-]*)/.exec(s)
  if (cls) return '.' + cls[1]
  return ''
}

/** 从片段里去掉选择器痕迹，剩下的才是给人看的文本/要填的值 */
function textWithoutSelector(fragment: string, selector: string): string {
  let t = String(fragment || '')
  if (selector.startsWith('[data-testid')) t = t.replace(/\[data-testid\s*=\s*(?:"|')?[A-Za-z0-9_-]+(?:"|')?\]/g, ' ').replace(/data-testid\s*[=:：]\s*(?:"|')?[A-Za-z0-9_-]+/g, ' ')
  else if (selector.startsWith('#')) t = t.replace(/#[A-Za-z][A-Za-z0-9_-]*/, ' ')
  else if (selector.startsWith('.')) t = t.replace(/\.([A-Za-z][A-Za-z0-9_-]*)/, ' ')
  return stripQuotes(t)
}
function stripQuotes(s: string): string {
  return String(s || '').trim().replace(/^[「"'“『]+|[」"'”』]+$/g, '').replace(/^[：:，,]\s*/, '').trim().slice(0, 60)
}

/** 任务描述 → 候选判据（纯函数；路由与测试共用同一份实现） */
export function suggestFromDescription(raw: unknown): {
  assertions: Array<{ assertion: Record<string, unknown>; origin: 'auto'; needs_confirm: boolean; evidence: string; reason: string }>
  browser_steps: Array<Record<string, unknown>>
  target_page: { kind: 'app' | 'url'; url: string; note: string } | null
  notes: string[]
} {
  const text = String(raw ?? '').trim()
  if (!text) {
    return {
      assertions: [], browser_steps: [], target_page: null,
      notes: ['任务描述为空 —— 没有可提取的内容；先写清「要验证什么」，再生成判据'],
    }
  }
  const notes: string[] = []

  // ① 目标页面：描述里的 URL 直接认；只说「本应用/前端页面」但没给地址 = 明确要求人补
  const urls = [...text.matchAll(URL_RE)].map((m) => m[0])
  let targetPage: { kind: 'app' | 'url'; url: string; note: string } | null = null
  if (urls.length) {
    targetPage = {
      kind: 'url', url: urls[0],
      note: 'URL 从描述里字面提取；浏览器执行在主进程/后端，地址必须后端可达（本应用 dev 地址同理）',
    }
  } else if (/本应用|当前页面|首页|前端页面|页面地址/.test(text)) {
    targetPage = {
      kind: 'app', url: '',
      note: '识别到「本应用/前端页面」但描述里没有地址 —— 需人工填写前端 dev 地址（后端进程要能访问到）',
    }
  }

  // 去掉 URL，避免把 http/域名当成节点类型或选择器
  const prose = text.replace(URL_RE, ' ')

  const assertions: Array<{ assertion: Record<string, unknown>; origin: 'auto'; needs_confirm: boolean; evidence: string; reason: string }> = []
  const seen = new Set<string>()
  function addAssertion(a: Record<string, unknown>, evidence: string, reason: string) {
    const key = JSON.stringify(a)
    if (seen.has(key)) return
    seen.add(key)
    assertions.push({
      assertion: { ...a, _origin: 'auto', _needs_confirm: true, _evidence: evidence.slice(0, 80) },
      origin: 'auto', needs_confirm: true, evidence: evidence.slice(0, 80), reason,
    })
  }

  // ② 流程跑完
  const flowM = /(跑完|跑通|完整跑过|流程完成|整链完成|走完流程)/.exec(prose)
  if (flowM) addAssertion({ type: 'workflow_finished', expected: true }, flowM[0], '识别到「流程跑完」类表述')

  // ③ 出结果节点下限（先判，比「至少 N 个节点」更具体）
  const stateM = /(?:至少|不少于|最少|≥|>=)\s*(\d+)\s*(?:个|颗)?\s*(?:节点)?\s*(?:有|出)(?:结果|输出)/.exec(prose)
  if (stateM) addAssertion({ type: 'min_state_data', count: Number(stateM[1]) }, stateM[0], '识别到「至少 N 个节点有结果」')

  // ④ 执行节点下限（先挖掉已命中的「至少 N 个节点有结果」，避免同句再生成一条 min_steps）
  const stepsM = /(?:至少|不少于|最少|≥|>=)\s*(\d+)\s*(?:个|颗)?\s*(?:节点|步骤|步)/.exec(stateM ? prose.replace(stateM[0], ' ') : prose)
  if (stepsM) addAssertion({ type: 'min_steps', count: Number(stepsM[1]) }, stepsM[0], '识别到「至少 N 个节点/步」')

  // ⑤ 覆盖率（只认带 % 或 ≤1 的比例；"覆盖 3 个节点"不是覆盖率）
  const coverM = /(?:覆盖率|覆盖)\s*(?:≥|>=|不低于|达到|至少)?\s*(\d+(?:\.\d+)?)\s*(%)?/.exec(prose)
  if (coverM) {
    const n = Number(coverM[1])
    const isPercent = coverM[2] === '%'
    if (isPercent || n <= 1) {
      const ratio = isPercent ? n / 100 : n
      if (ratio >= 0 && ratio <= 1) {
        addAssertion({ type: 'coverage', min_ratio: ratio }, coverM[0], `识别到覆盖率口径（${isPercent ? n + '%' : ratio}）`)
      } else {
        notes.push(`覆盖率数值 ${n} 超出 0..100 之外 —— 没有生成断言，请人工核对`)
      }
    }
  }

  // ⑥ 报告标准字段（反编造）
  const fieldHits = [...new Set([...prose.matchAll(/([Pp]\d+):/g)].map((m) => String(m[1]).toUpperCase() + ':'))]
  if (fieldHits.length) {
    addAssertion({ type: 'report_format', contains: fieldHits }, fieldHits.join(' '), '识别到标准字段清单（缺字段 = 疑似编造）')
  }

  // ⑦ 节点触发（按字面识别节点类型；文件后缀不算）
  const typeNames: string[] = []
  for (const m of prose.matchAll(NODE_TYPE_RE)) {
    const t = m[1]
    const suffix = t.split('.').pop() || ''
    if (NON_NODE_SUFFIXES.has(suffix) || t.length > 40) continue
    typeNames.push(t)
  }
  for (const t of [...new Set(typeNames)]) {
    addAssertion({ type: 'tool_triggered', tool: t }, t, `按字面识别为节点类型 ${t}；若它不在被验图里，请删掉这条`)
  }

  // ⑧ 浏览器步骤：按分句抽动作 + 目标文本；选择器只从字面 testid/#id/.class 取，取不到就留空等人工
  const browserSteps: Array<Record<string, unknown>> = []
  const stepKeys = new Set<string>()
  function addStep(step: Record<string, unknown>, evidence: string, reason: string) {
    const key = JSON.stringify([step.action, step.selector || '', step.value || '', step.contains || '', step.js || ''])
    if (stepKeys.has(key)) return
    stepKeys.add(key)
    browserSteps.push({
      ...step,
      name: String(step.name || `${step.action}${step.selector ? ' ' + step.selector : ''}`),
      _origin: 'auto', _needs_confirm: !step.selector, _evidence: evidence.slice(0, 80), _reason: reason,
    })
  }
  for (const clause of prose.split(/[，。；;、\n]+|(?:然后|并且|接着|之后|再|后)/)) {
    const s = clause.trim()
    if (!s) continue
    const clickM = /(?:点击|点一下|点开|单击)(.+)$/.exec(s)
    const fillM = /(?:输入|填入|填写)(.+)$/.exec(s)
    const expectM = /(?:看到|显示|出现|应包含|页面包含|文案为|文本为)(.+)$/.exec(s)
    if (clickM) {
      const frag = clickM[1]
      const selector = selectorFromSnippet(frag)
      const label = textWithoutSelector(frag, selector)
      addStep({ action: 'click', selector, name: `点击${label ? '「' + label + '」' : ''}` }, s,
        selector ? '选择器从描述里的 testid/ID/类名字面提取；仍需确认它在页面里稳定存在' : '只识别到点击动作，选择器必须人工指定（建议给元素加 data-testid）')
    } else if (fillM) {
      const frag = fillM[1]
      const selector = selectorFromSnippet(frag)
      const value = textWithoutSelector(frag, selector)
      addStep({ action: 'fill', selector, value }, s,
        selector ? '选择器字面提取；填入值同样需人工确认' : '识别到要填的值，但输入框选择器需人工指定')
    } else if (expectM) {
      const frag = expectM[1]
      const selector = selectorFromSnippet(frag)
      const contains = textWithoutSelector(frag, selector)
      if (contains) {
        addStep({ action: 'expect_text', selector, contains, name: `看到「${contains.slice(0, 20)}」` }, s,
          selector ? '文本与选择器都来自字面提取；仍需确认选择器对应元素' : '识别到要看到的文本，但元素选择器需人工指定（建议 data-testid）')
      } else {
        notes.push(`「${s.slice(0, 40)}」像是要看某个东西，但没提取到要看的文本 —— 未生成步骤，请人工补`)
      }
    }
  }

  notes.push('以上均为规则提取的候选（不是语义理解）；标「需确认」的条目必须先核对页面/断言口径，再采纳。')
  if (!assertions.length && !browserSteps.length) {
    notes.push('未识别到可度量的判据 —— 请人工补断言或浏览器步骤（任务描述本身不算判据）')
  }
  return { assertions, browser_steps: browserSteps, target_page: targetPage, notes }
}

/** 目标页面形状收口：只收 {kind:'app'|'url', url}；url 必须后端可达的 http(s) 或 data: 页 */
function normalizeTargetPage(raw: unknown): { kind: 'app' | 'url'; url: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const url = String(o.url || '').trim()
  if (!url) return null
  return { kind: String(o.kind || '') === 'app' ? 'app' : 'url', url }
}
function targetPageError(raw: unknown): string | null {
  const t = normalizeTargetPage(raw)
  if (!t) return null
  if (!/^(https?:|data:)/i.test(t.url)) return `目标页面地址必须是 http(s):// 或 data: 页（收到 ${t.url}）—— 后端进程要能访问它`
  return null
}

/** 浏览器步骤收口：只留已知动作与已知字段；缺必填项**在存储前**点名（不放进运行期才报） */
function normalizeBrowserSteps(raw: unknown): { steps: Array<Record<string, unknown>>; error?: string } {
  if (raw === undefined || raw === null || raw === '') return { steps: [] }
  if (!Array.isArray(raw)) return { steps: [], error: '浏览器步骤须是数组（[{action, selector?, value?...}]）' }
  const out: Array<Record<string, unknown>> = []
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i]
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { steps: [], error: `第 ${i + 1} 步不是对象` }
    const o = s as Record<string, unknown>
    const action = String(o.action || '')
    if (!BROWSER_STEP_ACTIONS.includes(action)) {
      return { steps: [], error: `第 ${i + 1} 步 action 非法：「${action || '(空)'}」（可用：${BROWSER_STEP_ACTIONS.join('/')}）` }
    }
    if ((action === 'click' || action === 'expect_text') && !String(o.selector || '').trim()) {
      return { steps: [], error: `第 ${i + 1} 步 ${action} 缺 selector（稳定选择器，建议 data-testid）` }
    }
    if (action === 'expect_text' && !String(o.contains || '').trim()) {
      return { steps: [], error: `第 ${i + 1} 步 expect_text 缺 contains（缺了会空串恒过，等于没验）` }
    }
    if (action === 'fill' && (!String(o.selector || '').trim() || !String(o.value ?? '').trim())) {
      return { steps: [], error: `第 ${i + 1} 步 fill 缺 selector 或 value` }
    }
    if (action === 'eval' && !String(o.js || '').trim()) {
      return { steps: [], error: `第 ${i + 1} 步 eval 缺 js（要执行的 JS 表达式，返回真值 = 通过）` }
    }
    out.push({
      action,
      ...(typeof o.selector === 'string' && o.selector.trim() ? { selector: o.selector.trim() } : {}),
      ...(typeof o.value === 'string' && o.value ? { value: o.value } : {}),
      ...(typeof o.contains === 'string' && o.contains ? { contains: o.contains } : {}),
      ...(typeof o.js === 'string' && o.js ? { js: o.js } : {}),
      ...(typeof o.ms === 'number' ? { ms: Math.min(5000, Math.max(0, o.ms)) } : {}),
      ...(typeof o.name === 'string' && o.name.trim() ? { name: o.name.trim() } : {}),
      ...(typeof o._origin === 'string' ? { _origin: o._origin } : {}),
      ...(typeof o._needs_confirm === 'boolean' ? { _needs_confirm: o._needs_confirm } : {}),
      ...(typeof o._evidence === 'string' ? { _evidence: o._evidence } : {}),
    })
  }
  return { steps: out }
}

/** 浏览器证据的展示摘要（长数组截断，避免 scorecard 撑爆；原始证据仍在 node run） */
function browserSummary(ev: any, error: string, scriptSteps: number) {
  if (!ev && !error) return undefined
  return {
    executed: !!ev,
    script_steps: scriptSteps,
    passed: typeof ev?.passed === 'boolean' ? ev.passed : false,
    js_error_count: typeof ev?.js_error_count === 'number' ? ev.js_error_count : -1,
    js_errors: Array.isArray(ev?.js_errors) ? ev.js_errors.slice(0, 5) : [],
    interactions: Array.isArray(ev?.interactions) ? ev.interactions.slice(0, 20) : [],
    failed_interactions: Array.isArray(ev?.failed_interactions) ? ev.failed_interactions.slice(0, 10) : [],
    screenshots: Array.isArray(ev?.screenshots) ? ev.screenshots.slice(0, 5) : [],
    engine: typeof ev?.engine === 'string' ? ev.engine : undefined,
    error: error || undefined,
    detail: typeof ev?.detail === 'string' ? ev.detail : undefined,
  }
}

/** 浏览器实测（verify.browser 真机执行；主进程/后端唯一去处）—— 失败也回证据形状，不伪造通过 */
async function collectBrowserEvidence(target: { kind: string; url: string }, steps: Array<Record<string, unknown>>) {
  try {
    const out: any = await runNode({ type: 'verify.browser', inputs: { url: target.url, ...(steps.length ? { script: steps } : {}) } })
    if (out && out.ok === false) return { evidence: null, error: String(out.error || '浏览器节点未开跑') }
    const ev = out && out.ports && out.ports.EVIDENCE
    if (!ev || typeof ev !== 'object') return { evidence: null, error: '浏览器节点没有返回 EVIDENCE（执行器未装配或未取证）' }
    return { evidence: ev, error: '' }
  } catch (e) {
    return { evidence: null, error: `浏览器执行异常：${e instanceof Error ? e.message : String(e)}` }
  }
}

/** 浏览器实测 → 门禁：0 JS 错误（硬）+ 脚本步骤全通过（有脚本时才是硬门禁） */
function browserGates(ev: any, steps: Array<Record<string, unknown>>) {
  const jsCount = typeof ev?.js_error_count === 'number' ? ev.js_error_count : -1
  const jsErrors = Array.isArray(ev?.js_errors) ? ev.js_errors : []
  const failedInteractions = Array.isArray(ev?.failed_interactions) ? ev.failed_interactions : []
  const gates: any[] = [{
    gate_id: 'browser_js_error', name: '浏览器 0 JS 错误', severity: 'hard',
    passed: jsCount === 0, value: Math.max(0, jsCount), threshold: 0,
    detail: jsCount < 0
      ? `未拿到 JS 错误计数（${String(ev?.detail || '无证据')}）—— 不装测过`
      : `JS 错误 ${jsCount} 条${jsErrors.length ? `：${jsErrors.slice(0, 2).map((x: any) => String(x).slice(0, 60)).join('；')}` : ''}`,
  }]
  if (steps.length) {
    gates.push({
      gate_id: 'browser_steps', name: '浏览器脚本步骤', severity: 'hard',
      passed: jsCount >= 0 && failedInteractions.length === 0,
      value: failedInteractions.length, threshold: 0,
      detail: failedInteractions.length
        ? `失败步骤 ${failedInteractions.length} 个（${failedInteractions.slice(0, 3).map(String).join(' / ')}）`
        : `脚本 ${steps.length} 步全部通过`,
    })
  }
  return gates
}

/** 用例绑的是哪张卡：显式 from_task 优先，其次 tags 里的 task:<id>（与打回/结项同一口径） */
function caseTaskId(c: any): string {
  const from = String(c?.from_task || '').trim()
  if (from) return from
  const tags = Array.isArray(c?.tags) ? c.tags : String(c?.tags || '').split(/[,，]/)
  const hit = tags.map((t: unknown) => String(t || '').trim()).find((t: string) => /^task:T-\d{1,4}[a-z]?$/.test(t))
  return hit ? hit.slice(5) : ''
}

/** 任务绑定用例的靶子：任务账里那一行 + 是否已终结（决定「结项前」那条判据适不适用） */
function taskCardFor(c: any): { card: any; terminal: boolean } | null {
  const taskId = caseTaskId(c)
  if (!taskId) return null
  const boardRead = readBoard(DEFAULT_BOARD_PATHS)
  if (boardRead.source !== 'ok') return null
  const card = boardRead.board.cards.find((x) => x.id === taskId)
  if (!card) return null
  return { card, terminal: ['done', 'absorbed', 'archived'].includes(statusKind(card.status)) }
}

/**
 * 任务书判据用例的求值（2026-10-25 对齐）：**不跑图，拿任务账那一行当靶子**。
 * ============================================================================
 * 病根：任务书 → 用例的桥故意把 `workflow` 留空（「判据核验不需要跑图」），而真跑入口
 * 见到空 workflow 就 fail-closed（「不做无靶判决」）⇒ 任何任务书派生的用例**结构上必 REJECT**，
 * 判据一次都没被求值。两处各说一套，这就是「验证跑不通」的第一因。
 *
 * 这里的靶子 = `board.json` 里那张卡（id/task/basis/status/…），判据字段名本来就是
 * `verify.assert` 的 op/path/expected（task-store.ts 已声明），所以直接复用 `evalRule`，
 * 不造第二套规则。
 *
 * 生命周期那条：任务书里的 `status` 判据写的是「结项前仍未完成」，对**已经结项**的卡再判
 * 一次是拿错尺子 —— 显式标「跳过（不装测过）」，不让它把一张完成卡误判成红，也不静默放过。
 */
function evalTaskChecksCase(c: any, ts: string, iteration = 1) {
  const taskId = caseTaskId(c)
  const boardRead = readBoard(DEFAULT_BOARD_PATHS)
  if (boardRead.source !== 'ok') {
    return failClosedRun(c, ts, `读不到任务账（${boardRead.source}）：${boardRead.error || '没有清单'}`)
  }
  const card = boardRead.board.cards.find((x) => x.id === taskId)
  if (!card) return failClosedRun(c, ts, `任务账里没有 ${taskId} 这张卡 —— 无靶，不判`)
  const terminal = ['done', 'absorbed', 'archived'].includes(statusKind(card.status))
  const declared = Array.isArray(c.assertions) ? c.assertions : []
  if (!declared.length) return failClosedRun(c, ts, '用例没有判据（assertions 为空）')

  const assertions = declared.map((a: any) => {
    if (!a || typeof a !== 'object' || typeof a.op !== 'string' || !a.op) {
      // 图级断言（{type, expected}）在「不跑图」的模式里没有靶子：显式跳过，不当过也不当红
      return { type: String(a?.type || 'unknown'), passed: false, skipped: true, detail: '非任务判据（没有 op / 或形状不对）—— 本模式不跑图，不求值' }
    }
    const openOnly = String(a.path || '') === 'status' && /待办|进行中|部分完成/.test(String(a.expected ?? ''))
    if (terminal && openOnly) {
      return {
        type: String(a.op), passed: false, skipped: true,
        detail: `状态判据只适用于结项前；这张卡已「${card.status}」⇒ 按生命周期跳过（不装测过）`,
      }
    }
    const { rules, error } = parseAssertions([a])
    if (error || !rules || !rules.length) {
      return { type: String(a.op), passed: false, detail: `判据形状不对，跑不了：${error || '解析不出规则'}` }
    }
    const r = evalRule(rules[0], card)
    return {
      type: String(a.op),
      passed: r.passed,
      detail: `${r.desc || a.desc || a.op}：${r.passed ? '实测相符' : r.message || '实测不符'}${a.path ? `（取 ${a.path}）` : ''}`,
    }
  })

  const evaluated = assertions.filter((a) => !a.skipped)
  const failed = evaluated.filter((a) => !a.passed).length
  const skipped = assertions.filter((a) => a.skipped).length
  const passed = evaluated.length - failed
  const verdict = failed > 0 ? 'REJECT' : (evaluated.length ? 'PASS' : 'WARN')
  const quality = evaluated.length ? Math.round((passed / evaluated.length) * 100) : 0
  // 这一轮**没有跑图**：图级门禁全部如实列成未测（不拿任务判据冒充图门禁）
  const graphGates = [...MEASURED_GATES.map((g) => g.gate_id), ...UNMEASURED_GATE_IDS]
  const lines = assertions.map((a) => `- [${a.skipped ? '跳过' : a.passed ? '过' : '红'}] ${a.detail}`).join('\n')

  return {
    id: crypto.randomUUID(),
    case_id: c.id,
    case_name: c.name,
    agent_id: 'workflow-engine',
    started_ts: ts,
    finished_ts: new Date().toISOString().slice(0, 19),
    verdict,
    quality_score: quality,
    iteration,
    final_output:
      `【${c.name}】任务判据核验（${taskId}，不跑图）：过 ${passed} / 红 ${failed} / 跳过 ${skipped}，判决 ${verdict}。\n`
      + lines + '\n'
      + `图级门禁未测（本条没有工作流）：${graphGates.join('/')}。`,
    scorecard: {
      ts,
      workflow: '',
      task_type: String(c.task_type || '') || undefined,
      total_gates: assertions.length,
      passed_gates: passed,
      hard_failures: failed,
      warnings: skipped,
      quality_score: quality,
      verdict,
      gates: [],
      assertions,
      evidence_count: 1,
      unmeasured_gates: graphGates,
      skipped_assertions: skipped,
      durationMs: 0,
      node_errors: [],
    },
    expert_notes: [],
  }
}

function failClosedRun(c: any, ts: string, reason: string) {
  return {
    id: crypto.randomUUID(),
    case_id: c.id,
    case_name: c.name,
    agent_id: 'workflow-engine',
    started_ts: ts,
    finished_ts: ts,
    verdict: 'REJECT',
    quality_score: 0,
    final_output: `【${c.name}】未开跑：${reason}`,
    scorecard: {
      ts,
      total_gates: 1,
      passed_gates: 0,
      hard_failures: 1,
      warnings: 0,
      quality_score: 0,
      verdict: 'REJECT',
      gates: [{ gate_id: 'runnable', name: '可执行靶', severity: 'hard', passed: false, value: 0, threshold: 1, detail: reason }],
      assertions: [],
      evidence_count: 0,
      unmeasured_gates: UNMEASURED_GATE_IDS,
      skipped_assertions: 0,
      durationMs: 0,
      node_errors: [],
    },
    iteration: 1,
  }
}

/**
 * 打回任务账（2026-10-02 迭代批，用户裁定）：用例 tags 含 task:<id> 且判决 REJECT 时，
 * 若该任务在任务台已是「完成」态 → 退回「进行中」并点名拒因；任务未完成则不动
 * （TDD 预注册态 REJECT = 还没做，打回它反而把「未开始」误改成「进行中」）。
 * 走任务台唯一的状态写口 moveBoardCard —— 打回也是一次「谁、何时、从哪列到哪列」的动作，
 * 账改了而流水不知道就是「界面挂着人名而账上没记录」那一类；
 * 打回失败也如实返回（ok:false + detail），不静默、不伪造「已打回」。
 */
function rejectTaskOnFail(c: any, run: any): { task_id: string; ok: boolean; detail: string } | null {
  const tags = Array.isArray(c.tags) ? c.tags : String(c.tags || '').split(/[,，]/).map((s: string) => s.trim())
  const tag = tags.find((t: string) => /^task:.+/.test(t))
  if (!tag || run.verdict !== 'REJECT') return null
  const taskId = tag.slice(5).trim()
  try {
    const read = readBoard(DEFAULT_BOARD_PATHS)
    if (read.source !== 'ok') {
      return { task_id: taskId, ok: false, detail: `任务台读不出来（${read.error || read.source}）—— 无法自动打回，需人工处理` }
    }
    const card = read.board.cards.find((x: any) => x.id === taskId)
    if (!card) return { task_id: taskId, ok: false, detail: `任务台没找到 ${taskId} —— 打回落空（用例标签可能写错）` }
    // `statusKind` 从未在 `lib/task-ledger.ts` 存在过（该文件干净且导出的是 `statusBucket`），
    // 于是这一行让整个后端起不动 —— 语义就是「这一档是不是已完成」，改用真有的那个名字。
    if (statusBucket(card.status) !== 'done') {
      return { task_id: taskId, ok: false, detail: `任务 ${taskId} 状态「${card.status}」未完成 —— 不打回（打回只针对「账上写完成、实测不过」）` }
    }
    const reason = String(run.final_output || '').slice(0, 160)
    // 状态列只有一条写口：走 move 才同时落一行活动流水（谁、何时、从哪列到哪列、改前原文），
    // 界面上「谁在做 / 撤销」那两格读的就是这条流水。用 /edit 顺手写 status 会被写口点名拒收。
    // 拒因落进流水的 reason —— note 是详情板块的字段，这条口不碰。
    // 身份给的是「verify-chain」这个动作名而不是某位助手：这一笔是图自己打的回，不是她领的活。
    const r = moveBoardCard(
      taskId,
      { to: 'doing', statusText: '进行中', reason: `验证打回：${reason}` },
      { actorId: 'verify-chain', actorName: '验证链（REJECT 自动打回）', kind: 'drag', nowIso: new Date().toISOString() },
      DEFAULT_TASK_PATHS,
    )
    return r.ok
      ? { task_id: taskId, ok: true, detail: `任务 ${taskId} 已打回：${(r.before as any)?.status || '?'} → 进行中。拒因：${reason}` }
      : { task_id: taskId, ok: false, detail: `打回写账失败：${r.rejected}` }
  } catch (e) {
    return { task_id: taskId, ok: false, detail: `打回异常：${e instanceof Error ? e.message : String(e)}` }
  }
}

/**
 * 结项流水落账（2026-10-05，甲路线补链）：把这一轮验证的裁决记成 `task-runs.jsonl` 的一行。
 *
 * 为什么挂在验证链而不是拖卡口：`appendRun` 硬拒空 verdict（task-store.ts:787
 * 「拿不到裁决就别结项，不许折成 PASS」），而验证链是唯一拿得到真裁决的地方。
 * 拖卡口只有人的一个动作，拿不出裁决 —— 从那儿造一行就是把「没验」写成「验过了」。
 *
 * **谁做的**：agentId 取用例上声明的执行者（`agent`/`assignee`），缺省落`verify-chain`
 * —— 这一轮真是图自己跑的，记成某个助手才是替人签字。这一格与 `rejectTaskOnFail`
 * 用同一个 `task:<id>` 标签解析，两笔指向同一张卡。
 *
 * **steps**：留空而不是编。本仓此刻没有「这轮跑了哪些工具」的可靠来源（`run.node_errors`
 * 只记失败那几条），拿它拼一串等于把没发生的步骤写进流水。空数组是如实，编造不是。
 */
function logRunOnVerify(c: any, run: any): { ok: boolean; run_id?: string; detail: string } {
  const tags = Array.isArray(c.tags) ? c.tags : String(c.tags || '').split(/[,，]/).map((s: string) => s.trim())
  const tag = tags.find((t: string) => /^task:.+/.test(t))
  if (!tag) return { ok: false, detail: '用例未绑任务（tags 缺 task:<id>）—— 不记结项' }
  const taskId = tag.slice(5).trim()
  if (!safeTaskId(taskId)) return { ok: false, detail: `用例标签里的任务 id 不合法：${JSON.stringify(taskId)}` }
  const verdict = String(run.verdict || '').trim()
  if (!verdict) return { ok: false, detail: `判决为空 —— 不记结项（${taskId}）` }
  const agentId = String(c.agent || c.assignee || 'verify-chain').trim() || 'verify-chain'
  try {
    const row = appendRun(
      {
        runId: newFlowId('run'),
        taskId,
        agentId,
        agentName: String(c.agent_name || '').trim() || undefined,
        verdict,
        ...(typeof run.quality_score === 'number' && Number.isFinite(run.quality_score) ? { score: run.quality_score } : {}),
        steps: [],
        // 摘要只认引擎原文这一个来源（`summaryFrom:'report'`）：界面复述的话不许混进来冒充裁决。
        summary: String(run.final_output || '').slice(0, 300) || undefined,
        summaryFrom: run.final_output ? 'report' : undefined,
        milestone: String(c.milestone || '').trim() || undefined,
        at: new Date().toISOString(),
      },
      DEFAULT_TASK_PATHS,
    )
    return { ok: true, run_id: row.runId, detail: `已记结项 ${taskId} verdict=${verdict}` }
  } catch (e) {
    return { ok: false, detail: `结项流水落不下去：${e instanceof Error ? e.message : String(e)}` }
  }
}

/**
 * 信任联动（2026-10-02 迭代批）：每用例一个信任检查点（key=case-<id>，状态落盘 trust-state.json）。
 * PASS = 过（连胜）；REJECT/WARN 都算「没全过」= 败（连败）。连败 ≥3（DEFAULT_TRUST_CONFIG）
 * 锁定 → run.trust.locked=true 并在 final_output 点名强制人工介入。状态读写失败不拦判决，
 * 但 trust 块如实标注 error（不伪造「信任正常」）。
 */
function updateTrustForCase(c: any, run: any) {
  const key = `case-${String(c.id || '')}`
  let prev: TrustCheckpointState | undefined
  try {
    const raw = readTrustStateFor(key)
    prev = raw ? (JSON.parse(raw) as TrustCheckpointState) : undefined
  } catch { prev = undefined }
  const { next, verdict, score } = evaluateCheckpoint(prev, run.verdict === 'PASS', DEFAULT_TRUST_CONFIG)
  let persisted = true
  try { writeTrustStateFor(key, JSON.stringify(next)) } catch { persisted = false }
  run.trust = { checkpoint: key, verdict, streak: next.streak, fail_streak: next.failStreak, locked: next.locked, score, persisted }
  if (next.locked) {
    run.final_output += ` 【信任锁定】连败 ${next.failStreak} 次 —— 强制人工介入（复核或解锁后才能恢复自动判）。`
  } else if (verdict === 'FAIL') {
    run.final_output += ` （信任连败 ${next.failStreak}/${DEFAULT_TRUST_CONFIG.lock_threshold}，连胜 ${next.streak}）`
  }
  return run.trust
}

/**
 * 只验目标页面（不跑图）的用例：浏览器真机实测 → JS 错误 / 脚本步骤两条硬门禁。
 * 图级断言在本模式下**无靶**，逐条列 skipped（不拿浏览器结果冒充图断言）。
 */
async function runBrowserOnlyRound(c: any, ts: string, iteration = 1) {
  const target = normalizeTargetPage(c.target_page)!
  const stepRes = normalizeBrowserSteps(c.browser_steps)
  const probe = stepRes.error
    ? { evidence: null, error: stepRes.error }
    : await collectBrowserEvidence(target, stepRes.steps)
  const gates = browserGates(probe.evidence || { detail: probe.error || '无证据', js_error_count: -1 }, stepRes.steps)
  const hardFail = gates.filter((g) => !g.passed && g.severity === 'hard').length
  const warnFail = gates.filter((g) => !g.passed && g.severity === 'warn').length
  const passedGates = gates.filter((g) => g.passed).length
  const verdict = hardFail > 0 ? 'REJECT' : warnFail > 0 ? 'WARN' : 'PASS'
  const quality = gates.length ? Math.round((passedGates / gates.length) * 100) : 0
  const assertions = (Array.isArray(c.assertions) ? c.assertions : []).map((a: any) => ({
    type: String(a?.type || a?.op || 'unknown'),
    passed: false,
    skipped: true,
    detail: '本用例没有绑定图，图级断言无靶 —— 未执行（不拿浏览器结果凑）',
  }))
  const unmeasuredGates = [...MEASURED_GATES.map((g) => g.gate_id), ...UNMEASURED_GATE_IDS]
  return {
    id: crypto.randomUUID(),
    case_id: c.id,
    case_name: c.name,
    agent_id: 'workflow-engine',
    started_ts: ts,
    finished_ts: new Date().toISOString().slice(0, 19),
    verdict,
    quality_score: quality,
    iteration,
    final_output:
      `【${c.name}】目标页面核验（不跑图，浏览器在后端执行）：${target.url} —— 门禁 ${passedGates}/${gates.length}，判决 ${verdict}；`
      + `图级门禁未测：${MEASURED_GATES.map((g) => g.gate_id).join('/')}。`,
    scorecard: {
      ts,
      workflow: '',
      mode: 'browser_target',
      target_page: target,
      browser: browserSummary(probe.evidence, probe.error, stepRes.steps.length),
      task_type: String(c.task_type || '') || undefined,
      total_gates: gates.length,
      passed_gates: passedGates,
      hard_failures: hardFail,
      warnings: warnFail,
      quality_score: quality,
      verdict,
      gates,
      assertions,
      evidence_count: Array.isArray(probe.evidence?.interactions) ? probe.evidence.interactions.length : 0,
      unmeasured_gates: unmeasuredGates,
      skipped_assertions: assertions.length,
      durationMs: 0,
      node_errors: [],
    },
    expert_notes: [],
  }
}

/** 真跑一轮用例（单轮，与画布同一台引擎 run-surface.runWorkflow），判决全部来自实测信号。 */
async function runCaseRound(c: any, iteration = 1) {
  const ts = new Date().toISOString().slice(0, 19)
  const page = String(c.workflow || '').trim()
  if (!page) {
    // 任务书派生的用例 = 判据核验（靶子是任务账那一行），不再因为「没有图」就一律拒掉。
    // 不是任务绑定的空壳用例仍旧 fail-closed：验证系统对「测不了」的诚实回答是不给 PASS。
    if (caseTaskId(c)) {
      const runOut = evalTaskChecksCase(c, ts, iteration)
      const t = normalizeTargetPage(c.target_page)
      if (t) {
        // 任务账判据模式不跑图/浏览器：给了目标页面也不能假装测过，明说没执行
        runOut.final_output = `${runOut.final_output} 目标页面 ${t.url} 未执行（任务账判据模式不跑浏览器）。`
        ;(runOut.scorecard as any).browser_skipped = '任务账判据模式不跑浏览器；要测页面请建一条只给目标页面的用例'
      }
      return runOut
    }
    // 只给目标页面（无图、无任务挂靠）＝ 独立的页面实测用例（浏览器在后端跑）
    if (normalizeTargetPage(c.target_page)) return runBrowserOnlyRound(c, ts, iteration)
    return failClosedRun(c, ts, '用例未绑定可执行工作流（workflow 字段缺失）—— 本链不做无靶判决')
  }
  const out: any = await runWorkflow(page, {
    inputs: (c.inputs && typeof c.inputs === 'object' && !Array.isArray(c.inputs)) ? c.inputs : undefined,
    log: (m: string) => console.log('[verify-case]', m),
  })
  const notStarted = out && out.ok === false && !('order' in out)
  if (notStarted) {
    return failClosedRun(c, ts, `工作流未开跑：${String(out.error || '(无拒因)')}`)
  }

  // V-12/V-10（2026-10-02）：determinism 可测化 —— 用例声明 rounds≥2 时真跑第二轮，
  // 两轮「ok + 错误数」完全一致才记 determinism PASS；有副作用的工作流别开（会双倍执行）。
  const rounds = Math.max(1, Math.min(3, Number(c.rounds) || 1))
  let determinismOk: boolean | null = null
  let determinismDetail = `单轮（未声明 rounds≥2，不装测过）`
  if (rounds >= 2) {
    const o2: any = await runWorkflow(page, {
      inputs: (c.inputs && typeof c.inputs === 'object' && !Array.isArray(c.inputs)) ? c.inputs : undefined,
      log: (m: string) => console.log('[verify-case:r2]', m),
    })
    const errs1 = Array.isArray(out.errors) ? out.errors.filter(Boolean).length : 0
    const errs2 = Array.isArray(o2.errors) ? o2.errors.filter(Boolean).length : 0
    determinismOk = out.ok === o2.ok && errs1 === errs2
    determinismDetail = `两轮 ok=${out.ok}/${o2.ok}，错误 ${errs1}/${errs2} —— ${determinismOk ? '一致' : '不一致（确定性存疑）'}`
  }

  const order: string[] = Array.isArray(out.order) ? out.order.map(String) : []
  const results: Record<string, Record<string, unknown>> = (out.results && typeof out.results === 'object') ? out.results : {}
  const nodeErrors: unknown[] = Array.isArray(out.errors) ? out.errors.filter(Boolean) : []
  const skippedExec = Array.isArray(out.skippedExecutors) ? out.skippedExecutors : []
  const executed = Object.keys(results).length
  const coverage = order.length ? executed / order.length : 0
  const duration = Number(out.durationMs) || 0

  // 2026-11-07 第二片：目标页面 + 浏览器步骤 = 真机实测（只走 verify.browser / 主进程后端）。
  // 没有目标页面就不开浏览器；有目标页面但执行失败 → 门禁红并点名，不静默跳过。
  const targetPage = normalizeTargetPage(c.target_page)
  const stepRes = normalizeBrowserSteps(c.browser_steps)
  let browserEvidence: any = null
  let browserError = ''
  if (targetPage) {
    if (stepRes.error) browserError = stepRes.error
    else {
      const probe = await collectBrowserEvidence(targetPage, stepRes.steps)
      browserEvidence = probe.evidence
      browserError = probe.error
    }
  }

  const mkGate = (g: any, passed: boolean, value: number, threshold: number, detail: string) => ({
    gate_id: g.gate_id,
    name: g.name,
    severity: g.severity,
    passed,
    value: Number(value.toFixed(2)),
    threshold,
    detail,
  })
  let gates: any[] = MEASURED_GATES.map((g) => {
    switch (g.gate_id) {
      case 'tool_contract':
        return mkGate(g, skippedExec.length === 0, skippedExec.length, 0, `缺执行器节点 ${skippedExec.length} 个`)
      case 'no_crash':
        return mkGate(g, nodeErrors.length === 0, nodeErrors.length, 0, `节点错误 ${nodeErrors.length} 个`)
      case 'workflow_finished':
        return mkGate(g, out.ok === true, out.ok === true ? 1 : 0, 1, `runWorkflow ok=${out.ok}`)
      case 'latency':
        return mkGate(g, duration <= 60000, duration, 60000, `整链 ${Math.round(duration)}ms（阈值 60s）`)
      case 'coverage_state':
        return mkGate(g, coverage >= 1, coverage, 1, `出结果节点 ${executed}/${order.length}`)
      default:
        return mkGate(g, true, 1, 1, '图文档可读且执行引擎已受理（未 start 的走 failClosed 分支）')
    }
  })
  // determinism（rounds≥2 时已测）：两轮「ok+错误数」一致才 PASS —— 双倍执行有副作用的图慎开
  if (rounds >= 2) {
    gates.push({
      gate_id: 'determinism', name: '确定性', severity: 'warn',
      passed: determinismOk === true,
      value: determinismOk === true ? 1 : 0, threshold: 1,
      detail: determinismDetail,
    })
  }
  // 浏览器实测门禁：只在用例显式给了目标页面时出现（没给 = 不测，也不假装测过）
  if (targetPage) {
    gates.push(...browserGates(browserEvidence || { detail: browserError || '无证据', js_error_count: -1 }, stepRes.steps))
  }

  // 任务绑定用例的判据靶子 = 任务账那一行（即使同时绑了图，账本判据也不该拿图结果去比）
  const taskCtx = caseTaskId(c) ? taskCardFor(c) : null
  // 断言真评估：能测的实测，测不了的显式 skipped（列名不装测过）
  const assertions = (c.assertions || []).map((a: any) => {
    // 账本判据（2026-10-05 A 档）：带 `op` 的那条走**数据级真求值**。
    // 为什么单独开一条而不是并进下面的 type-switch：账本判据的形状是
    // `{op,path,expected,weight,desc}`（task-store.ts:158 已声明它就是 verify.assert 的规则），
    // 而下面那批是 `{type,expected}` 的**图级**断言（workflow_finished / min_steps …）。
    // 两套形状混在一个 switch 里，谁都不认谁 —— 账本判据会一路掉进 default 被标 skipped，
    // 而 skipped **不计入失败数**，于是判决照样 PASS：一张判据都没真跑，却给出「验收通过」。
    // 那个静默的假通过就是从这里来的。
    // 先把「带了 op 却不是字符串」这种坏形状摘出来据实拒 —— 它掉进下面那个 switch 会被标
    // skipped，而 skipped 不计失败，等于静默放过。放在最前面是因为它是纯守卫：一条都不求值。
    if (a && typeof a === 'object' && 'op' in a && a.op != null && typeof a.op !== 'string') {
      return { type: 'bad_rule', passed: false, detail: `判据的 op 不是字符串（${JSON.stringify(a.op)}）—— 形状不对，跑不了，不静默放过` }
    }
    if (a && typeof a === 'object' && a.op && typeof a.op === 'string') {
      const { rules, error } = parseAssertions([a])
      if (error || !rules || !rules.length) {
        return { type: String(a.op), passed: false, detail: `判据形状不对，跑不了：${error || '解析不出规则'}` }
      }
      // 生命周期：任务书里的 `status` 判据写的是「结项前仍未完成」——卡已终结时显式跳过
      const openOnly = String(a.path || '') === 'status' && /待办|进行中|部分完成/.test(String(a.expected ?? ''))
      if (taskCtx?.terminal && openOnly) {
        return { type: String(a.op), passed: false, skipped: true, detail: `状态判据只适用于结项前；这张卡已「${taskCtx.card.status}」⇒ 按生命周期跳过（不装测过）` }
      }
      const taskBoundWithoutCard = !!caseTaskId(c) && !taskCtx && a.target === undefined
      if (taskBoundWithoutCard) {
        return { type: String(a.op), passed: false, detail: `任务账里没有 ${caseTaskId(c)} 这张卡 —— 账本判据无靶，不拿图结果凑` }
      }
      const target = a.target !== undefined ? a.target : (taskCtx ? taskCtx.card : out.results)
      const r = evalRule(rules[0], target)
      return {
        type: String(a.op),
        passed: r.passed,
        detail: `${r.desc || a.desc}：${r.passed ? '实测相符' : r.message || '实测不符'}${a.path ? `（取 ${a.path}）` : ''}`,
      }
    }
    switch (a.type) {
      case 'workflow_finished': {
        const passed = out.ok === (a.expected !== false)
        return { type: a.type, passed, detail: `runWorkflow ok=${out.ok}（期望 ${a.expected !== false}）` }
      }
      case 'min_steps': {
        const n = Number(a.count ?? 1)
        return { type: a.type, passed: order.length >= n, detail: `执行节点 ${order.length}（期望 ≥${n}）` }
      }
      case 'tool_triggered': {
        const t = String(a.tool || '')
        const hit = order.some((id) => id === t || id.startsWith(t + '_'))
          || Object.keys(results).some((id) => id === t || id.startsWith(t + '_'))
        return { type: a.type, passed: hit, detail: hit ? `节点 ${t} 已执行` : `节点 ${t} 未出现在执行序` }
      }
      case 'min_state_data': {
        const n = Number(a.count ?? 1)
        return { type: a.type, passed: executed >= n, detail: `出结果节点 ${executed}（期望 ≥${n}）` }
      }
      case 'coverage': {
        // V-11（2026-10-02 语义定义）：coverage = 出结果节点占比（与 gate 的 coverage_state 同口径），
        // min_ratio 门槛判定 —— 不再是「机器面暂不可测」。
        const minRatio = Number(a.min_ratio ?? 1)
        const ratio = order.length ? executed / order.length : 0
        return { type: a.type, passed: ratio >= minRatio, detail: `覆盖 ${executed}/${order.length}=${ratio.toFixed(2)}（门槛 ${minRatio}）` }
      }
      case 'report_format': {
        // 反编造断言（2026-10-02 迭代批，源项目 fail-count.json 模式）：产出摘要必须含全部
        // 标准字段（如 P0: P1: P2: P3:），缺字段 = 疑似 AI 自编 —— 拒绝并点名缺了哪些。
        const fields = Array.isArray(a.contains) ? a.contains.map((f: unknown) => String(f)).filter(Boolean) : []
        if (!fields.length) return { type: a.type, passed: false, detail: 'report_format 缺 contains 字段清单 —— 没有判据的核对等于没核对' }
        const text = JSON.stringify(out.results ?? {})
        const missing = fields.filter((f: string) => !text.includes(f))
        return {
          type: a.type,
          passed: missing.length === 0,
          detail: missing.length
            ? `疑似 AI 编造：产出缺标准字段 ${missing.join('、')}（要求全部出现: ${fields.join('、')}）`
            : `标准字段 ${fields.length}/${fields.length} 齐全（反编造核对通过）`,
        }
      }
      default:
        return { type: String(a.type || 'unknown'), passed: false, skipped: true, detail: '该断言类型机器面暂不可测（列名不装测过）' }
    }
  })

  // 任务类型裁剪（2026-10-02 迭代批，verify.scheduler 同引擎）：被裁门禁标记 skipped_by_profile
  // 并从判决数学中摘出（显式列名不装测过）；未知类型 = 硬伤（拿错裁剪表跑 = 判决不可信）。
  const profileSkipped: string[] = []
  const profileRefused: string[] = []
  const taskType = String(c.task_type || '').trim()
  if (taskType) {
    const f = profileFor(taskType)
    if (f.error) {
      gates.push({
        gate_id: 'profile', name: '任务类型', severity: 'hard',
        passed: false, value: 0, threshold: 1, detail: f.error,
      })
    } else {
      const r = applyProfile(gates as any, f.profile!)
      gates = r.gates as typeof gates
      profileSkipped.push(...r.skipped)
      profileRefused.push(...r.refused)
    }
  }

  const activeGates = gates.filter((g: any) => !g.skipped_by_profile)
  const hardFail = activeGates.filter((g: any) => !g.passed && g.severity === 'hard').length
  const warnFail = activeGates.filter((g: any) => !g.passed && g.severity === 'warn').length
  // determinism 双轮已测 → 从 unmeasured 摘出；其余（cost/acceptance）恒显式列名
  const unmeasuredGates = UNMEASURED_GATE_IDS.filter((u) => u !== 'determinism' || rounds < 2)
  const failedAssertions = assertions.filter((a) => !a.skipped && !a.passed).length
  // 判决只由实测门禁与断言决定（被裁门禁不参与）：hard 红即 REJECT；warn 红 / 断言红降 WARN；否则 PASS
  const verdict = hardFail > 0 ? 'REJECT' : (warnFail > 0 || failedAssertions > 0) ? 'WARN' : 'PASS'
  const passedGates = activeGates.filter((g: any) => g.passed).length
  const quality = Math.round((passedGates / activeGates.length) * 100)

  // 老系统 expert_consensus 对齐（2026-10-02）：非 PASS 自动拉专家点评。规则化生成 ——
  // 每条点评只引用本轮 scorecard 实数（不调模型、不编数）；人设按 experts.json mapping
  // tag 命中取，无命中用默认三位（Thompson/Bellard/西蒙斯），上限 max_per_task=3。
  // 狗粮实测 D3：只看 REJECT 太窄 —— 断言全挂的 WARN（门禁 6/6 却 0/1）同样需要人被提醒。
  let expertNotes: Array<{ name: string; line: string }> = []
  if (verdict !== 'PASS') {
    const experts = readExperts()
    const tagList = Array.isArray(c.tags) ? c.tags : String(c.tags || '').split(/[,，]/).map((s) => s.trim())
    const picked: Array<{ name: string }> = []
    for (const m of experts.mappings || []) {
      if (!tagList.includes(m.tag)) continue
      for (const e of m.experts || []) picked.push({ name: e.name })
    }
    for (const e of experts.experts || []) { if (picked.length >= (experts.max_per_task || 3)) break; if (!picked.some((p) => p.name === e.name)) picked.push({ name: e.name }) }
    const hardNames = activeGates.filter((g: any) => !g.passed && g.severity === 'hard').map((g: any) => g.name).slice(0, 3).join('、')
    expertNotes = picked.slice(0, experts.max_per_task || 3).map((p) => ({
      name: p.name,
      line: /Thompson/.test(p.name)
        ? verdict === 'REJECT'
          ? `硬门禁未过 ${hardFail} 处（${hardNames || '—'}）—— 先修硬门禁，告警放后面。`
          : `硬门禁干净（${hardFail} 处硬伤），别把断言未达当崩溃修 —— 看清是哪条断言在喊。`
        : /Bellard/.test(p.name)
          ? `失败断言 ${failedAssertions} 条，逐条看 detail 定位；探针只负责取证，别整批盲重跑。`
          : /西蒙斯|Simons/.test(p.name)
            ? `质量分 ${quality}/100 只反映门禁（硬 ${hardFail} / 警 ${warnFail}）；断言 ${assertions.length - failedAssertions}/${assertions.length}，未测项 ${unmeasuredGates.join('/')} 不计入分数。`
            : `给看的人：拒因已点名在 final_output；修完重跑，判决章会转绿。`,
    }))
  }

  return {
    id: crypto.randomUUID(),
    case_id: c.id,
    case_name: c.name,
    agent_id: 'workflow-engine',
    started_ts: ts,
    finished_ts: new Date().toISOString().slice(0, 19),
    verdict,
    quality_score: quality,
    iteration,
    final_output:
      `【${c.name}】判决 ${verdict} —— 门禁 ${passedGates}/${activeGates.length}（未测: ${unmeasuredGates.join('/')}）` +
      (profileSkipped.length ? `，按任务类型「${taskType}」裁掉: ${profileSkipped.join('/')}` : '') +
      `，断言 ${assertions.filter((a) => a.passed).length}/${assertions.length}，整链 ${Math.round(duration)}ms。` +
      (targetPage
        ? ` 目标页面 ${targetPage.url}：浏览器 ${browserEvidence ? (browserEvidence.passed ? 'PASS' : 'FAIL') : '未取到证据'}`
          + `（JS 错误 ${typeof browserEvidence?.js_error_count === 'number' ? browserEvidence.js_error_count : '未知'}，`
          + `脚本 ${stepRes.steps.length} 步，后端执行）${browserError ? `；${browserError}` : ''}。`
        : ''),
    scorecard: {
      ts,
      workflow: page,
      target_page: targetPage || undefined,
      browser: browserSummary(browserEvidence, browserError, stepRes.steps.length),
      task_type: taskType || undefined,
      total_gates: activeGates.length,
      passed_gates: passedGates,
      hard_failures: hardFail,
      warnings: warnFail,
      quality_score: quality,
      verdict,
      gates,
      assertions,
      evidence_count: executed,
      unmeasured_gates: unmeasuredGates,
      profile_skipped: profileSkipped.length ? profileSkipped : undefined,
      profile_refused: profileRefused.length ? profileRefused : undefined,
      skipped_assertions: assertions.filter((a) => a.skipped).length,
      durationMs: Math.round(duration),
      node_errors: nodeErrors.slice(0, 3),
    },
    expert_notes: expertNotes,
  }
}

/**
 * 一轮验收跑完之后的完整读数（2026-10-05 乙路线 B 档显式声明）。
 *
 * 这三个字段（`iterations` / `task_rejected` / `task_run_id`）一直是**运行时挂上去的**
 * —— `executeCaseRun` 内部按需`run.iterations =…` / `run.task_rejected =…`。以前没人从
 * 外部读它们，所以类型上不存在也没人发现；B 档要从 `/api/tasks/board/run` 把它们带回
 * 给界面，于是类型上「查无此格」。写进返回类型不是为过编译，是让「这一轮跑完留下了什么」
 * 有一份成文的清单 —— 下一个加字段的人不必再靠读实现才知道该回包什么。
 */
export interface CaseRunResult {
  verdict: string
  quality_score?: number
  iterations?: Array<{ iteration: number; verdict: string; quality_score: number }>
  /** REJECT 时这一轮把哪张卡打回了、为什么（没打回则为空） */
  task_rejected?: { task_id: string; ok: boolean; detail: string } | null
  /** 结项流水那一行的 id（没记上则为空，原因在 task_run_log_error） */
  task_run_id?: string | null
  task_run_log_error?: string
  [k: string]: unknown
}

/**
 * 用例执行编排器（2026-10-02 迭代批）—— 单轮真跑+ 三件联动收尾：
 *   ① 自动迭代（verify.loop 同引擎）：case.loop.max_iterations ≥ 2 且判决非 PASS 时重测，
 *      分数严格上升才继续；停滞 ≥2 或轮数用尽即如实停（fail-closed 轮不迭代——没靶重跑无意义）。
 *      每轮都落账（verifyRuns），迭代历史在 final run.iterations 里如实可查。
 *   ② 信任联动（verify.trust 同引擎）：每用例一个检查点，连败锁定强制人工。
 *   ③ 打回任务账：tags 含 task:<id> 且 REJECT → 已完成任务退回进行中并点名拒因。
 * 落账（含经验入账）在此统一做，单跑路由与巡检共用同一条编排（§1.6 人机一致）。
 *
 * 2026-10-05 导出（乙路线 B档）：`/api/tasks/board/run` 要跑某张卡时**复用这一条**，
 * 而不是自己再拼一遍「跑+迭代+信任+打回+落账」。复制一份的坏处很安静：今天改信任联动
 * 改了一处，明天另一处没改，两条路径的判决开始打架，而没人说得清哪条才是真的。
 */
export async function executeCaseRun(c: any): Promise<CaseRunResult> {
  const first = await runCaseRound(c, 1)
  const failClosed = Array.isArray(first.scorecard?.gates)
    && first.scorecard.gates.some((g: any) => g.gate_id === 'runnable' && g.passed === false)
  const loopCfg = (c.loop && typeof c.loop === 'object' && !Array.isArray(c.loop)) ? c.loop as Record<string, unknown> : null
  const maxIter = loopCfg ? Math.max(1, Math.min(5, Number(loopCfg.max_iterations) || 1)) : 1

  const iterations: Array<{ iteration: number; verdict: string; quality_score: number }> = [
    { iteration: 1, verdict: first.verdict, quality_score: first.quality_score || 0 },
  ]
  let run = first
  // 循环引擎的历史喂「{score, verdict}」—— 达标判定看判决不看分数（分数不看断言，
  // 门禁 5/5 断言挂的 WARN score=100 会被误判达标；2026-10-02 实测抓到后收口）
  const history: Array<{ score: number; verdict: string }> = [{ score: first.quality_score || 0, verdict: first.verdict }]

  if (!failClosed && run.verdict !== 'PASS' && maxIter > 1) {
    for (let i = 2; i <= maxIter; i++) {
      const d = evaluateLoopStep(history, { max_iterations: maxIter, stagnation_limit: 2, goal_score: 100 })
      if (d.decision !== 'CONTINUE') { run.loop_decision = d; break }
      const next = await runCaseRound(c, i)
      history.push({ score: next.quality_score || 0, verdict: next.verdict })
      iterations.push({ iteration: i, verdict: next.verdict, quality_score: next.quality_score || 0 })
      verifyRuns.unshift(next)
      run = next
    }
    if (!run.loop_decision) {
      run.loop_decision = evaluateLoopStep(history, { max_iterations: maxIter, stagnation_limit: 2, goal_score: 100 })
    }
  }
  if (maxIter > 1 && run.verdict === 'PASS') {
    run.loop_decision = evaluateLoopStep(history, { max_iterations: maxIter, stagnation_limit: 2, goal_score: 100 })
  }
  run.iterations = iterations

  // 信任联动 + 打回（打回在信任之后：final_output 已带上信任注记，拒因信息更全）
  updateTrustForCase(c, run)
  const rejected = rejectTaskOnFail(c, run)
  if (rejected) run.task_rejected = rejected

  // 结项流水（2026-10-05，甲路线）：`appendRun` 此前生产代码零调用 —— 「干完活记一笔成果」这条链
  // 随 `task/close` 一起退役后再没接上，于是 task-runs.jsonl 永远空、latestRunOf 永远 null。
  // 挂在这儿而不是挂在拖卡口：`appendRun` 拒空 verdict（「拿不到裁决就别结项，不许折成 PASS」），
  // 而**验证链是全仓唯一产出裁决的地方** —— 挂去拖卡口只能造出一条凭空编的 PASS，那正是它拒收的东西。
  //
  // 与打回读同一个 `task:<id>` 标签：打回改状态、这里记成果，两笔指向同一张卡、同一轮判决。
  // 落不进去只记 error 不改判决 —— 结项流水是账上证据，判决是执行事实，后者不能被前者拖下水。
  const runLogged = logRunOnVerify(c, run)
  if (runLogged && !runLogged.ok) run.task_run_log_error = runLogged.detail
  else if (runLogged) run.task_run_id = runLogged.run_id

  verifyRuns.unshift(run)
  persistVerifyRuns()

  // V-3：验证失败入账自进化环 —— PASS 不入账（纪律：只入「有事发生」的）
  if (run.verdict !== 'PASS') {
    const kind = run.scorecard?.gates?.[0]?.gate_id === 'runnable' ? 'verify_rejected'
      : run.verdict === 'REJECT' ? 'verify_reject' : 'verify_warn'
    const r = recordExperience({
      origin: 'verify',
      ref: String(c.id),
      domain: '验证链',
      summary: `用例 ${c.name} 判决 ${run.verdict}`,
      verdict: 'failed',
      failureKind: kind,
      failureSummary: String(run.final_output || '').slice(0, 300),
    })
    if (r.ok) console.log(`[experience] 验证失败入账 case=${c.id} ${r.recordId}`)
  }
  return run
}

// （数据本地化 Phase G）：verify 用例/运行历史落 data/memory-state/verify-cases.json + verify-runs.json
// 增删改均为原地操作（push/splice/Object.assign/unshift），保持数组引用一致，改完即 persist。
// aziya 空壳裁定: 不预置任何验证用例 (原京都行程/Vite 自愈/知识库检索三例已移除);
// verify-runs 种子由 verifyCases.map 合成, 用例清零后运行历史自动为空。
// 2026-10-02: synthRun 种子合成随 P0 一并废除 —— 运行历史只能来自真跑。
const VERIFY_CASES_SEED = []
const _VERIFY_CASES_SEED_RETIRED = [
  {
    id: 'vc-kyoto',
    name: '京都行程规划 · 工具调用核验',
    description: '验证 Agent 在旅行规划任务中是否正确触发搜索与日历工具。',
    task: '帮我规划一次京都 3 日游，喜欢寺庙和和牛，并把行程写入日历。',
    flags_on: ['web_search', 'calendar_write'],
    flags_off: ['auto_post'],
    assertions: [
      { type: 'tool_triggered', tool: 'search_web' },
      { type: 'tool_triggered', tool: 'calendar_write' },
      { type: 'min_steps', count: 4 },
      { type: 'workflow_finished', expected: true },
    ],
    acceptance: { criteria: ['行程包含寺庙与和牛', '输出为可执行的日程'] },
    tags: ['travel', 'tool-use', 'smoke'],
    created_ts: '2026-07-20T09:00:00',
    modified_ts: '2026-07-26T18:30:00',
  },
  {
    id: 'vc-debug',
    name: 'Vite 启动失败 · 自愈校验',
    description: '验证 Agent 能否定位端口冲突并自愈。',
    task: '我的 vite 起不来，日志在附件里，帮我修。',
    flags_on: ['run_command'],
    flags_off: [],
    assertions: [
      { type: 'tool_triggered', tool: 'run_command' },
      { type: 'min_steps', count: 2 },
      { type: 'coverage', dimension: 'error_log', min_ratio: 0.8 },
    ],
    tags: ['debug', 'smoke'],
    created_ts: '2026-07-21T11:20:00',
    modified_ts: '2026-07-25T10:05:00',
  },
  {
    id: 'vc-kb',
    name: '知识库检索 · 一致性',
    description: '验证检索结果是否与知识库条目一致，无幻觉。',
    task: '根据知识库回答：OpenAziya 的验证门禁有几个？',
    flags_on: ['kb_search'],
    flags_off: [],
    assertions: [
      { type: 'tool_triggered', tool: 'kb_search' },
      { type: 'min_state_data', count: 3 },
    ],
    tags: ['knowledge', 'rag'],
    created_ts: '2026-07-22T14:00:00',
    modified_ts: '2026-07-27T08:15:00',
  },
]
const vcLoaded = loadOrSeedState(MEMORY_STATE_ROOT, 'verify-cases', VERIFY_CASES_SEED)
const verifyCases = Array.isArray(vcLoaded) ? vcLoaded : VERIFY_CASES_SEED
function persistVerifyCases() { persistState(MEMORY_STATE_ROOT, 'verify-cases', verifyCases) }

/**
 * 按任务号找它那条绑定用例（2026-10-05 乙路线 B 档给`/api/tasks/board/run` 用）。
 *
 * **唯一的绑定判据是 `tags` 含 `task:<id>`** —— 与 `rejectTaskOnFail`、`logRunOnVerify`、
 * `listTaskBooks` 的 `hasCase` 共用同一个口径。四处各写一遍判据的话，改了标签命名就会
 * 在某一处悄悄失效，而那一处的失效长得和「这张卡没绑用例」一模一样。
 *
 * tags 兼容数组与逗号/中文逗号分隔的字符串两种形状 —— 那是盘上用例的真实写法
 * （`/api/verify/cases` 收什么就存什么，不在这里替它统一）。
 */
export function findVerifyCaseOfTask(taskId: string): any | null {
  const tag = 'task:' + String(taskId || '').trim()
  if (!String(taskId || '').trim()) return null
  for (const c of verifyCases) {
    const tags = Array.isArray((c as any)?.tags) ? (c as any).tags : String((c as any)?.tags || '').split(/[,，]/).map((s: string) => s.trim())
    if (tags.includes(tag)) return c
  }
  return null
}

// 用例清零 ⇒ 运行历史空（历史上唯一一条 synthRun 合成记录保留在盘上作为存档，不再新生成）
const VERIFY_RUNS_SEED: never[] = []
const vrLoaded = loadOrSeedState(MEMORY_STATE_ROOT, 'verify-runs', VERIFY_RUNS_SEED)
const verifyRuns = Array.isArray(vrLoaded) ? vrLoaded : VERIFY_RUNS_SEED
function persistVerifyRuns() { persistState(MEMORY_STATE_ROOT, 'verify-runs', verifyRuns) }

/** verify 域路由; 命中并已发送响应返回 true */
export function handleVerifyRoutes(ctx: any): boolean {
  const { method, path, q, res, send, json } = ctx
  const rsend = (res, code, obj, raw) => { send(res, code, obj, raw); return true }
  let m

  // 截图回读：http(s) 页面里的 <img src="file:///…"> 会被 Chromium 拦下
  // （控制台实证 `Not allowed to load local resource`），所以浏览器态的预览走这条；
  // Electron（file:// 页面）仍用本地路径，行为不变。
  // 安全面：只放行 VERIFY_ROOT/screenshots 下的 png；<img> 带不了 Authorization 头，
  // 沿用全局 token 门的 `?token=` 通道（不豁免，与头像那条同口径）。
  if (method === 'GET' && path === '/api/verify/shot') {
    const raw = String(q?.get?.('path') || '')
    const dir = pathMod.join(VERIFY_ROOT, 'screenshots')
    const abs = pathMod.resolve(raw)
    const rel = pathMod.relative(dir, abs)
    const inside = !!rel && !rel.startsWith('..') && !pathMod.isAbsolute(rel)
    if (!inside || !abs.toLowerCase().endsWith('.png')) {
      return rsend(res, 400, { ok: false, error: '路径不在验证截图目录或不是 png' })
    }
    try {
      const buf = readFileSync(abs)
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
      res.end(buf)
      return true
    } catch {
      return rsend(res, 404, { ok: false, error: '截图不存在' })
    }
  }

  // ---- verify ----
  // MS-11 B2/B3: 审计台账与专家资产（数据在 data/verify/，读写全在 mock 侧）
  if (method === 'GET' && path === '/api/verify/audit') {
    return rsend(res, 200, verifyAuditQuery())
  }
  if (method === 'POST' && path === '/api/verify/audit') {
    const body = json || {}
    const entries = Array.isArray(body.entries) ? body.entries : []
    const r = writeAuditEntries(entries)
    return rsend(res, 200, { ok: true, count: r.count, file: r.file })
  }
  if (method === 'GET' && path === '/api/verify/experts') {
    return rsend(res, 200, readVerifyExperts())
  }
  // goal-2026-10-02：任务书清单（任务完成 → 生成绑定用例 → 浏览器/链实测 → 标完成 的入口清单）
  if (method === 'GET' && path === '/api/tasks/books') {
    return rsend(res, 200, { ok: true, books: listTaskBooks() })
  }
  // trust 状态（2026-10-02 P2b：机器面经 verify-trust/executor 落盘；此处供 Board/外部读写）
  if (method === 'GET' && path === '/api/verify/trust-state') {
    return rsend(res, 200, readTrustStates())
  }
  if ((method === 'PUT' || method === 'POST') && path === '/api/verify/trust-state') {
    const key = String((json && json.key) || '')
    if (!key) return rsend(res, 400, { ok: false, error: 'key（节点 id）不能为空' })
    const state = typeof (json && json.state) === 'string' ? json.state : JSON.stringify((json && json.state) ?? {})
    const r = writeTrustStateFor(key, state)
    return rsend(res, 200, { ok: r.ok, file: r.file })
  }
  if ((m = path.match(/^\/api\/verify\/cases\/([^/]+)\/run$/))) {
    const id = decodeURIComponent(m[1])
    const c = verifyCases.find((x) => x.id === id)
    if (!c) return rsend(res, 404, { error: 'not found' })
    // P0：真跑（与画布同一台引擎）—— 跑完再落账回包；「根本没开跑」之外的节点错误照 200 透传
    // （routes-run.ts 同一语义：跑挂的图是合法执行结果，丢 4xx 会把诊断误读成请求格式错）。
    // 2026-10-02：编排（自动迭代/信任联动/打回/落账/经验入账）统一在 executeCaseRun，
    // 单跑路由只管广播 + 回包（§1.6：巡检走同一条编排，机器面无第二套真相）。
    void executeCaseRun(c)
      .then((run) => {
        // V-4：REPORT 下游 —— toast 推送是给人的；广播失败不拦判决（通知是增益不是账本）。
        try { getVerifyBroadcaster()?.(run) } catch { /* 无 WS 客户端/未就绪 = 无通知，不报错 */ }
        send(res, 200, run)
      })
      .catch((e) => {
        send(res, 500, { error: `用例执行失败：${e instanceof Error ? e.message : String(e)}` })
      })
    return true
  }
  // 全量回归巡检（2026-10-02 迭代批）：顺序真跑所有绑定工作流的用例，一条汇总回包。
  // 与单跑共用 executeCaseRun 编排（自动迭代/信任/打回/落账全同）—— 机器面无第二套真相。
  if (method === 'POST' && path === '/api/verify/patrol') {
    void (async () => {
      const targets = verifyCases.filter((c: any) => String(c.workflow || '').trim())
      const results: any[] = []
      for (const c of targets) {
        try {
          const run = await executeCaseRun(c)
          results.push({ case_id: c.id, case_name: c.name, run_id: run.id, verdict: run.verdict, quality_score: run.quality_score })
          try { getVerifyBroadcaster()?.(run) } catch { /* 通知是增益不是账本 */ }
        } catch (e) {
          results.push({ case_id: c.id, case_name: c.name, verdict: 'REJECT', quality_score: 0, error: `巡检执行失败：${e instanceof Error ? e.message : String(e)}` })
        }
      }
      const pass = results.filter((r) => r.verdict === 'PASS').length
      const warn = results.filter((r) => r.verdict === 'WARN').length
      const reject = results.filter((r) => r.verdict === 'REJECT').length
      const worst = reject ? 'REJECT' : warn ? 'WARN' : pass ? 'PASS' : 'WARN'
      const passRate = results.length ? Math.round((pass / results.length) * 100) : 0
      const rejectedTasks = verifyRuns
        .filter((r: any) => results.some((x) => x.run_id === r.id) && r.task_rejected)
        .map((r: any) => r.task_rejected)
      // 巡检汇总借 verify_report 通道给人 toast（caseName=汇总语，verdict=最坏判决，不另开协议）
      try {
        getVerifyBroadcaster()?.({
          id: 'patrol', case_id: 'patrol', case_name: `巡检汇总（${targets.length} 用例）`,
          verdict: worst, quality_score: passRate,
        })
      } catch { /* 无 WS 客户端 = 无通知 */ }
      send(res, 200, { ok: true, finished_ts: new Date().toISOString().slice(0, 19), total: results.length, pass, warn, reject, pass_rate: passRate, rejected_tasks: rejectedTasks, results })
    })().catch((e) => {
      send(res, 500, { error: `巡检失败：${e instanceof Error ? e.message : String(e)}` })
    })
    return true
  }
  // 任务类型裁剪表（内置 profiles，前端下拉/Agent 直读同源）
  if (method === 'GET' && path === '/api/verify/profiles') {
    return rsend(res, 200, { ok: true, profiles: BUILT_IN_PROFILES, untrimmable: ['syntax_valid', 'tool_contract', 'no_crash', 'workflow_finished'] })
  }
  if ((m = path.match(/^\/api\/verify\/cases\/([^/]+)\/runs$/))) {
    const id = decodeURIComponent(m[1])
    const list = verifyRuns
      .filter((r) => r.case_id === id)
      .map((r) => ({
        id: r.id,
        case_id: r.case_id,
        case_name: r.case_name,
        started_ts: r.started_ts,
        verdict: r.verdict,
        quality_score: r.quality_score,
      }))
    return rsend(res, 200, { runs: list })
  }
  if ((m = path.match(/^\/api\/verify\/runs\/([^/]+)$/))) {
    const id = decodeURIComponent(m[1])
    const run = verifyRuns.find((r) => r.id === id)
    if (!run) return rsend(res, 404, { error: 'not found' })
    return rsend(res, 200, run)
  }
  // 裸 id 段这条正则同样匹配字面量 `from-task`（`[^/]+` 吃得干干净净）⇒ 少了下面那个排除，
  // 「从任务书生成用例」会落进这里 → 查不到用例 → 404，且**永远不会**走到它自己那段。
  // 症状与「那个口没实现」一模一样，极易误判成部署了旧代码。
  if ((m = path.match(/^\/api\/verify\/cases\/([^/]+)$/)) && m[1] !== 'from-task') {
    const id = decodeURIComponent(m[1])
    const idx = verifyCases.findIndex((x) => x.id === id)
    const c = verifyCases[idx]
    if (!c) return rsend(res, 404, { error: 'not found' })
    if (method === 'GET') return rsend(res, 200, c)
    if (method === 'PUT') {
      // 2026-11-07 第二片：目标页面/浏览器步骤在**存储前**收口（非法就 400 点名，不留到运行期）
      const patch: any = { ...(json || {}) }
      if ('target_page' in patch) {
        const pageErr = targetPageError(patch.target_page)
        if (pageErr) return rsend(res, 400, { ok: false, error: pageErr })
        patch.target_page = normalizeTargetPage(patch.target_page) || undefined
      }
      if ('browser_steps' in patch) {
        const stepsRes = normalizeBrowserSteps(patch.browser_steps)
        if (stepsRes.error) return rsend(res, 400, { ok: false, error: stepsRes.error })
        patch.browser_steps = stepsRes.steps.length ? stepsRes.steps : undefined
      }
      // 合并后仍要求「有步骤 ⇒ 有目标页面」，避免分两次改把步骤改悬空
      const effSteps = 'browser_steps' in patch ? patch.browser_steps : c.browser_steps
      const effTarget = 'target_page' in patch ? patch.target_page : c.target_page
      if (Array.isArray(effSteps) && effSteps.length && !normalizeTargetPage(effTarget)) {
        return rsend(res, 400, { ok: false, error: '浏览器脚本步骤缺少目标页面地址 —— 步骤没有落点，不静默存成摆设' })
      }
      Object.assign(c, patch, { id: c.id, modified_ts: new Date().toISOString().slice(0, 19) })
      persistVerifyCases()
      return rsend(res, 200, c)
    }
    if (method === 'DELETE') {
      verifyCases.splice(idx, 1)
      persistVerifyCases()
      return rsend(res, 200, { ok: true })
    }
  }
  if (method === 'POST' && path === '/api/verify/cases/from-task') {
    const taskId = String(json.task_id || '').trim()
    const brief = readTaskBrief(taskId)
    if (brief.source !== 'ok') {
      return rsend(res, 400, { ok: false, error: brief.error || `读不出任务书 ${taskId}（${brief.source}）` })
    }
    const tag = 'task:' + brief.taskId
    const dup = verifyCases.find((x) => (Array.isArray(x.tags) ? x.tags : String(x.tags || '').split(/[,，]/)).includes(tag))
    if (dup) return rsend(res, 200, { ok: true, id: dup.id, task_id: brief.taskId, created: false, detail: `已存在绑定用例 ${dup.id}，未重复生成` })
    if (!brief.checks.length) {
      return rsend(res, 400, {
        ok: false,
        error: `任务书 ${brief.taskId} 的 verify 判据为空 —— 没有判据的用例跑不出真判决（引擎会回「断言定义为空」），不生成空壳`,
        checks_dropped: brief.checksDropped,
      })
    }
    // 判据直传不做翻译：`TaskCheck` 的字段名**就是** `verify.assert` 的断言规则（op/path/expected/
    // weight/flags/desc，task-store.ts:158 已把这层对齐钉死）。这里若再映射一遍，就是同一件事的
    // 第二份定义，它坏得很安静（§0 硬规则 2）。
    const nowIso = new Date().toISOString().slice(0, 19)
    const c = {
      id: 'vc-' + brief.taskId.toLowerCase().replace(/[^a-z0-9]+/g, ''),
      name: `${brief.taskId} · ${brief.title || '未命名任务'}`,
      description: `由任务书 ${brief.taskId}.md 的 verify 判据生成（${brief.checks.length} 条）`,
      task: brief.body.slice(0, 400),
      // workflow 留空 = **判据核验模式**：运行时以任务账那一行为靶子求值（见 evalTaskChecksCase），
      // 不跑图、也不假装测过图级门禁。绑定图是另一回事（`/patrol` 只挑绑了 workflow 的用例），
      // 这里编一个工作流名等于凭空认领一张不存在的图。
      workflow: '',
      inputs: undefined,
      flags_on: [],
      flags_off: [],
      assertions: brief.checks,
      rounds: 1,
      task_type: 'development',
      loop: { max_iterations: 2 },
      acceptance: { criteria: brief.checks.map((k: any) => k.desc).filter(Boolean) },
      tags: [tag],
      from_task: brief.taskId,
      created_ts: nowIso,
      modified_ts: nowIso,
    }
    verifyCases.push(c)
    persistVerifyCases()
    return rsend(res, 200, { ok: true, id: c.id, task_id: brief.taskId, created: true, checks: brief.checks.length })
  }
  if (method === 'GET' && path === '/api/verify/cases') {
    const cases = verifyCases.map((c) => {
      const runs = verifyRuns.filter((r) => r.case_id === c.id)
      const last = runs[0]
      return {
        ...c,
        last_verdict: last ? last.verdict : undefined,
        last_run_ts: last ? last.started_ts : undefined,
      }
    })
    return rsend(res, 200, { cases })
  }
  // 判据口径（机器面）：本面板真跑改的是 case 判据；画布 verify.gate 的门禁框只作用于图内证据。
  // 这两套**不是同一套规则**，这里把可用门禁清单原样交出去，避免 UI 自己抄一份再漂移。
  if (method === 'GET' && path === '/api/verify/gates') {
    return rsend(res, 200, {
      ok: true,
      gates: MEASURED_GATES,
      unmeasured: UNMEASURED_GATE_IDS,
      note: 'case 判据 = 上述实测门禁 + 用例自定义断言 + 任务类型裁剪（rounds≥2 时才有双跑确定性）；画布 verify.gate 只读图内证据，两套不互通。',
    })
  }
  // 任务描述 → 判据建议（规则提取，非语义理解；自动建议一律标 needs_confirm，不替人拍板）
  if (method === 'POST' && path === '/api/verify/suggest') {
    const body = json || {}
    const text = body.task ?? body.description ?? body.text ?? ''
    const suggestion = suggestFromDescription(text)
    return rsend(res, 200, { ok: true, ...suggestion })
  }
  if (method === 'POST' && path === '/api/verify/cases') {
    const pageErr = targetPageError(json.target_page)
    if (pageErr) return rsend(res, 400, { ok: false, error: pageErr })
    const stepsRes = normalizeBrowserSteps(json.browser_steps)
    if (stepsRes.error) return rsend(res, 400, { ok: false, error: stepsRes.error })
    if (stepsRes.steps.length && !normalizeTargetPage(json.target_page)) {
      return rsend(res, 400, { ok: false, error: '给了浏览器脚本步骤但没有目标页面地址 —— 步骤没有落点，不静默存成摆设' })
    }
    const c = {
      id: 'vc-' + Math.random().toString(36).slice(2, 8),
      name: json.name || '未命名用例',
      description: json.description || '',
      task: json.task || '',
      workflow: json.workflow || '',
      // 2026-11-07 第二片：目标页面（本应用 dev 页或外部 URL）+ 浏览器脚本步骤；
      // 浏览器执行只走主进程/后端（verify.browser），前端这里只存意图。
      target_page: normalizeTargetPage(json.target_page) || undefined,
      browser_steps: stepsRes.steps.length ? stepsRes.steps : undefined,
      inputs: (json.inputs && typeof json.inputs === 'object' && !Array.isArray(json.inputs)) ? json.inputs : undefined,
      flags_on: json.flags_on || [],
      flags_off: json.flags_off || [],
      assertions: json.assertions || [],
      // 狗粮实测 D1（2026-10-02）：POST 白名单此前丢 rounds → determinism 双轮永远测不了
      // （PUT 走 Object.assign 透传反而是通的）。clamp 1..3，双倍执行副作用见手册 §2。
      rounds: Math.max(1, Math.min(3, Number(json.rounds) || 1)),
      // 2026-10-02 迭代批：任务类型裁剪（audit/smoke/development）+ 自动迭代（1..5 轮封顶）
      task_type: String(json.task_type || '').trim() || undefined,
      loop: (json.loop && typeof json.loop === 'object' && !Array.isArray(json.loop))
        ? { max_iterations: Math.max(1, Math.min(5, Number((json.loop as any).max_iterations) || 1)) }
        : undefined,
      acceptance: json.acceptance,
      tags: json.tags || [],
      created_ts: new Date().toISOString().slice(0, 19),
      modified_ts: new Date().toISOString().slice(0, 19),
    }
    verifyCases.push(c)
    persistVerifyCases()
    return rsend(res, 200, { id: c.id, name: c.name })
  }

  return false
}
