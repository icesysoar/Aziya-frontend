// 历史出口（T05 统一数据面）：慢通道 fetch 与本地库读数的实现已收进 shared/wq-data-plane.js。
// 本文件只保留再导出 —— scope/execute.js 等旧 import 路径不断；新代码请直接 import wq-data-plane.js。
export { slowChannelFetch, SLOW_CHANNEL_TIMEOUT_MS, fetchLocalAlphas } from './wq-data-plane.js';