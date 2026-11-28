/**
 * node-packages/prompt-enhancer/enhance-core.ts — 提示词增强共享语义（纯函数）
 * ============================================================================
 * 对位 ComfyUI 原版提示词增强区（TE_prompt_text → TE_H3_Prompt_Enhancer →
 * QwenTE_ModelLoader/ImageInfer → TE_text_display）：
 *   · QwenTE 本地 GGUF VL 链被聊天侧供应商通道吸收（providers.json 含 Ollama / 云端 VL 模型，
 *     「用聊天那边 LLM 的调用方式」—— 用户裁定 2026-10-01）；
 *   · 本文件 = 人机两侧（浏览器 executor / 后端 executor.ts）共用的组装语义，§1.6 只此一份。
 *
 * 图像占位语义沿用原版：<Picture N> 按参考图连线顺序编号，写进模板文本即可被模型对应。
 * ============================================================================
 */

/** 任务类型档（原版 TE_H3_Prompt_Enhancer widget「首尾帧视频(FL2VA)」同款分档 + 自定义） */
export const ENHANCE_TASK_TYPES = [
  '参考视频(R2V)',
  '首尾帧视频(FL2VA)',
  '文生视频(T2V)',
  '自定义指令',
] as const

export type EnhanceTaskType = (typeof ENHANCE_TASK_TYPES)[number]

/** 默认任务类型（对齐原版工作流实跑值 FL2VA） */
export const ENHANCE_DEFAULT_TASK: EnhanceTaskType = '首尾帧视频(FL2VA)'

/** 组装参数（widgets + 连线输入归一后的形状，人机两侧同形） */
export interface EnhanceRequest {
  /** 模板正文（「提示词文本」节点的 text / 本节点 text 口） */
  text: string
  /** 附加描述（「提示词文本」的 extra / extra 口；空可略） */
  extra?: string
  /** 任务类型 */
  taskType: string
  /** 目标时长（秒，FL2VA/R2V 的运镜铺陈依据；0/空 = 不写进指令） */
  durationSeconds?: number
  /** 参考图 dataURL 列表（连线顺序 = <Picture N> 编号序） */
  images?: string[]
  /** 温度（缺省 0.6，对齐原版实跑值） */
  temperature?: number
  /** 最大输出 tokens（缺省 4096） */
  maxOutputTokens?: number
  /** 关闭思考（缺省 false = 允许思考） */
  disableThink?: boolean
}

/**
 * system prompt：按任务类型给「视频提示词工程师」的指令档。
 * 输出契约对齐原版 TE_text_display 实跑产物（参考图片对齐关系 + [Shot N] 结构化描述）。
 */
export function buildEnhanceSystemPrompt(req: Pick<EnhanceRequest, 'taskType' | 'durationSeconds'>): string {
  const head =
    '你是专业的视频生成提示词工程师。根据用户给出的素材与需求，产出可直接投喂视频生成模型的中文提示词。' +
    '要求：画面具体可拍（主体/构图/运镜/光线/氛围五要素齐全），不写抽象形容词堆砌，不解释你的推理过程，只输出最终提示词。'
  return head + '\n\n' + buildEnhanceModeRequirements(req)
}

