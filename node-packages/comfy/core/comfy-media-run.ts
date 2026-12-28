/**
 * comfy-media-run.ts — 媒体工作流通用运行面（编译 → 提交真 ComfyUI → 轮询 → 取件归档）。
 * 不认识任何具体图：类型→class_type 从 node-specs/replica-defs 三张表收，缺的拿真 object_info 当裁判；
 * 参数注入走 inputs（按节点 id 或类型覆盖 widget，与 workflow_run 同口径）；产物按 history.outputs 走 /view
 * 逐件取，落用户设置的输出目录。换图/换名/新复刻包都不需要改这里。
 * 前端虚拟件（common/seed 等）不进提交图，但连下游时把自己的 widget 值摊进去（seed→noise_seed），
 * 否则提交图留悬空引用被 ComfyUI 拒。编排层依赖注入（提交/轮询/取件/睡眠/随机数），单测零真进程。
 */
// comfyui-nodes / qwen21-replica / krea2-replica 包已移除 —— 空桩
//
// ⚠️ 形状必须是**数组**（2026-11-23）：下面 comfyClassMap / comfyOutputsMap 都对这三张表做
// 展开与 `.map()`。桩成 `{}` ⇒ 展开一个对象 ⇒ 迭代报错。原文是 ComfyNodeSpec[] / ReplicaSpec[]
// （id / comfyClass / outputs 都是必填，不是可选 —— 下面 Map 键的类型也依赖这一点）。
type MediaSpecLike = { id: string; comfyClass: string; outputs: Array<{ name: string }> }
const nodeSpecs: MediaSpecLike[] = []
const krea2Specs: MediaSpecLike[] = []
const qwen21Specs: MediaSpecLike[] = []

// ── 类型 → class_type 映射（单一来源 = 三张 spec 表，勿另抄第二份）──────────────

/** id → ComfyUI class_type。spec 表是「我们的类型 id ↔ ComfyUI 名」的唯一对照面。 */
export function comfyClassMap(): Map<string, string> {
  const m = new Map<string, string>()
  for (const s of nodeSpecs) m.set(s.id, s.comfyClass)
  for (const s of krea2Specs) m.set(s.id, s.comfyClass)
  for (const s of qwen21Specs) m.set(s.id, s.comfyClass)
  return m
}

/** id → 输出端口名序列（连线序号计算用；顺序 = ComfyUI 的 output 顺序）。 */
export function comfyOutputsMap(): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const s of nodeSpecs) m.set(s.id, (s.outputs || []).map((o) => o.name))
  for (const s of krea2Specs) m.set(s.id, (s.outputs || []).map((o) => o.name))
  for (const s of qwen21Specs) m.set(s.id, (s.outputs || []).map((o) => o.name))
  return m
}

/** 前端件每轮会变的控制键（不进提交图）：KSampler 的 control_after_generate、common/seed 的 control。 */
const CONTROL_KEY_RE = /^(control_after_generate|control_before_generate|control)$/

/** object_info 的 output 字段形状 → 端口名序列。
 *  ⚠ **`output_name` 优先，`output` 只是兜底**：真 ComfyUI 的 `/object_info` 两个都给，
 *  `output` 放的是**类型**（`["IMAGE","MASK"]`），`output_name` 才是**名字**（`["images","mask"]`）。
 *  拿 output 当名字，等于用类型去比端口名 —— `images`/`width` 永远对不上、静默回 0 号口。
 *  成对形态 `[['NAME', type], …]`（旧测试 fixture 的形状）仍按第一格取。 */
function objectInfoOutputNames(oiEntry: unknown): string[] {
  const o = oiEntry as { output?: unknown[]; output_name?: unknown[] } | null
  const raw = Array.isArray(o?.output_name) && o.output_name.length
    ? o.output_name
    : Array.isArray(o?.output) ? o.output : []
  return raw.map((x) => (Array.isArray(x) ? String(x[0]) : String(x)))
}

// ── 编译：应用页文档 → ComfyUI API 图（纯函数，单测钉口径）────────────────────

/** 编译输入的页文档形状（盘上 .aziya/workflows/<page>.json 的 nodes/edges） */
export interface MediaPageDoc {
  page?: string
  name?: string
  nodes: Array<{ id: string; type: string; data?: { title?: string; widgetValues?: Record<string, unknown> } }>
  edges: Array<{ source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }>
}

