// （本文件**不**带 @ts-nocheck）—— 原先这里写的「已摘除」是半句假话：那行 `// @ts-nocheck 已摘除（…）`
// 本身就是 TypeScript 认的有效指令（实测：带尾注的 @ts-nocheck 仍会整文件免检），于是文件一边
// 声称已完成类型化、一边其实没人检查它。把指令真摘掉，并补上唯一缺的那个参数类型。
/**
 * builtin-templates.ts — 蓝图模板市场内置模板库
 *
 * 每个模板: { id, name, description, category, nodes:[vueFlow 节点], edges:[vueFlow 连线] }
 * vueFlow 节点: { id, type, position:{x,y}, data:{ nodeType, widgetValues } }
 * 连线: { id, source, target, sourceHandle, targetHandle }
 *
 * 注意: 模板只需保证结构与端口语义合理, 用户生成到画布后可在 UI 微调端口。
 */

// aziya 空壳裁定: 蓝图模板市场内置模板清零 —— 纯壳不预置任何模板, 市场从零开始。
// 原 openaziya 内置模板 (对话 App / LLM 对话三件套 / 数据流水线 / 自动化流程等) 已移除。

/** 蓝图模板结构（nodes/edges 为 vueFlow 图结构, 见文件头注释） */
export interface BuiltinTemplate {
  id: string
  name: string
  description: string
  category: string
  /** 示例模板标记（市场分组展示用） */
  isExample?: boolean
  nodes: Array<{
    id: string
    type: string
    position: { x: number; y: number }
    data: { nodeType: string; widgetValues: Record<string, unknown> }
  }>
  edges: Array<{ id: string; source: string; target: string; sourceHandle: string; targetHandle: string }>
}

export const builtinTemplates: BuiltinTemplate[] = [
  /* 模板结构: { id, name, description, category, nodes:[vueFlow 节点], edges:[连线] } */
];

/**
 * 深拷贝模板为可编辑图 (避免修改内置模板源)
 * @param {string} templateId
 * @returns {{ nodes: any[], edges: any[] } | null}
 */
export function instantiateTemplate(templateId: string) {
  const tpl = builtinTemplates.find((t) => t.id === templateId);
  if (!tpl) return null;
  return {
    nodes: JSON.parse(JSON.stringify(tpl.nodes)),
    edges: JSON.parse(JSON.stringify(tpl.edges)),
  };
}