/** 任务分档要求段（system prompt 与「提示词模版(本地)」共用，§1.6 只此一份） */
export function buildEnhanceModeRequirements(req: Pick<EnhanceRequest, 'taskType' | 'durationSeconds'>): string {
  const task = String(req.taskType || '').trim()
  const dur = Number(req.durationSeconds) || 0
  const durLine = dur > 0 ? `\n- 目标时长：约 ${dur} 秒（运镜与动作量按此时长铺陈，不要塞进不可能完成的运动）` : ''
  if (task === '参考视频(R2V)') {
    return (
      '本任务为「参考视频」模式：用户给出一张或多张参考图（按顺序记作 <Picture 1>、<Picture 2> …），' +
      '生成以这些参考图为视觉锚点的视频提示词。输出分两段：' +
      '\n1. 「参考图片与目标视频的对齐关系」——逐图说明它对应目标视频的哪个时间点/哪条 Shot；' +
      '\n2. 「integrated_multimodal_description」——按 [Shot 1] [Shot 2] … 分段，每段写明起始构图、' +
      '运镜方式、主体动态、光线变化与段落衔接；整段以 integrated_multimodal_description: 开头。' +
      durLine
    )
  }
  if (task === '首尾帧视频(FL2VA)') {
    return (
      '本任务为「首尾帧视频」模式：用户给出首帧（<Picture 1>）与可选尾帧（<Picture 2>），' +
      '输出一段连贯的运镜与画面演化描述：从首帧状态出发、到尾帧状态收束，写清中间的运镜路径、' +
      '主体动作与光影过渡；若只有首帧，则以首帧为起点自由延展。不要分段表头，直接输出一段完整描述。' +
      durLine
    )
  }
  if (task === '文生视频(T2V)') {
    return (
      '本任务为「文生视频」模式：无参考图，把用户的需求扩写成一段完整视频提示词' +
      '（主体/场景/运镜/光线/氛围 + 镜头语言术语），直接输出最终提示词。' +
      durLine
    )
  }
  // 自定义指令：模板正文即指令，system 只保留通用工程师角色
  return '本任务为自定义指令模式：把用户给出的指令与素材当作完整任务执行，按要求产出结果。'
}

/**
 * 提示词模版(本地)（原版 TE_H3_Prompt_Enhancer 第二出口「提示词模版(本地)」对位）：
 * 任务分档要求 + 模板正文/附加描述合成**一段可直接投喂本地 VL 模型的指令**——
 * 本地链（QwenTE 装载器 → Qwen 图像推理）的提示词来源。
 */
export function buildLocalTemplate(req: EnhanceRequest): string {
  return [buildEnhanceModeRequirements(req), buildEnhanceUserText(req)].filter(Boolean).join('\n\n')
}

/** user 文本段：模板正文 + 附加描述（占位说明随图数量自动注入） */
export function buildEnhanceUserText(req: Pick<EnhanceRequest, 'text' | 'extra' | 'images'>): string {
  const imgs = (req.images || []).filter(Boolean)
  const picHint = imgs.length
    ? `\n（随消息附带 ${imgs.length} 张参考图，按顺序即 <Picture 1> … <Picture ${imgs.length}>）`
    : ''
  const extra = String(req.extra || '').trim()
  return [String(req.text || '').trim() + picHint, extra ? `【附加要求】\n${extra}` : ''].filter(Boolean).join('\n\n')
}

/** OpenAI 风格 messages（content parts 带图）——后端 /api/agent/llm 的 messages 通道契约 */
export function buildEnhanceMessages(req: EnhanceRequest): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = []
  const text = buildEnhanceUserText(req)
  if (text) parts.push({ type: 'text', text })
  for (const url of (req.images || []).filter(Boolean)) {
    parts.push({ type: 'image_url', image_url: { url } })
  }
  return [
    { role: 'system', content: buildEnhanceSystemPrompt(req) },
    { role: 'user', content: parts.length === 1 && parts[0].type === 'text' ? text : parts },
  ]
}

/** execLlm/后端响应 → 正文（content 优先，reasoning 兜底拼尾——与 call-llm 收尾同口径） */
export function enhanceTextFromResponse(resp: { content?: unknown; reasoning_content?: unknown } | string | null | undefined): string {
  if (typeof resp === 'string') return resp.trim()
  const body = String(resp?.content || '').trim()
  if (body) return body
  return String(resp?.reasoning_content || '').trim()
}

// ═══ QwenTE 本地链（QwenTE_ModelLoader / QwenTE_ImageInfer 对位，2026-10-01 补齐）═══

/** QwenTE 图像推理的输入模式四档（原版 INPUT_TYPES 1:1） */
export const QWEN_INFER_MODES = ['图片', '逐帧', '视频', '文本'] as const

/** 原版默认系统提示词（QwenTE图像推理 INPUT_TYPES 同款） */
export const QWEN_INFER_DEFAULT_SYSTEM = '描述这张图,300字左右.'

/**
 * 系统提示词归一（原版 run() 开头同款语义）：
 * 文本模式空/默认 → 文本默认语；视频模式 → 前缀「按视频序列理解」。
 *
 * `skillRaw` = 上游「skill加载器」送来的技能规范文本（2026-10-05 复刻 ComfyUI 那套图时补的口）。
 * 语义是**拼在系统提示词最前面**而不是替换：技能规范说「按哪套规范写」，系统提示词说「输出成
 * 什么形状」，替换掉后者就等于连一口丢一档。拼装只在这一处（执行器不再自己拼第二份）。
 */
