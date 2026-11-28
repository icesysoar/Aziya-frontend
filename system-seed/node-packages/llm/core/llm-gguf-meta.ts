/**
 * gguf-meta.ts —— 从 GGUF 头里读架构参数，算出**每 token 真实 KV 字节数**（唯一算法）
 * ============================================================================
 * 2026-11-07 用户裁定：显存估算原来的 `KV_BYTES_PER_TOKEN = 512` 把 KV 低估了一到两个数量级
 * （9B 在 256K 下实测溢出到内存），必须按模型架构算：
 *
 *   kvBytesPerToken = 层数 × KV 头数 × (key_length + value_length) × 2(F16 缓存)
 *
 * `key_length/value_length` 已经是 K/V 各自的维度（两者相加才是 K+V）；别再多乘一次 2。
 *
 * `head_dim` 取 GGUF 的 `attention.key_length/value_length`；缺这两键才退回
 * `embedding_length / head_count`（GQA 下 key_length 与 embedding/head 通常一致）。
 * KV 缓存默认 F16（llama.cpp 不指定 `--cache-type-k/v` 就是 f16）——2 字节。
 *
 * 读法只读头部 KV 区，**不整档读**：字符串/数字数组按长度跳过（tokenizer 那几个大数组
 * 能有上百万条），所以 7 GB 的档也只花几十毫秒。元数据缺字段就返回 null，调用方退回
 * 保守常数（见 llama-inproc-protocol.ts），绝不拿假系数当真。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// 缺省窗口口径的唯一来源（256K）：这里只引用，不再写第二个数
import { DEFAULT_LOCAL_CONTEXT_TOKENS } from './llm-provider-models.ts'
// 「留空目标 = min(缺省, GGUF 窗口)」的唯一实现（2026-11-07 收拢到 lib/context-window.ts）
import { localContextTarget } from '../../../src/core-context-window.ts'
export interface GgufKvMeta {
  architecture: string
  blockCount: number
  headCount: number
  /** 标量型 `attention.head_count_kv`；数组型（逐层声明）时这里是 0，值在 `headCountKvArray` */
  headCountKv: number
  keyLength: number
  valueLength: number
  embeddingLength: number
  contextLength: number
  /** 混合注意力（如 qwen35）：每 N 层里只有 1 层带随 token 增长的 KV cache，其余是递归状态 */
  fullAttentionInterval: number
  /**
   * 数组型 `attention.head_count_kv`（2026-11-07 用户实测：qwen3.6-27b 是 `ARRAY[64]`，
   * 64 层里 16 层各 4 个 KV 头，其余为 0）。0 = 该层没有随 token 增长的 KV。
   */
  headCountKvArray?: number[]
  /** MLA（GLM 系）：压缩后的 K 维（`attention.key_length_mla`，已含 rope），V 不存在 */
  keyLengthMla?: number
  /** MLA 的潜向量秩（`attention.kv_lora_rank`），仅在缺 `key_length_mla` 时兜底 */
  kvLoraRank?: number
}

const GGUF_MAGIC = 'GGUF'
// 单次读块：4 MB。tokenizer 的字符串数组能轻松超过这个数，跳过逻辑不依赖它。
const CHUNK = 4 << 20

class Reader {
  private fd: number
  private base = 0
  private buf: Buffer = Buffer.alloc(0)
  constructor(path: string) { this.fd = fs.openSync(path, 'r') }
  private ensure(n: number): void {
    if (this.buf.length >= n) return
    const size = Math.max(n, CHUNK)
    const b = Buffer.alloc(size)
    const got = fs.readSync(this.fd, b, 0, size, this.base)
    this.buf = b.subarray(0, got)
    if (this.buf.length < n) throw new Error('GGUF 元数据提前结束')
  }
  read(n: number): Buffer {
    if (n > CHUNK) throw new Error('GGUF 字符串超长')
    this.ensure(n)
    const out = this.buf.subarray(0, n)
    this.buf = this.buf.subarray(n)
    this.base += n
    return out
  }
  /** 只跳不读：tokenizer 的大数组不该进内存 */
  skip(n: number): void {
    if (n <= this.buf.length) { this.buf = this.buf.subarray(n); this.base += n; return }
    this.base += n
    this.buf = Buffer.alloc(0)
  }
  u32(): number { return this.read(4).readUInt32LE(0) }
  u64(): number { return Number(this.read(8).readBigUInt64LE(0)) }
  str(): string { const n = this.u64(); return n ? this.read(n).toString('utf8') : '' }
  close(): void { try { fs.closeSync(this.fd) } catch { /* 关不掉就算了 */ } }
}

