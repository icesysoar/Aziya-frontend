/**
 * common/text-display.ts — `TE_text_display`（文本面板）的透传判据，krea2r/TE_text_display 与 qwen21r/TEtextdisplay 两个复刻族共读一份。
 * 两族同一个 comfyClass、以前各自 `one()` 交回编译片段 ⇒ 千问2.1 扩展流上三颗面板跑完什么都不显示而引擎记成功（一族假成功）。
 * 语义出处 = 本机 `TE_MAN/web/js/te_text_display.js`：口 `input_text`、控件 `text`、出口 `text_out`；有上游连线就把上游文本显示并原样透传，
 * 没连则这一格自己是源（getNodeText 退回 widget.value）；数组按换行接、非字符串 `String(?? '')`。不加原版两个隐藏 widget（本地改写的包袱）。
 * ⚠ 两个包浏览器适配给的形状不同（krea2 并进第二袋 / qwen21 第二袋只装边产物），所以这片叶两处都试（见 pick），表里每格不许自己猜。
 */

/** 上游文本口的值：连着才有；复刻片段对象（`{…Replica:true}`）不算文本，交回 widget 那一份 */
function textOf(v: unknown): string | null {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map((x) => textOf(x) ?? '').join('\n')
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    // 复刻族透传的形状：值袋里带 comfyClass/Replica 标记而没有正文 ——
    // 把它 String() 出去就是「面板里躺着一坨 JSON」，那比空白更难解释。
    if (o.krea2Replica === true || o.qwen21Replica === true) return null
    const inner = o.text_out ?? o.text ?? o.TEXT ?? o.STRING
    if (inner !== undefined && inner !== v) return textOf(inner)
    // 复刻片段的正文住在**值袋**里：`{comfyClass:'TE_text_display', values:{text:'…'}}`
    // （2026-10-29 实测：ref2v 的 prompt 口收到的就是它；只认顶层键 ⇒ 交空 ⇒ 引擎拿不到词）。
    const bag = o.values
    if (bag && typeof bag === 'object' && bag !== v) {
      const t = textOf(bag)
      if (t !== null) return t
    }
    const wv = (o.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
    if (wv && typeof wv === 'object' && wv !== v) {
      const t = textOf(wv)
      if (t !== null) return t
    }
  }
  return null
}

/** 任意形状的「文本口值」→ 字符串（不是文本就交空串）。给参数映射用：`String(对象)` 就是 `[object Object]`。 */
export function textValueOf(v: unknown): string {
  const t = textOf(v)
  return t === null ? '' : t
}

/** 端口值与 widget 值在不同装配形状里分别住在第 1、2 位（第 1 位有时是节点对象），所以两处都试 */
function pick(bag1: unknown, bag2: unknown, key: string): unknown {
  for (const bag of [bag2, bag1]) {
    if (!bag || typeof bag !== 'object') continue
    const direct = (bag as Record<string, unknown>)[key]
    if (direct !== undefined) return direct
    const wv = (bag as { data?: { widgetValues?: Record<string, unknown> } }).data?.widgetValues
    if (wv && wv[key] !== undefined) return wv[key]
  }
  return undefined
}

/**
 * 一颗 `TE_text_display` 本轮该交回的出口袋。
 * 判据只有一条：**上游有正文就用上游，没有就用自己的那一格**（与原版 hasUpstreamText 同型）。
 */
export function callTextDisplayExecutor(a: unknown, b: unknown): Record<string, unknown> {
  // 原版三格（TE_MAN/web/js/te_text_display.js 的 OVERRIDE_WIDGET_NAME / EDITED_FROM_WIDGET_NAME）：
  // `use_edited_text` 开着 ⇒ 输出**本地编辑版** `edited_from_text`（"编辑并继续输出"）；
  // 否则：上游有正文用上游，没有就用自己的 `text`（与 hasUpstreamText 同型）。
  const override = pick(a, b, 'use_edited_text')
  const useEdited = override === true || String(override ?? '').toLowerCase() === 'true'
  const edited = textOf(pick(a, b, 'edited_from_text'))
  if (useEdited && edited !== null && edited.trim() !== '') return { text_out: edited }
  const fromUpstream = textOf(pick(a, b, 'input_text'))
  const fromSelf = textOf(pick(a, b, 'text'))
  return { text_out: (fromUpstream !== null && fromUpstream.trim() !== '') ? fromUpstream : (fromSelf ?? '') }
}