export function buildInferSystemPrompt(mode: string, systemRaw: string, skillRaw?: string): string {
  let system = String(systemRaw || '').trim()
  if (mode === '文本') {
    if (!system || system === QWEN_INFER_DEFAULT_SYSTEM) system = '描述这张图,300字左右.'
  } else if (mode === '视频' && system) {
    system = '请将输入的图片序列当做视频而不是静态帧序列, ' + system
  }
  const skill = String(skillRaw || '').trim()
  return skill ? `${skill}\n\n${system}`.trim() : system
}

/**
 * QWENLLAMA 句柄（按原版补齐加载器参数后排的形状）。
 * 原版那颗加载器把 上下文长度 / 自动卸载 这些一起交给推理节点；我们此前只传一个裸模型名，
 * 那些格子就没有去处。句柄是**字符串**（端口类型 QWENLLAMA 不变，老图不用迁），
 * 内容要么是裸模型名（旧形状），要么是这份 JSON。两种都认 —— 判据只在这一处。
 */
export interface QwenHandle {
  model: string
  /** 上下文长度 → Ollama options.num_ctx（0/缺省 = 不覆盖，让运行时按它自己那一份取） */
  numCtx: number
  /** 生成后自动卸载模型 → Ollama keep_alive（true ⇒ '0'） */
  keepAliveZero: boolean
  /** 上游技能规范（加载器那一口随句柄透传，推理侧再拼进系统提示词） */
  skill: string
  /**
   * 这一颗从哪儿来（）：`'gguf'` = 本机 `models/LLM` 里那个文件，由**我们自己拉起并持有**的
   * 运行时载（`mock/llama-runtime.ts`，端口 8190）；`'provider'`/空 = 已经在跑的模型服务。
   * 为什么必须记在句柄里：原版是进程内直接 `Llama(model=…)`（comfyUI-llama-TE/nodes.py:1085-1232），
   * 而 provider 那台**根本不认**这批文件名 —— 不记来源，图片档就只能拿一句
   * `image input is not supported - hint: provide the mmproj` 回来。
   */
  source?: 'gguf' | 'provider' | ''
  /** 视觉投影件（'无'/空 = 纯文本模型，不许假装看得见图） */
  mmproj?: string
  /** GPU 层数（原版真传给 Llama 的 n_gpu_layers，nodes.py:1181/1186） */
  gpuLayers?: number
  /** KV 缓存 K/V 类型（原版真传 type_k/type_v，nodes.py:1203-1215） */
  cacheK?: string
  cacheV?: string
  /**
   * 「启用思考」—— 原版真发：`chat_template_kwargs.enable_thinking`（nodes.py:718/734-750）。
   * ⚠ 必须能表达**三态**：`undefined` = 这一格没填（老图、别的族）⇒ 我们一个字都不加，
   * 让模型按它自己的默认走；`false` = 用户明确关了 ⇒ 必须发出去。
   * 2026-10-09 实测：参考图那两条链这颗都填 `false`，而我们没发 ⇒ 模型照旧思考，
   * 1024 个 token 全花在 reasoning 上、`content` 空，兜底就把「Thinking Process:…」当正文交回去。
   */
  think?: boolean
  /** 「Qwen3.8推理强度」：原版发 `extra_template_arguments.reasoning_effort`（nodes.py:727-728），关思考时忽略 */
  effort?: string
}

/**
 * 布尔 widget 的三形态（true / 'true' / 1 / '1'）—— 面板写进来的是字符串。
 * 收在这一处是因为装载器（call-enhance.ts，两边都安全的叶）与后端那份 executor.ts 要读
 * **同一个判据**：按 `=== true` 判死会让画布上勾了、机器面说没勾（§1.6 那个形状）。
 */
export function truthyWidget(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1'
}

