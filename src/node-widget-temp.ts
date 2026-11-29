/* node-widget-temp.ts — 临时控件注册表（第三方版本，2026-11-29 用户令）；用户原话：「目前我们做的属性类型不可能覆盖所有的节点，只能先做一部分；遇到没有；添加到的属性样式，先在节点文件夹内做一个临时存放……这种临时存放的样式相当于；第三方版本（临时注册），仅供暂时使用。等数量够多的时候，我们会进行审核，筛选出；值得加入官方版本的样式，并在下一版更新时把它们叠加上去。」；三层结构（与图标目录同一套家法）：官方控件目录（core-registry.UI_TYPES，11 型） —— 壳维护，包只准选用；临时控件注册表（本文件）                     —— 包经 ctx.registerWidget 登记；带包前缀防撞名，包卸载自动注销；升级通道                                     —— listTempWidgets() 出审核清单；官方筛选后并入 UI_TYPES（下一版叠加）；控件契约（临时件与官方件同一条）：props 收 `modelValue`，emit `update:modelValue`；—— 值走同一份 widgetValues，三面板（浮窗/应用面板/属性栏）的实时同步天然成立；本文件是零依赖叶子（除 vue 类型），core-registry / shell-package-runtime 都能引；无环风险 */
import type { Component } from 'vue'

export interface TempWidgetEntry {
  /** 临时控件词 = `<包id>.<名字>`（强制前缀，跨包永不撞名） */
  word: string
  /** 登记它的包 id */
  pkg: string
  /** 给人读的名字（审核清单用，不参与匹配） */
  title?: string
  /** 控件本体：收 modelValue，发 update:modelValue */
  component: Component
  /** 登记时间（审核清单按时间排序用） */
  at: number
}

const tempWidgets = new Map<string, TempWidgetEntry>()

/* 登记/替换一个临时控件。word 必须以 `<pkg>.` 开头（第三方命名空间）；与官方词表撞词在这里**不会**被拦（官方词表在 ui-types.ts，uiTypeOf 命中就轮不到；临时表）—— 所以临时词用包前缀本身就是隔离；@returns 注销函数（包卸载时由 shell-package-runtime 调） */
export function registerTempWidget(
  word: string,
  pkg: string,
  component: Component,
  meta?: { title?: string },
): () => void {
  const w = String(word || '').trim()
  const p = String(pkg || '').trim()
  if (!w) throw new Error('registerWidget 缺少控件词')
  if (!p) throw new Error('registerWidget 缺少包 id')
  if (!w.startsWith(p + '.')) {
    throw new Error(`临时控件词必须带包前缀：${p}.<名字>（收到 ${w}）`)
  }
  if (!component) throw new Error(`临时控件 ${w} 缺少组件本体`)
  const prev = tempWidgets.get(w)
  const entry: TempWidgetEntry = {
    word: w,
    pkg: p,
    title: meta && meta.title ? String(meta.title) : undefined,
    component,
    at: Date.now(),
  }
  tempWidgets.set(w, entry)
  // 同包重复登记 = 覆盖（热更新友好）；跨包撞词不可能（前缀隔离）
  return prev ? () => { if (tempWidgets.get(w) === entry) tempWidgets.delete(w) }
              : () => { if (tempWidgets.get(w) === entry) tempWidgets.delete(w) }
}

/** 官方词表未命中时查这里；命中则渲染包自带控件（第三方临时版） */
export function lookupTempWidget(word: string): TempWidgetEntry | null {
  return tempWidgets.get(String(word || '').trim()) || null
}

/** 审核清单：官方升级候选（按登记时间倒序）——攒够一批筛一遍，值得的进 UI_TYPES */
export function listTempWidgets(): TempWidgetEntry[] {
  return [...tempWidgets.values()].sort((a, b) => b.at - a.at)
}

/** 包卸载时整包注销 */
export function unregisterTempWidgetsByPkg(pkg: string): number {
  let n = 0
  for (const [w, e] of [...tempWidgets.entries()]) {
    if (e.pkg === String(pkg || '').trim()) { tempWidgets.delete(w); n++ }
  }
  return n
}
