// vitest.setup.ts — 占位 (2026-11-22 修复)。
// 原文件从未进入 git 历史（ls-files 与 log 均无），但 src/vitest.config.ts 的 setupFiles 引用它。
// DSH 台账/契约测试族为纯文件读写 + 正则判据，不依赖 DOM / localStorage / 全局 $t，
// 因此保持空实现即可让配置可加载。若后续有依赖 DOM 的用例，应在 src/tests/ 下补真实现。
export {}
