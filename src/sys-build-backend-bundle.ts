/**
 * src/scripts/build-backend-bundle.ts — 把后端 src/mock/server.ts 编成装机形态的 resources/mock-server.js。
 * 为什么：开发态 Node 原生擦类型直接跑 .ts，装机态 Electron 自带的 Node 没有类型擦除能力；此前靠手搓 gitignored 产物，换机就没人能重生成。
 * 两条边界（实测）：① 后端三方依赖只有 `ws` 一片，产物自带它、装机不需要 node_modules；② 后端用了 `node:sqlite`（Node 22.5+），Electron 的 Node 必须也有它 —— 脚本用 --check 打印产物里保留的 bare 说明符，不假装是打包器的事。
 * 用法：node src/scripts/build-backend-bundle.ts（默认 dry-run）/ --write / --check（产物不存在或与源码脱节即退 1）。
 */
import { build, type Plugin } from 'esbuild'
const SELF_NAME = import.meta.url.split('/').pop()
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const OUT_DIR = 'build'
const OUT_FILE = 'mock-server.js'
/** 后端产物旁边必须有的独立工作进程（原生推理不能塞进 bundle 的同步路径里跑）：
 *  · voice 两个 = 本地语音听写/朗读（worker_threads）；
 *  · llama 一枚 = 内置大模型引擎的执行者（fork 出去动态 import node-llama-cpp）。
 *  ⚠ 名字只有 .js 一形，与 runner（voice-*-runner.ts）和 resolveWorkerPath（llama-inproc.ts）同源 ——
 *    2026-11-11 实测史：10-26 electron-builder.yml 曾把 voice 两个改名 .mjs，llama 那枚从来没人拷，
 *    装机包三处断点（听写/朗读/本地模型全废）就是这一格漏的。改名必须三处同动，别再只动一边。 */
const WORKER_FILES = [
  { file: 'voice-local-worker.js', label: '本地语音工作进程' },
  { file: 'voice-tts-worker.js', label: '本地朗读工作进程' },
  { file: 'llama-inproc-worker.js', label: '内置引擎（本地大模型）工作进程' },
]

/** ESM 产物里嵌 CJS 时要的那根 `require`（判据只在这一处，锁与 plan() 共读同一个常量）。 */
export const esmRequireBanner = `
import { createRequire as __aziyaCR } from 'node:module'; const require = __aziyaCR(import.meta.url);`

/**
 * CJS 时代的 `__dirname` / `__filename` 在 ESM 产物里必须换名重建。
 * 为什么不直接用 banner 定义这两个名字：Node 只要在同一份 ESM 里同时看见 `__dirname` 字样与
 * 顶层 await（打进来的 @larksuiteoapi/node-sdk 就带 TLA），就以 ERR_AMBIGUOUS_MODULE_SYNTAX
 * 拒绝加载 —— 2026-10-25 装机形态模拟实测，后端一行业务都没跑到。于是把这两个标识符整体改名
 * （见 plan() 的 define），banner 里用新名字接住。
 */
export const esmDirBanner = `
import { fileURLToPath as __aziyaF2P } from 'node:url'; import { dirname as __aziyaDirOf } from 'node:path'; const __aziyaFilename = __aziyaF2P(import.meta.url); const __aziyaDirname = __aziyaDirOf(__aziyaFilename);`

/** `.vue` 换成一份空壳组件打进产物，**不标 external**。
 *  为什么：`capability-renderers.ts` 静态引着一片 UI 兜底件（服务端永不执行到），但 ESM 的 import 是**加载期**
 *  解析的 —— 标成 external 之后，装机那颗 Node 在跑第一行业务代码之前就以 `ERR_MODULE_NOT_FOUND` 死了
 *  （2026-10-19 实测：`Cannot find module .../capabilities/CapabilityJsonFallback.vue`，界面停在启动故障门）。
 *  空壳让这一格变成"能加载、拿到的是一个不渲染的组件"，而服务端代码只把它当注册表里的值存着。 */
const VUE_STUB = 'aziya-backend-vue-stub'
export const vueStub: Plugin = {
  name: 'vue-stub',
  setup(b) {
    b.onResolve({ filter: /\.vue$/ }, () => ({ path: VUE_STUB, namespace: VUE_STUB }))
    b.onLoad({ filter: /^.*$/, namespace: VUE_STUB }, () => ({
      contents: 'export default { name: "BackendVueStub" }',
      loader: 'js',
    }))
  },
}

export interface BackendBundlePlan {
  entry: string
  outfile: string
  /** esbuild 的入参：装机形态要的是 ESM + Node 平台 + 只留 electron 为 external */
  opts: Record<string, unknown>
}

