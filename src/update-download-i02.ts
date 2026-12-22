// I02 下载编排（注入式，纯逻辑）：检查走 GitHub feed，下载按测速结果切源。
// 主进程提供真实 fetch Range 测速与两个 updater 实例；本模块只决定「用哪个源、失败怎么退、进度怎么报」，便于单测。
import {
  type UpdateSource, type PickResult, type ProbeResult,
  defaultUpdateSources, assetUrl, pickFastestSource, byteProgress,
} from './update-source-i02.ts'

export type DownloadIo = {
  version: string
  asset: string
  /** 真实网络探测：返回短样本速度；失败返回 ok:false */
  probe: (source: UpdateSource, url: string) => ProbeResult | Promise<ProbeResult>
  /** 用选中的源真正下载；返回是否成功 */
  download: (source: UpdateSource, url: string, onBytes: (bytes: number, total: number) => void) => Promise<boolean>
  env?: Record<string, string | undefined>
}

export type DownloadResult = {
  ok: boolean
  sourceId: string
  picked: PickResult
  tried: string[]
  error?: string
}

/** 按测速排序依次尝试；某源下载失败自动退到下一源；全失败才失败。 */
export async function downloadWithFallback(io: DownloadIo): Promise<DownloadResult> {
  const sources = defaultUpdateSources(io.env?.AZIYA_UPDATE_URL)
  const picked = await pickFastestSource(sources, { version: io.version, asset: io.asset, probe: io.probe })
  // 排序：可测速成功的按速度降序；失败/回退源排末尾，仍给一次机会（测速失败≠下载必失败）
  const ranked = [...picked.results]
    .sort((a, b) => (Number(b.result.ok) - Number(a.result.ok)) || (b.result.bytesPerSec - a.result.bytesPerSec))
    .map((x) => x.source)
  const tried: string[] = []
  const errors: string[] = []
  for (const s of ranked) {
    tried.push(s.id)
    const url = assetUrl(s, io.asset)
    if (!url) { errors.push(`${s.id}: 无法构造下载 URL`); continue }
    try {
      if (await io.download(s, url, () => {})) {
        return { ok: true, sourceId: s.id, picked, tried }
      }
      errors.push(`${s.id}: 下载失败`)
    } catch (e) {
      errors.push(`${s.id}: ${(e as Error).message || String(e)}`)
    }
  }
  return { ok: false, sourceId: '', picked, tried, error: errors.join('；') }
}

export function progressFromBytes(bytes: number, total?: number) {
  return byteProgress(bytes, total)
}
