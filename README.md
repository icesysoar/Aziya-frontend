# Aziya Shell

**An extensible Electron desktop shell for node-based visual workflows. Business capabilities live in external node packages; the shipped application contains the shell only.**

> Status: early development (`0.1.0`). Public repository.
> License: Proprietary. No license file is included; do not assume any reuse rights.

## What this is

Aziya Shell provides the host runtime for a node editor: Electron window, tray, settings, canvas, ports, widgets, execution engine, package loader, and an Agent/MCP automation surface. Node definitions and business logic are **not** part of the shipped application. They are installed afterwards as version-2 packages in a directory next to the executable.

The build output deliberately carries only the shell plus the package specification (`README.md` and `aziya.package.schema.json` under `resources/node-packages/`). No legacy or business packages are distributed.

If you are looking for ready-made nodes, this is not that repository. If you are looking for a runtime that accepts them, continue below.

## Architecture at a glance

| Layer | Responsibility |
|---|---|
| Shell (`src/`, `dist-electron/`) | Window, tray, settings, user-data roots, canvas, ports, widgets, execution engine, package scan/load/enable/disable/unload, installer build, Agent/MCP interface |
| External package (`node-packages/<id>/` in the install dir) | Node definitions, widgets, ports, application-state board, business logic, server executors, bundled assets, version and permission declarations |

Two load modes exist:

- `external` — default in installed builds. Scans `<install-dir>/node-packages/`. Only `specVersion: 2` packages are loaded; legacy packages are ignored.
- `bundled` — compile-time package table used by the dev server for troubleshooting. Not a delivery format.

The mode is resolved in `src/sys-packages-mode.ts` and injected through `AZIYA_PACKAGES_MODE`. The startup self-check line (`[启动自检] packagesMode=...`) reports the effective value at runtime.

## Requirements

| Component | Version |
|---|---|
| Node.js | `>=22.18 <27` |
| npm | `11.11.1` |
| Electron | `45.5.0` |
| Vue | `3.5.40` |
| Vite | `5.4.21` |
| TypeScript | `5.9.3` |

## Quick start

```bash
npm install
npm run dev          # Vite dev server, bundled package table
npm run mock         # Backend mock server
npm run typecheck    # vue-tsc, no emit
npm test             # Vitest
```

Other entry points: `npm run dev:shell` (dev shell), `npm run app` (build Electron + launch).

## Build and distribute

```bash
npm run build          # Frontend bundle
npm run build:electron # Electron main/preload bundle
npm run dist:dir       # Unpacked directory build
npm run dist:win       # Windows NSIS installer
npm run dist:linux     # AppImage / deb
npm run dist:parity    # Verify install output consistency
```

`npm run dist:prep` runs the full preparation chain: frontend build, external-dependency check, Electron build, backend bundle, Node runtime staging, and LLM runtime staging. Release output lands in `out/` (single fixed folder — a new build overwrites the previous one; never create versioned output dirs).

## Docker Web Shell

The repository also publishes a static Web Shell image built from the renderer assets of the v0.1.0 release installer:

```bash
docker run --rm -p 8080:80 soarazero/aziya-frontend:0.1.0-web
```

Open <http://localhost:8080>. The same image is mirrored at `ghcr.io/icesysoar/aziya-frontend:0.1.0-web`. Both registries use `<version>` and `latest` tags.

This is a **browser preview of the shell UI**, not a containerized Electron desktop app. It deliberately excludes native window controls, tray integration, auto-update, filesystem access, the local backend, and node-package loading. Automation endpoints return JSON errors instead of falling back to HTML. Use the Windows or Linux installer when you need the full desktop shell.

The image is rebuilt by `.github/workflows/docker-publish.yml` on version tags and can also be dispatched manually.

## Node packages (v2)

A package is one directory. The directory name must equal `manifest.id`.

```text
<install-dir>/node-packages/my-node/
  package.json   # manifest, specVersion: 2
  index.mjs      # ESM, exports register(ctx)
  server.mjs     # optional, ESM, exports executors
  assets/        # optional, relative paths only
```

```json
{
  "specVersion": 2,
  "id": "my-node",
  "name": "My node",
  "version": "1.0.0",
  "entry": "index.mjs",
  "server": "server.mjs",
  "types": ["acme.my-node"],
  "permissions": ["workspace.read"]
}
```

```js
export function register(ctx) {
  ctx.registerNode({
    type: 'acme.my-node',
    title: 'My node',
    widgets: { prefix: { type: 'text', default: '' } },
    inputs: { IN: { type: 'STRING', required: false } },
    outputs: { OUT: { type: 'STRING' } },
    execute(inputs, widgets) {
      return { OUT: String(widgets.prefix || '') + String(inputs.IN || '') }
    },
  })
}
```

Rules that matter:

