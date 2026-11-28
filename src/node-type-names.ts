/**
 * node-type-names.ts — 节点「类型 id」的命名标准与旧名迁移表（零依赖叶子，前后端共读）
 * 用户 2026-10-01 的口径：「所有节点都以英文命名；在'全部节点'处需同时显示英文名和中文名」
 * + 同日第二轮「刚刚好像添加了几个新的节点，又是以中文命名的。把这些改成英文，标头的名字写成中文」。
 *
 * 为什么要有这张表（而不是直接改完就算）：
 *   类型 id 是**跨文档的引用键** —— 它写在 `data/workflows/*.json` 的 `type` 与 `data.nodeType`
 *   里，也写在边的两端。只改注册表不改旧文档，旧图上的节点就变成「未注册类型」而**画不出来**
 *   （那类「机器不可达」的同族，只是这次是画布不可见）。所以改名必须带一条读侧映射：
 *   任何从盘上/外部读进来的图，先过 `migrateNodeType()` 再交给注册表与执行器。
 *
 * 一条事实一处定义（§0 硬规则 2）：判「什么算合法 id」的**只有**本文件的 `isAsciiTypeId`；
 * 门禁 R18、脚手架 new-node、锁 node-type-naming 三处都 import 它，不各自再写一份正则。
 */

/** 合法类型 id：ASCII，字母开头，可含 `. _ : -`，可带 `/` 家族分段
 *  （实测现仓 85 个类型名里，这一条正好收下全部 79 个 ASCII 名 —— 含 `primitives:xxx` 的冒号
 *   与 `minimax-h3/create-video` 的斜杠两种既有写法 —— 而只拒掉 6 个中文名）。
 *  中文名不是「另一种风格」，它是跨文档引用键里的雷：见文件头。 */
const TYPE_ID_RE = /^[A-Za-z][A-Za-z0-9._:-]*(\/[A-Za-z0-9._:-]+)*$/

export function isAsciiTypeId(name: unknown): boolean {
  return typeof name === 'string' && TYPE_ID_RE.test(name)
}

/** 含中日韩字符 ⇒ 这是「把中文名当 id 用了」（错误信息要能点名，不能只说「不合法」） */
export function hasCjk(name: unknown): boolean {
  return typeof name === 'string' && /[\u3400-\u9fff\u3040-\u30ff]/.test(name)
}

/**
 * 旧名 → 现名。**只增不删**：删掉一条 = 让某张还在盘上的旧图当场画不出来。
 * 每改一个存量类型名就往这里加一行，并把该包改成新 id（同一笔里做）。
 *
 * 键不再只有中文名（2026-10-03）：这张表现在也服务「**同一功能被写了几遍**」的合并案 ——
 * 用户那句「它们都是同一个节点，只是命名不一样而已…把它们合并成一个」落的就是这一格。
 * 合并与改名对读侧是同一件事（旧 id 再也不会被声明，只有这张表认得它），所以不另开第二份机制。
 * 值写成字面量而不是 import `io-specs.ts` 的那个常量：本文件是**零依赖叶子**（前后端 + Node 脚本
 * 共读），从 `lib/` 反向 import `node-packages/` 会把依赖方向倒过来；两者一致由锁
 * `load-image-merged.test.ts` 直接比对两个模块的真值来守。
 */
