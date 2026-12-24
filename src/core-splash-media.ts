/**
 * core-splash-media.ts — 启动屏可替换媒体的唯一真相源
 * ============================================================================
 * 用户后续只需把 `splash.png` / `.gif` / `.mp4` 等放进 `<userData>/splash/`，
 * 下次启动即自动替换启动屏上半部的默认「logo + 渐变底」。
 *
 * 安全边界（与 aziya-package: 同口径）：
 *   ① 只读协议 `aziya-splash:` 只映射 `<userData>/splash` 这一格；
 *   ② 只接受 SPLASH_MEDIA_NAMES 白名单里的文件名，`..` / 绝对路径 / 别的目录一律 403；
 *   ③ 只 GET / HEAD，其余 405；不解释代码，只发图片与视频字节。
 */
import fs from 'node:fs'
import path from 'node:path'

export const SPLASH_MEDIA_DIRNAME = 'splash'
export const SPLASH_MEDIA_NAMES = [
  'splash.png', 'splash.jpg', 'splash.jpeg', 'splash.gif', 'splash.webp', 'splash.mp4', 'splash.webm',
] as const

export interface SplashMedia {
  name: string
  ext: string
  kind: 'image' | 'video'
  url: string
  mime: string
}

export function splashMediaMime(name: string): string {
  switch (path.extname(name).toLowerCase()) {
    case '.png': return 'image/png'
    case '.jpg':
    case '.jpeg': return 'image/jpeg'
    case '.gif': return 'image/gif'
    case '.webp': return 'image/webp'
    case '.mp4': return 'video/mp4'
    case '.webm': return 'video/webm'
    default: return 'application/octet-stream'
  }
}

export function splashMediaKind(name: string): 'image' | 'video' {
  return /\.(mp4|webm)$/i.test(name) ? 'video' : 'image'
}

/** 按白名单顺序找第一份存在的媒体；没有就返回 null（渲染层保留默认 logo + 渐变底） */
export function resolveSplashMedia(userDataDir: string): SplashMedia | null {
  const dir = path.join(userDataDir, SPLASH_MEDIA_DIRNAME)
  for (const name of SPLASH_MEDIA_NAMES) {
    const abs = path.join(dir, name)
    try {
      if (!fs.statSync(abs).isFile()) continue
    } catch {
      continue
    }
    return {
      name,
      ext: path.extname(name).toLowerCase(),
      kind: splashMediaKind(name),
      url: `aziya-splash:/${name}`,
      mime: splashMediaMime(name),
    }
  }
  return null
}

/** 解析 `aziya-splash:/splash.png` 这类请求；路径穿越与非白名单一律拒 */
export function resolveSplashRequest(
  root: string,
  url: string,
  method: string,
): { ok: true; abs: string; mime: string } | { ok: false; status: number; reason: string } {
  if (method !== 'GET' && method !== 'HEAD') {
    return { ok: false, status: 405, reason: 'method not allowed' }
  }
  let name: string
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'aziya-splash:') {
      return { ok: false, status: 400, reason: 'bad scheme' }
    }
    // Electron 把 `aziya-splash:/splash.png` 规范化成 `aziya-splash://splash.png/`（standard scheme）：
    // 文件名可能落在 hostname 上，pathname 只剩 `/`。两种形态都取，随后统一走文件名白名单。
    const seg = parsed.pathname.replace(/^\/+/, '')
    name = decodeURIComponent(seg ? (seg.split('/').pop() || '') : parsed.hostname)
  } catch {
    return { ok: false, status: 400, reason: 'bad url' }
  }
  // 白名单比对（小写全等），顺带挡掉 .. / 反斜杠 / 子目录
  const lower = name.toLowerCase()
  if (!(SPLASH_MEDIA_NAMES as readonly string[]).includes(lower)) {
    return { ok: false, status: 403, reason: 'forbidden' }
  }
  return { ok: true, abs: path.join(root, lower), mime: splashMediaMime(lower) }
}
