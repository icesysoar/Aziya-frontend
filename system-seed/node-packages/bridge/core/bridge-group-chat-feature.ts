// group-chat-feature.ts — 群聊功能开关（2026-10-04 简化）
// ============================================================================
// 历史：SettingsModal「通用」曾有「启用群聊」开关，写 localStorage.alpha_settings_v1.enableGroupChat，
// 本文件做「localStorage → Vue 响应式」的同步桥。2026-10-04 用户决定删除该开关 UI，
// 群聊功能恒开启。
//
// 保留本文件与 groupChatEnabled 响应式 ref 的唯一理由：9 个节点包仍在 import 它做 v-if
// 守卫（sidebar-left / group-sidebar / group-settings / group-messages / group-composer /
// group-genes / chat-dialog / chat-input）。ref 恒 true 后这些守卫的"停用"分支永不命中，
// 代码路径保留但失效。真要下线群聊时，应整包摘除 group-* 节点包并删本文件，而不是
// 再绕一道 localStorage。
//
// ⚠ 2026-10-24 用户裁定：**不要再加"全局自动应答开关"**（我照参照物 IcesyAgent 接过一次，
// 已整体撤掉）。这一族的开合归节点自己（群聊那几个节点包有自己的运行/启用态），
// 全局再挂一道开关与它冲突。
// ============================================================================
import { ref } from 'vue'
/** 恒 true：群聊开关 UI 已删；保留 ref 仅为兼容既有 import 面 */
export const groupChatEnabled = ref(true)
