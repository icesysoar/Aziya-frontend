import { defineComponent, h } from 'vue';
import { createHandle } from './node-widget-renderers.ts';
import { addExecutionLog } from './core-execution-log.ts';

/**
 * 节点类型未注册 / 节点包加载失败时的 Houdini 错误板。
 * 形制与端口完全复用正常节点：.alpha-node--data 板体、.alpha-node--error 错误环、
 * createHandle 的上输入 / 下输出（板外 9.9px 实心 GraphConnector 圆点、type:名:类型 id）。
 * 不再自造独立错误卡，也不让 vue-flow 退回 default 白卡（--vf-node-bg:#fff）。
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
  title: string;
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
    title: '节点加载失败',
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
        return h('div', {
          class: [MISSING_NODE_ERROR_CLASS, 'alpha-node', 'alpha-node--data', 'alpha-node--error'],
          'data-missing-node': info.type,
        }, [
          ...inputs.map((p, i) => createHandle('target', p.name, p.portType, i, inputs.length, '', 'main', null)),
          h('div', { class: 'alpha-node__title' }, [
            h('span', { class: 'an-missing-node__flag', 'aria-label': info.title }, '!'),
            h('span', { class: 'alpha-node__title-text' }, info.type),
            h('span', { class: 'an-missing-node__badge' }, info.title),
          ]),
          h('div', { class: 'alpha-node__body' }, [
            h('div', { class: 'an-missing-node__reason' }, info.reason),
            h('div', { class: 'an-missing-node__hint' }, info.hint),
          ]),
          ...outputs.map((p, i) => createHandle('source', p.name, p.portType, i, outputs.length, '', 'main', null)),
        ]);
      };
    },
  });
  _cache.set(key, comp);
  return comp;
}
