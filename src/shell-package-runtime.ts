import * as VueRuntime from 'vue'
import { defineComponent, h, type Component, type VNodeChild } from 'vue'
import { registerNodeCapability, type BoardCapability } from './node-capability.ts'
import { setNodeExecutor } from './node-executors.ts'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import type { ContainerSubgraph } from './node-subgraph-container.ts'
// 临时控件（第三方版本）：官方控件目录不够用时，包自行登记临时样式，仅供暂时使用；攒够后官方审核升级进 UI_TYPES（机制与升级通道见 node-widget-temp.ts / 契约 §8.4）
import { registerTempWidget, unregisterTempWidgetsByPkg } from './node-widget-temp.ts'
// 作者底座：菜单槽位贡献 + 能力声明的运行时登记（第 3 步）。判据共读 sys-check-contributions（与契约闸同一份）。
import { registerMenuContribution, unregisterMenuContributionsByPkg, type MenuContributionInput } from './node-mode-slots.ts'
import { registerCapabilityRequests, unregisterCapabilitiesByPkg, type CapabilityRequest } from './node-capability-requests.ts'
import { checkDeclaredContributions, contributionErrors, type DeclaredContributions } from './sys-check-contributions.ts'
// 统一日志写入口：ctx.logCenter.append 落到 addExecutionLog（页面字段由执行状态层权威补戳）
import { addExecutionLog, setNodeOutputs } from './core-execution-status.ts'
// 跨板总线（2026-12-06 壳补 #2）：替代各包自带的 window.__KB_SHARED__，按工作流页分桶、壳负责销毁
import { createPackageShared, setSharedPageKeyProvider } from './core-package-shared.ts'
// 统一弹层（2026-12-06 壳补 #6）：复用壳已有的确认/输入弹窗，包不再各写一套或用 window.prompt
// contract-12 追加 askPromptMultiline：多行输入档，包不再 createElement('textarea') 手搓弹层
import { askConfirm, askForm, askPrompt, askPromptMultiline } from './core-app-confirm.ts'
// r23/r24：富控件与 EvoX 四区布局收编到壳（REQ-04/05），DOM 与样式归壳、包只传业务数据与回调
import { createRichControls, renderEvoxShell, type CollapsibleOptions, type EvoxShellOptions, type RailTabsOptions, type SplitButtonOptions } from './core-evox-shell.ts'
// 带鉴权的后端 REST（2026-12-06 壳补 #1/#4：ctx.invoke / ctx.storage 的传输层）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
// 官方控件开放（契约 §8.4 宿主侧落点）：包板经 ctx.controls 取壳注册表的统一样式控件，禁自绘裸原生 select/input（2026-12-08 用户令）
import { controlOf } from './core-registry.ts'
import { shellWorkbenchPanels, type ShellWorkbenchPanelsApi } from './workbench-panels.ts'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
import { requireShellPermission } from './node-permission-contract.ts'
import { panelFieldsOfWidgets } from './ui-panel-field.ts'
// D1 / Agent 页桥：ctx.navigate 是包跳壳内页面的唯一开口（设置/日志/仓库/浏览器），不拼 URL
import { openAuxPanel } from './core-app-aux.ts'
import { writeSettingsFocus } from './core-settings-focus.ts'
// 浮层容器壳（T2 归壳，2026-12-24 T3 接入）：菜单/下拉/弹窗共用同一份 AnMenuPop + Esc/外部点击关闭
import { createMenuShell } from './node-select-menu.ts'
import { registerNodeCodeSpec, validateCodeSpecRegistration, type NodeCodeSpec } from './node-code-spec.ts'
import { registerNodeAppearance, type NodeAppearanceSpec } from './h6-preset-appearance.ts'
import { validatePromotedFrom } from './node-promote.ts'
import { registerHdaDefinition } from './hda-definition-registry.ts'
import { registerModuleSpec as registerHdaModuleSpec } from './hda-module-spec.ts'
import { on as onPackageEvent, once as oncePackageEvent, off as offPackageEvent } from './core-package-events.ts'
import { createShortcutRegistry, type ShortcutEventLike } from './core-package-shortcuts.ts'
import type { ParmInterface } from './houdini-parm-interface.ts'
export type { ShellPackageManifest } from './shell-package-manifest.ts'

export interface ShellNodeDefinition {
  type: string
  title: string
  category?: string
  icon?: string
  color?: string
  description?: string
  widgets?: Record<string, { type: string; default?: unknown; [key: string]: unknown }>
  inputs?: Record<string, { type: string; required?: boolean; [key: string]: unknown }>
  outputs?: Record<string, { type: string; [key: string]: unknown }>
  defaults?: Record<string, unknown>
  /** 输出端口的属性字段表 { 端口: { 字段名: 类型名 } }（端口属性流：声明字段，按名取；见 node-port-attributes.ts） */
  port_attributes?: Record<string, Record<string, string>>
  /** 输入端口只消费哪些字段 { 端口: 字段名[] }（未声明 = 整包吞，旧行为） */
  input_attributes?: Record<string, string[]>
  /** 应用态布局声明（可选，规范见 node-packages/README.md §4.6）：zone 参与三栏均衡；height/width 首建尺寸地板 */
  layout?: { zone?: 'left' | 'right' | 'bottom' | 'center'; height?: number; width?: number; standalone?: boolean }
  execute?: (inputs: Record<string, unknown>, widgets: Record<string, unknown>, context: unknown) => unknown
  renderBoard?: (props: Record<string, unknown>) => VNodeChild
  /**
   * 复合节点（Houdini HDA 对应物）：这个节点本身不是普通执行器，而是一整棵子图。
   * 壳会把它当成容器节点实例化（data.subgraph / data.inputs / data.outputs），
   * 画布用容器壳渲染，引擎递归执行内部节点。声明了 subgraph 的节点不应再声明
   * widgets / inputs / outputs / execute —— 它的接口就是 subgraph.inputs / subgraph.outputs。
   */
  subgraph?: ContainerSubgraph
  /**
   * HDA 式参数界面声明（包作者给的初始布局，对应 Houdini HDA Edit Parameter Interface）：
   * 只声明布局字段（顺序 / 折叠分组 / 标签 / 无标签 / 同行 / 隐藏），样式仍归壳。
   * 优先级：本声明 < 壳数据根里的类型级 HDA 定义 < 节点实例 data.parmInterface。
   */
  parmInterface?: ParmInterface
  /**
   * 节点定义本体（外壳 / 参数接口 / 预设 / 内部原子图）：由节点包自带，壳只做通用校验、驱动外观与执行。
   * 包卸载时定义一并注销，壳不内置任何具体业务节点的定义。
   */
  codeSpec?: NodeCodeSpec
  /** HDA 外壳外观预设（形状/标题变体归包定义，壳只按通用表解析并校验形状名） */
  appearance?: NodeAppearanceSpec
}

