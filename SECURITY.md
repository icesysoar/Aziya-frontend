# Security policy

## Supported versions

| Version | Supported |
|---|---|
| `0.1.x` | Yes — current development line |

## Reporting a vulnerability

Use GitHub's **private vulnerability reporting** for this repository. Do not open a public issue for a security bug, and do not include exploit details in a public issue, discussion, or pull request.

Include the affected version, reproduction steps, impact, and any suggested mitigation. Reports are reviewed by the repository owner.

## Trust model — read this first

External v2 packages are **user-installed trusted code, not an OS sandbox**. The `permissions` field in a manifest is currently a disclosure and audit surface for future policy work; it is **not** enforced isolation. Installing a package is equivalent to running code from that author with the user's privileges.

Only install packages from sources you trust.

## Boundaries that are enforced

| Area | Boundary |
|---|---|
| Package protocol | `aziya-package://` maps the package root only. `..`, absolute paths, and other roots are rejected. GET only, read-only. Only `.mjs`, `.js`, and `.json` are served; other extensions return 415. |
| Package assets | Relative paths inside the package only. `..`, absolute paths, and symlinks are rejected. Executable types (`.exe`, `.dll`, `.bat`, `.cmd`) are not accepted as static assets. |
| Package size | 50 MB hard cap per package. |
| Evaluation time | `check:package` patches side-effect APIs and compares active handles. Timers, network calls, file writes, or UI at module evaluation fail the gate. |
| Manifest consistency | Directory name must equal `manifest.id`; types registered by `register(ctx)` must match `manifest.types`; server executors must be declared. |
| Installed layout | Node packages live next to the executable in `node-packages/`. Workflows live in the user data root, never in the install directory. |
| Data-root override | `AZIYA_DATA_ROOT` and `AZIYA_PRIVATE_ROOT` must be supplied together; a single value is treated as an incomplete split and rejected. |

## Out of scope

- Sandboxing or privilege reduction for installed packages.
- Validation of package author intent.
- Security of workflows imported from untrusted sources beyond structural validation.

## Disclosure

This repository is public. Source is published for reference only; no reuse rights are granted.
