/**
 * src/scripts/build-node-packages.ts —— 把 `src/node-packages/<slug>/` 编成**可运行期加载**的外置包（第二步）。
 * 产物：`<dest>/<slug>/index.mjs` + `<dest>/<slug>/package.json`（manifest：slug/版本/入口/产物哈希/类目/类型名/它用到哪些宿主模块）。
 * 版本与哈希是 补的「身份」两格：没有它们，装机态无法证明「包里这枚 == 这一版源码编的那枚」，
 * 只比数量的旧判据会把「A 包换成 B 包」判成绿（判据本体见 src/lib/pkg-identity.ts）。
 * 关键形状：包内 import 到**自己目录之外**的一切（vue、workflow-engine、lib…）都不打进这份 mjs，
 * 而是换成 `globalThis.__AZIYA_HOST__.mod('<key>')` 的一层 CJS 垫片 —— 共享模块必须只有一份实例，
 * 否则 138 只包各带一份注册表，注册就注册进各自的私有池里（那才是真·装载不上）。
 * 用法：node src/scripts/build-node-packages.ts [--write] [--check] [--dest=<目录>] [--only=slug,slug]
 */
import { build, type Plugin } from 'esbuild'
const SELF_NAME = import.meta.url.split('/').pop()
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
// SFC 真编译（用户 2026-10-19 选 A：外置包连板块 UI 一起外置）。上一版把 .vue 当纯文本塞进产物 ⇒ 板块渲染不出来。
import { compileScript, compileStyle, compileTemplate, parse as parseSfc } from '@vue/compiler-sfc'
// 外部化名单只有一处定义（与 vite.config 的 rollupOptions.external 共读同一把尺）
import { isNodeOnlyModule } from './node-only-modules.ts'
// 产物身份的哈希算法只在这一处（校验侧 dist-parity ④ 与装箱单共读它，别各写一遍）
import { sha256File } from './sys-pkg-identity.ts'
// 构建期把「这枚包贡献哪些节点类型」读全的那一把梯子（判据一处，/ ）
import { collectTypeGaps, resolvePackageTypes, type TypeGap } from './sys-package-types.ts'
const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const PKG_SRC = path.join(ROOT, 'node-packages')

/** 一只包在盘上的形状（源，不是产物） */
export function packageSlugs(srcRoot: string = PKG_SRC): string[] {
  if (!fs.existsSync(srcRoot)) return []
  return fs
    .readdirSync(srcRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(srcRoot, e.name, 'index.ts')))
    .map((e) => e.name)
    .sort()
}

/** 编一只 SFC：`<script setup>` 走 inlineTemplate；否则模板单独编成 render 挂到默认导出上。
 *  样式不内联进 js —— 交给宿主 `injectCss(包名, css)`，这样同一只包重复装载不会堆叠出多份 style。
 *  ⚠ scopeId 那一格（2026-11-05 用户装机实拍炸出来的总根）：scoped CSS 的选择器由 compileStyle 的
 *  `id` 派生（`[data-v-<id>]`），DOM 侧的属性却**不在模板编译产物里** —— vite-plugin-vue 是给组件
 *  挂 `__scopeId` 运行时属性、由 Vue 运行时落 DOM 的。此前这里拿**文件名**当 id（`Board.vue` 含点）：
 *  ① 点不是合法 CSS 标识符 ⇒ 整条规则被浏览器当解析错误丢弃；② 也没挂 __scopeId ⇒ 属性永不出现。
 *  两头一起修：scopeId 用「仓库相对路径的合法 ident 化」，编译完给组件挂 `__scopeId`。
 *  开发态一直看不见这一格，因为开发走编译期内置那条路，样式由 vite 自己带。 */
