/**
 * 节点报错的统一显示模型（壳标准，不是 Houdini Node Info 照搬）。
 *
 * 任何节点（普通能力节点 / 缺失节点包 / 未注册类型）报错时，节点页与应用面板都用这一份：
 * - 一个错误类别标题（节点加载失败 / 节点执行失败 / 节点运行失败）
 * - 节点身份（名字 + 类型）
 * - 一段完整报错原文（不截断）
 * - 可选处理建议（目前只有缺节点给安装/启用指引）
 *
 * 视觉契约见 docs/node-error-display.md：整张错误视图只有一枚三角图标；
 * 不再出现 Houdini Node Info 的第二枚小三角、折叠条、统计列、假按钮。
 */
import { createErrorTriangleSvg } from './node-error-mark.ts';
import { missingNodeErrorInfo } from './node-info.ts';
import { nodeErrorText, nodeRuntime, nodeStatus } from './core-execution-status.ts';

export type NodeErrorKind = 'missing' | 'runtime' | 'failed';

export interface NodeErrorData {
  kind: NodeErrorKind;
  /** 面向用户的一级标题，如「节点加载失败」 */
  kindLabel: string;
  /** 节点显示名（缺失节点用真实类型名） */
  nodeTitle: string;
  /** 节点类型 id；与 nodeTitle 相同时不重复显示 */
  nodeType?: string;
  /** 完整错误原文 */
  message: string;
  /** 处理建议（有才显示） */
  hint?: string;
}

const ERROR_TITLE_BY_KIND: Record<NodeErrorKind, string> = {
  missing: '节点加载失败',
  runtime: '节点执行失败',
  failed: '节点运行失败',
};

const NO_DETAIL_MESSAGE = '执行失败，但没有记录到更详细的错误原因。';

export function nodeErrorDataOfNode(
  node: { id?: string; type?: string; data?: Record<string, any> | null } | null | undefined,
  fallbackTitle?: string,
  missingType = false,
): NodeErrorData | null {
  if (!node) return null;
  const id = node.id != null ? String(node.id) : '';
  const rt = id ? nodeRuntime.value.get(id) : undefined;
  const errText = id ? nodeErrorText.value.get(id) : '';
  const status = id ? nodeStatus.value.get(id) : undefined;
  const data = node.data || {};
  const dataReason = typeof data.errorReason === 'string' ? data.errorReason.trim() : '';
  const dataNodeType = typeof data.nodeType === 'string' ? data.nodeType.trim() : '';

  // ⚠ data.nodeType 是正常节点也有的身份字段（createNodeInstance/serializeNodes 都会写），不能当缺失判据
  const isMissing = missingType || node.type === '__unknown__' || !!dataReason || !!data.unknown;
  if (isMissing) {
    const miss = missingNodeErrorInfo(String(node.type || dataNodeType || ''), data);
    return {
      kind: 'missing',
      kindLabel: ERROR_TITLE_BY_KIND.missing,
      nodeTitle: miss.type,
      nodeType: undefined,
      message: miss.reason,
      hint: miss.hint,
    };
  }

  const isError = status === 'error' || rt?.status === 'error' || !!errText;
  if (!isError) return null;
  const full = String(errText || '').trim();
  const nodeTitle = String(data.title || data.label || fallbackTitle || dataNodeType || node.type || '节点');
  const nodeType = node.type && node.type !== '__unknown__'
    ? String(node.type)
    : (dataNodeType || undefined);
  return {
    kind: full ? 'runtime' : 'failed',
    kindLabel: full ? ERROR_TITLE_BY_KIND.runtime : ERROR_TITLE_BY_KIND.failed,
    nodeTitle,
    nodeType: nodeType && nodeType !== nodeTitle ? nodeType : undefined,
    message: full || NO_DETAIL_MESSAGE,
    hint: undefined,
  };
}

/** 原生 DOM 版错误视图（NodeErrorView 挂载 / 测试共用）。整张视图只画一枚三角。 */
export function buildNodeErrorElement(data: NodeErrorData): HTMLElement {
  const root = document.createElement('div');
  root.className = 'an-node-error';
  root.setAttribute('data-node-error', '');
  root.setAttribute('data-kind', data.kind);
  root.setAttribute('role', 'alert');

  const head = document.createElement('div');
  head.className = 'an-node-error__head';
  const icon = document.createElement('span');
  icon.className = 'an-node-error__icon';
  icon.appendChild(createErrorTriangleSvg(28));
  const titles = document.createElement('div');
  titles.className = 'an-node-error__titles';
  const kind = document.createElement('div');
  kind.className = 'an-node-error__kind';
  kind.textContent = data.kindLabel || ERROR_TITLE_BY_KIND[data.kind];
  const node = document.createElement('div');
  node.className = 'an-node-error__node';
  const name = document.createElement('strong');
  name.textContent = data.nodeTitle;
  node.appendChild(name);
  if (data.nodeType && data.nodeType !== data.nodeTitle) {
    const type = document.createElement('span');
    type.className = 'an-node-error__node-type';
    type.textContent = data.nodeType;
    node.appendChild(type);
  }
  titles.append(kind, node);
  head.append(icon, titles);
  root.appendChild(head);

  const body = document.createElement('div');
  body.className = 'an-node-error__body';
  const label = document.createElement('div');
  label.className = 'an-node-error__label';
  label.textContent = '报错信息';
  const msg = document.createElement('div');
  msg.className = 'an-node-error__message';
  msg.textContent = data.message || NO_DETAIL_MESSAGE;
  body.append(label, msg);
  if (data.hint) {
    const hint = document.createElement('div');
    hint.className = 'an-node-error__hint';
    const hintLabel = document.createElement('span');
    hintLabel.className = 'an-node-error__hint-label';
    hintLabel.textContent = '处理建议';
    const hintText = document.createElement('span');
    hintText.className = 'an-node-error__hint-text';
    hintText.textContent = data.hint;
    hint.append(hintLabel, hintText);
    body.appendChild(hint);
  }
  root.appendChild(body);
  return root;
}
