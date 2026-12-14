# Changelog

All notable changes to this project are documented here. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This project does not yet follow Semantic Versioning for releases.

## [0.1.6] - 2026-12-14

Differential-update probe release: verifies that upgrades only download changed blocks (framework is unchanged between versions). No functional changes.

## [0.1.5] - 2026-12-14

Slimming release: installer 368MB → 105MB (-72%). Local LLM inference (@node-llama-cpp), voice binaries and node.exe moved out of the package (on-demand / workflow-scoped); updater retry hardening; silent install fix.

## [0.1.1] - 2026-11-28

Patch release fixing the shipped installer. The shell remains intentionally minimal — no node packages or workflows are bundled.

### Fixed

- Packaged `Aziya.exe` now carries our icon resource; the v0.1.0 build injected the icon into a different output directory, so Windows showed the default Electron icon.
- Completed the `electron-updater` dependency closure in the installer (`sax`, `argparse`, `debug`, `graceful-fs`, `jsonfile`, `ms`, `universalify`); previously "Check for updates" failed because the updater could not load.

## [Unreleased]

### Added

- Project-level constraints (`CLAUDE.md`) covering shell/package boundaries, load modes, deployment paths, gates, and known traps.
- GitHub standard documentation: `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, this changelog, and issue/PR templates.
- `src/sys-deploy-payload.ts` — dry-run-first helper for deploying v2 packages and workflows into an installed application.
- Docker Web Shell image published to Docker Hub and GHCR, built from the v0.1.0 renderer assets with explicit no-backend JSON responses.
- `.github/workflows/docker-publish.yml` for reproducible image builds on version tags and manual dispatch, with optional Docker Hub publishing via `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` secrets.
- `npm run deploy` — one-line package deployment; `--exe-dir` now defaults to the platform's standard install directory.

### Changed

- Installed-build startup update banner now reports release version numbers instead of source-tree commit counts; source runs keep the "commits ahead" wording.

## [0.1.0] - 2026-11-27

Initial import.

### Added

- Application shell baseline: Electron main process and preload, renderer, node canvas, ports, widgets, Board rendering, and execution engine.
- External v2 node-package loader: directory scan, `aziya-package://` read-only protocol, `register(ctx)` registration, enable/disable, unload, and type invisibility on unload.
- `check:package` gate: manifest schema, directory/id consistency, evaluation-time side-effect probe, 50 MB cap, port whitelist, and types/executors consistency.
- Agent/MCP automation surface with `shell_*` tools.
- Installer pipeline with staged Node and local LLM runtimes.
- Legacy v1 package material is kept outside the public repository for local conversion; installed builds never register or distribute it.
