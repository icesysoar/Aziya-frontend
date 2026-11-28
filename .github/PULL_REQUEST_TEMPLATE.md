## Summary

<!-- What changed and why. Keep it short. -->

## Scope

- [ ] Shell runtime (`src/`)
- [ ] External node package (v2)
- [ ] Package specification / gate
- [ ] Build or distribution
- [ ] Documentation only

<!-- Business node implementations do not belong in this repository. -->

## Verification

| Gate | Result |
|---|---|
| `npm run check:package -- <path>` | <!-- PACKAGE=OK / N/A --> |
| `npm run diff:node` | <!-- pass / fail / N/A --> |
| `npm run typecheck` | <!-- pass / fail --> |
| `npm test` | <!-- pass / fail --> |
| `npm run dist:parity` | <!-- pass / fail / N/A --> |

For package changes, also confirm the eight-step acceptance: `shell_node_catalog` → `shell_node_add` → `shell_node_update` → `shell_edge_connect` → `shell_verify` → `shell_run` → disable/enable → workflow data retention.

## Contract changes

- [ ] No type names, port names, output keys, or manifest fields changed
- [ ] Breaking change — major version bump and migration notes included

## Install output

- [ ] No change to what is shipped
- [ ] Changed — described below

<!-- Notes: -->

## Related issues

<!-- Closes #... -->
