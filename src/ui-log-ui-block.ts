// log-ui-block.ts — 能力包早期装载触发点（exec-log 那颗节点已搬成一枚包，见 ）
// ============================================================================
// 本文件过去还干第二件事：在模块求值期 registerUiBlock('exec-log', …)。那是当场量到的
// 「第三条漏斗」—— allowlist 与包模式都关了，屏上仍多 1/1，因为那颗不走节点包。
// 现在盘上/包表是唯一来源，那颗注册进 `src/node-packages/exec-log/`，本文件只留触发点。
// ============================================================================

// nodes-66 (2026-09-18): 能力包显式早期装载触发点寄居于此。
// 背景: node-capability 顶层立即装载已惰性化 (rollup 环内拼接顺序翻转 → boardModules TDZ
// 白屏, platform-07 原语同款问题); 惰性后必须有人先触发。放本文件而非 main.ts: 与
// node-capability 同属 app-core chunk, 经既有 main.ts→app-core 边加载, 不新增跨 chunk 边;
// 模块体调用 = eval 期注册, 时序与原「import 期装载」等价。幂等。
// ⚠️ 独立问题待立案: 构建非确定性地复制 pinia (vendor-vue 偶发两份 defineStore →
// activePinia undefined 主视图全崩), 与本触发点无关 (撤掉后同样偶发), 疑 app-core↔index
// 循环 chunk 边界触发。
import { loadBoardCapabilities } from './node-capability.ts'
loadBoardCapabilities()

