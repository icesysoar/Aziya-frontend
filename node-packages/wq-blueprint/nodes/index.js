// §7 聚合入口：遍历 nodes/*/register|execute 汇总（数组/键序 = 原集中版顺序，verify 逐字节对齐基线）
import { spec as strategySpec } from "./strategy/register.js";
import { spec as vaultSpec } from "./vault/register.js";
import { spec as pyramidSpec } from "./pyramid/register.js";
import { spec as data_sourceSpec } from "./data-source/register.js";
import { spec as scopeSpec } from "./scope/register.js";
import { spec as hypothesisSpec } from "./hypothesis/register.js";
import { spec as launcherSpec } from "./launcher/register.js";
import { spec as diggingSpec } from "./digging/register.js";
import { spec as gateSpec } from "./gate/register.js";
import { spec as hardenSpec } from "./harden/register.js";
import { spec as repairSpec } from "./repair/register.js";
import { spec as submitSpec } from "./submit/register.js";
import { spec as memorySpec } from "./memory/register.js";
import { spec as alphas_dbSpec } from "./alphas-db/register.js";
import { strategyExec } from "./strategy/execute.js";
import { vaultExec } from "./vault/execute.js";
import { pyramidExec } from "./pyramid/execute.js";
import { dataSourceExec } from "./data-source/execute.js";
import { scopeExec } from "./scope/execute.js";
import { hypothesisExec } from "./hypothesis/execute.js";
import { launcherExec } from "./launcher/execute.js";
import { diggingExec } from "./digging/execute.js";
import { gateExec } from "./gate/execute.js";
import { hardenExec } from "./harden/execute.js";
import { repairExec } from "./repair/execute.js";
import { submitExec } from "./submit/execute.js";
import { memoryExec } from "./memory/execute.js";
import { alphasDbExec } from "./alphas-db/execute.js";
import { ingestExec } from "./alphas-db/ingest.js";
import { wqCapability } from "../shared/spec-shared.js";
const wqStepSpecs = [strategySpec, vaultSpec, pyramidSpec, data_sourceSpec, scopeSpec, hypothesisSpec, launcherSpec, diggingSpec, gateSpec, hardenSpec, repairSpec, submitSpec, memorySpec, alphas_dbSpec];
export const wqCapabilities = wqStepSpecs.map(wqCapability);
export const WQ_NODE_TYPES = wqCapabilities.map((c) => c.type);
export const WQ_NODE_HINTS = Object.fromEntries(wqStepSpecs.map((s) => [s.type, { widgets: Object.keys(s.widgets || {}), ports: [...Object.keys(s.inputs || {}), ...Object.keys(s.outputs || {})] }]));
export const WQ_OUTPUT_MAP = {
    'wq/strategy': { decision: 'decision', stop: 'stop', playbook: 'playbook' },
    'wq/vault': { hits: 'hits', skip: 'skip', read: 'read', candidates: 'candidates' },
    'wq/pyramid': { target_cells: 'target_cells', cell_quotas: 'cell_quotas', budget: 'budget', blocked: 'blocked', matrix: 'matrix', matrix_meta: 'matrix_meta' },
    'wq/data-source': { datasets: 'datasets' },
    'wq/scope': { fields: 'fields', exclude: 'exclude' },
    'wq/hypothesis': { exprs: 'exprs', diversity: 'diversity' },
    'wq/launcher': { batch: 'batch', packets: 'packets', launch_stats: 'launch_stats', rejected: 'rejected', pending: 'pending', ledger: 'ledger', watermark: 'watermark' },
    'wq/digging': { result: 'batch' },
    'wq/gate': { submittable: 'submittable', promising: 'promising', reject: 'reject' },
    'wq/harden': { confirmed: 'confirmed', downgrade: 'downgrade' },
    'wq/repair': { variants: 'variants' },
    'wq/submit': { result: 'result', forbidden: 'forbidden', grid_source: 'grid_source' },
    'wq/memory': { state: 'state_patch', lessons: 'lessons', lessons_structured: 'lessons_structured' },
    'wq/alphas-db': { rows: 'rows', ingested: 'ingested', skipped: 'skipped' },
};
export const WQ_EXECUTORS = {
    'wq/strategy': strategyExec,
    'wq/vault': vaultExec,
    'wq/pyramid': pyramidExec,
    'wq/data-source': dataSourceExec,
    'wq/scope': scopeExec,
    'wq/hypothesis': hypothesisExec,
    'wq/launcher': launcherExec,
    'wq/digging': diggingExec,
    'wq/gate': gateExec,
    'wq/harden': hardenExec,
    'wq/repair': repairExec,
    'wq/submit': submitExec,
    'wq/memory': memoryExec,
    'wq/alphas-db': alphasDbExec,
    'wq/ingest': ingestExec,
};
export { WQ_PLUGIN_ID } from "../shared/spec-shared.js";
export { screenForQueue } from "../shared/expr-gate.js";
