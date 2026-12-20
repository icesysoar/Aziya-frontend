/**
 * src/node-packages/common/replica-shapes.ts — **通用件**在提交层的形状（两个复刻包共读这一份）
 * 为什么要有这张表：复刻族（krea2r / qwen21r）的口径是「class_type 与输入名逐字照抄源图」，
 * 而我们自己的节点口径是「一个功能一颗节点、放通用分类、名字用英文」（用户 2026-10-03）。
 * 两条口径会撞在同一颗上（`LoadImage`、`Seed (rgthree)`），而合并的代价既不能转嫁给用户、
 * 也不能骗过对照 —— 所以映射写在这里由**编译层**还原，复刻页提交出去的 JSON 与合并前逐字相同。
 *
 * 为什么住 `common/` 而不是各件自己的包：这张表是「一颗通用件在别人的图上长成什么」，
 * 消费方是复刻包的序列化器，不是那颗件自己。放成每个包一份，序列化器就要 import N 个包、
 * 认 N 个函数名；而合并进来的下一颗（保存图、保存视频）也要往这里加一行。
 *
 * ⚠ 本文件的判据是「**图上真有的名字**」：`upload` 那个常量不是猜的 —— 盘上现存 11 颗复刻
 *   LoadImage 的 `upload` 全是 'image'（ComfyUI 那个按钮件在没有交互时的缺省值）。
 */
import { LEGACY_TYPE_NAMES } from '../../src/node-type-names.ts'

/** 通用件的 id（图上的 `type` 与 `data.nodeType` 都写它） */
export const MEDIA_IO_LOAD_IMAGE = 'media-io/load-image'
/** 2026-10-07：LoadImage / SaveImage 搬进 comfyui-nodes（按 ComfyUI 原版修正过形状），
 *  旧的两个 media-io 常量保留 —— 提交层的复刻序列化器与 comp-media 还在按旧名取形状。 */
export const COMFYUI_LOAD_IMAGE = 'comfyui-nodes/load-image'
const COMFYUI_SAVE_IMAGE = 'comfyui-nodes/save-image'
const MEDIA_IO_SAVE_IMAGE = 'media-io/save-image'
export const COMMON_SEED = 'common/seed'

/**
 * 「ComfyUI 官方节点」组的三颗 loader（用户 2026-10-27：「它们都属于 ComfyUI 节点，
 * 就把它放到 ComfyUI 的组里面」；收编自 `krea2r/*` 与 `qwen21r/*` 各一份）。
 * 落点是新包 `comfyui-nodes`（一个 ComfyUI class_type 一份契约，缺哪颗补哪颗），
 * 而**提交形状登记在这里** —— 理由与本文件头部同：消费方是复刻包的序列化器，不是那颗件自己。
 */
const COMFYUI_UNET_LOADER = 'comfyui-nodes/unet-loader'
const COMFYUI_CLIP_LOADER = 'comfyui-nodes/clip-loader'
const COMFYUI_VAE_LOADER = 'comfyui-nodes/vae-loader'
const COMFYUI_PRIMITIVE_FLOAT = 'comfyui-nodes/primitive-float'
const COMFYUI_EMPTY_LATENT_IMAGE = 'comfyui-nodes/empty-latent-image'
const COMFYUI_RESOLUTION_SELECTOR = 'comfyui-nodes/resolution-selector'
export const COMFYUI_TE_TEXT_DISPLAY = 'comfyui-nodes/te-text-display'
const COMFYUI_LORA_LOADER_MODEL_ONLY = 'comfyui-nodes/lora-loader-model-only'
const COMFYUI_VAE_DECODE = 'comfyui-nodes/vae-decode'
const COMFYUI_IMAGE_SCALE = 'comfyui-nodes/image-scale-to-total-pixels'

/**
 * 提交形状：ComfyUI 的 class_type + 输入名映射（我们的控件名 → 它的输入名）。
 * `constants` 那格由复刻序列化器在两个循环之后补写（`inputs[k] === undefined` 才写），
 * 刻意不做成画布控件 —— 画布上多一个没人填的框，就是用户说的「参数栏里那些没用的格子」。
 */
export interface GenericReplicaShape {
  id: string
  comfyClass: string
  title: string
  seen: number
  dataInputs: Array<{ name: string; type: string }>
  /** kind 用**联合字面量**而不是 string：两个复刻包各自那张规格表的 widgetPorts.kind 就是这六个档
   *  的联合，写成 string 就塞不进它们的表（fallback 出来的对象要能原样当成本包的一条规格用）。 */
  widgetPorts: Array<{ name: string; type: string | null; kind: 'combo' | 'toggle' | 'slider' | 'number' | 'text' | 'textarea'; def?: unknown; opts?: string[]; min?: number; max?: number; step?: number }>
  outputs: Array<{ name: string; type: string }>
  defaults: unknown[]
  constants: Record<string, string>
}

const LOAD_IMAGE: GenericReplicaShape = {
  id: MEDIA_IO_LOAD_IMAGE,
  comfyClass: 'LoadImage',
  title: 'LoadImage',
  seen: 1,
  dataInputs: [],
  widgetPorts: [{ name: 'image', type: 'STRING', kind: 'text' }],
  outputs: [{ name: 'IMAGE', type: 'IMAGE' }, { name: 'MASK', type: 'MASK' }],
  defaults: [''],
  constants: { upload: 'image' },
}

/**
 * 种子件：`control` 是**我们前端的档位**（rgthree 的那三个按钮在原版是前端动作件，
 * 对方后端只认 `seed` 一个口），所以序列化器认 `comfyClass === 'Seed (rgthree)'` 这一支：
 * 取执行器登记的那一个值（randomize 档二次求值会出两个不同的随机数），并把 control 剥掉。
 */
const SEED: GenericReplicaShape = {
  id: COMMON_SEED,
  comfyClass: 'Seed (rgthree)',
  title: 'Seed (rgthree)',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'seed', type: 'INT', kind: 'number', def: 0, min: 0, max: 1125899906842624 },
    { name: 'control', type: 'STRING', kind: 'combo', def: 'randomize', opts: ['randomize', 'increment', 'decrement', 'fixed'] },
  ],
  outputs: [{ name: 'SEED', type: 'INT' }],
  defaults: [0, 'randomize'],
  constants: {},
}

