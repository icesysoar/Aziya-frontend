# Aziya 基线验证证据模板（A01 建立）

> 每个任务在 `.scratch/verify-aziya/<HHMMSS>-<task-id>/EVIDENCE.md` 按本模板填写；G04 只汇总本模板产出的证据，不另建模板。.scratch 只作本地证据，不入库。

## 0. 任务信息

- task-id:
- 状态: ✅已完成 / ✅with_gaps / 🟡部分完成 / ⬜未开始 / ❌失败
- 时间窗: YYYY-MM-DD HH:MM–HH:MM
- 提交: <commit hash 或 未提交（原因）>
- 修改文件（精确）:
- 前置依赖（manifest 样本 id）:

## 1. before 失败证据（可复现）

- 命令:
- 证据文件:
- 关键读数: RC=?, 失败断言原文:

## 2. after 通过证据（可复现）

- 命令:
- 证据文件:
- 关键读数: RC=0, 通过条目:

## 3. 差异对照（适用时）

| 项 | 浏览器路径 | 应用内部路径 | 结论 |
|---|---|---|---|
| 输出（严格 JSON 相等） | | | |
| 日志（文本，忽略耗时） | | | |
| 错误（kind+message） | | | |
| 状态（8 枚举） | | | |

## 4. 约束核对

- 8201 PID（启动前/后）:
- 未触碰用户 WIP（registry.json / workbuddy-workflow / *.miora / node-chip-progress.test.ts / node-alpha-node-layout-fix.css）:
- 未 push:
- 未调 shell_shell_restart / 未按进程名杀进程:
- 隔离副本四步（如启动 Electron）：--with-electron / build:electron / asar GATE=PASS / 独立变量+--in-process-gpu --disable-gpu:

## 5. 未验证项与 blockers（如实列，不写“已验证”）

- 未验证项:
- blockers:
- 写回的 gaps（docs/aziya-baseline-gaps.json 新增条目，如有）:

## 6. 子任务返回 JSON

```json
{"id":"","status":"","commit":"","files":[],"evidenceDir":"","commands":[],"results":[],"blockers":[],"unverified":[]}
```
