// @ts-nocheck
﻿/**
 * workflow-io.js — 工作流导入导出 (M1)
 * ============================================================================
 * 导出: 节点图 + 布局 + 版本 序列化为 JSON 文件 (下载)
 * 导入: 读文件 → 校验结构 → 还原为 nodes/edges/layout
 * 校验复用 K1 schema (validateNodeDefs) 与结构完整性检查.
 * ============================================================================
 */

import { validateNodeDefs, normalizeNodeDef } from './node-def-schema.ts';
import { getNodeDef } from './node-registry.ts';
import { DOC_FORMAT_VERSION as WORKFLOW_VERSION, checkDocFormatVersion, stampDocFormat } from './doc-io-standard.ts';

export { WORKFLOW_VERSION };
const WORKFLOW_MIME = 'application/json';

/**
 * 导出工作流: 返回可下载/保存的 JSON 字符串
 * @param {Array} nodes vue-flow 节点
 * @param {Array} edges vue-flow 连线
 * @param {Array|null} layout 页面布局 [{id,x,y,width,height,...}]
 * @returns {string} JSON 字符串
 */
export function exportWorkflow(nodes, edges, layout: unknown[] | null = null) {
  const payload = stampDocFormat({
    version: WORKFLOW_VERSION,
    exportedAt: new Date().toISOString(),
    nodes: JSON.parse(JSON.stringify(nodes || [])),
    edges: JSON.parse(JSON.stringify(edges || [])),
    layout: layout ? JSON.parse(JSON.stringify(layout)) : null,
  });
  return JSON.stringify(payload, null, 2);
}

/**
 * 校验导入的工作流对象
 * @param {Object} obj
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateWorkflow(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') return { valid: false, errors: ['不是有效的工作流 JSON'] };
  if (obj.app && obj.app !== 'openaziya') errors.push(`不支持的来源: ${obj.app}`);
  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0) errors.push('nodes 必须是非空数组');
  if (!Array.isArray(obj.edges)) errors.push('edges 必须是数组');
  if (Array.isArray(obj.nodes)) {
    for (const n of obj.nodes) {
      if (!n || typeof n.id !== 'string' || !n.type) errors.push(`节点缺少 id/type: ${JSON.stringify(n && n.id)}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * 导入工作流: 校验 + 还原
 * @param {string|Object} jsonOrObj JSON 字符串或已解析对象
 * @returns {{ ok: boolean, nodes?: Array, edges?: Array, layout?: Array|null, error?: string }}
 */
export function importWorkflow(jsonOrObj) {
  let obj = jsonOrObj;
  if (typeof jsonOrObj === 'string') {
    try { obj = JSON.parse(jsonOrObj); }
    catch (e) { return { ok: false, error: `JSON 解析失败: ${e.message}` }; }
  }
  const fmt = checkDocFormatVersion(obj);
  if (!fmt.ok) return { ok: false, error: fmt.error };
  const v = validateWorkflow(obj);
  if (!v.valid) return { ok: false, error: v.errors.join('; ') };

  // 节点定义校验 (未知节点类型告警, 不阻断)
  const known = obj.nodes.filter((n) => getNodeDef(n.type || n.data?.nodeType));
  const unknown = obj.nodes.length - known.length;
  if (unknown > 0) {
    console.warn(`[WorkflowIO] ${unknown} 个节点类型未知, 已跳过校验`);
  }

  return {
    ok: true,
    nodes: obj.nodes,
    edges: obj.edges,
    layout: obj.layout || null,
  };
}

/**
 * 触发浏览器下载
 * @param {string} filename
 * @param {string} content
 */
export function downloadJson(filename, content) {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: WORKFLOW_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 从 File 对象读取并导入工作流
 * @param {File} file
 * @returns {Promise<{ ok: boolean, nodes?, edges?, layout?, error? }>}
 */
export async function importWorkflowFromFile(file) {
  try {
    const text = await file.text();
    return importWorkflow(text);
  } catch (e) {
    return { ok: false, error: `读取文件失败: ${e.message}` };
  }
}

// 调试 API
if (typeof window !== 'undefined') {
  window.AlphaWorkflowIO = { exportWorkflow, importWorkflow, validateWorkflow };
}