/**
 * 储存图片（= ComfyUI 的 SaveImage）。两条口径同时成立才有这一格：
 *  · 复刻页要逐字照抄源图 ⇒ 提交出去的还是 `{class_type:'SaveImage', inputs:{images:[id,0], filename_prefix:'…'}}`，
 *    所以我们的**进口就叫 `images`**（不是 `image`）—— 这个名字是从源图上读来的，不是我起的；
 *  · 而**出口不能也叫 `images`**：本仓的把手 id 是 `type:名:类型`、里面不带方向，
 *    进出口同名就是同一根把手（那颗文本显示就是这么坏的，见 ）⇒ 沿用复刻族已有的
 *    `images_out`（两份源图规格里它的类型就是 IMAGE）。
 * `filename_prefix` 里的 `%date:…%` 由**我们**展开之后再交出去（唯一实现
 * `common/comfy-filename.expandDateTemplate`）：那件令牌是 ComfyUI **前端**在提交时展开的，
 * 我们直提 `/prompt` 绕过前端 ⇒ 后端会收到字面 `%date:...%`，而 Windows 文件名不许有 `:`，
 * 表现是产物名里留着一串字面 `%date:…%`（本机 0.38.2 复测：未报我此前记的 `[Errno 22]` —— 那句是错的因果，展开逻辑仍然要留）。
 * 展开只长在那一包里是错的：qwen21 复刻页此前不展开 ⇒ 同一格写法两页结果不同（本轮一起收）。
 */
const SAVE_IMAGE: GenericReplicaShape = {
  id: MEDIA_IO_SAVE_IMAGE,
  comfyClass: 'SaveImage',
  title: 'SaveImage',
  seen: 2,
  dataInputs: [{ name: 'images', type: 'IMAGE' }],
  widgetPorts: [{ name: 'filename_prefix', type: 'STRING', kind: 'text' }],
  outputs: [{ name: 'images_out', type: 'IMAGE' }],
  defaults: [''],
  constants: {},
}

/**
 * ComfyUI 官方节点组的三颗 loader（收编自 `krea2r/*` 与 `qwen21r/*` 各一份，端口签名逐字全等）。
 * 收编的依据与过程写在新包 `comfyui-nodes/node-specs.ts` 的文件头；这里只管**提交形状**。
 *
 * 为什么它们能进这张表而对照不丢：两个复刻包的序列化器都走
 * `specOf(type) = replicaSpecs.find(...) ?? genericReplicaShape(type)` ——
 * 复刻包自己那张表（生成器产物、只留「只在那张源图里出现」的型）里已经没有这三型了，
 * 兜底在这里命中 ⇒ 提交出去的 `class_type` 仍是 `UNETLoader` / `CLIPLoader` / `VAELoader`，
 * 输入名逐字照抄源图，**与收编前完全相同**。
 *
 * `widgetPorts.kind` 用联合字面字面量（同上面三颗的理由）：复刻序列化器要把它当自己表里的一条规格用。
 * `constants` 空：这三颗没有「必须补写」的口（LoadImage 那个 `upload` 才有）。
 */
const UNET_LOADER: GenericReplicaShape = {
  id: COMFYUI_UNET_LOADER,
  comfyClass: 'UNETLoader',
  title: 'UNETLoader',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'unet_name', type: 'STRING', kind: 'combo', opts: ['Krea2-MuseByStable_v30Turbo_fp8.safetensors', 'Krea2-红redcraft2KREA2RedMix_2Krea2Edition_fp8.safetensors', 'Krea2-黑darkBeastKrea2_darkBeastKREA2_fp8.safetensors', 'MelBandRoformer_fp32.safetensors', 'Qwen\\qwen_image_2.1_bf16.safetensors', 'Qwen\\qwen_image_2.1_int8_convrot.safetensors', 'krea2_turbo_fp8_scaled.safetensors', 'krea2_turbo_int8_convrot.safetensors', 'majicmixRealistic_v7.safetensors', 'minimax_h3_fl2va_int8_convrot.safetensors', 'minimax_h3_fl2va_pruned_int8_convrot.safetensors', 'minimax_h3_ref2va_pruned_int8_convrot.safetensors', 'Qwen\\qwen_image_2.1_int8_convrot.safetensors'] },
    { name: 'weight_dtype', type: 'STRING', kind: 'combo', opts: ['default', 'fp8_e4m3fn', 'fp8_e4m3fn_fast', 'fp8_e5m2'] },
  ],
  outputs: [{ name: 'MODEL', type: 'MODEL' }],
  defaults: ['Qwen\\qwen_image_2.1_int8_convrot.safetensors', 'default'],
  constants: {},
}

const CLIP_LOADER: GenericReplicaShape = {
  id: COMFYUI_CLIP_LOADER,
  comfyClass: 'CLIPLoader',
  title: 'CLIPLoader',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'clip_name', type: 'STRING', kind: 'combo', opts: ['clip_g.safetensors', 'clip_l.safetensors', 'gemma_3_12B_it_fp4_mixed.safetensors', 'gemma_3_12B_it_fp8_e3mfn.safetensors', 'ltx-2.3_text_projection_bf16.safetensors', 'qwen3vl_32b_h3_generation_tail_50_63_int8_convrot.safetensors', 'qwen3vl_32b_h3_ultra_uncensored_heretic_int8_convrot.safetensors', 'qwen3vl_32b_heretic_minimax_h3_nvfp4.safetensors', 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors', 'qwen3vl_4b_fp8_scaled.safetensors', 'qwen3vl_8b_int8_convrot.safetensors', 't5xxl_fp16.safetensors', 't5xxl_fp8_e4m3fn.safetensors'] },
    { name: 'type', type: 'STRING', kind: 'combo', opts: ['stable_diffusion', 'stable_cascade', 'sd3', 'stable_audio', 'mochi', 'ltxv', 'pixart', 'cosmos', 'lumina2', 'wan', 'hidream', 'chroma', 'ace', 'omnigen2', 'qwen_image', 'hunyuan_image', 'flux2', 'ovis', 'longcat_image', 'cogvideox', 'lens', 'pixeldit', 'ideogram4', 'boogu', 'krea2', 'joyimage', 'mage', 'minimax', 'yue2', 'flux3', 'moss_image'] },
    { name: 'device', type: 'STRING', kind: 'combo', opts: ['default', 'cpu'] },
  ],
  outputs: [{ name: 'CLIP', type: 'CLIP' }],
  defaults: ['qwen3vl_8b_int8_convrot.safetensors', 'qwen_image', 'default'],
  constants: {},
}

