/**
 * Node Info — Houdini 原版「节点信息窗」的单例浮窗，是错误/警告/消息文本的唯一阅读口。
 *
 * 依据（本机 Houdini 21.0.440 + 用户 2026-12-24 实拍）：
 * - `houdini/help/network.zip!info.txt`：按住 MMB 在节点上临时显示（松手关）；Ctrl+MMB 固定，失焦关闭。
 * - `config/NodeInfoTemplates/error.mako`：Error / Warning / Message 三组；`NodeInfoTemplates/base.css` 定文字色。
 * - 用户实拍 Houdini 21 节点信息窗：深色面板；头部节点名 + 副题；折叠区
 *   `▾ ⚠ 1 Error`，展开后每行「红色三角感叹号 + 多行错误文本」；下方两列统计
 *   Last Cook Time / Total Cooks；面板靠节点右侧弹出、不盖住节点名。
 *
 * 本仓用原生 DOM 做单例弹层（挂 body、带 `.node-editor-shell` 包裹层吃主题 token）；
 * 颜色/字号走 `node-alpha-node-layout-fix.css` 的 `--an-nodeinfo-*` 令牌。
 */
import { createErrorTriangleSvg } from './node-error-mark.ts';
import { nodeErrorText, nodeRuntime, nodeStatus } from './core-execution-status.ts';
import { blueprintInternalNameOf, readBlueprintHdaMeta } from './blueprint-hda.ts';
import { blueprintBadgeOf } from './blueprint-lock-state.ts';
import { findBlueprintDef, isBlueprintRef } from './node-blueprint-ref.ts';
import { blueprintSourceLabel } from './blueprint-discovery.ts';
import { opdefEmbeddedFilesOf, resolveOpdefAssetResources, type OpdefRefResult } from './blueprint-opdef-ref.ts';

export type NodeInfoSeverity = 'error' | 'warning' | 'message';

export interface NodeInfoRow {
  severity: NodeInfoSeverity;
  message: string;
}

export interface NodeInfoStat {
  label: string;
  value: string;
}

export interface NodeInfoDefinitionSource {
  /** 定义身份 `归属::名字[::版本]`（蓝图壳取定义元数据；普通节点为明确默认值） */
  identity: string;
  /** 来源库（用户库 / 工作流带入；普通节点为明确默认值） */
  library: string;
  /** 锁态（唯一判据 blueprintBadgeOf；普通节点为明确默认值） */
  lockState: string;
  /** 锁态悬停说明（蓝图壳才有） */
  lockTitle?: string;
  /** true = 命中真实蓝图定义；false = 普通节点默认值 / 蓝图库里查不到定义 */
  resolved: boolean;
}

/** 普通节点（无 HDA 定义来源）的显式默认值：不空白、不冒充蓝图。 */
export const DEFAULT_DEFINITION_SOURCE: NodeInfoDefinitionSource = {
  identity: '普通节点（无 HDA 定义）',
  library: '无（非蓝图定义）',
  lockState: '不适用（非蓝图节点）',
  resolved: false,
};

export interface NodeInfoData {
  /** 节点显示名（Houdini Node Info 标题行） */
  title: string;
  /** 节点类型 id（副标题） */
  type?: string;
  /** 节点所在网络路径（NodeHeader.qml 的 parentItem，如 `/obj/geo1/`） */
  path?: string;
  rows: NodeInfoRow[];
  /** 两列统计（Last Cook Time / Total Cooks 等；有读数才给） */
  stats?: NodeInfoStat[];
  /** 真实节点注释（没有就不画注释区，不放「Click to edit...」这类摆设） */
  comment?: string;
  /** 「定义来源」分区：归属::名字::版本 / 来源库 / 锁态（蓝图壳取定义真实元数据） */
  definitionSource?: NodeInfoDefinitionSource;
  /** R3 / G7：蓝图定义里 opdef: 内嵌资源（图标/脚本/帮助/未引用文件）的解析结果；缺失/成环给可读提示 */
  resources?: NodeInfoResource[];
}

/** 信息窗里一条内嵌资源的展示态（runs 在打开信息窗时现算，不缓存）。 */
export interface NodeInfoResource {
  kind: 'icon' | 'script' | 'help' | 'source' | 'file';
  label: string;
  ok: boolean;
  status: string;
  content: string;
  notice: string;
}

