/**
 * llama-inproc-protocol.ts — 内置 llama.cpp 加载器（B 路线：独立 worker + IPC）的**协议叶子**
 * ============================================================================
 * 架构（用户 2026-10-26 裁定「按 ComfyUI 的进程内加载方案重构」，三问三答选了 B + LRU 共存 + 旧引擎后备）：
 *
 *   8787 后端 ── IPC（fork, MessageChannel）──► llama-inproc-worker.js
 *                                             └─ node-llama-cpp（CUDA）进程内载 GGUF
 *
 * 与 llama-server.exe 那条路的分工（2026-10-30 用户裁定「合并成一个」后已结束）：
 *   · 聊天主路径（含**带工具**的请求：只交回 functionCalls、不执行）全部走内置引擎；
 *   · 原来那条「依赖没装 / worker 不可用 ⇒ 落回旧路」整条撤掉 —— 失败一律写成点名原因的响应，
 *     机器上永远只有这一个本地引擎、一份模型驻留（单模型驻留，装新的先卸旧的）。
 *
 * 本文件是零依赖叶子（不 import fs/child_process/node-llama-cpp）：协议形状与**驱逐决策**
 * 的唯一出处。worker 与后端共读这一份；判据散进两边就是两份迟早漂移的协议。
 */

/** 后端 → worker 的一次请求。id 由后端生成，worker 原样带回每一帧。 */
export interface InprocRequest {
  id: string
  op: 'hello' | 'status' | 'load' | 'unload' | 'chat' | 'cancel'
  /** 毫秒；0 = 不设闸（load 大模型等得起） */
  timeoutMs?: number
  // load
  model?: string
  modelPath?: string
  mmprojPath?: string | null
  ctxSize?: number
  /** 权重字节数：worker 建驻留记账行与估 KV 都用它（见 worker 的 residents.set），缺 0 会让 LRU 排序失真 */
  fileBytes?: number
  /** load：先驱逐这些模型再装新的（后端排好的驱逐顺序，worker 照单先释放显存） */
  evictFirst?: string[]
  gpuLayers?: number | null
  /** load：每 token 真实 KV 字节数（后端按 GGUF 架构算好传来；缺省按保守常数） */
  kvBytesPerToken?: number | null
  // chat
  messages?: unknown[]
  /** OpenAI tools 原始数组（2026-10-30）：给了就走 LlamaChat.generateResponse 的函数调用路径，
   *  只**返回** functionCalls、进程内不执行 —— 谁来执行由前端 agent 循环决定。 */
  tools?: unknown[]
  /** 对应 llama-server 的 chat_template_kwargs.enable_thinking（false ⇒ 不思考；缺省 true） */
  enable_thinking?: boolean
  temperature?: number
  maxTokens?: number | null
  /** chat 的续发（worker 只认它认识的 id，不认识的一律 error 帧） */
  cancelOf?: string
}

/** worker → 后端的一帧。chat 流 = 多帧 delta + 一帧 done。 */
export interface InprocFrame {
  id: string
  type: 'ready' | 'delta' | 'done' | 'error' | 'status' | 'evicted' | 'toolcalls'
  /** delta：增量正文 */
  delta?: string
  /** done：思考段（reasoning）—— 模型把正文全放在 thought 段时至少要交得回来 */
  reasoning?: string
  /** toolcalls：模型要调的工具（OpenAI 形状，原样交回；执行在前端 agent 循环） */
  toolCalls?: Array<{ id?: string, type: 'function', function: { name: string, arguments: string } }>
  /** done：收尾原因（stop / length / cancelled / error-see-error） */
  stopReason?: string
  usage?: { promptTokens: number; completionTokens: number }
  /** error：结构化错误码（ENGINE_UNAVAILABLE / VRAM_INSUFFICIENT / MODEL_NOT_FOUND / BAD_REQUEST / WORKER_DIED） */
  code?: string
  error?: string
  /** status：当前驻留名单与显存读数 */
  residents?: Array<{ model: string; ctxSize: number; fileBytes: number; estVramBytes: number; lastUsedAt: number; kvBytesPerToken?: number }>
  freeVramBytes?: number
  totalVramBytes?: number
  accounting?: 'engine-vram' | 'estimate'
  evicted?: string[]
}