export const LEGACY_TYPE_NAMES: Record<string, string> = {
  '提示词文本': 'prompt-enhancer/text',
  '提示词增强': 'prompt-enhancer/enhancer',
  '文本显示': 'prompt-enhancer/text-display',
  'Qwen模型装载': 'prompt-enhancer/qwen-loader',
  'Qwen图像推理': 'prompt-enhancer/qwen-infer',
  // ── 「加载图片」五份声明合一（排查出来的那一组，用户 2026-10-03 下令合并）──
  'krea2r/LoadImage': 'comfyui-nodes/load-image',
  'qwen21r/LoadImage': 'comfyui-nodes/load-image',
  'krea2/image-load': 'comfyui-nodes/load-image',
  'qwen21/load-image': 'comfyui-nodes/load-image',
  'minimax-h3/reference-image': 'comfyui-nodes/load-image',
  // 「加载图片 / 保存图片」搬进 ComfyUI 官方镜像（2026-10-07 用户令：全部统一到一个官方节点分类里，
  // 并且这两个通用件其实就是 ComfyUI 的 LoadImage / SaveImage，按原版修正）
  'media-io/load-image': 'comfyui-nodes/load-image',
  'media-io/save-image': 'comfyui-nodes/save-image',
  // LoraLoaderModelOnly 两份合一（2026-10-07：`krea2r` 与 `qwen21r` 端口签名全等，收编进
  // `comfyui-nodes/lora-loader-model-only`；控件形态按 ComfyUI 原版取，千问那份的 INT 已纠正为 FLOAT）
  'krea2r/LoraLoaderModelOnly': 'comfyui-nodes/lora-loader-model-only',
  'qwen21r/LoraLoaderModelOnly': 'comfyui-nodes/lora-loader-model-only',
  // VAEDecode 两份合一（2026-10-07：`krea2r/` 与 `qwen21r/` 签名全等且都零控件）
  'krea2r/VAEDecode': 'comfyui-nodes/vae-decode',
  'qwen21r/VAEDecode': 'comfyui-nodes/vae-decode',
  // ── 视频工作流清理（2026-10-28 用户令「不合格的节点全部删除，跟 ComfyUI 一模一样」）──
  // 这一批是**同名同功能的 1:1 原生件接管**（简化/合并件删除，规格进 `comfyui-nodes/video-specs.ts`）。
  // 读侧要不要登记？要 —— 旧图快照、别人机器上的副本、被前端内存回写的旧页都还带着旧 id；
  // 不登记就是「画布上空白方块」（那一族）。只登「一颗换一颗」的：
  //   vae-decode / vae-decode-audio  端口逐字相同（samples+vae → IMAGE / AUDIO）
  //   create-video / save-video      控件键是旧键的超集（旧图缺的 codec 走缺省）
  //   random-noise / ksampler-select / basic-scheduler  官方件放错了包，逐字搬家
  //   math                           控件同叫 expression，**入端口 a/b/c → values.a/b/c**（见下面端口迁移表）
  // ⚠ **`minimax-h3/reference-video` 不登记**：它是「LoadVideo + GetVideoComponents 合并」的一颗，
  //   1:1 拆成两颗之后，自动迁移没有「凭空多造一颗节点」的语义 —— 硬映射成 load-video 会把它原本
  //   交给生成节点的 REF_AUDIO 一口悄悄丢掉。这类旧图要人看一次（本机那张页面已按新形状重建）。
  'minimax-h3/vae-decode': 'comfyui-nodes/vae-decode',
  'minimax-h3/vae-decode-audio': 'comfyui-nodes/vae-decode-audio',
  'minimax-h3/create-video': 'comfyui-nodes/create-video',
  'minimax-h3/save': 'comfyui-nodes/save-video',
  'minimax-h3/random-noise': 'comfyui-nodes/random-noise',
  'minimax-h3/ksampler-select': 'comfyui-nodes/ksampler-select',
  'minimax-h3/basic-scheduler': 'comfyui-nodes/basic-scheduler',
  'minimax-h3/math': 'comfyui-nodes/comfy-math-expression',
  // ImageScaleToTotalPixels 补收（2026-10-07：qwen21r 一份，图上 8 颗；krea2r 没声明过它）
  'qwen21r/ImageScaleToTotalPixels': 'comfyui-nodes/image-scale-to-total-pixels',
  // Seed (rgthree) 三合一（2026-10-03 同一轮指令：「三个种子节点都要合并成统一的一个」）
  'minimax-h3/seed': 'common/seed',
  'krea2r/Seed': 'common/seed',
  'qwen21r/Seed': 'common/seed',
  // 「储存图片」三合一（同一轮的第二条：「保存图片和视频的节点…都要合并成一个『储存图片』的节点，
  //  功能要跟空 UI 的保存图片一模一样：保存与命名 + 预览」）。
  // ⚠ 这一案还换了**端口名**（进口 image→images、出口 IMAGE→images_out），所以边的把手也要迁 ——
  //    那张表就在下面 `LEGACY_PORT_NAMES_BY_TYPE`，两条通道共读 `migrateGraphEdges`。
  'krea2r/SaveImage': 'comfyui-nodes/save-image',
  'qwen21r/SaveImage': 'comfyui-nodes/save-image',
  'qwen21/output-image': 'comfyui-nodes/save-image',
  // ── 「ComfyUI 官方节点」组三颗 loader 收编（2026-10-27 用户令）──
  // 判据不是「名字像」，是 node.json 的**真端口签名全等**（required 键集 + optional 键集 + output 序列
  // 三项全等）+ description 复核排除「同形异义」。这六份各自成对，逐字相同：
  //   UNETLoader  opt=[unet_name, weight_dtype] out=[MODEL]
  //   CLIPLoader   opt=[clip_name, device, type] out=[CLIP]
  //   VAELoader    opt=[vae_name]                out=[VAE]
  // 落点新包 `comfyui-nodes`（用户 2026-10-27：「它们都属于 ComfyUI 节点，就把它放到 ComfyUI 的组里面。
  // 后期我可能还会增加更多的 ComfyUI 节点，这样我让程序员做的时候，他应该能看到 ComfyUI 对应的节点，
  // 只要我补充我们缺的节点就可以了」）—— 一个 ComfyUI class_type 一份契约，缺哪颗补哪颗。
  //
  // ⚠ **只比端口数量会漏**：另有三组名字极像而签名不同的一律不在本表 ——
  //   `krea2r/VAEDecode`(全 optional) vs `qwen21r/VAEDecode`(全 required)、
  //   `krea2r/LoraLoaderModelOnly`(model 在 optional) vs `qwen21r/`(model 在 required)、
  //   `krea2r/TE_text_display` vs `qwen21r/TEtextdisplay`。
  //   数量一样、语义不同，合了就静默改语义（SaveImage 那次换端口名 `image`→`images` 是同款前车之鉴）。
  //   另 `minimax-h3/unet-loader` / `qwen21/unet-loader` 也不在：名字几乎一样，但那两颗是
  //   **折叠版的参数块**（前者连 input/output 都没有），与复刻的 loader 不是同一个东西。
  'krea2r/UNETLoader': 'comfyui-nodes/unet-loader',
  'qwen21r/UNETLoader': 'comfyui-nodes/unet-loader',
  'krea2r/CLIPLoader': 'comfyui-nodes/clip-loader',
  'qwen21r/CLIPLoader': 'comfyui-nodes/clip-loader',
  'krea2r/VAELoader': 'comfyui-nodes/vae-loader',
  'qwen21r/VAELoader': 'comfyui-nodes/vae-loader',
  // ── 折叠版（blueprint 家族）两颗 loader 收编：node.json 没写 ports（形状真身在 `family-defs.ts`），
  //   逐字对照四份 widgets/outputs 全等才并（unet-loader 两份 [unet_name, weight_dtype]→MODEL、vae-loader 两份 [vae_name]→VAE）。
  // ⚠ **折叠版的收编方式与复刻版不同**：折叠版 loader 是**编译链的一环** —— loaderFragmentOf()（minimax-h3/flow-run.ts）
  //   把 widgetValues 拼成片段 {unet, unet_weight_dtype}，再由主节点 build-prompt.ts 合成整图 prompt ⇒ 那些 case 与
  //   qwen21/comfy-deps.ts 的装载条目**必须保留**（改成同时认新旧 id），删的只是 family-defs.ts 里的形状声明。
  //   CLIP 那两颗**不在本表**：折叠版第三个口叫 clip_type（官方叫 type）且砍掉了 device，要加控件键搬运表才能并。

  // ── 三颗 ComfyUI 官方节点收编：两份签名全等；边界与取值域一律**逐字取自 ComfyUI 0.38.2 源码**，
  //   不照复刻源图取（那份是某张图的实际配置，或抄了折叠版没写边界的控件，照它取会带错）。
  //   PrimitiveFloat = [value]（number）→ [FLOAT]，域取复刻侧 ±9.22e18；⚠ FLOAT 无同名别名 → 归 NUMBER
  //   （comfyui-port-types.ts:99），复刻侧 outputs[0].type="NUMBER" 与折叠侧 outputs:{FLOAT:'NUMBER'} 是同一件事。
  //   EmptyLatentImage = [width, height, batch_size]（全 INT）→ [LATENT]；width/height INT(1024, min 16,
  //   max MAX_RESOLUTION=16384, step 8)、batch_size INT(1, min 1, max 4096)（nodes.py:1259-1261 与 :55）；
  //   边界齐不齐直接决定画布上是步进器还是裸输入框。
  //   ResolutionSelector = [aspect_ratio, megapixels, multiple] → [width, height]（nodes_resolution.py:40-67）：
  //   aspect_ratio 原版是 Combo（8 档枚举，复刻侧误标 textarea）、megapixels 1.0（复刻 0.5）、multiple 8（复刻 32）；原版的 preview 控件先不做。
  'krea2r/ResolutionSelector': 'comfyui-nodes/resolution-selector',
  'qwen21r/ResolutionSelector': 'comfyui-nodes/resolution-selector',
  'krea2r/EmptyLatentImage': 'comfyui-nodes/empty-latent-image',
  'qwen21r/EmptyLatentImage': 'comfyui-nodes/empty-latent-image',
  'krea2r/PrimitiveFloat': 'comfyui-nodes/primitive-float',
  'minimax-h3/float': 'comfyui-nodes/primitive-float',
  'minimax-h3/unet-loader': 'comfyui-nodes/unet-loader',
  'qwen21/unet-loader': 'comfyui-nodes/unet-loader',
  'minimax-h3/vae-loader': 'comfyui-nodes/vae-loader',
  'qwen21/vae-loader': 'comfyui-nodes/vae-loader',
  // ── MiniMax 视频流第二批收编（2026-10-26 用户令「重复的合并掉，最少的代码最多的功能」）──
  // 四份都过「真端口签名全等」判据（与上面 loader 收编同一条）：
  //   CLIPLoader   mini=[clip_name, clip_type] vs 官方=[clip_name, device, type] —— 控件键差一截
  //     ⇒ 配套 LEGACY_WIDGET_KEYS['comfyui-nodes/clip-loader']（clip_type→type）；
  //     官方 type 枚举 31 档含 minimax（nodes.py:1021），mini 页存的 'minimax' 直通。
  //   LoraLoaderModelOnly mini 出口叫 model_out，官方叫 MODEL ⇒ 配套 LEGACY_PORT_NAMES_BY_TYPE。
  //   VAEDecode      mini=[samples, vae]→IMAGE 与官方全等（krea2r/qwen21r 不并的原因是它俩互不相同，
  //     mini 版与官方版没有那组差异）。
  //   ResolutionSelector mini=[aspect_ratio, megapixels, multiple]→[width, height] 键集与官方全等
  //     （megapixels/multiple 默认值差异是实例值不是签名）。
  'minimax-h3/clip-loader': 'comfyui-nodes/clip-loader',
  'minimax-h3/lora-loader': 'comfyui-nodes/lora-loader-model-only',
  // vae-decode 在 2026-10-28 已随「删简化件」整型迁走（见上面那组注释）：编译链改由
  // `comfyui-nodes/vae-decode` 等 1:1 原生件承接，不再有「声明留着、图上另有其型」的两份语义。
  'qwen21/vae-decode': 'comfyui-nodes/vae-decode',
  'minimax-h3/resolution-select': 'comfyui-nodes/resolution-selector',
  // 模型监控里的旧 KV 占用面板与 Magpie 上下文窗口是同一概念，统一到后者。
  '上下文监控': '上下文窗口',
}