/** nodeInfoDataOfNode 的调用上下文（旧位置参数收进一格）。 */
export interface NodeInfoContext {
  /** 无 data.label 时的标题兜底（旧第 2 参数） */
  fallbackTitle?: string;
  /** 调用方已知节点定义缺失（旧第 3 参数） */
  missingType?: boolean;
}

type NodeInfoNodeLike = {
  id?: string;
  type?: string;
  data?: Record<string, any> | null;
};

export interface MissingNodeErrorInfo {
  /** 错误徽标语义（Houdini: Error Badge；不进节点画面） */
  title: string;
  /** 真实节点类型名（节点上只显示它） */
  type: string;
  reason: string;
  hint: string;
}

/** 缺节点原因/恢复提示的唯一文案出处（节点瓦片三角 title、日志、应用面板 Node Info 共用）。 */
export function missingNodeErrorInfo(
  nodeType: string,
  data?: Record<string, unknown> | null,
): MissingNodeErrorInfo {
  const raw = data?.nodeType;
  const type = String(raw && raw !== '__unknown__' ? raw : (nodeType || raw || '未知类型'));
  const dataReason = typeof data?.errorReason === 'string' ? data.errorReason.trim() : '';
  return {
    title: 'Error Badge',
    type,
    reason: dataReason || '找不到这个节点的定义：对应的节点包可能没安装、没启用，或加载失败。',
    hint: '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。',
  };
}

/** 节点此刻是否处于错误态（共享运行态 + 缺失/错误数据）；节点模式与应用模式共用这一份判据。 */
export function nodeHasErrorState(node: {
  id?: string;
  type?: string;
  data?: Record<string, any> | null;
} | null | undefined, missingType = false): boolean {
  if (!node) return false;
  const id = node.id != null ? String(node.id) : '';
  const rt = id ? nodeRuntime.value.get(id) : undefined;
  const errText = id ? nodeErrorText.value.get(id) : '';
  const status = id ? nodeStatus.value.get(id) : undefined;
  const data = node.data || {};
  const dataReason = typeof data.errorReason === 'string' ? data.errorReason.trim() : '';
  return missingType || status === 'error' || rt?.status === 'error' || !!errText
    || !!dataReason || node.type === '__unknown__' || !!data.unknown;
}

/**
 * 「定义来源」分区取值：蓝图壳（带 data.blueprintId 的引用）按 defs 里的定义元数据取真值；
 * 普通节点 / 蓝图库查不到定义时给明确默认值，绝不编造归属、来源库或锁态。
 * 每次调用都现场读 node.data 与 defs —— 改名、锁/解锁、标未保存后再调一次即得新值。
 */
export function definitionSourceOfNode(
  node: NodeInfoNodeLike | null | undefined,
  defs?: Record<string, unknown> | null,
): NodeInfoDefinitionSource {
  const data = (node?.data && typeof node.data === 'object' && !Array.isArray(node.data))
    ? node.data as Record<string, any>
    : {};
  if (!isBlueprintRef(node)) return { ...DEFAULT_DEFINITION_SOURCE };
  const badge = blueprintBadgeOf(data);
  const bpId = typeof data.blueprintId === 'string' ? data.blueprintId.trim() : '';
  const def = findBlueprintDef(defs, bpId);
  if (!def) {
    return {
      identity: bpId ? `未找到定义（${bpId}）` : '未找到定义（缺少 blueprintId）',
      library: '未找到（蓝图库无此定义）',
      lockState: badge.aria,
      lockTitle: badge.title,
      resolved: false,
    };
  }
  const meta = readBlueprintHdaMeta(def);
  const stem = String(def.name || def.display_name || def.id || bpId).trim();
  return {
    identity: blueprintInternalNameOf(meta, stem) || `未命名定义（${bpId}）`,
    library: blueprintSourceLabel(meta.source),
    lockState: badge.aria,
    lockTitle: badge.title,
    resolved: true,
  };
}

