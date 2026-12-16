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

/**
 * 仓根解析：纯函数 + 安全降级（2026-12-15 修 Electron 主进程启动即崩）。
 * 病根：本模块被 sys-updater 打进 main.cjs 后，esbuild 把 import.meta.url 变成
 * `var import_meta = {}`，直接 fileURLToPath(undefined) 抛 ERR_INVALID_ARG_TYPE，
 * 主进程 Object.<anonymous> 当场崩、窗口起不来。旧模块 sys-package-docs.ts 早有
 * try/catch 兜底，这里照抄同一口径：源码态正常解析，装箱态取不到就给空串，
 * 调用方（appVersion 等）本来就在 own try/catch 里，读不到就返回空串、绝不拖垮进程。
 */
export function repoRootOf(moduleUrl: string | undefined): string {
  if (!moduleUrl) return ''
  try {
    return path.resolve(path.dirname(fileURLToPath(moduleUrl)), '..')
  } catch {
    return ''
  }
}

const ROOT = repoRootOf(import.meta.url)

/** 仓根的单一答复处：所有打包/发版脚本与版本读写共读这一处，不许各算一遍（票 08） */
export const REPO_ROOT = ROOT

/** 仓根 package.json 的绝对路径（装箱态取不到时为空串，调用方自行处理） */
export const PACKAGE_JSON = ROOT ? path.join(ROOT, 'package.json') : ''

/**
 * 应用版本号（唯一真相源的值）。
 * 读不到时返回空串 —— 调用方必须自己决定「拿不到版本怎么办」，
 * 这里不替它们编一个 '0.0.0' 假版本（那会让「版本对不上」的排查变成追鬼）。
 */
export function appVersion(): string {
  try {
    return readVersionOf(fs.readFileSync(PACKAGE_JSON, 'utf8'))
  } catch {
    return ''
  }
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

/** 纯读：从 package.json 文本取 version；坏数据/缺字段返回空串，不抛 */
export function readVersionOf(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return ''
    const v = (parsed as Record<string, unknown>).version
    return typeof v === 'string' ? v : ''
  } catch {
    return ''
  }
}

/** 唯一比较尺：>0 = a 新，<0 = b 新，0 = 同。后缀不参与三段比较（与 updater / dist-bump 既有口径一致） */
export function semverCompare(a: string, b: string): number {
  const pa = String(a || '').split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  const pb = String(b || '').split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d > 0 ? 1 : -1
  }
  return 0
}

/** 纯写：只替换文本里第一个 version 值，其余字节逐字保留；异常写法回落整份序列化 */
export function patchVersionOf(raw: string, next: string): string {
  if (!isValidVersion(next)) throw new Error(`版本号不合法，拒绝写入：${next}`)
  if (readVersionOf(raw) === next) return raw
  const patched = raw.replace(/("version"\s*:\s*)"[^"]*"/, `$1"${next}"`)
  if (patched !== raw) return patched
  const pkg = JSON.parse(raw) as Record<string, unknown>
  pkg.version = next
  return `${JSON.stringify(pkg, null, 2)}\n`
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
  const raw = fs.readFileSync(PACKAGE_JSON, 'utf8')
  const patched = patchVersionOf(raw, next)
  if (patched !== raw) fs.writeFileSync(PACKAGE_JSON, patched)
}