export function compileSfcModule(file: string): { code: string; css: string; lang: 'ts' | 'js' } {
  const source = fs.readFileSync(file, 'utf8')
  const { descriptor, errors } = parseSfc(source, { filename: file })
  if (errors.length) throw new Error(`SFC 解析失败 ${path.basename(file)}: ${errors[0].message}`)
  const lang: 'ts' | 'js' = /ts/.test(String(descriptor.scriptSetup?.lang || descriptor.script?.lang || '')) ? 'ts' : 'js'
  const id = path.basename(file)
  // 相对仓库根 → 合法 CSS ident（字母/数字/下划线/连字符），含包名 ⇒ 跨包同名 Board.vue 也不串
  const scopeId = 'data-v-' + path.relative(ROOT, file).split(path.sep).join('/').replace(/[^A-Za-z0-9_-]/g, '_')
  const hasScoped = descriptor.styles.some((s) => s.scoped)
  const script = compileScript(descriptor, { id, inlineTemplate: !!descriptor.scriptSetup, genDefaultAs: '__sfc__' })
  let code = script.content
  if (!descriptor.scriptSetup && descriptor.template) {
    const tpl = compileTemplate({
      id,
      filename: file,
      source: descriptor.template.content,
      scoped: !!descriptor.styles.some((s) => s.scoped),
      compilerOptions: { bindingMetadata: script.bindings },
    })
    if (tpl.errors.length) throw new Error(`SFC 模板编译失败 ${path.basename(file)}: ${String(tpl.errors[0])}`)
    code += `\n__sfc__.render = ${tpl.code.includes('export function render') ? 'render' : '__render'}\n${tpl.code.replace(/^export function render/m, 'function render')}\n`
  }
  // 与 vite-plugin-vue 的 _export_sfc(_sfc_main, [['__scopeId', …]]) 同一机制：运行时落属性
  if (hasScoped) code += `\n__sfc__.__scopeId = ${JSON.stringify(scopeId)};\n`
  code += `\nexport default __sfc__;\n`
  const css = descriptor.styles
    .map((s) => {
      const r = compileStyle({ id: scopeId, filename: file, source: s.content, scoped: !!s.scoped })
      return r.code
    })
    .join('\n')
  return { code, css, lang }
}

/** esbuild 垫片：把宿主模块换成一份 CJS 形状的全局取用（CJS ⇒ 具名导入自动退化成属性读，两侧都对）。
 *  `cssSink`：各 SFC 编出的 scoped CSS 按包汇到这里（由 buildOnePackage 在产物末尾一次性注入）。 */
export function hostShimPlugin(srcRoot: string, collect: Set<string>, cssSink?: (pkg: string, css: string) => void): Plugin {
  const NS = 'aziya-host-shim'
  return {
    name: 'aziya-host-shim',
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        if (!args.importer || args.importer.includes('node_modules') === false && !args.path.startsWith('.') && !args.path.startsWith('/')) {
          // 裸说明符（vue / @vue/… / 三方）一律算宿主共享
          if (!args.path.startsWith('.') && !path.isAbsolute(args.path)) {
            collect.add(args.path)
            return { path: args.path, namespace: NS }
          }
        }
        if (!args.path.startsWith('.')) return undefined
        const abs = path.resolve(path.dirname(args.importer), args.path)
        const candidates = [abs, abs + '.ts', abs + '.vue', abs + '.js', path.join(abs, 'index.ts')]
        const hit = candidates.find((c) => fs.existsSync(c) && !fs.statSync(c).isDirectory())
        if (!hit) return undefined
        const rel = path.relative(srcRoot, hit).split(path.sep).join('/')
        const importerPkg = path.relative(srcRoot, path.dirname(args.importer)).split(path.sep).join('/').split('/')[0]
        const hitPkg = rel.split('/')[0]
        // srcRoot 就是包根 ⇒ rel 的第一段就是包名。同包内（含自己的 Board.vue / persona.ts）打进来，
        // 跨包与包外（workflow-engine、lib、三方）一律走宿主 —— 判错一格就会把共享注册表复制成 138 份。
        if (hitPkg === importerPkg) return undefined
        // 宿主键统一用「相对仓库根」的正斜杠路径（`src/components/X.vue`），别留 `src/../x` 这种脏形：
        // 第三步的注入表要按这份清单逐项登记，键得能直接对上一个真模块。
        const key = path.relative(ROOT, hit).split(path.sep).join('/')
        collect.add(key)
        return { path: key, namespace: NS }
      })
      // 只管真在盘上的 .vue（namespace=file）—— 跨包的 .vue 已经被上面换成宿主垫片，
      // 那条路径不是真文件，被这个 onLoad 抓到就会 ENOENT（2026-10-19 实测两条：AssistantProfileCard.vue / TakeoverBadge.vue）
      b.onLoad({ filter: /\.vue$/, namespace: 'file' }, (args) => {
        const { code, css, lang } = compileSfcModule(args.path)
        const pkg = path.relative(srcRoot, args.path).split(/[\\/]/)[0]
        // ⚠ 样式不在 SFC 处逐个注入（第三处死穴）：宿主的 injectCss(包名, css) 是整包一个
        // style 元素、按调用**覆盖** —— 每个 SFC 抢一次，整包只剩最后执行的 SFC 的 CSS（实测
        // chat-dialog 的 AgentSwitchChip 样式被 Board.vue 洗掉 ⇒ 头像 img 失去 24px 约束满窗）。
        // 改成这里只**汇总**，buildOnePackage 在产物末尾一次性注入整包聚合 CSS。
        if (css.trim()) cssSink?.(pkg, css)
        // 编译出来的还是 TS（`<script setup lang="ts">` 里的 interface 等）⇒ 必须按 ts 交给 esbuild，
        // 报 'js' 会在第一处 interface 上炸（2026-10-19 实测：Expected ";" but found "CapBlock"）
        return { contents: code, loader: lang === 'ts' ? 'ts' : 'js' }
      })
      b.onLoad({ filter: /.*/, namespace: NS }, (args) => ({
        contents: `module.exports = (globalThis.__AZIYA_HOST__ || { mod: () => ({}) }).mod(${JSON.stringify(args.path)})`,
        loader: 'js',
      }))
    },
  }
}