/** opdef: 内嵌资源在信息窗的只读消费：图标/脚本/帮助/来源说明走资源槽解析，未引用的内嵌文件按 file 列出。 */
function opdefResourcesOfNode(
  node: NodeInfoNodeLike | null | undefined,
  defs?: Record<string, unknown> | null,
): NodeInfoResource[] | undefined {
  if (!isBlueprintRef(node)) return undefined;
  const data = (node?.data && typeof node.data === 'object' && !Array.isArray(node.data))
    ? node.data as Record<string, any>
    : {};
  const bpId = typeof data.blueprintId === 'string' ? data.blueprintId.trim() : '';
  const def = findBlueprintDef(defs, bpId);
  if (!def) return undefined;
  const res = resolveOpdefAssetResources(def, defs || null, bpId);
  const slots: Array<[NodeInfoResource['kind'], string, OpdefRefResult | null]> = [
    ['icon', '图标', res.icon],
    ['script', '脚本', res.script],
    ['help', '帮助', res.help],
    ['source', '来源说明', res.source],
  ];
  const out: NodeInfoResource[] = [];
  const referenced = new Set<string>();
  for (const [kind, label, r] of slots) {
    if (!r) continue;
    referenced.add(r.file.replace(/^\.\//, ''));
    out.push({
      kind, label, ok: r.ok, status: r.status,
      content: r.ok ? r.content : '',
      notice: r.ok ? '' : (r.error || r.display || '资源不可用'),
    });
  }
  for (const f of opdefEmbeddedFilesOf(def)) {
    if (referenced.has(f.name)) continue;
    out.push({ kind: 'file', label: '内嵌文件 ' + f.name, ok: true, status: 'ok', content: f.content, notice: '' });
  }
  return out.length ? out : undefined;
}

/** 从共享运行态 + 节点自身数据 + 蓝图库推导 Node Info 内容；节点模式与应用模式共用这一份判据。 */
export function nodeInfoDataOfNode(
  node: NodeInfoNodeLike | null | undefined,
  defs?: Record<string, unknown> | null,
  ctx?: NodeInfoContext,
): NodeInfoData | null {
  if (!node) return null;
  const fallbackTitle = ctx?.fallbackTitle;
  const missingType = ctx?.missingType === true;
  const id = node.id != null ? String(node.id) : '';
  const rt = id ? nodeRuntime.value.get(id) : undefined;
  const errText = id ? nodeErrorText.value.get(id) : '';
  const status = id ? nodeStatus.value.get(id) : undefined;
  const data = node.data || {};
  const dataReason = typeof data.errorReason === 'string' ? data.errorReason.trim() : '';
  const dataNodeType = typeof data.nodeType === 'string' ? data.nodeType.trim() : '';
  // ⚠ data.nodeType 是正常节点也有的身份字段（createNodeInstance/serializeNodes 都会写），不能当缺失判据
  const isMissing = missingType || node.type === '__unknown__' || !!dataReason || !!data.unknown;
  const isErr = status === 'error' || rt?.status === 'error' || !!errText || !!dataReason || isMissing;
  const miss = isErr && isMissing ? missingNodeErrorInfo(String(node.type || dataNodeType || ''), data) : null;
  const rows: NodeInfoRow[] = [];
  if (isErr) {
    const message = miss
      ? `${miss.reason} ${miss.hint}`
      : String(errText || dataReason || badgeFallback(status, rt?.status));
    rows.push({ severity: 'error', message });
  }
  const stats: NodeInfoStat[] = [];
  if (rt && typeof rt.duration === 'number' && Number.isFinite(rt.duration)) {
    stats.push({ label: 'Last Cook Time', value: `${Math.round(rt.duration * 100) / 100}ms` });
  }
  if (rt && typeof rt.cookCount === 'number') stats.push({ label: 'Total Cooks', value: String(rt.cookCount) });
  const title = miss ? miss.type : String(data.label || fallbackTitle || dataNodeType || node.type || '节点');
  return {
    title,
    type: dataNodeType || (node.type && node.type !== '__unknown__' ? node.type : undefined),
    path: typeof data.path === 'string' ? data.path : '/',
    rows,
    stats: stats.length ? stats : undefined,
    comment: typeof data.comment === 'string' && data.comment.trim() ? String(data.comment) : undefined,
    definitionSource: definitionSourceOfNode(node, defs),
    resources: opdefResourcesOfNode(node, defs),
  };
}

function badgeFallback(...statuses: Array<string | undefined>): string {
  return statuses.includes('error') ? '执行失败（没有更详细的原因）' : '节点报错';
}

const SEVERITY_LABEL: Record<NodeInfoSeverity, string> = { error: 'Error', warning: 'Warning', message: 'Message' };
const SEVERITY_ORDER: NodeInfoSeverity[] = ['error', 'warning', 'message'];

function sectionLabel(severity: NodeInfoSeverity, count: number): string {
  const base = SEVERITY_LABEL[severity];
  return `${count} ${count === 1 ? base : `${base}s`}`;
}

/** 构建 Node Info 内容（Houdini 实拍结构）；纯 DOM，文本走 textContent 不拼 HTML。 */
export function buildNodeInfoElement(data: NodeInfoData): HTMLElement {
  const root = document.createElement('div');
  root.className = 'an-node-info';
  root.setAttribute('data-node-info', '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', `${data.title} Node Info`);

  // 头部（NodeHeader.qml）：44px 大图标 + 路径/节点名/类型。
  // 不放关不掉的关闭×、不装没有动作的三圆钮 / User Data / 假注释输入框 —— 应用面板里只留真正能用的内容。
  const head = document.createElement('div');
  head.className = 'an-node-info__head';
  const icon = document.createElement('div');
  icon.className = 'an-node-info__icon';
  icon.appendChild(createErrorTriangleSvg(40));
  const titles = document.createElement('div');
  titles.className = 'an-node-info__titles';
  if (data.path) {
    const p = document.createElement('div');
    p.className = 'an-node-info__path';
    p.textContent = data.path;
    titles.appendChild(p);
  }
  const title = document.createElement('div');
  title.className = 'an-node-info__title';
  title.textContent = data.title;
  titles.appendChild(title);
  if (data.type) {
    const type = document.createElement('div');
    type.className = 'an-node-info__type';
    type.textContent = data.type;
    titles.appendChild(type);
  }
  head.append(icon, titles);
  root.appendChild(head);

  // 定义来源（G2）：归属::名字::版本 / 来源库 / 锁态。没有来源数据的普通节点显示显式默认值，不留空白。
  const source = data.definitionSource || DEFAULT_DEFINITION_SOURCE;
  const sourceBox = document.createElement('div');
  sourceBox.className = 'an-node-info__source';
  sourceBox.setAttribute('data-definition-source', source.resolved ? 'resolved' : 'default');
  // 样式文件不在本票可改范围：这里用既有 --an-nodeinfo-* 令牌内联，和备注区同一张底
  sourceBox.style.cssText = 'margin:0 8px 8px;padding:8px 10px;background:var(--an-nodeinfo-bar);'
    + 'border-radius:var(--an-radius-sm);font-size:var(--an-text-xs);color:var(--an-nodeinfo-key);';
  const sourceTitle = document.createElement('div');
  sourceTitle.className = 'an-node-info__source-title';
  sourceTitle.style.color = 'var(--an-nodeinfo-value)';
  sourceTitle.textContent = '定义来源';
  sourceBox.appendChild(sourceTitle);
  const sourceRows: Array<{ field: string; label: string; value: string; title?: string }> = [
    { field: 'identity', label: '归属::名字::版本', value: source.identity },
    { field: 'library', label: '来源库', value: source.library },
    { field: 'lock', label: '锁态', value: source.lockState, title: source.lockTitle },
  ];
  for (const row of sourceRows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'an-node-info__source-row';
    rowEl.setAttribute('data-field', row.field);
    rowEl.style.cssText = 'display:flex;gap:8px;margin-top:2px;';
    const label = document.createElement('span');
    label.className = 'an-node-info__source-label';
    label.style.cssText = 'flex:0 0 112px;color:var(--an-nodeinfo-key);';
    label.textContent = row.label;
    const value = document.createElement('span');
    value.className = 'an-node-info__source-value';
    value.style.cssText = 'flex:1 1 auto;color:var(--an-nodeinfo-value);word-break:break-word;';
    value.textContent = row.value;
    if (row.title) value.title = row.title;
    rowEl.append(label, value);
    sourceBox.appendChild(rowEl);
  }
  root.appendChild(sourceBox);

  // R3 / G7：定义里 opdef: 内嵌资源（图标/脚本/帮助/来源说明/文件）在信息窗里真实消费：
  // 解析成功显示内容，缺失/成环显示可读提示（不是留白）；非蓝图/无资源时整段不画。
  if (data.resources && data.resources.length) {
    const resBox = document.createElement('div');
    resBox.className = 'an-node-info__resources';
    resBox.setAttribute('data-definition-resources', '');
    resBox.style.cssText = 'margin:0 8px 8px;padding:8px 10px;background:var(--an-nodeinfo-bar);'
      + 'border-radius:var(--an-radius-sm);font-size:var(--an-text-xs);';
    const resTitle = document.createElement('div');
    resTitle.className = 'an-node-info__resources-title';
    resTitle.style.color = 'var(--an-nodeinfo-value)';
    resTitle.textContent = '内嵌资源';
    resBox.appendChild(resTitle);
    for (const r of data.resources) {
      const row = document.createElement('div');
      row.className = 'an-node-info__resource-row';
      row.setAttribute('data-opdef-kind', r.kind);
      row.setAttribute('data-opdef-status', r.status);
      row.style.cssText = 'display:flex;gap:8px;margin-top:4px;align-items:flex-start;';
      const label = document.createElement('span');
      label.className = 'an-node-info__resource-label';
      label.style.cssText = 'flex:0 0 72px;color:var(--an-nodeinfo-key);';
      label.textContent = r.label;
      const value = document.createElement('span');
      value.className = 'an-node-info__resource-value';
      value.style.cssText = 'flex:1 1 auto;white-space:pre-wrap;word-break:break-word;'
        + 'max-height:120px;overflow:auto;color:' + (r.ok ? 'var(--an-nodeinfo-value)' : 'var(--an-error, var(--an-danger))') + ';';
      value.textContent = r.ok ? r.content : r.notice;
      row.append(label, value);
      resBox.appendChild(row);
    }
    root.appendChild(resBox);
  }

  // 分组（顺序固定 Error → Warning → Message）；每组可折叠，默认展开
  for (const severity of SEVERITY_ORDER) {
    const rows = data.rows.filter((r) => r.severity === severity);
    if (!rows.length) continue;
    const section = document.createElement('div');
    section.className = 'an-node-info__section';
    section.setAttribute('data-severity', severity);

    const headBtn = document.createElement('button');
    headBtn.type = 'button';
    headBtn.className = 'an-node-info__section-head an-node-info__bar';
    headBtn.setAttribute('aria-expanded', 'true');
    const caret = document.createElement('span');
    caret.className = 'an-node-info__caret';
    caret.textContent = '▾';
    headBtn.appendChild(caret);
    if (severity !== 'message') {
      const tri = document.createElement('span');
      tri.className = 'an-node-info__tri';
      tri.appendChild(createErrorTriangleSvg(14));
      headBtn.appendChild(tri);
    }
    const label = document.createElement('span');
    label.className = 'an-node-info__section-label';
    label.textContent = sectionLabel(severity, rows.length);
    headBtn.appendChild(label);

    const body = document.createElement('div');
    body.className = 'an-node-info__section-body';
    for (const row of rows) {
      const rowEl = document.createElement('div');
      rowEl.className = 'an-node-info__row';
      rowEl.setAttribute('data-severity', severity);
      if (severity !== 'message') {
        const icon = document.createElement('span');
        icon.className = 'an-node-info__row-icon';
        icon.appendChild(createErrorTriangleSvg(14));
        rowEl.appendChild(icon);
      }
      const msg = document.createElement('span');
      msg.className = 'an-node-info__msg';
      msg.textContent = row.message;
      rowEl.appendChild(msg);
      body.appendChild(rowEl);
    }
    headBtn.addEventListener('click', () => {
      const expanded = headBtn.getAttribute('aria-expanded') !== 'false';
      headBtn.setAttribute('aria-expanded', String(!expanded));
      caret.textContent = expanded ? '▸' : '▾';
      body.hidden = expanded;
    });
    section.append(headBtn, body);
    root.appendChild(section);
  }

  // 统计两列（用户实拍：Last Cook Time / Total Cooks）
  if (data.stats && data.stats.length) {
    const stats = document.createElement('div');
    stats.className = 'an-node-info__stats';
    for (const st of data.stats) {
      const item = document.createElement('div');
      item.className = 'an-node-info__stat';
      const label = document.createElement('div');
      label.className = 'an-node-info__stat-label';
      label.textContent = st.label;
      const value = document.createElement('div');
      value.className = 'an-node-info__stat-value';
      value.textContent = st.value;
      item.append(label, value);
      stats.appendChild(item);
    }
    root.appendChild(stats);
  }

  // Node Comment 区：只有真有注释才显示（只读真实内容，不放假的编辑入口）
  if (data.comment) {
    const comment = document.createElement('div');
    comment.className = 'an-node-info__comment';
    const commentTitle = document.createElement('div');
    commentTitle.className = 'an-node-info__comment-title';
    const dot = document.createElement('span');
    dot.className = 'an-node-info__comment-dot';
    commentTitle.append(dot, document.createTextNode('Node Comment'));
    const body = document.createElement('div');
    body.className = 'an-node-info__comment-body';
    body.style.marginTop = '6px';
    body.textContent = data.comment;
    comment.append(commentTitle, body);
    root.appendChild(comment);
  }

  return root;
}

export function positionNodeInfo(el: HTMLElement, anchor: Element): void {
  const a = anchor.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const gap = 12;
  // 节点名/徽标住在牌外（absolute），anchor 是瓦片时只取瓦片矩形会把浮窗盖在名字上 ⇒
  // 包围盒取 max(瓦片, 牌外名字, 徽标行) 的右缘/底缘，先摆右侧，放不下摆下方，再不行摆上方。
  let right = a.right;
  let bottom = a.bottom;
  for (const sel of ['.alpha-node__tile-name', '.alpha-node__tile-badges']) {
    const part = anchor.querySelector ? anchor.querySelector(sel) : null;
    const pr = part ? part.getBoundingClientRect() : null;
    if (pr && pr.width > 0) {
      right = Math.max(right, pr.right);
      bottom = Math.max(bottom, pr.bottom);
    }
  }
  let left = right + gap;
  let top = a.top;
  if (left + r.width > window.innerWidth - 8) {
    left = a.left;
    top = bottom + gap;
    if (top + r.height > window.innerHeight - 8) top = Math.max(8, a.top - r.height - gap);
  }
  left = Math.max(8, left);
  top = Math.max(8, top);
  if (left + r.width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - r.width - 8);
  if (top + r.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - r.height - 8);
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

let infoShell: HTMLElement | null = null;
let infoAnchor: Element | null = null;
let infoCleanup: (() => void) | null = null;

export function isNodeInfoOpen(): boolean {
  return !!infoShell;
}

/** 当前 Node Info 的内容节点（测试/定位用） */
export function nodeInfoElement(): HTMLElement | null {
  return infoShell ? infoShell.querySelector('.an-node-info') : null;
}

export function closeNodeInfo(): void {
  if (infoCleanup) {
    const fn = infoCleanup;
    infoCleanup = null;
    fn();
  }
  if (infoShell) {
    infoShell.remove();
    infoShell = null;
  }
  infoAnchor = null;
}

/**
 * 重算后的数据回灌到已打开的窗口（改名 / 锁定状态变化后调一次即更新显示）；没开着返回 false。
 * 仅重画内容并原位重排，不改变打开方式与关闭手势。
 */
export function refreshNodeInfo(data: NodeInfoData): boolean {
  if (!infoShell || !infoAnchor) return false;
  const next = buildNodeInfoElement(data);
  const prev = infoShell.querySelector('.an-node-info');
  if (prev) prev.replaceWith(next);
  else infoShell.appendChild(next);
  positionNodeInfo(next, infoAnchor);
  return true;
}

/**
 * 打开 Node Info。
 * @param anchor 节点瓦片元素（浮窗贴它右侧，出界翻转）
 * @param opts.pinned true = Ctrl+MMB / 点错误三角：点外面或 Esc 关闭；false = 按住 MMB：松手关闭
 */
export function openNodeInfo(anchor: Element, data: NodeInfoData, opts: { pinned?: boolean } = {}): void {
  closeNodeInfo();
  // 没有错误行也能开：定义来源分区对普通节点/蓝图壳都要显示（普通节点给明确默认值）
  if (typeof document === 'undefined' || (!data.rows.length && !data.definitionSource)) return;
  const shell = document.createElement('div');
  // 包裹层吃掉 .node-editor-shell 的主题令牌（--an-card / --an-nodeinfo-* 等）
  shell.className = 'node-editor-shell';
  const el = buildNodeInfoElement(data);
  shell.appendChild(el);
  document.body.appendChild(shell);
  infoShell = shell;
  infoAnchor = anchor;
  positionNodeInfo(el, anchor);

  const pinned = opts.pinned === true;
  const onMouseDown = (e: MouseEvent) => {
    if (e.target instanceof Node && shell.contains(e.target)) return;
    if (pinned) closeNodeInfo();
  };
  const onMouseUp = () => {
    if (!pinned) closeNodeInfo();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); closeNodeInfo(); }
  };
  const onBlur = () => { if (pinned) closeNodeInfo(); };

  document.addEventListener('mousedown', onMouseDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  if (pinned) window.addEventListener('blur', onBlur);
  else window.addEventListener('mouseup', onMouseUp, true);
  infoCleanup = () => {
    document.removeEventListener('mousedown', onMouseDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('mouseup', onMouseUp, true);
  };
}