const SCALAR_BYTES: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }

function readScalar(r: Reader, type: number): unknown {
  switch (type) {
    case 0: return r.read(1).readUInt8(0)
    case 1: return r.read(1).readInt8(0)
    case 2: return r.read(2).readUInt16LE(0)
    case 3: return r.read(2).readInt16LE(0)
    case 4: return r.u32()
    case 5: return r.read(4).readInt32LE(0)
    case 6: return r.read(4).readFloatLE(0)
    case 7: return r.read(1).readUInt8(0) !== 0
    case 8: return r.str()
    case 10: return r.u64()
    case 11: return Number(r.read(8).readBigInt64LE(0))
    case 12: return r.read(8).readDoubleLE(0)
    default: throw new Error(`未知 GGUF 标量类型 ${type}`)
  }
}

/** 读头部 KV（标量 + 小型数值数组；其它数组整段跳过）。文件不是 GGUF 或读坏了一律 null。 */
export function readGgufKvMeta(path: string): GgufKvMeta | null {
  const r = new Reader(path)
  try {
    if (r.read(4).toString('ascii') !== GGUF_MAGIC) return null
    r.u32() // version
    r.u64() // tensor_count
    const kvCount = r.u64()
    const kv: Record<string, unknown> = {}
    for (let i = 0; i < kvCount; i++) {
      const key = r.str()
      const type = r.u32()
      if (type === 9) {
        const elem = r.u32()
        const n = r.u64()
        if (elem === 8) {
          for (let j = 0; j < n; j++) { const len = r.u64(); r.skip(len) }
        } else {
          const sz = SCALAR_BYTES[elem]
          if (!sz) throw new Error(`未知 GGUF 数组元素类型 ${elem}`)
          // 只有小的**数值**数组要留（逐层参数 `head_count_kv` 这类，最多几百个）；
          // tokenizer 那种上百万条的数组照旧整段跳过，绝不进内存。
          // 2026-11-07 用户实测：qwen3.6-27b 的 KV 头就是数组，跳过它等于退回 head_count（高估 6 倍）。
          if (n <= 4096 && elem !== 7 && elem !== 12) {
            const out: number[] = []
            for (let j = 0; j < n; j++) out.push(Number(readScalar(r, elem)) || 0)
            kv[key] = out
          } else {
            r.skip(sz * n)
          }
        }
        continue
      }
      kv[key] = readScalar(r, type)
    }
    const arch = String(kv['general.architecture'] || '')
    const num = (k: string): number => {
      const v = kv[k]
      if (typeof v === 'number' && Number.isFinite(v)) return v
      if (!arch) return 0
      // 架构前缀（llama./qwen35./qwen2.…）由 GGUF 自己声明
      const alt = kv[`${arch}.${k}`]
      return typeof alt === 'number' && Number.isFinite(alt) ? alt : 0
    }
    const arr = (k: string): number[] => {
      const v = kv[k] ?? (arch ? kv[`${arch}.${k}`] : undefined)
      if (!Array.isArray(v)) return []
      return v.map((x) => Math.trunc(Number(x) || 0)).filter((x) => x > 0)
    }
    return {
      architecture: arch,
      blockCount: num('block_count'),
      headCount: num('attention.head_count'),
      headCountKv: num('attention.head_count_kv'),
      keyLength: num('attention.key_length'),
      valueLength: num('attention.value_length'),
      embeddingLength: num('embedding_length'),
      contextLength: num('context_length'),
      fullAttentionInterval: num('full_attention_interval'),
      headCountKvArray: arr('attention.head_count_kv'),
      keyLengthMla: num('attention.key_length_mla'),
      kvLoraRank: num('attention.kv_lora_rank'),
    }
  } catch {
    return null
  } finally {
    r.close()
  }
}