export interface BuiltPackage {
  slug: string
  bytes: number
  hostKeys: string[]
}

/** 读一只包的 `category`（大包分组要用）：node.json 优先，退回 index.ts 里那句 manifest.category。 */
export function readPackageCategory(slug: string, srcRoot: string): string {
  try {
    const nj = path.join(srcRoot, slug, 'node.json')
    if (fs.existsSync(nj)) {
      const j = JSON.parse(fs.readFileSync(nj, 'utf8')) as { category?: unknown }
      if (j && typeof j.category === 'string' && j.category.trim()) return j.category.trim()
    }
  } catch { /* 读不到退回下面那条 */ }
  try {
    const m = fs.readFileSync(path.join(srcRoot, slug, 'index.ts'), 'utf8').match(/category:\s*'([^']+)'/)
    if (m) return m[1]
  } catch { /* 没有就算了：分组那一步会落进「其他」，不会丢包 */ }
  return ''
}

/**
 * 读一只包的 `version`（：这一格此前**只在源码里**，构建时被丢掉 ⇒ 装机态没人知道这枚包是哪一版，
 * 刷新只能靠内容哈希猜）。只认 `version: 'x.y.z'` 这一种字面量 —— 源码里那句接口声明
 * （`version: string;`）与 manifest 的类型标注都在这一把尺之外，认了就会把「接口」抄成「版本」。
 * 读不到留空串：宁缺勿假，填 `0.0.0` 会把「没抄到」伪装成「它就叫这个」（宪法 §1.6）。
 */
