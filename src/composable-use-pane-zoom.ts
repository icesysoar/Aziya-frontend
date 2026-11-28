// @ts-nocheck
/**
 * use-pane-zoom.ts — C4 双击画布空白处放大 1.5× (以鼠标位置为中心)
 * 从 canvas-panel.ts 拆出 (超行数文件治理, 纯代码搬移不改行为)。
 */
export function usePaneZoom(deps) {
  const { appCanvasActive, flowViewport, flowVueFlowRef, flowInstance, setStatus } = deps;

        // C4: 双击画布空白处放大 1.5× (对齐原版 ComfyUI)
        // 实现: 用 onPaneClick 检测 300ms 内同位置第二次点击 = 双击
        // 放大以鼠标位置为中心, 平滑 200ms 缓动; 达到 maxZoom (2.5) 时不再放大
        let _lastPaneClickTs = 0;
        let _lastPaneClickX = 0;
        let _lastPaneClickY = 0;
        function onPaneClick(event) {
            // nodes-66 PM 四次驳回 (2026-09-19): 应用形态（使用中 + 编辑·应用）双击空白放大关闭
            if (appCanvasActive.value) return;
            const now = Date.now();
            const dx = Math.abs(event.clientX - _lastPaneClickX);
            const dy = Math.abs(event.clientY - _lastPaneClickY);
            // 双击判定: 间隔 ≤ 350ms 且位移 ≤ 5px
            if (now - _lastPaneClickTs <= 350 && dx <= 5 && dy <= 5) {
                // 清除双击标记, 避免三连击再次触发
                _lastPaneClickTs = 0;
                const vp = flowViewport.value || { x: 0, y: 0, zoom: 1 };
                const curZoom = vp.zoom || 1;
                const newZoom = Math.min(curZoom * 1.5, 2.5);  // 上限 maxZoom
                if (Math.abs(newZoom - curZoom) < 0.001) {
                    setStatus('已达最大缩放', 'info');
                    return;
                }
                // 以鼠标位置为中心放大: 保持鼠标下的流坐标点不动
                // 屏幕坐标 → 流坐标: canvasX = (clientX - rectLeft - vp.x) / zoom
                const rect = flowVueFlowRef?.value?.getBoundingClientRect?.();
                const rectLeft = rect ? rect.left : 0;
                const rectTop = rect ? rect.top : 0;
                const canvasX = (event.clientX - rectLeft - vp.x) / curZoom;
                const canvasY = (event.clientY - rectTop - vp.y) / curZoom;
                // 新视口: 让 canvasX/Y 在新 zoom 下仍映射到同一屏幕位置
                const newX = event.clientX - rectLeft - canvasX * newZoom;
                const newY = event.clientY - rectTop - canvasY * newZoom;
                try {
                    flowInstance.setViewport(
                        { x: newX, y: newY, zoom: newZoom },
                        { duration: 200 }  // 200ms 平滑缓动
                    );
                } catch (e) {
                    // setViewport 不支持 duration 时退化为瞬时
                    flowInstance.setViewport({ x: newX, y: newY, zoom: newZoom });
                }
                setStatus('缩放: ' + Math.round(newZoom * 100) + '%', 'info');
                return;
            }
            // 单击: 记录时间+位置, 等待可能的第二次点击
            _lastPaneClickTs = now;
            _lastPaneClickX = event.clientX;
            _lastPaneClickY = event.clientY;
        }

  return { onPaneClick };
}