export interface ShellPackageContext {
  h: typeof h
  defineComponent: typeof defineComponent
  /* Vue 运行时命名空间（contract-11 修订 2026-12-19）：供以 Vue 编译 SFC 的包桥接壳同一份 vendor Vue（响应式/渲染器互通），禁止包自行打包 Vue */
  Vue: typeof VueRuntime
  manifest: ShellPackageManifest
  log: Pick<Console, 'info' | 'warn' | 'error'>
  assetUrl: (relativePath: string) => string
  registerNode: (definition: ShellNodeDefinition) => void
  registerModuleSpec?: (spec: unknown) => () => void
  /* 官方控件工厂（契约 §8.4）：板内参数控件从这里取（select/number/text/textarea/search），本体是壳注册表（core-registry）的同一批组件 —— class/style/title 经 attrs 落到控件根，值走 modelValue 链 */
  controls: ShellPackageControls
  /* 官方工作台面板渲染函数（契约 §8.7）：包继续自己调渲染函数（renderBoard 里返回它的结果），骨架/CSS/token 全归壳；先开 sourceControl / editor 两型（workbench-panel-types.ts 是目录真相源） */
  panels: ShellPackagePanelsApi
  /* 临时控件登记（第三方版本，2026-11-29 用户令）：官方控件目录（11 型）不够用时；包自带控件临时注册 —— word 必须带本包前缀 `<manifest.id>.<名字>`（防撞名）；包卸载自动注销。widget 声明里 `type: '<word>'` 即用。仅供暂时使用：攒够后由壳方审核，值得的并入官方 UI_TYPES（下一版叠加）；组件契约：props 收 modelValue，emit update:modelValue（与官方控件同一条值链） */
  registerWidget: (word: string, component: Component, meta?: { title?: string }) => () => void
  /* 作者底座声明口（09 票第 3 步）：包在固定的菜单槽位贡献条目、声明所需能力；装载期用契约闸同一份判据核对，越界/缺口整包拒绝；卸载随包注销。 */
  registerSlot: (input: MenuContributionInput) => () => void
  declareCapability: (req: CapabilityRequest) => () => void
  /* 统一日志写入口（2026-12-04 SHELL_FIX 建议三 3.2.3）：包经 register(ctx) 拿到的受控通道，摆脱对 window.electron 的直依赖；壳在工作流字段上做权威补戳 —— 条目没带 page 就按当前页注入 */
  logCenter: { append: (entry: { ts?: number | string; nodeId?: string | null; type?: string | null; level?: string; page?: string | null; message: string; count?: number }) => unknown }
  /* 板→本包 server.mjs 的进程内调用口（2026-12-06 壳补 #1，最重要）：server.mjs 导出 invoke(route, body, context)，壳经后端路由转交，不经 TCP；manifest 必须声明 server.mjs。取代七个 127.0.0.1:821x 环回监听 */
  invoke: (route: string, body?: unknown) => Promise<unknown>
  /* REQ-01 后端→前端事件通道（contract-11 纯加法）：on 收 WS package_event 帧，drain 按 seq 补断线漏帧；on 返回退订函数 */
  events: {
    on: (event: string, handler: (payload: unknown, record?: { seq: number; event: string; at: number }) => void) => () => void
    once: (event: string, handler: (payload: unknown, record?: { seq: number; event: string; at: number }) => void) => () => void
    off: (event: string, handler: (payload: unknown, record?: { seq: number; event: string; at: number }) => void) => void
    drain: (since?: number) => Promise<{ events: Array<{ seq: number; event: string; payload: unknown; at: number }>; latest: number }>
  }
  /* REQ-06 原生系统通知与全局快捷键（r16 纯加法）：包只给内容与回调，OS/窗口聚焦归壳 */
  notify: (opts: { title: string; body?: string; onClick?: () => void; silent?: boolean }) => Promise<boolean>
  shortcuts: { register: (combo: string, handler: (ev?: ShortcutEventLike) => void) => () => void }
  /* 能力包把节点当前出口值写进壳的出口表（与执行器 noteNodeOutcome 同一张表）：供连线输入口与下游 Board 只读消费 */
  publishOutputs: (nodeId: string, outputs: Record<string, unknown> | null) => void
  /* 板级持久化（2026-12-06 壳补 #4）：物理落点 `<隐私根>/package-data/<id>/`（R4 删包即净），取代 localStorage */
  storage: { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<void> }
  /* 跨板总线（2026-12-06 壳补 #2）：按工作流页分作用域，换页即销毁；on 返回退订函数 */
  shared: { get: (key: string) => unknown; set: (key: string, value: unknown) => void; on: (key: string, fn: (value: unknown, key: string) => void) => () => void }
  /* 系统目录选择（2026-12-06 壳补 #3）：取消返回 null（与 Electron 语义一致）；无桌面壳（纯浏览器）恒 null */
  pickDirectory: (opts?: { title?: string }) => Promise<string | null>
  /* 系统文件选择：一次返回全量 [{path(绝对路径),name,size?}]；取消返回 null；无桌面壳（纯浏览器）恒 null；filters/multi 原样透传给 preload；每次调用经 logCenter 留审计 */
  pickFiles: (opts?: { title?: string; filters?: Array<{ name: string; extensions: string[] }>; multi?: boolean }) => Promise<Array<{ path: string; name: string; size?: number }> | null>
  /* contract-12 读本地文件文本：入参是 pickFiles 回的绝对路径；主进程绝对路径/普通文件/≤20MB 三道闸；失败或无桌面壳回 null —— 包不再 createElement('input')+file.text() */
  readFileText: (abs: string) => Promise<string | null>
  /* 图片附件读取：绝对路径 + png/jpg/jpeg/gif/webp/bmp 白名单 + 默认 5MB 上限；无桌面壳回 null，越界/非法抛明确错误 */
  readFileDataUrl: (abs: string, opts?: { maxBytes?: number }) => Promise<{ path: string; name: string; mime: string; dataUrl: string; bytes: number } | null>
  /* r36 受控文件读写口（纯加法）：
   * - files.readText(abs) 同 ctx.readFileText（须登记 files.read）；
   * - files.writeText(abs, text) 走 preload writeFileText → main file:write-text（绝对路径/普通文件/≤20MB，UTF-8）；
   *   须登记 files.write（静态闸 CN-03）；失败抛可读中文错误，不静默成功 */
  files: {
    readText: (abs: string) => Promise<string | null>
    writeText: (abs: string, text: string) => Promise<{ ok: true; path: string; bytes: number }>
  }
  /* REQ-11 原生剪贴板写入（纯加法）：走 preload clipboardWriteText → main clipboard:write-text → Electron clipboard.writeText；非字符串/无桌面壳/失败回 false */
  clipboard: { writeText: (text: string) => Promise<boolean> }
  /* REQ-11 原生另存文本文件（纯加法）：走 preload saveTextFile → main file:save-text → dialog.showSaveDialog + fs.writeFile；
   * 用户取消回 { saved: false, canceled: true }，无桌面壳/失败回 { saved: false }，不抛错 */
  saveTextFile: (opts: { title?: string; defaultName?: string; content: string; mime?: string }) => Promise<{ saved: boolean; path?: string; canceled?: boolean }>
  /* 统一皮肤弹层（2026-12-06 壳补 #6）：confirm 回 boolean，prompt 回文字（取消 null）——替代 window.prompt/confirm
   * contract-12 追加 promptMultiline：多行输入（Ctrl/Cmd+Enter 提交，Esc 取消），给编辑目标等长文本用 */
  dialog: {
    confirm: (opts: { title: string; message?: string; confirmText?: string }) => Promise<boolean>
    prompt: (opts: { title: string; message?: string; placeholder?: string; default?: string }) => Promise<string | null>
    promptMultiline: (opts: { title: string; message?: string; placeholder?: string; default?: string; rows?: number; confirmText?: string }) => Promise<string | null>
    /** r23 表单弹层：包交字段定义，壳统一皮肤与必填校验，确认回键值表 / 取消 null */
    form: (opts: { title: string; message?: string; confirmText?: string; fields: Array<{ name: string; label: string; type?: 'text' | 'textarea' | 'select' | 'checkbox'; value?: string | boolean; placeholder?: string; options?: Array<string | { value: string; label?: string }>; required?: boolean }> }) => Promise<Record<string, string | boolean> | null>
  }
  /**
   * D1 / Agent 页桥（contract r11）：包请求壳内导航（只给业务目标，不拼 URL/不摸 DOM）。
   * view='settings' 时 section 映射到设置分类（providers→modelService、agents→agent、mcp→general、skills→skills…），
   * 可带 agentId 落到指定助手；view='logs'|'vaults' 开对应浮窗；view='browser' 开 AI 浏览器窗；
   * view='workbench' 表示当前即节点工作台；view='agent' 若壳无独立壳 Agent 页则如实回 ok:false + reason。
   */
  navigate: (opts: {
    view: 'settings' | 'logs' | 'vaults' | 'browser' | 'workbench' | 'agent'
    section?: string
    category?: string
    agentId?: string
    sessionId?: string
    url?: string
  }) => Promise<{ ok: boolean; view: string; category?: string; reason?: string }>
  /**
   * B3 Web 预览 + 元素/console 送对话（contract r11）：
   * open 开壳 AI 浏览器窗（纯浏览器环境回落新标签页）；onElementPick/onConsole 订阅浏览器窗上报的
   * 元素拾取与 console 消息（包收到后经既有 ctx.shared('trae.addToChat') 送对话）。无桌面壳时订阅为 noop。
   */
  preview: {
    open: (opts: { url?: string; path?: string; html?: string }) => Promise<{ ok: boolean; url?: string; target?: 'shell-browser' | 'window'; reason?: string }>
    close: () => Promise<void>
    onElementPick: (fn: (pick: { selector: string; xpath?: string; text?: string; tag?: string; url?: string; title?: string; anchorCount?: number }) => void) => () => void
    onConsole: (fn: (entry: { level: string; text: string; url?: string; line?: number; sourceId?: string }) => void) => () => void
  }
  /**
   * P1-11 飞书（Lark）连接桥（contract r12）：凭据与 token 由壳主进程持有，包只拿业务数据。
   * 未配置凭据时 status 如实 configured:false + reason，authorize 返回 false；查询抛明确原因。
   */
  integrations: {
    lark: {
      status: () => Promise<{ configured: boolean; docsAuthorized: boolean; contactsAuthorized: boolean; source?: string; reason?: string }>
      authorize: (scope: 'docs' | 'contacts') => Promise<{ ok: boolean; reason?: string }>
      listDocs: (opts?: { query?: string; limit?: number }) => Promise<Array<{ id: string; title: string; url?: string; token?: string }>>
      listContacts: (opts?: { query?: string; limit?: number }) => Promise<Array<{ id: string; name: string; dept?: string }>>
      fetchDoc: (id: string) => Promise<{ id: string; title: string; content: string }>
    }
  }
}

