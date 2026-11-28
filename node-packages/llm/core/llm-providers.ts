import { restFetch, type ApiResult } from '../../net/core/net-rest.ts'
import type { ConnectionConfig } from '../../../src/core-types.ts'
// AB.1.3: 协议枚举 (api 字段类型收紧)
import type { ApiProtocol } from './llm-provider-apis.ts'
// ：模型清单的判据住 `provider-models.ts`（零依赖叶子模块，后端与画布 widget 也import 它 ——
// 把这份纯函数放在本文件里就会让 HTTP 客户端跟着进后端进程）。这里只取类型。
import { checkModelAvailability, type ModelEntry, type ProviderScope } from './llm-provider-models.ts'
export interface ProviderSummary {
  type: string
  auth_type: string
  display_name: string
  base_url: string
  api: ApiProtocol | string
  api_key: string
  headers?: Record<string, string>
  models: ModelEntry[]
  custom_models: string[]
  has_credentials: boolean
  supports_oauth: boolean
  can_delete: boolean
  is_configured: boolean
  config_status?: string
  config_error?: string | null
  // platform-10 V1: advisory 目录标记 —— discovered=true 表示 models 来自端点实时发现；error 为发现诊断文案
  discovered?: boolean
  error?: string | null
  // platform-30 (M3): 展示分类（MS-5 裁定③「本地」）——ollama=local，其余/自定义=online
  scope?: ProviderScope
  /**
   * 「启用」开关（：这三处此前拿不到这个键，于是设置页那句
   * 「禁用的提供方不进入对话模型下拉」在内存、盘、下拉三处都落不了地）。
   */
  enabled?: boolean
  /** 用户永久隐藏的模型 id —— 实时发现与内置清单都不许把它塞回来 */
  models_disabled?: string[]
}

/**
 * 本轮实际使用哪个模型 —— **唯一的优先级口径**，显示侧与执行侧共用。
 * 起因：输入栏模型 pill 自己实现「会话覆写 > 全局 > 节点配置」，而执行链（executeGraph 的 llmModel）
 * 只读全局 `ui.currentModel`、从不读会话覆写 ⇒ 界面显示 A、实际跑 B。收敛成一个函数，杜绝第三处。
 *
 * @param sessionMeta 会话 meta (取 .model 作覆写)
 * @param globalModel 全局选中模型 (ui.currentModel)
 * @param nodeModel   节点自身 widget 配置的模型 (兜底，供静态图/无全局选择时用)
 */
export function resolveEffectiveModel(
  sessionMeta: { model?: unknown } | null | undefined,
  globalModel?: string | null,
  nodeModel?: string | null,
): string {
  const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '')
  return pick(sessionMeta?.model) || pick(globalModel) || pick(nodeModel)
}

/** `/api/providers/summary` 的响应形状（后端另带 templates，这里只取用得到的两格）。 */
export interface ProvidersSummary {
  providers: Record<string, ProviderSummary>
  revision?: number
}

/**
 * 提供方清单共享快照（2026-11-08 首字优化）：起轮预检与 `modelIsRemote` 共用同一份，
 * 一次发送只探一遍 provider。按 `httpBase` 分键 —— 换后端时不许拿旧后端的清单判新后端的模型落点。
 * 只存内存、不落盘：它是一次发送内的短缓存，不是配置真相源。
 */
const providersSummaryCache = new Map<string, { data: ProvidersSummary; at: number }>()

export async function getProvidersSummary(cfg: ConnectionConfig): Promise<ProvidersSummary> {
  const data = (await restFetch(cfg, '/api/providers/summary')) as ProvidersSummary
  providersSummaryCache.set(cfg.httpBase, { data, at: Date.now() })
  return data
}

/**
 * 同步偷看快照：不判新鲜度（落点这一维只在换模型/改配置时才变，任意新旧都够用），
 * 也不发请求。没有快照返回 null，让调用方自己决定要不要真读一次。
 */
export function peekProvidersSummary(baseUrl: string): ProvidersSummary | null {
  return providersSummaryCache.get(baseUrl)?.data ?? null
}

