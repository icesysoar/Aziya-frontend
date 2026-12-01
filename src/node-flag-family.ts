/**
 * node-flag-family.ts — Houdini 20 个 `NodeShapeFlags/*.json` 族级旗标表的镜像（2026-12-01 生成）。
 * 每条族保留：`nodetype`、每个槽的 `flag` / `secondaryFlag` / `color` / `secondaryColor` / `bothColor` / `icon`。
 * 颜色是 Houdini 的**语义色名**（`GraphBypassFlag` 一类），不是色值；Aziya 的 CSS token 层负责落地。
 * 当前瓦片仍走全局 SOP 四槽（`node-tile.ts`）；本表是“族分化”的底层数据，供后续按族拆分时消费。
 */

export interface FlagSlot {
  slot: number
  flag: string
  color: string
  icon: string
  secondaryFlag?: string | null
  secondaryColor?: string | null
  bothColor?: string | null
}

export interface FlagFamily {
  nodetype: string
  slots: FlagSlot[]
}

export const FLAG_FAMILIES: Readonly<Record<string, FlagFamily>> = {
  "chop": {
    nodetype: "chop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "o", color: "GraphExportFlag", icon: "NETVIEW_export_flag" },
      { slot: 2, flag: "a", color: "GraphOutputFlag", icon: "NETVIEW_output_flag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag" },
    ]
  },
  "cop": {
    nodetype: "cop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "f", color: "GraphSelectableTemplateFlag", icon: "NETVIEW_selectable_template_flag" },
      { slot: 2, flag: "t", color: "GraphTemplateFlag", icon: "NETVIEW_template_flag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag", secondaryFlag: "o", secondaryColor: "GraphOutputFlag", bothColor: "GraphDisplayAndRenderFlag" },
    ]
  },
  "cop2": {
    nodetype: "cop2",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "t", color: "GraphTemplateFlag", icon: "NETVIEW_template_flag" },
      { slot: 2, flag: "r", color: "GraphOutputFlag", icon: "NETVIEW_output_flag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag" },
    ]
  },
  "dop": {
    nodetype: "dop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "t", color: "GraphHiddenFlag", icon: "NETVIEW_hidden_flag" },
      { slot: 3, flag: "d", color: "GraphOutputFlag", icon: "NETVIEW_output_flag" },
    ]
  },
  "lop": {
    nodetype: "lop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "D", color: "GraphDebugFlag", icon: "NETVIEW_debug_flag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag" },
    ]
  },
  "obj": {
    nodetype: "obj",
    slots: [
      { slot: 0, flag: "S", color: "GraphSelectableFlag", icon: "NETVIEW_selectable_flag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag" },
    ]
  },
  "pop": {
    nodetype: "pop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "t", color: "GraphTemplateFlag", icon: "NETVIEW_template_flag" },
      { slot: 3, flag: "r", color: "GraphOutputFlag", icon: "NETVIEW_output_flag" },
    ]
  },
  "rop": {
    nodetype: "out",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "l", color: "GraphLockFlag", icon: "NETVIEW_lock_flag" },
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_alembic": {
    nodetype: "rop_alembic",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_channel": {
    nodetype: "rop_channel",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_comp": {
    nodetype: "rop_comp",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_dop": {
    nodetype: "rop_dop",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_fbx": {
    nodetype: "rop_fbx",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "rop_geometry": {
    nodetype: "rop_geometry",
    slots: [
      { slot: 3, flag: "r", color: "GraphRenderFlag", icon: "NETVIEW_render_flag" },
    ]
  },
  "sop": {
    nodetype: "sop",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "l", color: "GraphLockFlag", icon: "NETVIEW_lock_flag", secondaryFlag: "K", secondaryColor: "GraphSoftLockFlag", bothColor: "GraphLockFlag" },
      { slot: 2, flag: "t", color: "GraphTemplateFlag", icon: "NETVIEW_template_flag", secondaryFlag: "f", secondaryColor: "GraphSelectableTemplateFlag", bothColor: "GraphSelectableTemplateFlag" },
      { slot: 3, flag: "d", color: "GraphDisplayFlag", icon: "NETVIEW_display_flag", secondaryFlag: "r", secondaryColor: "GraphRenderFlag", bothColor: "GraphDisplayAndRenderFlag" },
    ]
  },
  "top": {
    nodetype: "top",
    slots: [
      { slot: 0, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 1, flag: "l", color: "GraphLockFlag", icon: "NETVIEW_lock_flag" },
      { slot: 3, flag: "d", color: "GraphOutputFlag", icon: "NETVIEW_output_flag" },
    ]
  },
  "top_mapper": {
    nodetype: "top_mapper",
    slots: [
    ]
  },
  "top_scheduler": {
    nodetype: "top_scheduler",
    slots: [
    ]
  },
  "vop": {
    nodetype: "vop",
    slots: [
      { slot: 0, flag: "D", color: "GraphDebugFlag", icon: "NETVIEW_debug_flag" },
      { slot: 3, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
    ]
  },
  "vopmat": {
    nodetype: "vopmat",
    slots: [
      { slot: 0, flag: "D", color: "GraphDebugFlag", icon: "NETVIEW_debug_flag" },
      { slot: 3, flag: "b", color: "GraphBypassFlag", icon: "NETVIEW_bypass_flag" },
      { slot: 4, flag: "E", color: "GraphMaterialFlag", icon: "NETVIEW_material_flag" },
    ]
  },
};

export function flagFamilyOf(family: string): FlagFamily | undefined {
  return FLAG_FAMILIES[family];
}

export function flagFamilyKeys(): string[] {
  return Object.keys(FLAG_FAMILIES);
}
