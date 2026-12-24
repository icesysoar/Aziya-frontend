import { defineComponent, h } from 'vue';
import { createHandle } from './node-widget-renderers.ts';
import { addExecutionLog } from './core-execution-log.ts';
import { nodeStatus } from './core-node-status.ts';
import { isNodeBypassed, isNodeMuted } from './node-bypass.ts';
import { dispatchNodeFlagToggle } from './node-flag-family-wiring.ts';
import { shapeForNodeType } from './node-shape-registry.ts';
import { renderNodeTile } from './node-tile-view.ts';
import { missingNodeErrorInfo } from './node-info.ts';
export { missingNodeErrorInfo } from './node-info.ts';
export type { MissingNodeErrorInfo } from './node-info.ts';

/**
 * 节点类型未注册 / 节点包加载失败时的 Houdini 错误节点。
 *
 * 依据（本机 Houdini 21.0.440 安装）：
 * - `houdini/help/network.zip!badges.txt`：Badges 是节点状态，错误只显示为
 *   「节点名下方一行徽标里的一颗 Error badge」，错误详情在 info 窗口里读；
 *   节点本体（形状/颜色/名称）保持原样，不把错误写成说明卡。
 * - `houdini/config/NodeGraphDark.inc:142` / `NodeGraphLight.inc:142`：`GraphErrorBadgeDot: 1.00 0.00 0.00`。
 * - `houdini/config/NodeGraphCommon.inc:152-156`：`GraphBadgeSize 0.16`、`GraphBadgeDotRadius 0.06`、
 *   `GraphBadgeHIndent 0.03`、`GraphBadgeHSpacing 0.22`、`GraphBadgeVSpacingBelow -0.04`。
 * - `houdini/bin/libOPUI.dll`：`badgeerror` / `NETVIEW_error_badge` / `NETVIEW_error_badge_large`。
 *
 * 因此这里渲染的是 Houdini 瓦片牌（`renderNodeTile`：切板 + 中间原图标芯片 + 名字在牌右侧），
 * 报错是牌左缘单独一枚红色三角感叹号 Large badge（`node-error-mark.ts`），与中间图标无关；
 * 不挂红环（Houdini 的环只属 flag，error 不是 flag），不写原因/提示文案。
 * 原因仍写入 Agent 可读日志（reportMissingNodeType），并挂在三角 title 上，点击开 Node Info。
 */
export const MISSING_NODE_ERROR_CLASS = 'an-missing-node';
export const MISSING_NODE_SENTINEL = '__unknown__';

export interface MissingNodePort {
  name: string;
  portType: string;
}
export interface MissingNodePorts {
  inputs: MissingNodePort[];
  outputs: MissingNodePort[];
}

/** 把未注册类型写进统一事件日志：日志窗与 Agent 的 shell_logs_recent(level=error) 同源，且同一原因只报一次。 */
const _reported = new Set<string>();
export function reportMissingNodeType(nodeType: string, data?: Record<string, unknown> | null): void {
  const info = missingNodeErrorInfo(nodeType, data);
  const key = `${info.type}::${info.reason}`;
  if (_reported.has(key)) return;
  _reported.add(key);
  addExecutionLog({
    type: '节点包',
    level: 'error',
    message: `节点加载失败 ${info.type}：${info.reason} ${info.hint}`,
  });
}
export function resetMissingNodeTypeReports(): void { _reported.clear(); }

/** 从旧边上的 handle id（"type:名:类型"）还原缺失节点原本的端口，让已有连线不脱靶。 */
export function parseMissingHandleId(handleId: unknown): MissingNodePort | null {
  const parts = String(handleId || '').split(':');
  if (parts.length < 3 || parts[0] !== 'type') return null;
  const portType = parts[parts.length - 1];
  const name = parts.slice(1, -1).join(':');
  return name && portType ? { name, portType } : null;
}

function uniquePorts(list: MissingNodePort[] | undefined, fallback: MissingNodePort): MissingNodePort[] {
  const seen = new Set<string>();
  const out: MissingNodePort[] = [];
  for (const p of list || []) {
    const key = `${p.name}::${p.portType}`;
    if (!p.name || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.length ? out : [fallback];
}

export function normalizeMissingPorts(ports?: MissingNodePorts | null): MissingNodePorts {
  return {
    inputs: uniquePorts(ports?.inputs, { name: 'IN', portType: 'STRING' }),
    outputs: uniquePorts(ports?.outputs, { name: 'OUT', portType: 'STRING' }),
  };
}

function portsSignature(ports: MissingNodePorts): string {
  const f = (list: MissingNodePort[]) => list.map((p) => `${p.name}:${p.portType}`).join(',');
  return `${f(ports.inputs)}>${f(ports.outputs)}`;
}

const _cache = new Map<string, ReturnType<typeof defineComponent>>();

/**
 * 同一类型 + 同一端口集合返回同一组件引用，避免 nodeTypes 重算导致 Vue 反复重挂载。
 * 端口优先取旧边还原的集合；没有连线时按通用 Houdini 单输入/单输出给。
 */
export function getMissingNodeComponent(nodeType: string, ports?: MissingNodePorts | null) {
  const normalized = normalizeMissingPorts(ports);
  const key = `${String(nodeType || MISSING_NODE_SENTINEL)}::${portsSignature(normalized)}`;
  const cached = _cache.get(key);
  if (cached) return cached;
  const comp = defineComponent({
    name: 'AnMissingNodeError',
    props: ['id', 'data', 'selected'],
    setup(props) {
      return () => {
        const data = (props.data || {}) as Record<string, unknown>;
        const info = missingNodeErrorInfo(nodeType, data);
        const { inputs, outputs } = normalized;
        const errorTip = `${info.title}：${info.reason} ${info.hint}`;
        const status = nodeStatus.value.get(String(props.id));
        // 报错节点仍保持普通瓦片的完整造型与交互：同样的根类/形状、图标芯片、旗标按钮都可点、
        // 双击进节点页；报错只多一枚位于牌后左侧的红三角徽标，不改牌面和按钮。
        return h('div', {
          class: [
            MISSING_NODE_ERROR_CLASS,
            'alpha-node',
            'alpha-node--data',
            'alpha-node--app-form',
            'alpha-node--compact',
            {
              'alpha-node--selected': !!props.selected,
              'alpha-node--bypassed': isNodeBypassed(props),
              'alpha-node--muted': isNodeMuted(props),
              'alpha-node--frozen': !!data.frozen,
              'alpha-node--running': status === 'running',
              'alpha-node--done': status === 'done',
              'alpha-node--error': status === 'error',
            },
          ],
          'data-shape': shapeForNodeType(info.type, data.shape),
          'data-missing-node': info.type,
        }, [
          ...inputs.map((p, i) => createHandle('target', p.name, p.portType, i, inputs.length, '', 'main', null)),
          renderNodeTile(info.type, null, props, {
            displayTitle: info.type,
            badges: [{ kind: 'error', title: errorTip }],
            error: {
              kind: 'missing',
              kindLabel: '节点加载失败',
              nodeTitle: info.type,
              message: info.reason,
              hint: info.hint,
            },
            onToggle: () => {
              window.dispatchEvent(new CustomEvent('alpha-node-page-open', { detail: { nodeId: String(props.id) } }));
            },
            onFlagClick: (slot, e) => {
              dispatchNodeFlagToggle(props.id, info.type, slot, !!(e && e.shiftKey));
            },
          }),
          ...outputs.map((p, i) => createHandle('source', p.name, p.portType, i, outputs.length, '', 'main', null)),
        ]);
      };
    },
  });
  _cache.set(key, comp);
  return comp;
}