/**
 * 按 `maxAgeMs` 取一份快照：命中新鲜窗口就直接复用，否则真打一次后端并回填缓存。
 * 失败原样抛出（调用方 catch 成 null），绝不写一份失败态进缓存冒充成功。
 */
export async function loadProvidersSummaryAt(
  baseUrl: string,
  headers: Record<string, string> = {},
  opts: { maxAgeMs?: number } = {},
): Promise<ProvidersSummary> {
  const hit = providersSummaryCache.get(baseUrl)
  const maxAgeMs = Number.isFinite(opts.maxAgeMs) ? Number(opts.maxAgeMs) : 0
  if (hit && maxAgeMs > 0 && Date.now() - hit.at < maxAgeMs) return hit.data
  const auth = headers.Authorization || headers.authorization || ''
  const token = /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '') : ''
  const cfg: ConnectionConfig = { httpBase: baseUrl, wsUrl: '', token, autoConnect: false }
  const data = (await restFetch(cfg, '/api/providers/summary', { headers })) as ProvidersSummary
  providersSummaryCache.set(baseUrl, { data, at: Date.now() })
  return data
}

/**
 * 起轮前的模型可用性预检（P0-2，2026-11-08）：拉真清单 → 交给 `provider-models.ts` 的纯函数判定。
 * 读清单失败**也算不可用**（不许拿「读失败」冒充「可以用」），原因原样返回给上层去 failed + toast。
 */
export async function checkChatModelAvailable(
  cfg: ConnectionConfig,
  input: { model: string; provider?: string },
): Promise<{ ok: boolean; reason: string; providerId: string; baseUrl: string }> {
  try {
    const { providers } = await getProvidersSummary(cfg)
    const r = checkModelAvailability({ model: input.model, provider: input.provider, providers: providers || {} })
    return { ok: r.ok, reason: r.reason, providerId: r.providerId, baseUrl: r.baseUrl }
  } catch (e) {
    return {
      ok: false,
      reason: `读不到提供方清单，无法确认模型可用：${e instanceof Error ? e.message : String(e)}`,
      providerId: '',
      baseUrl: '',
    }
  }
}

// 「默认模型」那一档（platform-10 V3 的 getDefaultModel / saveDefaultModel）已整枚撤除
// —— 第十一步，用户 2026-10-27：「现在我们不需要设置默认模型了」。
// 撤的是**客户端那两条腿**：后端那两个口同时没了（口留着 = 能写却没人读 = 假开关），
// 设置页那一行也撤了，回落链改成「角色 → 会话当前（调用方自己带）→ 探测」，判据在 mock/llm-runtime.ts。

// 五角色分工（2026-10-24 吸收收尾，判据 lib/model-roles.ts）：{chat|tool|macro|vision|intake: 模型名}，空缺回落全局缺省
export async function getModelRoles(cfg: ConnectionConfig): Promise<Record<string, string>> {
  const r = (await restFetch(cfg, '/api/model-roles')) as { roles?: Record<string, string> } | null
  return r?.roles || {}
}

export async function saveModelRoles(cfg: ConnectionConfig, roles: Record<string, string>): Promise<ApiResult> {
  return (await restFetch(cfg, '/api/model-roles', { method: 'PUT', body: { roles } })) as Promise<ApiResult>
}

export async function saveProviderConfig(
  cfg: ConnectionConfig,
  id: string,
  patch: Record<string, unknown>,
  remove = false,
): Promise<ApiResult> {
  return (await restFetch(cfg, '/api/config', { method: 'PUT', body: { providers: { [id]: remove ? null : patch } } })) as Promise<ApiResult>
}

export async function testProvider(
  cfg: ConnectionConfig,
  body: { name: string; base_url: string; api: ApiProtocol; api_key?: string; headers?: Record<string, string> },
): Promise<{ ok: boolean; error?: string }> {
  return (await restFetch(cfg, '/api/providers/test', { method: 'POST', body })) as { ok: boolean; error?: string }
}