/** REQ-11 原生剪贴板/另存文件桥（preload 暴露的 window.electron 同形子集）；纯浏览器环境可缺省 */
export interface NativeClipboardBridge {
  clipboardWriteText?: (text: string) => Promise<unknown>
  saveTextFile?: (opts: { title?: string; defaultName?: string; content: string; mime?: string }) => Promise<unknown>
}

/**
 * REQ-11（纯加法）：给包上下文挂原生剪贴板写入与另存文本文件。
 * - clipboard.writeText(text) → preload clipboardWriteText → main clipboard:write-text → Electron clipboard.writeText
 * - saveTextFile({ title?, defaultName?, content, mime? }) → preload saveTextFile → main file:save-text → dialog.showSaveDialog + fs.writeFile
 * bridge 显式给了就用它；没给则调用时惰性读 window.electron（与 pickDirectory/pickFiles 同口径）。
 * 无桌面壳 / 参数非法 / 桥失败一律回安全值，不抛错；用户取消回 { saved: false, canceled: true }。
 */
export function attachNativeClipboard<T extends object>(
  ctx: T,
  bridge?: NativeClipboardBridge,
): T & Pick<ShellPackageContext, 'clipboard' | 'saveTextFile'> {
  const getBridge = (): NativeClipboardBridge | undefined => {
    if (bridge !== undefined) return bridge
    return (typeof window !== 'undefined')
      ? (window as unknown as { electron?: NativeClipboardBridge }).electron
      : undefined
  }
  const clipboard: ShellPackageContext['clipboard'] = {
    async writeText(text) {
      if (typeof text !== 'string') return false
      try {
        const fn = getBridge()?.clipboardWriteText
        if (typeof fn !== 'function') return false
        return (await fn(text)) === true
      } catch { return false }
    },
  }
  const saveTextFile: ShellPackageContext['saveTextFile'] = async (opts) => {
    try {
      if (!opts || typeof opts !== 'object' || typeof opts.content !== 'string') return { saved: false }
      const fn = getBridge()?.saveTextFile
      if (typeof fn !== 'function') return { saved: false }
      const r = await fn({
        title: typeof opts.title === 'string' ? opts.title : undefined,
        defaultName: typeof opts.defaultName === 'string' ? opts.defaultName : undefined,
        content: opts.content,
        mime: typeof opts.mime === 'string' ? opts.mime : undefined,
      }) as { saved?: unknown; path?: unknown; canceled?: unknown } | null
      if (!r || typeof r !== 'object') return { saved: false }
      if (r.canceled === true) return { saved: false, canceled: true }
      if (r.saved === true) {
        return typeof r.path === 'string' && r.path ? { saved: true, path: r.path } : { saved: true }
      }
      return { saved: false }
    } catch { return { saved: false } }
  }
  return Object.assign(ctx, { clipboard, saveTextFile })
}

const packageShortcuts = createShortcutRegistry()
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('keydown', (ev) => { packageShortcuts.dispatch(ev as ShortcutEventLike) })
}

export interface ShellPackageModule {
  manifest?: ShellPackageManifest
  register?: (context: ShellPackageContext) => void | Promise<void>
}

/** 壳按钮变体（T3）：映射到 node-cap-board-skin.css 既有 .azb__btn 族，不另立 CSS 族/皮肤文件 */
export type ShellButtonVariant = 'default' | 'primary' | 'ghost' | 'icon' | 'danger'
export type ShellButtonSize = 'sm' | 'md'

/** ctx.controls.button 入参：label/children 二选一或并用（插槽/图标+文字）；其余 attrs 原样落到原生 <button>（含 onClick） */
export interface ShellButtonOptions {
  label?: string
  children?: VNodeChild
  variant?: ShellButtonVariant
  size?: ShellButtonSize
  disabled?: boolean
  title?: string
  class?: string
  style?: string | Record<string, string>
  onClick?: (e: MouseEvent) => void
  /** 模板 wrapper 透传的任意 attrs（aria-label / data-* / 原生事件监听等） */
  [key: string]: unknown
}

/** 壳输出窗口入参（T3）：沿用 log-block-node 积木（ui-LogBlockNode.vue 那一套） */
export interface ShellOutputOptions {
  /** 输出行：字符串按换行拆行；空数组/空串走 placeholder 空态 */
  lines?: string | string[]
  /** 可选头部内容（vnode）；title 为其纯文本简写 */
  header?: VNodeChild
  title?: string
  /** 空态占位文案 */
  placeholder?: string
  class?: string
  style?: string | Record<string, string>
  [key: string]: unknown
}

export type ShellMenuKind = 'select' | 'menu' | 'popover'
export interface ShellMenuOptions {
  children: VNodeChild
  open?: boolean
  role?: string
  ariaLabel?: string
  class?: string
  style?: string | Record<string, string>
  onClose?: () => void
  onKeydown?: (e: KeyboardEvent) => void
  onMousedown?: (e: MouseEvent) => void
  onClick?: (e: MouseEvent) => void
  onContextmenu?: (e: MouseEvent) => void
  title?: string
  /** 壳类选择：menu 追加 azb__menu；select/popover 只挂基类（缺省 popover，与 T2 createMenuShell 一致） */
  kind?: ShellMenuKind
}

