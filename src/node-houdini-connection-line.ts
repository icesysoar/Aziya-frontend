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
import { shapeForNodeType } from './node-shape-registry.ts';
import { isMultiInputPort, railCenterAnchor, railPreviewTarget, railSlotNormal } from './node-multi-input-rail.ts';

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
            let sourceNormal = wireNormalForHandle(
                props.sourceNode, srcDef, handleId, dir, normalOf(props.sourcePosition),
            );
            // 起点：Vue Flow 注入的是 handle 盒边点 → 普通单点口修正到圆心。
            let srcPoint = handleCenter(props.sourceX, props.sourceY, props.sourcePosition);
            // 长条口例外：handle 盒只是弧的包围带，盒中心比可见长条低半个接口直径。
            // 从长条拖出时起点必须贴可见弧中心（与入线落点同一条几何），法线也取槽位锚点角。
            if (isMultiInputPort(srcDef, handleId)) {
                const shape = shapeForNodeType(
                    props.sourceNode.type || props.sourceNode.data?.type,
                    props.sourceNode.data?.shape,
                );
                const rawW = Number(props.sourceNode.dimensions?.width ?? props.sourceNode.width ?? 0);
                const nodeWidth = Number.isFinite(rawW) && rawW > 0 ? rawW : 110;
                const baseY = props.sourcePosition === Position.Bottom
                    ? props.sourceY - PORT.size
                    : props.sourceY;
                srcPoint = railCenterAnchor({ baseX: props.sourceX, baseY, shape, nodeWidth });
                sourceNormal = railSlotNormal(shape, 0, 1) ?? sourceNormal;
            }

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
                    // 普通单点口：与边组件同一算式 —— 先取盒上与 handle.position 对应的边点
                    // （Vue Flow getHandlePosition(center=false) 口径），再 handleCenter 回退 PORT.size/2。
                    // 旧实现直接取盒中心（th.height/2）：盒高 10px 与接口直径 9.9px 差 0.05px，真机预览终点比连好的边偏 0.05。
                    const pos = th.position || props.targetPosition;
                    const boxLeft = cp.x + th.x;
                    const boxTop = cp.y + th.y;
                    const boxX = pos === Position.Left ? boxLeft
                        : pos === Position.Right ? boxLeft + w
                            : boxLeft + w / 2;
                    const boxY = pos === Position.Top ? boxTop
                        : pos === Position.Bottom ? boxTop + ht
                            : boxTop + ht / 2;
                    const tc = handleCenter(boxX, boxY, pos);
                    targetX = tc.x;
                    targetY = tc.y;
                    targetNormal = wireNormalForHandle(
                        props.targetNode, tgtDef, th.id, 'input',
                        normalOf(pos),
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