export async function fetchModels(
  cfg: ConnectionConfig,
  body: { name: string; base_url: string; api: ApiProtocol; api_key?: string; headers?: Record<string, string> },
): Promise<{ models: ModelEntry[]; error?: string }> {
  return (await restFetch(cfg, '/api/providers/fetch-models', { method: 'POST', body })) as { models: ModelEntry[]; error?: string }
}

export async function getApiKey(cfg: ConnectionConfig, id: string): Promise<{ api_key: string }> {
  return (await restFetch(cfg, `/api/providers/${id}/api-key`)) as { api_key: string }
}

// ─── platform-30 (M3): ComfyUI 本地模型设置 + 只读枚举（前端零 fs，全走 mock）───

export interface ComfySettings {
  ok?: boolean
  installDir: string
  root?: string
  rootSource?: 'env' | 'settings' | 'default'
  exists?: boolean
  defaultRoot?: string
  /** 视频工作流输入文档目录（空 = 默认 data/media/inputs；2026-09-28 需求 2a/2b） */
  inputDir?: string
  /** 视频工作流输出文档目录（空 = 默认 data/media/outputs） */
  outputDir?: string
  /** 临时文件目录（空 = 默认 <隐私根>/temp；2026-10-21 用户四条裁定之 1，后端经它暂存导出产物） */
  tempDir?: string
  /** 临时目录解析读数（与 input/output 的 resolved 同构；2026-10-21） */
  tempDirResolved?: { dir: string; source: 'env' | 'settings' | 'default'; exists: boolean; servedByMedia: boolean }
  /** 内置 llama.cpp 的专属模型目录（）：排扫描最前；空 = 照旧走 ComfyUI 根 */
  llamaModelsDirs?: string[]
  /**
   * 「模型根」列表（2026-10-18，照 ComfyUI 那屏的模型目录列表：可以加好几条根）。
   * 每一条都按 ComfyUI 那套子目录名归类；安装根下的 `models/` 是**自动**的一条，不写在这里。
   * 后端把老的单根 `modelsRoot` 也归并进这份列表回给界面 —— 界面只读这一份，不自己拼。
   */
  modelsRoots?: string[]
  /**
   * 老的单根「统一模型目录」。只读兼容（新写入走 `modelsRoots`，保存时后端会清空它）。
   */
  modelsRoot?: string
  /**
   * 按类型单独指的目录（键 = 后端 COMFY_MODEL_TYPES 的 key）。
   * 每型是一**列**目录（用户 2026-10-18：每个类型可以单独设置、而且可以多个）；
   * 优先级：类型专属（按顺序） > 各模型根下的同名子目录 > ComfyUI 安装根。
   * 2026-10-21：界面以「独立路径」勾选框收放 —— 不勾 = 只走总路径（保存整块清空）。
   */
  modelDirs?: Record<string, string[]>
  /** 每型「现在实际会从哪些目录读」的读数（后端算好，界面上只照抄，不在前端重算优先级）。
   *  `root` = 这一型的默认那一条住在哪个根下（第八步）：'comfy' = ComfyUI 安装根，
   *  'private' = 我们的隐私根（语音那两型由应用自己下载，界面上因此**只读** ——
   *  给一条改了没人读的路径就是假开关）。 */
  modelDirPlan?: Array<{ key: string; label: string; dirs: string[]; root?: 'comfy' | 'private' }>
}

/** 读 ComfyUI 安装路径设置（含解析后的生效 root + 来源） */
export async function getComfySettings(cfg: ConnectionConfig): Promise<ComfySettings> {
  return (await restFetch(cfg, '/api/comfy/settings')) as ComfySettings
}

