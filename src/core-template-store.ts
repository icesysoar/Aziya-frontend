/**
 * template-store.ts — 自定义模板状态层（，数据本地化 Phase H）
 * ============================================================================
 * 原 CanvasPanel 局部实现（每次现读 localStorage + instantiateTemplate 只查内置）两处收口：
 * 1) 状态响应式化：customTemplates ref，水合/增删即时反映到模板列表 UI；
 * 2) 修复预存 bug「自定义模板存了就套不上」：instantiateAny 合并查找内置 + 自定义。
 * 写口三动作：改 ref → 镜像 localStorage（离线兜底） → 异步 POST/DELETE 上盘（不阻断）。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）
import { ref } from 'vue'
import { builtinTemplates, instantiateTemplate } from './core-builtin-templates.ts'
import { CUSTOM_TPL_LS_KEY, postTemplate, deleteTemplate } from './wf-catalog.ts'
export interface TemplateGraph {
  nodes: any[]
  edges: any[]
}

function readLocalTemplates(): any[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CUSTOM_TPL_LS_KEY)
    const v = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v : []
  } catch { return [] }
}

/** 唯一状态源：水合覆写 / add / remove 都走这里（模块级单例，跨组件共享） */
export const customTemplates = ref<any[]>(readLocalTemplates())

/** 水合入口：盘上为准整表覆写（main.ts 在 hydrateWfCatalog 后调用） */
export function setCustomTemplates(list: any[]): void {
  customTemplates.value = Array.isArray(list) ? list : []
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CUSTOM_TPL_LS_KEY, JSON.stringify(customTemplates.value))
  } catch { /* 隐私模式：内存内生效即可 */ }
}

/** 新增/同 id 覆盖（右键「保存为模板」唯一写口经此；POST 服务端 upsert 幂等） */
export function addCustomTemplate(tpl: any): void {
  if (!tpl || typeof tpl.id !== 'string' || !tpl.id) return
  const i = customTemplates.value.findIndex((t) => t && t.id === tpl.id)
  if (i < 0) customTemplates.value = [...customTemplates.value, tpl]
  else {
    const next = [...customTemplates.value]
    next[i] = tpl
    customTemplates.value = next
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CUSTOM_TPL_LS_KEY, JSON.stringify(customTemplates.value))
  } catch { /* 镜像失败不阻断 */ }
  void postTemplate(tpl)
}

/** 按 id 删除（当前无 UI 入口，DELETE 路由已备；留作模板市场管理接入点） */
export function removeCustomTemplate(id: string): void {
  const before = customTemplates.value.length
  customTemplates.value = customTemplates.value.filter((t) => !(t && t.id === id))
  if (customTemplates.value.length === before) return
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CUSTOM_TPL_LS_KEY, JSON.stringify(customTemplates.value))
  } catch { /* 镜像失败不阻断 */ }
  void deleteTemplate(id)
}

/**
 * 内置 + 自定义合并实例化（深拷贝防污染源定义）。
 * 修复点：原 applyTemplateToCanvas 走 instantiateTemplate（只查 builtinTemplates），
 * id 为 custom-* 的模板永远返回 null = 存了从未可用。
 */
export function instantiateAny(templateId: string): TemplateGraph | null {
  const fromBuiltin = instantiateTemplate(templateId)
  if (fromBuiltin) return fromBuiltin
  const tpl = customTemplates.value.find((t) => t && t.id === templateId)
  if (!tpl) return null
  return {
    nodes: JSON.parse(JSON.stringify(Array.isArray(tpl.nodes) ? tpl.nodes : [])),
    edges: JSON.parse(JSON.stringify(Array.isArray(tpl.edges) ? tpl.edges : [])),
  }
}