const VAE_LOADER: GenericReplicaShape = {
  id: COMFYUI_VAE_LOADER,
  comfyClass: 'VAELoader',
  title: 'VAELoader',
  seen: 1,
  dataInputs: [],
  widgetPorts: [{ name: 'vae_name', type: 'STRING', kind: 'combo', opts: ['LTX23_audio_vae_bf16.safetensors', 'LTX23_video_vae_bf16.safetensors', 'minimax_h3_audio_vae_fp32.safetensors', 'minimax_h3_video_vae_fp16.safetensors', 'taeltx2_3.safetensors', 'pixel_space', 'qwen_image_vae.safetensors', 'qwen_image_2.1_vae_bf16.safetensors'] }],
  outputs: [{ name: 'VAE', type: 'VAE' }],
  defaults: ['qwen_image_vae.safetensors'],
  constants: {},
}

/**
 * 浮点常量（= ComfyUI 的 PrimitiveFloat）。收编自 `krea2r/PrimitiveFloat` 与 `minimax-h3/float`。
 * 出口端口类型是 `NUMBER`（FLOAT 无同名别名 → 归 NUMBER，见 `comfyui-port-types.ts:99`），
 * 但 `outputs[].name` 照 ComfyUI 逐字写 `FLOAT` —— 序列化器按名字拼 `inputs`/`outputs`，
 * 这里写 NUMBER 会让提交出去的那一口对不上源图。
 */
const PRIMITIVE_FLOAT: GenericReplicaShape = {
  id: COMFYUI_PRIMITIVE_FLOAT,
  comfyClass: 'PrimitiveFloat',
  title: 'PrimitiveFloat',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'value', type: 'NUMBER', kind: 'number', def: 2, min: -9223372036854775807, max: 9223372036854775807, step: 0.1 },
  ],
  outputs: [{ name: 'FLOAT', type: 'NUMBER' }],
  defaults: [2],
  constants: {},
}

/**
 * 空潜空间（= ComfyUI 的 EmptyLatentImage）。收编自 `krea2r/` 与 `qwen21r/` 两份。
 * 三格边界与步长逐字照 ComfyUI 0.38.2 `nodes.py:1259-1261`（`MAX_RESOLUTION` = 16384，nodes.py:55）。
 */
const EMPTY_LATENT_IMAGE: GenericReplicaShape = {
  id: COMFYUI_EMPTY_LATENT_IMAGE,
  comfyClass: 'EmptyLatentImage',
  title: 'EmptyLatentImage',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'width', type: 'INT', kind: 'number', def: 1024, min: 16, max: 16384, step: 8 },
    { name: 'height', type: 'INT', kind: 'number', def: 1024, min: 16, max: 16384, step: 8 },
    { name: 'batch_size', type: 'INT', kind: 'number', def: 1, min: 1, max: 4096, step: 1 },
  ],
  outputs: [{ name: 'LATENT', type: 'LATENT' }],
  defaults: [1024, 1024, 1],
  constants: {},
}

/**
 * 分辨率选择器（= ComfyUI 的 ResolutionSelector）。收编自 `krea2r/` 与 `qwen21r/` 两份。
 * 三格逐字照 ComfyUI 0.38.2 `comfy_extras/nodes_resolution.py:40-67`
 * （`aspect_ratio` 8 档 Combo / `megapixels` 1.0, 0.1~16, step 0.1 / `multiple` 8, 8~128, step 4）。
 * 两个出口 width / height（io.Int.Output ⇒ 本仓 INT）。
 */
const RESOLUTION_SELECTOR: GenericReplicaShape = {
  id: COMFYUI_RESOLUTION_SELECTOR,
  comfyClass: 'ResolutionSelector',
  title: 'ResolutionSelector',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'aspect_ratio', type: 'STRING', kind: 'combo', def: '1:1 (Square)', opts: ['1:1 (Square)', '2:3 (Portrait Photo)', '3:2 (Photo)', '3:4 (Portrait Standard)', '4:3 (Standard)', '9:16 (Portrait Widescreen)', '16:9 (Widescreen)', '21:9 (Ultrawide)'] },
    { name: 'megapixels', type: 'FLOAT', kind: 'number', def: 1.0, min: 0.1, max: 16.0, step: 0.1 },
    { name: 'multiple', type: 'INT', kind: 'number', def: 8, min: 8, max: 128, step: 4 },
  ],
  outputs: [
    { name: 'width', type: 'INT' },
    { name: 'height', type: 'INT' },
  ],
  defaults: ['1:1 (Square)', 1.0, 8],
  constants: {},
}

/**
 * LoRA 装载（仅模型）（= ComfyUI 的 LoraLoaderModelOnly）。收编自 `krea2r/` 与 `qwen21r/` 两份。
 * 两格逐字照 ComfyUI 0.38.2 `nodes.py:760-773`：`lora_name` 文件型（选项运行时读本机 loras 目录）
 * / `strength_model` FLOAT 1.0，-100~100，step 0.01。⚠ 千问那份把 strength_model 记成 INT —— 不取。
 */
