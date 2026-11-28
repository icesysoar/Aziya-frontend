/**
 * widget-spec.ts — 「某个节点的某个 widget 长什么样」的注入式读法（一处一义的第三个落点）
 * ============================================================================
 * 为什么要有这一片叶子：子图外壳要把它接管出来的参数渲染成**与内部同一个控件**
 * （下拉还是那个下拉、选项还是那份选项），而唯一正确的读法住在 node-content / node-registry
 * 那一侧（能力包 canvas 段 → capabilityToNodeDef → input.required/optional）。
 * 让外壳直接 import 那两处就会把循环接上：
 *   node-registry → nodes/BlueprintContainerNode → node-content → node-registry
 * 表现不是报错而是半夜崩 —— markRaw / setNodeContentHost 在循环里拿到还没就绪的导出
 * （实测两条：`Cannot convert undefined or null to object`、`setNodeContentHost is not a function`）。
 * 所以按本仓既有的依赖倒置形状（node-content 的 setNodeContentHost 同一手法）：
 * 判据由 node-registry 注册进来，消费方只读这个叶子。
 *
 * 读不到 ⇒ null 并出声一次，不静默也不猜一个默认控件 —— 拿' text '顶替一个下拉，
 * 用户就会在壳上把枚举值填成任意字符串而内部那颗节点不认。
 * ============================================================================
 */
import { logger } from './core-logger.ts'
export type WidgetSpec = [unknown, Record<string, unknown>?]

let reader: ((type: string, widgetKey: string) => WidgetSpec | null) | null = null
let warnedNoReader = false
let warnedReadFail = false

/** 由 node-registry 在模块初始化时注册（它才拿得到节点定义表） */
export function setWidgetSpecReader(fn: (type: string, widgetKey: string) => WidgetSpec | null): void {
  reader = fn
}

export function readWidgetSpec(type: unknown, widgetKey: unknown): WidgetSpec | null {
  if (!type || !widgetKey) return null
  if (!reader) {
    if (!warnedNoReader) {
      warnedNoReader = true;
      logger.info('widget-spec', '控件规格读法还没注册（node-registry 未装载），子图外壳退成只读文本')
    }
    return null
  }
  try {
    return reader(String(type), String(widgetKey))
  } catch (e) {
    if (!warnedReadFail) {
      warnedReadFail = true;
      logger.info('widget-spec', '注册进来的规格读法抛了，这一格退成只读文本:', e)
    }
    return null
  }
}