/** 判据只在这一处：入口、产物名与三档 esbuild 参数（打包命令与本脚本共读，不各写一遍） */
export function plan(root: string): BackendBundlePlan {
  return {
    entry: path.join(root, 'src', 'sys-server.ts'),
    outfile: path.join(root, OUT_DIR, OUT_FILE),
    opts: {
      entryPoints: [path.join(root, 'src', 'sys-server.ts')],
      outfile: path.join(root, OUT_DIR, OUT_FILE),
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      // electron 由运行时提供；node:* 在 platform=node 下本来就 external，ws 被打进来（装机不需要 node_modules）
      external: ['electron'],
      // ESM 产物里嵌着 CJS 的三方（实测 `ws` 的 wrapper.mjs 走 `__require('events')`）⇒ 加载期就
      // `Dynamic require of "events" is not supported`，后端一行业务都没跑到。esbuild 只补前半段，
      // 后半段要给它一根真的 `require`：createRequire(import.meta.url) 是 ESM 侧的标准接法。
      banner: {
        js: esmRequireBanner + esmDirBanner,
      },
      define: {
        __dirname: '__aziyaDirname',
        __filename: '__aziyaFilename',
        __APP_VERSION__: JSON.stringify(JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json'), 'utf8')).version || ''),
      },
      plugins: [vueStub],
      metafile: true,
      sourcemap: false,
      logLevel: 'warning',
    },
  }
}

/** 产物里仍然保留的 bare 说明符（= 装机那台机器必须自己有的东西）。
 *  ⚠ 不拿正则扫产物文本 —— 实测那样会把被打进来的库源码里的字符串字面量（babel 的 fixture 里就有
 *  `foo` / `bar` / `some-module`）一起报成说明符，读数全是噪声。口径只有一个：**esbuild 自己的 metafile**。 */
export function externalFromMetafile(meta: unknown, outFile: string): string[] {
  const outputs = (meta as { outputs?: Record<string, { imports?: Array<{ path: { external?: boolean; text?: string } }> }> }).outputs
  const entry = outputs?.[outFile.split(path.sep).join('/')]
  if (!entry) return []
  return [...new Set((entry.imports || []).filter((i) => i.path?.external).map((i) => String(i.path.text)).filter(Boolean))].sort()
}

/** 产物文本里仍然指向 `.vue` 的说明符 —— 装机那颗 Node 在加载期就会找不到它们。
 *  形状取自 esbuild 的输出：import/require 后面那对字符串字面量。 */
export function vueSpecifiers(file: string): string[] {
  if (!fs.existsSync(file)) return []
  const s = fs.readFileSync(file, 'utf8')
  const re = /(?:from|require\()\s*['"]([^'"]*\.vue)['"]/g
  const found = new Set<string>()
  let m
  while ((m = re.exec(s))) found.add(m[1])
  return [...found].sort()
}

function stamp(file: string): { exists: boolean; mtimeMs: number; bytes: number } {
  try {
    const st = fs.statSync(file)
    return { exists: true, mtimeMs: st.mtimeMs, bytes: st.size }
  } catch {
    return { exists: false, mtimeMs: 0, bytes: 0 }
  }
}

async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
  const p = plan(root)
  const before = stamp(p.outfile)
  const newestSource = (() => {
    // 只看入口那一片的 mtime 不够：esbuild 会跟着 import 图走，脱节判断按「产物比图里任何一片源码旧」算
    const files: string[] = []
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name)
        if (e.isDirectory()) { if (e.name !== 'node_modules') walk(f) }
        else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) files.push(f)
      }
    }
    walk(path.join(root, 'src'))
    return Math.max(...files.map((f) => fs.statSync(f).mtimeMs), 0)
  })()

  if (argv.includes('--check')) {
    if (!before.exists) { console.error(`CHECK=RED 产物不在盘上：${path.relative(root, p.outfile)} ⇒ 跑 --write`); return 1 }
    if (before.mtimeMs < newestSource) {
      console.error(`CHECK=RED 产物比源码旧（产物 ${new Date(before.mtimeMs).toISOString()} / 最新源码 ${new Date(newestSource).toISOString()}）⇒ 装机形态会跑一份过期的后端，重跑 --write`)
      return 1
    }
    console.log(`CHECK=OK ${path.relative(root, p.outfile)} ${(before.bytes / 1024).toFixed(1)} kB`)
    const [firstWorker, ...restWorkers] = WORKER_FILES
    const workerOut = path.join(path.dirname(p.outfile), firstWorker.file)
    const workerStat = stamp(workerOut)
    if (!workerStat.exists) { console.error(`CHECK=RED ${firstWorker.label}不在产物旁边：${path.relative(root, workerOut)} ⇒ 跑 --write`); return 1 }
    if (workerStat.mtimeMs < newestSource) { console.error(`CHECK=RED ${firstWorker.file} 比源码旧 ⇒ 跑 --write`); return 1 }
    console.log(`CHECK=OK ${path.relative(root, workerOut)} ${(workerStat.bytes / 1024).toFixed(1)} kB`)
    for (const worker of restWorkers) {
      const out = path.join(path.dirname(p.outfile), worker.file)
      const st = stamp(out)
      if (!st.exists) { console.error(`CHECK=RED ${worker.label}不在产物旁边：${path.relative(root, out)} ⇒ 跑 --write`); return 1 }
      if (st.mtimeMs < newestSource) { console.error(`CHECK=RED ${worker} 比源码旧 ⇒ 跑 --write`); return 1 }
      console.log(`CHECK=OK ${path.relative(root, out)} ${(st.bytes / 1024).toFixed(1)} kB`)
    }
    const leaked = vueSpecifiers(p.outfile)
    if (leaked.length) {
      console.error(`CHECK=RED 产物里还留着 .vue 说明符（${leaked.join(', ')}）⇒ 装机那颗 Node 加载期就 ERR_MODULE_NOT_FOUND，后端一行都没跑到`)
      return 1
    }
    return 0
  }

  if (!argv.includes('--write')) {
    console.log(`DRY-RUN 未落手：会写 ${path.relative(root, p.outfile)} + ${WORKER_FILES.map((w) => w.file).join('、')}（本地语音/朗读/内置引擎工作进程）`)
    console.log(`  现在盘上那一份 ⇒ ${before.exists ? `${(before.bytes / 1024).toFixed(1)} kB / ${new Date(before.mtimeMs).toISOString()}` : '没有'}`)
    console.log('  --write 才落盘（format=esm · platform=node · external 只留 electron，ws 打进来）')
    return 0
  }

  if (!fs.existsSync(path.dirname(p.outfile))) fs.mkdirSync(path.dirname(p.outfile), { recursive: true })
  const result = await build(p.opts as Parameters<typeof build>[0])
  const after = stamp(p.outfile)
  if (!after.exists) { console.error('esbuild 回执成功但产物不在盘上 ⇒ 不当绿'); return 1 }
  // 独立工作进程是单独的 .js（原生推理不能塞进 bundle 的同步路径里跑）：必须落在 bundle 旁边 ——
  // 打包时 extraResources 按同一相对位置搬到 resources/ 根。
  const [firstWorker, ...restWorkers] = WORKER_FILES
  const workerSrc = path.join(root, 'src', firstWorker.file)
  const workerOut = path.join(path.dirname(p.outfile), firstWorker.file)
  // 用 writeFile 而不是 copyFile：Windows 的复制会保留源文件 mtime，--check 会把「刚写完的工作进程」
  // 判成比源码旧（实测第一次就红了）；写入时间 = 这一刻才是「产物是最新的」的正确读数。
  fs.writeFileSync(workerOut, fs.readFileSync(workerSrc))
  console.log(`WROTE ${path.relative(root, workerOut)} ${(fs.statSync(workerOut).size / 1024).toFixed(1)} kB（${firstWorker.label}）`)
  for (const worker of restWorkers) {
    const src = path.join(root, 'src', worker.file)
    const out = path.join(path.dirname(p.outfile), worker.file)
    fs.writeFileSync(out, fs.readFileSync(src))
    console.log(`WROTE ${path.relative(root, out)} ${(fs.statSync(out).size / 1024).toFixed(1)} kB（${worker.label}）`)
  }
  const relOut = path.relative(root, p.outfile).split(path.sep).join('/')
  const ext = externalFromMetafile(result.metafile, relOut)
  console.log(`WROTE=1 ${relOut} ${(after.bytes / 1024).toFixed(1)} kB`)
  console.log(`  metafile 这一趟报出的 external 说明符 ⇒ ${ext.length ? ext.join(', ') : '(空)'}`)
  if (ext.length === 0) console.log('  ⚠ 空读数不等于"什么都自带"：`node:*` 走 platform=node 那条路、.vue 走空壳插件那条路，都不进 outputs.imports。')
  const leaked = vueSpecifiers(p.outfile)
  console.log(leaked.length ? `  ⚠ 产物里仍指向 .vue：${leaked.join(', ')} ⇒ 加载期必炸` : '  产物里没有 .vue 说明符（空壳那条路生效）')
  console.log('  ⚠ 未证：这份 bundle 还没在 Electron 那颗 Node 里真起过（后端用了 node:sqlite，那是 Node 22.5+ 的内置模块）⇒ 装机态能不能起来要单验，不在这里替它担保。')
  return 0
}

// 入口判定用仓内主流的后缀匹配（dead-exports.ts / commit-gate.ts 同族），不用 path.resolve 严格相等：
// 严格相等会被 junction 劈开 —— 仓库经 `Downloads/openaziya` → `.aziya/openaziya` 的 junction 打开时，
// argv[1] 与 import.meta.url 一边是 junction 路径一边是真实路径，永不相等 ⇒ 整个 CLI 静默 no-op
// （exit 0、零输出、假成功，2026-11-02 在两条路径下实测复现）。
const invoked = (process.argv[1] ?? '').replace(/\\/g, '/')
if (invoked.endsWith('/' + SELF_NAME)) {
  process.exit(await main())
}
