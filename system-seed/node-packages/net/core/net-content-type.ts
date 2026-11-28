import pathMod from 'node:path'

/**
 * net-content-type.ts — 「扩展名 → Content-Type」的**唯一**一份（2026-11-21 合并）。
 * 合并前盘上有三份：core-runtime-data.ts 的 MIME_BY_EXT（媒体集）、media-token.ts 的 EXT_TYPES（下载集）、
 * sys-server.ts 里 /itab 那一格局部 types（网页集）。逐键比对：**同名键零冲突**，只有覆盖不同
 * （媒体集缺网页/字体，网页集缺视频/音频，下载集缺 .ico/.bmp/字体）。
 * 合并 = 取三者的并集，所以这不是中性重构：原先靠 `|| 'application/octet-stream'` 兜底的键现在会拿到
 * 真实类型。具体翻哪些写在下面 FLIPS 那一节，锁钉的是「只此一份」+「并集行为」+「未知仍兜 octet-stream」。
 */
const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  // 图像（三份都有，值一致）
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bmp': 'image/bmp',
  // 视频 / 音频（来自媒体集与下载集）
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg', '.aac': 'audio/aac',
  // 文档 / 网页 / 字体（来自下载集与 /itab 那一格）
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
}

export const CONTENT_TYPE_FALLBACK = 'application/octet-stream'

export function contentTypeByExt(ext: string): string {
  return CONTENT_TYPE_BY_EXT[ext.toLowerCase()] || CONTENT_TYPE_FALLBACK
}

export function contentTypeOf(file: string): string {
  return contentTypeByExt(pathMod.extname(String(file)).toLowerCase())
}