/**
 * 旧类型的 **widget 键** → 新类型那一格的键（值不动，只搬键）。
 * 为什么合并要连键一起搬：复刻那两份的控件名照抄 ComfyUI（`image`），蓝图那三份用的是
 * 我们自己的 `file` —— 并成一颗之后画布上只剩 `image`，旧图里那个 `file` 若不搬，
 * 用户看到的就是一次「图还在、值没了」的静默丢数据（§1.6：节点上看着有图而提交时是空的）。
 * 只搬「旧键存在且新键没值」的那种格，不覆盖已经写在新键上的值。
 */
export const LEGACY_WIDGET_KEYS: Record<string, Record<string, string>> = {
  'comfyui-nodes/load-image': { file: 'image' },
  'media-io/load-image': { file: 'image' },
  // MiniMax 折叠版 CLIP 那格叫 clip_type（官方叫 type）—— 收编配套搬运（2026-10-26）
  'comfyui-nodes/clip-loader': { clip_type: 'type' },
}

/** 一份值袋按这张表搬键（就地不改，返回新对象；没什么可搬时返回同一个引用） */
export function migrateWidgetKeys(
  to: string,
  wv: Record<string, unknown> | undefined | null,
): Record<string, unknown> | undefined | null {
  const map = LEGACY_WIDGET_KEYS[to]
  if (!map || !wv || typeof wv !== 'object') return wv
  let changed = false
  const next: Record<string, unknown> = { ...wv }
  for (const [from, to2] of Object.entries(map)) {
    if (!(from in next)) continue
    if (next[to2] === undefined || next[to2] === null || next[to2] === '') next[to2] = next[from]
    delete next[from]
    changed = true
  }
  return changed ? next : wv
}

