/* main.ts — 应用入口；创建 Vue 应用实例, 安装 Pinia, 挂载 App.vue */

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { useUiStore } from './ui-store.ts'
import App from './App.vue'
import { logger } from './core-logger.ts'
import { getHttpBase, buildConnectionConfig } from './core-connection-config.ts'
// T09（TypedCarrier 转正）：schema 聚合接线点 —— 四域 schema（wq.alpha / chat.* / imagegen.artifact）
// 的注册副作用随启动路径一起生效；聚合点见 core-schema-aggregate.ts（注册表自身定义一字未动）。
import './core-schema-aggregate.ts'
// ─── S3.1: 全局运行时错误兜底（未处理 Promise / 未捕获异常不静默白屏） ─
function fmtErr(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)) || '未知错误'
}
window.addEventListener('unhandledrejection', (ev) => {
  ev.preventDefault()
  console.error('[global] unhandledrejection:', ev.reason)
  // 尝试通知用户（ToastContainer 若挂载全局时可用）
  window.dispatchEvent(new CustomEvent('alpha-toast', { detail: { level: 'error', text: '未处理的异步错误：' + fmtErr(ev.reason) } }))
})
window.addEventListener('error', (ev) => {
  // ResizeObserver loop 是浏览器对"观察回调内再次引起布局"的无害跨帧警告；会经 error 事件抛出；布局抖动（如形态切换）常触发一次。非真实故障，忽略以保持控制台干净；（与 index.html 看门狗同规则）
  if (ev && ev.message && /resizeobserver/i.test(ev.message)) return
  console.error('[global] error:', ev.message)
})
window.addEventListener('alpha-toast', ((ev: CustomEvent) => {
  const { level = 'info', text } = ev.detail || {}
  if (text) logger.info('toast', `[${level}] ${text}`)
}) as EventListener)

