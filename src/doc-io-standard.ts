/**
 * doc-io-standard.ts — 工作流文档 IO 统一标准（保存 / 另存 / 打开 / 导出）
 * 格式版本、应用标识、格式戳与四操作入口只在这里定义；wf-workflow-io 与画布都委托到本模块。
 */

import { importWorkflow } from './wf-workflow-io.ts';

export type DocIoOperationId = 'save' | 'saveAs' | 'open' | 'export';

export interface DocIoOperation {
  id: DocIoOperationId;
  /** 英文操作名（日志/导出元数据用） */
  label: string;
  /** 中文名 */
  name: string;
  /** 文档文件扩展名 */
  extension: string;
  /** 用途说明 */
  purpose: string;
  /** 是否写盘/下载文件 */
  writesFile: boolean;
  /** 文档是否带格式版本（打开=读取并校验版本） */
  versioned: boolean;
}

/** 四类文档操作的统一登记表（单一出处） */
export const DOC_IO_OPERATIONS: readonly DocIoOperation[] = [
  { id: 'save', label: 'Save', name: '保存', extension: '.json', purpose: '保存当前工作流文档（带格式版本）', writesFile: true, versioned: true },
  { id: 'saveAs', label: 'Save As', name: '另存为', extension: '.json', purpose: '另存为指定文件名的 .json 工作流文档', writesFile: true, versioned: true },
  { id: 'open', label: 'Open', name: '打开', extension: '.json', purpose: '读取并校验外部 .json 工作流文档', writesFile: false, versioned: true },
  { id: 'export', label: 'Export', name: '导出', extension: '.json', purpose: '导出当前工作流为 .json 文件', writesFile: true, versioned: true },
];

/** 文档格式版本（与旧工作流 version 字段同值，兼容读取） */
export const DOC_FORMAT_VERSION = 1;
/** 文档应用标识 */
export const DOC_FORMAT_APP = 'openaziya';

export type DocFormatCheckResult =
  | { ok: true; formatVersion: number; app: string; legacy: boolean }
  | { ok: false; error: string };

export type DocFormatParseResult =
  | { ok: true; obj: Record<string, any>; formatVersion: number; app: string; legacy: boolean }
  | { ok: false; error: string };

export interface DocOpenResult {
  ok: boolean;
  nodes?: any[];
  edges?: any[];
  layout?: any[] | null;
  error?: string;
  formatVersion?: number;
  legacy?: boolean;
}

function versionError(actual: unknown): string {
  return `不支持的文档格式版本: ${String(actual)}（当前仅支持版本 ${DOC_FORMAT_VERSION}）`;
}

/** 给导出的 payload 打上 formatVersion 与 app（保留旧字段） */
export function stampDocFormat<T extends Record<string, any>>(payload: T): T & { formatVersion: number; app: string } {
  const base = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : ({} as T);
  return { ...base, formatVersion: DOC_FORMAT_VERSION, app: DOC_FORMAT_APP };
}

/** 校验文档格式版本：无 formatVersion 的旧版按 version 兼容；未知/更高版本明确报错 */
export function checkDocFormatVersion(input: unknown): DocFormatCheckResult {
  let obj: any = input;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); }
    catch (e: any) { return { ok: false, error: `JSON 解析失败: ${e?.message || String(e)}` }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: '不是有效的文档 JSON（需要一个对象）' };
  }
  if (obj.app !== undefined && obj.app !== null && obj.app !== '' && obj.app !== DOC_FORMAT_APP) {
    return { ok: false, error: `不支持的来源: ${String(obj.app)}（仅支持 ${DOC_FORMAT_APP}）` };
  }
  const hasFormatVersion = obj.formatVersion !== undefined && obj.formatVersion !== null;
  if (hasFormatVersion) {
    const v = obj.formatVersion;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > DOC_FORMAT_VERSION) {
      return { ok: false, error: versionError(v) };
    }
    return { ok: true, formatVersion: v, app: DOC_FORMAT_APP, legacy: false };
  }
  // 旧格式：无 formatVersion，仅有 version（老导出为 version:1）；缺失也按当前版本接受
  const legacyRaw = obj.version;
  if (legacyRaw === undefined || legacyRaw === null) {
    return { ok: true, formatVersion: DOC_FORMAT_VERSION, app: DOC_FORMAT_APP, legacy: true };
  }
  const legacyNum = typeof legacyRaw === 'number' ? legacyRaw : Number(legacyRaw);
  if (!Number.isInteger(legacyNum) || legacyNum < 1 || legacyNum > DOC_FORMAT_VERSION) {
    return { ok: false, error: versionError(legacyRaw) };
  }
  return { ok: true, formatVersion: legacyNum, app: DOC_FORMAT_APP, legacy: true };
}

/** 解析 JSON 字符串/对象并校验格式版本 */
export function parseDocFormat(input: unknown): DocFormatParseResult {
  let obj: unknown = input;
  if (typeof input === 'string') {
    try { obj = JSON.parse(input); }
    catch (e: any) { return { ok: false, error: `JSON 解析失败: ${e?.message || String(e)}` }; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, error: '不是有效的文档 JSON（需要一个对象）' };
  }
  const check = checkDocFormatVersion(obj);
  if (!check.ok) return check;
  return { ok: true, obj: obj as Record<string, any>, formatVersion: check.formatVersion, app: check.app, legacy: check.legacy };
}

function serializeDoc(nodes: unknown, edges: unknown, layout: unknown[] | null = null, meta?: Record<string, any> | null): string {
  const payload: Record<string, any> = {
    version: DOC_FORMAT_VERSION,
    ...(meta && typeof meta === 'object' ? meta : {}),
    exportedAt: new Date().toISOString(),
    nodes: JSON.parse(JSON.stringify(nodes || [])),
    edges: JSON.parse(JSON.stringify(edges || [])),
    layout: layout ? JSON.parse(JSON.stringify(layout)) : null,
  };
  return JSON.stringify(stampDocFormat(payload), null, 2);
}

/** 四操作入口之一：保存为带格式版本的文档 JSON 字符串 */
export function docSave(nodes: unknown, edges: unknown, layout: unknown[] | null = null): string {
  return serializeDoc(nodes, edges, layout);
}

/** 四操作入口之二：另存为指定文件名（自动补 .json）并返回文件内容 */
export function docSaveAs(nodes: unknown, edges: unknown, layout: unknown[] | null = null, filename = 'workflow.json'): { filename: string; content: string } {
  const raw = String(filename || 'workflow.json').trim() || 'workflow.json';
  const name = /\.json$/i.test(raw) ? raw : `${raw}.json`;
  return { filename: name, content: serializeDoc(nodes, edges, layout) };
}

/** 四操作入口之三：打开文档（先校验格式版本，再复用 importWorkflow 还原） */
export function docOpen(text: unknown): DocOpenResult {
  const parsed = parseDocFormat(text);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const res = importWorkflow(parsed.obj);
  if (!res || !res.ok) return { ok: false, error: res?.error || '导入失败' };
  return { ok: true, nodes: res.nodes, edges: res.edges, layout: res.layout ?? null, formatVersion: parsed.formatVersion, legacy: parsed.legacy };
}

/** 四操作入口之四：导出为带格式版本的文档 JSON 字符串 */
export function docExport(nodes: unknown, edges: unknown, layout: unknown[] | null = null, meta?: Record<string, any> | null): string {
  return serializeDoc(nodes, edges, layout, meta);
}
