/**
 * comfy-output-refs.ts — 「这一颗交回了哪几张图」的唯一解析口（）
 * ============================================================================
 * 为什么要单独一片叶子：ComfyUI 把产物画在**节点自己身上**是一件通用机制，不是 SaveImage 的专属代码 ——
 * 凭据：`nodes.py:1727` 交回的是 `{"ui": {"images": results}, "result": (images,)}`，
 * 而前端 `litegraphService.ts:520/627` 对**每个**注册节点都挂 `addDrawBackgroundHandler`，
 * 产物由 `nodeOutputStore` 统一取。我们的对等物就是这个叶子 + 壳里那一条渲染。
 *
 * 我们这一侧的结果表里，图像类产物的写法有三种并存（都是历史形状，不是谁写错了）：
 *   · 复刻/通用件的出口三元组 `{filename, subfolder, type}`（`media-io/save-image` 的 `images_out`）；
 *   · 裸文件名字符串（`qwen21/edit-flow` 的 `IMAGE` = `QW21-20261001_00001_.png`）；
 *   · 上面两种的**数组**（一次出多张 / batch）。
 * 三处各写一份「怎么认图」就会有一处漏一种 —— 而漏的那种在界面上是**空白**，不是报错。
 */
import { parseComfyFile, type ComfyImageRef, type ComfyImageDir } from './comfy-media-url.ts'
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i
/** 端口名里带这些词的优先当图像出口读（只是加速判断，不是必要条件 —— 裸文件名也认） */
const IMAGE_PORT = /^(images?|image_out|images_out|IMAGE|img|output_image|结果图)$/i

export function looksLikeImage(v: unknown): boolean {
  if (typeof v === 'string') return IMAGE_EXT.test(v.trim())
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return Boolean(String(o.filename || '').trim() && IMAGE_EXT.test(String(o.filename)))
  }
  return false
}

/** 一条值 → 若干产物引用（认不出就交空数组，不猜、不造文件名）。 */
export function refsOfValue(v: unknown, dir: ComfyImageDir = 'output'): ComfyImageRef[] {
  const list = Array.isArray(v) ? v : [v]
  const out: ComfyImageRef[] = []
  for (const x of list) {
    if (typeof x === 'string') {
      const s = x.trim()
      if (s && IMAGE_EXT.test(s)) out.push(parseComfyFile(s, dir))
      continue
    }
    if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>
      const file = String(o.filename || '').trim()
      if (file && IMAGE_EXT.test(file)) {
        out.push({
          filename: file,
          subfolder: String(o.subfolder || ''),
          type: (String(o.type || dir) as ComfyImageDir),
        })
      }
    }
  }
  return out
}

/**
 * 从一颗节点的执行结果里取出图像类产物。
 * `max` 是**展示**上限（调用方给），不是识别上限：认得出 5 张就报 5 张，
 * 只是界面摆前 `max` 张并说「还有 N 张」—— 静默截断会让人以为这一轮只出了一张。
 */
export function imageRefsFromResult(
  out: Record<string, unknown> | undefined | null,
  opts: { max?: number; dir?: ComfyImageDir } = {},
): { refs: ComfyImageRef[]; total: number } {
  const dir = opts.dir || 'output'
  const all: ComfyImageRef[] = []
  if (out && typeof out === 'object') {
    // 图像端口名优先，其余端口也扫（裸文件名出现在任何端口值里都是产物，不能只认名字）
    const entries = Object.entries(out).sort(([a], [b]) => (IMAGE_PORT.test(a) ? -1 : 0) - (IMAGE_PORT.test(b) ? -1 : 0))
    for (const [, value] of entries) {
      const found = refsOfValue(value, dir)
      for (const r of found) if (!all.some((x) => x.filename === r.filename && x.subfolder === r.subfolder)) all.push(r)
    }
  }
  const cap = Number(opts.max)
  const limit = cap > 0 ? cap : all.length
  return { refs: all.slice(0, limit), total: all.length }
}
