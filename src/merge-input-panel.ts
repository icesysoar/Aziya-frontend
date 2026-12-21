/**
 * merge-input-panel.ts — 合并节点入线清单在**右侧参数面板**的渲染层（2026-12-21 用户裁定）。
 *
 * 用户指出 Houdini 原版不在节点牌下方画白色接口列表；清单应住在参数面板。
 * 数据仍只从 merge-input-list.ts 来（同一份边序），本文件只负责把条目画成面板行。
 * 与牌身彻底解耦：牌上不再出现 [data-merge-inputs]，面板用 .rsp-merge-inputs。
 */
import { h, type VNode } from 'vue'
import type { MergeInputEntry } from './merge-input-list.ts'

export function renderMergeInputPanel(entries: MergeInputEntry[] | undefined): VNode | null {
  if (!Array.isArray(entries) || !entries.length) return null
  return h('div', {
    class: 'rsp-merge-inputs',
    'data-merge-inputs': String(entries.length),
  }, [
    h('div', { class: 'rsp-section-title rsp-section-title--sub' }, '输入连接'),
    ...entries.map((entry) => h('div', {
      class: 'rsp-merge-input-row',
      'data-order': String(entry.order),
      title: `${entry.order}. ${entry.label}`,
    }, [
      h('span', { class: 'rsp-merge-input-order' }, `${entry.order}.`),
      h('span', { class: 'rsp-merge-input-label' }, entry.label),
    ])),
  ])
}
