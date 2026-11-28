import type { Ref } from 'vue';

export interface CanvasHistoryDeps {
    /** 画布节点 —— 快照来源与回写目标 */
    nodes: Ref<any[]>;
    /** 画布连线 —— 同上 */
    edges: Ref<any[]>;
    /** 状态条提示（无可撤销/已撤销等） */
    setStatus: (msg: string, kind?: string) => void;
}

/** 单步历史快照 */
interface HistorySnapshot {
    nodes: any[];
    edges: any[];
}

export function useCanvasHistory(deps: CanvasHistoryDeps) {
    const { nodes, edges, setStatus } = deps;

    // 撤销/重做历史栈 (简单快照式, 最多 50 步)
    const _history: HistorySnapshot[] = [{
        nodes: JSON.parse(JSON.stringify(nodes.value)),
        edges: JSON.parse(JSON.stringify(edges.value)),
    }];
    let _historyIndex = 0;
    const HISTORY_MAX = 50;

    function pushHistory() {
        // 截断当前位置之后的历史 (重做分支被覆盖)
        _history.length = _historyIndex + 1;
        _history.push({
            nodes: JSON.parse(JSON.stringify(nodes.value)),
            edges: JSON.parse(JSON.stringify(edges.value)),
        });
        if (_history.length > HISTORY_MAX) {
            _history.shift();
        } else {
            _historyIndex++;
        }
    }

    function onUndo() {
        if (_historyIndex <= 0) {
            setStatus('无可撤销操作', 'info');
            return;
        }
        _historyIndex--;
        const snap = _history[_historyIndex];
        nodes.value = JSON.parse(JSON.stringify(snap.nodes));
        edges.value = JSON.parse(JSON.stringify(snap.edges));
        setStatus('已撤销', 'info');
    }

    function onRedo() {
        if (_historyIndex >= _history.length - 1) {
            setStatus('无可重做操作', 'info');
            return;
        }
        _historyIndex++;
        const snap = _history[_historyIndex];
        nodes.value = JSON.parse(JSON.stringify(snap.nodes));
        edges.value = JSON.parse(JSON.stringify(snap.edges));
        setStatus('已重做', 'info');
    }

    return { pushHistory, onUndo, onRedo };
}