- `package.json` is the only manifest source. `index.mjs` must not duplicate it.
- `manifest.types` must match the types actually registered by `register(ctx)`.
- No side effects at module evaluation: no timers, network calls, file writes, or UI.
- Do not bundle Vue. `ctx.h` and `ctx.defineComponent` are supplied by the shell.
- Port types must already be registered by the shell (`STRING`, `NUMBER`, `BOOLEAN`, `JSON`, `DATA`, `IMAGE`, `MASK`, `AUDIO`, `VIDEO` and shell-registered families).
- One package is capped at 50 MB.
- Type names, port names, and output keys are contracts. Renaming requires a major version bump and migration notes.

Full specification: [`node-packages/README.md`](node-packages/README.md).

## Deploying into an installed application

The two payloads go to **different** locations:

| Payload | Destination |
|---|---|
| Node package | `<install-dir>/node-packages/<id>/` — created and checked for writability by the launcher on startup |
| Workflow document | `<data-root>/workflows/<page>.json` — by default `C:\Users\<user>\.aziya\data\workflows\` |

The data root can be overridden with `AZIYA_DATA_ROOT` and `AZIYA_PRIVATE_ROOT` (both must be set together). Workflows are user data; they do **not** belong in the install directory. `<install-dir>/resources/node-packages/` holds read-only specification files, not packages.

Use the bundled deployment helper — one line is enough:

```bash
npm run deploy -- --pkg="<path-to-v2-package>" --apply
```

`--exe-dir` defaults to the platform's standard install location (Windows: `%LOCALAPPDATA%\Programs\Aziya`), and the data root defaults to `~/.aziya/data`. Supply `--exe-dir` only for a non-standard install, and `--workflow` / `--data-root` when shipping a workflow too:

```bash
npm run deploy -- --pkg="<pkg>" --workflow="<flow.json>" --exe-dir="<custom-install>" --apply
```

Run without `--apply` first for a dry-run. `--apply` writes files; `--force` permits overwriting an existing target. After deployment: restart the app or click the rescan button in the node-package panel, confirm `packagesMode=external`, verify the new types appear in `shell_node_catalog`, and only then open workflows that reference them. A package that fails to load makes its node types invisible — the workflow data itself is preserved.

To **share a package with other users**, build a `.azpkg` distribution file (ZIP container, package contents at the archive root):

```bash
npm run pack:package -- <path-to-package>          # → <id>-<version>.azpkg (contract gate enforced)
```

Recipients install it inside the app: node-package panel → 「导入 .azpkg」→ pick the file (the backend extracts, runs the same R1–R7 contract gate, drops the package into the packages root and materializes its preset workflows). Fallback without the desktop shell: unzip the `.azpkg` and put the extracted root-level files into `<install-dir>\node-packages\<id>\`, then restart or rescan.

## Automation

The installed app exposes a `GET /api/health` endpoint intended for local Agent integration. It reports an `automation` field with the MCP endpoint and a local token; treat that token as sensitive and keep the endpoint bound to the local machine.

| Endpoint | Purpose |
|---|---|
| `POST /mcp` | MCP transport |
| `GET /api/automation/tools` | Tool listing |
| `POST /api/automation/invoke` | Direct invocation |
| `window.__aziyaAutomation.invoke(command, args)` | Renderer-layer direct control |

Per-package acceptance uses `shell_node_catalog`, `shell_node_add`, `shell_node_update`, `shell_edge_connect`, `shell_verify`, `shell_run`, plus enable/disable and workflow-data retention checks.

## Quality gates

| Command | Check |
|---|---|
| `npm run check:package -- <path>` | Manifest schema, directory/id match, entry points, evaluation-time side effects, 50 MB cap, port whitelist, types/executors consistency. Must print `PACKAGE=OK`. |
| `npm run diff:node` | Definition drift against the compatibility baseline |
| `npm run typecheck` | Full type check |
| `npm test` | Unit tests |
| `npm run dist:parity` | Distribution output consistency |

## Repository layout

```text
src/                 Shell runtime: Electron main/preload, renderer, canvas, engine, gates
node-packages/       Package specification only (README.md + aziya.package.schema.json)
dist-electron/       Electron build configuration and main-process output
build/               Staged runtime assets for installers
data/                Local development workspace data (gitignored)
CLAUDE.md            Project-level constraints for contributors and agents
```

This repository intentionally contains no node implementations. Legacy v1 material is kept outside the public repository for local conversion only; installed builds never register or distribute it. New nodes are v2 packages only.

## Documentation

- [`CLAUDE.md`](CLAUDE.md) — project constraints, boundaries, gates, known traps
- [`node-packages/README.md`](node-packages/README.md) — v2 external package specification
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — contribution workflow
- [`SECURITY.md`](SECURITY.md) — security scope and reporting
- [`CHANGELOG.md`](CHANGELOG.md) — release history

## License

Proprietary. No license file is distributed. Source is published for reference; no reuse, redistribution, or derivative-work rights are granted.
