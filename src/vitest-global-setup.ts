// vitest-global-setup.ts — 占位 (2026-11-22 修复)。
// 原文件引用见 src/vitest.config.ts 的 globalSetup，但该文件缺失且 git 无历史。
// 语义（按 dev-vitest-run.ts 注释）：关掉 session-store 的 server-side 同步闸，
// 避免测试落盘节拍 fetch 真后端。本套台账测试不触碰 session-store，故默认 no-op。
export default async function vitestGlobalSetup() {
  // 无操作。
  return
}