/** 保存 ComfyUI 安装路径（空串=清回默认解析；dirs 缺省字段不动后端现值） */
export async function saveComfySettings(
  cfg: ConnectionConfig,
  /** ComfyUI 安装根。2026-10-21 用户裁定「彻底撤掉」设置行后 UI 不再传它 ——
   *  **传 undefined = body 里不带这个键 = 后端 patch 语义保留存量值**；
   *  传字符串仍生效（后端口不动，将来要加回编辑框零成本）。 */
  installDir: string | undefined,
  dirs: {
    inputDir?: string
    outputDir?: string
    /** 临时文件目录（空串 = 清回默认 <隐私根>/temp；2026-10-21） */
    tempDir?: string
    /** 内置 llama.cpp 专属模型目录（）：传了整块替换（空数组 = 清回走 ComfyUI 根） */
    llamaModelsDirs?: string[]
    /** 传了就整块替换（空数组 = 一条都不指，全走安装根）；不传则后端保留原样 */
    modelsRoots?: string[]
    /** 老的单根；新代码别再用它（传 `modelsRoots` 时后端会把它清空） */
    modelsRoot?: string
    /** 每型一列目录（传了就整块替换；某型给空数组 = 取消它，回到走模型根） */
    modelDirs?: Record<string, string[]>
  } = {},
): Promise<ComfySettings> {
  const body: Record<string, unknown> = { ...dirs }
  if (installDir !== undefined) body.installDir = installDir
  return (await restFetch(cfg, '/api/comfy/settings', { method: 'PUT', body })) as ComfySettings
}

import type { ComfyModelFile } from '../../comfy/core/comfy-models.ts'
export interface ComfyModelType { key: string; label: string; dirs: string[]; files: ComfyModelFile[] }
export interface ComfyModelsResult {
  ok: boolean
  root?: string
  rootSource?: string
  modelsDir?: string
  types?: ComfyModelType[]
  reason?: string
  message?: string
}

/** 枚举本机 ComfyUI 模型（按类型分组；ok:false = 结构化降级，不抛） */

// ─── ：我们自己的模型目录（「模型在哪」不再绑死 ComfyUI 安装根）───
// 三层来源与「收编默认不复制实体」这条口径的判据都在后端 `mock/model-store.ts`；
// 这里只是设置页那一条读数的客户端。**界面上「收进来了」必须分清是实体还是指针**，
// 所以后端把 link/symlink/copy/pointer/already 五个数分开回，而不是一个 total。

export interface ModelStoreRef {
  kind: string
  name: string
  path: string
  size: number
  addedAt?: string
  via?: 'link' | 'symlink' | 'copy' | 'pointer' | 'already'
  source?: string
  /** 现在真拿得到这个文件吗（指针指向的模型被挪走/删了 = false，界面上必须露出来） */
  reachable: boolean
}

export interface ModelStoreResult {
  ok: boolean
  /** 我们的目录根（env AZIYA_MODELS_DIR 可整块搬到别的盘） */
  root: string
  rootSource: 'env' | 'default'
  comfyRoot: string
  comfyExists: boolean
  files: Array<{ kind: string; name: string; size: number }>
  refs: ModelStoreRef[]
  message?: string
}

/** 读我们的模型目录（实体清单 + 清单指针 + 各条能不能拿到） */
export async function getModelStore(cfg: ConnectionConfig): Promise<ModelStoreResult> {
  return (await restFetch(cfg, '/api/models/store')) as ModelStoreResult
}

export interface ModelAdoptResult {
  ok: boolean
  mode: 'link' | 'symlink' | 'junction' | 'copy' | 'pointer' | 'already' | 'rejected'
  path: string
  size: number
  error: string
  root?: string
  message?: string
}

/** 把一枚模型登记进我们的目录（`copy:true` 才复制实体；默认只登记指针，不占盘） */
export async function adoptModel(
  cfg: ConnectionConfig,
  body: { kind: string; name: string; sourcePath: string; copy?: boolean },
): Promise<ModelAdoptResult> {
  return (await restFetch(cfg, '/api/models/store/adopt', { method: 'POST', body })) as ModelAdoptResult
}

export interface ModelAdoptComfyResult {
  ok: boolean
  root?: string
  kind?: string
  total?: number
  link?: number
  symlink?: number
  /** 目录联接：夹型模型（VOSR2 那种「一个文件夹 = 一颗模型」）跨盘也能真的放进我们目录，不复制字节 */
  junction?: number
  copy?: number
  pointer?: number
  already?: number
  note?: string
  message?: string
}

