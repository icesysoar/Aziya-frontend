// @ts-nocheck
// node-houdini-connection-line.ts — 拖拽连线预览（Vue Flow `connection-line` 插槽）。
// 原版（Houdini 21 实测截图）拖出形态：
//   · 起点 = 源接口**圆心**（不是 handle 盒边缘），出线方向 = 源端口锚点法线；
//   · 终点 = 光标，**无方向约束** → 单段圆弧转向后一条直线指向光标（"锥形/J 形"，不是两端约束的 S 形）；
//   · 拖到目标接口上时吸附：终点改用目标接口圆心 + 目标端口法线，与连好后的边同形。
// 半径/线宽与边组件同源：wireRadius / EDGE.WIDTH（0.6px）。
import { h } from 'vue';
import { Position, useVueFlow } from '@vue-flow/core';
import { getHoudiniPath, handleCenter, normalOf } from './node-houdini-edge.ts';
import { EDGE, PORT } from './node-plate-tokens.ts';
import { getNodeDef } from './node-registry.ts';
import { wireNormalForHandle } from './node-wire-angle.ts';
import { railPreviewTarget, railSlotNormal } from './node-multi-input-rail.ts';

export const HoudiniConnectionLine = {
    name: 'HoudiniConnectionLine',
    props: {
        sourceX: { type: Number, required: true },
        sourceY: { type: Number, required: true },
        sourcePosition: { type: String, default: Position.Bottom },
        targetX: { type: Number, required: true },
        targetY: { type: Number, required: true },
        targetPosition: { type: String, default: Position.Top },
        sourceNode: { type: Object, default: null },
        sourceHandle: { type: [Object, String], default: null },
        targetNode: { type: Object, default: null },
        targetHandle: { type: [Object, String], default: null },
    },
    setup(props) {
        // 与边组件同源：多输入长条的预览落点要按已有入边数算槽位，才能和松手后的边同一颗点。
        // 单测独立渲染无 provider → 退回 null（预览走普通圆心，零变化）。
        let flow: any = null;
        try { flow = useVueFlow(); } catch (e) { flow = null; }
        return () => {
            const srcDef = props.sourceNode
                ? getNodeDef(props.sourceNode.type || props.sourceNode.data?.type)
                : null;
            const handleId = props.sourceHandle && typeof props.sourceHandle === 'object'
                ? props.sourceHandle.id
                : props.sourceHandle;
            const handleType = props.sourceHandle && typeof props.sourceHandle === 'object'
                ? props.sourceHandle.type
                : null;
            const dir = handleType === 'target' ? 'input' : 'output';
            const sourceNormal = wireNormalForHandle(
                props.sourceNode, srcDef, handleId, dir, normalOf(props.sourcePosition),
            );
            // 起点：Vue Flow 注入的是 handle 盒边点 → 修正到圆心。
            const srcPoint = handleCenter(props.sourceX, props.sourceY, props.sourcePosition);

            // 终点：拖到接口上（targetHandle 为 handleBounds 条目）→ 吸附到该接口圆心 + 该端口法线；
            // 否则终点 = 光标、无方向约束（free end）。
            const th = props.targetHandle;
            const snapped = !!props.targetNode && !!th && typeof th === 'object' && Number.isFinite(th.x);
            let targetX = props.targetX;
            let targetY = props.targetY;
            let targetNormal = null;
            let targetFree = true;
            if (snapped) {
                const cp = props.targetNode.computedPosition || { x: 0, y: 0 };
                const w = Number.isFinite(th.width) && th.width > 0 ? th.width : PORT.size;
                const ht = Number.isFinite(th.height) && th.height > 0 ? th.height : PORT.size;
                const tgtDef = getNodeDef(props.targetNode.type || props.targetNode.data?.type);
                // 长条：预览落点 = 该条边松手后会占的槽位（贴弧），不是 handle 盒中心。
                const rail = railPreviewTarget({
                    targetNode: props.targetNode,
                    targetDef: tgtDef,
                    targetHandle: th.id,
                    edges: flow && flow.edges ? flow.edges.value : null,
                    // 边组件 baseX/baseY = VueFlow getHandlePosition(Top)：x = 盒中心、y = 盒**上沿**。
                    // 预览必须同口径；若 y 用盒中心 (+ht/2) 就与连好的边差半个盒高（真机 3.5px）。
                    baseX: cp.x + th.x + w / 2,
                    baseY: th.position === Position.Bottom ? cp.y + th.y + ht : cp.y + th.y,
                });
                if (rail) {
                    targetX = rail.x;
                    targetY = rail.y;
                    targetNormal = railSlotNormal(rail.shape, rail.index, rail.total)
                        ?? wireNormalForHandle(
                            props.targetNode, tgtDef, th.id, 'input',
                            normalOf(th.position || props.targetPosition),
                        );
                } else {
                    targetX = cp.x + th.x + w / 2;
                    targetY = cp.y + th.y + ht / 2;
                    targetNormal = wireNormalForHandle(
                        props.targetNode, tgtDef, th.id, 'input',
                        normalOf(th.position || props.targetPosition),
                    );
                }
                targetFree = false;
            }

            const [d] = getHoudiniPath({
                sourceX: srcPoint.x, sourceY: srcPoint.y,
                targetX, targetY,
                sourcePosition: props.sourcePosition,
                targetPosition: props.targetPosition,
                sourceNormal, targetNormal, targetFree,
            });
            return h('path', {
                class: 'vue-flow__connection-path alpha-connection-preview',
                d,
                style: {
                    fill: 'none',
                    stroke: 'var(--an-wire)',
                    strokeWidth: EDGE.WIDTH,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                },
            });
        };
    },
};
