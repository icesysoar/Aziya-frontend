/**
 * Node Info — Houdini 原版「节点信息窗」的单例浮窗，是错误/警告/消息文本的唯一阅读口。
 *
 * 依据（本机 Houdini 21.0.440 安装）：
 * - `houdini/help/network.zip!info.txt`：Node Info 是读错误消息的地方；
 *   按住 MMB 在节点上 = 临时显示（松手自动关）；Ctrl+MMB = 固定打开，点到外面失焦即关。
 * - `houdini/config/NodeInfoTemplates/error.mako`：表格依次 Error / Warning / Message 三行，
 *   `kv_row(severity, message, cls=severity.lower())` → 单元格 class `error key` / `error value`。
 * - `houdini/config/NodeInfoTemplates/base.css`：
 *   `td.key{text-align:right}`、`td[padding 0 4px 2px 0]`、`.error,.warning{font-size:large}`、
 *   `.error.key{color:#d04548}`、`.error.value{color:#d0aab5}`、
 *   `.warning.key{color:#B8B834}`、`.warning.value{color:#fff7b5}`、`.key{color:#989EBF}`、`.value{color:#FFFFFF}`。
 * - `NodeInfoTemplates/base.mako` 的 `kv_row` key 列宽 80。
 *
 * 本仓用原生 DOM 做单例弹层（挂 body、带 `.node-editor-shell` 包裹层吃主题 token）；
 * 颜色/字号走 `node-alpha-node-layout-fix.css` 的 `--an-nodeinfo-*` 令牌（来源即上述 base.css）。
 */
export type NodeInfoSeverity = 'error' | 'warning' | 'message';

export interface NodeInfoRow {
  severity: NodeInfoSeverity;
  message: string;
}

export interface NodeInfoData {
  /** 节点显示名（Houdini Node Info 标题行） */
  title: string;
  /** 节点类型 id */
  type?: string;
  rows: NodeInfoRow[];
}

const SEVERITY_LABEL: Record<NodeInfoSeverity, string> = { error: 'Error', warning: 'Warning', message: 'Message' };

/** 构建 Node Info 内容（Houdini error.mako 的表格行）；纯 DOM，文本走 textContent 不拼 HTML。 */
export function buildNodeInfoElement(data: NodeInfoData): HTMLElement {
  const root = document.createElement('div');
  root.className = 'an-node-info';
  root.setAttribute('data-node-info', '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', `${data.title} Node Info`);

  const head = document.createElement('div');
  head.className = 'an-node-info__head';
  const title = document.createElement('span');
  title.className = 'an-node-info__title';
  title.textContent = data.title;
  head.appendChild(title);
  if (data.type) {
    const type = document.createElement('span');
    type.className = 'an-node-info__type';
    type.textContent = data.type;
    head.appendChild(type);
  }
  root.appendChild(head);

  const table = document.createElement('table');
  table.className = 'an-node-info__table';
  for (const row of data.rows) {
    const tr = document.createElement('tr');
    // error.mako: kv_row(severity, message, cls=severity.lower()) —— class 只落在两个 td 上（tr 无 class），
    // 否则 `.error{font-size:large}` 会在 tr/td 上叠乘两次
    const key = document.createElement('td');
    key.className = `${row.severity} key`;
    key.textContent = SEVERITY_LABEL[row.severity];
    const value = document.createElement('td');
    value.className = `${row.severity} value`;
    value.textContent = row.message;
    tr.append(key, value);
    table.appendChild(tr);
  }
  root.appendChild(table);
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
}

/**
 * 打开 Node Info。
 * @param anchor 节点瓦片元素（浮窗贴它右侧，出界翻转）
 * @param opts.pinned true = Ctrl+MMB / 点徽标：点外面或 Esc 关闭；false = 按住 MMB：松手关闭
 */
export function openNodeInfo(anchor: Element, data: NodeInfoData, opts: { pinned?: boolean } = {}): void {
  closeNodeInfo();
  if (typeof document === 'undefined' || !data.rows.length) return;
  const shell = document.createElement('div');
  // 包裹层吃掉 .node-editor-shell 的主题令牌（--an-card / --an-nodeinfo-* 等）
  shell.className = 'node-editor-shell';
  const el = buildNodeInfoElement(data);
  shell.appendChild(el);
  document.body.appendChild(shell);
  infoShell = shell;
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
    if (e.key === 'Escape') closeNodeInfo();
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
