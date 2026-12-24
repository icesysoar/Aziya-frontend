import { defineComponent, h } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { addExecutionLog } from './core-execution-log.ts';

/**
 * 节点类型未注册 / 节点包加载失败时的错误卡。
 * 旧行为是落到 Vue Flow 自带 default 节点（theme-default.css 的 --vf-node-bg: #fff），
 * 于是暗色画布上出现一块白框，既不说原因也不保留节点身份。
 * 这里收口为 Houdini 板形制的错误节点：跟随壳主题、错误色描边、写明类型与原因，不吞节点。
 */
export const MISSING_NODE_ERROR_CLASS = 'an-missing-node';
export const MISSING_NODE_SENTINEL = '__unknown__';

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

const _cache = new Map<string, ReturnType<typeof defineComponent>>();

/** 同一类型返回同一组件引用，避免 nodeTypes 重算导致 Vue 反复重挂载。 */
export function getMissingNodeComponent(nodeType: string) {
  const key = String(nodeType || MISSING_NODE_SENTINEL);
  const cached = _cache.get(key);
  if (cached) return cached;
  const comp = defineComponent({
    name: 'AnMissingNodeError',
    props: ['id', 'data', 'selected'],
    setup(props) {
      return () => {
        const info = missingNodeErrorInfo(key, props.data as Record<string, unknown> | null);
        return h('div', {
          class: [MISSING_NODE_ERROR_CLASS, 'alpha-node', 'alpha-node--fallback'],
          'data-missing-node': info.type,
        }, [
          h(Handle, { type: 'target', position: Position.Top, id: 'IN', class: 'an-missing-node__handle' }),
          h('div', { class: 'an-missing-node__bar' }, [
            h('span', { class: 'an-missing-node__dot' }),
            h('span', { class: 'an-missing-node__title' }, info.title),
          ]),
          h('div', { class: 'an-missing-node__body' }, [
            h('div', { class: 'an-missing-node__type' }, info.type),
            h('div', { class: 'an-missing-node__reason' }, info.reason),
            h('div', { class: 'an-missing-node__hint' }, info.hint),
          ]),
          h(Handle, { type: 'source', position: Position.Bottom, id: 'OUT', class: 'an-missing-node__handle' }),
        ]);
      };
    },
  });
  _cache.set(key, comp);
  return comp;
}
