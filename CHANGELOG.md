# Changelog

All notable changes to this project are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This project does not yet follow Semantic Versioning for releases.

## [Unreleased]

### Added

- Project-level constraints (`CLAUDE.md`) covering shell/package boundaries, load modes, deployment paths, gates, and known traps.
- GitHub standard documentation: `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, this changelog, and issue/PR templates.
- `src/sys-deploy-payload.ts` — dry-run-first helper for deploying v2 packages and workflows into an installed application.

### Changed

- No runtime behaviour changed.

## [0.1.0] - 2026-11-27

Initial import.

### Added

- Application shell baseline: Electron main process and preload, renderer, node canvas, ports, widgets, Board rendering, and execution engine.
- External v2 node-package loader: directory scan, `aziya-package://` read-only protocol, `register(ctx)` registration, enable/disable, unload, and type invisibility on unload.
- `check:package` gate: manifest schema, directory/id consistency, evaluation-time side-effect probe, 50 MB cap, port whitelist, and types/executors consistency.
- Agent/MCP automation surface with `shell_*` tools.
- Installer pipeline with staged Node and local LLM runtimes.
- Repository carried legacy v1 package material for conversion; installed builds never register or distribute it.

<!-- Replace REPO_OWNER/REPO_NAME with the GitHub slug after the remote is configured. -->
[Unreleased]: https://github.com/REPO_OWNER/REPO_NAME/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/REPO_OWNER/REPO_NAME/releases/tag/v0.1.0