/**
 * 真实每 token KV 字节数。缺 `block_count` / `head_dim` 就返回 null（没有可信系数），
 * 缺 `head_count_kv` 按 `head_count` 算（=不假设 GQA，偏大，保守）。
 *
 * 2026-11-07 实测修正（9B / qwen35）：`qwen35.full_attention_interval=4` ⇒ 32 层里只有 8 层
 * 是 full attention，其余 24 层是 SSM 递归（状态与上下文长度无关）。实测 112K 的 KV 增量
 * 恰为 3,584 MiB = 114688 × 32 KiB，与此处系数一致。漏了 interval 会把 KV 高估 4 倍
 * （旧值 128 KiB/token 就是这么来的）。读不到 interval 时按全层算 —— 偏大是保守方向。
 */
export function kvBytesPerTokenFromMeta(meta: GgufKvMeta | null): number | null {
  if (!meta) return null
  const layers = Math.trunc(meta.blockCount)
  if (layers <= 0) return null
  /**
   * MLA（GLM 系，2026-11-07 用户实测）：KV cache 只剩压缩后的 K 潜向量，**没有 V**。
   * 按 `head_count × (key+value)` 算会把 GLM-4.7 Flash 的 47 层算成 940 KiB/token（高了 18 倍）；
   * 真值是 `层数 × key_length_mla × 2B`（576 已含 rope）≈ 52.9 KiB/token。
   */
  const mlaDim = Math.trunc(Number(meta.keyLengthMla) || 0) || Math.trunc(Number(meta.kvLoraRank) || 0)
  if (mlaDim > 0) return layers * mlaDim * 2
  /**
   * 数组型 `head_count_kv`（qwen3.6-27b）：逐层头数**求和**才是真正带 KV 的头数。
   * 数组里的 0 本身已经表达了「这一层没有 full attention」，所以**不再**按
   * `full_attention_interval` 除一次（那会把 64 KiB 算成 16 KiB，低 4 倍）。
   * 旧写法把整个数组跳过、退回 `head_count`（64），高估 6 倍。
   */
  const headArr = Array.isArray(meta.headCountKvArray) ? meta.headCountKvArray : []
  const keyLen = meta.keyLength > 0 ? meta.keyLength : (meta.embeddingLength > 0 && meta.headCount > 0 ? Math.trunc(meta.embeddingLength / meta.headCount) : 0)
  const valLen = meta.valueLength > 0 ? meta.valueLength : keyLen
  if (keyLen <= 0) return null
  if (headArr.length) {
    // 数组型：Σ头数已经是「所有层加起来」的量，直接乘每头字节，**不再乘层数**
    const totalHeads = headArr.reduce((a, b) => a + Math.trunc(Number(b) || 0), 0)
    return totalHeads > 0 ? totalHeads * (keyLen + valLen) * 2 : null
  }
  const kvHeads = Math.trunc(meta.headCountKv) > 0 ? Math.trunc(meta.headCountKv) : Math.trunc(meta.headCount)
  if (kvHeads <= 0) return null
  // 标量型 + 混合注意力（qwen35）：每 interval 层里只有 1 层是 full attention
  const interval = Math.trunc(meta.fullAttentionInterval)
  const kvLayers = interval > 0 && interval < layers ? Math.floor(layers / interval) : layers
  if (kvLayers <= 0) return null
  return kvLayers * kvHeads * (keyLen + valLen) * 2
}

/** 按档读一次；结果按路径缓存（同一颗反复载入不必重扫头部）。 */
const cache = new Map<string, { size: number; mtimeMs: number; coef: number | null; ctx: number; arch: string }>()

