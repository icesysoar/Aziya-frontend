/**
 * port-priority.ts — 「这一格听谁的」唯一判据（纯函数、零依赖、浏览器安全）。
 * 病灶：kb.source/extract/score 浏览器执行器写 wv.x ?? inputs.x（面板优先），后端写 inputs.x ?? wv.x（端口优先）
 * ⇒ 同一图同一参数画布跑 50、机器面跑 5，两路都回成功。
 * 口径端口优先（与 run-surface 合并、task/wq pick 同一）：面板是期望值，连线是上游真算值；让不变盖住会变 = 用户把没发生的
 * 执行读成发生了。只把 null/undefined 当没给（空串是用户真填的值）。消费：逐格 pickValue / applyPortPriority 并进值袋。
 */

export type PortBag = Record<string, unknown> | undefined | null
export type WidgetBag = Record<string, unknown> | undefined | null

/** 端口值优先、面板默认兜底。两侧执行器共读这一句，别再各写一遍 `??` 的顺序。 */
export function pickValue(inputs: PortBag, wv: WidgetBag, key: string): unknown {
  const port = inputs?.[key]
  if (port !== undefined && port !== null) return port
  return wv?.[key]
}

/**
 * 交回一份**新对象**（绝不突变传进来的 wv —— 那份是节点文档里的 widgetValues，
 * 就地写就是「跑一次图把用户的面板改了」，而没有任何一处会说这件事）。
 * 只并点名过的键：没点明的键保持原样，免得把上游交回的数据端口（如 PASS/FRAGMENTS）
 * 当参数塞进值袋 —— 那些是数据，参数与数据混在一格里，下一个读值袋的人就分不清了。
 */
export function applyPortPriority(wv: WidgetBag, inputs: PortBag, keys: readonly string[]): Record<string, unknown> {
  const base = { ...(wv || {}) }
  for (const k of keys) {
    const port = inputs?.[k]
    if (port !== undefined && port !== null) base[k] = port
  }
  return base
}

/**
 * 上游交回的可能是单条也可能是数组（引擎 collectInputs 只在**同一端口有第二条边**时才升级成
 * 数组，execution-engine.ts:171-183）。两侧执行器此前一份要求 `name` 是字符串、一份任意对象都收，
 * 于是一篇没有名字的文档在浏览器里被丢掉、在后端算一篇 —— COUNT 就是两个数。
 * 收成这一处：**必须是对象**才算一条（null/字符串/数字不是文档），其余一律原样交给核心，
 * 由核心的其它判据去说话（它认得缺 title 的文档该怎么办，我不在这一层替它决定）。
 */
export function asList(input: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(input)) return input.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
  if (input && typeof input === 'object' && !Array.isArray(input)) return [input as Record<string, unknown>]
  return []
}
