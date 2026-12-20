/**
 * common/comfy-deps-shape.ts — 「一个画布节点在 ComfyUI 侧需要什么」那一格的**形状**只有一份
 * ============================================================================
 * 三张节点族（krea2 / minimax-h3 / qwen21）各带一份 comfy-deps.ts，那是**节点族的知识**，
 * 用户 2026-09-25 定标要随包走；但它们的类型与查表动作此前抄了三遍（逐字段相同）。
 * 本文件只收那一半会漂移的：字段形状 + 按 nodeType 查表。检查器（src/mock/comfy-deps-check.ts）
 * 按这份形状出文案，改字段 = 一处改，三包自动跟上。
 */

/** 模型文件引用：dir = models/ 下的类型目录名；name = 该目录内的相对路径（ComfyUI 的寻址口径） */
export interface ComfyModelRef {
  dir: string
  name: string
}

/** 单个画布节点的依赖声明（classes 为空 = 纯参数/纯前端节点） */
export interface ComfyNodeRequirement {
  /** = family-defs.ts 的画布节点类型 */
  nodeType: string
  /** 中文名（报错文案直接用） */
  title: string
  /** 需要的 ComfyUI class_type 清单（空 = 纯参数/纯前端节点） */
  classes: string[]
  models?: ComfyModelRef[]
  /** 该节点专有补充说明（自检文案兜底用） */
  note?: string
  /** 可选分支：缺件**不阻断出图**，只在依赖报告里点名（启用该分支时才真正需要） */
  optional?: boolean
}

/** 按画布节点类型查那一条声明；查不到回 null（调用方据此说「这张图里有颗我们不认识的节点」） */
export function requirementOfIn(table: readonly ComfyNodeRequirement[], nodeType: string): ComfyNodeRequirement | null {
  return table.find((r) => r.nodeType === nodeType) || null
}
