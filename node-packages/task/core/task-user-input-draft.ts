// ============================================================================
// user-input-draft.ts — 「用户输入」运行前表单的唯一取值处（前端）
// ============================================================================
// 问题: 影刀复刻四条流程的首节点都是 `用户输入`（on_waiting=stop），而应用壳的运行口
//   （useWorkflowRunner / common/board-run / App.runGraph）都不传 userMessage ⇒ 全链停在①。
// 口径:
//   1) 字段 schema 只读节点自身声明的 `fields`（parseFormFields，与节点包同一份纯函数，
//      不在前端再解析一遍 —— 值的形状必须与 `用户输入` 声明的字段一致）；
//   2) 值只来自用户在本表单里真填的输入；没填 / 没提交 ⇒ 返回 undefined，
//      由 `用户输入` 节点按 on_waiting=stop 显式报错等待，**不伪造默认值**；
//   3) 提交后同一份值交给三条运行口（App.runGraph / 画布 Ctrl+Enter / 板块就地运行），
//      引擎只认一个 ctx.userMessage（§1.6 同一份实现）。
// 纯前端状态（module 级、按工作流 tab 分桶），不写节点 widgetValues、不碰图。
// ============================================================================
import { reactive } from 'vue'
// user-input 包已移除 —— 表单字段解析桩
//
// ⚠️ 形状照原文（2026-11-23）：节点的 `fields` 是**一串 schema 文本**（逗号/换行分隔），
//   不是数组。原文 parseFormFields 走 `String(raw).split(/[\n,，、]+/)` 逐条解析，
//   桩成「只认数组」⇒ 节点上 `fields: "Text搜索词,Number爬取页数"` 解析出空数组
//   ⇒ 运行前表单**整条不出现**（userInputSpecs 判 !fields.length 就跳过）。
//   且原文 FormField 的 name/type 是**必填**，桩成可选 ⇒ 下游 f.name 全是
//   `string | undefined`（tsc 报 9 条错）。
type FormFieldType = 'text' | 'number' | 'checkbox'
interface FormField { name: string; type: FormFieldType }

const TYPE_WORDS: Array<[RegExp, FormFieldType]> = [
  [/^(checkbox|check box|bool|boolean|勾选|复选)/i, 'checkbox'],
  [/^(number|num|int|integer|数字|数值)/i, 'number'],
  [/^(text|string|str|文本|输入)/i, 'text'],
]

/** 一行字段声明：可写 `Text搜索词`、`text:搜索词`、`搜索词|text`；没类型前缀就是 text（名字原样留着） */
function parseOne(raw: string): FormField {
  const s = raw.trim()
  for (const [re, type] of TYPE_WORDS) {
    const m = s.match(re)
    if (!m) continue
    const rest = s.slice(m[0].length).replace(/^[\s:：\-|、,，]+/, '').trim()
    if (rest) return { name: rest, type }
  }
  const pipe = s.indexOf('|')
  if (pipe > 0) {
    const tail = s.slice(pipe + 1).trim().toLowerCase()
    const type: FormFieldType = tail.startsWith('num') ? 'number' : (tail.startsWith('che') || tail.startsWith('bool')) ? 'checkbox' : 'text'
    return { name: s.slice(0, pipe).trim(), type }
  }
  return { name: s, type: 'text' }
}

/** 字段清单：逗号或换行分隔。空 ⇒ 空数组（这颗退回它本来的单串文本行为，一字不变） */
const parseFormFields = (raw: unknown): FormField[] => {
  const s = String(raw ?? '').trim()
  if (!s) return []
  const out: FormField[] = []
  for (const piece of s.split(/[\n,，、]+/)) {
    const t = piece.trim()
    if (!t) continue
    const f = parseOne(t)
    if (f.name && !out.some((x) => x.name === f.name)) out.push(f)
  }
  return out
}
import { currentPageKey } from '../../../src/wf-workflow-storage.ts'
export interface UserInputSpec {
    nodeId: string
    fields: FormField[]
    placeholder: string
    onWaiting: string
}

export interface DraftState {
    signature: string
    /** text/number 存用户输入的原始字符串（number 在出值时转 Number）；checkbox 存布尔 */
    values: Record<string, string | boolean>
    submitted: boolean
}

const drafts = reactive<Record<string, DraftState>>({})

/** 图上的「用户输入」节点 → 运行前表单要收哪几格 */
export function userInputSpecs(nodes: unknown[]): UserInputSpec[] {
    const out: UserInputSpec[] = []
    for (const raw of nodes || []) {
        const n = raw as { id?: string, type?: string, data?: { nodeType?: string, widgetValues?: Record<string, unknown> } } | null
        if (!n) continue
        const type = String(n.type || n.data?.nodeType || '')
        if (type !== '用户输入') continue
        const wv = (n.data?.widgetValues || {}) as Record<string, unknown>
        const fields = parseFormFields(wv.fields)
        if (!fields.length) continue // 没声明 fields ⇒ 老的单串行为，不归本表单管
        out.push({
            nodeId: String(n.id || ''),
            fields,
            placeholder: String(wv.placeholder ?? ''),
            onWaiting: String(wv.on_waiting ?? 'continue'),
        })
    }
    return out
}

function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 这一格是否允许留空：节点 placeholder 里写了「<字段名>留空=<回落>」⇒ 空是**声明过的合法值**
 * （影刀 ④ 的「输出格式留空=md」）。没写这句话的文本格一律要求填写，不拿空串冒充「用户选了默认」。
 */
function textIsOptional(spec: UserInputSpec, field: FormField): boolean {
    return new RegExp(escapeRegExp(field.name) + '\\s*留空').test(spec.placeholder)
}