function metaOfFile(path: string): { coef: number | null; ctx: number; arch: string } | null {
  try {
    const st = fs.statSync(path)
    const hit = cache.get(path)
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return { coef: hit.coef, ctx: hit.ctx, arch: hit.arch }
    const meta = readGgufKvMeta(path)
    const rec = {
      coef: kvBytesPerTokenFromMeta(meta),
      ctx: meta && meta.contextLength > 0 ? Math.trunc(meta.contextLength) : 0,
      arch: String(meta?.architecture || ''),
    }
    cache.set(path, { size: st.size, mtimeMs: st.mtimeMs, ...rec })
    return rec
  } catch {
    return null
  }
}

export function kvBytesPerTokenOfFile(path: string): number | null {
  return metaOfFile(path)?.coef ?? null
}

/**
 * 这颗 GGUF 自带的上下文长度（`<arch>.context_length`），读不到返回 0。
 * 它是这颗模型的**上限**：设置留空时按 256K 走，但不会超过这里声明的值。
 */
export function ggufContextLengthOfFile(path: string): number {
  return metaOfFile(path)?.ctx ?? 0
}

/** 这颗 GGUF 声明的架构名（`general.architecture`，如 `qwen35moe` / `glm4moelite`），读不到返回 ''。 */
export function ggufArchOfFile(path: string): string {
  return metaOfFile(path)?.arch ?? ''
}

/** 留空时的缺省目标窗口：口径住 lib/provider-models.ts（256K），这里只引用，不再写第二个数 */

/**
 * 显存里必须留出的余量（2026-11-07 用户口径「留出计算缓冲，别贴着显存边缘」）：
 * 2 GiB 给 llama.cpp 的 compute buffer / 临时张量 / CUDA 上下文，
 * 另 1.5 GiB 给 Windows 桌面与驱动常驻（实测 24564 MiB 的 4090 空闲可用约 23046 MiB）。
 * 按「总显存」算而不按「当前空闲」算：summary 会在模型驻留时被反复拉，用空闲值会让
 * 同一颗模型一会儿显示 256K、一会儿显示被降，界面自相矛盾。
 */
export const LOCAL_COMPUTE_RESERVE_BYTES = 3584 * 1024 * 1024

/** 自动降窗口时的对齐粒度（1K）；降不到这个量级就宁可原样试、让引擎自己的显存闸拒绝 */
const CTX_STEP = 1024

export interface LocalCtxPlan {
  /** 实际要下发给引擎的窗口 */
  ctx: number
  /** 设置里填的值（0 = 留空） */
  explicit: number
  /** 留空时的目标值 = min(256K, GGUF 自带 context_length) */
  wanted: number
  /** 是否因为显存装不下而自动降 */
  downscaled: boolean
  kvBytesPerToken: number | null
  fileBytes: number
  budgetBytes: number
  /** 一句话说清「实际生效是多少、为什么」——日志与界面共用这一句 */
  reason: string
  /** 架构不被当前引擎支持时 = 这颗的架构名（此时 reason 只说「不支持」，一个字都不提降档） */
  unsupportedArch?: string
}

/**
 * 「这颗本地模型实际该用多大的窗口」的**唯一裁定口**（2026-11-07 用户口径）：
 *
 * 1. 用户填了值 ⇒ **完全以填的为准**，装不下也照填不误（绝不偷偷改用户填的数）；
 * 2. 留空 ⇒ 先按 256K 估算（且不超过 GGUF 自带的 context_length）；
 *    - 装得下：就用这个值；
 *    - 装不下：按「总显存 − 权重文件 − 2 GiB 计算缓冲」反推这颗真正跑得起来的上限，
 *      按 1K 对齐后使用，并在 `reason` 里写明降了多少、为什么降。
 *
 * `budgetBytes` 传 0/缺省 = 显存判不出来 ⇒ 不降（交给引擎自己的显存闸说话，别拿猜的数骗人）。
 * 纯本地判据：只 stat 一次 + 读缓存的 GGUF 头，不 exec、不启进程。
 */