export interface CompileMediaOpts {
  classMap: Map<string, string>
  outputsMap: Map<string, string[]>
  /** 真 ComfyUI 的 object_info（可选裁判：spec 表没有的类型按它对，输出序号也按它补） */
  objectInfo?: Record<string, unknown> | null
  /** 按**节点 id 或类型**覆盖 widget 值（与 workflow_run 的 inputs 同口径；类型键 = 该型每颗都吃） */
  overrides?: Record<string, Record<string, unknown>> | null
  /** seed 键的处理：数字 = 钉死（可复现）；'keep' = 图里存什么用什么；缺省 'random' = 每轮换新 */
  seed?: number | 'random' | 'keep'
}

export interface CompiledMediaPage {
  prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>
  /** 编译时如实交代的非致命事（未映射类型 / 悬空边等）——跑照跑，话要说全 */
  warnings: string[]
  /** 文本类入口（助手喂提示词的落点）：[{节点id, 我们的类型, class, 控件名}] */
  textEntries: Array<{ nodeId: string; type: string; comfyClass: string; widget: string }>
}

/** 从 widgetValues 收一个输入值袋：滤控制键与空占位（空串 = 「等连线来覆盖」的占位口径）。 */
function widgetInputsOf(widgetValues: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(widgetValues || {})) {
    if (CONTROL_KEY_RE.test(k)) continue
    if (v === '' || v == null) continue
    out[k] = v
  }
  return out
}

/** 虚拟前端件（无 class）往下游 widget 口摊值：port 名 → 去 noise_ 前缀 → 唯一非控制键。 */
function virtualSourceValue(srcWidgetValues: Record<string, unknown> | undefined, port: string): unknown {
  const wv = srcWidgetValues || {}
  const candidates = [port, port.replace(/^noise_/, '')]
  for (const key of candidates) {
    const v = wv[key]
    if (v !== undefined && v !== '' && v != null && !CONTROL_KEY_RE.test(key)) return v
  }
  const free = Object.entries(wv).filter(([k, v]) => !CONTROL_KEY_RE.test(k) && v !== '' && v != null)
  if (free.length === 1) return free[0][1]
  return undefined
}

/** seed 键名（ComfyUI 两代口径：KSampler.seed / KSamplerAdvanced.noise_seed） */
const SEED_KEY_RE = /^(noise_)?seed$/

/**
 * 会落成 Windows 文件名的控件 → 非法字符消毒表。实测案例（2026-10-26）：Krea2 页的
 * filename_prefix 被改成 `%date:yyyyMMddhhmmss%`，`:` 在 NTFS 是流分隔符 ⇒ ComfyUI 采样
 * 两分钟跑完后 SaveImage 写文件 `OSError: Errno 22`，一步必死还烧完整轮电。在这里消毒
 * （只改**本轮提交**，盘上文档一字不动），把「跑完才炸」变成「出图前拦下并说明」。
 */