const LORA_LOADER_MODEL_ONLY: GenericReplicaShape = {
  id: COMFYUI_LORA_LOADER_MODEL_ONLY,
  comfyClass: 'LoraLoaderModelOnly',
  title: 'LoraLoaderModelOnly',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'lora_name', type: 'STRING', kind: 'combo', opts: ['Krea2-N\\Krea2-KREA2turboNSW.safetensors', 'Krea2-N\\Krea2-MysticXXX_v2.safetensors', 'Krea2-N\\Krea2-MysticXXX_v2_轻量.safetensors', 'Krea2-N\\Krea2-NSW+.safetensors', 'Krea2-N\\Krea2-nud3.safetensors', 'Krea2-N\\Krea2-realism-V2.safetensors', 'Krea2-N\\Krea2-realism_engine_v2.safetensors', 'Krea2-N\\Krea2-realism_engine_v2_轻量.safetensors', 'Krea2-N\\Krea2-snofs_v1.safetensors', 'Krea2-N\\Krea2-snofs_v1_轻量.safetensors', 'Krea2-功能\\Krea2-亚洲Turbo_asianMix_v0.7_Lora.safetensors', 'Krea2-功能\\Krea2-亚洲asianMix_v1-bf16.safetensors', 'Krea2-功能\\Krea2-四视图QuadView_krea2_v1.safetensors', 'Krea2-功能\\Krea2-滑块-年龄age_krea2_loraholic.safetensors', 'Krea2-功能\\Krea2-编辑identity_edit_v1_2.safetensors', 'Krea2-功能\\krea2_bfs_v1.1.safetensors', 'Krea2_Anything2RealCharacters-V3.safetensors', 'LTX-2.3\\LTX-2.3-22b-AV-LoRA-talking-head-v1.safetensors', 'LTX-2.3\\Ltx2.3-Licon-VBVR-I2V-390K-R32.safetensors', 'LTX-2.3\\ltx-2.3-22b-distilled-lora-384-1.1.safetensors', 'LTX-2.3\\ltx-2.3-22b-ic-lora-union-control-ref0.5.safetensors', 'LTX-2.3\\ltx2.3-ic-subtitles-remove-general.safetensors', 'LTX-2.3\\ltx2.3-ic-video-upscale-general.safetensors', 'LTX-2.3\\ltx2.3-ic-watermark-remove-general.safetensors', 'LTX-2.3\\ltx2.3-transition.safetensors', 'LTX-2.3\\ltx2.3-video-restoration-general.safetensors', 'LTX-2.3\\ltx23_edit_anything_global_rank128_v1_6000steps_prodigy.safetensors', 'LTX-2.3\\ltx23_edit_anything_global_rank128_v1_9000steps_adamw.safetensors', 'LTX-2.3\\ltx23_inpaint_masked_r2v_rank32_v1_3000steps.safetensors', 'LTX-2.3\\ltx23_inpaint_masked_t2v_rank128_v1_10000steps.safetensors', 'Qwen\\Qwen-Image-2.1-viggle-turbo-4step-lora-r64.safetensors', 'krea2-Cc-MJ-风格滤镜.safetensors', 'krea2-Cc-天魔-身材.safetensors', 'krea2-Cc风情万种-人像.safetensors', 'krea2-Cc风情万种-风格.safetensors', 'krea2-anythng_step_007000.safetensors', 'krea2_style_reference.safetensors', 'krea2_turbo_4step_rank_64_lora_latest_comfyui.safetensors', 'minimax_h3_fl2v_lightx2v_turbo_4step_v0.1_comfy.safetensors', 'minimax_h3_turbo_4步加速ema_comfyui.safetensors'] },
    { name: 'strength_model', type: 'FLOAT', kind: 'number', def: 1.0, min: -100, max: 100, step: 0.01 },
  ],
  outputs: [{ name: 'MODEL', type: 'MODEL' }],
  defaults: ['krea2-Cc风情万种-人像.safetensors', 1.0],
  constants: {},
}

/**
 * VAE 解码（= ComfyUI 的 VAEDecode）。收编自 `krea2r/` 与 `qwen21r/` 两份（签名全等、零控件）。
 * 两格逐字照 ComfyUI 0.38.2 `nodes.py:320-331`：samples(LATENT) + vae(VAE) ⇒ IMAGE，两个都是连线口。
 */
const VAE_DECODE: GenericReplicaShape = {
  id: COMFYUI_VAE_DECODE,
  comfyClass: 'VAEDecode',
  title: 'VAEDecode',
  seen: 1,
  dataInputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }],
  widgetPorts: [],
  outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
  defaults: [],
  constants: {},
}

/**
 * 按总像素缩放图像（= ComfyUI 的 ImageScaleToTotalPixels）。补收自 `qwen21r/` 一份（图上 8 颗）。
 * 三格逐字照 ComfyUI 0.38.2 `comfy_extras/nodes_post_processing.py:227-252`：
 * upscale_method 5 档枚举 · megapixels FLOAT 1.0（0.01~16, step 0.01）· resolution_steps INT 1（1~256）。
 */
const IMAGE_SCALE: GenericReplicaShape = {
  id: COMFYUI_IMAGE_SCALE,
  comfyClass: 'ImageScaleToTotalPixels',
  title: 'ImageScaleToTotalPixels',
  seen: 8,
  dataInputs: [{ name: 'image', type: 'IMAGE' }],
  widgetPorts: [
    { name: 'upscale_method', type: 'STRING', kind: 'combo', opts: ['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos'] },
    { name: 'megapixels', type: 'FLOAT', kind: 'number', def: 1.0, min: 0.01, max: 16.0, step: 0.01 },
    { name: 'resolution_steps', type: 'INT', kind: 'number', def: 1, min: 1, max: 256, step: 1 },
  ],
  outputs: [{ name: 'IMAGE', type: 'IMAGE' }],
  defaults: ['nearest-exact', 1.0, 1],
  constants: {},
}

