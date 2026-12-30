// 控件面板引导：把控件声明（dsh-composer / demo-panel）串进控件注册表与外观页面注册表。
// 纯模块：零 IO、零求值期自动执行 —— 只有显式调用 bootstrapControlPanels() 才发生注册。
import { registerControlType, getControlType } from './core-control-registry'
import type { ControlTypeDef } from './core-control-registry'
import { DSH_COMPOSER_CONTROLS } from './dsh-composer-declaration'
import { DEMO_PANEL_CONTROLS } from './demo-panel-declaration'
import { registerAppearancePage } from './core-appearance-registry'

/** 一个控件面板描述符：对应一个声明文件（页面维度）。 */
export interface ControlPanelDescriptor {
  /** 页面 id（登记键，同时用于外观页面注册） */
  pageId: string
  /** 面板展示名 */
  label: string
  /** 该面板贡献的控件类型定义 */
  controls: readonly ControlTypeDef[]
}

/** 引导目标表：pageId -> 声明来源。新增声明文件时在此加一行即可。 */
const PANEL_SOURCES: ReadonlyArray<{ pageId: string; label: string; controls: ControlTypeDef[] }> = [
  { pageId: 'dsh-composer', label: 'DSH Composer 控件', controls: DSH_COMPOSER_CONTROLS },
  { pageId: 'demo-panel', label: 'Demo 面板控件', controls: DEMO_PANEL_CONTROLS },
]

/** 已完成引导的描述符缓存（引导成功后才有值）。 */
let panels: ControlPanelDescriptor[] | null = null

/**
 * 执行引导（幂等）：
 * 1. 把每个声明逐个 registerControlType —— 已登记的 id 跳过，重复调用不产生重复注册/告警；
 * 2. 把每个页面同步登记到外观页面注册表（registerAppearancePage 自身幂等）；
 * 3. 返回并缓存面板描述符列表。
 * 零 IO、纯内存；重复调用返回同一份描述符快照，不重复注册。
 */
export function bootstrapControlPanels(): { panels: ControlPanelDescriptor[] } {
  if (!panels) {
    const built: ControlPanelDescriptor[] = PANEL_SOURCES.map((source) => {
      for (const def of source.controls) {
        // 幂等闸：注册表已有该 id 就不再登记（registerControlType 对重复 id 会覆盖并告警）。
        if (!getControlType(def.id)) {
          registerControlType(def)
        }
      }
      // 外观页面登记：registerAppearancePage 幂等（同 pageId 覆盖 label），直接调用。
      registerAppearancePage(source.pageId, { label: source.label })
      return Object.freeze({
        pageId: source.pageId,
        label: source.label,
        controls: Object.freeze(source.controls.map((def) => ({ ...def }))),
      })
    })
    panels = built
  }
  return { panels: [...panels] }
}

/** 已引导面板的只读快照（未引导时为空数组）。改动返回值不影响内部状态。 */
export function getControlPanels(): ControlPanelDescriptor[] {
  return panels ? [...panels] : []
}