/**
 * dist-freshness.ts — 生产壳 dist 构建产物新鲜度检测：接管实测中 dist 停在旧构建、用户界面跑旧前端、发送被静默吞掉。
 * 判据：build.ts 成功时往 dist/build-info.json 落 builtAt；壳启动时对比渲染层源码最新 mtime，任一源文件新于 builtAt ⇒ 产物落后。
 * 刻意不对比 git 提交（构建常发生在提交之前，哈希不是「构建时源码状态」的可靠锚点）；build-info.json 缺失 ⇒ 不判落后（只对「自己构建过」的产物负责，宁可漏报不瞎报）。
 * 扫描范围 = src/ 与当前仍被宿主静态引用的 node-packages/，排除 .tmp 与 node_modules。
 */
import fs from 'node:fs'
import path from 'node:path'
/** 不进 dist 产物的目录 */
const EXCLUDED_DIRS = ['.tmp', 'node_modules']

export interface FreshnessVerdict {
  /** true = 产物落后于源码，壳应提示用户重建 */
  stale: boolean
  /** no-build-info = 无锚点不判；fresh = 产物不旧于源码；source-newer = 有源文件新于构建时刻 */
  reason: 'no-build-info' | 'fresh' | 'source-newer'
  /** 构建时刻（ms epoch；无锚点时为 0） */
  builtAtMs: number
  /** 落后的源文件（相对 projectRoot，最多点名 5 个防刷屏） */
  offenders: string[]
}

export interface SourceFileStamp {
  relPath: string
  mtimeMs: number
}

/** 纯判定：给构建时刻与源文件清单，裁产物是否落后（单测直供，不碰 fs） */
export function judgeDistFreshness(builtAtMs: number, sourceFiles: SourceFileStamp[]): FreshnessVerdict {
  if (!builtAtMs || builtAtMs <= 0) return { stale: false, reason: 'no-build-info', builtAtMs: 0, offenders: [] }
  const offenders = sourceFiles
    .filter((f) => f.mtimeMs > builtAtMs)
    .map((f) => f.relPath)
    .slice(0, 5)
  return offenders.length
    ? { stale: true, reason: 'source-newer', builtAtMs, offenders }
    : { stale: false, reason: 'fresh', builtAtMs, offenders: [] }
}

/** fs 薄壳：递归收集渲染层源码的 mtime。relPath 以 projectRoot 为基准；includeFile 是可替换的过滤插口（发布闸注入自己的后缀白名单）。 */
export function scanRendererSources(projectRoot: string, includeFile?: (rel: string) => boolean): SourceFileStamp[] {
  const stamps: SourceFileStamp[] = []
  const walk = (dir: string, relFrom: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      const rel = relFrom ? `${relFrom}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (EXCLUDED_DIRS.includes(entry.name)) continue
        walk(abs, rel)
      } else if (entry.isFile()) {
        if (includeFile && !includeFile(rel)) continue
        try {
          stamps.push({ relPath: rel, mtimeMs: fs.statSync(abs).mtimeMs })
        } catch { /* 读取瞬间被删：跳过 */ }
      }
    }
  }
  walk(path.join(projectRoot, 'src'), 'src')
  walk(path.join(projectRoot, 'node-packages'), 'node-packages')
  return stamps
}

/** 发布闸专用：与横幅共用 judgeDistFreshness，只把「缺 build-info」这层判得更严（闸不许无锚点放行）。 */
export function parityFreshnessOf(builtAtMs: number, sources: SourceFileStamp[], hasBuildInfo: boolean): { ok: boolean; detail: string } {
  if (!hasBuildInfo) return { ok: false, detail: 'dist/build-info.json 不在（先跑 npm run build）' }
  if (!Number.isFinite(builtAtMs)) return { ok: false, detail: 'build-info.json 的 builtAt 不是有效时间' }
  const verdict = judgeDistFreshness(builtAtMs, sources)
  if (verdict.stale) return { ok: false, detail: `源文件 ${verdict.offenders[0]} 比 dist 新，先 npm run build 再重造包` }
  const newest = sources.reduce((best, s) => (s.mtimeMs > best.mtimeMs ? s : best), { relPath: '', mtimeMs: 0 })
  return { ok: true, detail: `构建于 ${new Date(builtAtMs).toISOString()}，不旧于最新源 ${newest.relPath}` }
}

/** 组合入口：projectRoot 下读 build-info.json + 扫源码，给最终裁决 */
export function checkDistFreshness(projectRoot: string): FreshnessVerdict {
  let builtAtMs = 0
  try {
    const raw = fs.readFileSync(path.join(projectRoot, 'dist', 'build-info.json'), 'utf8')
    const info = JSON.parse(raw) as { builtAt?: string }
    const t = info?.builtAt ? Date.parse(info.builtAt) : NaN
    if (!Number.isNaN(t)) builtAtMs = t
  } catch {
    builtAtMs = 0 // 无锚点（旧产物/解析失败）→ 不判落后
  }
  return judgeDistFreshness(builtAtMs, builtAtMs > 0 ? scanRendererSources(projectRoot) : [])
}