export function readPackageVersion(slug: string, srcRoot: string): string {
  try {
    const m = fs.readFileSync(path.join(srcRoot, slug, 'index.ts'), 'utf8').match(/version:\s*['"](\d+\.\d+\.\d+)['"]/)
    if (m) return m[1]
  } catch { /* 没有 index.ts 就没有版本可言 */ }
  return ''
}

/**
 * 读一只包贡献的**节点类型名**（面板要在包"没开启"时也说得出它带几颗节点，）。
 * 11-05 起这条路交给 `src/lib/package-types.ts` 那一叶：现读 157 枚里有 128 枚把 `types` 写成标识符或
 * 派生表达式，旧的「只认字面量 + node.json」两把梯子会让五枚包在产物清单里成了空数组 ⇒
 * 任何按那份清单算的闭包整域少发包（WQ 那张图实测 15 个类型全不解析）。判据一处，别在这里分叉。
 */
export async function readPackageTypes(slug: string, srcRoot: string): Promise<string[]> {
  return (await resolvePackageTypes(slug, srcRoot)).types
}

/** 构建期读不出类型清单的那些包（`types: []` 那种「故意退役」不算缺口，由判据本体分开记） */
export async function packageTypeGaps(slugs: string[], srcRoot: string): Promise<TypeGap[]> {
  return collectTypeGaps(slugs, srcRoot)
}

/** 编一只包。collect 传进来是为了让调用方汇总「全部宿主模块清单」去生成注入侧的表。 */
export async function buildOnePackage(slug: string, destRoot: string, srcRoot: string, write: boolean): Promise<BuiltPackage> {
  const entry = path.join(srcRoot, slug, 'index.ts')
  const outfile = path.join(destRoot, slug, 'index.mjs')
  const keys = new Set<string>()
  const pkgCss = new Map<string, string>()
  const result = await build({
    entryPoints: [entry],
    outfile: write ? outfile : undefined,
    write,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    sourcemap: false,
    logLevel: 'error',
    tsconfig: path.join(ROOT, 'tsconfig.json'),
    plugins: [hostShimPlugin(srcRoot, keys, (pkg, css) => { pkgCss.set(pkg, (pkgCss.get(pkg) || '') + css + '\n') })],
    metafile: true,
  })
  // 整包聚合 CSS 一次性注入（在产物末尾 ⇒ 无论宿主是覆盖语义还是累积语义，完整样式都落进页面；
  // ：装机实测多 SFC 包逐个注入会被宿主的覆盖语义洗成只剩最后一枚 SFC）
  if (write) {
    const all = [...pkgCss.values()].join('\n')
    if (all.trim()) {
      fs.appendFileSync(outfile, `\nglobalThis.__AZIYA_HOST__ && globalThis.__AZIYA_HOST__.injectCss && globalThis.__AZIYA_HOST__.injectCss(${JSON.stringify(slug)}, ${JSON.stringify(all)});\n`)
    }
    const category = readPackageCategory(slug, srcRoot)
    const types = await readPackageTypes(slug, srcRoot)
    const version = readPackageVersion(slug, srcRoot)
    // 身份两格（）：version 从源码 manifest 抄，sha256 按**落盘之后的产物字节**算 ——
    // CSS 在上面已一次性聚合注入，所以这里盖住的就是真正出厂的那一段；先写清单再算哈希会自我指涉。
    const sha256 = sha256File(outfile)
    fs.writeFileSync(
      path.join(destRoot, slug, 'package.json'),
      JSON.stringify({ slug, version, entry: 'index.mjs', format: 'esm', sha256, category, types, hostModules: [...keys].sort() }, null, 2),
    )
  }
  const bytes = write && fs.existsSync(outfile) ? fs.statSync(outfile).size : Number((result.metafile?.outputs[outfile.split(path.sep).join('/')]?.bytes) || 0)
  return { slug, bytes, hostKeys: [...keys].sort() }
}

/** 出厂目录里**源码已经删掉的包**要一起清掉。
 *  为什么这一半必须在这儿，而不是"谁退役包谁手工去删"：本脚本此前只写不删，于是退役的包在出厂目录里
 *  一直攒着 —— 今天实测红在 dist-parity 第④条（包内 160 枚 vs `src/node-packages` 156 枚，
 *  多出来的是 `kb-gene-harvest` / `kb-gene-source` / `kb-score` / `st-alphalab` 四枚退役包）。
 *  三条边界：① 只动**目录**（`host-modules.json` 那类非包文件一律不碰）；
 *  ② 只动源码里确实没有的同名目录（认 slug，不认"长得像包"）；
 *  ③ 调用方在 `--only=` 那一档不许调它（部分构建会把没点名的那几百枚全删了）。 */
export function pruneStalePackages(destRoot: string, slugs: string[]): string[] {
  if (!fs.existsSync(destRoot)) return []
  const keep = new Set(slugs)
  const stale = fs
    .readdirSync(destRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !keep.has(d.name))
    .map((d) => d.name)
  for (const name of stale) fs.rmSync(path.join(destRoot, name), { recursive: true, force: true })
  return stale
}

async function main(argv: string[]): Promise<number> {
  const srcRoot = PKG_SRC
  const argOf = (n: string, d: string) => {
    const h = argv.find((a) => a.startsWith(`--${n}=`))
    return h ? h.slice(n.length + 3) : d
  }
  const write = argv.includes('--write')
  const dest = path.resolve(argOf('dest', path.join(ROOT, 'build', 'node-packages')))
  const only = argOf('only', '').split(',').map((s) => s.trim()).filter(Boolean)
  const all = packageSlugs(srcRoot)
  const slugs = only.length ? all.filter((s) => only.includes(s)) : all
  if (!slugs.length) {
    console.error('CHECK=RED 一只包都没找到（包根 = ' + srcRoot + '）')
    return 1
  }
  if (!write) {
    const gaps = await packageTypeGaps(slugs, srcRoot)
    console.log(`DRY-RUN 未落手：会编 ${slugs.length} 只包到 ${dest}（--write 才落盘）`)
    console.log('  宿主共享：包外 import 一律换成 __AZIYA_HOST__.mod(key)，不打进各包产物')
    console.log(gaps.length ? `  TYPES=RED ${gaps.length} 枚包在构建期读不出类型清单：` : `  类型清单：${slugs.length} 枚全读得出（产物清单里的 types 不会有空的那格）`)
    gaps.forEach((g) => console.log(`    · ${g.slug} ⇒ ${g.原因}`))
    return gaps.length ? 1 : 0
  }
  // 读不出类型就不许发：产物清单里那格空数组，下游按它算闭包就会**整域少发包**（实测 WQ 域 0 枚）
  const gaps = await packageTypeGaps(slugs, srcRoot)
  if (gaps.length) {
    console.error(`TYPES=RED ${gaps.length} 枚包在构建期读不出类型清单 ⇒ 一只包都不编（先把它自己的类型表接进 src/lib/package-types.ts 的梯子）`)
    gaps.forEach((g) => console.error(`  · ${g.slug} ⇒ ${g.原因}`))
    return 1
  }
  fs.mkdirSync(dest, { recursive: true })
  const hostKeys = new Set<string>()
  const built: BuiltPackage[] = []
  for (const slug of slugs) {
    try {
      const r = await buildOnePackage(slug, dest, srcRoot, true)
      built.push(r)
      r.hostKeys.forEach((k) => hostKeys.add(k))
    } catch (e) {
      console.error(`BUILD=RED ${slug}: ${(e as Error).message.split('\n')[0]}`)
      return 1
    }
  }
  const totalKb = built.reduce((a, b) => a + b.bytes, 0) / 1024
  console.log(`WROTE=${built.length} 只包 → ${dest}（合计 ${totalKb.toFixed(0)} kB）`)
  console.log(`  宿主共享模块 ${hostKeys.size} 个键（第三步的注入表就按这份清单生成）`)
  // 源码里已退役的那几枚必须一起从出厂目录清掉（见 pruneStalePackages 的头注）——
  // `--only=` 那一档**不剪**：部分构建时 slugs 只有一小撮，剪就是把别人几百枚包全删了。
  if (!only.length) {
    const stale = pruneStalePackages(dest, all)
    if (stale.length) console.log(`  PRUNED=${stale.length} 只源码里已不存在的包：${stale.join(', ')}`)
  }
  fs.writeFileSync(path.join(dest, 'host-modules.json'), JSON.stringify([...hostKeys].sort(), null, 2))
  // 宿主注入表：按这份键清单生成**显式**的动态 import 表（通配 glob 会把整个 src 拽进模块图，实测弄红过 build）
  const mapFile = path.join(ROOT, 'node-packages', 'host-map.generated.ts')
  const entries = [...hostKeys].filter((k) => !k.startsWith('node:')).sort()
  const lines = [
    '// 由 src/sys-build-node-packages.ts 生成 —— 不要手改（改包后重跑 --write 会自动更新）',
    '// 外置包的 index.mjs 里 `__AZIYA_HOST__.mod(key)` 就查这张表；键 = 相对仓库根的 src/... 或裸包名。',
    '// ⚠ 命中「Node-only」名单的那几枚**故意**给空壳：vite 把它们外部化了，产物里没有那条 URL，',
    '//    装机 file:// 下发 import("../…") 就是 404 ⇒ 整枚包装载失败（名单见 src/lib/node-only-modules.ts）。',
    'export const HOST_MAP: Record<string, () => Promise<unknown>> = {',
  ]
  let stubbed = 0
  for (const k of entries) {
    if (isNodeOnlyModule(k)) {
      stubbed++
      lines.push('  ' + JSON.stringify(k) + ': async () => ({}), // Node-only：浏览器侧不调用它，给空壳不给 404 的 URL')
      continue
    }
    const spec = k.startsWith('src/') ? "./" + k.slice(4) : k
    lines.push('  ' + JSON.stringify(k) + ': () => import(' + JSON.stringify(spec) + '),')
  }
  lines.push('}')
  lines.push('')
  fs.writeFileSync(mapFile, lines.join(String.fromCharCode(10)))
  console.log(`  宿主注入表 → node-packages/host-map.generated.ts（${entries.length} 个键，跳过 node:* ${hostKeys.size - entries.length} 个，其中 Node-only 给空壳 ${stubbed} 个）`)
  // 顺序闸：这张表是被 vite 打进渲染层产物的，**改在 bundle 之后 = 那份产物用的还是旧表**。
  // 2026-10-21 装机实测到的正是这一格：表 14:36 重写、bundle 14:35:48 构建 ⇒ 盘上那 5 枚知识库
  // 板块 import 不到 `src/lib/kb-wire.ts`，静默不上屏（界面上看着像"没样式"）。
  const builtInfo = path.join(ROOT, 'dist', 'build-info.json')
  if (fs.existsSync(builtInfo) && fs.statSync(builtInfo).mtimeMs > fs.statSync(mapFile).mtimeMs) {
    console.error('CHECK=RED 宿主注入表比 dist 那份产物**新** ⇒ 渲染层里烘的还是旧表，装机档会少注册几枚包')
    console.error('  处置：先跑本脚本再 `npm run build`（`npm run dist:prep` 已按这个顺序排好）')
    return 1
  }

  const sample = built[0]
  console.log(`  样本 ${sample.slug}: ${sample.bytes} B、用到 ${sample.hostKeys.length} 个宿主键`)
  return 0
}

if ((process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/' + SELF_NAME)) {
  process.exit(await main(process.argv.slice(2)))
}
