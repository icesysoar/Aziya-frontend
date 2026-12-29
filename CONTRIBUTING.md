# Contributing

Thanks for taking the time to contribute. This repository is an application shell, so the first question for any change is: **does this make the shell depend on a specific business node?** If yes, the change belongs in an external package, not here.

## Scope

| Change type | Where it belongs |
|---|---|
| Window, tray, settings, canvas, ports, widgets, engine, package loader, automation surface | This repository (`src/`) |
| Node definitions, widgets, ports, boards, business logic, server executors | A v2 external package |
| Legacy v1 packages under `node-packages/` or `system-seed/` | Not extended. Convert to v2 instead. |

New v1 packages are not accepted. Legacy material is conversion work only: build the minimal v2 package, verify load/register/execute/unload, then move implementation across, then delete the old `apply(scope)`, `executor.ts`, and host-map dependencies.

## Development setup

```bash
npm install
npm run dev
npm run mock
```

Node.js `>=22.18 <27`, npm `11.11.1`. See the README for the full toolchain versions.

## Before opening a pull request

Run the relevant gates and paste the results:

```bash
npm run check:package -- <package-path>   # only when a package is involved; must print PACKAGE=OK
npm run typecheck
npm test
npm run dist:parity                       # when build or packaging changed
```

A package change also needs the eight-step acceptance: `shell_node_catalog` → `shell_node_add` → `shell_node_update` → `shell_edge_connect` → `shell_verify` → `shell_run` → disable/enable → workflow data retention.

## Conventions

- One source of truth. Do not duplicate a manifest, a port table, a widget key list, or a design-token value in a second place.
- No evaluation-time side effects in package entry modules. No timers, network calls, file writes, or UI at import time.
- Port types must already be registered by the shell. A new type requires a shell-side registration plus a gate update.
- Type names, port names, and output keys are public contracts. Breaking changes require a major version and migration notes.
- Keep the shell free of hard-coded business type names. Node-specific behaviour belongs in the package declaration.
- Do not add dependencies that only serve one package. Package-specific SDKs travel with the package.

## Pull requests

Use the pull-request template. Include:

1. What changed and why.
2. Which of the gates above were run, with outcomes.
3. Whether the install output is affected.
4. Migration notes if any contract changed.

Keep PRs small enough to review. A package migration is one package per PR.

## Issues

**任务流以 GitHub Issues 为唯一入口**（2026-12-29 起规范化）：所有开发任务先在 Issues 立卡再动手；认领时在卡下留言，完成时贴验收证据并关单。ROADMAP §2 的未完成项已全部建卡（#1–#9），ROADMAP 保留叙述、不再充当任务清单。

- 建卡用模板：任务（`[任务][优先级] 标题`）或缺陷（`[缺陷] 标题`）；安全问题是例外，走 [`SECURITY.md`](SECURITY.md) 不开公开卡。
- 标签约定：`P0/P1/P2` 优先级；`engine`/`governance`/`perf` 领域；`debt` 存量欠账；`gate` 门禁相关；`ai-ready` 表示需求已澄清、可直接派工。
- 立卡即含验收标准（模板已内置）：`typecheck` + `npm test` + `gate:aziya` 全绿是任何任务的共同验收线。
- 提交信息建议带 issue 号（如 `feat(core): … (#1)`），便于回溯。
