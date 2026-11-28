import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
import fs from 'node:fs'
import { execSync } from 'node:child_process'
// 那张「浏览器拿不到、只在 Node 执行期跑」的名单只有一处定义，导出表的 loader 共读它
import { isNodeOnlyModule } from './src/node-only-modules.ts'

// ── 关于页版本号自动迭代 (2026-10-01): 以 git commit 总数作为构建迭代号注入前端。
// 每次提交 → 计数 +1 → 关于页版本号自动迭代, 无需手工维护 (满足「自动迭代」诉求)。
// git 不可用时回落 0, 不阻断构建。
function getCommitCount(): number {
  try {
    const out = execSync('git rev-list --count HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
    const n = parseInt(out, 10)
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

// ── 构建指纹 (2026-10-16 关于页改版): 短 SHA + 构建时间, 与提交数同源注入。
// 关于页 Hero 展示「提交 #N · SHA xxx · 构建于 ...」—— 「数据老」的根治是让每次构建
// 自带可核验指纹, 而不是靠人眼比对版本号。git 不可用时回落空串, 不阻断构建。
function getCommitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
  } catch {
    return ''
  }
}

// ── 2026-11-07 卡顿排查：只有网络盘才开轮询 ──
// usePolling 在本地 NTFS 上是纯浪费：整仓约 3500 枚文件，实测单次全树 stat 约 2.3s，
// 而 interval 是 800ms ⇒ 每个 Vite 进程常年铺满 libuv 4 线程池（实测 4 个线程各 43~50%），
// 模块读取与 stat 抢同一批线程 ⇒ 壳里点一下就卡。本地盘直接用原生 fs.watch 事件。
// 网络盘（原 Z: = \\<host>\<share>）才必须轮询：chokidar 的原生 watch 在 SMB 上直接崩 errno -4094。
function isNetworkRoot(root: string): boolean {
  if (root.startsWith('\\\\')) return true
  if (process.platform !== 'win32') return false
  try {
    // fsutil 的输出随系统语言本地化：英文 Remote/Network，中文「远程/网络」
    const out = execSync(`fsutil fsinfo drivetype "${root}"`, { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).toString()
    return /remote|network|远程|网络/i.test(out)
  } catch {
    return false
  }
}

// ── nodes-66 方案 B (2026-09-19): 盘符大小写归一（根治「vite build 非确定性复制 pinia」）──
// 根因（诊断构建实证）: Windows 下模块 id 的盘符大小写**不统一** ——
//   纯 .ts 相对链继承 cwd 的盘符大小写（f:/…），而 .vue 的 `?vue&type=script`
//   虚拟模块 id 为大写盘符（F:/…）。同一 pinia 经两条大小写不同的 id 链
//   各实例化一次 → vendor-vue 内出现两份 defineStore/activePinia → 主视图
//   `activePinia undefined` 白屏。历史定性「非确定性 flake」实为启动 vite 时
//   cwd 盘符大小写随 shell 而异所致。还观测到 `../../../F:/...` 形态的畸形拼接 id。
// 修复: 把一切「相对 / 畸形 / 小写盘符 / 裸导入」specifiers 统一到大写盘符绝对路径，
//   再经 this.resolve 交回 Vite 做真实解析（扩展名补全/目录 index 不受影响）。
//   裸导入 (如 `import { createPinia } from 'pinia'`) 的解析目录随**导入方**盘符大小写而异:
//   main.ts 入口链 (f:/) 与 .vue 虚拟模块链 (F:/) 各得一份 pinia → 双实例 → activePinia undefined。
//   用「大写盘符的项目根锚点」作为裸导入的 importer 提示, 强制其解析到同一 id。
// ⚠ 一切仓库内锚点必须从 **ROOT 派生**，不许用 import.meta.url（）：
//   本仓 Downloads 侧是 junction、preserveSymlinks:true 刻意不 realpath ⇒ 模块 id 随 cwd 走
//   （junction cwd 下是 Downloads 路径，实路径 cwd 下是 .aziya 路径）。而 import.meta.url 恒为
//   实路径（Node 解析配置文件自己时穿过了 junction）⇒ junction cwd 下 alias 键与模块 id 永不相等
//   （实测：runtime-data stub 失配被静态打进包，app-core 大 48KB，chunk 图分叉）。
//   ROOT 取 process.cwd()：build.ts 以位置参数把 cwd 派生值传给 vite（npm scripts 恒在包根执行），
//   与模块 id 同一坐标系。
function fixCase(p: string): string {
  const norm = p.replace(/\\/g, '/')
  return /^[a-z]:/.test(norm) ? norm[0].toUpperCase() + norm.slice(1) : norm
}
const ROOT = fixCase(path.resolve(process.cwd()))
const VITE_ROOT = 'src'
function normalizeDriveCase(): Plugin {
  const QUERY_RE = /[?#]/
  // 项目根锚点 (vite.config.ts 自身即位于项目根): 裸导入解析的统一提示目录
  const ROOT_ANCHOR = fixCase(path.join(ROOT, 'package.json'))
  return {
    name: 'normalize-drive-case',
    enforce: 'pre',
    async resolveId(id, importer) {
      const qAt = id.search(QUERY_RE)
      const raw = qAt >= 0 ? id.slice(0, qAt) : id
      const query = qAt >= 0 ? id.slice(qAt) : ''
      const isBare = !/^[a-zA-Z]:[\\/]/.test(raw) && !raw.startsWith('./') && !raw.startsWith('../') && !raw.startsWith('\0')
      if (isBare) {
        // 裸导入: 统一经大写根锚点解析 (含无 importer 提示的裸导入, 一并归一)
        try {
          const r = await this.resolve(raw + query, ROOT_ANCHOR, { skipSelf: true })
          if (r) return r.id
        } catch { /* 走默认解析 */ }
        return null
      }
      if (!importer || !/^[a-zA-Z]:/.test(importer)) return null
      let target: string | null = null
      const malformed = /^(?:\.\.\/)+((?:[a-zA-Z]):[\\/].*)$/.exec(raw)
      if (malformed) {
        target = malformed[1]
      } else if (/^[a-zA-Z]:[\\/]/.test(raw)) {
        target = raw
      } else if (raw.startsWith('./') || raw.startsWith('../')) {
        const qImp = importer.search(QUERY_RE)
        const impPath = fixCase(qImp >= 0 ? importer.slice(0, qImp) : importer)
        target = path.win32.join(path.win32.dirname(impPath), raw)
      } else {
        return null
      }
      const fixed = fixCase(target) + query
      try {
        const r = await this.resolve(fixed, importer, { skipSelf: true })
        if (r) return r.id
      } catch { /* 走默认解析 */ }
      return null
    },
  }
}

export default defineConfig({
  root: 'src',
  // 依赖预构建缓存的落点：默认会落在**仓库根**的 `.vite/`（实测 12MB，2026-10-27 生）。
  // 根目录只许留白名单那几件（宪法 §0 铁律 + §2.13），`.vite/` 不在名单里 ⇒ 仓库卫生锁 ① 会红。
  // 临时件唯一落点是 `.tmp/<所有者>/`（§2.13）⇒ 指到 `.tmp/vite/`。
  cacheDir: '.tmp/vite',
  // 关于页版本号：注入 git commit 总数（自动迭代，每次提交 +1）。前端经 __APP_COMMITS__ 读取。
  define: {
    __APP_COMMITS__: JSON.stringify(getCommitCount()),
    __APP_COMMIT_SHA__: JSON.stringify(getCommitSha()),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  // 注：本仓库位于网络映射盘 Z: (= \\203.0.113.10\临时\openaziya)，Vite 5 在 build 时
  // 内部会把 cwd 还原为 UNC 真身导致 index.html 解析畸形 ENOENT(§2.4 UNC 陷阱)。
  // 这里不设 root，改由调用方以位置参数传入： `vite build z:/openaziya`（A4 验证通过）。

  plugins: [
    normalizeDriveCase(),
    vue(),
    {
      name: 'write-build-info',
      writeBundle(output) {
        if (!output.dir) return
        fs.writeFileSync(path.join(output.dir, 'build-info.json'), JSON.stringify({ builtAt: new Date().toISOString() }, null, 2))
      },
    },
    {
      name: 'strip-crossorigin-for-electron',
      // Electron 打包用 loadFile 走 file:// 协议。Vite 默认给 module script 加
      // crossorigin 属性，在 file:// 下浏览器会以 CORS 模式请求同源 file 资源、
      // 因无 CORS 响应头而失败，导致整页白屏、点啥没反应。移除该属性即可在
      // file:// 同目录正常加载 ESM。
      transformIndexHtml(html) {
        return html.replace(/\s+crossorigin(="[^"]*")?/g, '')
      },
    },
  ],
  resolve: {
    // preserveSymlinks:true —— 与 vitest.config.ts 同源修复（§2.4 UNC 陷阱）：
    // 本仓位于网络映射盘 Z: (= \\<host>\<share>\openaziya)，Vite/rollup 内部 realpath 会把
    // cwd/root 还原成 UNC 真身（且共享段被按 GBK 污染成乱码），构建时 index.html
    // 解析成 Z:\openaziya\<user>\<path>\openaziya\index.html → ENOENT。跳过 realpath 直接用
    // 映射盘路径即可正常构建。本地盘（node_modules 无 symlink）下该开关是 no-op，零副作用。
    preserveSymlinks: true,
    alias: {
      '@': path.join(ROOT, 'src'),
      // 2026-11-21：扁平包纳入编译后，import 链把 node:crypto 拖进前端。
      // Vite 对 node: 内建的 named import 直接构建失败，因此 alias 到同步纯 JS 垫片。
      'node:crypto': path.join(ROOT, 'src/browser-node-crypto-stub.ts'),
    },
    // nodes-66 双保险: 强制这些包全仓库单实例 (裸导入解析统一到项目根路径)。
    // 主修复 = normalizeDriveCase 的裸导入归一; dedupe 兜底防回归。
    dedupe: ['vue', 'vue-demi', 'pinia', '@vue/devtools-api'],
  },
  // 静态资源根收拢进 src/public；对外 URL 仍是 /object_info_fallback.json。
  publicDir: path.join(ROOT, 'src/public'), // 不变：src/public 由本轮重建
  // 关键：Electron 打包以 file:// 加载 dist/index.html，资源必须用相对路径，
  // 否则 /assets/xxx.js 会被解析到系统盘根而 404（白屏）。
  base: './',
  // 根治「主视图渲染出错 / 节点全不显示」(2026-09-20 真机实证):
  //   现象 = ErrorBoundary 捕获 `Cannot read properties of null (reading 'ce')`，
  //   栈里 renderSlot 来自 @vue-flow chunk (一份 Vue 副本)，组件实例挂载来自另一份
  //   chunk-LOENNIKQ (另一份 Vue 副本) —— 同一次页面加载混入了两个不同 `?v=` 浏览器哈希。
  //   根因 = Vite 依赖预打包「运行时发现新依赖 → 中途 re-optimize → browserHash 连变」，
  //   浏览器 immutable 缓存仍持旧 chunk，新旧并存即双份 Vue → currentRenderingInstance=null。
  //   本仓 @vue-flow/dockview/markdown 等虽多为静态导入，但经能力包惰性自装载链
  //   (node-capability → import.meta.glob) 在首屏之后才被触达，optimizer 逐批发现 → 反复重打包。
  // 修复 = 显式 include 全部运行时依赖，启动即一次性打全，browserHash 稳定，杜绝中途 re-optimize。
  optimizeDeps: {
    // 2026-10-03 根治「OpenAziya 界面未能正常渲染 / 10 秒内未完成渲染」：
    //   现象 = dev server 对 `/src/App.vue` 回 500，报文原文是
    //   「Failed to parse source for import analysis because the content contains invalid JS syntax.
    //     Install @vitejs/plugin-vue to handle .vue files.」—— 插件明明装着，这句话的意思其实是
    //   **预打包扫描器崩了，config 的插件链没挂上**（同一份 config 起新端口就 200，实测对照）。
    //   崩因 = `optimizeDeps.entries` 没写，vite 默认**从项目根爬所有 .html 当入口**，
    //   而 `data/tmp/verify-browser/` 里躺着 verify 那侧 CDP 跑出来的**浏览器 profile 副本 463MB**
    //   （Edge Shopping / Wallet 扩展的几百个 html）⇒「Failed to scan for dependencies from entries」
    //   ⇒ optimizer 挂 ⇒ 页面拿不到 Vue 运行时 ⇒ 主视图渲染为空。
    //   修 = 入口只声明真正那一个 html（相对 root，避开本仓那条盘符大小写/UNC 拼接陷阱）；
    //   扫描器从此不去猜盘上有什么。
    //   （另一半账在 verify 那侧：CDP 的 user-data-dir 不该落在仓内 `data/` 下 —— 已立案，不代改。）
    entries: ['index.html'],
    include: [
      'vue',
      'pinia',
      '@vue-flow/core',
      'dockview-vue',
      '@xterm/xterm',
      '@xterm/addon-fit',
    ],
  },
  server: {
    // LocalEngine 副本（2026-11-20）：默认端口钉死 8100 —— LocalEngine 专属端口段（前端 8100 / 后端 8101），
    // 与原版 openaziya（vite 5173 / mock 8787）完全隔离，页面默认地址即 8100，无需 ?api= 参数。
    port: 8100,
    // 2026-11-07：端口被占时直接失败，绝不静默漂到 33334。
    // 渲染层的浏览历史等本地状态都按 origin 存在 localStorage，origin 一变（换端口）
    // 就等于"读不到历史"。宁可启动失败报出来，也不让用户以为历史丢了。
    strictPort: true,
    // platform-25: 回环绑定（原 `host: true` = 监听 0.0.0.0，同局域网可直连 dev server，
    // 与 platform-22「mock 后端只绑回环 + token 鉴权」的供血环境安全基线不一致）。
    //
    // 2026-11-07（e2e 底座）：`'localhost'` 在 Node 里交给 dns.lookup 解析，现代 Node 的
    // 默认 result order 是 verbatim ⇒ Windows 上先拿到 `::1` ⇒ Vite 只监听 IPv6 回环，
    // `http://127.0.0.1:33333` 直接 ERR_CONNECTION_REFUSED、页面全白（实测）。
    // 显式写 `127.0.0.1` 把监听钉在 IPv4 回环：两条回环地址都可达（Chromium 对 localhost
    // 会先试 ::1 再回落 IPv4；Node 22+ 的 autoSelectFamily 同样会回落）。
    // 仍然只绑回环，不回到 `0.0.0.0` 的局域网暴露面。
    host: '127.0.0.1',
    // 2026-09-28：网络映射盘上 chokidar 的原生 fs.watch 直接崩（`errno -4094 UNKNOWN syscall watch`），
    // vite dev 一启动就挂 → Electron 加载 localhost:33333 得到空白页。那种盘必须轮询。
    // 2026-11-07：轮询改为**按盘型判定**（见文件上方 isNetworkRoot）—— 本地 NTFS 走原生事件。
    // 本地盘开轮询的代价是每 800ms 把全树 stat 一遍，实测把 libuv 4 线程池常年占满，
    // 模块读取被迫排队；这正是「没做什么也卡」的主要来源之一。
    watch: {
      usePolling: isNetworkRoot(path.resolve(process.cwd())),
      interval: 800,
      // `**/data/**` 是这一轮补的：`data/` 是**运行期被应用自己写**的那棵树（工作流图、会话、
      // 任务清单、verify 的 CDP 副本 463MB…）。轮询它既白烧 CPU（本盘 usePolling 每次全树扫），
      // 又会把「应用刚存了一张图」变成一次 dev 重载 —— 用户看到的是页面自己闪没。
      ignored: ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/dist-verify*/**', '**/.tmp*/**', '**/data/**', '**/.aziya/**', '**/.trash-ninfer/**'],
    },
    proxy: {
      '/api/stats': 'http://127.0.0.1:8095',
      '/api/context/text': 'http://127.0.0.1:8095',
      // LocalEngine 副本（2026-11-20）：前端统一走 8100 单端口，后端是本副本 mock（8101，数据根锁仓库内）。
      // /api 通配 + /ws（WebSocket 代理）；原逐条列表保留在下方兜底（历史路径形态各異時的保险）。
      '/api': 'http://localhost:8101',
      '/ws': { target: 'ws://localhost:8101', ws: true },
      '/dsh': {
        target: 'http://127.0.0.1:8095', ws: true, changeOrigin: true,
        headers: { Origin: 'http://127.0.0.1:8095' },
        configure(proxy) {
          proxy.on('proxyReqWs', req => req.setHeader('Origin', 'http://127.0.0.1:8095'))
        },
      },
      // /object_info 走代理；/object_info_fallback.json 不走代理 —— bypass 让 Vite 从 src/public 静态返回。
      // (Vite proxy 做 path.startsWith 匹配，/object_info 会命中 /object_info_fallback.json，需 bypass 兜底)
      '/object_info': {
        target: 'http://localhost:8101',
        bypass(req) {
          if (req.url && req.url.includes('fallback')) return req.url
        },
      },
      '/object_info_fallback.json': 'http://localhost:8101',
      '/api/prompt': 'http://localhost:8101',
      '/api/queue': 'http://localhost:8101',
      '/api/history': 'http://localhost:8101',
      '/api/exec': 'http://localhost:8101',
      '/api/agent': 'http://localhost:8101',
      '/api/subgraph': 'http://localhost:8101',
      '/api/workflow': 'http://localhost:8101',
      '/api/workflows': 'http://localhost:8101',
      '/api/blueprint_defs': 'http://localhost:8101',
      '/api/nodes': 'http://localhost:8101',
      '/api/edges': 'http://localhost:8101',
      '/api/node-types': 'http://localhost:8101',
      '/api/wq': 'http://localhost:8101',
    },
  },
  // platform-25: preview 同样绑回环——Vite 的 `preview.host` **独立于** `server.host`，
  // 不显式设置时默认监听 0.0.0.0（本机实测 `npm run smoke` 期间为 `0.0.0.0:4173`）。
  // preview 仅本地冒烟使用、不起常驻服务，但同属 dev 工具链暴露面，一并收口。
  // 与 server.host 同因（2026-11-07）：钉 IPv4 回环，127.0.0.1 与 localhost 都可达。
  preview: {
    host: '127.0.0.1',
  },
  build: {
    // LocalEngine 副本（2026-11-20）：root 收进 src/ 后，outDir 默认会落在 src/dist ——
    // 但 router :8095 托管的是仓库根的 dist/，Electron 主进程也是按 <root>/dist 定位。
    // 显式钉回仓库根，产物落点与两条消费方（router / 桌面壳）保持同一格。
    outDir: path.join(ROOT, 'dist'),
    // W1.2: 改回 true —— 此前因沙箱无回收站二进制而关闭，导致 dist/ + dist-verify/
    // + dist-verify2/ 累积 500+ 历史残留（最大单个 index-*.js 达 3.03MB），
    // 使任何基于 dist 目录大小的体积度量失真。改回后每次构建产物即为真实体积。
    emptyOutDir: true,
    // W1.4: 显式化此前依赖默认值的构建配置项（chunkSizeWarningLimit 默认 500、
    // assetsInlineLimit 默认 4096、sourcemap 默认 false），便于后续体积治理对照。
    chunkSizeWarningLimit: 600,
    assetsInlineLimit: 4096,
    sourcemap: false,
    reportCompressedSize: true,
    // W2.2: 把仅服务于两个非首屏聊天视图的 vendor-markdown(92.92KB) 移出首屏预载。
    // 该 chunk 只被 AppShellView/AgentChatView 两个异步 chunk 依赖，Vite 默认会对其
    // 依赖做「提升预载」写入 index.html 的 modulepreload，导致首屏白白预取 92KB。
    // 用官方 resolveDependencies 精准过滤：它只在运行时（切到聊天视图）按需加载。
    modulePreload: {
      resolveDependencies(_filename, deps) {
        return deps.filter((dep) => !/vendor-markdown/.test(dep))
      },
    },
    // 拆包：把重型第三方依赖拆成独立 vendor chunk，
    // 消除主 chunk >500kB 告警并提升首屏加载（vendor 可独立缓存）。
    // 注意：base:'./' 已保证相对路径，file:// 下多 chunk 仍可正常加载。
    rollupOptions: {
      // 两页入口：主界面 + 桌面宠物（独立透明浮窗，pet.html；不引主包的 store/依赖）
      // ⚠ 必须给**相对**路径（）：此前用 import.meta.url 锚绝对路径，Node 会把 junction
      // 解析到实路径 —— 从 Downloads 联结点 cwd build 时 rollup 收到 `../../.aziya/openaziya/pet.html`
      // 直接拒收（实测复现于 vite:build-html emitFile）。相对路径由 vite 按 root 解析，root 由
      // build.ts 显式传 cwd 派生值 ⇒ 两条 cwd 路径构建同型。
      input: {
        main: path.join(ROOT, 'src/index.html'),
        // 桌面宠物独立页（media-pet-window 装机态 loadFile dist/pet.html）：独立 bundle，不引主包的
        // store/依赖。此前 input 只剩 main 一格，页面从未被打出来 ⇒ 主进程开机即起宠物窗却
        // ERR_FILE_NOT_FOUND（2026-11-27 修）。
        pet: path.join(ROOT, 'src/pet.html'),
      },
      // 2026-10-05: lib/dev-env-store.ts 是 Node 侧「开发环境」读取器（文件头自称
      // 「只允许被动态 import」），其函数内 await import('../mock/runtime-data.ts')
      // 指向 node:fs/node:url 域 —— rollup 默认**跟随动态 import** 打包目标，导致
      // vite-browser-external 上 named import（fileURLToPath）build 即崩（dist 半成品白屏）。
      // 修 = external 掉这条链：动态 import 原样保留在产物里，浏览器侧永不执行到
      // （唯一调用方是 runtime/executors 的工具 execute，跑在 Node 后端），不炸也不打包。
      // 静态消费方 mock/routes-env.ts / routes-llm.ts 是后端文件，本就不进前端 bundle。
      //
      // 2026-10-11 补：下面这几片叶也走同一条 external，不是新判据、是同一把尺。
      // `common/local-pose.ts`、`common/local-python.ts`、`qwen21-blueprint/local-pose.ts`、
      // `qwen21-replica/local-upscale.ts` 用**相对** specifier 引 mock/runtime-data.ts
      // （`'../../mock/runtime-data.ts'`），而上面那条 alias 的 key 是**绝对路径** ⇒
      // 相对写法命中不了 alias，真·Node 文件被静态打进前端 chunk，`fileURLToPath` named import
      // 当场 build 崩。这几片都是 Node-only 执行器（spawn 本地 python），浏览器侧永不执行，
      // 与 dev-env-store 同型同判据，因此并入 external 名单。
      // stub 头注明写它只满足 build 形状，越扩越全 = 把浏览器→Node 的违规边藏起来。
      //
      // 2026-10-19 交付实测把名单收窄了两格，而且**不是改判据、是那条判据本身错了**：
      // `mock/runtime-data.ts` 与 `mock/comfy-python.ts` 都被打成了**静态**说明符（产物里
      // `import "../src/mock/runtime-data.ts"` / `import{resolveComfyPython}from"../src/mock/comfy-python.ts"`），
      // dev 有 vite 服务这个 URL、装机态 file:// 下 404 ⇒ 整条模块图断掉 ⇒ 界面永远停在启动门。
      // runtime-data 本来就写成两侧共读（isNode 那一档只做字符串拼接），comfy-python 改成默认导入
      // `node:child_process`（浏览器拿到空壳、浏览器侧不调用 probeTorch）⇒ 两片都能打进产物，不必再 external。
      // 留在名单里的三格是真只在 Node 侧跑、且浏览器侧只经由动态 import 触及（实测过那条链）。
      // 名单本体挪进 src/node-only-modules.ts（一条尺子两处读）。
      external: (id) => isNodeOnlyModule(id),
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) {
            // 业务级分包：把业务代码从主 chunk 分离，便于长期缓存。
            if (/[\\/]src[\\/]node-packages[\\/]/.test(id)) {
              // W2.1 的异步视图**不归入** app-core —— 否则它们会成为 app-core 的
              // 静态依赖而被 modulepreload 预载，异步加载彻底失效（实测已复现）。
              // 放行它们，由 Rollup 各自生成独立异步 chunk，真正按需加载。
              // nodes-66 V2: PageModeView / AppShellView / PageLayoutEditor 已退役 (文件删除)，
              // 仅余 AgentChatView 仍按此策略放行。
              // R157: SettingsModal  likewise 放行 —— 设置窗按需加载，不进 app-core 首屏合体。
              // ⚠ 必须带 query 后缀那一支：SFC 的 script/style 块 id 形如
              //   SettingsModal.vue?vue&type=script…，只匹配裸 .vue$ 会把代码主体漏回 app-core。
              if (/(AgentChatView|SettingsModal)\.vue(\?.*)?$/.test(id)) return
              return 'app-core'
            }
            return
          }
          if (id.includes('@vue-flow')) return 'vendor-vueflow'
          // （裁定3 拆包）：dockview（dock 布局引擎，core 1.63MB + vue 235KB + css 151KB 源）
          // 此前不匹配任何 vendor 规则 ⇒ 被 rollup 默认摊进 app-core（实测 dv- 类名 274 命中）。
          // 纯第三方、零反向依赖（AppDockLayout.vue 单点静态引入），独立成 chunk 无环、可独立缓存；
          // css 门面 id 含 node_modules/dockview-vue/ 路径，一并随规则走。
          if (/node_modules[\\/]dockview(-vue)?[\\/]/.test(id)) return 'vendor-dockview'
          // W1.4: 已移除 vendor-mermaid / vendor-markdown 分支（markdown-it / katex / highlight.js 等死依赖已卸载）
          // W2.4: 修正脆弱的子串匹配 —— 原 `id.includes('vue')` 会把任何路径含
          // "vue" 字样的包（如 xx-vue-yy / myvueutils）都误归入 vendor-vue。
          if (/node_modules[\\/](vue|pinia|@vue)[\\/]/.test(id)) return 'vendor-vue'
        },
      },
    },
  },
})
