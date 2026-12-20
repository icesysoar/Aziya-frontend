/**
 * lib/comfy-media-url.ts — ComfyUI 媒体可渲染地址解析（纯函数，零 Vue / 零 fs）
 * ============================================================================
 * 复刻 ComfyUI 的「节点上就能看见图」这件事，第一步是**地址**：
 *   · ComfyUI 侧的图（input 目录的参考图 / output 目录的产物）→ 经 mock 代理 /view
 *     （渲染进程零直连 :8188，platform-04-1 V2 红线）；
 *   · 本应用资产库的图（出图产物登记后的 /api/assets/<id>）→ 直连 mock。
 *
 * 两条口径都必须带 token，且**只能走查询参数**：`<img>` 加载无法带 Authorization 头，
 * 不带即 401（2026-09-25 实测坑，与头像 resolveAvatarSrc / AssetSaveBoard 同口径）。
 *
 * 缩略图：ComfyUI /view 支持 `preview=<格式>;<质量>`（webp/jpeg），节点上只画缩略图时
 * 一律用它 —— 一张 4K 原图塞进 12 个节点会直接拖垮画布。放大查看才取原图。
 *
 * 住在 src/lib/ 共享层（2026-09-27 自 krea2-blueprint/preview/image-url.ts 上提）：
 * 第二个消费者 minimax-h3-blueprint 出现，按上条既定授权迁移；krea2 同步改 import。
 */
import { getHttpBase, buildConnectionConfig } from '../../../src/core-connection-config.ts'
/** ComfyUI 图所在目录（/view 的 type 参数取值域） */
export type ComfyImageDir = 'input' | 'output' | 'temp'

export interface ComfyImageRef {
  filename: string
  subfolder?: string
  type?: ComfyImageDir
}

/**
 * ComfyUI input 目录已有媒体（GET /api/comfy/inputs 的行结构）。
 * 类型住共享层（image-load / minimax MediaRefField 消费）；mock/comfy-inputs.ts 保持同构
 * （鸭子类型，不反向 import）。kind 为 mock 侧实际产出字段（image / video），鸭子可选。
 */
export interface ComfyInputImage {
  filename: string
  subfolder: string
  /** `子目录/文件名`（LoadImage widget 取值口径；选中后写回 widgetValues.file 的值） */
  value: string
  bytes: number
  mtime: string
  /** 媒体种类（mock 2026-09-27 起产出；旧响应无此字段 = 视为 image） */
  kind?: 'image' | 'video'
}

/** 代理前缀（与 comfyui-adapter 同源，禁直连 :8188） */
export const COMFY_PROXY = '/api/comfy/proxy'

/** 给 URL 追加 token 查询参数（已有同名参数则替换，避免重复拼接） */
export function withToken(url: string, token?: string): string {
  const u = String(url || '').trim()
  if (!u) return ''
  const tok = token ?? buildConnectionConfig().token ?? ''
  if (!tok) return u
  // 先摘掉旧 token（连同其分隔符），sep 按摘完后的串判断 —— 否则「?token=x」会被写成「&token=」
  const stripped = u.replace(/([?&])token=[^&]*/g, '$1').replace(/[?&]$/, '')
  const sep = stripped.includes('?') ? '&' : '?'
  return `${stripped}${sep}token=${encodeURIComponent(tok)}`
}

