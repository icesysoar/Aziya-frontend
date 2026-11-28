/**
 * use-auto-layout.ts — 自动布局 (拓扑分层 + DOM 实测尺寸装箱 + fitView 归位)
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 * 2026-10-29 真类型化（第十一轮技术债还账）：摘掉整文件免检，逐字补上真实类型。
 */
import { nextTick } from 'vue'
import type { Ref } from 'vue'
import { applyAutoLayout } from './core-auto-layout.ts'
import type { LayoutEdgeLike, LayoutNodeLike } from './core-auto-layout.ts'
import { logger } from './core-logger.ts'
/**
 * 依赖的形状只按「这里真的用到了什么」写，不去复刻 vue-flow 的完整类型 ——
 * 调用方（canvas-panel.ts）自己仍带免检，所以这份接口是**本文件内部的真相**，
 * 不牵动别处；将来调用方摘了免检，这里再按真实类型收窄。
 */
export interface AutoLayoutDeps {
  nodes: Ref<LayoutNodeLike[]>
  edges: Ref<LayoutEdgeLike[]>
  flowViewport: Ref<{ zoom?: number } | undefined>
  setStatus: (message: string, kind?: string) => void
  fitView: (options?: { padding?: number }) => void
}

export function useAutoLayout(deps: AutoLayoutDeps) {
  const { nodes, edges, flowViewport, setStatus, fitView } = deps;

        // 自动布局: 复用纯函数内核 (V1: 拓扑分层 + 前驱重心交叉最小化 + 尺寸感知无重叠)
        // 二轮修复 (2026-09-15 用户「节点全部堆在一起」): vue-flow 实测尺寸在 dimensions 字段,
        // 顶层 width/height 通常不存在 → 大量节点落 260×150 兜底 → 实际更宽的板块节点相邻重叠。
        // 现从 DOM getBoundingClientRect 实测每个节点边缘 (÷zoom 换算画布坐标) 经 sizeOverride 注入,
        // 算法按真实边缘装箱 —— 即用户要的「按节点的边缘算」。
        function autoLayout() {
            const ns = nodes.value;
            if (ns.length === 0) return;
            // DOM 实测边缘尺寸 (画布坐标系): 覆盖表 id → {w,h}
            const sizeOverride: Record<string, { w: number; h: number }> = {};
            const zoom = flowViewport.value?.zoom || 1;
            try {
                for (const el of document.querySelectorAll('.vue-flow__node')) {
                    const id = el.getAttribute('data-id');
                    if (!id) continue;
                    const r = el.getBoundingClientRect();
                    if (r.width > 0 && r.height > 0) sizeOverride[id] = { w: r.width / zoom, h: r.height / zoom };
                }
            } catch (e) { logger.warn('[CanvasPanel] 节点尺寸 DOM 实测失败, 回落算法布局:', e) }
            const { nodes: next, result } = applyAutoLayout(ns, edges.value, Object.keys(sizeOverride).length ? { sizeOverride } : {});
            setStatus(
                result.moved === 0
                    ? '已自动布局 (节点已整齐, 无位移)'
                    : '已自动布局 (拓扑分层 · 无重叠): ' + result.moved + ' 个节点重排',
                'success',
            );
            nodes.value = next;
            nextTick(() => {
                // ⚠ 归位失败**不阻断**布局结果（节点已经摆好了），但不许静默吞掉 ——
                //   这一支原来是一个空 catch，读代码的人看不出「这里是故意放过的」。
                try { fitView({ padding: 60 }); }
                catch (e) { logger.warn('[CanvasPanel] 布局后归位失败（不影响布局结果）:', e) }
            });
        }

  return { autoLayout };
}
