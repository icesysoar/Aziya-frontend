/**
 * src/scripts/dist-externals.ts —— 装机形态的一道硬闸：前端产物里不许留着「指向仓内源码的静态说明符」。
 *
 * 为什么会漏：`vite.config.ts` 的 rollupOptions.external 里凡是指向**自己仓库**的模块，dev 有 vite 服务那个
 * URL 所以看不出问题，而打包态是 `file://` ⇒ 那个 URL 404，浏览器整条模块图断掉，界面停在启动门上
 * （2026-10-19 装机实测：`dist/assets/*.js` 里静态引着 `../src/mock/runtime-data.ts` 与 `../src/mock/comfy-python.ts`，
 * 三条窗口一个都没挂载，`npm run build` 一路绿灯）。
 * 口径只有一条：**静态** `import "…"../src/….ts"` 才算病；动态 `import()` 不在加载期取资源，浏览器侧不执行到。
 * 这一把不进 `gate`：`dist/` 是 gitignored 产物，红会随「这台机器最近构建过没有」漂 —— 挂在三条 dist 命令里，
 * 打包前先过它（`--check` 档，退出码即判据）。
 */
import fs from 'node:fs'
const SELF_NAME = import.meta.url.split('/').pop()
import path from 'node:path'
import { fileURLToPath } from 'node:url'
/** 一条静态说明符：`import …from"X"` 或 `import"X"`（空格可有可无），X 是以 `./`/`../` 开头的 `.ts`/`.tsx`。
 *  口径就一条：**成品里不该出现"直接加载 .ts"** —— 那是指向仓内源码的说明符，只有 dev 的 vite 服务得了。 */
const STATIC_TO_SRC = /(?:^|[;\s}])import\s*(?:[^;"']*from\s*)?["'](\.\.?\/[^"']+\.(?:ts|tsx))["']/g

/** 数一个 js 文本里的病，返回命中的说明符（去重） */
export function staticSrcSpecifiers(text: string): string[] {
  const found = new Set<string>()
  let m
  while ((m = STATIC_TO_SRC.exec(text))) found.add(m[1])
  return [...found].sort()
}

/** 递归收集目录下的 .js */
export function listJs(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  const out: string[] = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...listJs(f))
    else if (e.name.endsWith('.js')) out.push(f)
  }
  return out
}

export interface DistAudit {
  distDir: string
  files: number
  offenders: { file: string; specifiers: string[] }[]
  missing: boolean
}

export function auditDist(distDir: string): DistAudit {
  const out: DistAudit = { distDir, files: 0, offenders: [], missing: false }
  if (!fs.existsSync(distDir)) {
    out.missing = true
    return out
  }
  for (const f of listJs(distDir)) {
    out.files++
    const hits = staticSrcSpecifiers(fs.readFileSync(f, 'utf8'))
    if (hits.length) out.offenders.push({ file: f, specifiers: hits })
  }
  return out
}

function main(argv: string[]): number {
  const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
  const distDir = path.join(root, 'dist')
  const a = auditDist(distDir)
  if (a.missing) {
    console.error(`CHECK=RED dist/ 不在盘上（${distDir}）⇒ 先跑 npm run build`)
    return argv.includes('--check') ? 1 : 2
  }
  if (a.offenders.length) {
    console.error(`CHECK=RED ${a.files} 个 js 里有 ${a.offenders.length} 片静态引着仓内源码：`)
    for (const o of a.offenders) console.error(`  ${path.relative(root, o.file)} ⇒ ${o.specifiers.join(', ')}`)
    console.error('  装机态 file:// 下这些 URL 一律 404 ⇒ 界面停在启动门。修法：把那一片改成能打进产物的形状（见 vite.config.ts 名单那段）。')
    return 1
  }
  console.log(`CHECK=OK dist/ ${a.files} 个 js，没有指向仓内源码的静态说明符`)
  return 0
}

if ((process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/' + SELF_NAME)) {
  process.exit(main(process.argv.slice(2)))
}