/** 相对路径 → 绝对（后端 httpBase 打头） */
export function absoluteUrl(url: string, httpBase?: string): string {
  const u = String(url || '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  const base = (httpBase || getHttpBase()).replace(/\/+$/, '')
  return `${base}${u.startsWith('/') ? '' : '/'}${u}`
}

/**
 * ComfyUI 图 → 可渲染地址（经 mock 代理）。
 * @param ref  { filename, subfolder?, type? }
 * @param opts.preview  'webp;60' 之类缩略图参数（节点缩略图必传；放大查看不传）
 */
export function comfyViewUrl(
  ref: ComfyImageRef,
  opts: { preview?: string; httpBase?: string; token?: string } = {},
): string {
  const name = String(ref?.filename || '').trim()
  if (!name) return ''
  const qs = new URLSearchParams({
    filename: name,
    subfolder: String(ref.subfolder || ''),
    type: String(ref.type || 'output'),
  })
  if (opts.preview) qs.set('preview', opts.preview)
  const url = absoluteUrl(`${COMFY_PROXY}/view?${qs.toString()}`, opts.httpBase)
  return withToken(url, opts.token)
}

/** 节点缩略图（ComfyUI 同款：webp 质量 60，宽度不吃原图） */
export function comfyThumbUrl(ref: ComfyImageRef, opts: { httpBase?: string; token?: string } = {}): string {
  return comfyViewUrl(ref, { ...opts, preview: 'webp;60' })
}

/**
 * 后端归档通道地址（2026-09-28 接管实测：input 预览第二通道）——
 * `/media/inputs/<平铺文件名>`，真相源 = data/media/inputs（§1.5 盘上文档优先）。
 * 上传双写成功后 data/ 必有文件 ⇒ 预览不依赖 ComfyUI 活着；带子目录的值不在归档集内
 *（归档平铺）⇒ 该类值走 ComfyUI /view 主通道、本通道作回落。
 */
export function archivedInputUrl(file: string, opts: { httpBase?: string; token?: string } = {}): string {
  const name = String(file || '').trim().replace(/\\/g, '/')
  if (!name || name.includes('/')) return ''
  return withToken(absoluteUrl(`/media/inputs/${encodeURIComponent(name)}`, opts.httpBase), opts.token)
}

/**
 * 输出归档通道（2026-10-26）：`/media/outputs/<文件名>`，真相源 = 移植引擎的 output 目录
 * （`resolveVideoOutputDir` 与引擎启动参数同一份解析 ⇒ 引擎写盘的文件这条通道必能取到，
 * **不依赖 ComfyUI 活着**）。用途 = 保存图像板块产物预览的**回落**：
 * 主通道仍是 ComfyUI /view（ComfyUI 跑着时它才是真源），本地引擎那一轮的产物只有本通道有。
 * 2026-10-28：允许一层子目录（`opts.subfolder`，或文件名里本来就带的 `video/xxx.mp4`）——
 * comfyUI 的 `filename_prefix` 就是可以带目录的，引擎按它写盘，而服务端那条路由也已按
 * 「有界相对路径 + 目录包含校验」供件。`.`/`..` 一律摘掉，与路由同一口径。
 */
export function archivedOutputUrl(file: string, opts: { httpBase?: string; token?: string; subfolder?: string } = {}): string {
  const segs = [String(opts.subfolder || ''), String(file || '')]
    .join('/')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
  if (!segs.length) return ''
  return withToken(absoluteUrl(`/media/outputs/${segs.map((s) => encodeURIComponent(s)).join('/')}`, opts.httpBase), opts.token)
}

/** 本应用资产库地址 → 可渲染地址（/api/assets/<id> 之类） */
export function assetSrc(url: string, opts: { httpBase?: string; token?: string } = {}): string {
  const abs = absoluteUrl(url, opts.httpBase)
  return withToken(abs, opts.token)
}

/**
 * `widgetValues.last_video`（三元组 / 裸文件名 / 空）→ 可播放地址。
 *
 * 两条通道必须分得清：本地引擎那一轮的产物在**我们自己的** output 目录（`local:true`）⇒
 * /media/outputs；其余走 ComfyUI /view。拿 /view 去取本地产物就是「跑成功了、刷新一次就没」。
 * 判据只此一处 —— 生成节点与保存视频节点两边的产物预览共读（2026-10-29 用户令：
 * 产物归「保存视频」，不再长在生成节点上）。
 */
export function lastVideoUrlOf(
  lastVideo: unknown,
  opts: { httpBase?: string; token?: string } = {},
): string {
  if (!lastVideo) return ''
  const lv = lastVideo as { filename?: unknown; subfolder?: unknown; type?: unknown; local?: unknown } | string
  const ref: ComfyImageRef =
    typeof lv === 'string'
      ? { filename: lv, type: 'output' }
      : {
          filename: String(lv.filename || ''),
          subfolder: String(lv.subfolder || ''),
          type: String(lv.type || 'output') as ComfyImageRef['type'],
        }
  if (!ref.filename) return ''
  if (typeof lv === 'object' && lv.local === true) {
    const u = archivedOutputUrl(ref.filename, { subfolder: ref.subfolder, httpBase: opts.httpBase, token: opts.token })
    if (u) return u
  }
  const u = comfyViewUrl(ref, { httpBase: opts.httpBase, token: opts.token })
  return u.startsWith('/') ? absoluteUrl(u, opts.httpBase) : u
}

/**
 * `子目录/文件名`（LoadImage widget 取值口径）→ /view 参数对。
 * 用户手填 / 下拉选中 / 上传回填三处都可能落到 widget，统一在这里拆。
 */
export function parseComfyFile(v: string, type: ComfyImageDir = 'input'): ComfyImageRef {
  const s = String(v || '').trim().replace(/\\/g, '/')
  const i = s.lastIndexOf('/')
  if (i < 0) return { filename: s, type }
  return { filename: s.slice(i + 1), subfolder: s.slice(0, i), type }
}

/**
 * 宽松解析（Board 侧的 widgetValues 可能存了不同形态）：
 * 资产 URL / 资产 id / ComfyUI 文件名（按 type 归类）→ 可渲染地址。
 * 无法解析返回 ''（调用方渲染空态占位，**不伪造图**）。
 */
export function resolvePreviewSrc(
  input: unknown,
  opts: { type?: ComfyImageDir; preview?: boolean; httpBase?: string; token?: string } = {},
): string {
  // 注意：这里的 preview 是「要不要缩略图」的布尔开关，不能透传给 comfyViewUrl
  // （那边是 'webp;60' 字符串参数）—— 只透传 httpBase/token 两个真参数。
  const pass = { httpBase: opts.httpBase, token: opts.token }
  if (!input) return ''
  if (typeof input === 'object') {
    const r = input as Record<string, unknown>
    const file = String(r.filename || r.file || r.name || '').trim()
    if (file) {
      const ref: ComfyImageRef = {
        filename: file,
        subfolder: String(r.subfolder || ''),
        type: (String(r.type || opts.type || 'input') as ComfyImageDir),
      }
      return opts.preview === false ? comfyViewUrl(ref, pass) : comfyThumbUrl(ref, pass)
    }
    const url = String(r.url || r.assetId || r.asset || '').trim()
    return url ? assetSrc(url.startsWith('/api/assets/') ? url : `/api/assets/${url}`, pass) : ''
  }
  const v = String(input).trim()
  if (!v) return ''
  if (/^https?:\/\//i.test(v) || v.startsWith('/api/')) return assetSrc(v, pass)
  // 裸文件名 → 按 ComfyUI 目录解释
  const ref: ComfyImageRef = { filename: v, type: opts.type || 'input' }
  return opts.preview === false ? comfyViewUrl(ref, pass) : comfyThumbUrl(ref, pass)
}