/** ctx.controls 的形状：包只给值与回调，控件本体/样式归壳注册表（禁包自绘裸原生控件） */
export interface ShellPackageControls {
  select(opts: { value?: unknown; options: Array<string | { value: unknown; label?: string; hint?: string }>; disabled?: boolean; placeholder?: string; onChange: (v: unknown) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  toggle(opts: { value?: unknown; disabled?: boolean; onChange: (v: boolean) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  color(opts: { value?: unknown; disabled?: boolean; onChange: (v: string) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  number(opts: { value?: unknown; min?: number; max?: number; step?: number; disabled?: boolean; onChange: (v: unknown) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  text(opts: { value?: unknown; placeholder?: string; disabled?: boolean; onInput: (v: string) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  textarea(opts: { value?: unknown; rows?: number; placeholder?: string; disabled?: boolean; onInput: (v: string) => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  search(opts: { value?: unknown; placeholder?: string; disabled?: boolean; onInput: (v: string) => void; onSearch?: () => void; class?: string; style?: string; title?: string } & ShellControlEvents): VNodeChild
  /** T3 壳按钮：原生 <button type="button" class="azb__btn an-control-btn …" data-shell-control="button">，几何消费 --an-control-* token */
  button(opts?: ShellButtonOptions): VNodeChild
  /** T3 壳输出窗口：log-block-node an-control-output + data-shell-control="output"，尺寸/圆角/描边 inline 消费 --an-control-output-* / --an-border / --an-card */
  output(opts?: ShellOutputOptions): VNodeChild
  /** contract-12 下拉浮层容器：包只给内容 vnode 与定位/关闭语义，容器 class（alpha-select-pop）/token 样式/点击外部与 Esc 关闭全归壳 —— 替代包内 class:'xxx-menu' 自造菜单 */
  menu(opts: ShellMenuOptions): VNodeChild
  /** T3 浮层便捷入口：与 menu 同一容器壳（createMenuShell），kind 缺省 'popover' */
  popover(opts: ShellMenuOptions): VNodeChild
  /** r23 富控件：主操作 + 更多下拉（审批 split button 等），容器与皮肤归壳 */
  splitButton(opts: SplitButtonOptions): VNodeChild
  /** r23 富控件：侧栏视图切换条 */
  railTabs(opts: RailTabsOptions): VNodeChild
  /** r23 富控件：可折叠区块 */
  collapsible(opts: CollapsibleOptions): VNodeChild
  /** r24：原生拖放附件容器，壳取绝对路径并统一拖拽态 */
  dropZone(opts: import('./core-evox-shell.ts').DropZoneOptions): VNodeChild
}

/** r24：官方工作台面板 + EvoX 四区壳（纯加法，contract-7/10/11/12 九型不变） */
export type ShellPackagePanelsApi = ShellWorkbenchPanelsApi & {
  evoxShell(opts: EvoxShellOptions): VNodeChild
}

/** 包监听用户键盘/焦点的受控开口（Ctrl+S 等用途）；Agent 自动化继续走 shell_ui_*，两不相干 */
export interface ShellControlEvents {
  onKeydown?: (e: KeyboardEvent) => void
  onFocus?: (e: FocusEvent) => void
  onBlur?: (e: FocusEvent) => void
}

/** 事件落到控件根元素：keydown 冒泡直透；focus/blur 不冒泡 → 以 focusin/focusout 语义（控件内任何元素获得/失去焦点即触发） */
function controlEvents(o: ShellControlEvents): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (o.onKeydown) out.onKeydown = o.onKeydown
  if (o.onFocus) out.onFocusin = o.onFocus
  if (o.onBlur) out.onFocusout = o.onBlur
  return out
}

function controlAttrs(o: { class?: string; style?: string; title?: string }): Record<string, unknown> {
  const attrs: Record<string, unknown> = {}
  if (o.class) attrs.class = o.class
  if (o.style) attrs.style = o.style
  if (o.title) attrs.title = o.title
  return attrs
}

/** 把 style 对象序列化成 CSS 文本（仅用于用户传字符串 style 时与壳几何拼接：壳几何在前，用户在后优先） */
function styleObjectToCss(style: Record<string, string>): string {
  return Object.entries(style)
    .map(([key, value]) => `${key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${value}`)
    .join(';')
}

/** 壳几何（base）与用户 style 合并：对象让用户键覆盖；字符串按「壳几何;用户原样」拼接（后者优先） */
function mergeControlStyle(base: Record<string, string>, user?: string | Record<string, string>): string | Record<string, string> {
  if (typeof user === 'string') {
    const raw = user.trim()
    return raw ? `${styleObjectToCss(base)};${raw}` : { ...base }
  }
  if (user && typeof user === 'object') return { ...base, ...user }
  return { ...base }
}

const BUTTON_VARIANT_CLASS: Record<ShellButtonVariant, string[]> = {
  default: [],
  primary: ['azb__btn--primary'],
  ghost: ['azb__btn--quiet'],
  icon: ['azb__btn--ico'],
  danger: ['is-danger'],
}

/** 按钮几何：只引用 --an-control-* token，不写死 px / 颜色；视觉规则仍由既有 .azb__btn 族提供 */
function buttonGeometry(variant: ShellButtonVariant, size: ShellButtonSize): Record<string, string> {
  const icon = variant === 'icon'
  const style: Record<string, string> = {
    gap: 'var(--an-control-btn-gap)',
    height: 'var(--an-control-btn-height)',
    borderRadius: icon ? 'var(--an-control-radius-sm)' : 'var(--an-control-radius-pill)',
    paddingInline: icon ? '0' : 'var(--an-control-pad-x)',
    fontFamily: 'var(--font-family-body, inherit)',
    fontSize: size === 'sm' ? 'var(--an-control-font-size-micro)' : 'var(--an-control-font-size-base)',
  }
  if (icon) {
    style.width = 'var(--an-control-icon-size)'
    style.padding = '0'
    style.justifyContent = 'center'
  }
  return style
}

const OUTPUT_ROOT_STYLE: Record<string, string> = {
  display: 'flex',
  flexDirection: 'column',
  width: 'var(--an-control-output-width)',
  height: 'var(--an-control-output-height)',
  minWidth: 'var(--an-control-output-min-width)',
  minHeight: 'var(--an-control-output-min-height)',
  background: 'var(--an-card)',
  border: 'var(--an-control-border-width) solid var(--an-border)',
  borderRadius: 'var(--an-control-radius-md)',
  overflow: 'hidden',
  boxSizing: 'border-box',
}

const OUTPUT_HEADER_STYLE: Record<string, string> = {
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--an-control-gap)',
  padding: 'var(--an-control-pad-y) var(--an-control-pad-x)',
  borderBottom: 'var(--an-control-border-width) solid var(--an-border)',
  color: 'var(--an-card-foreground)',
  fontFamily: 'var(--font-family-body, inherit)',
  fontSize: 'var(--an-control-font-size-base)',
  flexShrink: '0',
}

const OUTPUT_BODY_STYLE: Record<string, string> = {
  flex: '1 1 auto',
  minHeight: '0',
  margin: '0',
  overflow: 'auto',
  padding: 'var(--an-control-pad-x)',
  background: 'transparent',
  color: 'var(--an-card-foreground)',
  fontFamily: 'var(--font-family-mono, monospace)',
  fontSize: 'var(--an-control-font-size-base)',
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  boxSizing: 'border-box',
}

/** 输出窗口空态占位文案（包未给 placeholder 时的壳缺省） */
const OUTPUT_EMPTY_PLACEHOLDER = '暂无输出'

function renderMenuShell(opts: ShellMenuOptions, defaultKind: ShellMenuKind): VNodeChild {
  const o = opts || ({} as ShellMenuOptions)
  return createMenuShell({
    children: o.children,
    open: o.open,
    role: o.role,
    ariaLabel: o.ariaLabel,
    class: o.class,
    style: o.style,
    onClose: o.onClose,
    onKeydown: o.onKeydown,
    onMousedown: o.onMousedown,
    onClick: o.onClick,
    onContextmenu: o.onContextmenu,
    title: o.title,
    kind: o.kind || defaultKind,
  })
}

const richControls = createRichControls({
  h,
  button: (o) => shellControls.button(o),
  menu: (o) => shellControls.menu(o as unknown as ShellMenuOptions),
})

export const shellControls: ShellPackageControls = {
  select(opts) {
    return h(controlOf('select'), {
      modelValue: opts.value == null ? '' : opts.value,
      options: opts.options || [],
      disabled: !!opts.disabled,
      placeholder: opts.placeholder || '请选择',
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: unknown) => opts.onChange(v),
    }) as VNodeChild
  },
  toggle(opts) {
    // contract-5 新增开口（2026-12-10 用户令）：板内开关统一走工厂，收编此前各包的自绘/复刻实现
    return h(controlOf('toggle'), {
      modelValue: opts.value === true || opts.value === 'true' ? 'true' : 'false',
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: unknown) => opts.onChange(v === true || v === 'true'),
    }) as VNodeChild
  },
  color(opts) {
    // contract-5 新增开口：取色块统一走工厂（registry 已有 AnColor，此前只差壳出口）
    return h(controlOf('color'), {
      modelValue: opts.value == null ? '' : String(opts.value),
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: unknown) => opts.onChange(String(v)),
    }) as VNodeChild
  },
  number(opts) {
    return h(controlOf('number'), {
      modelValue: opts.value == null ? '' : opts.value,
      min: opts.min,
      max: opts.max,
      step: opts.step == null ? 1 : opts.step,
      // 标题内嵌档（2026-12-09）：包传来的参数名画进胶囊左端；不传就不渲染 label（组件 default 已改空串）
      label: (opts as { label?: string }).label || '',
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: unknown) => opts.onChange(v),
    }) as VNodeChild
  },
  text(opts) {
    return h(controlOf('text'), {
      modelValue: opts.value == null ? '' : String(opts.value),
      placeholder: opts.placeholder || '',
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: string) => opts.onInput(v),
    }) as VNodeChild
  },
  textarea(opts) {
    return h(controlOf('textarea'), {
      modelValue: opts.value == null ? '' : String(opts.value),
      rows: opts.rows == null ? 3 : opts.rows,
      placeholder: opts.placeholder || '',
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      'onUpdate:modelValue': (v: string) => opts.onInput(v),
    }) as VNodeChild
  },
  search(opts) {
    return h(controlOf('search'), {
      modelValue: opts.value == null ? '' : String(opts.value),
      placeholder: opts.placeholder || '搜索…',
      disabled: !!opts.disabled,
      ...controlAttrs(opts),
      ...controlEvents(opts),
      // onSearch 走 keydown 冒泡：AnSearch 根是 div，回车从内层 input 冒上来（与原板 Enter 搜索同语义）；包的 onKeydown 先行，未被 preventDefault 才走内置 Enter
      onKeydown: (e: KeyboardEvent) => { opts.onKeydown?.(e); if (!e.defaultPrevented && e.key === 'Enter' && opts.onSearch) { e.preventDefault(); opts.onSearch() } },
      'onUpdate:modelValue': (v: string) => opts.onInput(v),
    }) as VNodeChild
  },
  button(opts) {
    const o = opts || {}
    const variant: ShellButtonVariant = (o.variant && Object.prototype.hasOwnProperty.call(BUTTON_VARIANT_CLASS, o.variant)) ? o.variant : 'default'
    const size: ShellButtonSize = o.size === 'sm' ? 'sm' : 'md'
    const { label, children, variant: _variant, size: _size, disabled, title, class: extraClass, style: userStyle, onClick, ...attrs } = o
    const classes = ['azb__btn', 'an-control-btn', ...BUTTON_VARIANT_CLASS[variant]]
    if (size === 'sm') classes.push('azb__btn--mini')
    if (extraClass) classes.push(String(extraClass))
    const content = (children !== undefined && children !== null) ? children : (label ?? '')
    const props: Record<string, unknown> = {
      ...attrs,
      type: 'button',
      class: classes.join(' '),
      style: mergeControlStyle(buttonGeometry(variant, size), userStyle),
      disabled: !!disabled,
      'data-shell-control': 'button',
      'data-variant': variant,
    }
    if (title !== undefined) props.title = title
    if (typeof onClick === 'function') props.onClick = onClick
    return h('button', props, content) as VNodeChild
  },
  output(opts) {
    const o = opts || {}
    const { lines, header, title, placeholder, class: extraClass, style: userStyle, ...attrs } = o
    const rawLines = Array.isArray(lines)
      ? lines.map((line) => String(line ?? ''))
      : (typeof lines === 'string' && lines.length > 0 ? lines.split(/\r?\n/) : [])
    const hasContent = rawLines.length > 0
    const bodyText = hasContent ? rawLines.join('\n') : String(placeholder ?? OUTPUT_EMPTY_PLACEHOLDER)
    const classes = ['log-block-node', 'an-control-output']
    if (extraClass) classes.push(String(extraClass))
    const head = (header !== undefined && header !== null) ? header : title
    const children: unknown[] = []
    if (head !== undefined && head !== null && head !== '') {
      children.push(h('div', { class: 'an-control-output__header', style: { ...OUTPUT_HEADER_STYLE } }, head))
    }
    children.push(h('pre', {
      class: hasContent ? 'an-control-output__body' : 'an-control-output__body is-empty an-control-output__placeholder',
      style: hasContent ? { ...OUTPUT_BODY_STYLE } : { ...OUTPUT_BODY_STYLE, color: 'var(--an-muted-foreground)' },
      'data-empty': hasContent ? 'false' : 'true',
    }, bodyText))
    return h('div', {
      ...attrs,
      class: classes.join(' '),
      style: mergeControlStyle(OUTPUT_ROOT_STYLE, userStyle),
      'data-shell-control': 'output',
    }, children as VNodeChild[]) as VNodeChild
  },
  menu(opts) {
    // open=false 时不渲染容器（包可把显隐判断交给壳，少一层 this.open ? ... : null 的自造分支）
    // T3：容器定义/关闭语义统一归 T2 createMenuShell，runtime 不再保留重复 AnMenuPop
    return renderMenuShell(opts, 'popover')
  },
  popover(opts) {
    return renderMenuShell(opts, 'popover')
  },
  splitButton(opts) {
    return richControls.splitButton(opts)
  },
  railTabs(opts) {
    return richControls.railTabs(opts)
  },
  collapsible(opts) {
    return richControls.collapsible(opts)
  },
  dropZone(opts) {
    return richControls.dropZone(opts)
  },
}

/** r24：壳侧四区面板入口 */
export const shellPackagePanels: ShellPackagePanelsApi = {
  ...shellWorkbenchPanels,
  evoxShell: renderEvoxShell,
}

const disposers = new Map<string, { cleanup: Array<() => void>; types: string[] }>()
const registeredTypes = new Set<string>()

/** 校验节点定义里每条提升参数的来源是否命中内部节点与真实控件；返回违例描述（空 = 全合法） */
export function registerNodeAndValidatePromotions(definition: unknown): string[] {
  const def = (definition && typeof definition === 'object' ? definition : {}) as { type?: unknown }
  return validatePromotedFrom(def).map((v) => `节点 ${String(def.type ?? '')} 参数提升来源断链：${v.id} → ${v.nodeId}.${v.widgetKey}（${v.reason}）`)
}

// 导出供对比测试直测派生语义（§11 zone 强制 / §15 block 前缀）；生产路径只有 registerNode 一处调用
export function nodeCapability(definition: ShellNodeDefinition, manifest: ShellPackageManifest): BoardCapability {
  const widgets: Record<string, unknown> = {}
  for (const [name, widget] of Object.entries(definition.widgets || {})) {
    widgets[name] = [widget.type, { ...widget, default: definition.defaults?.[name] ?? widget.default }]
  }
  const inputs: Record<string, { type: string; zone: string }> = {}
  for (const [name, port] of Object.entries(definition.inputs || {})) inputs[name] = { ...port, zone: 'top' }
  const outputs: Record<string, { type: string; zone: string }> = {}
  for (const [name, port] of Object.entries(definition.outputs || {})) outputs[name] = { ...port, zone: 'bottom' }
  const block = `shell:${manifest.id}:${definition.type}`
  const capability: BoardCapability = {
    type: definition.type,
    canvas: {
      title: definition.title,
      icon: definition.icon || 'puzzle',
      category: definition.category || '通用',
      color: definition.color || '#4F8CFF',
      description: definition.description || manifest.description || definition.title,
      widgets,
      ports: { input: inputs, output: outputs },
      // 复合节点：子图本身即接口；画布按容器壳渲染（判据是 data.subgraph），
      // 普通 ports/widgets 对容器节点不生效，但保留不伤（引擎按 isContainerNode 递归）。
      ...(definition.subgraph ? { subgraph: definition.subgraph } : {}),
    },
    app: { panel: { fields: panelFieldsOfWidgets(definition.widgets || {}) } },
    usage: { block, layout: { ...(definition.layout || {}), strategy: 'standalone', standalone: definition.layout?.standalone ?? true } },
    data: { defaults: definition.defaults || {} },
    ...(definition.parmInterface ? { parmInterface: definition.parmInterface } : {}),
    ...(definition.port_attributes ? { port_attributes: definition.port_attributes } : {}),
    ...(definition.input_attributes ? { input_attributes: definition.input_attributes } : {}),
    ...(definition.codeSpec ? { codeSpec: definition.codeSpec } : {}),
    ...(definition.execute ? { executor: definition.execute } : {}),
  }
  if (definition.renderBoard) {
    const renderBoard = definition.renderBoard
    capability.__shellBoard = defineComponent({
      name: `ShellPackageBoard-${manifest.id}-${definition.type}`,
      /* 2026-11-30 修：NodeContent 是 Board 的唯一挂载点，它传的是 `block`（buildNodeBlock 载荷：{ nodeId, blockType, nodeType, title, widgetValues }）；旧声明只收 value/node/outputs/widgetValues，未声明 block 会落进 attrs，包内 renderBoard 拿到的 props 里一个字段都没有 —— 表现为「所有面板恒定空/尚未运行」。此处按壳实际传参声明 block，并把 block.widgetValues 抬到顺位第一 */
      props: ['block', 'value', 'node', 'outputs', 'inputs', 'widgetValues', 'isRunning', 'onNodeEvent', 'onStop'],
      setup(props) {
        return () => {
          const p = props as unknown as Record<string, unknown>
          const block = (p.block || null) as { widgetValues?: Record<string, unknown> } | null
          const own = (p.widgetValues || {}) as Record<string, unknown>
          const merged = { ...((block && block.widgetValues) || {}), ...own }
          // isRunning/onNodeEvent/onStop 随 props 展开（2026-12-04 SHELL_FIX 建议五：包板拿得到运行态/停止/事件通道，摆脱 window.electron 直依赖）
          return renderBoard({ ...p, block, widgetValues: merged })
        }
      },
    }) as Component
  }
  return capability
}

function assetUrl(slug: string, relativePath: string): string {
  const segments = String(relativePath || '').split(/[\\/]/).filter(Boolean)
  if (!segments.length || segments.some((segment) => segment === '.' || segment === '..')) throw new Error('assetUrl 只接受包内相对路径')
  const encoded = segments.map(encodeURIComponent).join('/')
  const config = (globalThis as unknown as { __ICESY_CONFIG__?: { packagesUrlBase?: string; httpBase?: string } }).__ICESY_CONFIG__ || {}
  if (config.packagesUrlBase) return config.packagesUrlBase.replace(/\/+$/, '') + `/${encodeURIComponent(slug)}/${encoded}`
  if (config.httpBase) return config.httpBase.replace(/\/+$/, '') + `/api/node-packages/file/${encodeURIComponent(slug)}/${encoded}`
  throw new Error('当前运行环境没有外置包资源地址')
}

export async function registerShellPackage(slug: string, module: ShellPackageModule): Promise<number> {
  const manifest = module?.manifest
  const errors = checkShellPackageManifest(manifest)
  if (errors.length) throw new Error(errors.join('；'))
  if (manifest!.id !== slug) throw new Error(`目录名 ${slug} 与 manifest.id ${manifest!.id} 不一致`)
  if (typeof module.register !== 'function') throw new Error('index.mjs 必须导出 register(ctx)')
  if (disposers.has(slug)) throw new Error(`包 ${slug} 已装载`)

  const localDisposers: Array<() => void> = []
  const localTypes = new Set<string>()
  // 声明层：register 期只收集，register 跑完统一判（与契约闸共读同一份判据）；登记推迟到判过之后，坏包不污染全局表
  const declaredSlots: MenuContributionInput[] = []
  const declaredCaps: CapabilityRequest[] = []
  // r36 受控文件读写口：按本包 manifest 绑权；节点 execute 也注入同一份（见 registerNode）
  const filesApi: ShellPackageContext['files'] = {
    async readText(abs) {
      requireShellPermission(manifest, 'files.read', '读用户文件')
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { readFileText?: (abs: string) => Promise<string | null> } }).electron : undefined
      if (!electron?.readFileText) return null
      try {
        const text = await electron.readFileText(String(abs || ''))
        return typeof text === 'string' ? text : null
      } catch { return null }
    },
    async writeText(abs, text) {
      requireShellPermission(manifest, 'files.write', '写用户文件')
      if (typeof text !== 'string') throw new Error('文件内容必须是字符串')
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { writeFileText?: (abs: string, text: string) => Promise<{ ok?: boolean; path?: string; bytes?: number; error?: string }> } }).electron : undefined
      if (!electron?.writeFileText) throw new Error('当前环境不支持写文件（无桌面壳）')
      let result: { ok?: boolean; path?: string; bytes?: number; error?: string } | null
      try {
        result = await electron.writeFileText(String(abs || ''), text)
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error)
        throw new Error(raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''))
      }
      if (!result || result.ok !== true) {
        throw new Error(result && typeof result.error === 'string' && result.error ? result.error : '写文件失败')
      }
      return { ok: true as const, path: String(result.path || abs || ''), bytes: Number(result.bytes) || 0 }
    },
  }
  const baseContext: Omit<ShellPackageContext, 'clipboard' | 'saveTextFile'> = {
    files: filesApi,
    h,
    defineComponent,
    Vue: VueRuntime,
    manifest: manifest!,
    log: console,
    controls: shellControls,
    panels: shellPackagePanels,
    assetUrl: (relativePath) => assetUrl(slug, relativePath),
    registerNode(definition) {
      if (!definition || typeof definition.type !== 'string' || !definition.type) throw new Error('registerNode 缺少 type')
      if (!definition.title || typeof definition.title !== 'string') throw new Error(`节点 ${definition.type} 缺少 title`)
      if (!manifest!.types.includes(definition.type)) throw new Error(`节点 ${definition.type} 未在 manifest.types 中声明`)
      if (localTypes.has(definition.type)) throw new Error(`包内节点类型重复：${definition.type}`)
      if (registeredTypes.has(definition.type)) throw new Error(`节点类型冲突：${definition.type}`)
      // V3：codeSpec / subgraph 与 execute 二选一；subgraph 的接口仍只认 subgraph.inputs/outputs
      const regCheck = validateCodeSpecRegistration(definition)
      if (!regCheck.ok) throw new Error(`节点 ${definition.type} 执行器冲突：${regCheck.issues.join(', ')}`)
      const promoErrors = registerNodeAndValidatePromotions(definition)
      if (promoErrors.length) throw new Error(promoErrors.join('；'))
      if (definition.codeSpec) localDisposers.push(registerNodeCodeSpec(definition.type, definition.codeSpec))
      if (definition.appearance) localDisposers.push(registerNodeAppearance(definition.type, definition.appearance))
      if (definition.subgraph) localDisposers.push(registerHdaDefinition(definition.type, { type: definition.type, title: definition.title, subgraph: definition.subgraph }))
      if (definition.subgraph && (definition.widgets || definition.inputs || definition.outputs)) {
        throw new Error(`节点 ${definition.type} 同时声明了 subgraph 与普通字段（execute/widgets/inputs/outputs）：复合节点只能用 subgraph.inputs/outputs 作为接口`)
      }
      // r36：节点 execute 经同源 files 注入（只给本包 manifest 允许的读写口）；其余 ctx 原样透传
      const executeFn = typeof definition.execute === 'function'
        ? (inputs: Record<string, unknown>, widgets: Record<string, unknown>, context: unknown) => definition.execute!(inputs, widgets, { ...(context && typeof context === 'object' ? context as Record<string, unknown> : {}), files: filesApi })
        : undefined
      const capability = nodeCapability(executeFn ? { ...definition, execute: executeFn } : definition, manifest!)
      const dispose = registerNodeCapability(capability)
      if (!dispose) throw new Error(`节点 ${definition.type} 被宿主拒绝注册`)
      localDisposers.push(dispose)
      // 外置包的 def.execute 与 capability.executor 是同一函数：画布真 cook 走 NODE_EXECUTORS，
      // 不接这一跳则四节点 cook 只会得到空结果 { ALL: [] }；卸载同源注销。
      if (executeFn) {
        setNodeExecutor(definition.type, executeFn)
        localDisposers.push(() => setNodeExecutor(definition.type, undefined))
      }
      const board = (capability as BoardCapability & { __shellBoard?: Component }).__shellBoard
      if (board) localDisposers.push(registerUsageRenderer(capability.usage!.block, board))
      localTypes.add(definition.type)
      registeredTypes.add(definition.type)
    },
    registerModuleSpec(spec) {
      const dispose = registerHdaModuleSpec(spec)
      localDisposers.push(dispose)
      return dispose
    },
    registerWidget(word, component, meta) {
      // 前缀闸在 registerTempWidget 里（word 必须 = `<manifest.id>.<名字>`）；注销函数挂进 localDisposers —— 包被卸载（或装载中途报错回滚）时临时件一起走
      const dispose = registerTempWidget(word, manifest!.id, component, meta)
      localDisposers.push(dispose)
      return dispose
    },
    registerSlot(input) {
      declaredSlots.push(input)
      return () => { const i = declaredSlots.indexOf(input); if (i >= 0) declaredSlots.splice(i, 1) }
    },
    declareCapability(req) {
      declaredCaps.push(req)
      return () => { const i = declaredCaps.indexOf(req); if (i >= 0) declaredCaps.splice(i, 1) }
    },
    logCenter: {
      append(entry) { return addExecutionLog(entry) },
    },
    publishOutputs(nodeId, outputs) {
      setNodeOutputs(String(nodeId || ''), outputs || null)
    },
    invoke(route, body) {
      // 板→本包 server.mjs：经后端路由进程内转交（POST /api/node-packages/<id>/invoke），不经 TCP（2026-12-06 壳补 #1）
      return restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/invoke`, {
        method: 'POST',
        timeout: 30000,
        body: { route: String(route || ''), body: body ?? null },
      }) as Promise<unknown>
    },
    events: {
      on: (event, handler) => onPackageEvent(slug, event, handler),
      once: (event, handler) => oncePackageEvent(slug, event, handler),
      off: (event, handler) => offPackageEvent(slug, event, handler),
      drain: (since = 0) => restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/events?since=${Math.max(0, Number(since) || 0)}`, {
        method: 'GET',
        timeout: 8000,
      }) as Promise<{ events: Array<{ seq: number; event: string; payload: unknown; at: number }>; latest: number }>,
    },
    notify: async (opts) => {
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { notify?: (p?: { title?: string; body?: string; silent?: boolean }) => Promise<boolean> } }).electron : undefined
      if (electron?.notify) {
        // 桌面壳：主进程只弹一条原生通知，点击由主进程聚焦窗口
        return await electron.notify({ title: opts?.title, body: opts?.body, silent: opts?.silent }) !== false
      }
      // 纯浏览器兜底：Web Notification，点击走包给的 onClick
      if (typeof Notification === 'undefined') return false
      try {
        const web = new Notification(String(opts?.title || ''), { body: opts?.body || '' })
        if (typeof opts?.onClick === 'function') web.onclick = () => { opts.onClick?.(); web.close() }
        return true
      } catch { return false }
    },
    shortcuts: {
      register: (combo, handler) => packageShortcuts.register(combo, handler),
    },
    storage: {
      async get(key) {
        const data = await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/storage?key=${encodeURIComponent(String(key || ''))}`, { method: 'GET', timeout: 8000 }) as { value?: unknown } | null
        return (data && 'value' in data) ? data.value : null
      },
      async set(key, value) {
        await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/storage`, { method: 'POST', timeout: 8000, body: { key: String(key || ''), value: value ?? null } })
      },
    },
    shared: createPackageShared(),
    async pickDirectory(opts) {
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { pickDirectory?: (p?: { title?: string }) => Promise<string | null> } }).electron : undefined
      if (!electron?.pickDirectory) return null // 纯浏览器环境没有系统框：取消语义恒 null
      try { return (await electron.pickDirectory({ title: opts?.title })) ?? null } catch { return null }
    },
    async pickFiles(opts) {
      // 走独立的 dialog:pick-files 通道（不动单数 pickFile，.azpkg 导入仍在用）；包侧只经 ctx（R3 禁直摸 window.electron）
      type Picked = Array<{ path: string; name: string; size?: number }>
      const audit = (message: string, level: 'info' | 'warn') => {
        try {
          addExecutionLog({ type: 'pickFiles', level, message, nodeId: null })
        } catch { /* 审计失败不影响选择结果 */ }
      }
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { pickFiles?: (p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }>; multi?: boolean }) => Promise<Picked | null> } }).electron : undefined
      if (!electron?.pickFiles) { audit('无桌面壳，文件选择不可用', 'warn'); return null } // 纯浏览器环境没有系统框：取消语义恒 null
      try {
        const picked = await electron.pickFiles({ title: opts?.title, filters: opts?.filters, multi: opts?.multi })
        // 形状闸：只认非空的对象数组，挡住旧 preload 万一回字符串数组（空数组/坏形状等同取消）
        const ok = Array.isArray(picked) && picked.length > 0 && picked.every((r) => r && typeof r.path === 'string' && typeof r.name === 'string')
        if (!ok) { audit('取消或无有效文件', 'info'); return null }
        audit(`已选 ${picked.length} 个文件`, 'info')
        return picked
      } catch (e) {
        audit(`文件选择失败：${(e as Error)?.message || e}`, 'warn')
        return null
      }
    },
    async readFileText(abs) {
      // contract-12：走 preload 的 file:read-text（主进程绝对路径/普通文件/≤20MB 三道闸）；无桌面壳或失败一律 null，包侧安静降级
      // D04：读用户文件须在 manifest.permissions 登记 files.read —— 未登记直接抛错（越权不静默降级）
      requireShellPermission(manifest, 'files.read', '读用户文件')
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { readFileText?: (abs: string) => Promise<string | null> } }).electron : undefined
      if (!electron?.readFileText) return null
      try {
        const text = await electron.readFileText(String(abs || ''))
        return typeof text === 'string' ? text : null
      } catch { return null }
    },
    async readFileDataUrl(abs, opts) {
      requireShellPermission(manifest, 'files.read', '读用户图片')
      type ImageResult = { path: string; name: string; mime: string; dataUrl: string; bytes: number }
      const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { readFileDataUrl?: (abs: string, opts?: { maxBytes?: number }) => Promise<ImageResult | null> } }).electron : undefined
      if (!electron?.readFileDataUrl) return null
      try {
        const result = await electron.readFileDataUrl(String(abs || ''), opts)
        if (!result || typeof result !== 'object' || !/^data:image\//i.test(String(result.dataUrl || ''))) return null
        return {
          path: String(result.path || abs), name: String(result.name || ''), mime: String(result.mime || ''),
          dataUrl: String(result.dataUrl), bytes: Number(result.bytes || 0),
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''))
      }
    },
    dialog: {
      confirm(opts) { return askConfirm({ title: opts.title, body: opts.message || '', cta: opts.confirmText }) },
      prompt(opts) { return askPrompt({ title: opts.title, body: opts.message || '', placeholder: opts.placeholder, defaultValue: opts.default }) },
      promptMultiline(opts) { return askPromptMultiline({ title: opts.title, body: opts.message || '', placeholder: opts.placeholder, defaultValue: opts.default, rows: opts.rows, cta: opts.confirmText }) },
      form(opts) { return askForm({ title: opts.title, body: opts.message || '', cta: opts.confirmText, fields: opts.fields || [] }) },
    },
    async navigate(opts) {
      const view = String(opts?.view || '').trim().toLowerCase()
      const section = String(opts?.section || opts?.category || '').trim().toLowerCase()
      const agentId = String(opts?.agentId || '').trim()
      const openSettings = (category: string): { ok: boolean; view: string; category?: string; reason?: string } => {
        try {
          writeSettingsFocus(category, agentId)
          openAuxPanel('settings', category)
          // 同窗监听者（App.vue 单例 + 设置弹层）照旧走既有事件；Node 单测无 CustomEvent 时静默
          try {
            const CE = (globalThis as { CustomEvent?: typeof CustomEvent }).CustomEvent
            const win = (globalThis as { window?: { dispatchEvent?: (e: unknown) => void } }).window
            if (CE && win?.dispatchEvent) win.dispatchEvent(new CE('alpha-open-settings', { detail: { category, agentId } }))
          } catch { /* 非浏览器环境 */ }
        } catch { /* 导航失败如实回 ok:false 由调用方展示 */ }
        return { ok: true, view: 'settings', category }
      }
      if (view === 'settings') {
        // D1 建议的分节名 → 壳设置分类（未列出的 section 原样透传，由设置窗兜底）
        const map: Record<string, string> = {
          providers: 'modelService', provider: 'modelService', models: 'modelService', model: 'modelService', modelservice: 'modelService',
          agents: 'agent', agent: 'agent', assistants: 'agent', assistant: 'agent',
          mcp: 'general', skills: 'skills', skill: 'skills',
          general: 'general', extensions: 'extensions', theme: 'theme', shortcuts: 'shortcuts', about: 'about',
        }
        return openSettings(map[section] || section)
      }
      if (view === 'logs') {
        try { openAuxPanel('logs') } catch { /* 同 openSettings */ }
        return { ok: true, view }
      }
      if (view === 'vaults') {
        // 仓库页在本版合体浮窗里并入设置（无独立 repo tab）：明确回落设置分类 vaults/general 并如实标注
        const r = openSettings('general')
        return { ...r, view: 'vaults' }
      }
      if (view === 'browser') {
        const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { openShellBrowser?: (u?: string) => Promise<unknown> } }).electron : undefined
        if (!electron?.openShellBrowser) {
          return { ok: false, view: 'browser', reason: '无桌面壳：AI 浏览器窗口不可用（纯浏览器环境）' }
        }
        try {
          await electron.openShellBrowser(String(opts?.url || '') || undefined)
          return { ok: true, view: 'browser' }
        } catch (error) {
          return { ok: false, view: 'browser', reason: `打开浏览器窗口失败：${error instanceof Error ? error.message : String(error)}` }
        }
      }
      if (view === 'workbench') return { ok: true, view: 'workbench' }
      if (view === 'agent') {
        // 壳内 Agent 入口 = 设置 →「助手」管理页（名册 + 档案卡）；不再返回死路
        const r = openSettings('agent')
        return { ...r, view: 'agent', target: 'settings.agent' }
      }
      return { ok: false, view, reason: '不支持的视图（可用：settings/logs/vaults/browser/workbench）' }
    },
    preview: {
      async open(opts) {
        let target = ''
        if (typeof opts?.html === 'string' && opts.html) {
          target = `data:text/html;charset=utf-8,${encodeURIComponent(opts.html)}`
        } else if (typeof opts?.path === 'string' && opts.path) {
          target = `file:///${String(opts.path).replace(/\\/g, '/').replace(/^\/+/, '')}`
          target = encodeURI(target)
        } else if (typeof opts?.url === 'string' && opts.url.trim()) {
          const raw = opts.url.trim()
          target = /^(https?:|file:|data:|about:)/i.test(raw) ? raw : `https://${raw}`
        }
        if (!target) return { ok: false, reason: 'preview.open 需要 url/path/html 之一' }
        const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { openShellBrowser?: (u?: string) => Promise<unknown> } }).electron : undefined
        if (electron?.openShellBrowser) {
          try {
            await electron.openShellBrowser(target)
            return { ok: true, url: target, target: 'shell-browser' }
          } catch (error) {
            return { ok: false, url: target, reason: `打开 AI 浏览器窗失败：${error instanceof Error ? error.message : String(error)}` }
          }
        }
        const win = (typeof window !== 'undefined') ? (window as unknown as { open?: (u: string, n?: string, f?: string) => unknown }) : undefined
        if (win?.open) {
          try { win.open(target, '_blank', 'noopener,noreferrer'); return { ok: true, url: target, target: 'window' } } catch { /* 回落失败如实回 */ }
        }
        return { ok: false, url: target, reason: '当前环境既无桌面壳也无 window.open，预览不可用' }
      },
      async close() {
        const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { closeShellBrowser?: () => Promise<unknown> } }).electron : undefined
        try { await electron?.closeShellBrowser?.() } catch { /* 关闭失败不阻塞调用方 */ }
      },
      onElementPick(fn) {
        const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { onShellBrowserElementPick?: (cb: (p: Record<string, unknown>) => void) => (() => void) | void } }).electron : undefined
        if (!electron?.onShellBrowserElementPick || typeof fn !== 'function') return () => {}
        const off = electron.onShellBrowserElementPick((p) => {
          if (!p || p.cancelled === true || !p.selector) return
          try {
            fn({
              selector: String(p.selector), xpath: p.xpath ? String(p.xpath) : undefined,
              text: p.text ? String(p.text) : undefined, tag: p.tag ? String(p.tag) : undefined,
              url: p.url ? String(p.url) : undefined, title: p.title ? String(p.title) : undefined,
              anchorCount: typeof p.anchor_count === 'number' ? p.anchor_count : undefined,
            })
          } catch { /* 订阅者异常不影响桥 */ }
        })
        return typeof off === 'function' ? off : () => {}
      },
      onConsole(fn) {
        const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { onShellBrowserConsole?: (cb: (p: Record<string, unknown>) => void) => (() => void) | void } }).electron : undefined
        if (!electron?.onShellBrowserConsole || typeof fn !== 'function') return () => {}
        const off = electron.onShellBrowserConsole((p) => {
          if (!p) return
          try {
            fn({
              level: String(p.level || 'info'), text: String(p.message ?? ''),
              url: p.url ? String(p.url) : (p.sourceId ? String(p.sourceId) : undefined),
              line: Number(p.line) || 0, sourceId: p.sourceId ? String(p.sourceId) : undefined,
            })
          } catch { /* 订阅者异常不影响桥 */ }
        })
        return typeof off === 'function' ? off : () => {}
      },
    },
    integrations: {
      lark: {
        async status() {
          const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { larkStatus?: () => Promise<{ configured: boolean; docsAuthorized: boolean; contactsAuthorized: boolean; source?: string; reason?: string }> } }).electron : undefined
          if (!electron?.larkStatus) return { configured: false, docsAuthorized: false, contactsAuthorized: false, reason: '无桌面壳：飞书连接桥仅桌面壳可用' }
          try {
            const r = await electron.larkStatus()
            return {
              configured: r?.configured === true, docsAuthorized: r?.docsAuthorized === true,
              contactsAuthorized: r?.contactsAuthorized === true, source: r?.source, reason: r?.reason,
            }
          } catch (e) {
            return { configured: false, docsAuthorized: false, contactsAuthorized: false, reason: `飞书状态读取失败：${e instanceof Error ? e.message : String(e)}` }
          }
        },
        async authorize(scope) {
          const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { larkAuthorize?: (s: string) => Promise<{ ok?: boolean; reason?: string }> } }).electron : undefined
          if (!electron?.larkAuthorize) return { ok: false, reason: '无桌面壳：飞书授权不可用' }
          try {
            const r = await electron.larkAuthorize(scope === 'contacts' ? 'contacts' : 'docs')
            return { ok: r?.ok === true, ...(r?.reason ? { reason: String(r.reason) } : {}) }
          } catch (e) {
            return { ok: false, reason: `飞书授权失败：${e instanceof Error ? e.message : String(e)}` }
          }
        },
        async listDocs(opts) {
          const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { larkListDocs?: (o?: { query?: string; limit?: number }) => Promise<unknown> } }).electron : undefined
          if (!electron?.larkListDocs) throw new Error('无桌面壳：飞书连接桥仅桌面壳可用')
          const list = await electron.larkListDocs({ query: opts?.query, limit: opts?.limit })
          return Array.isArray(list) ? list.map((x) => {
            const it = x as Record<string, unknown>
            return { id: String(it.id || ''), title: String(it.title || ''), url: it.url ? String(it.url) : undefined, token: it.token ? String(it.token) : undefined }
          }).filter((x) => x.id) : []
        },
        async listContacts(opts) {
          const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { larkListContacts?: (o?: { query?: string; limit?: number }) => Promise<unknown> } }).electron : undefined
          if (!electron?.larkListContacts) throw new Error('无桌面壳：飞书连接桥仅桌面壳可用')
          const list = await electron.larkListContacts({ query: opts?.query, limit: opts?.limit })
          return Array.isArray(list) ? list.map((x) => {
            const it = x as Record<string, unknown>
            return { id: String(it.id || ''), name: String(it.name || ''), dept: it.dept ? String(it.dept) : undefined }
          }).filter((x) => x.id) : []
        },
        async fetchDoc(id) {
          const electron = (typeof window !== 'undefined') ? (window as unknown as { electron?: { larkFetchDoc?: (id: string) => Promise<{ id?: string; title?: string; content?: string }> } }).electron : undefined
          if (!electron?.larkFetchDoc) throw new Error('无桌面壳：飞书连接桥仅桌面壳可用')
          const r = await electron.larkFetchDoc(String(id || ''))
          return { id: String(r?.id || id || ''), title: String(r?.title || ''), content: String(r?.content || '') }
        },
      },
    },
  }
  // REQ-11（纯加法）：挂原生剪贴板写入 + 另存文本文件；bridge 缺省时经 window.electron 惰性取，纯浏览器回安全失败值
  const context: ShellPackageContext = attachNativeClipboard(baseContext)

  try {
    await module.register!(context)
    if (!localTypes.size) throw new Error('register(ctx) 没有注册任何节点')
    for (const type of manifest!.types) if (!localTypes.has(type)) throw new Error(`manifest.types 声明了未注册节点：${type}`)

    // 声明层判据（与契约闸共读）：格式越界或缺口 → 整包拒绝，走下方 catch 回滚节点/临时件
    const decl: DeclaredContributions = { slots: declaredSlots, capabilities: declaredCaps }
    const bad = contributionErrors(checkDeclaredContributions(slug, decl))
    if (bad.length) throw new Error(`声明不合规：${bad.join('；')}`)

    // 判过才登记到全局表；注销函数挂 localDisposers，删包即净
    for (const input of declaredSlots) localDisposers.push(registerMenuContribution(slug, input))
    localDisposers.push(() => unregisterMenuContributionsByPkg(slug))
    if (declaredCaps.length) {
      localDisposers.push(registerCapabilityRequests(slug, declaredCaps))
      localDisposers.push(() => unregisterCapabilitiesByPkg(slug))
    }

    disposers.set(slug, { cleanup: localDisposers, types: [...localTypes] })
    return localTypes.size
  } catch (error) {
    for (const dispose of localDisposers.reverse()) {
      try { dispose() } catch { /* 继续清理 */ }
    }
    for (const type of localTypes) registeredTypes.delete(type)
    throw error
  }
}

export function unregisterShellPackage(slug: string): boolean {
  const entry = disposers.get(slug)
  if (!entry) return false
  for (const dispose of entry.cleanup.reverse()) {
    try { dispose() } catch { /* 继续清理 */ }
  }
  unregisterTempWidgetsByPkg(slug)
  for (const type of entry.types) registeredTypes.delete(type)
  disposers.delete(slug)
  return true
}

export function unregisterAllShellPackages(): void {
  for (const slug of [...disposers.keys()]) unregisterShellPackage(slug)
  registeredTypes.clear()
}
