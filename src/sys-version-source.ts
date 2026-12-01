/* sys-version-source.ts —— **版本号的唯一真相源**（2026-11-30，治「安装包版本混乱」）
 * ============================================================================
 * 病根（2026-11-30 实测，6 处互不知情的版本事实）：
 *   package.json 0.1.1 · electron-builder.yml extraMetadata.version 0.1.1 ·
 *   out/latest.yml 0.1.1 · src/vitest.config.ts '0.1.0-test' ·
 *   .github/workflows/docker-publish.yml 5 处 v0.1.0 硬编码 ·
 *   .github/ISSUE_TEMPLATE/bug_report.yml 0.1.0
 * 而改版本靠 `.tmp/bump-version.cjs` —— **写死 0.1.0→0.1.1 的一次性脚本，
 * 且躺在被 .gitignore 忽略的 .tmp/ 里**（下一个人根本看不到），它改的
 * builder-rel.yml / builder-v010.yml 早已不存在；替换不上时**不报错** ⇒ 静默失效。
 *
 * 本模块的立场（照 Houdini 的做法抄，见知识库 18 章）：
 *   Houdini 的版本口径是**三处互证** —— 目录名 / houdini_setup_bash 的
 *   MAJOR+MINOR+BUILD / bin/houdini.exe 的 FileVersion。任一处不同步，
 *   交叉核对能立刻发现。
 *   ⇒ Aziya 的对应物：**一处手写（package.json）+ 多处互校（sys-version-parity.ts）**。
 *   不是「一处为准就万事大吉」—— 那样只能防「写错」，防不了「忘了同步」。
 *
 * 唯一手写点 = 仓根 package.json 的 version。本模块是它**唯一的读法**：
 * 消费方一律 import 本模块，不得自己再 readFileSync('package.json') 取版本。
 * ============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 仓根 package.json 的绝对路径 */
export const PACKAGE_JSON = path.join(ROOT, 'package.json')

/** 读一份 JSON；读不到或解析失败返回 null（**不抛** —— 版本读不到不该拖垮构建） */
function readJson(file: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * 应用版本号（唯一真相源的值）。
 * 读不到时返回空串 —— 调用方必须自己决定「拿不到版本怎么办」，
 * 这里不替它们编一个 '0.0.0' 假版本（那会让「版本对不上」的排查变成追鬼）。
 */
export function appVersion(): string {
  const pkg = readJson(PACKAGE_JSON)
  return String(pkg?.version || '')
}

/**
 * 版本号是否合法（semver 三段式，可带预发布/构建后缀）。
 * 与包契约 `aziya.package.schema.json` 的 version pattern 同口径 —— 那份管的是
 * **节点包**的版本，本函数管的是**应用**的版本，两者都该是 semver。
 */
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function isValidVersion(version: string): boolean {
  return SEMVER_RE.test(version)
}

/**
 * 递增版本号（发版用）。支持三种粒度：
 *   patch: 0.1.1 → 0.1.2（默认）
 *   minor: 0.1.1 → 0.2.0
 *   major: 0.1.1 → 1.0.0
 * 预发布后缀（-beta.1）在递增时**保留** —— 语义化版本要求 beta.2 > beta.1。
 */
export function bumpVersion(current: string, level: 'patch' | 'minor' | 'major' = 'patch'): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(current.trim())
  if (!match) throw new Error(`版本号不是三段式，递增不了：${current}`)
  const [, maj, min, pat, suffix] = match
  const M = Number(maj)
  const m = Number(min)
  const p = Number(pat)
  if (level === 'major') return `${M + 1}.0.0${suffix}`
  if (level === 'minor') return `${M}.${m + 1}.0${suffix}`
  return `${M}.${m}.${p + 1}${suffix}`
}

/**
 * 写回 package.json 的 version。
 * 只改 `version` 一个字段 —— 其余字节逐字保留（格式化/缩进/键序都不动），
 * 免得这一笔把整个 package.json 重排成另一个样子，git diff 变成噪音。
 */
export function writeAppVersion(next: string): void {
  if (!isValidVersion(next)) throw new Error(`版本号不合法，拒绝写入：${next}`)
  const raw = fs.readFileSync(PACKAGE_JSON, 'utf8')
  const pkg = JSON.parse(raw) as Record<string, unknown>
  if (String(pkg.version || '') === next) return
  // 只替换 version 那一个值，不重新序列化整份 JSON
  const patched = raw.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${next}"`)
  if (patched === raw) {
    // 没匹配上（键序或写法异常）⇒ 退到「改对象再序列化」，但仍只改这一个字段
    pkg.version = next
    fs.writeFileSync(PACKAGE_JSON, `${JSON.stringify(pkg, null, 2)}\n`)
    return
  }
  fs.writeFileSync(PACKAGE_JSON, patched)
}