export function planLocalContext(opts: {
  filePath: string
  explicit?: number
  budgetBytes?: number
  reserveBytes?: number
  defaultTokens?: number
}): LocalCtxPlan {
  let fileBytes = 0
  try { fileBytes = fs.statSync(opts.filePath).size } catch { fileBytes = 0 }
  const kvBytesPerToken = kvBytesPerTokenOfFile(opts.filePath)
  const ggufCtx = ggufContextLengthOfFile(opts.filePath)
  const explicit = Math.max(0, Math.trunc(Number(opts.explicit) || 0))
  const budgetBytes = Math.max(0, Math.trunc(Number(opts.budgetBytes) || 0))
  const reserveBytes = opts.reserveBytes != null ? Math.max(0, Math.trunc(Number(opts.reserveBytes) || 0)) : LOCAL_COMPUTE_RESERVE_BYTES
  const defaultTokens = Math.max(0, Math.trunc(Number(opts.defaultTokens) || 0)) || DEFAULT_LOCAL_CONTEXT_TOKENS
  const base = { explicit, kvBytesPerToken, fileBytes, budgetBytes }

  // ⓪ 引擎不认这个架构 ⇒ 这颗**根本载不进来**，跟显存够不够无关：
  // 别报「自动降到 X tok」（用户会以为能跑），直说需要升级 llama.cpp。
  const arch = ggufArchOfFile(opts.filePath)
  if (archSupportedByEngine(arch) === false) {
    const ctx = localContextTarget(explicit, ggufCtx, defaultTokens)
    return { ...base, ctx, wanted: ctx, downscaled: false, unsupportedArch: arch, reason: `当前引擎不支持该模型架构（${arch}），需要升级 llama.cpp 才能加载` }
  }

  // ① 用户填了 ⇒ 一个字都不改
  if (explicit > 0) {
    return { ...base, ctx: explicit, wanted: explicit, downscaled: false, reason: `按设置里填的 ${explicit} tok 使用` }
  }

  // ② 留空 ⇒ 256K，且不超过这颗 GGUF 自己声明的训练窗口
  const wanted = localContextTarget(explicit, ggufCtx, defaultTokens)
  const capNote = ggufCtx > 0 && ggufCtx < defaultTokens ? `（GGUF 自带窗口只有 ${ggufCtx}，不越过它）` : ''
  if (!kvBytesPerToken || kvBytesPerToken <= 0 || budgetBytes <= 0) {
    return { ...base, ctx: wanted, wanted, downscaled: false, reason: `留空 ⇒ 按 ${wanted} tok（256K 缺省${capNote}；显存/KV 系数判不出，未做自动降）` }
  }
  const usable = budgetBytes - fileBytes - reserveBytes
  const maxCtx = Math.floor(usable / kvBytesPerToken)
  if (maxCtx >= wanted) {
    return { ...base, ctx: wanted, wanted, downscaled: false, reason: `留空 ⇒ 按 ${wanted} tok（256K 缺省${capNote}；权重 ${mib(fileBytes)} + KV ${mib(wanted * kvBytesPerToken)} + 缓冲 ${mib(reserveBytes)} ≤ ${mib(budgetBytes)}）` }
  }
  const ctx = maxCtx >= CTX_STEP ? Math.floor(maxCtx / CTX_STEP) * CTX_STEP : 0
  if (ctx <= 0) {
    // 连 1K 都装不下：原样下发，让引擎的显存闸把「装不下」如实报给用户（不在这里假装降成 0）
    return { ...base, ctx: wanted, wanted, downscaled: false, reason: `留空 ⇒ 按 ${wanted} tok；但这颗权重 ${mib(fileBytes)} 已超过可用显存 ${mib(budgetBytes)}，窗口降不下来（需换更小的量化档）` }
  }
  return {
    ...base, ctx, wanted, downscaled: true,
    reason: `留空 ⇒ 先按 ${wanted} tok；这颗装不下，自动降到 ${ctx} tok（权重 ${mib(fileBytes)} + KV ${mib(ctx * kvBytesPerToken)} + 缓冲 ${mib(reserveBytes)} ≤ ${mib(budgetBytes)}）`,
  }
}

