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

export type NodeInfoSeverity = 'error' | 'warning' | 'message';

export interface NodeInfoRow {
  severity: NodeInfoSeverity;
  message: string;
}

export interface NodeInfoStat {
  label: string;
  value: string;
}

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
}

/** 从共享运行态 + 节点自身数据推导 Node Info 内容；应用面板（NodePagePanel）用它渲染报错，不再另写一套判据。 */
export function nodeInfoDataOfNode(node: {
  id?: string;
  type?: string;
  data?: Record<string, any> | null;
} | null | undefined, fallbackTitle?: string): NodeInfoData | null {
  if (!node) return null;
  const id = node.id != null ? String(node.id) : '';
  const rt = id ? nodeRuntime.value.get(id) : undefined;
  const errText = id ? nodeErrorText.value.get(id) : '';
  const status = id ? nodeStatus.value.get(id) : undefined;
  const data = node.data || {};
  const dataReason = typeof data.errorReason === 'string' ? data.errorReason.trim() : '';
  const dataNodeType = typeof data.nodeType === 'string' ? data.nodeType.trim() : '';
  const isMissing = node.type === '__unknown__' || !!dataNodeType || !!dataReason;
  const isErr = status === 'error' || rt?.status === 'error' || !!errText || !!dataReason || isMissing;
  if (!isErr) return null;
  const message = String(errText || dataReason || badgeFallback(status, rt?.status))
  const rows: NodeInfoRow[] = [{ severity: 'error', message }];
  const hint = isMissing ? '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。' : '';
  if (hint) rows[0].message = `${message} ${hint}`;
  const stats: NodeInfoStat[] = [];
  if (rt && typeof rt.duration === 'number' && Number.isFinite(rt.duration)) {
    stats.push({ label: 'Last Cook Time', value: `${Math.round(rt.duration * 100) / 100}ms` });
  }
  if (rt && typeof rt.cookCount === 'number') stats.push({ label: 'Total Cooks', value: String(rt.cookCount) });
  const title = String(data.label || fallbackTitle || dataNodeType || node.type || '节点');
  return {
    title,
    type: dataNodeType || (node.type && node.type !== '__unknown__' ? node.type : undefined),
    path: typeof data.path === 'string' ? data.path : '/',
    rows,
    stats: stats.length ? stats : undefined,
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

  // 窗口顶栏（原版 Node Info 是独立窗口；标题 + 关闭钮）
  const barTop = document.createElement('div');
  barTop.className = 'an-node-info__bar-top';
  const appName = document.createElement('span');
  appName.textContent = 'Aziya';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'an-node-info__close';
  close.setAttribute('aria-label', '关闭 Node Info');
  close.textContent = '×';
  close.addEventListener('click', () => closeNodeInfo());
  barTop.append(appName, close);
  root.appendChild(barTop);

  // 头部（NodeHeader.qml 1:1）：44px 大图标 + 路径/节点名/类型 + 右上 NodeToolbar 三圆钮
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
  const toolbar = document.createElement('div');
  toolbar.className = 'an-node-info__toolbar';
  for (const [glyph, tip] of [['⏸', '暂停'], ['▷', '跳过'], ['⚙', '设置']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'an-node-info__toolbtn';
    b.title = tip;
    b.setAttribute('aria-label', tip);
    b.textContent = glyph;
    toolbar.appendChild(b);
  }
  head.append(icon, titles, toolbar);
  root.appendChild(head);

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

  // User Data 折叠条（Node Info 实拍：▸ User Data (1)）
  const userData = document.createElement('button');
  userData.type = 'button';
  userData.className = 'an-node-info__userdata';
  userData.setAttribute('aria-expanded', 'false');
  userData.textContent = '▸ User Data (1)';
  userData.addEventListener('click', () => {
    const open = userData.getAttribute('aria-expanded') === 'true';
    userData.setAttribute('aria-expanded', String(!open));
    userData.textContent = `${open ? '▸' : '▾'} User Data (1)`;
  });
  root.appendChild(userData);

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

  // Node Comment 区（实拍底部：青点标题 + Click to edit... + Show comment in Network）
  const comment = document.createElement('div');
  comment.className = 'an-node-info__comment';
  const commentTitle = document.createElement('div');
  commentTitle.className = 'an-node-info__comment-title';
  const dot = document.createElement('span');
  dot.className = 'an-node-info__comment-dot';
  commentTitle.append(dot, document.createTextNode('Node Comment'));
  const hint = document.createElement('div');
  hint.style.marginTop = '6px';
  hint.textContent = 'Click to edit...';
  const showRow = document.createElement('div');
  showRow.style.marginTop = '8px';
  showRow.textContent = '☐  Show comment in Network';
  comment.append(commentTitle, hint, showRow);
  root.appendChild(comment);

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
 * @param opts.pinned true = Ctrl+MMB / 点错误三角：点外面或 Esc 关闭；false = 按住 MMB：松手关闭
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