// ─── platform-22 P0-1: 全局 mock 鉴权注入 ─────────────────────────────────；mock 后端已启用 token 校验（REST/WS 同卡，默认 token='mock'）。渲染层存在多处；绕过 rest.ts / api.ts 的原生 fetch 直连后端；此处统一为「指向后端基址」的请求；注入 Authorization: Bearer <token>，避免逐点改动 ~20 处原生 fetch 造成遗漏
;(function installMockAuth(): void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return
  const nativeFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const base = getHttpBase()
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const variants = [base, base.replace('127.0.0.1', 'localhost'), base.replace('localhost', '127.0.0.1')]
      if (url && variants.some((v) => v && url.startsWith(v))) {
        const token = buildConnectionConfig().token
        if (token) {
          const headers = new Headers(
            init?.headers || (typeof input !== 'string' && !(input instanceof URL) ? input.headers : undefined),
          )
          if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`)
          return nativeFetch(input, { ...(init || {}), headers })
        }
      }
    } catch {
      /* 注入失败不阻断请求 */
    }
    return nativeFetch(input, init)
  }
})()

// ─── 全局样式（加载顺序即 :root 优先级，后者覆盖前者）────────────────────；−1) 字体唯一真相源（字号阶梯 + 字体族栈 + 打包字重, 调字号只改这一个文件）
import './ui-typography.css'
// 0) 自托管字体（@font-face 唯一定义处: Inter 全局正文西文字体）
import './ui-fonts.css'
// 1) 设计系统 (Hana 结构 token + reset + 布局)：先加载，作为底层
import './core-01-design-tokens.css'
import './core-03-base-reset.css'
import './core-04-titlebar-drag.css'
import './core-05-app-layout.css'
import './core-11-scrollbar.css'
// 2) 节点编辑器样式（ComfyUI 暗色）：先于 J1，避免覆盖原型 token；（原壳 src/node-editor/alpha-design-tokens.css —— 大调整时与 styles/ 同名件撞车被挤掉；改名 alpha-editor-shell.css 归位：作用域 .node-editor-shell 的编辑器皮肤层）
import './node-alpha-editor-shell.css'
import './node-alpha-theme.css'
import './node-alpha-styles.css'
import './node-alpha-node-layout-fix.css'
// C3 画布注释层（便签卡片）独立样式：不并进受基线保护的 layout-fix 文件
import './node-alpha-comment-layer.css'
// 展开态节点 Houdini「板」形制：素板底色 / 单一表面 / 内距收紧 / 选中描边 / 悬停提缘；仅作用 .alpha-node--data:not(.compact):not(.collapsed)，与 layout-fix 管理的收起瓦片；选择器互不重叠（R12 结构锁不动），token 已计入 R13/R16 扫描，装载不改变读数
import './node-houdini-node-skin.css'
// PM 十次迭代 Part 1: 统一节点内容组件（NodeContent）外观 —— 节点态画布节点与；应用态 dockview 面板渲染同一个组件，样式必须同源（函数式组件无 SFC scoped，故为全局类）
import './node-content.css'
// 节点控件皮肤唯一真相源（文本/数值/多行/颜色/文件/下拉/开关/滑块）；必须排在 layout-fix 与 node-content 之后 —— 那两份里的控件皮肤段本轮整块退役；万一将来有人再往里抄一份，装载顺序保证这一份是最终赢家
import './node-alpha-node-widget-skin.css'
// 应用态板块外壳皮肤唯一真相源（head/pill/row/foot/empty/控件）；与上一行同一族理由：只按共用类名命中、不带宿主作用域前缀 —— 带前缀就是；「画布上有皮肤、dock 面板里没有」那类分裂的成因。类名彼此不重叠，故装载顺序；不决定胜负；排在这里只为「两份共用皮肤在同一处」，别再有人往板块里抄第三份
import './node-cap-board-skin.css'
// 官方工作台面板骨架（ctx.panels.sourceControl / editor）：壳级 token（--an-wb-*）+ 类名 an-wb*；包不再自带 CSS
import './workbench-tokens.css'
import './workbench-panels.css'
import './core-evox-shell.css'
import './ui-right-side-panel.css'
import './node-alpha-settings.css'
// 3) J1: 原型暗色设计 token (唯一真相源, 全局 :root 级) —— 放在最后, 成为 :root 最终赢家；覆盖 Hana 浅色 token 与 ComfyUI 默认值, 统一全站暗色基线 (修复"有的黑有的白")
import './node-alpha-design-tokens.css'
// 聊天消息 Markdown 排版唯一真相源（壳级；T07 自 chat 包收编归壳，共用 .cap-chat-dialog__md 契约类）
import './ui-chat-markdown.css'
// 批次 4 触控命中与 hover 降级（仅窄屏 / 粗指针分支，桌面外观不动）
import './ui-responsive-touch.css'
// vue-flow 样式
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
// 页面模式渲染样式；page-renderer.css 已下沉到 PageModeView.vue 内（随异步视图按需加载）；此处不再全局同步引入，减少首屏 CSS；⚠️ right-side-panel.css 保留在全局：右侧属性面板属编辑器首屏所需，下沉会导致首屏样式缺失

// 应用根样式 (最后加载, 覆盖前面的)
import './ui-styles.css'
// 壳级防越界硬约束（最后一道闸：任何作者面板的标签/按钮/菜单都不许竖排或越出格子）
import './core-ui-containment.css'
// P18-B: 应用初始化回放主题 (dark/light/paper/custom) —— 不依赖 SettingsModal 挂载；解决"命名主题刷新后不保留"(原仅 SettingsModal onMounted 回放, 未打开设置时 data-theme 空回退暗色)
import { applySavedTheme } from './core-settings-core.ts'
import { startThemeSync } from './ui-theme.ts'
applySavedTheme()

// 执行日志面板注册为画布 overlay 节点 (模块加载即注册, registerUiBlock 可先于 loadNodeDefs 挂起)
import './ui-log-ui-block.ts'
// 两枚 .vue 由前端入口注册（node-content / capability-renderers 是后端 mock 可达文件，禁静态 import .vue）
import { setPortBusPanelComponent, setHoudiniParamEditorComponent } from './node-content.ts'
import PortBusPanel from './ui-PortBusPanel.vue'
import HoudiniParamEditor from './ui-HoudiniParamEditor.vue'
import { setCapabilityJsonFallback } from './core-capability-renderers.ts'
import CapabilityJsonFallback from './ui-CapabilityJsonFallback.vue'
setPortBusPanelComponent(PortBusPanel)
setHoudiniParamEditorComponent(HoudiniParamEditor)
setCapabilityJsonFallback(CapabilityJsonFallback)
// (node-capability TDZ 规避, platform-07 原语同款)，触发点寄居 log-ui-block.ts (同属 app-core；经既有 main.ts→app-core 边加载, 不新增跨 chunk 边)。⚠️ 另有仓库级独立问题待立案: 构建；非确定性地复制 pinia 模块 (vendor-vue 偶发两份 defineStore → activePinia undefined 主视图崩)；与源码 import 方式无关 (同源构建多次单/双份并存), 疑 app-core↔index 循环 chunk 边界触发

// ─── (数据本地化 Phase H): 启动闸门 = 设置水合完成 ──────────────────；主题/i18n/Pinia 各 store 的 localStorage 初值必须取自「盘上=真相源」；故先 await 水合再 createApp/mount。hydrateUserSettings 自带 2s 超时且离线吞错；最坏延迟远小于 index.html 的 10s 看门狗；:106 的首次 applySavedTheme 仍即时回放；本地旧值防白屏，水合后这次改用盘上值重放
import { hydrateUserSettings } from './core-user-settings.ts'
import { hydrateHdaParmInterfaces } from './hda-parm-interface-sync.ts'
import { hydrateSkills } from '../node-packages/skill/core/skill-skills.ts'
import { hydrateWfCatalog } from './wf-catalog.ts'
import { setCustomTemplates } from './core-template-store.ts'
import { hydrateWfTabs } from './wf-tabs.ts'
import { hydrateUiState } from './ui-state.ts'
import { listNodeCapabilities, loadBoardCapabilities } from './node-capability.ts'
// 包档读数用：执行器是否装载要读**真表**（与引擎 resolveExecutor 同一口径），不靠跑图反推
import { NODE_EXECUTORS } from './node-executors.ts'
import { nodeRegistry } from './node-package-registry.ts'
// 启动自检那行读数落进「日志窗」（跨窗广播 + 主进程存档：晚开的日志窗也读得到）；enableLogFileSink：界面日志同时批量落盘（<私有根>/logs/ui-YYYY-MM-DD.log），外部可 tail
import { addExecutionLog, enableLogFileSink, setCurrentPageKeyProvider } from './core-execution-status.ts'
import { setSharedPageKeyProvider } from './core-package-shared.ts'
// 租约结束后的回合收口驱动（在跑的卡转 stopped，不留「执行中 · 计时在涨」）
import { startTakeoverCloseout } from '../node-packages/takeover/core/takeover-closeout.ts'
import { resolvePackageId } from './node-graph.ts'
import { pruneDisabled } from './sys-package-enablement.ts'
import { installI18n, reloadLocale } from './ui-i18n.ts'
// 启动画面（index.html #app-loading）的唯一驱动口：每一步真的做完了才报一格，收尾走淡出交接
import { bootStage, finishBoot } from './sys-boot-screen.ts'
// 外置节点包的宿主侧装载（只在 external 档用）
import { isExternalPackagesMode, loadExternalPackages, markPackagesRegistered } from './node-package-host.ts'
import { registerShellPackage, unregisterAllShellPackages } from './shell-package-runtime.ts'
import { installShellAutomationApi } from './shell-automation-runtime.ts'
import { startShellAutomationRendererBridge } from './shell-automation-bridge.ts'
// 盘上那张包表交进池子：这一格是**唯一**一条把盘表交给消费口的路
import { adoptDiskPackages, registerAllPackages } from '../node-packages/index.ts'
import { isLightBootEntry } from './sys-boot-entry.ts'
import { registerComfyPortTypes } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts'
import { registerCarrierNodes } from './core-carrier-nodes.ts'
// 批次 4 触控：一次安装统一长按委托，所有既有右键菜单自动支持触屏长按 500ms
import { installLongPressContextMenu } from './core-long-press.ts'
/** 启动屏的真实步数：进度条只认「已完成几步 / 一共几步」，不认按时间摊的百分比 */
const BOOT_STEPS = 7
/** 只渲染一扇窗时的步数（读取本地设置 → 准备界面 → 启动界面） */
const LIGHT_BOOT_STEPS = 3
/* 这扇窗是不是「只渲染自己」的那几扇（设置 / 仓库 / 内置浏览器）；它们不跑工作流目录、标签页、界面状态、节点包与画布 —— 那几屏一个都用不到；整条链跑一遍就是「打开设置先等一次整包启动」（用户 2026-10-21 点的那条） */
const lightBoot = isLightBootEntry(typeof location !== 'undefined' ? location.hash : '')
void (async () => {
  // 启动屏：每报一次 = 上一步真的做完了；`facts` 里只放**已经量到**的真实条数
  const bootTotal = lightBoot ? LIGHT_BOOT_STEPS : BOOT_STEPS
  const facts: string[] = []
  bootStage('读取本地设置（主题、语言、窗口偏好）…', 0, bootTotal)
  const r = await hydrateUserSettings()
  if (r.applied > 0) reloadLocale() // i18n 初值在模块求值期已取，水合覆写本地后需重放
  facts.push(`设置 ${r.applied} 项`)
  if (lightBoot) {
    applySavedTheme()
    bootStage('准备副窗界面（挂载窗口）…', 1, bootTotal, facts.join(' · '))
    launch(facts, bootTotal)
    return
  }
  // 版本历史 + 自定义模板水合同闸门（须在 mount 前，store setup 直读镜像后的 LS/内存）
  bootStage('读取工作流目录（版本历史、自定义模板）…', 1, bootTotal, facts.join(' · '))
  // 类型级 HDA 参数界面定义（settings/hda-parm-interfaces.json）同闸门水合：右栏/节点页首帧就按类型级布局渲染；失败只记 hdaParmError，不挡启动
  await hydrateHdaParmInterfaces()
  const wf = await hydrateWfCatalog()
  if (wf.templates) setCustomTemplates(wf.templates)
  facts.push(
    wf.versions || wf.templates
      ? `目录 ${wf.versions?.length ?? 0} 版 / ${wf.templates?.length ?? 0} 模板`
      : '目录 离线',
  )
  bootStage('恢复工作流标签页（上次打开的页面）…', 2, bootTotal, facts.join(' · '))
  const tabs = await hydrateWfTabs() // : tab 清单+激活页（盘上权威→内存, setup 经 getHydratedTabs 直取, 须先于 mount）
  facts.push(tabs.mode === 'offline' ? '标签页 离线' : `标签页 ${tabs.doc?.tabs?.length ?? 0} 个`)
  bootStage('恢复界面状态（收藏、侧栏、草稿）…', 3, bootTotal, facts.join(' · '))
  const ui = await hydrateUiState() // : 界面杂项镜像（ws清单/收藏/频次/草稿/侧栏视图，setup 直读 LS，须先于 mount）
  facts.push(ui.mode === 'offline' ? '界面状态 离线' : `界面状态 ${ui.applied} 项`)
  // 禁用集自愈（宪法 §1.4「删掉它 = 它的一切随之消失」）：包不在了，它的 id 不许继续；躺在持久态里（实测 data/ui-state.json 存着 5 个 primitives:* 死 id）；⚠️ 必须在水合之后、且 define 已发生：更早剪会被水合回来的旧盘值覆盖（实测翻车过一次）；太晚剪则 resolvePackageId 还认不出任何包 ⇒ 先把装载器拉起来（幂等）
  bootStage('装载节点包（扫描外置包、注册节点定义）…', 4, bootTotal, facts.join(' · '))
  // 节点包两条来源，二选一（第三步）：默认 bundled = 今天的老路径（编译期包表）；external = 预览/装机包，去外置目录扫（空目录 ⇒ 一个都不装，屏上 0/0）；应用壳（2026-11-27）：七类媒体端口类型（IMAGE/MASK/AUDIO/VIDEO…）由 registerComfyPortTypes()；运行期注入共享 PORT_TYPES —— 原壳里这一步寄居在 dsh-workflow/model-monitor 两个工作流包内；壳移除工作流后无人注册 ⇒ 首个引用 media 端口的基础设施包（canvas-board）校验失败并级联卸载；端口契约属于壳的「节点外观」基础设施，装载任何能力包之前必须先就位（幂等，重复调用无副作用）
  registerComfyPortTypes()
  // 壳级通用载体节点池（D2 读侧接线）：与包档无关的基础设施，包装载前先就位（幂等，重复调用只覆盖告警）
  registerCarrierNodes()
  const pkgCfg = (window as unknown as { __ICESY_CONFIG__?: { nodePackagesMode?: string; httpBase?: string; token?: string } }).__ICESY_CONFIG__ || {}
  let externalLoaded = 0
  // 界面日志落盘提前到包扫盘之前：启动期被拦/被忽略的包原因也要落 <私有根>/logs/ui-YYYY-MM-DD.log，Agent 才能事后读到（原先开在扫盘之后，早期失败只在内存）
  enableLogFileSink()
  if (isExternalPackagesMode()) {
    const pkgOpts = { apiBase: pkgCfg.httpBase || '', token: pkgCfg.token || 'mock' }
    // import 回来的命名空间必须**交进包池**才算装上（交表 → 装配），两步一起走：只 import 不交表时日志写着「装了 6 只」而池子一枚没有，屏上那 138 全是编译期那张表贡献的
    const rescan = async () => {
      unregisterAllShellPackages()
      const rep = await loadExternalPackages(pkgOpts)
      adoptDiskPackages(rep.modules)
      rep.registered = registerAllPackages()
      for (const [slug, mod] of Object.entries(rep.v2Modules)) {
        try {
          rep.registered += await registerShellPackage(slug, mod)
        } catch (e) {
          rep.failed.push({ slug, error: String((e as Error)?.message || e) })
        }
      }
      ;(window as unknown as { __aziyaLastRescan?: unknown }).__aziyaLastRescan = rep
      markPackagesRegistered()
      console.log(`[main] 外置节点包：import ${rep.loaded.length} 只、注册 ${rep.registered} 只、失败 ${rep.failed.length} 只、契约阻断 ${rep.blocked.length} 只、旧契约忽略 ${rep.legacyIgnored.length} 只（外置根 ${rep.root || '?'}，在盘=${rep.rootExists}）`)
      // 2026-12-14 统一事件日志：包作者要知道自己错在哪 —— 阻断/失败逐包进事件日志（顶栏胶囊+日志窗立即可见），不再只留在 devtools 的 console；落盘由 enableLogFileSink 之后的批量队列负责，启动早期这几条只在内存（事件窗仍看得到）；同拍 console.error 一份 —— 作者开 DevTools 时 Console 默认就能看到（用户 2026-12-14 截图诉求），量低频不刷屏
      for (const f of rep.failed) { console.error(`[main] 外置包装载失败 ${f.slug}: ${f.error}`); addExecutionLog({ type: '包', level: 'error', message: `外置包装载失败 ${f.slug}: ${f.error}` }) }
      for (const b of rep.blocked) { console.error(`[main] 契约阻断 ${b.slug}：${b.errors.slice(0, 3).join('；')}${b.errors.length > 3 ? ` 等 ${b.errors.length} 项` : ''}（规则见 node-packages/PACKAGE-CONTRACT.md）`); addExecutionLog({ type: '包', level: 'error', message: `契约阻断 ${b.slug}：${b.errors.slice(0, 3).join('；')}${b.errors.length > 3 ? ` 等 ${b.errors.length} 项` : ''}（规则见 node-packages/PACKAGE-CONTRACT.md）` }) }
      // 旧格式包 / 无入口包此前只在 console.log 里报个数，作者与 Agent 都查不到自己哪个包被跳过、为什么跳过
      for (const slug of rep.legacyIgnored || []) {
        const msg = `旧格式节点包已跳过 ${slug}：specVersion 不是 2，请按 node-packages/PACKAGE-CONTRACT.md 迁移后重装（旧包目录未被删除，可直接对照改）`
        console.warn(`[main] ${msg}`)
        addExecutionLog({ type: '包', level: 'error', message: msg })
      }
      for (const slug of rep.skippedNoEntry || []) {
        const msg = `节点包缺少入口已跳过 ${slug}：package.json 未声明可加载的 entry`
        console.warn(`[main] ${msg}`)
        addExecutionLog({ type: '包', level: 'error', message: msg })
      }
      try {
        await (window as unknown as { __canvasReloadNodeDefs?: () => Promise<void> }).__canvasReloadNodeDefs?.()
      } catch (e) {
        console.warn('[main] 节点定义刷新失败（包已注册，重启后恢复）:', e)
      }
      return rep
    }
    // 面板那颗 ⟳ 走的就是这个钩子：重新扫盘 + 交表 + 装配（删掉的、关掉的不在这张表里）
    ;(window as unknown as { __aziyaRescanPackages?: () => Promise<unknown> }).__aziyaRescanPackages = rescan
    const rep = await rescan()
    externalLoaded = rep.registered
  } else {
    // bundled 档：编译期包表必须走**字面量**动态 import（2026-11-27 修，勿改回运行时拼 URL）：曾写 `new URL('../node-packages/bundled-registry.ts', import.meta.url).href` + @vite-ignore；两头都死：① Vite 的 asset-import-meta-url 插件把那枚 .ts 当**静态资源**内联成；`data:video/mp2t;base64,…`（.ts 的 MIME 是 MPEG 传输流不是 JS），CSP script-src 不放行；data: ⇒ bundled 档节点注册表整体加载失败（渲染进程 unhandledrejection 刷屏）；② 就算放行，裸载源码里那两枚 import.meta.glob(eager) 也只有经 Vite 编译才有意义；字面量 specifier 让 Rollup 正常分 chunk，CSP 'self' 即可加载
    await import('../node-packages/bundled-registry.ts')
  }
  // registerAllPackages 的返回值 = 真的注册上的包数（启动屏那一格读它，不另数一遍）
  const registered = loadBoardCapabilities()
  // 一行、字段名固定，全部是**这一进程此刻真的装出来的运行期值**：packagesMode = bundled/external（读 node-package-host 的生效档）；packaged     = 壳登记的真装机态（主进程写进 AZIYA_PACKAGED 的那一枚）；caps         = 本渲染进程已注册的能力包（含节点包）总数；uin          = 「用户输入」执行器是否装载（引擎同一解析口径：registry || 内置表）；executors    = 关键执行器逐个点名（用户输入 / auto.md_write）；缺陷单可直接搜 `[启动自检]` 或 `packagesMode=`，不要再搜 caps=283 这种一次性的诊断串
  // 工作流字段补页口：没带 page 的日志（logger sink / 提示 / 片段公告）按当前页补戳（2026-12-04 统一标准）；同一份页键喂给包共享总线的作用域（2026-12-06 壳补 #2）
  void import('./wf-workflow-storage.ts').then((m) => {
    setCurrentPageKeyProvider(() => m.currentPageKey())
    setSharedPageKeyProvider(() => m.currentPageKey())
  })
  {
    const mode = isExternalPackagesMode() ? 'external' : 'bundled'
    // 渲染层没有 process.env：装机态由 preload 把主进程那枚 AZIYA_PACKAGED 原样递进 __ICESY_CONFIG__.packaged
    const packaged = !!(globalThis as unknown as { __ICESY_CONFIG__?: { packaged?: boolean } }).__ICESY_CONFIG__?.packaged
    const has = (type: string) => !!(nodeRegistry.getNodeExecutor(type) || (NODE_EXECUTORS as Record<string, unknown>)[type])
    const uin = has('用户输入') ? 'yes' : 'no'
    const line = `packagesMode=${mode} packaged=${packaged ? 'true' : 'false'} caps=${listNodeCapabilities().length} uin=${uin} executors=用户输入:${uin},auto.md_write:${has('auto.md_write') ? 'yes' : 'no'}`
    console.log(`[启动自检] ${line}`)
    addExecutionLog({ type: '启动自检', level: 'info', message: line })
  }
  facts.push(`能力包 ${isExternalPackagesMode() ? externalLoaded : registered} 只`)
  pruneDisabled((id) => !!resolvePackageId(id))
  applySavedTheme()
  bootStage('准备画布（能力集、端口类型、禁用集）…', 5, bootTotal, facts.join(' · '))
  launch(facts, bootTotal)
})()

function launch(bootFacts: string[] = [], bootTotal: number = BOOT_STEPS): void {
  installShellAutomationApi()
  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)
  /* 副窗（设置 / 仓库 / 日志 / 内置浏览器）只渲染自己 —— 主窗专属的那三样一律不装；（2026-11-12，与 App.vue 的 `runMainShellSideEffects()` 同一轮收口）：① 接管收口驱动（在跑的卡转 stopped）—— 副窗没有在跑的卡；② 知识库板块串联的边总线（lib/kb-wire.ts）—— 副窗不画画布，没有边可路由；③ 技能注册表开机水合 —— 副窗不跑助手，技能清单对它没有意义；闸门读 `src/sys-boot-entry.ts` 的 `isLightBootEntry`（唯一出处，与渲染层同一张表） */
  if (!lightBoot) {
    startTakeoverCloseout(pinia)
    // 知识库板块串联：把「当前画布的边」喂给连线总线（边路由真相源注入口；一处装配；总线本体在 lib/kb-wire.ts，单测用 setKbWireEdgeSource 注假边表）
    import('../node-packages/kb/core/kb-wire.ts').then(({ setKbWireEdgeSource }) => {
      setKbWireEdgeSource(() => {
        try {
          return useUiStore(pinia).edges as unknown as Array<{ source?: unknown; target?: unknown; sourceHandle?: unknown }>
        } catch {
          return []
        }
      })
    }).catch(() => { /* 总线装配失败 = 串联不生效，画布照常用（§1.6：不装假功能） */ })
  }
  /* nodes-66 (2026-09-19) 启动级兜底：Vue 内部错误处理器；渲染/生命周期/watch 中抛出的异常会被 Vue 吞掉（不一定冒泡到 window.onerror）；历史上表现为整页白屏（如 `Cannot read properties of null (reading 'ce')`）；这里统一上报给 index.html 的恢复面板（仅在主视图确实渲染为空时升级为面板；正常渲染时只记日志），保证任何情况下都不再是"一片白、无从排查" */
  app.config.errorHandler = (err, _instance, info) => {
    const msg = `[vue] ${fmtErr(err)}\n(${info})`
    console.error('[global] vue errorHandler:', msg, err)
    try {
      const show = (window as unknown as {
        __openaziyaFatal__?: (m: string, opts?: { force?: boolean; origin?: string; target?: string; category?: string }) => void
      }).__openaziyaFatal__
      if (typeof show === 'function') show(msg, { origin: `Vue 渲染/生命周期（${info}）`, target: '应用主界面' })
    } catch {
      /* 兜底自身不得再抛 */
    }
  }
  // 轻量 i18n 全局挂载 (不引 vue-i18n 外部包, 自实现 t() + setLocale)
  installI18n(app)
  installLongPressContextMenu(document)
  bootStage('启动主界面（挂载应用窗口）…', bootTotal - 1, bootTotal, bootFacts.join(' · '))
  app.mount('#app')
  if (!lightBoot) startShellAutomationRendererBridge()
  // 挂载完成标志 —— index.html 看门狗据此区分"启动失败"与"已启动但主视图渲染为空"；恢复面板的挂载后空白巡检必须以它为闸门，故在此显式置位
  window.__APP_MOUNTED__ = true
  // 启动画面交棒（2026-10-18）：骨架住在 #app 之外，Vue 挂载不会把它擦掉，所以必须由这里收尾；放在 __APP_MOUNTED__ 之后：看门狗据此知道「已挂载」，不会再把它当启动失败来判；finishBoot 自己会等最短可见时长到点再淡出（见 lib/boot-screen.ts ②），此处不另加延时
  finishBoot(bootFacts.join(' · '))

  // 4 P18-B 兜底: 挂载完成后再次回放已存主题。nodes-66 起主题真相源 =；hana-theme (stores/theme.ts), applySavedTheme 与 themeStore 同源 (均经；applyThemeToDom 写 data-theme + 明暗类), 幂等; 此步杜绝挂载期组件 / 陈旧；模块残留把 data-theme 覆盖掉(刷新后主题丢失)的可能
  applySavedTheme()
  // 两扇窗（主窗 + 独立设置窗）共用同一份 localStorage ⇒ 另一扇改了皮肤/字号，这一扇要跟着回放；挂在挂载之后：回放函数此时已可用，且监听器与这扇窗同生命周期（不必摘 —— 窗没了文档也没了）
  startThemeSync(applySavedTheme)

  // (数据本地化 Phase G): 技能注册表开机水合 —— 盘上 <私有根>/skills/ 为真相源；后端不可达时沿用 localStorage 离线缓存（hydrateSkills 自身吞错，不阻断启动）
  if (!lightBoot) void hydrateSkills()
}
