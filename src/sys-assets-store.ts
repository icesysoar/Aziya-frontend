/**
 * assets-store.ts — 生成产物登记最小版（platform-04-1 V3）
 * ============================================================================
 * 04-4 media-assets 归位前的最小实现（MS-5 v3.0 裁定「产物落 data/assets/」随
 * 本卡）：POST {name,dataBase64} → 落盘 data/assets/ → {assetId,url}；
 * GET /api/assets/<file> 读字节。独立成模块 = 可单测（路径安全/扩展名白名单/
 * base64 往返都在这层断言，server.ts 只做接线）。
 */

import fs from 'node:fs'
import path from 'node:path'
export const MAX_ASSET_BYTES = 20 * 1024 * 1024

const ASSET_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
  '.json': 'application/json',
}

/** 只取 basename + 扩展名白名单，杜绝 `..`/绝对路径/奇字节进文件名 */
function sanitizeAssetName(name: unknown): { file: string; ext: string } | null {
  const raw = String(name ?? '')
  const base = path.basename(raw).replace(/[^\w.\-一-鿿]/g, '_')
  const extMatch = base.match(/(\.[A-Za-z0-9]+)$/)
  if (!extMatch) return null
  const ext = extMatch[1].toLowerCase()
  if (!ASSET_MIME[ext]) return null
  const stem = base.slice(0, base.length - extMatch[1].length).slice(0, 80) || 'asset'
  return { file: `${stem}${ext}`, ext }
}

export interface AssetSaveResult {
  ok: boolean
  assetId?: string
  url?: string
  bytes?: number
  error?: string
}

export function saveAsset(rootDir: string, name: unknown, dataBase64: unknown, now = Date.now()): AssetSaveResult {
  const clean = sanitizeAssetName(name)
  if (!clean) return { ok: false, error: 'bad_name（缺白名单扩展名或非法名）' }
  const b64 = String(dataBase64 ?? '')
  if (!b64) return { ok: false, error: 'empty_data' }
  let buf: Buffer
  try {
    buf = Buffer.from(b64, 'base64')
  } catch {
    return { ok: false, error: 'bad_base64' }
  }
  if (!buf.length) return { ok: false, error: 'empty_data' }
  if (buf.length > MAX_ASSET_BYTES) return { ok: false, error: `too_large（上限 ${MAX_ASSET_BYTES} 字节）` }
  const assetId = `${now}-${clean.file}`
  fs.mkdirSync(rootDir, { recursive: true })
  fs.writeFileSync(path.join(rootDir, assetId), buf)
  return { ok: true, assetId, url: `/api/assets/${assetId}`, bytes: buf.length }
}

export function readAsset(rootDir: string, assetId: unknown): { buf: Buffer; contentType: string } | null {
  const raw = String(assetId ?? '')
  const clean = sanitizeAssetName(raw)
  if (!clean || raw !== path.basename(raw)) return null
  const p = path.join(rootDir, raw)
  try {
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return null
    return { buf: fs.readFileSync(p), contentType: ASSET_MIME[clean.ext] }
  } catch {
    return null
  }
}
