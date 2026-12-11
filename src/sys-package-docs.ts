/* sys-package-docs.ts —— 把**规则本体**送进安装目录那一格（`<安装目录>\node-packages\`）；为什么要有这一格：规则只活在源码树里 = 装机后不存在。electron-builder 的 `extraResources`；只落 `resources\`（只读区，写包的人不会去那儿看），而写包的人打开的是 exe 旁边那个；`node-packages\`。于是「装完就该有的说明书」在这台机器上缺席 —— 别人按自己理解写包；再被闸拦下来，他连"该按什么写"都没地方读；两条腿一起走，缺一条都有洞：① 打包时 `extraFiles` 直接把这几份摆进 `$INSTDIR\node-packages\`（安装完立刻在，不用等首启）；② 启动时本模块再从 `resources\node-packages\` 同步一次（升级被 `RMDir /r` 清掉、用户手删、；旧版本残留 —— 都能自愈）。②才是保底的那条；边界：· 只认固定清单的文件名，绝不碰用户自己放进来的东西；· 规则文件是壳的，**内容不一致就覆盖**（用户改它没有意义，反而会让闸与文档对不上）；· `_template/` 是给写包的人复制的骨架，**只补不覆盖**（他可能已经改过）；· 目录不可写（有人装到 Program Files）只记一条日志，不拦启动 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { NODE_PACKAGES_ROOT, PROJECT_ROOT, envOf, isNode } from './core-runtime-data.ts'

/** 必须出现在包根的三份规范 + 一份给 Agent 的行动指令 + 一枚 Agent 调起/驱动壳的启动器（2026-12-08 用户令） */
export const PACKAGE_DOC_FILES = ['PACKAGE-CONTRACT.md', 'README.md', 'aziya.package.schema.json', 'AGENTS.md', 'aziya-agent-launch.ps1', 'aziya-agent-launch.cmd'] as const
/** 合规骨架目录：写包的人复制一份改名就能开工 */
export const PACKAGE_TEMPLATE_DIR = '_template'

export interface PackageDocsReport {
  /** 源头（装机 = `<安装目录>\resources\node-packages`；开发 = 仓库 `node-packages`） */
  sourceRoot: string
  /** 落点（`<安装目录>\node-packages`） */
  targetRoot: string
  created: string[]
  updated: string[]
  unchanged: string[]
  /** 源头都没有的文件（打包漏了 / 备料没跑）—— 调用方要出声，不能假装铺好了 */
  missing: string[]
  error: string
}

const moduleUrlPath = (() => {
  try { return fileURLToPath(import.meta.url) } catch { return '' }
})()

/* 找规则文件的源头。顺序：① `AZIYA_PACKAGE_DOCS_ROOT`（显式指定，测试与特殊装法用）；② 与本模块同级的 `node-packages/` —— 后端 bundle 落在 `<安装目录>\resources\mock-server.js`；同级就是 `extraResources` 铺的那一份；③ 仓库根 `node-packages/` —— 开发态（`build/mock-server.js` / `tsx src/sys-server.ts`） */
export function resolvePackageDocsSource(): string {
  const explicit = envOf('AZIYA_PACKAGE_DOCS_ROOT')
  if (explicit) return path.resolve(explicit)
  if (!isNode || !moduleUrlPath) return ''
  const beside = path.join(path.dirname(moduleUrlPath), 'node-packages')
  const repo = PROJECT_ROOT ? path.join(PROJECT_ROOT, 'node-packages') : ''
  for (const candidate of [beside, repo]) {
    if (candidate && fs.existsSync(path.join(candidate, 'PACKAGE-CONTRACT.md'))) return candidate
  }
  return ''
}

function copyTreeIfAbsent(src: string, dst: string): boolean {
  if (fs.existsSync(dst)) return false
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.cpSync(src, dst, { recursive: true })
  return true
}

/* 同步一次。幂等：同一份内容跑几遍结果一样（`unchanged` 增长，不重复写盘）；任何单项失败只进 `error`，不抛 —— 规则铺不进去是"说明书缺了"，不该让应用起不来 */
export function ensurePackageDocs(opts: { targetRoot?: string; sourceRoot?: string } = {}): PackageDocsReport {
  const targetRoot = opts.targetRoot ?? NODE_PACKAGES_ROOT
  const sourceRoot = opts.sourceRoot ?? resolvePackageDocsSource()
  const report: PackageDocsReport = {
    sourceRoot,
    targetRoot,
    created: [],
    updated: [],
    unchanged: [],
    missing: [],
    error: '',
  }
  if (!sourceRoot) {
    report.error = '找不到规则文件源头（resources/node-packages 与仓库 node-packages 都不在）'
    return report
  }
  if (!targetRoot) {
    report.error = '节点包根未定义（NODE_PACKAGES_ROOT 为空）'
    return report
  }
  try {
    fs.mkdirSync(targetRoot, { recursive: true })
  } catch (error) {
    report.error = `节点包根不可写：${targetRoot}（${error instanceof Error ? error.message : String(error)}）`
    return report
  }

  for (const name of PACKAGE_DOC_FILES) {
    const src = path.join(sourceRoot, name)
    const dst = path.join(targetRoot, name)
    let content: Buffer
    try {
      content = fs.readFileSync(src)
    } catch {
      report.missing.push(name)
      continue
    }
    let current: Buffer | null = null
    try { current = fs.readFileSync(dst) } catch { current = null }
    if (current && current.equals(content)) { report.unchanged.push(name); continue }
    try {
      fs.writeFileSync(dst, content)
      ;(current ? report.updated : report.created).push(name)
    } catch (error) {
      report.error = report.error || `写不进 ${name}：${error instanceof Error ? error.message : String(error)}`
    }
  }

  // 骨架只补不覆盖：写包的人可能已经在自己的副本上改过
  const templateSrc = path.join(sourceRoot, PACKAGE_TEMPLATE_DIR)
  if (fs.existsSync(templateSrc)) {
    try {
      if (copyTreeIfAbsent(templateSrc, path.join(targetRoot, PACKAGE_TEMPLATE_DIR))) report.created.push(`${PACKAGE_TEMPLATE_DIR}/`)
    } catch (error) {
      report.error = report.error || `复制模板失败：${error instanceof Error ? error.message : String(error)}`
    }
  }

  return report
}

/** 一行日志：只在真发生写入时报，避免每次启动刷屏 */
export function describePackageDocs(report: PackageDocsReport): string {
  const parts: string[] = []
  if (report.created.length) parts.push(`新增 ${report.created.length} 份`)
  if (report.updated.length) parts.push(`更新 ${report.updated.length} 份`)
  if (report.missing.length) parts.push(`源头缺 ${report.missing.join('/')}`)
  if (report.error) parts.push(report.error)
  return parts.join('，') || '已是最新'
}
