// @ts-nocheck
/**
 * use-connection-guard.ts — K4/nodes-49 端口连接校验包装 (合成链单一接线点)
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 */
import { getNodeDef } from './node-registry.ts';
import { checkConnectionRules } from './node-port-types.ts';
import { isInterfaceNodeId } from './node-subgraph-interface.ts';
import { useToastStore } from './ui-toast.ts';

export function useConnectionGuard(deps) {
  const { nodes, edges, setStatus } = deps;

        // ── K4/nodes-49: 端口连接校验包装（合成链单一接线点）──
        // vue-flow 的 isValidConnection prop 只传单参 connection（nodes-27 教训：缺 ctx 会架空
        // 校验）, 本包装传本地 nodes/edges ref + getNodeDef。校验顺序: 类型→泛型→zone→契约→
        // 基数→环（checkConnectionRules）, 拒绝原因分类透出 toast（沿用 nodes-27 节流）。
        // 判据本体（**无声**）：两个调用方共用这一份 —— 带声的那个给 vue-flow 与真连接，
        // 无声的那个给属性栏的"这一格此刻能不能落"高亮。
        // 为什么要拆：高亮若自己写一套判据，就必然与闸漂（漂的表现是「看着能落、按下去没反应」，
        // 而那是本仓反复记过的一族）；若高亮直接用带声的那个，拖拽经过每一格都会刷 toast。
        function judgeConnection(params) {
            // ─── ui 十九轮 (测试员 ui-63 根因 #3/#4): 只闸「新拖拽连线」 ─────────────
            // vue-flow 在 `edges` prop 变化时会**对每条既有边**调用 isValidConnection,
            // 被拒的边被静默丢弃并回写 update:edges → 画布永久丢边 (8→2), 再 Ctrl+S 即数据真损。
            // isValidConnection 语义应是「能否新建这条连线」, 不是「存量边是否合法」。
            // ─── 本轮修正 (用户「同一接口能连无数条线」) ─────────────────────────────
            // 旧判据是「端点组合已存在于 edges → 放行」, 但拖拽中的新连线与存量边端点必然可以
            // 完全相同 → 重复边与第二条扇入线全被这句放行, 基数/类型校验根本没跑到。
            // vue-flow 两处调用形状可区分: 拖拽中传**无 id 的 connection**
            // (vue-flow-core.mjs:4602), edges prop 变化时逐条传**带 id 的 edge** (:4858)。
            // 故按 id 判定: 已有边一律放行 (保护存量数据), 新连线必走完整校验。
            if (params?.id) return { ok: true, reason: '' };
            // 连到子图那两块边界上（含尾部那颗空槽）= **编辑接口段**，不是一条数据边。
            // 走完整套规则会被判「端口类型不匹配」：边界块的把手 id 是 `sg-out:…`，
            // parseHandleType 认不出类型就回 STRING，于是把内部那根 MASK / IMAGE 把手永远挡死 ——
            // 用户看到的就是「拖上去没反应」，而那句拒因说的是一件根本没发生的事。
            // 真正的类型闸门在**外面那根连到壳端口上的线**（它两端都是真端口，规则照旧跑）；
            // 接口段自己的合法性在 applyInterfaceConnect 里（节点在不在、格子在不在，都出声）。
            if (isInterfaceNodeId(params?.source) || isInterfaceNodeId(params?.target)) return { ok: true, reason: '' };
            const r = checkConnectionRules(params, {
                getNodes: () => nodes.value,
                getEdges: () => edges.value,
                getNodeDef: getNodeDef,
            });
            return { ok: !!r.ok, reason: r.ok ? '' : (r.reason || '连线被拒绝') };
        }

        function alphaIsValidConnection(params) {
            const r = judgeConnection(params);
            if (!r.ok) {
                setStatus(r.reason, 'error');
                showToastThrottled(r.reason);
            }
            return r.ok;
        }

        /** 无声版：只回能不能连，不 setStatus、不 toast（属性栏逐格高亮用；同一份判据） */
        function alphaIsValidConnectionSilent(params) {
            return judgeConnection(params).ok;
        }
        // 拒绝反馈 toast。拖拽悬停过程中 isValidConnection 会被逐帧调用,
        // 800ms 内同因去重, 避免 toast 疯狂叠加。
        let _lastRejectKey = '';
        let _lastRejectAt = 0;
        function showToastThrottled(msg) {
            const now = Date.now();
            if (msg === _lastRejectKey && now - _lastRejectAt < 800) return;
            _lastRejectKey = msg;
            _lastRejectAt = now;
            try { useToastStore().showToast('error', msg, 2600); } catch (e) { /* toast 失败不阻断连线交互 */ }
        }

  return { alphaIsValidConnection, alphaIsValidConnectionSilent, judgeConnection };
}
