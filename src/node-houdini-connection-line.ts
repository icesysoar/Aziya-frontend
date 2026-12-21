// @ts-nocheck
// node-houdini-connection-line.ts — 拖拽连线预览（Vue Flow `connection-line` 插槽）。
// 原版拖出时就不是直线：预览与连好后的线走**同一套** getHoudiniPath 几何（圆弧 + 内公切线 + 圆弧，
// 半径按源码公式 wireRadius 从当前起终点/法线算）。之前 `connectionLineType: 'houdini'` 不是
// Vue Flow 认识的类型 → 落到 `else` 分支画直线，所以拖出是直线。
// 样式与边组件一致：--an-wire 色 + EDGE.WIDTH（1.33px）+ 圆头。
import { h } from 'vue';
import { Position } from '@vue-flow/core';
import { getHoudiniPath, normalOf } from './node-houdini-edge.ts';
import { EDGE } from './node-plate-tokens.ts';
import { getNodeDef } from './node-registry.ts';
import { wireNormalForHandle } from './node-wire-angle.ts';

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
            // 预览端（光标处）按目标侧的相反法线进入 —— 与连好后的输入口同向；拖到节点上时 Vue Flow 给的
            // targetPosition 已是该 handle 的方向，未落点时是 source 的对向。
            const targetNormal = normalOf(props.targetPosition || Position.Top);
            const [d] = getHoudiniPath({
                sourceX: props.sourceX, sourceY: props.sourceY,
                targetX: props.targetX, targetY: props.targetY,
                sourcePosition: props.sourcePosition,
                targetPosition: props.targetPosition,
                sourceNormal, targetNormal,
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
