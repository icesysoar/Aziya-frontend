/**
 * 节点报错的统一显示模型（壳标准，不是 Houdini Node Info 照搬）。
 *
 * 任何节点（普通能力节点 / 缺失节点包 / 未注册类型）报错时，节点页、应用面板、右侧属性栏都用这一份：
 * - 错误类别标题（节点加载失败 / 节点执行失败 / 节点运行失败）
 * - 具体定位：报错位置（节点注册表 / 节点执行）、节点标识、节点类型、所属节点包
 * - 一段完整报错原文（含具体类型名/岗位记录，不截断）
 * - 处理建议（缺节点给出对应节点包名的修复指引）
 *
 * 视觉契约见 docs/node-error-display.md：整张错误视图只有一枚三角图标；
 * 不再出现 Houdini Node Info 的第二枚小三角、折叠条、统计列、假按钮。
 */
import { createErrorTriangleSvg } from './node-error-mark.ts';
import { nodeErrorText, nodeRuntime, nodeStatus } from './core-execution-status.ts';
import { copyShellErrorReport, shellErrorMetaRows, shellErrorReportText, type ShellErrorDetail } from './shell-error-report.ts';

export type NodeErrorKind = 'missing' | 'runtime' | 'failed';

export interface NodeErrorData {
  kind: NodeErrorKind;
  /** 面向用户的一级标题，如「节点加载失败」 */
  kindLabel: string;
  /** 节点显示名（缺失节点用真实类型名） */
  nodeTitle: string;
  /** 节点类型 id；与 nodeTitle 相同时不重复显示在标题行 */
  nodeType?: string;
  /** 具体报错位置，如「节点注册表（按类型找不到节点定义）」「节点执行（执行器返回错误）」 */
  origin?: string;
  /** 节点实例 id（开发者/日志定位用） */
  nodeId?: string;
  /** 所属节点包名（从类型前缀推导） */
  packageName?: string;
  /** 完整错误原文 */
  message: string;
  /** 处理建议（主要给缺节点类） */
  hint?: string;
}

const ERROR_TITLE_BY_KIND: Record<NodeErrorKind, string> = {
  missing: '节点加载失败',
  runtime: '节点执行失败',
  failed: '节点运行失败',
};

const NO_DETAIL_MESSAGE = '节点执行失败，但没有记录到更详细的错误原因。';

function packageOfType(type: string): string {
  const t = String(type || '').trim();
  const slash = t.indexOf('/');
  return slash > 0 ? t.slice(0, slash) : '';
}

/** 最近一次外置节点包扫描里与该包/类型相关的具体失败记录（有就带进报错视图）。 */
function scanDetailFor(packageName: string, type: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const last = (window as unknown as {
      __aziyaLastRescan?: {
        blocked?: Array<{ slug?: string; errors?: string[] }>;
        failed?: Array<{ slug?: string; error?: string }>;
      };
    }).__aziyaLastRescan;
    if (!last) return '';
    const hitFailed = (last.failed || []).find((f) => packageName && String(f.slug || '') === packageName);
    if (hitFailed) return `节点包「${packageName}」加载失败：${String(hitFailed.error || '未返回错误详情')}`;
    const hitBlocked = (last.blocked || []).find((b) => packageName && String(b.slug || '') === packageName);
    if (hitBlocked) {
      const errs = Array.isArray(hitBlocked.errors) ? hitBlocked.errors.slice(0, 3).map(String).join('；') : '';
      return `节点包「${packageName}」未通过契约检查：${errs || '见节点包面板'}`;
    }
    const body = `${JSON.stringify(last.failed || [])} ${JSON.stringify(last.blocked || [])}`;
    if (type && body.includes(type)) return `节点包扫描记录里提到类型「${type}」，但该类型未注册成功。`;
    return '';
  } catch {
    return '';
  }
}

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
  const rawType = String(node.type || dataNodeType || '').trim();

  // ⚠ data.nodeType 是正常节点也有的身份字段（createNodeInstance/serializeNodes 都会写），不能当缺失判据
  const isMissing = missingType || node.type === '__unknown__' || !!dataReason || !!data.unknown;
  if (isMissing) {
    const type = rawType || '未知类型';
    const pkg = packageOfType(type);
    const scan = scanDetailFor(pkg, type);
    const reason = dataReason
      ? (dataReason.includes(type) ? dataReason : `${dataReason}（找不到节点类型「${type}」的定义）`)
      : `找不到这个节点的定义：节点类型「${type}」没有在当前已加载的节点包中注册。`;
    const message = scan ? `${reason}\n节点包扫描记录：${scan}` : reason;
    const hint = pkg
      ? `请确认节点包「${pkg}」已安装并在「节点包」面板中启用；修好后重载工作流即可恢复。`
      : '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。';
    return {
      kind: 'missing',
      kindLabel: ERROR_TITLE_BY_KIND.missing,
      nodeTitle: type,
      nodeType: undefined,
      origin: dataReason
        ? '节点包加载（包声明了该类型但注册失败）'
        : '节点注册表（按类型找不到节点定义）',
      nodeId: id || undefined,
      packageName: pkg || undefined,
      message,
      hint,
    };
  }

  const isError = status === 'error' || rt?.status === 'error' || !!errText;
  if (!isError) return null;
  const full = String(errText || '').trim();
  const nodeTitle = String(data.title || data.label || fallbackTitle || dataNodeType || node.type || '节点');
  const nodeType = rawType && rawType !== '__unknown__' ? rawType : undefined;
  const pkg = packageOfType(nodeType || '');
  return {
    kind: full ? 'runtime' : 'failed',
    kindLabel: full ? ERROR_TITLE_BY_KIND.runtime : ERROR_TITLE_BY_KIND.failed,
    nodeTitle,
    nodeType: nodeType && nodeType !== nodeTitle ? nodeType : undefined,
    origin: full ? '节点执行（执行器返回错误）' : '节点执行（执行器返回错误，但未记录错误文本）',
    nodeId: id || undefined,
    packageName: pkg || undefined,
    message: full || `${NO_DETAIL_MESSAGE}${id ? `（节点标识：${id}）` : ''}`,
    hint: undefined,
  };
}