/** 一颗**已驻留**模型的记账行（worker 内部与驱逐决策共用同一形状） */
export interface ResidentRow {
  model: string
  /** 权重文件字节数（估算显存的地基；真值以引擎驻留后的读数为准） */
  fileBytes: number
  ctxSize: number
  lastUsedAt: number
  /** 这颗模型每 token 的真实 KV 字节数（GGUF 架构算出；缺省意味着元数据没读到） */
  kvBytesPerToken?: number
}

/**
 * 元数据读不出来时的**保守** KV 系数（字节/token）。
 * 2026-11-07 用户裁定：原来的 512 把 KV 低估了一到两个数量级（9B 在 256K 下实测溢到内存）。
 * 这一格只在「GGUF 缺架构字段」时兜底：取 32 层 GQA 模型的量级（128 KiB/token），
 * 宁可按装不下提示，也不再把溢出说成装得下。真实值一律走 gguf-meta 算出的那一份。
 * 估算只用于**排驱逐顺序**与「装不装得下」的初判，载入后的引擎读数（engine-vram）永远赢过它。
 */
export const DEFAULT_KV_BYTES_PER_TOKEN = 128 * 1024

/** 权重驻留显存的估算：量化权重基本全在显存（n-gpu-layers 满载），文件字节即近似 */
export function estVramBytes(row: Pick<ResidentRow, 'fileBytes' | 'ctxSize' | 'kvBytesPerToken'>): number {
  const coef = Number(row.kvBytesPerToken) > 0 ? Number(row.kvBytesPerToken) : DEFAULT_KV_BYTES_PER_TOKEN
  return Math.max(0, Math.round(row.fileBytes + row.ctxSize * coef))
}

export interface EvictionPlan {
  /** 按本次点名的新模型留在原地；其余按 lastUsedAt 升序逐出 */
  evict: string[]
  /** 初判够不够（估算尺）。false ⇒ worker 仍会试（引擎真读数可能翻案），但报错会点名 VRAM */
  enough: boolean
  accounting: 'engine-vram' | 'estimate'
}

/**
 * 驱逐决策 —— ComfyUI `free_memory`（model_management.py:893）的同形简化：
 * 装得下就共存，装不下按 **LRU（lastUsedAt 升序）** 逐出，被点名的那颗永不被逐。
 * 纯函数：worker 每次载入前跑一遍；单测钉的就是这里（「4B 在跑、27B 要进、卡装不下 ⇒ 4B 被逐」）。
 */
export function planEviction(
  residents: ResidentRow[],
  incoming: { model: string; fileBytes: number; ctxSize: number; kvBytesPerToken?: number },
  freeVramBytes: number | null,
  opts: { totalVramBytes?: number | null } = {},
): EvictionPlan {
  const need = estVramBytes(incoming)
  // 2026-10-30 用户裁定：一台机器只驻留**一份**本地模型 —— 装新的先把旧的**全部**卸掉，
  // 不再按「装得下就共存」排 LRU（普通用户没有 24G，两颗模型同时占卡会把机器拖死；
  // 他自己的口径：「要承载那一个，就等这个跑完后卸载掉原来的，再装载那一个」）。
  const others = residents.filter((r) => r.model !== incoming.model).sort((a, b) => a.lastUsedAt - b.lastUsedAt)
  const evict = others.map((r) => r.model)
  const freed = others.reduce((n, r) => n + estVramBytes(r), 0)
  // freeVramBytes 拿得到（engine-vram）就按真值 + 即将卸掉的估算；拿不到退化成「整卡都是空的」
  const free =
    freeVramBytes != null && freeVramBytes >= 0
      ? freeVramBytes + freed
      : (opts.totalVramBytes ?? 0)
  return { evict, enough: free >= need, accounting: freeVramBytes != null ? 'engine-vram' : 'estimate' }
}

/** worker 进程退出后，后端对在途请求的统一收尾帧 */
export function workerDiedFrame(id: string): InprocFrame {
  return { id, type: 'error', code: 'WORKER_DIED', error: '内置加载器 worker 进程退出了（模型崩溃或被系统回收）。下一发请求会自动重拉一个新 worker。' }
}
