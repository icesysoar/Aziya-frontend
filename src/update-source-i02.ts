// I02 下载源可配置 + 多源测速（纯数据/注入式，无网络副作用）。
// 唯一真相源：默认源清单 + URL 拼接 + 测速排序 + 进度口径。主进程 sys-updater 消费本模块，界面只读结果。
// 诚实边界：测速只是短样本探测，不承诺下载全程速度；全失败时回退首源并标记 fallback，不假装成功。
import { formatUpdateSpeed } from './updater-view.ts'

export type UpdateSource =
  | { id: string; kind: 'github'; owner: string; repo: string }
  | { id: string; kind: 'mirror' | 'custom'; baseUrl: string; label?: string }

export const DEFAULT_GITHUB: UpdateSource = {
  id: 'github', kind: 'github', owner: 'icesysoar', repo: 'Aziya-frontend',
}
export const DEFAULT_MIRROR: UpdateSource = {
  id: 'mirror', kind: 'mirror', baseUrl: 'https://gh-proxy.com/', label: 'gh-proxy 公共镜像',
}

/** 环境变量名：指向自有 CDN 的更新目录（含 latest.yml 与安装包，URL 以 / 结尾或自动补）。 */
export const UPDATE_URL_ENV = 'AZIYA_UPDATE_URL'

export function defaultUpdateSources(updateUrl?: string): UpdateSource[] {
  const list: UpdateSource[] = [DEFAULT_GITHUB, DEFAULT_MIRROR]
  const u = String(updateUrl || '').trim()
  if (u) {
    const base = u.endsWith('/') ? u : u + '/'
    list.push({ id: 'custom', kind: 'custom', baseUrl: base, label: '自有 CDN' })
  }
  return list
}

/** 由遥测/配置构造：读 process.env（主进程），不改全局。 */
export function sourcesFromEnv(env: Record<string, string | undefined> = {}): UpdateSource[] {
  return defaultUpdateSources(env[UPDATE_URL_ENV])
}

export function assetUrl(source: UpdateSource, asset: string): string {
  // 从 Aziya-<version>-<platform>.exe 取版本号；非标准文件名返回空串（诚实边界）。
  const m = /^Aziya-(\d+\.\d+\.\d+)-/.exec(asset)
  const version = m ? m[1] : ''
  if (!version) return ''
  if (source.kind === 'github') {
    return `https://github.com/${source.owner}/${source.repo}/releases/download/v${version}/${asset}`
  }
  const base = source.baseUrl.endsWith('/') ? source.baseUrl : source.baseUrl + '/'
  if (source.kind === 'mirror') {
    return `${base}https://github.com/icesysoar/Aziya-frontend/releases/download/v${version}/${asset}`
  }
  return `${base}${asset}`
}

export type ProbeResult = { ok: boolean; bytesPerSec: number }
export type ProbeFn = (source: UpdateSource, url: string) => ProbeResult | Promise<ProbeResult>

export type PickOptions = {
  version: string
  asset: string
  probe: ProbeFn
}

export type PickResult<T extends UpdateSource = UpdateSource> = {
  chosen: T
  results: Array<{ source: UpdateSource; url: string; result: ProbeResult }>
  fallback: boolean
}

/** 逐个测速（顺序执行，避免多源并发打满慢网）；成功率优先，其次速度；全失败回退首源。 */
export async function pickFastestSource(sources: UpdateSource[], opts: PickOptions): Promise<PickResult> {
  const results: PickResult['results'] = []
  for (const s of sources) {
    const url = assetUrl(s, opts.asset)
    if (!url) { results.push({ source: s, url, result: { ok: false, bytesPerSec: 0 } }); continue }
    let r: ProbeResult
    try { r = await opts.probe(s, url) } catch { r = { ok: false, bytesPerSec: 0 } }
    results.push({ source: s, url, result: { ok: !!r?.ok, bytesPerSec: Math.max(0, Number(r?.bytesPerSec) || 0) } })
  }
  const ok = results.filter((x) => x.result.ok).sort((a, b) => b.result.bytesPerSec - a.result.bytesPerSec)
  if (!ok.length) {
    return { chosen: sources[0], results, fallback: true }
  }
  return { chosen: ok[0].source as UpdateSource, results, fallback: false }
}

export type ByteProgress = {
  /** 0–100，保留 2 位小数，慢网下不抹成 0 */
  percent: number
  bytes: number
  total: number
  mbps: number
  text: string
}

/** 按真实落盘字节算进度；总大小未知时 percent=0 但文案只说已收多少 MB，不假报 0%。 */
export function byteProgress(bytes: number, total?: number, mbps?: number): ByteProgress {
  const b = Math.max(0, Number(bytes) || 0)
  const t = Number(total) > 0 ? Number(total) : 0
  const pct = t ? Math.min(100, Math.round((b / t) * 10000) / 100) : 0
  const speed = Math.max(0, Number(mbps) || 0)
  const mb = (n: number) => (n / 1048576).toFixed(1)
  const speedText = formatUpdateSpeed(speed)
  const text = t
    ? `正在下载升级包 ${pct.toFixed(pct < 1 ? 2 : 0)}% · ${mb(b)}/${mb(t)} MB${speedText ? ` · ${speedText}` : ''}`
    : `正在下载升级包 ${mb(b)} MB${speedText ? ` · ${speedText}` : ''}`
  return { percent: pct, bytes: b, total: t, mbps: speed, text }
}

// T5：测速结果与选中下载源合成一行日志（主进程 console 落盘供排障）
export function formatSourceProbeLog(
  results: Array<{ source: UpdateSource; result: ProbeResult }>,
  chosen: UpdateSource | null,
): string {
  const parts = (results || []).map((r) => {
    if (!r?.result?.ok) return `${r?.source?.id || '?'}=失败`
    return `${r.source.id}=${Math.max(0, Math.round((Number(r.result.bytesPerSec) || 0) / 1024))}KB/s`
  })
  return `[updater] 下载源测速: ${parts.join(', ') || '(无)'}；选中下载源=${chosen?.id || '无'}`
}