const LOAD_IMAGE_SHAPE: GenericReplicaShape = {
  id: COMFYUI_LOAD_IMAGE,
  comfyClass: 'LoadImage',
  title: 'LoadImage',
  seen: 1,
  dataInputs: [],
  // 选项与手写源同源（② 会逐项比）；`upload` 不占契约格，但提交时那一格的值就是 image
  //⇒ 走 `constants`（与 media-io 那份旧形状一致，ComfyUI 原版也只有这两个输入）
  widgetPorts: [{ name: 'image', type: 'STRING', kind: 'combo', opts: ['3123.png', '333.png', '7a458a30052ddb0dc12a17c26a2050cc.jpg', '测试首帧.png', '探针图.png', 'Aziya_0.png', 'Aziya_00.png', 'Aziya_A4.png', 'EO9A0450.jpg', 'example.png', 'ScreenShot_2026-02-11_130300_475.png', 'ScreenShot_2026-08-11_000921_131.png'] }],
  outputs: [{ name: 'IMAGE', type: 'IMAGE' }, { name: 'MASK', type: 'MASK' }],
  // 缺省空串（与 comfyui-nodes 的 spec / node.json 三处同源同值）：摆上画布没选图时，
  // 交出去的不该是"当时扫目录排在第一的那张真图"。判据锁 load-image-merged ③ 与镜像锁 ②。
  defaults: [''],
  constants: { upload: 'image' },
}

const SAVE_IMAGE_SHAPE: GenericReplicaShape = {
  id: COMFYUI_SAVE_IMAGE,
  comfyClass: 'SaveImage',
  title: 'SaveImage',
  seen: 1,
  dataInputs: [{ name: 'images', type: 'IMAGE' }],
  widgetPorts: [{ name: 'filename_prefix', type: 'STRING', kind: 'text' }],
  outputs: [{ name: 'images', type: 'IMAGE' }],
  defaults: ['ComfyUI'],
  constants: {},
}

/** 文本展示合一：TE MAN 的 `TE_text_display`（显示名「TE MAN TEXT文本展示」）从两族复刻
 *  收编成官方分类一颗 —— 两族序列化器经 `specOf(…) ?? genericReplicaShape(…)` 都能解析它，
 *  两族页上摆这颗都能提交（`input_text` 可选上游、`text` 面板、`use_edited_text`/`edited_from_text`
 *  编辑两格；三格口径与 TE_Text_Display.pyd 逐字对齐）。 */
const TE_TEXT_DISPLAY: GenericReplicaShape = {
  id: COMFYUI_TE_TEXT_DISPLAY,
  comfyClass: 'TE_text_display',
  title: 'TE_text_display',
  seen: 1,
  dataInputs: [{ name: 'input_text', type: 'STRING' }],
  widgetPorts: [
    { name: 'text', type: 'STRING', kind: 'textarea', def: '' },
    { name: 'use_edited_text', type: 'BOOLEAN', kind: 'toggle', def: false },
    { name: 'edited_from_text', type: 'STRING', kind: 'textarea', def: '' },
  ],
  outputs: [{ name: 'text_out', type: 'STRING' }],
  defaults: ['', false, ''],
  constants: {},
}

/**
 * ── 视频工作流那一批原生件（2026-10-28）────────────────────────────────────────
 * 这 18 颗是「sample-reference-image」参考图里用到的 ComfyUI 原生节点，
 * 规格（参数/端口）住在 `comfyui-nodes/video-specs.ts`（逐颗真相源写在那边头注），
 * 本块只是**提交形状**的同源副本 —— 两处必须逐字一致，判据是
 * `comfyui-nodes-mirror.test.ts` 的 ② 与 ⑧（形状表 vs 手写源逐项比）。
 * ⚠ 出端口名与 ComfyUI 的 RETURN_NAMES 有两处**故意**不同（`video_out` / `model_out`）：
 *   我们的把手 id = `type:<名>:<类型>` 不含方向，进出口同名会撞成同一个 id（实测过那一族）。
 */
const LOAD_AUDIO: GenericReplicaShape = {
  id: 'comfyui-nodes/load-audio',
  comfyClass: 'LoadAudio',
  title: 'LoadAudio',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'audio', type: 'STRING', kind: 'combo', opts: [""] },
  ],
  outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
  defaults: [""],
  constants: {},
}

const VAE_DECODE_AUDIO: GenericReplicaShape = {
  id: 'comfyui-nodes/vae-decode-audio',
  comfyClass: 'VAEDecodeAudio',
  title: 'VAEDecodeAudio',
  seen: 1,
  dataInputs: [{ name: 'samples', type: 'LATENT' }, { name: 'vae', type: 'VAE' }],
  widgetPorts: [],
  outputs: [{ name: 'AUDIO', type: 'AUDIO' }],
  defaults: [],
  constants: {},
}

const LOAD_VIDEO: GenericReplicaShape = {
  id: 'comfyui-nodes/load-video',
  comfyClass: 'LoadVideo',
  title: 'LoadVideo',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'file', type: 'STRING', kind: 'combo', opts: ["参考视频-猫.mp4"] },
  ],
  outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
  defaults: [""],
  constants: {},
}

const GET_VIDEO_COMPONENTS: GenericReplicaShape = {
  id: 'comfyui-nodes/get-video-components',
  comfyClass: 'GetVideoComponents',
  title: 'GetVideoComponents',
  seen: 1,
  dataInputs: [{ name: 'video', type: 'VIDEO' }],
  widgetPorts: [],
  outputs: [{ name: 'images', type: 'IMAGE' }, { name: 'audio', type: 'AUDIO' }, { name: 'fps', type: 'FLOAT' }, { name: 'bit_depth', type: 'STRING' }, { name: 'color_space', type: 'STRING' }],
  defaults: [],
  constants: {},
}

const CREATE_VIDEO: GenericReplicaShape = {
  id: 'comfyui-nodes/create-video',
  comfyClass: 'CreateVideo',
  title: 'CreateVideo',
  seen: 1,
  dataInputs: [{ name: 'images', type: 'IMAGE' }, { name: 'audio', type: 'AUDIO' }],
  widgetPorts: [
    { name: 'fps', type: 'FLOAT', kind: 'number', def: 30, min: 1, max: 120, step: 1 },
    { name: 'bit_depth', type: 'STRING', kind: 'combo', def: "auto", opts: ["auto","8","10"] },
    { name: 'color_space', type: 'STRING', kind: 'combo', def: "sRGB", opts: ["sRGB","HDR","HDR PQ"] },
  ],
  outputs: [{ name: 'VIDEO', type: 'VIDEO' }],
  defaults: [30,"auto","sRGB"],
  constants: {},
}

