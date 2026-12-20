// 壳官方控件工厂持有者（contract-5 R13：板内参数控件一律 ctx.controls.*，禁自绘）
// board.mjs 与 board-stage1.mjs 共用同一实例——两套面板的控件观感天然一致。
let CONTROLS = null;
export function setBoardControls(c) {
    CONTROLS = c && typeof c === 'object' ? c : null;
}
export function getBoardControls() {
    return CONTROLS;
}