/** 整类收编：把现在只能从 ComfyUI 目录读到的那些登记进我们的目录 */
export async function adoptComfyKind(cfg: ConnectionConfig, kind = 'llm', copy = false): Promise<ModelAdoptComfyResult> {
  return (await restFetch(cfg, '/api/models/store/adopt-comfy', { method: 'POST', body: { kind, copy } })) as ModelAdoptComfyResult
}

// ─── 2026-09-25: ComfyUI 运行时状态 / 启停 / krea2 依赖自检（让项目独立启动，不再手动开 Comfy-Desktop）───

/** python 运行时探测结论（来源链同 resolveComfyRoot 口径：env > 本设置 > venv > standalone > embeded > PATH） */
export interface ComfyPythonInfo {
  path: string
  source: 'env' | 'settings' | 'venv' | 'standalone' | 'embeded' | 'path'
  exists: boolean
  /** 快检：<venv>\Lib\site-packages\torch 目录在（standalone-env 陷阱即在此暴露） */
  torchDir: boolean
  /** 深探（?deep=1 才回填）：python -c "
import torch" 的真实结论 */
  verified?: { ok: boolean; version?: string; error?: string }
}

export interface ComfyStatus {
  ok: boolean
  running: boolean
  /** 正在拉起（前端据此显示「正在启动 ComfyUI…（12s）」） */
  starting: boolean
  /** true = 本应用拉起的（可被「停止」）；false = 外部实例（只复用，绝不 kill） */
  owned: boolean
  upstream: string
  port: number | null
  python?: ComfyPythonInfo | null
  root?: { root: string; rootSource: string; exists: boolean }
  lastError?: string
  waitedMs?: number
}

/** 读 ComfyUI 运行时状态（deep=true 才做 python 深探，约 10 秒） */
export async function getComfyStatus(cfg: ConnectionConfig, deep = false): Promise<ComfyStatus> {
  return (await restFetch(cfg, `/api/comfy/status${deep ? '?deep=1' : ''}`)) as ComfyStatus
}

/** 幂等拉起 ComfyUI（已运行 = already_running；失败 = ok:false + 人话 message） */
export async function startComfy(
  cfg: ConnectionConfig,
): Promise<{ ok: boolean; state?: string; message?: string; error?: string; waitedMs?: number }> {
  return (await restFetch(cfg, '/api/comfy/start', { method: 'POST', timeout: 150000 })) as {
    ok: boolean
    state?: string
    message?: string
    error?: string
    waitedMs?: number
  }
}

/** 停止本应用拉起的 ComfyUI（外部实例返回 not_owned，不会误杀） */
export async function stopComfy(cfg: ConnectionConfig): Promise<{ ok: boolean; stopped?: boolean; reason?: string; message?: string }> {
  return (await restFetch(cfg, '/api/comfy/stop', { method: 'POST', timeout: 15000 })) as {
    ok: boolean
    stopped?: boolean
    reason?: string
    message?: string
  }
}

/** krea2 节点族依赖自检报告（声明来自节点包内 comfy-deps.ts） */
export interface ComfyDepsReport {
  ok: boolean
  packageId: string
  root: string
  rootSource: string
  rootExists: boolean
  modelsDir: string | null
  missingModels: Array<{ dir: string; name: string; path: string; neededBy: string[] }>
  upstream: {
    checked: boolean
    missingClasses: string[]
    missingOptions: Array<{ classType: string; input: string; missing: string[]; available: string[] }>
  } | null
  nodes: Array<{ nodeType: string; title: string; ok: boolean; message: string }>
  summary: string
  messages: string[]
}

/** 依赖自检（fs 口径常得；上游口径仅 ComfyUI 在跑时得） */
export async function getComfyDeps(cfg: ConnectionConfig): Promise<ComfyDepsReport> {
  return (await restFetch(cfg, '/api/comfy/deps', { timeout: 30000 })) as ComfyDepsReport
}
