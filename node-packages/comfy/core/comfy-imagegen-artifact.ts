/**
 * comfy-imagegen-artifact.ts — T08：Co UI 生图产物的类型化载体（imagegen.artifact）。
 *
 * 职责单一：把「一轮生图 run 的真实产出」翻成受 Schema 约束的 TypedCarrier 并挂血缘 ——
 *  · 语境（prompt/model/seed/采样参数）从编译图收（compileMediaPage 的 prompt 形状：
 *    节点 id → {class_type, inputs}；KSampler/KSamplerAdvanced 的 seed|noise_seed、steps、cfg、
 *    sampler_name、scheduler、denoise；ckpt_name；CLIPTextEncode 文本按 positive/negative 连线定极性）；
 *  · 产物引用从 history.outputs 收（collectHistoryOutputsWithNode 保留产出节点 id）或从
 *    runMediaWorkflow 的 files[] 收（file/kind/url/path 归档两面）；
 *  · 血缘首跳 = 来源适配器 comfyui-media-run + 产出节点（缺省回退采样器节点），经 recordLineage
 *    挂到不可枚举字段，不污染属性键与表格投影。
 *
 * 边界：只造载体与血缘，不提交、不轮询、不取件（那是 comfy-media-run.ts 的编排）；
 * 时间戳走注入（now），单测零真进程、零时钟依赖。
 */
import { createTypedCarrier, type TypedCarrier } from '../../../src/core-data-carrier.ts'
import { recordLineage } from '../../../src/core-data-lineage.ts'
import { imagegenArtifactSchema } from '../../../src/schema-imagegen.ts'
import { collectHistoryOutputsWithNode } from './comfy-media-run.ts'

/** 血缘首跳的来源适配器名（生图编排面：编译 → 提交 → 轮询 → 取件归档）。 */
export const COMFY_IMAGEGEN_LINEAGE_ADAPTER = 'comfyui-media-run'

/** 编译图形状 = compileMediaPage 产出的 prompt（节点 id → {class_type, inputs}）。 */
export type ImagegenCompiledGraph = Record<string, { class_type: string; inputs: Record<string, unknown> }>

export interface ImagegenSamplingParams {
  prompt?: string
  negativePrompt?: string
  model?: string
  seed?: number
  steps?: number
  cfg?: number
  samplerName?: string
  scheduler?: string
  denoise?: number
  /** 采样器节点 id（血缘回退锚点：产出节点未知时挂它）。 */
  samplerNodeId?: string
}

const SAMPLER_CLASS_RE = /sampler/i
const TEXT_CLASS_RE = /textencode|text_encode|clipencode/i
const SEED_KEY_RE = /^(noise_)?seed$/

function asFiniteNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function asNonEmptyString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined
}

/** 连线值 [节点id, 序号] → 源节点的文本控件值（拿不到就 undefined，不猜）。 */
function linkedTextOf(graph: ImagegenCompiledGraph, entry: { inputs: Record<string, unknown> } | undefined, slot: string): string | undefined {
  const link = entry?.inputs?.[slot]
  if (!Array.isArray(link) || link.length === 0) return undefined
  const src = graph[String(link[0] ?? '')]
  if (!src) return undefined
  for (const key of ['text', 'prompt', 'positive']) {
    const v = asNonEmptyString(src.inputs?.[key])
    if (v !== undefined) return v
  }
  return undefined
}

/** 从编译图收生成语境。口径：采样器认 class 含 sampler 且 seed/noise_seed 为数字的第一颗；
 *  prompt/negative 优先按采样器 positive/negative 连线解析，没有采样器时退回第一个文本件
 *  （极性不明就不猜 negative）；model = 第一个 ckpt_name。拿不到的一律留 undefined。 */
export function extractImagegenSamplingParams(compiled: ImagegenCompiledGraph): ImagegenSamplingParams {
  const out: ImagegenSamplingParams = {}
  const graph = compiled || {}
  // 1) 采样器锚点 + 采样参数
  let sampler: { nodeId: string; entry: { class_type: string; inputs: Record<string, unknown> } } | undefined
  for (const [nodeId, entry] of Object.entries(graph)) {
    if (!entry || typeof entry !== 'object') continue
    if (!SAMPLER_CLASS_RE.test(String(entry.class_type || ''))) continue
    const inputs = entry.inputs || {}
    const seedKey = Object.keys(inputs).find((k) => SEED_KEY_RE.test(k))
    const seed = seedKey ? asFiniteNumber(inputs[seedKey]) : undefined
    if (seed === undefined) continue
    sampler = { nodeId, entry }
    out.seed = seed
    const steps = asFiniteNumber(inputs.steps)
    if (steps !== undefined) out.steps = steps
    const cfg = asFiniteNumber(inputs.cfg)
    if (cfg !== undefined) out.cfg = cfg
    const denoise = asFiniteNumber(inputs.denoise)
    if (denoise !== undefined) out.denoise = denoise
    const samplerName = asNonEmptyString(inputs.sampler_name)
    if (samplerName !== undefined) out.samplerName = samplerName
    const scheduler = asNonEmptyString(inputs.scheduler)
    if (scheduler !== undefined) out.scheduler = scheduler
    break
  }
  out.samplerNodeId = sampler?.nodeId
  // 2) 正/负提示词：先按连线，退而求其次取第一个文本件
  if (sampler) {
    const pos = linkedTextOf(graph, sampler.entry, 'positive')
    if (pos !== undefined) out.prompt = pos
    const neg = linkedTextOf(graph, sampler.entry, 'negative')
    if (neg !== undefined) out.negativePrompt = neg
  }
  if (out.prompt === undefined) {
    for (const entry of Object.values(graph)) {
      if (!entry || !TEXT_CLASS_RE.test(String(entry.class_type || ''))) continue
      const v = asNonEmptyString(entry.inputs?.text ?? entry.inputs?.prompt)
      if (v !== undefined) { out.prompt = v; break }
    }
  }
  // 3) 模型：第一个 ckpt_name
  for (const entry of Object.values(graph)) {
    const v = asNonEmptyString(entry?.inputs?.ckpt_name)
    if (v !== undefined) { out.model = v; break }
  }
  return out
}