export function buildQwenHandle(h: Partial<QwenHandle>): string {
  const model = String(h.model || '')
  const numCtx = Number(h.numCtx) || 0
  const keepAliveZero = h.keepAliveZero === true
  const skill = String(h.skill || '')
  const source = h.source === 'gguf' || h.source === 'provider' ? h.source : ''
  const mmproj = String(h.mmproj || '').trim()
  const gpuLayers = h.gpuLayers === undefined || !Number.isFinite(Number(h.gpuLayers)) ? undefined : Math.trunc(Number(h.gpuLayers))
  const cacheK = String(h.cacheK || '').trim()
  const cacheV = String(h.cacheV || '').trim()
  // 三态：只有 true/false 才进句柄；undefined（这一格不存在）不许被写成 false ——
  // 那会让老图与别的族凭空收到一句「关掉思考」。
  const think = h.think === true || h.think === false ? h.think : undefined
  const effort = String(h.effort || '').trim()
  // 一格扩展信息都没有 ⇒ 退回**裸模型名**（老图与手输就是这个形状，端口类型 QWENLLAMA 不变）
  if (!numCtx && !keepAliveZero && !skill && !source && !mmproj && gpuLayers === undefined && !cacheK && !cacheV && think === undefined && !effort) return model
  return JSON.stringify({ model, numCtx, keepAliveZero, skill, ...(source ? { source } : {}), ...(mmproj ? { mmproj } : {}), ...(gpuLayers !== undefined ? { gpuLayers } : {}), ...(cacheK ? { cacheK } : {}), ...(cacheV ? { cacheV } : {}), ...(think !== undefined ? { think } : {}), ...(effort ? { effort } : {}) })
}

/** 解析句柄：JSON 形状认字段，裸模型名（旧图、手输、providers 直选）原样当 model */
export function parseQwenHandle(raw: unknown): QwenHandle {
  const s = String(raw ?? '').trim()
  // 空句柄也带齐九个键：形状稳定 ⇒ 消费方（推理侧、板块、锁）不必到处 `?? ''` 猜哪版解析器
  const empty: QwenHandle = { model: '', numCtx: 0, keepAliveZero: false, skill: '', source: '', mmproj: '', cacheK: '', cacheV: '', effort: '' }
  if (!s) return empty
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s) as Record<string, unknown>
      return {
        model: String(o.model ?? ''),
        numCtx: Number(o.numCtx) || 0,
        keepAliveZero: o.keepAliveZero === true,
        skill: String(o.skill ?? ''),
        source: o.source === 'gguf' || o.source === 'provider' ? o.source : '',
        mmproj: String(o.mmproj ?? ''),
        gpuLayers: o.gpuLayers === undefined || !Number.isFinite(Number(o.gpuLayers)) ? undefined : Math.trunc(Number(o.gpuLayers)),
        cacheK: String(o.cacheK ?? ''),
        cacheV: String(o.cacheV ?? ''),
        think: o.think === true || o.think === false ? o.think : undefined,
        effort: String(o.effort ?? ''),
      }
    } catch {
      return { ...empty, model: s }
    }
  }
  return { ...empty, model: s }
}

/**
 * 这一格给的名字是不是「本机 models/LLM 里那颗文件」。判据只在这一处：
 * 装载器拿它决定句柄记哪种来源，推理侧拿它决定打哪一扇口。
 * 原版下拉里全是 `.gguf`（nodes.py:205-208 直接列目录），providers 那批名字不是 —— 分得开。
 */
export function looksLikeGgufModel(name: unknown): boolean {
  return /\.(gguf|safetensors)$/i.test(String(name ?? '').trim())
}

/**
 * 生成后控制（原版 ComfyUI 那颗 combo）：fixed 用面板那个数，其余三档本次调用改用一个新数。
 * 返回的是**本次实际送进模型的 seed** —— 面板上那个格子不回写（执行器没有写 widget 的通道，
 * 硬造一个就是假开关），所以实际用的那个数由调用方写进日志，跑完看得见。
 */
export function resolveRunSeed(control: unknown, seedWidget: unknown): number {
  const base = Math.trunc(Number(seedWidget)) || 0
  const mode = String(control || 'fixed')
  if (mode === 'randomize') return Math.floor(Math.random() * 2_147_483_647)
  if (mode === 'increment') return base + 1
  if (mode === 'decrement') return Math.max(0, base - 1)
  return base
}