const SAVE_VIDEO: GenericReplicaShape = {
  id: 'comfyui-nodes/save-video',
  comfyClass: 'SaveVideo',
  title: 'SaveVideo',
  seen: 1,
  dataInputs: [{ name: 'video', type: 'VIDEO' }],
  widgetPorts: [
    { name: 'filename_prefix', type: 'STRING', kind: 'text', def: "video/ComfyUI" },
    { name: 'format', type: 'STRING', kind: 'combo', def: "auto", opts: ["auto","mp4","mkv","webm"] },
    { name: 'codec', type: 'STRING', kind: 'combo', def: "auto", opts: ["auto","h264","av1"] },
  ],
  outputs: [{ name: 'video_out', type: 'VIDEO' }],
  defaults: ["video/ComfyUI","auto","auto"],
  constants: {},
}

const KSAMPLER_SELECT: GenericReplicaShape = {
  id: 'comfyui-nodes/ksampler-select',
  comfyClass: 'KSamplerSelect',
  title: 'KSamplerSelect',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'sampler_name', type: 'STRING', kind: 'combo', def: "euler", opts: ["euler","euler_cfg_pp","euler_ancestral","euler_ancestral_cfg_pp","heun","heunpp2","exp_heun_2_x0","exp_heun_2_x0_sde","dpm_2","dpm_2_ancestral","lms","dpm_fast","dpm_adaptive","dpmpp_2s_ancestral","dpmpp_2s_ancestral_cfg_pp","dpmpp_sde","dpmpp_sde_gpu","dpmpp_2m","dpmpp_2m_cfg_pp","dpmpp_2m_sde","dpmpp_2m_sde_gpu","dpmpp_2m_sde_heun","dpmpp_2m_sde_heun_gpu","dpmpp_3m_sde","dpmpp_3m_sde_gpu","ddpm","lcm","ipndm","ipndm_v","deis","cfgpp_ud10_ab","res_multistep","res_multistep_cfg_pp","res_multistep_ancestral","res_multistep_ancestral_cfg_pp","gradient_estimation","gradient_estimation_cfg_pp","er_sde","seeds_2","seeds_3","sa_solver","sa_solver_pece","ddim","uni_pc","uni_pc_bh2"] },
  ],
  outputs: [{ name: 'SAMPLER', type: 'SAMPLER' }],
  defaults: ["euler"],
  constants: {},
}

const BASIC_SCHEDULER: GenericReplicaShape = {
  id: 'comfyui-nodes/basic-scheduler',
  comfyClass: 'BasicScheduler',
  title: 'BasicScheduler',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'scheduler', type: 'STRING', kind: 'combo', def: "simple", opts: ["simple","sgm_uniform","karras","exponential","ddim_uniform","beta","normal","linear_quadratic","kl_optimal"] },
    { name: 'steps', type: 'INT', kind: 'number', def: 20, min: 1, max: 10000, step: 1 },
    { name: 'denoise', type: 'FLOAT', kind: 'number', def: 1, min: 0, max: 1, step: 0.01 },
  ],
  outputs: [{ name: 'SIGMAS', type: 'SIGMAS' }],
  defaults: ["simple",20,1],
  constants: {},
}

const RANDOM_NOISE: GenericReplicaShape = {
  id: 'comfyui-nodes/random-noise',
  comfyClass: 'RandomNoise',
  title: 'RandomNoise',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: 'noise_seed', type: 'INT', kind: 'number', def: 0, min: 0, max: 18446744073709552000, step: 1 },
  ],
  outputs: [{ name: 'NOISE', type: 'NOISE' }],
  defaults: [0],
  constants: {},
}

const CONDITIONING_ZERO_OUT: GenericReplicaShape = {
  id: 'comfyui-nodes/conditioning-zero-out',
  comfyClass: 'ConditioningZeroOut',
  title: 'ConditioningZeroOut',
  seen: 1,
  dataInputs: [{ name: 'conditioning', type: 'CONDITIONING' }],
  widgetPorts: [],
  outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
  defaults: [],
  constants: {},
}

const COMFY_MATH_EXPRESSION: GenericReplicaShape = {
  id: 'comfyui-nodes/comfy-math-expression',
  comfyClass: 'ComfyMathExpression',
  title: 'ComfyMathExpression',
  seen: 1,
  dataInputs: [{ name: 'values.a', type: 'NUMBER' }, { name: 'values.b', type: 'NUMBER' }, { name: 'values.c', type: 'NUMBER' }],
  widgetPorts: [
    { name: 'expression', type: 'STRING', kind: 'textarea', def: "a + b" },
  ],
  outputs: [{ name: 'FLOAT', type: 'FLOAT' }, { name: 'INT', type: 'INT' }, { name: 'BOOL', type: 'BOOLEAN' }],
  defaults: ["a + b"],
  constants: {},
}

const MODEL_ATTENTION_BACKEND: GenericReplicaShape = {
  id: 'comfyui-nodes/model-attention-backend',
  comfyClass: 'ModelAttentionBackend',
  title: 'ModelAttentionBackend',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'attention', type: 'STRING', kind: 'combo', def: "pytorch attention", opts: ["pytorch attention","comfy kitchen attention"] },
  ],
  outputs: [{ name: 'model_out', type: 'MODEL' }],
  defaults: ["pytorch attention"],
  constants: {},
}

const MODEL_SPARSE_ATTENTION: GenericReplicaShape = {
  id: 'comfyui-nodes/model-sparse-attention',
  comfyClass: 'BlockSparseAttention',
  title: 'BlockSparseAttention',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'selection', type: 'STRING', kind: 'combo', def: "sol-attn", opts: ["sol-attn","sla","vsa"] },
    { name: 'tau', type: 'FLOAT', kind: 'number', def: 1.3, min: 0, max: 4, step: 0.05 },
    { name: 'start_percent', type: 'FLOAT', kind: 'number', def: 0.2, min: 0, max: 1, step: 0.01 },
    { name: 'end_percent', type: 'FLOAT', kind: 'number', def: 1, min: 0, max: 1, step: 0.01 },
    { name: 'dense_blocks', type: 'STRING', kind: 'text', def: "" },
    { name: 'min_tokens', type: 'INT', kind: 'number', def: 12288, min: 0, max: 1048576, step: 512 },
    { name: 'extra_tokens', type: 'INT', kind: 'number', def: 256, min: 0, max: 256, step: 64 },
    { name: 'sink_conditioning', type: 'STRING', kind: 'combo', def: "exact_kv_and_rows", opts: ["exact_kv","exact_kv_and_rows","off"] },
    { name: 'verbose', type: 'BOOLEAN', kind: 'toggle', def: false },
  ],
  outputs: [{ name: 'model_out', type: 'MODEL' }],
  defaults: ["sol-attn",1.3,0.2,1,"",12288,256,"exact_kv_and_rows",false],
  constants: {},
}