/** 节点报错 → 两级报错共用的诊断模型（与全局报错走同一份报告格式）。 */
export function shellErrorDetailOfNode(data: NodeErrorData): ShellErrorDetail {
  return {
    category: data.kindLabel || ERROR_TITLE_BY_KIND[data.kind],
    origin: data.origin || '节点报错（未记录具体位置）',
    target: data.nodeTitle,
    message: data.message || NO_DETAIL_MESSAGE,
    hint: data.hint,
    meta: [
      ['节点标识', data.nodeId],
      ['节点类型', data.nodeType || (data.kind === 'missing' ? data.nodeTitle : undefined)],
      ['所属节点包', data.packageName],
    ],
  };
}

/** 原生 DOM 版错误视图（NodeErrorView 挂载 / 测试共用）。整张视图只画一枚三角 + 一枚「复制给 Agent」。 */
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

  // 定位信息（具体哪里报错、哪里找不到）：每格只显示有值的项
  const metaRows: Array<[string, string | undefined]> = [
    ['报错位置', data.origin],
    ['节点标识', data.nodeId],
    ['节点类型', data.nodeType || (data.kind === 'missing' ? data.nodeTitle : undefined)],
    ['所属节点包', data.packageName],
  ];
  const present = metaRows.filter(([, v]) => !!v && String(v).trim());
  if (present.length) {
    const meta = document.createElement('div');
    meta.className = 'an-node-error__meta';
    for (const [k, v] of present) {
      const row = document.createElement('div');
      row.className = 'an-node-error__meta-row';
      const key = document.createElement('span');
      key.className = 'an-node-error__meta-key';
      key.textContent = k;
      const val = document.createElement('span');
      val.className = 'an-node-error__meta-val';
      val.textContent = String(v);
      row.append(key, val);
      meta.appendChild(row);
    }
    body.appendChild(meta);
  }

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

  // 一键复制给 Agent：整段诊断含报错类别、位置、对象、具体信息原文，开发者可直接贴给 Agent
  const actions = document.createElement('div');
  actions.className = 'an-node-error__actions';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'an-node-error__copy';
  copy.textContent = '复制给 Agent';
  copy.title = '复制完整报错诊断（含报错位置与具体信息）给 Agent';
  copy.setAttribute('data-copy-error', '');
  let timer: ReturnType<typeof setTimeout> | undefined;
  copy.addEventListener('click', () => {
    const report = shellErrorReportText(shellErrorDetailOfNode(data));
    void copyShellErrorReport(report).then((ok) => {
      copy.textContent = ok ? '已复制' : '复制失败，请手动选中报错信息';
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { copy.textContent = '复制给 Agent'; }, 1800);
    });
  });
  actions.appendChild(copy);
  root.appendChild(actions);
  return root;
}
