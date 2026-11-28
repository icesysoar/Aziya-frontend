/**
 * package-protocol.ts —— `aziya-package://` 那枚只读协议的路径判定（，纯函数）。
 * 为什么单独一叶：这一段是**安全边界**（渲染层要从盘上取可执行代码），必须能在 vitest 里逐条打穿，
 * 而不是等真装真起才发现"越权没拦"。Electron 那一侧只剩两件事：注册协议、把这里的结果读成 Response。
 * 四条判据：① 只 GET；② 只准落在包根之内（`..`、绝对路径、别的盘一律拒）；
 * ③ 只放包入口与静态资源扩展名，其余连读都不读；④ 坏百分号编码当场拒。
 */
import path from 'path'
export type PackageRequest =
  | { ok: true; abs: string; rel: string; ext: string }
  | { ok: false; status: number; reason: string }

/** 协议允许出去的入口、元数据与静态资源类型。 */
export const PACKAGE_FILE_EXTS = [
  '.mjs', '.js', '.json', '.css',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.mp3', '.wav', '.ogg', '.mp4', '.webm', '.pdf', '.wasm',
]

const CONTENT_TYPES: Record<string, string> = {
  '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.wasm': 'application/wasm',
}

export function packageContentType(ext: string): string {
  return CONTENT_TYPES[String(ext || '').toLowerCase()] || 'application/octet-stream'
}

/**
 * `aziya-package://<slug>/index.mjs` 这种标准 URL 里，第一段会被解析成 host（standard scheme 的语义），
 * 所以相对路径 = host + '/' + pathname。两种写法（带 host 与只带路径）都吃，判据不变。
 */
export function resolvePackageRequest(root: string, rawUrl: string, method = 'GET'): PackageRequest {
  if (String(method).toUpperCase() !== 'GET') return { ok: false, status: 405, reason: 'method not allowed' }
  const absRoot = path.resolve(root)
  let rel: string
  try {
    const u = new URL(rawUrl)
    rel = decodeURIComponent((u.host ? u.host + '/' : '') + u.pathname.replace(/^\/+/, ''))
  } catch {
    return { ok: false, status: 400, reason: 'bad url' }
  }
  if (!rel) return { ok: false, status: 400, reason: 'empty path' }
  const abs = path.resolve(absRoot, rel)
  if (abs !== absRoot && !abs.startsWith(absRoot + path.sep)) return { ok: false, status: 403, reason: '越出包根' }
  const ext = path.extname(abs).toLowerCase()
  if (!PACKAGE_FILE_EXTS.includes(ext)) return { ok: false, status: 415, reason: '不支持的文件类型 ' + (ext || '(无扩展名)') }
  return { ok: true, abs, rel, ext }
}