const MINIMAX_H3_SIGMA_SHIFT: GenericReplicaShape = {
  id: 'comfyui-nodes/minimax-h3-sigma-shift',
  comfyClass: 'MiniMaxH3SigmaShift',
  title: 'MiniMaxH3SigmaShift',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'shift_video', type: 'FLOAT', kind: 'number', def: 12, min: 0.01, max: 100, step: 0.01 },
    { name: 'shift_audio', type: 'FLOAT', kind: 'number', def: 3, min: 0.01, max: 100, step: 0.01 },
  ],
  outputs: [{ name: 'MODEL', type: 'MODEL' }],
  defaults: [12,3],
  constants: {},
}

const MINIMAX_H3_CHUNK_FEEDFORWARD: GenericReplicaShape = {
  id: 'comfyui-nodes/minimax-h3-chunk-feedforward',
  comfyClass: 'MiniMaxChunkFeedForward',
  title: 'MiniMaxChunkFeedForward',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }],
  widgetPorts: [
    { name: 'chunks', type: 'INT', kind: 'number', def: 2, min: 1, max: 64, step: 1 },
    { name: 'seq_threshold', type: 'INT', kind: 'number', def: 4096, min: 256, max: 262144, step: 256 },
  ],
  outputs: [{ name: 'model_out', type: 'MODEL' }],
  defaults: [2,4096],
  constants: {},
}

const SELFLIFT_H3_SAMPLER: GenericReplicaShape = {
  id: 'comfyui-nodes/selflift-h3-sampler',
  comfyClass: 'SelfLiftH3Sampler',
  title: 'SelfLiftH3Sampler',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }, { name: 'positive', type: 'CONDITIONING' }, { name: 'negative', type: 'CONDITIONING' }, { name: 'vae', type: 'VAE' }, { name: 'latent_image', type: 'LATENT' }, { name: 'sampler', type: 'SAMPLER' }, { name: 'sigmas', type: 'SIGMAS' }, { name: 'model_hires', type: 'MODEL' }],
  widgetPorts: [
    { name: 'seed', type: 'INT', kind: 'number', def: 0, min: 0, max: 18446744073709552000, step: 1 },
    { name: 'cfg', type: 'FLOAT', kind: 'number', def: 5, min: 0, max: 100, step: 0.1 },
    { name: 'transition_step', type: 'INT', kind: 'number', def: 6, min: 1, max: 10000, step: 1 },
    { name: 'lowres_scale', type: 'FLOAT', kind: 'number', def: 0.5, min: 0.25, max: 1, step: 0.05 },
    { name: 'rho', type: 'FLOAT', kind: 'number', def: 0, min: 0, max: 1, step: 0.05 },
    { name: 'w_min', type: 'FLOAT', kind: 'number', def: 0.5, min: 0, max: 1, step: 0.05 },
    { name: 'w_max', type: 'FLOAT', kind: 'number', def: 1, min: 0, max: 1, step: 0.05 },
    { name: 'upscaler_model', type: 'STRING', kind: 'combo', def: "h3_upscaler_lms_v0.1.safetensors", opts: ["none","h3_upscaler_lms_v0.1.safetensors","h3_upscaler_sharpness_2000steps_v0.1_fp32.safetensors","ltx-2.3-spatial-upscaler-x2-1.1.safetensors","minimax_h3_latent_upscaler_3d_conv_v1_fp16.safetensors","minimax_h3_latent_upscaler_3d_fp16.safetensors"] },
    { name: 'highres_tiling', type: 'BOOLEAN', kind: 'toggle', def: false },
    { name: 'upscaler_unload', type: 'BOOLEAN', kind: 'toggle', def: true },
  ],
  outputs: [{ name: 'LATENT', type: 'LATENT' }],
  defaults: [0,5,6,0.5,0,0.5,1,"h3_upscaler_lms_v0.1.safetensors",false,true],
  constants: {},
}

const MODEL_PREVIEW_OVERRIDE: GenericReplicaShape = {
  id: 'comfyui-nodes/model-preview-override',
  comfyClass: 'ModelPreviewOverrideKJ',
  title: 'ModelPreviewOverrideKJ',
  seen: 1,
  dataInputs: [{ name: 'model', type: 'MODEL' }, { name: 'vae', type: 'VAE' }, { name: 'audio_vae', type: 'VAE' }],
  widgetPorts: [
    { name: 'max_resolution', type: 'INT', kind: 'number', def: 1024, min: 0, max: 8192, step: 8 },
    { name: 'jpeg_quality', type: 'INT', kind: 'number', def: 80, min: 30, max: 100, step: 1 },
    { name: 'suppress_default_preview', type: 'BOOLEAN', kind: 'toggle', def: true },
    { name: 'preview_frames', type: 'INT', kind: 'number', def: 1, min: 1, max: 1024, step: 1 },
    { name: 'preview_fps', type: 'INT', kind: 'number', def: 12, min: 1, max: 60, step: 1 },
    { name: 'tiny_vae', type: 'STRING', kind: 'combo', def: "none", opts: ["none"] },
  ],
  outputs: [{ name: 'MODEL', type: 'MODEL' }],
  defaults: [1024,80,true,1,12,"none"],
  constants: {},
}