/** 多颗「用户输入」共用一条 userMessage 时的字段并集（引擎只认一个 ctx.userMessage） */
function unionFields(specs: UserInputSpec[]): FormField[] {
    const out: FormField[] = []
    for (const s of specs) {
        for (const f of s.fields) {
            if (!out.some((x) => x.name === f.name)) out.push(f)
        }
    }
    return out
}

function signatureOf(specs: UserInputSpec[]): string {
    return specs
        .map((s) => s.nodeId + ':' + s.fields.map((f) => f.name + '/' + f.type).join(','))
        .join('||')
}

/** 取当前工作流桶的表单草稿；字段声明一变（换图/改节点）就重建，避免旧值灌进新图 */
export function ensureDraft(specs: UserInputSpec[]): DraftState {
    const key = currentPageKey()
    const signature = signatureOf(specs)
    const old = drafts[key]
    if (old && old.signature === signature) return old
    const values: Record<string, string | boolean> = {}
    for (const f of unionFields(specs)) values[f.name] = f.type === 'checkbox' ? false : ''
    const next: DraftState = { signature, values, submitted: false }
    drafts[key] = next
    return next
}

/** 缺哪些格（按节点声明类型判：number 必须认得出数；text 除「留空=…」那格外必须非空） */
export function missingFields(specs: UserInputSpec[], values: Record<string, string | boolean>): string[] {
    const missing: string[] = []
    for (const s of specs) {
        for (const f of s.fields) {
            const v = values[f.name]
            if (f.type === 'number') {
                const raw = String(v ?? '').trim()
                if (!raw || !Number.isFinite(Number(raw))) missing.push(f.name)
                continue
            }
            if (f.type === 'text') {
                if (String(v ?? '').trim() === '' && !textIsOptional(s, f)) missing.push(f.name)
            }
        }
    }
    return [...new Set(missing)]
}

/** 提交内容 → JSON。形如 {"搜索词":"连衣裙","开启限制价格":true,"爬取页数":2,"输出格式":"md"} */
export function buildUserMessage(
    specs: UserInputSpec[],
    values: Record<string, string | boolean>,
): { json: string | null, missing: string[] } {
    const missing = missingFields(specs, values)
    if (missing.length) return { json: null, missing }
    const out: Record<string, unknown> = {}
    for (const f of unionFields(specs)) {
        const v = values[f.name]
        if (f.type === 'checkbox') out[f.name] = !!v
        else if (f.type === 'number') out[f.name] = Number(v)
        else out[f.name] = String(v ?? '')
    }
    return { json: JSON.stringify(out), missing: [] }
}

/** 点「运行」= 一次显式提交：校验通过才落 submitted（不通过就把缺格如实交给调用方报错） */
export function submitDraft(
    specs: UserInputSpec[],
    draft: DraftState,
): { json: string | null, missing: string[] } {
    const r = buildUserMessage(specs, draft.values)
    if (!r.missing.length) draft.submitted = true
    return r
}

/** 运行口读这一份：只有用户显式提交过才给值；没填/没提交 ⇒ undefined（节点自己显式报错等待） */
export function userMessageForRun(nodes: unknown[]): string | undefined {
    const specs = userInputSpecs(nodes)
    if (!specs.length) return undefined
    const draft = drafts[currentPageKey()]
    if (!draft || draft.signature !== signatureOf(specs) || !draft.submitted) return undefined
    const { json } = buildUserMessage(specs, draft.values)
    return json || undefined
}

/**
 * 宿主投递表：把本轮 userMessage 按「等价一条上游边」的形状投到「用户输入」节点的入端口 `INPUT`。
 *
 * 为什么需要（2026-11-06 端口契约 42cf2fe8）：节点只读入端口，宿主此前只给 ctx.userMessage
 * ⇒ 表单值进不了节点，链停在①。这里不改执行器口径，也不让节点回落读 ctx.userMessage
 * （那会变成两套数据口径），只让三条运行口把同一份值从端口送进去。
 *
 * 边界：没提交 / 空串 ⇒ 返回 undefined，不投任何种值；节点仍按 on_waiting 显式报「等表单」。
 */
export function inputSeedsForRun(
    nodes: unknown[],
    userMessage: string | undefined,
): Record<string, { INPUT: string }> | undefined {
    if (typeof userMessage !== 'string' || userMessage.trim() === '') return undefined
    const seeds: Record<string, { INPUT: string }> = {}
    for (const raw of nodes || []) {
        const n = raw as { id?: string, type?: string, data?: { nodeType?: string } } | null
        if (!n) continue
        const type = String(n.type || n.data?.nodeType || '')
        if (type !== '用户输入') continue
        const id = String(n.id || '')
        if (!id) continue
        seeds[id] = { INPUT: userMessage }
    }
    return Object.keys(seeds).length ? seeds : undefined
}

/**
 * 点「运行」时的统一提交口径（顶栏运行钮与运行参数条共用）：
 * 有 `用户输入` 节点就用当前表单值校验并**显式提交**；缺格 ⇒ missing 非空，调用方原地报错、不运行。
 * 没有 `用户输入` 节点 ⇒ hasSpecs=false，按原图直接跑。
 */
export function prepareRunMessage(nodes: unknown[]): { hasSpecs: boolean, json: string | null, missing: string[] } {
    const specs = userInputSpecs(nodes)
    if (!specs.length) return { hasSpecs: false, json: null, missing: [] }
    const draft = ensureDraft(specs)
    const r = submitDraft(specs, draft)
    return { hasSpecs: true, json: r.json, missing: r.missing }
}