const FILENAME_UNSAFE_RE = /[\\/:*?"<>|]/g
/** 只点名**真的是文件名**的控件。`path` 不在此列 —— 它是路径（`C:\…\x.mp4` 里的
 *  `\` 与 `:` 都是合法分隔符），当文件名消毒等于把合法输入改成不存在的位置，
 *  比「跑完才炸」更糟：炸了至少报错，改坏了是静默用错文件。 */
const FILENAME_KEYS = new Set(['filename_prefix', 'filename'])

function sanitizeFilenameInputs(prompt: CompiledMediaPage['prompt'], warnings: string[]): void {
  for (const entry of Object.values(prompt)) {
    for (const key of Object.keys(entry.inputs)) {
      if (!FILENAME_KEYS.has(key)) continue
      const v = entry.inputs[key]
      if (typeof v !== 'string' || !FILENAME_UNSAFE_RE.test(v)) continue
      const cleaned = v.replace(FILENAME_UNSAFE_RE, '_')
      warnings.push(`节点 ${entry.class_type} 的 ${key} 含 Windows 非法字符（已在本轮提交里替换为「_」，盘上图文档未动）：${v.slice(0, 60)}`)
      entry.inputs[key] = cleaned
    }
  }
}

/**
 * 编译一张页文档为 ComfyUI API 图。**不认识任何一张具体的图** —— 口径只有五条：
 * ① 有 class 的节点进提交图，widget 直入（滤控制键/空占位）；② 边按端口名连，序号查 spec 表
 * ∪ object_info；③ 无 class 的前端件摊值进下游 widget 口、自己不出条目；④ overrides 按
 * id/类型在基图之上覆盖（类型键 = 该型每颗都吃）；⑤ seed 键按 opts.seed 收敛。
 */
export function compileMediaPage(doc: MediaPageDoc, opts: CompileMediaOpts): CompiledMediaPage {
  const { classMap, outputsMap } = opts
  const oi = opts.objectInfo || null
  const warnings: string[] = []
  const textEntries: CompiledMediaPage['textEntries'] = []
  const nodesById = new Map(doc.nodes.map((n) => [n.id, n]))
  const classOfNode = (n: { type: string }): string | null => {
    const known = classMap.get(n.type)
    if (known) return known
    // spec 表没有的类型：拿 object_info 当裁判。`<族>/<名>` 按后缀对；整名相同也认。
    if (oi) {
      const suffix = n.type.includes('/') ? n.type.split('/').pop() || '' : n.type
      if (suffix && oi[suffix]) return suffix
    }
    return null
  }
  const outputIndexOf = (srcType: string, srcClass: string, portName: string): number => {
    // spec 表有这颗类型、但端口名不在表里（新版本改了输出名）⇒ 继续拿 object_info 对一遍；
    // 从前这里是 `else if`，spec 表一旦命中就再也不问裁判，静默连到 0 号口 = 连错输出。
    const specNames = outputsMap.get(srcType)
    if (specNames) {
      const i = specNames.indexOf(portName)
      if (i >= 0) return i
    }
    if (oi && oi[srcClass]) {
      const names = objectInfoOutputNames(oi[srcClass])
      const i = names.indexOf(portName)
      if (i >= 0) return i
    }
    return 0
  }

  // 边索引：target → 边列表（每条算好 port 名）
  const edgesByTarget = new Map<string, Array<{ port: string; source: string; sourcePort: string }>>()
  for (const e of doc.edges || []) {
    const port = String(e.targetHandle || '').split(':')[1] || ''
    const sourcePort = String(e.sourceHandle || '').split(':')[1] || ''
    // 端口名解析不出来（handle 换了形状，如 `in` / 裸名字）⇒ 这条线进不了提交图。
    // 从前是静默 `continue`：图照跑、结果少一根线，谁也不知道为什么 —— §1.6 不许这样，点名说清。
    if (!port) {
      warnings.push(`边没有目标端口名（targetHandle=${JSON.stringify(e.targetHandle ?? null)}，${e.source} → ${e.target}）：这条连线不会进提交图`)
      continue
    }
    if (!sourcePort) warnings.push(`边没有来源端口名（sourceHandle=${JSON.stringify(e.sourceHandle ?? null)}，${e.source} → ${e.target}）：按来源 0 号口连，若连错请改 handle`)
    const list = edgesByTarget.get(e.target) || []
    list.push({ port, source: e.source, sourcePort })
    edgesByTarget.set(e.target, list)
  }

  const prompt: CompiledMediaPage['prompt'] = {}
  const unmappedTypes = new Set<string>()
  for (const n of doc.nodes || []) {
    const cls = classOfNode(n)
    if (!cls) {
      // 无 class = 前端虚拟件（common/seed 等）或未收编类型：不出条目；未收编的记一声
      if (!/^(common|core|ui)\//.test(n.type)) unmappedTypes.add(n.type)
      continue
    }
    const inputs = widgetInputsOf(n.data?.widgetValues)
    for (const e of edgesByTarget.get(n.id) || []) {
      const src = nodesById.get(e.source)
      const srcClass = src ? classOfNode(src) : null
      if (src && srcClass) {
        inputs[e.port] = [e.source, outputIndexOf(src.type, srcClass, e.sourcePort)]
      } else {
        // 虚拟源：摊值（common/seed → noise_seed 的实测口径）
        const v = virtualSourceValue(src?.data?.widgetValues, e.port)
        if (v !== undefined) inputs[e.port] = v
        else warnings.push(`边悬空：${e.source} → ${n.id}.${e.port}（源节点无 class 也没有可摊的 widget 值）`)
      }
    }
    prompt[n.id] = { class_type: cls, inputs }
    // 文本入口：class 名带 TextEncode/Encode 且有 prompt/text 类 STRING 键 —— 助手喂提示词的落点
    const textKey = Object.keys(inputs).find((k) => /^(prompt|text|positive)$/i.test(k) && typeof inputs[k] === 'string')
    if (/textencode|text_encode|clipencode/i.test(cls) && textKey) {
      textEntries.push({ nodeId: n.id, type: n.type, comfyClass: cls, widget: textKey })
    }
  }
  if (unmappedTypes.size) {
    warnings.push(`未收编类型（未进提交图，装了对应节点包或升级 spec 表后即可）：${[...unmappedTypes].join('、')}`)
  }

  // ④ overrides：先按节点 id 精确匹配，再按类型匹配（该型每颗都吃）——模型传坏的形状在上层拒
  for (const [key, patch] of Object.entries(opts.overrides || {})) {
    const targets = (doc.nodes || []).filter((n) => n.id === key || n.type === key)
    if (!targets.length) {
      warnings.push(`inputs 里的「${key}」在图里没有对应的节点 id 或类型，这一组覆盖没有生效`)
      continue
    }
    for (const t of targets) {
      if (prompt[t.id]) Object.assign(prompt[t.id].inputs, patch)
    }
  }

  // ④b 文件名消毒：把「采样跑完才在 SaveImage 炸 Errno 22」变成出图前就拦下并说明
  sanitizeFilenameInputs(prompt, warnings)

  // ⑤ seed 收敛：只动「当前值是数字」的 seed/noise_seed 键（字符串 combo 等不碰）
  if (opts.seed !== 'keep') {
    const seedValue = opts.seed === undefined || opts.seed === 'random' ? Math.floor(Math.random() * 9e14) : Number(opts.seed)
    if (Number.isFinite(seedValue)) {
      for (const entry of Object.values(prompt)) {
        for (const k of Object.keys(entry.inputs)) {
          if (SEED_KEY_RE.test(k) && typeof entry.inputs[k] === 'number') entry.inputs[k] = seedValue
        }
      }
    }
  }

  return { prompt, warnings, textEntries }
}

// ── 产物收集：ComfyUI history 一条 → 产物清单（图片/视频/音频同一口径）──────────

export interface MediaArtifact {
  filename: string
  subfolder: string
  type: string
  kind: 'image' | 'video' | 'audio' | 'other'
}

/** 产物分类口径（唯一一份）：按扩展名定 kind。 */
function artifactKindOf(filename: string): MediaArtifact['kind'] {
  return /\.(mp4|m4v|webm|mov|mkv|avi)$/i.test(filename) ? 'video'
    : /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(filename) ? 'audio'
      : /\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$/i.test(filename) ? 'image' : 'other'
}

/** 带来源节点 id 的产物（T08：生图血缘要分清「哪颗节点产出哪个文件」）。 */
export interface MediaArtifactWithNode extends MediaArtifact {
  nodeId: string
}

/** history 条目的 outputs → 带节点 id 的产物清单（collectHistoryOutputs 的唯一实现）。
 *  outputs 形状：{ 节点id: { images: [{filename,subfolder,type}], gifs: …, videos: …, audio: … } }。
 *  键名不点名单（SaveImage/VHS/SaveWEBM/SaveAudio 各家不一），**所有数组里的 filename 件都收**。 */
export function collectHistoryOutputsWithNode(historyEntry: unknown): MediaArtifactWithNode[] {
  const entry = historyEntry as { outputs?: Record<string, Record<string, unknown>> } | null
  const out: MediaArtifactWithNode[] = []
  for (const [nodeId, nodeOut] of Object.entries(entry?.outputs || {})) {
    for (const arr of Object.values(nodeOut || {})) {
      if (!Array.isArray(arr)) continue
      for (const item of arr) {
        const filename = String((item as { filename?: unknown })?.filename || '').trim()
        if (!filename) continue
        out.push({
          nodeId,
          filename,
          subfolder: String((item as { subfolder?: unknown })?.subfolder || ''),
          type: String((item as { type?: unknown })?.type || 'output'),
          kind: artifactKindOf(filename),
        })
      }
    }
  }
  return out
}

export function collectHistoryOutputs(historyEntry: unknown): MediaArtifact[] {
  return collectHistoryOutputsWithNode(historyEntry).map((a) => ({
    filename: a.filename,
    subfolder: a.subfolder,
    type: a.type,
    kind: a.kind,
  }))
}

// ── 编排：列清单 / 跑一轮（deps 全注入，真实现由 server.ts 登记）───────────────

export interface MediaRunDeps {
  /** 盘上工作流文档（真相源 = .aziya/workflows/<page>.json；不存在回 null） */
  readWorkflowDoc: (page: string) => MediaPageDoc | null
  resolveUpstream: () => Promise<string>
  /** 上游是不是真 ComfyUI（复用 comfy-runtime 那把尺，避免打在 llama-server 上说成提交成功） */
  looksLikeComfy: (base: string) => Promise<boolean>
  start: () => Promise<{ ok: boolean; error?: string; message?: string }>
  forward: (base: string, req: { method: string; subPathQuery: string; headers: Record<string, string>; body?: Buffer }) => Promise<{ status: number; contentType: string; body: Buffer }>
  fetchImpl: typeof fetch
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** 输出/临时目录（用户设置的真相源；server 注入 loadComfySettings 解析结果） */
  outputDirs: () => { outputDir: string; tempDir: string }
  /** 取件归档（= videoio.collectOutputVideo：/view 字节 → 临时目录 → 输出目录，带去重） */
  collect: (opts: { outputDir: string; tempDir?: string; saveRef: { filename?: unknown; subfolder?: unknown; type?: unknown }; comfyUpstream: string; fetchImpl?: typeof fetch }) => Promise<{ ok: boolean; file?: string; error?: string; message?: string }>
  randomSeed?: () => number
  /**
   * 生图前让显存（2026-10-26 真机实测的第一处卡壳）：要拉起我们自己的 ComfyUI 而上游还不在时，
   * 先把外部 llama-server / Ollama / 我方闲挂的聊天槽卸掉 —— 24G 卡装不下「27B 聊天 + KREA2」。
   * 缺省不调（单测零依赖）；server.ts 接的是 makeRoomForOurModel（机制本体，勿另抄第二份）。
   */
  makeRoom?: () => Promise<unknown> | unknown
  /** 我们这一轮跑完 → 把先前卸掉的外部服务**拉回并等就绪**（= 她的聊天引擎就在其中，
   *  同一回合的收尾轮马上要它答话；server.ts 的实现 spawn 后轮询 /health）。 */
  restore?: () => Promise<unknown> | unknown
  /**
   * 生图完成后卸载**生图模型**（用户 2026-10-26 裁定的三步流程之 2）：ComfyUI 官方
   * `POST /free {"unload_models":true,"free_memory":true}` —— 24G 卡上 KREA2 不让位，
   * 聊天模型下一轮 self-heal 重载就过不了显存闸，对话直接断粮。缺省不调（单测零依赖）。
   */
  freeModels?: () => Promise<unknown> | unknown
}

/** 依赖缺省装配（server.ts 侧用；单测全注入不碰这些） */
function mediaFetchObjectInfo(deps: Pick<MediaRunDeps, 'forward' | 'resolveUpstream' | 'fetchImpl'>): Promise<Record<string, unknown> | null> {
  return (async () => {
    try {
      const base = await deps.resolveUpstream()
      const r = await deps.fetchImpl(`${base.replace(/\/+$/, '')}/object_info`, { signal: AbortSignal.timeout(8000) })
      if (!r.ok) return null
      return (await r.json()) as Record<string, unknown>
    } catch {
      return null // object_info 只是裁判不是门槛：拿不到就按 spec 表编译，warnings 里会有话说
    }
  })()
}

/** 列出「能跑媒体」的工作流页：映射全覆盖的排前，文本入口与产物端点名出来给助手看。 */
export function listMediaWorkflows(docs: Array<MediaPageDoc & { page: string }>): Array<Record<string, unknown>> {
  const classMap = comfyClassMap()
  const outputsMap = comfyOutputsMap()
  const out = docs.map((doc) => {
    const c = compileMediaPage(doc, { classMap, outputsMap, seed: 'keep' })
    const saveClasses = [...new Set(Object.values(c.prompt).map((e) => e.class_type))].filter((cls) => /^save|videocombine/i.test(cls))
    return {
      page: doc.page,
      name: doc.name || doc.page,
      nodeCount: doc.nodes?.length || 0,
      compiledCount: Object.keys(c.prompt).length,
      warnings: c.warnings,
      textEntries: c.textEntries,
      saveClasses,
    }
  })
  // 能出产物的排前；同内按「映射得更全」排
  out.sort((a, b) => {
    const sa = (a.saveClasses as string[]).length > 0 ? 0 : 1
    const sb = (b.saveClasses as string[]).length > 0 ? 0 : 1
    if (sa !== sb) return sa - sb
    return (b.compiledCount as number) - (a.compiledCount as number)
  })
  return out
}

export interface RunMediaArgs {
  page: string
  inputs?: Record<string, Record<string, unknown>>
  seed?: number | 'random' | 'keep'
  timeoutMs?: number
}

/** 轮询节奏与上限（工具 deadline 600s 之内必须自己收敛，宁可如实超时也不被看门狗腰斩） */
const POLL_MS = 3000
const MAX_TIMEOUT_MS = 570_000

export async function runMediaWorkflow(args: RunMediaArgs, deps: MediaRunDeps, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const page = String(args.page || '').trim()
  if (!page) throw new Error('page 不能为空（先调 media_workflows 看有哪些页）')
  const doc = deps.readWorkflowDoc(page)
  if (!doc) throw new Error(`工作流「${page}」在盘上不存在（.aziya/workflows/ 下没有这份文档；先调 media_workflows 看有哪些页）`)
  const t0 = deps.now()

  // 1) 上游：先探。无论 ComfyUI 在不在，跑图前都**无条件**让显存（用户 2026-10-26 裁定的
  //    三步流程之 1：「安排任务后，卸载当前模型以释放显存，然后加载生图模型」）——
  //    24G 卡装不下「聊天 17G + KREA2 12G+」；ComfyUI 活着时它的 LRU 只管它自己的模型，
  //    挤不掉我们的聊天槽，靠它自己让路是运气不是机制。
  const preWarnings: string[] = []
  let base = await deps.resolveUpstream()
  const comfyWasAlive = await deps.looksLikeComfy(base)
  if (deps.makeRoom) {
    try {
      const made = await deps.makeRoom()
      if (made) preWarnings.push(`让显存：${String(made)}`)
    } catch (e) {
      preWarnings.push(`让显存失败（照旧尝试）：${String((e as Error)?.message || e)}`)
    }
    await deps.sleep(2000) // 卸载落定（杀进程到显存回收有一拍）
  }
  if (!comfyWasAlive) {
    const s = await deps.start()
    if (!s.ok) throw new Error(`ComfyUI 拉起失败：${s.message || s.error || '未知原因'}`)
    base = await deps.resolveUpstream()
    if (!(await deps.looksLikeComfy(base))) throw new Error(`ComfyUI 拉起后仍探测不到可用的上游（${base}）`)
  }

  // 2) object_info 裁判（best-effort）+ 编译
  const objectInfo = await mediaFetchObjectInfo(deps)
  const compiled = compileMediaPage(doc, {
    classMap: comfyClassMap(),
    outputsMap: comfyOutputsMap(),
    objectInfo,
    overrides: args.inputs || null,
    seed: args.seed ?? 'random',
  })
  if (!Object.keys(compiled.prompt).length) {
    throw new Error(`工作流「${page}」没有任何可提交节点（全部类型未收编？warnings：${compiled.warnings.join('；') || '无'}）`)
  }

  // 3) 提交
  const sub = await deps.forward(base, {
    method: 'POST',
    subPathQuery: '/prompt',
    headers: { 'content-type': 'application/json' },
    body: Buffer.from(JSON.stringify({ prompt: compiled.prompt, client_id: 'aziya-agent-media' })),
  })
  let subBody: Record<string, unknown> = {}
  try { subBody = JSON.parse(sub.body.toString('utf8') || '{}') as Record<string, unknown> } catch { /* 非 JSON → 下面如实报 */ }
  const promptId = String(subBody.prompt_id || '')
  if (!promptId) {
    const nodeErrors = subBody.node_errors ? JSON.stringify(subBody.node_errors).slice(0, 600) : ''
    throw new Error(`提交被拒（HTTP ${sub.status}）：${String(subBody.error || '') || nodeErrors || sub.body.toString('utf8').slice(0, 300)}`)
  }

  // 4) 轮询 history 直到完成/出错/超时/中止 → 5) 取件归档。
  //    无论哪条出口，收尾都做两件事（用户 2026-10-26 裁定的三步流程之 2）：
  //    先卸生图模型（/free，把显存还给下一轮对话），再恢复外部服务。
  const timeoutMs = Math.min(Math.max(Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : MAX_TIMEOUT_MS, 5000), MAX_TIMEOUT_MS)
  const deadline = deps.now() + timeoutMs
  let entry: Record<string, unknown> | null = null
  // finally 还要往里补「生图模型已卸载」——同一引用，return 之后 push 也能被调用方读到
  const warnings = [...preWarnings, ...compiled.warnings]
  try {
    while (deps.now() < deadline) {
      if (signal?.aborted) throw new Error('已被中止（本轮未完成；promptId=' + promptId + '）')
      await deps.sleep(POLL_MS)
      try {
        const r = await deps.fetchImpl(`${base.replace(/\/+$/, '')}/history/${encodeURIComponent(promptId)}`, { signal: AbortSignal.timeout(10000) })
        if (r.ok) {
          const h = (await r.json()) as Record<string, Record<string, unknown>>
          entry = h[promptId] || null
        }
      } catch { /* 单次取史失败不算失败：下一拍再取 */ }
      if (entry) {
        const st = (entry.status || {}) as { status_str?: string; completed?: boolean; messages?: unknown[] }
        if (st.status_str === 'error') {
          const errs = (st.messages || []).filter((m) => Array.isArray(m) && m[0] === 'execution_error')
          throw new Error(`ComfyUI 执行错误（promptId=${promptId}）：${JSON.stringify(errs).slice(0, 600)}`)
        }
        if (st.completed) break
        entry = null
      }
    }
    if (!entry) throw new Error(`等待超时（${Math.round(timeoutMs / 1000)}s）未出产物 —— promptId=${promptId}，可用同参数重试或检查 ComfyUI 队列`)

    // 5) 取件归档到设置输出目录（用户裁定：设置是哪个就是哪个）
    const artifacts = collectHistoryOutputs(entry)
    if (!artifacts.length) throw new Error(`执行完成但没有产物（promptId=${promptId}）—— 图里可能没有 Save 类节点`)
    const dirs = deps.outputDirs()
    const files: Array<{ file: string; kind: string; url: string; path: string }> = []
    const archiveWarnings: string[] = []
    for (const a of artifacts) {
      const got = await deps.collect({
        outputDir: dirs.outputDir,
        tempDir: dirs.tempDir,
        saveRef: { filename: a.filename, subfolder: a.subfolder, type: a.type },
        comfyUpstream: base,
        fetchImpl: deps.fetchImpl,
      })
      if (got.ok && got.file) {
        // path 与 url 是**同一个文件**的两面：path 给「去哪核实」，url 给「聊天里怎么显示」——
        // 2026-10-26 实测：没有 path 这一格，助手会误判两者不一致，弃 url 贴本地路径，图就显示不出来
        files.push({ file: got.file, kind: a.kind, url: `/media/outputs/${encodeURIComponent(got.file)}`, path: `${dirs.outputDir.replace(/\\/g, '/')}/${got.file}` })
      } else {
        archiveWarnings.push(`${a.filename}: ${got.error || '归档失败'}${got.message ? `（${got.message}）` : ''}`)
      }
    }
    if (!files.length) throw new Error(`产物取回归档全部失败（promptId=${promptId}）：${archiveWarnings.join('；').slice(0, 500)}`)
    if (archiveWarnings.length) archiveWarnings.forEach((w) => warnings.push(`归档：${w}`))

    return {
      ok: true,
      promptId,
      files,
      elapsedMs: deps.now() - t0,
      textEntries: compiled.textEntries,
      warnings,
    }
  } finally {
    // 卸生图模型：KREA2 不让位，聊天引擎下一轮就重载不回来（24G 卡的物理事实）。
    // 卸载失败不拦结果（图已经出了），原因进 warnings 由调用方读到。
    if (deps.freeModels) {
      try {
        const freed = await deps.freeModels()
        if (freed) warnings.push(`生图模型已卸载：${String(freed)}`)
        await deps.sleep(2000) // 显存回落有一拍
      } catch (e) {
        warnings.push(`生图模型卸载失败（下一轮对话可能要等显存）：${String((e as Error)?.message || e)}`)
      }
    }
    // 恢复外部引擎并等就绪（她的聊天引擎多半就是被卸掉的那台外接引擎——收尾轮要它答话）
    try {
      const restored = await deps.restore?.()
      if (restored) warnings.push(String(restored))
    } catch (e) {
      warnings.push(`外部引擎恢复失败（收尾轮可能要重试）：${String((e as Error)?.message || e)}`)
    }
  }
}