const GOOHAI_UNIVERSAL_SLIDER: GenericReplicaShape = {
  id: 'comfyui-nodes/goohai-universal-slider',
  comfyClass: 'GoohaiUniversalSlider',
  title: 'GoohaiUniversalSlider',
  seen: 1,
  dataInputs: [],
  widgetPorts: [
    { name: '值', type: 'FLOAT', kind: 'number', def: 0.75, min: -999999, max: 999999, step: 0.01 },
    { name: 'output_type', type: 'STRING', kind: 'combo', def: "float", opts: ["float","int"] },
  ],
  outputs: [{ name: '*', type: '*' }],
  defaults: [0.75,"float"],
  constants: {},
}

export const VIDEO_SHAPES: GenericReplicaShape[] = [
  LOAD_AUDIO,
  VAE_DECODE_AUDIO,
  LOAD_VIDEO,
  GET_VIDEO_COMPONENTS,
  CREATE_VIDEO,
  SAVE_VIDEO,
  KSAMPLER_SELECT,
  BASIC_SCHEDULER,
  RANDOM_NOISE,
  CONDITIONING_ZERO_OUT,
  COMFY_MATH_EXPRESSION,
  MODEL_ATTENTION_BACKEND,
  MODEL_SPARSE_ATTENTION,
  MINIMAX_H3_SIGMA_SHIFT,
  MINIMAX_H3_CHUNK_FEEDFORWARD,
  SELFLIFT_H3_SAMPLER,
  MODEL_PREVIEW_OVERRIDE,
  GOOHAI_UNIVERSAL_SLIDER,
]



const BY_ID: Record<string, GenericReplicaShape> = {
  [MEDIA_IO_LOAD_IMAGE]: LOAD_IMAGE,
  [MEDIA_IO_SAVE_IMAGE]: SAVE_IMAGE,
  [COMMON_SEED]: SEED,
  [COMFYUI_UNET_LOADER]: UNET_LOADER,
  [COMFYUI_CLIP_LOADER]: CLIP_LOADER,
  [COMFYUI_VAE_LOADER]: VAE_LOADER,
  [COMFYUI_PRIMITIVE_FLOAT]: PRIMITIVE_FLOAT,
  [COMFYUI_EMPTY_LATENT_IMAGE]: EMPTY_LATENT_IMAGE,
  [COMFYUI_RESOLUTION_SELECTOR]: RESOLUTION_SELECTOR,
  [COMFYUI_TE_TEXT_DISPLAY]: TE_TEXT_DISPLAY,
  [COMFYUI_LORA_LOADER_MODEL_ONLY]: LORA_LOADER_MODEL_ONLY,
  [COMFYUI_VAE_DECODE]: VAE_DECODE,
  [COMFYUI_IMAGE_SCALE]: IMAGE_SCALE,
  [COMFYUI_LOAD_IMAGE]: LOAD_IMAGE_SHAPE,
  [COMFYUI_SAVE_IMAGE]: SAVE_IMAGE_SHAPE,
  ['comfyui-nodes/load-audio']: LOAD_AUDIO,
  ['comfyui-nodes/vae-decode-audio']: VAE_DECODE_AUDIO,
  ['comfyui-nodes/load-video']: LOAD_VIDEO,
  ['comfyui-nodes/get-video-components']: GET_VIDEO_COMPONENTS,
  ['comfyui-nodes/create-video']: CREATE_VIDEO,
  ['comfyui-nodes/save-video']: SAVE_VIDEO,
  ['comfyui-nodes/ksampler-select']: KSAMPLER_SELECT,
  ['comfyui-nodes/basic-scheduler']: BASIC_SCHEDULER,
  ['comfyui-nodes/random-noise']: RANDOM_NOISE,
  ['comfyui-nodes/conditioning-zero-out']: CONDITIONING_ZERO_OUT,
  ['comfyui-nodes/comfy-math-expression']: COMFY_MATH_EXPRESSION,
  ['comfyui-nodes/model-attention-backend']: MODEL_ATTENTION_BACKEND,
  ['comfyui-nodes/model-sparse-attention']: MODEL_SPARSE_ATTENTION,
  ['comfyui-nodes/minimax-h3-sigma-shift']: MINIMAX_H3_SIGMA_SHIFT,
  ['comfyui-nodes/minimax-h3-chunk-feedforward']: MINIMAX_H3_CHUNK_FEEDFORWARD,
  ['comfyui-nodes/selflift-h3-sampler']: SELFLIFT_H3_SAMPLER,
  ['comfyui-nodes/model-preview-override']: MODEL_PREVIEW_OVERRIDE,
  ['comfyui-nodes/goohai-universal-slider']: GOOHAI_UNIVERSAL_SLIDER,
}

/** 这一格是不是通用件（不是就回 undefined，调用侧照旧查自己的表） */
export function genericReplicaShape(type: unknown): GenericReplicaShape | undefined {
  const t = String(type ?? '')
  const hit = BY_ID[t]
  if (hit) return hit
  // ★ 旧名兜底（2026-10-27 loader 收编这一轮实测暴露的牙口）。
  //   序列化器的 `specOf` 是 `replicaSpecs.find(…) ?? genericReplicaShape(type)` ——
  //   它按**图上的 type** 查，而图上可能还是收编前的旧名（没过读侧迁移的那些路径：
  //   直接调序列化器、旧图快照、第三方调用）。只按新名查 ⇒ fallback 返回 undefined
  //   ⇒ 那颗节点在提交时**整条消失**（`class_type` 都读不到），而不是「掉回本包那张表」。
  //   组里 LoadImage 那三颗当初没踩到这个坑，是因为它们的旧名（图上多份）在收编前
  //   各自的复刻包里仍各有声明；loader 三颗是**声明也一起删了**的，所以必须在这里认旧名。
  //   认法与读侧迁移表 `lib/node-type-names.ts` 的 `LEGACY_TYPE_NAMES` 同源（同一批旧名）。
  const moved = LEGACY_TYPE_NAMES[t]
  return moved ? BY_ID[moved] : undefined
}

/** 提交时要补的常量输入（调用侧只在「这一格还没被写过」时补，不覆盖连线值） */
export function genericReplicaConstants(type: unknown): Record<string, string> {
  return genericReplicaShape(type)?.constants ?? {}
}