function mib(bytes: number): string {
  return `${Math.round((Number(bytes) || 0) / 1048576)} MiB`
}

// ── 引擎支持的架构名：唯一来源是包里那枚 llama.cpp 动态库，代码里不维护白名单 ──────
// 2026-11-07 用户指出：GLM-4.7 Flash 的提示写着「自动降到 54272 tok」，可这颗**不是显存不够**，
// 是引擎根本不认 `glm4moelite` —— 填多少都载不进来，那句降档数会让用户以为能跑。
// 所以先问「引擎认不认这个架构」，不认就只说「不支持」，不再算降档数。
// 读法：拿这颗 GGUF 的 `general.architecture` 去动态库里找**独立成串**的同名标识 ——
// 引擎认哪个架构，二进制里就一定留着那个名字的字面量；找不到 = 不认。升级引擎后自动跟上，不改代码。

let engineBinCache: { at: number; paths: string[] } | null = null
let engineBufCache: { key: string; buf: Buffer } | null = null

/** 引擎二进制（cuda 优先）与其字节；同一枚文件按 path+size+mtime 缓存，避免每次 summary 都重读 8MB */
function engineBinary(): { path: string; buf: Buffer } | null {
  const p = engineBinaryPaths()[0]
  if (!p) return null
  try {
    const st = fs.statSync(p)
    const key = `${p}|${st.size}|${st.mtimeMs}`
    if (engineBufCache && engineBufCache.key === key) return { path: p, buf: engineBufCache.buf }
    const buf = fs.readFileSync(p)
    engineBufCache = { key, buf }
    return { path: p, buf }
  } catch {
    return null
  }
}

function engineBinaryPaths(): string[] {
  const now = Date.now()
  if (engineBinCache && now - engineBinCache.at < 30_000) return engineBinCache.paths
  const roots: string[] = []
  try { roots.push(path.resolve(fileURLToPath(new URL('../../', import.meta.url))) ) } catch { /* 打包后可能取不到 */ }
  roots.push(process.cwd())
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, depth + 1)
      else if (/llama.*\.(dll|so|dylib)$/i.test(e.name)) found.push(p)
    }
  }
  for (const root of new Set(roots)) {
    walk(path.join(root, 'node_modules', '@node-llama-cpp'), 1)
  }
  // 只认「带版本号的那枚引擎」（llama.cuda.v0.7.0.dll / llama.v0.7.0.dll 这一族）：
  // 旁边的 llama-common.dll 是共享辅助库，里面根本没有架构表，拿它判会全员「不支持」。
  const versioned = /v\d+\.\d+\.\d+\.(dll|so|dylib)$/i
  found.sort((a, b) => {
    const va = versioned.test(a) ? 0 : 1
    const vb = versioned.test(b) ? 0 : 1
    if (va !== vb) return va - vb
    return (/cuda/i.test(a) ? 0 : 1) - (/cuda/i.test(b) ? 0 : 1)
  })
  engineBinCache = { at: now, paths: found }
  return found
}

/** 引擎实际认不认这个架构名：去动态库里找「独立成串」的同名标识；读不到引擎二进制返回 null = 判不了 */
export function archSupportedByEngine(arch: string): boolean | null {
  const a = String(arch || '').trim().toLowerCase()
  if (!a || a.length > 40) return null
  const bin = engineBinary()
  if (!bin) return null
  const needle = Buffer.from(a, 'ascii')
  const isNameChar = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x5f
  let at = bin.buf.indexOf(needle)
  while (at >= 0) {
    const before = at > 0 ? bin.buf[at - 1] : 0
    const after = at + needle.length < bin.buf.length ? bin.buf[at + needle.length] : 0xff
    // 独立成串：左边不是名字字符、右边就是串尾 NUL（llama.cpp 的架构表就是这批字面量）
    if (!isNameChar(before) && after === 0) return true
    at = bin.buf.indexOf(needle, at + 1)
  }
  return false
}