/** 均匀抽帧索引（原版 np.linspace 语义：count = min(max(最多帧数,2), 总数)） */export function sampleFrameIndices(total: number, maxFrames: number): number[] {
  if (total <= 0) return []
  if (total === 1) return [0]
  const count = Math.min(Math.max(Math.trunc(maxFrames) || 2, 2), total)
  const idx: number[] = []
  for (let i = 0; i < count; i++) idx.push(Math.round((i * (total - 1)) / (count - 1)))
  return [...new Set(idx)]
}

/**
 * 图片口选择（原版 run() 四分支对位，portFiles = [主图片口, 图片2…图片8] 的文件/URL 列表）：
 *   图片 = 每口第 1 张一起发；逐帧 = 主口逐张；视频 = 主口均匀抽帧；文本 = 空。
 */
export function selectInferImages(mode: string, portFiles: string[][], maxFrames = 24): string[] {
  const lists = portFiles.map((l) => (l || []).filter(Boolean))
  const main = lists[0] || []
  if (mode === '图片') return [main[0], ...lists.slice(1).map((l) => l[0])].filter(Boolean)
  if (mode === '逐帧') return main
  if (mode === '视频') return sampleFrameIndices(main.length, maxFrames).map((i) => main[i]).filter(Boolean)
  return []
}

/**
 * QwenTE 图像推理的图片编排骨（原版 run() 四分支对位，图源 = 文件名列表）：
 *   图片 = 每个图片口取第 1 张一起发；逐帧 = 主图片口逐张（帧表头）；视频 = 主图片口均匀抽帧一次发；文本 = 无图。
 * 返回 { contents, perFrame }：contents = 文本/图片 content parts；perFrame = 逐帧模式输出段。
 */
export function buildInferImageParts(
  mode: string,
  images: string[],
  opts: { maxFrames?: number } = {},
): { contents: string[]; perFrame: boolean } {
  const list = (images || []).filter(Boolean)
  if (mode === '图片') return { contents: list, perFrame: false }
  if (mode === '逐帧') return { contents: list, perFrame: true }
  if (mode === '视频') {
    const idx = sampleFrameIndices(list.length, Number(opts.maxFrames) || 24)
    return { contents: idx.map((i) => list[i]).filter(Boolean), perFrame: false }
  }
  return { contents: [], perFrame: false } // 文本
}

/** OpenAI 风格 messages（QwenTE 图像推理通道契约，与 buildEnhanceMessages 同族） */
export function buildInferMessages(spec: {
  mode: string
  prompt: string
  system: string
  /** 上游 skill加载器 的技能规范文本（可空）；拼装语义见 buildInferSystemPrompt */
  skill?: string
  images: string[]
  maxFrames?: number
}): Array<Record<string, unknown>> {
  const mode = String(spec.mode || '图片')
  const messages: Array<Record<string, unknown>> = []
  const system = buildInferSystemPrompt(mode, spec.system, spec.skill)
  if (system) messages.push({ role: 'system', content: system })
  const promptText = String(spec.prompt || '').trim()
  const { contents, perFrame } = buildInferImageParts(mode, spec.images, { maxFrames: spec.maxFrames })
  if (mode === '文本') {
    if (!promptText) throw new Error('Qwen 图像推理：文本模式下，提示词不能为空。')
    messages.push({ role: 'user', content: promptText })
    return messages
  }
  if (mode !== '逐帧' && !contents.length) throw new Error('Qwen 图像推理：未检测到图片输入。')
  if (perFrame) {
    // 逐帧模式一次只带一张图；由执行器循环调用（原版语义），这里返回单帧模板
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: promptText },
        { type: 'image_url', image_url: { url: contents[0] || '' } },
      ],
    })
    return messages
  }
  const parts: Array<Record<string, unknown>> = [{ type: 'text', text: promptText }]
  for (const url of contents) parts.push({ type: 'image_url', image_url: { url } })
  messages.push({ role: 'user', content: parts })
  return messages
}

/** 清洗 think 块（原版 _清洗think块文本 同款：「输出think块」关闭时移除 <think>…</think>） */
export function stripThinkBlocks(text: string): string {
  const src = String(text || '')
  if (!src) return ''
  let cleaned = src
  cleaned = cleaned.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
  if (/<\/think>/i.test(cleaned)) cleaned = cleaned.replace(/^[\s\S]*?<\/think>\s*/i, '')
  return cleaned.replace(/<\/?think>/gi, '')
}
