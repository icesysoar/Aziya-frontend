import { defineComponent, h } from 'vue';
import { createHandle } from './node-widget-renderers.ts';
import { addExecutionLog } from './core-execution-log.ts';
import { renderNodeTile } from './node-tile-view.ts';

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
 * 因此这里渲染的是 Houdini 瓦片牌（`renderNodeTile`：切板 + 图标芯片 + 名字在牌右侧），
 * 报错只在名字下方徽标行（`node-houdini-badges.ts`）多一颗 Error badge 红点；
 * 不挂红环（Houdini 的环只属 flag，error 不是 flag），不写原因/提示文案。
 * 原因仍写入 Agent 可读日志（reportMissingNodeType），并挂在红点 title 上
 * （相当于原版 Node Info 的入口）。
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

export interface MissingNodeErrorInfo {
  /** 错误徽标语义（Houdini: Error Badge；不进节点画面） */
  title: string;
  /** 真实节点类型名（节点上只显示它） */
  type: string;
  reason: string;
  hint: string;
}

export function missingNodeErrorInfo(
  nodeType: string,
  data?: Record<string, unknown> | null,
): MissingNodeErrorInfo {
  const raw = data?.nodeType;
  const type = String(raw && raw !== MISSING_NODE_SENTINEL ? raw : (nodeType || raw || '未知类型'));
  const dataReason = typeof data?.errorReason === 'string' ? data.errorReason.trim() : '';
  return {
    title: 'Error Badge',
    type,
    reason: dataReason || '找不到这个节点的定义：对应的节点包可能没安装、没启用，或加载失败。',
    hint: '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。',
  };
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
        const info = missingNodeErrorInfo(nodeType, props.data as Record<string, unknown> | null);
        const { inputs, outputs } = normalized;
        const errorTip = `${info.title}：${info.reason} ${info.hint}`;
        // Houdini 原版：节点就是那张瓦片牌（图标芯片 + 牌切板 + 名字在牌右侧），
        // 报错只在名字下方徽标行多一颗 Error badge 红点（GraphErrorBadgeDot）；不加红环、不写文案。
        return h('div', {
          class: [MISSING_NODE_ERROR_CLASS, 'alpha-node', 'alpha-node--data', 'alpha-node--app-form', 'alpha-node--compact'],
          'data-shape': 'rect',
          'data-missing-node': info.type,
        }, [
          ...inputs.map((p, i) => createHandle('target', p.name, p.portType, i, inputs.length, '', 'main', null)),
          renderNodeTile(info.type, null, props, {
            displayTitle: info.type,
            badges: [{ kind: 'error', title: errorTip }],
            // Houdini：错误消息在 Node Info 里读（badges.txt / error.mako），节点上只留红点
            info: { errors: [`${info.reason} ${info.hint}`] },
          }),
          ...outputs.map((p, i) => createHandle('source', p.name, p.portType, i, outputs.length, '', 'main', null)),
        ]);
      };
    },
  });
  _cache.set(key, comp);
  return comp;
}