/** 一个旧名的现名（不是旧名就原样返回；不认识的中文名也原样返回，由调用侧的注册表去报「未注册」） */
export function migrateNodeType(name: unknown): string {
  if (typeof name !== 'string' || !name) return typeof name === 'string' ? name : ''
  return LEGACY_TYPE_NAMES[name] ?? name
}

/**
 * 迁移一份图文档的节点数组（就地不改，返回新数组）。
 * 同时改 `type` 与 `data.nodeType` —— 只改一个就会出「画布按 type 找组件、标题按 nodeType
 * 找中文名」的两半不一致（这两处同源在 那笔里已经为把手 id 付过一次学费）。
 * 再搬一次 widget 键（`LEGACY_WIDGET_KEYS`）—— 合并案里「类型换了、格子名也换了」是同一件事
 * 的两半，只做前半会得到「节点画出来了，值在旧键里没人读」。
 * 顺带把 `data.form` 之类无关字段原样带着，不加工内容。
 */
export function migrateGraphNodes<T extends { type?: unknown; data?: Record<string, unknown> }>(
  nodes: T[],
): T[] {
  if (!Array.isArray(nodes)) return nodes
  return nodes.map((n) => {
    const t = migrateNodeType(n?.type)
    const nt = migrateNodeType((n?.data as { nodeType?: unknown } | undefined)?.nodeType)
    const dataNodeTypeChanged = nt !== (n?.data as { nodeType?: unknown } | undefined)?.nodeType
    const wv = (n?.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
    const nextWv = migrateWidgetKeys(t, wv)
    const wvChanged = nextWv !== wv
    if (t === n?.type && !dataNodeTypeChanged && !wvChanged) return n
    const data: Record<string, unknown> = { ...(n.data || {}) }
    data.nodeType = nt || t
    if (wvChanged && nextWv) data.widgetValues = nextWv
    return { ...n, type: t, data } as T
  })
}

/**
 * 合成一颗之后**端口名也换了**的那些件（新类型 → 「旧端口名 : 新端口名」）。
 * 为什么必须单独有一张表：边不是只带节点 id —— 把手 id 是 `type:<端口>:<类型>`（不含方向），
 * 端口名换了而边还指着旧名，那条边就落到一个不存在的口上：画布上看着连着，执行时那一路是空的。
 * （本文件以前在这里写着「边不需要迁移」，那在端口名不变的合并案里成立，在
 *  `qwen21/output-image` → `media-io/save-image` 这一案里就是假话 —— 它的进口从 `image`
 *  改成了 `images`、出口从 `IMAGE` 改成了 `images_out`。改注释不如改机制，于是有了下面的函数。）
 */
export const LEGACY_PORT_NAMES_BY_TYPE: Record<string, Record<string, string>> = {
  // 出端口名这一格随「按 ComfyUI 原版修正」改了：RETURN_NAMES 是 `images`，不再是 `images_out`
  // 两个旧输入名都指到新输入 `images`，两个旧出口名都指到新出口 `images`
  // （复刻族的旧出口叫 `IMAGE`，media-io 的旧出口叫 `images_out` —— 这张表按**新** type 建键，
  //  迁移时已经分不出是哪一份形状，所以两个旧名都收，一条不漏）
  'comfyui-nodes/save-image': { image: 'images', IMAGE: 'images', images_out: 'images' },
  'media-io/save-image': { image: 'images', IMAGE: 'images', images_out: 'images' },
  // MiniMax 折叠版 LoraLoaderModelOnly 出口叫 model_out（官方叫 MODEL）—— 收编配套（2026-10-26）
  'comfyui-nodes/lora-loader-model-only': { model_out: 'MODEL' },
  // 数学表达式：旧简化件三个裸字母口 a/b/c，1:1 原生件按 ComfyUI 的 autogrow 叫 values.a/b/c
  'comfyui-nodes/comfy-math-expression': { a: 'values.a', b: 'values.b', c: 'values.c' },
  // CreateVideo 的出口：旧合并件那格叫小写 `video`，1:1 原生件按 ComfyUI 的 RETURN_TYPES 叫 `VIDEO`
  // （入口两版都叫 images/audio，不动）。2026-10-28 那轮删合并件时只登记了**类型**这一半，
  // 端口这一半漏了 ⇒ 存量图上「合成视频 → 保存视频」那根边的把手指到一个不存在的出口，
  // 画布看着连着、成片一步是空的（R15 量出来的是这一条）。那颗件没有名为 `video` 的入口，映射不会误伤。
  'comfyui-nodes/create-video': { video: 'VIDEO' },
}

/** 把手 id → 端口名（`type:` 前缀 + 「按最后一个冒号切」，端口名可带点 —— 与 port-types 同一口径） */
function handlePortOf(handle: unknown): string {
  const h = String(handle ?? '')
  if (!h.startsWith('type:')) return ''
  const body = h.slice(5)
  const i = body.lastIndexOf(':')
  return i > 0 ? body.slice(0, i) : body
}
function renameHandlePort(handle: unknown, map: Record<string, string> | undefined): unknown {
  if (!map) return handle
  const h = String(handle ?? '')
  if (!h.startsWith('type:')) return handle
  const port = handlePortOf(h)
  const next = map[port]
  if (!next) return handle
  const body = h.slice(5)
  const i = body.lastIndexOf(':')
  const rest = i > 0 ? body.slice(i) : ''
  return `type:${next}${rest}`
}

export interface EdgeLikeMigrate {
  source?: unknown
  target?: unknown
  sourceHandle?: unknown
  targetHandle?: unknown
  [k: string]: unknown
}

/**
 * 按「这一端那颗节点迁移成了什么类型」改两边的把手端口名。
 * sourceHandle 只看源节点的类型、targetHandle 只看目标节点的 —— 反过来就会把上游节点
 * 自己的出口名一起改掉（那是另一颗件的端口，不归这张表管）。
 * 没东西可改时返回**同一个数组引用**（与 migrateGraphNodes 同一约定：调用方据此判断有没有动过）。
 */
/**
 * Autogrow「组口 → 逐槽口」的展开表（2026-10-28 端口面按 comfyUI 原版拆开之后补的那条通道）。
 *
 * 为什么不能只靠 `LEGACY_PORT_NAMES_BY_TYPE`：那张表是**一名换一名**，而这里是一把折叠口
 * 后面挂着 N 条边（参考图上 9 张图全连在 `ref_images` 一个口上）。换成任何一个固定槽号都会
 * 让 9 条边挤在同一颗口上 —— 画布上看着连着，编译时只剩一张（就是「参考素材丢了大半」那个形状）。
 * 所以按边序**逐个占空槽**：已被占的槽跳过，超出上限的边宁可留在原样（下一层会如实报"这一型没这个口"），
 * 也不悄悄丢掉一条边。
 */
export const EXPAND_GROUP_PORTS: Record<string, Record<string, { prefix: string; type: string; max: number }>> = {
  'minimax-h3/ref2v': {
    ref_images: { prefix: 'ref_images.ref_image_', type: 'IMAGE', max: 9 },
    ref_videos: { prefix: 'ref_videos.ref_video_', type: 'IMAGE', max: 3 },
    ref_video_audios: { prefix: 'ref_video_audios.ref_video_audio_', type: 'AUDIO', max: 3 },
    ref_audios: { prefix: 'ref_audios.ref_audio_', type: 'AUDIO', max: 3 },
    },
  'qwen21r/TextEncodeQwenImage21': {
    images: { prefix: 'images.image_', type: 'IMAGE', max: 9 },
  },
}

/** 把还写着折叠口的边摊到逐槽口上（就地不改数组结构：只有真需要展开时才造新对象） */
function expandGroupPortEdges<N extends { id?: unknown; type?: unknown }, E extends EdgeLikeMigrate>(
  nodes: N[],
  edges: E[],
): { edges: E[]; changed: boolean } {
  const rulesOf = new Map<string, Record<string, { prefix: string; type: string; max: number }>>()
  for (const n of nodes) {
    const r = EXPAND_GROUP_PORTS[migrateNodeType(n?.type)]
    if (r) rulesOf.set(String(n?.id ?? ''), r)
  }
  if (!rulesOf.size) return { edges, changed: false }
  // 先记下每一组里**已被占用**的槽号（同图里可能一半已经迁过、一半还是旧口）
  const used = new Map<string, Set<number>>()
  for (const e of edges) {
    const rules = rulesOf.get(String(e?.target ?? ''))
    if (!rules) continue
    const port = handlePortOf(String(e?.targetHandle ?? ''))
    for (const [group, rule] of Object.entries(rules)) {
      const m = new RegExp(`^${rule.prefix}(\\d+)$`).exec(port)
      if (m) {
        const key = `${e.target}|${group}`
        if (!used.has(key)) used.set(key, new Set())
        used.get(key)!.add(Number(m[1]))
      }
    }
  }
  let changed = false
  const out = edges.map((e) => {
    const rules = rulesOf.get(String(e?.target ?? ''))
    if (!rules) return e
    const h = String(e?.targetHandle ?? '')
    if (!h.startsWith('type:')) return e
    const port = handlePortOf(h)
    const rule = rules[port]
    if (!rule) return e
    const key = `${e.target}|${port}`
    let taken = used.get(key)
    if (!taken) {
      taken = new Set<number>()
      used.set(key, taken)
    }
    let slot = 0
    while (taken.has(slot) && slot < rule.max) slot++
    if (slot >= rule.max) return e // 超上限：留着原样让上层如实报错，不丢边
    taken.add(slot)
    changed = true
    return { ...e, targetHandle: `type:${rule.prefix}${slot}:${rule.type}` }
  })
  return { edges: changed ? out : edges, changed }
}

export function migrateGraphEdges<N extends { id?: unknown; type?: unknown }, E extends EdgeLikeMigrate>(
  nodes: N[] | undefined | null,
  edges: E[] | undefined | null,
): E[] | undefined | null {
  if (!Array.isArray(edges) || !edges.length || !Array.isArray(nodes)) return edges
  // 先看有没有任何一条边真的需要改，再决定要不要造新数组（绝大多数图一趟就原样交回）
  const typeOf = new Map<string, Record<string, string> | undefined>()
  for (const n of nodes) {
    const t = migrateNodeType(n?.type)
    const map = LEGACY_PORT_NAMES_BY_TYPE[t]
    typeOf.set(String(n?.id ?? ''), map && Object.keys(map).length ? map : undefined)
  }
  let changed = false
  const out = edges.map((e) => {
    const srcMap = typeOf.get(String(e?.source ?? ''))
    const dstMap = typeOf.get(String(e?.target ?? ''))
    const sh = renameHandlePort(e?.sourceHandle, srcMap)
    const th = renameHandlePort(e?.targetHandle, dstMap)
    if (sh === e?.sourceHandle && th === e?.targetHandle) return e
    changed = true
    return { ...e, sourceHandle: sh, targetHandle: th }
  })
  // 改名之后再摊开折叠口（顺序有讲究：先认「旧名换过来的槽」，再决定折叠口能占哪些空槽）
  const base = changed ? out : edges
  const expanded = expandGroupPortEdges(nodes, base as E[])
  if (!expanded.changed) return changed ? out : edges
  return expanded.edges
}