/** 一件产物（runMediaWorkflow 的 files[] 一项，或 history 三元组 + kind）。 */
export interface ImagegenArtifactFile {
  /** 文件名（归档后口径 = files[].file；history 路线 = outputs 里的 filename） */
  file: string
  /** image / video / audio / other */
  kind?: string
  /** 展示地址（/media/outputs/…） */
  url?: string
  /** 本地归档路径 */
  path?: string
  /** history.outputs 的 subfolder（无则空串口径） */
  subfolder?: string
  /** history.outputs 的 type（output/temp/…） */
  type?: string
}

export interface BuildImagegenCarrierInput {
  compiled: ImagegenCompiledGraph
  file: ImagegenArtifactFile
  /** 产出该文件的节点 id（history.outputs 的键）；缺省时血缘回退到采样器节点。 */
  nodeId?: string
  page?: string
  promptId?: string
  /** 时间戳注入点（单测钉死用；缺省 Date.now）。 */
  now?: () => number
}

/**
 * 一件产物 → 一个 imagegen.artifact 类型化载体（并挂血缘首跳）。
 * 必填缺口（prompt/model/seed/filename）由 createTypedCarrier 抛错 —— 不静默补默认值。
 */
export function buildImagegenArtifactCarrier(input: BuildImagegenCarrierInput): TypedCarrier {
  const params = extractImagegenSamplingParams(input.compiled)
  const atMs = input.now ? input.now() : Date.now()
  const createdAt = new Date(atMs).toISOString()
  const values: Record<string, unknown> = {}
  if (params.prompt !== undefined) values.prompt = params.prompt
  if (params.negativePrompt !== undefined) values.negative_prompt = params.negativePrompt
  if (params.model !== undefined) values.model = params.model
  if (params.seed !== undefined) values.seed = params.seed
  if (params.steps !== undefined) values.steps = params.steps
  if (params.cfg !== undefined) values.cfg = params.cfg
  if (params.samplerName !== undefined) values.sampler_name = params.samplerName
  if (params.scheduler !== undefined) values.scheduler = params.scheduler
  if (params.denoise !== undefined) values.denoise = params.denoise
  const filename = asNonEmptyString(input.file.file)
  if (filename !== undefined) values.filename = filename
  if (input.file.subfolder !== undefined) values.subfolder = input.file.subfolder
  if (input.file.type !== undefined) values.type = input.file.type
  const kind = asNonEmptyString(input.file.kind)
  if (kind !== undefined) values.kind = kind
  const url = asNonEmptyString(input.file.url)
  if (url !== undefined) values.url = url
  const path = asNonEmptyString(input.file.path)
  if (path !== undefined) values.path = path
  const promptId = asNonEmptyString(input.promptId)
  if (promptId !== undefined) values.prompt_id = promptId
  const page = asNonEmptyString(input.page)
  if (page !== undefined) values.page = page
  values.created_at = createdAt
  const carrier = createTypedCarrier(imagegenArtifactSchema, values)
  const node = asNonEmptyString(input.nodeId) ?? params.samplerNodeId
  return recordLineage(carrier, node === undefined
    ? { adapter: COMFY_IMAGEGEN_LINEAGE_ADAPTER, at: createdAt }
    : { adapter: COMFY_IMAGEGEN_LINEAGE_ADAPTER, node, at: createdAt })
}

export interface BuildImagegenCarriersFromHistoryInput {
  compiled: ImagegenCompiledGraph
  /** history[promptId] 条目（含 outputs；runMediaWorkflow 轮询到手的那个形状）。 */
  historyEntry: unknown
  page?: string
  promptId?: string
  now?: () => number
}

/** history 条目 → 每件产物一个载体（血缘节点 = 产出该文件的节点 id）。 */
export function buildImagegenArtifactCarriersFromHistory(input: BuildImagegenCarriersFromHistoryInput): TypedCarrier[] {
  return collectHistoryOutputsWithNode(input.historyEntry).map((a) => buildImagegenArtifactCarrier({
    compiled: input.compiled,
    file: { file: a.filename, kind: a.kind, subfolder: a.subfolder, type: a.type },
    nodeId: a.nodeId,
    page: input.page,
    promptId: input.promptId,
    now: input.now,
  }))
}