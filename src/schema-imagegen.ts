/**
 * schema-imagegen.ts — 生图产物 Schema（T08：Co UI 生图产物接入 Houdini 数据路线）。
 *
 * 字段口径全部取自真实产出，不另造第二套：
 *  · 运行面 = node-packages/comfy/core/comfy-media-run.ts：runMediaWorkflow 返回
 *    files[{file,kind,url,path}]（/view 取件归档后的两面：path 给核实、url 给显示）；
 *    history.outputs 三元组 {filename,subfolder,type} + kind 分类（collectHistoryOutputs）。
 *  · 采样参数 = 编译图（compileMediaPage 的 prompt）里 KSampler/KSamplerAdvanced 的实填控件：
 *    seed/noise_seed、steps、cfg、sampler_name、scheduler、denoise；模型 = ckpt_name；
 *    prompt/negative = CLIPTextEncode 文本（按 positive/negative 连线定极性）。
 *  · 引用口径 = comfy-output-refs.ts 的 ComfyImageRef（filename/subfolder/type）。
 *
 * 本模块只做登记（defineSchema）；聚合接线（谁在何时把产物送进表格视图）是 T09 的事，
 * 共享注册表 core-schema-registry.ts 一字未动。
 */
import { defineSchema } from './core-schema-registry.ts'

export const IMAGEGEN_ARTIFACT_SCHEMA_NAME = 'imagegen.artifact'

export const imagegenArtifactSchema = defineSchema(IMAGEGEN_ARTIFACT_SCHEMA_NAME, [
  // ── 生成语境（编译图实填控件）──
  { name: 'prompt', type: 'string', required: true },
  { name: 'negative_prompt', type: 'string' },
  { name: 'model', type: 'string', required: true },
  { name: 'seed', type: 'number', required: true },
  { name: 'steps', type: 'number' },
  { name: 'cfg', type: 'number' },
  { name: 'sampler_name', type: 'string' },
  { name: 'scheduler', type: 'string' },
  { name: 'denoise', type: 'number' },
  // ── 产物引用（history.outputs 三元组 + 归档两面 + 媒体种类）──
  { name: 'filename', type: 'string', required: true },
  { name: 'subfolder', type: 'string' },
  { name: 'type', type: 'string' },
  { name: 'kind', type: 'string' },
  { name: 'url', type: 'string' },
  { name: 'path', type: 'string' },
  // ── 运行上下文与时间戳 ──
  { name: 'prompt_id', type: 'string' },
  { name: 'page', type: 'string' },
  { name: 'created_at', type: 'date', required: true },
])