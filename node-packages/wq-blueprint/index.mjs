// wq-blueprint v2 —— 前端入口（contract-2）
//
// 注册 14 个 wq/* 节点 + 应用态 Board。
// 数据源全部来自编译后的原版 TypeScript（lib/ 1:1 对应原版源文件）：
//   lib/family-defs.js   节点族单一表源（14 型定义）
//   lib/executors.js     各型执行器
//   lib/adapt.js         契约适配（{ok,data,error,log} → 端口字典，ok=false → throw）
//   lib/wq-config.js     Board 配置表（14 型全覆盖）
//   lib/adapters/config.js  宿主 config.ts 的包内替身（基址/认证头）
// 宿主能力（快照、执行、回写、可见性轮询、控件件）按 contract-2 的 R2 全部落在包内，见 board.mjs 头注。
import { wqCapabilities } from './nodes/index.js'
import { adaptExecutor } from './shared/adapt.js'
import { setHttpBase, setWqHttpBase, resolveWqSidecarBase } from './lib/adapters/config.js'
import { WQ_BOARD_CONFIGS } from './shared/wq-config.js'
import { makeWqBoard, setBoardControls, setBoardHttpBase, wqExecutorLog } from './board.mjs'

export function register(ctx) {
  const h = ctx.h
  const defineComponent = ctx.defineComponent
  // 板内参数控件改走壳官方控件（2026-12-08 用户令：禁裸原生 select/input；旧壳无此口时 board.mjs 自回退）
  setBoardControls(ctx.controls || null)
  const boardCache = {}
  for (const cap of wqCapabilities) {
    const canvas = cap.canvas
    const data = cap.data && cap.data.defaults ? cap.data.defaults : {}
    const config = WQ_BOARD_CONFIGS[cap.type] || { type: cap.type, title: canvas.title, fields: [], outputs: Object.keys((canvas.ports && canvas.ports.output) || {}) }
    if (!boardCache[cap.type]) boardCache[cap.type] = makeWqBoard(h, defineComponent, config)
    const Board = boardCache[cap.type]
    ctx.registerNode({
      type: cap.type,
      title: canvas.title,
      icon: canvas.icon || 'data',
      category: canvas.category || 'WQ 因子研究',
      color: canvas.color || 'var(--an-primary)',
      description: canvas.description || canvas.title,
      // 侧栏不重复渲染参数：板内自带原版"参数栏"（wq-config fields），值经 setParam → shell_node_update 回写画布。
      // widgets 置空 = 壳的节点侧栏不再占大块面积（2026-12-01 用户裁定：参数只留大面板）。
      widgets: {},
      inputs: convertPorts(canvas.ports && canvas.ports.input),
      outputs: convertPorts(canvas.ports && canvas.ports.output),
      defaults: data,
      execute: (inputs, widgets, context) => {
        const base = context && context.backendUrl ? context.backendUrl : ''
        setHttpBase(base)
        // /api/wq/* 不在壳后端（安装版壳把 WQ 能力剥了）→ 指包自带 sidecar
        // （T05：地址不再硬编码 —— resolveWqSidecarBase() 支持 __WQ_SIDECAR_BASE__ 注入）
        setWqHttpBase(resolveWqSidecarBase())
        setBoardHttpBase(base)
        // 执行器日志双发：引擎 ctx.log 口径不变 + 统一日志桥（保证顶部日志必达，见 board.mjs wqExecutorLog）
        const emit = wqExecutorLog(context, cap.type)
        const wrapped = context && typeof context.log === 'function' ? { ...context, log: emit } : context
        return adaptExecutor(cap.type)(inputs, widgets, wrapped)
      },
      renderBoard: Board ? (props) => h(Board, props) : undefined,
    })
  }
  if (ctx.log && ctx.log.info) ctx.log.info('wq-blueprint: 已注册 ' + wqCapabilities.length + ' 个节点（含 Board）')
  // sidecar 探活（只进日志；执行期的失败由各执行器如实上报，不造假数据）
  const probeBase = resolveWqSidecarBase()
  try {
    Promise.resolve(fetch(probeBase + '/api/wq-sidecar/health'))
      .then((r) => r.json())
      .then((j) => {
        if (ctx.log && ctx.log.info) ctx.log.info('wq-blueprint: WQ sidecar ' + (j && j.ok ? '在线' : '异常响应') + '（' + probeBase + '）')
      })
      .catch(() => {
        if (ctx.log && ctx.log.warn) ctx.log.warn('wq-blueprint: WQ sidecar 未响应（' + probeBase + '）—— 数据面节点将拿不到数据')
      })
  } catch { /* 极老壳无 fetch 则跳过 */ }
}

function defaultsOf(data) {
  return data && data.defaults ? data.defaults : {}
}

/** 原版 widget 是元组 [值, 元数据]，v2 节点定义要 {type, default, ...} 的对象 —— 这里做形状转换。 */
function convertWidget(name, w, defaults) {
  const tuple = Array.isArray(w) ? w : [w]
  const first = tuple[0]
  const meta = tuple[1] || {}
  const type = meta.widget_type || ''
  let type2
  let options
  if (Array.isArray(first)) {
    type2 = 'select'
    options = first.map((o) => ({ label: String(o), value: String(o) }))
  } else {
    type2 = (type === 'int' || type === 'number' || type === 'float' || type === 'slider') ? 'number'
      : type === 'text' ? 'text' : type === 'textarea' ? 'textarea'
        : (type === 'combo' || type === 'select') ? 'select'
          : (type === 'bool' || type === 'boolean' || type === 'toggle') ? 'toggle' : type
  }
  const out = { type: type2, default: defaults && defaults[name] !== undefined ? defaults[name] : meta.default }
  if (options) out.options = options
  for (const k of ['min', 'max', 'step']) if (meta[k] !== undefined) out[k] = meta[k]
  return out
}

/** 原版端口是 {type, zone}，v2 只要 type —— zone 由壳固定（输入顶 / 输出底）。 */
function convertPorts(ports) {
  const out = {}
  for (const [name, p] of Object.entries(ports || {})) {
    if (p && typeof p === 'object') {
      out[name] = { type: p.type, ...(typeof p.required === 'boolean' ? { required: p.required } : {}) }
    } else out[name] = { type: p }
  }
  return out
}
