// 波 2 / T6 · src/ → node-packages/ 边界渗漏棘轮闸（零依赖，口径对齐 T3 check-dead-code.mjs）。
// 口径：扫描 src/ 下源码（TS/Vue/JS），剥离注释后按「行」计每一处指向 node-packages/ 的路径引用；
// 默认基线 = 当前仓库实测 531 条渗漏按「规范化行内容 → 次数」锁死的多重集合（只许减不许增），
// 与 file:line 解耦，代码搬家/改行号不误判，复制已有渗漏行或新增内容必判红。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCAN_DIR = 'src'
const SOURCE_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs', '.cjs', '.js', '.jsx', '.vue'])
// §7.5 黏菌规则禁扫区：命中即整棵子树跳过，不读不写
const FORBIDDEN_DIRS = new Set(['node_modules', 'out', 'build', '.scratch', '.tmp', '.git'])
const LEAK_PATTERN = /node-packages[/\\]/g

// 棘轮基线：T6 于 HEAD ec0f494（T5 路由拆分前）实测 531 条渗漏的规范化内容多重集合。
// 规范化 = 去首尾空白 + 连续空白归一为单个空格；键为规范化行内容，值为基线出现次数。
// 不得通过放宽口径、扩大豁免或抹掉基线条目来「达标」；只有真实迁移删掉存量渗漏后，
// 才可同步下调对应次数与总阈值。
const BASELINE_COUNTS = Object.freeze({
  // 棘轮基线（2027-01-02 issue #36 重建）：内容级计数 = 实扫全量 545。规则：只记不放宽——只有真实迁移删掉
  // 存量渗漏后，才可同步下调对应次数；新增渗漏必须走「先评审、后记基线」。由 check-boundary-leak --json 实扫生成。
  "'canvas-board.json': 'node-packages/core-file-io/workflows/core-file-io-table.json',": 1,
  "'kb-ingest.json': 'node-packages/workbuddy-workflow/workflows/workbuddy.json',": 1,
  "'my-hello.json': 'node-packages/core-data-table/workflows/core-data-table-upstream.json',": 1,
  "'node-packages/**',": 1,
  "'node-packages/AGENTS.md',": 2,
  "'node-packages/bridge/core/bridge-group-layer.ts',": 2,
  "'node-packages/canvas-board/Board.vue',": 1,
  "'node-packages/comfy/core/comfy-ComfyImagePreview.vue',": 1,
  "'node-packages/registry.json',": 2,
  "'node-packages/task/core/task-run-button.ts',": 1,
  "'node-packages/workbuddy-workflow',": 1,
  "'node-packages/workbuddy-workflow/',": 1,
  "'package-workflow:node-packages/example-node/workflows/my-hello.json',": 1,
  "'package-workflow:node-packages/pure-fn/workflows/date-format.json',": 1,
  "'package-workflow:node-packages/sub-array-filter/workflows/array-filter.json',": 1,
  "'stage1.json': 'node-packages/h6-canonical-nodes/workflows/h6-canonical.json',": 1,
  "'wq.json': 'node-packages/wq-blueprint/workflows/wq.json',": 1,
  "{ id: 'agent', reason: 'S4–S8 基线之后新增的包，不属 34 条基线计划', evidence: 'node-packages/agent 于 2026-12-29 新建；见 .soara-autocode-state.md WAL W1a' },": 1,
  "{ id: 'example-node', reason: '.gitignore 本地端到端样包，不进仓，非基线包', evidence: '.gitignore:39 node-packages/example-node/（2026-12-18 用户裁定）', optional: true },": 1,
  "{ name: 'pkg:common/seed', def: readJson('node-packages/common/node.json') },": 1,
  "{ name: 'pkg:llm-call', def: readJson('node-packages/llm/nodes/llm-call/node.json') },": 1,
  "} from '../node-packages/agent/core/agent-agents.ts'": 1,
  "} from '../node-packages/agent/core/agent-assistant-activity.ts'": 1,
  "} from '../node-packages/agent/core/agent-store.ts'": 1,
  "} from '../node-packages/agent/core/agent-swarm.ts'": 1,
  "} from '../node-packages/agent/core/core-parse-requirement.ts'": 1,
  "} from '../node-packages/chat/core/chat-transcript-view.ts';": 1,
  "} from '../node-packages/comfy/core/comfy-imagegen-artifact.ts'": 1,
  "} from '../node-packages/h6-canonical-nodes/block-appearance.mjs'": 15,
  "} from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 1,
  "} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 7,
  "} from '../node-packages/llm/core/llm-auto-model.ts'": 1,
  "} from '../node-packages/media/core/media-videoio.ts'": 1,
  "} from '../node-packages/net/core/net-ws-protocol.ts'": 1,
  "} from '../node-packages/skill/core/skill-skills.ts'": 1,
  "} from '../node-packages/tool/core/tool-usage.ts'": 1,
  "} from \"../node-packages/chat/core/chat-typed-boundary.ts\"": 1,
  "// 板→本包 server.mjs：经后端路由进程内转交（POST /api/node-packages/<id>/invoke），不经 TCP（2026-12-06 壳补 #1）": 1,
  "<div class=\"alpha-pkgs__notice alpha-pkgs__notice--err\">未通过检查 {{ blockedPkgs.length }} 只 · 修完点 ⟳ 重新扫描 · 规则见 node-packages/PACKAGE-CONTRACT.md</div>": 1,
  "agent = await import('../node-packages/routes/core/routes-agent-state.ts')": 1,
  "await import('../node-packages/bundled-registry.ts')": 1,
  "await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/storage`, { method: 'POST', timeout: 8000, body: { key: String(key || ''), value: value ?? null } })": 1,
  "console.log(` 宿主注入表 → node-packages/host-map.generated.ts（${entries.length} 个键，跳过 node:* ${hostKeys.size - entries.length} 个，其中 Node-only 给空壳 ${stubbed} 个）`)": 1,
  "const { appTools } = await import('../node-packages/agent/core/core-app-tools.ts')": 1,
  "const { runLlmNode } = await import('../node-packages/llm/core/run-llm-graph.ts')": 2,
  "const agentsMd = readRel('node-packages/AGENTS.md')": 1,
  "const boards = fs.readFileSync(path.resolve('node-packages/h6-canonical-nodes/boards.mjs'), 'utf-8')": 1,
  "const canonicalManifest = JSON.parse(read('node-packages/h6-canonical-nodes/package.json'))": 1,
  "const chunkSource = fs.readFileSync(path.join(repo, 'node-packages/util-array-chunk/index.mjs'), 'utf8')": 1,
  "const contract = read('../node-packages/PACKAGE-CONTRACT.md')": 1,
  "const contract = read('node-packages/PACKAGE-CONTRACT.md')": 1,
  "const data = await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/storage?key=${encodeURIComponent(String(key || ''))}`, { method: 'GET', timeout: 8000 }) as { value?: unknown } | null": 1,
  "const doc = JSON.parse(readFileSync(resolve(process.cwd(), 'node-packages/h6-canonical-nodes/workflows/h6-canonical.json'), 'utf8'))": 1,
  "const eng = await import('../node-packages/common/comfy-engine.ts')": 1,
  "const evolutionModule = await import('../node-packages/experience/core/experience-evolution-state.ts')": 1,
  "const fromWq = readFileSync('node-packages/registry.json', 'utf8')": 1,
  "const legacyLayouts = await import('../node-packages/h6-canonical-nodes/preset-styles.mjs')": 1,
  "const llm = readFileSync(resolve(root, 'node-packages/routes/core/routes-llm.ts'), 'utf8')": 1,
  "const m = path.match(/^\\/api\\/node-packages\\/([A-Za-z0-9._-]+)\\/?$/)": 1,
  "const m = path.match(/^\\/api\\/node-packages\\/([A-Za-z0-9._-]+)\\/events$/)": 1,
  "const m = path.match(/^\\/api\\/node-packages\\/([A-Za-z0-9._-]+)\\/invoke$/)": 1,
  "const m = path.match(/^\\/api\\/node-packages\\/([A-Za-z0-9._-]+)\\/storage$/)": 1,
  "const msg = `旧格式节点包已跳过 ${slug}：specVersion 不是 2，请按 node-packages/PACKAGE-CONTRACT.md 迁移后重装（旧包目录未被删除，可直接对照改）`": 1,
  "const occurrences = yml.split(`from: node-packages/${name}`).length - 1": 1,
  "const r = await (restFetch(cfg, '/api/node-packages/import', { method: 'POST', timeout: 60000, body: { file, force, forceBlueprints, allowBlueprintDowngrade: forceBlueprints } }) as Promise<{ ok?: boolean; needsForce?: boolean; id?: string; version?: string; oldVersion?: string; newVersion?: string; downgrade?: boolean; workflows?: number; blueprintErrors?: string[]; blueprintReport?: Array<{ note?: string }>; error?: string }>)": 1,
  "const r = await (restFetch(cfg, `/api/node-packages/${encodeURIComponent(slug)}`, { method: 'DELETE', timeout: 30000 }) as Promise<{ ok?: boolean; error?: string; removedData?: boolean }>)": 1,
  "const raw = JSON.parse(readFileSync(new URL('../node-packages/workbuddy-workflow/workflows/workbuddy.json', import.meta.url), 'utf8'))": 1,
  "const readme = read('node-packages/README.md')": 1,
  "const REAL_WORKBUDDY_DOC = path.join(ROOT, 'node-packages/workbuddy-workflow/workflows/workbuddy.json')": 1,
  "const REAL_WORKBUDDY_DOC = path.resolve('node-packages/workbuddy-workflow/workflows/workbuddy.json')": 2,
  "const realPath = 'C:/Users/Soara/AppData/Local/Programs/Aziya/node-packages/chat-workflow/workflows/chat.json'": 1,
  "const res = await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(pkg)}/invoke`, {": 1,
  "const response = await fetch(apiBase.replace(/\\/+$/, '') + '/api/node-packages/state', {": 1,
  "const response = await fetch(apiBase.replace(/\\/+$/, '') + '/api/node-packages/usage', { headers: { authorization: 'Bearer ' + token } })": 1,
  "const roots = await import('../node-packages/agent/core/agent-state-root.ts')": 1,
  "const routes = read('node-packages/routes/core/routes-workflow.ts')": 1,
  "const routeSrc = fs.readFileSync(path.join(ROOT, 'node-packages/routes/core/routes-workflow.ts'), 'utf-8')": 1,
  "const run = spawnSync(process.execPath, ['src/sys-check-shell-package.ts', `node-packages/${id}`], {": 1,
  "const SCENE = JSON.parse(readFileSync(new URL('../node-packages/workbuddy-workflow/workflows/workbuddy.json', import.meta.url), 'utf8'))": 1,
  "const schema = JSON.parse(read('node-packages/aziya.package.schema.json')) as { description: string; properties: Record<string, unknown> }": 1,
  "const scriptManifest = JSON.parse(read('node-packages/core-script-run/package.json'))": 1,
  "const sessions = await import('../node-packages/session/core/session-sessions-store.ts')": 1,
  "const settings = readFileSync(resolve(root, 'node-packages/routes/core/routes-settings.ts'), 'utf8')": 1,
  "const src = readFileSync(`node-packages/wq-blueprint/nodes/${d}/register.js`, 'utf8')": 1,
  "const src = readFileSync(new URL('../node-packages/workbuddy-workflow/index.mjs', import.meta.url), 'utf8')": 1,
  "const src = stripComments(readSource('node-packages/llm/core/llm-model-select.ts'))": 1,
  "const subgraphs = fs.readFileSync(path.resolve('node-packages/h6-canonical-nodes/subgraphs.mjs'), 'utf-8')": 1,
  "const templateContract = read('../node-packages/_template/my-node/PACKAGE-CONTRACT.md')": 1,
  "const tpl = read('node-packages/_template/my-node/PACKAGE-CONTRACT.md')": 1,
  "const wfModules = import.meta.glob('../node-packages/\\x2a/workflow.json', {": 1,
  "drain: (since = 0) => restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/events?since=${Math.max(0, Number(since) || 0)}`, {": 1,
  "env = await import('../node-packages/routes/core/routes-env.ts')": 1,
  "evidence: '.gitignore:39 node-packages/example-node/（2026-12-18 用户裁定）',": 1,
  "evidence: 'node-packages/agent 于 2026-12-29 新建；见 .soara-autocode-state.md WAL W1a',": 1,
  "expect(before['node-packages/alpha/package.json']).toBeDefined()": 1,
  "expect(readRel('node-packages/PACKAGE-CONTRACT.md')).toMatch(/契约版本：`contract-11`/)": 1,
  "expect(search.source).toContain('node-packages/tool/core/tool-searchbar.ts#AnSearch')": 1,
  "expect(sec).toMatch(/from:\\s*node-packages\\/_template/)": 2,
  "expect(sec).toMatch(/to:\\s*node-packages\\/_template/)": 2,
  "expect(src).not.toMatch(/node-packages\\/|\\.\\.\\/|\\bfrom ['\"](?!\\.)/)": 1,
  "expect(yml).toContain(`from: node-packages/${name}`)": 1,
  "expect(yml).toContain(`to: node-packages/${name}`)": 1,
  "experience = await import('../node-packages/routes/core/routes-experience.ts')": 1,
  "export { AnSearch } from '../node-packages/tool/core/tool-searchbar.ts'": 1,
  "export { ProviderModelSelect } from '../node-packages/llm/core/llm-model-select.ts'": 1,
  "for (const b of rep.blocked) { console.error(`[main] 契约阻断 ${b.slug}：${b.errors.slice(0, 3).join('；')}${b.errors.length > 3 ? ` 等 ${b.errors.length} 项` : ''}（规则见 node-packages/PACKAGE-CONTRACT.md）`); addExecutionLog({ type: '包', level: 'error', message: `契约阻断 ${b.slug}：${b.errors.slice(0, 3).join('；')}${b.errors.length > 3 ? ` 等 ${b.errors.length} 项` : ''}（规则见 node-packages/PACKAGE-CONTRACT.md）` }) }": 1,
  "fs.copyFileSync(path.resolve('node-packages/PACKAGE-CONTRACT.md'), path.join(dir, 'PACKAGE-CONTRACT.md'))": 1,
  "if (!check.ok) throw new Error(`契约未通过（node-packages/PACKAGE-CONTRACT.md）—— 打包中止：\\n ${check.errors.join('\\n ')}`)": 1,
  "if (!check.ok) throw new Error(`契约未通过（node-packages/PACKAGE-CONTRACT.md）：\\n ${check.errors.join('\\n ')}`)": 1,
  "if (config.httpBase) return config.httpBase.replace(/\\/+$/, '') + `/api/node-packages/file/${encodeURIComponent(slug)}/${encoded}`": 1,
  "if (path === '/api/node-packages/import' && method === 'POST') {": 1,
  "import '../node-packages/stock/core/core-container-executor.ts';": 1,
  "import { adaptExecutor } from '../node-packages/wq-blueprint/shared/adapt.js'": 1,
  "import { adoptDiskPackages, registerAllPackages } from '../node-packages/index.ts'": 1,
  "import { AGENT_LIMITED_FIELDS, AGENT_TEXT_LIMITS, checkAgentText } from '../node-packages/agent/core/agent-profile-limits.ts'": 1,
  "import { AGENT_LIMITED_FIELDS, checkAgentText } from '../node-packages/agent/core/agent-profile-limits.ts'": 1,
  "import { agentConfigGet } from '../node-packages/agent/core/agent-agents.ts'": 1,
  "import { agentConfigGet, agentTakeoverInbound, agentTakeoverOutbound, agentTakeoverReply } from '../node-packages/agent/core/agent-agents.ts'": 1,
  "import { agentConfigPut } from '../node-packages/agent/core/agent-agents.ts'": 1,
  "import { agentCreate } from '../node-packages/agent/core/agent-agents.ts'": 1,
  "import { agentOps } from '../node-packages/agent/core/agent-op-status.ts';": 1,
  "import { agentPageOps, agentLocalActivity } from '../node-packages/agent/core/agent-op-status.ts'": 1,
  "import { AnSearch } from '../node-packages/tool/core/tool-searchbar.ts'": 2,
  "import { askWebModel, webModelRegistration, webModelPlatformOfAgentId } from '../node-packages/net/core/net-web-model-bridge.ts'": 1,
  "import { assembleRunners, missingTypesInGraph } from '../node-packages/task/core/task-run-surface.ts'": 6,
  "import { AUTO_PROVIDER_ID } from '../node-packages/llm/core/llm-auto-model.ts';": 1,
  "import { AUTOMATION_ACTIONS } from '../node-packages/automation/core/automation-actions.ts'": 3,
  "import { avatarLetterFor, isAvatarImage, resolveAvatarSrc } from '../node-packages/agent/core/agent-avatar.ts'": 2,
  "import { BACKEND_CALL_DEADLINE_MS } from '../node-packages/tool/core/tool-registry.ts'": 1,
  "import { blockAppearanceOf, normalizeBlockAppearance } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'": 1,
  "import { blockingOthers } from '../node-packages/task/core/task-ledger.ts'": 1,
  "import { BROWSER_SELFTEST_LAB_HTML } from '../node-packages/net/core/net-browser-selftest-lab.ts'": 1,
  "import { buildAgentPersonaPrompt } from '../node-packages/agent/core/agent-persona.ts'": 1,
  "import { buildAgentPersonaPrompt, clearAgentPersonaCache } from '../node-packages/agent/core/agent-persona.ts'": 1,
  "import { buildBoardView } from '../node-packages/routes/core/routes-tasks.ts'": 1,
  "import { buildLandingBatch } from '../node-packages/wq-blueprint/shared/alpha-landing.js'": 3,
  "import { buildMemorySummaryPrompt, parseMemorySummary, hasActionItem, channelMemoryTag } from '../node-packages/memory/core/memory-summary.ts'": 1,
  "import { buildPersonalityDriftSection } from '../node-packages/memory/core/memory-personality-state-core.ts'": 1,
  "import { callLlmForGroupCompact } from '../node-packages/agent/core/core-group-compact-llm.ts'": 1,
  "import { calloutIconHtml } from '../node-packages/kb/core/kb-callout-icons.ts'": 1,
  "import { capabilities, getRunState, pagesUsingType, runNode, runWorkflow } from '../node-packages/task/core/task-run-surface.ts'": 1,
  "import { cellAddr } from '../node-packages/kb/core/kb-table.ts'": 1,
  "import { ChatSocket } from '../node-packages/net/core/net-ws.ts'": 1,
  "import { checkChatModelAvailable } from '../node-packages/llm/core/llm-providers.ts'": 1,
  "import { checkMediaUrl } from '../node-packages/net/core/net-mcp-ssrf-gate.ts'": 1,
  "import { clearCanvasTokens } from '../node-packages/common/canvas-tokens.ts'": 1,
  "import { clearCanvasTokens } from '../node-packages/common/canvas-tokens.ts';": 1,
  "import { collectHistoryOutputs, collectHistoryOutputsWithNode } from '../node-packages/comfy/core/comfy-media-run.ts'": 1,
  "import { COMFY_SCALAR_TO_PORT } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts';": 1,
  "import { comfyDirPlan } from '../node-packages/comfy/core/comfy-dir-plan.ts'": 1,
  "import { comfyStatus, startComfy, stopComfy, adoptOrCleanStaleRecord, registerComfyExitCleanup, recordedComfyUpstream } from '../node-packages/comfy/core/comfy-runtime.ts'": 1,
  "import { comfyViewUrl, type ComfyImageRef } from '../node-packages/comfy/core/comfy-media-url.ts';": 1,
  "import { compileAppearanceCss } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'": 1,
  "import { COMPOSER_CONTROL_IDS, COMPOSER_SLOT_IDS } from '../node-packages/h6-canonical-nodes/block-appearance.mjs'": 1,
  "import { contentTypeByExt } from '../node-packages/net/core/net-content-type.ts'": 2,
  "import { createAutoCompaction } from '../node-packages/agent/core/core-auto-compaction.ts'": 1,
  "import { createBoardStore } from '../node-packages/h6-canonical-nodes/boards.mjs'": 1,
  "import { createBoardStore, createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'": 1,
  "import { createComfyWsBridge } from '../node-packages/comfy/core/comfy-ws-proxy.ts'": 1,
  "import { createEvolutionRunner } from '../node-packages/experience/core/experience-evolution-state.ts'": 1,
  "import { createH6Boards } from '../node-packages/h6-canonical-nodes/boards.mjs'": 5,
  "import { createKbLlmTargetService } from '../node-packages/kb/core/kb-llm-target-service.ts'": 1,
  "import { createLlmRuntime, clearContextLimitCache } from '../node-packages/llm/core/llm-runtime.ts'": 1,
  "import { createMemoryBackup } from '../node-packages/memory/core/memory-backup.ts'": 1,
  "import { createTakeoverStore, unansweredNoteText } from '../node-packages/takeover/core/takeover.ts'": 1,
  "import { createTickerGenerate, pickExpertMember } from '../node-packages/bridge/core/core-scheduler.ts'": 1,
  "import { createWsServer } from '../node-packages/net/core/net-ws-server.ts'": 1,
  "import { DATA_TABLE_DEF } from '../node-packages/core-data-table/index.mjs'": 4,
  "import { DATA_TABLE_DEF, register as registerDataTable } from '../node-packages/core-data-table/index.mjs'": 2,
  "import { DEFAULT_KV_BYTES_PER_TOKEN } from '../node-packages/llm/core/llm-llama-inproc-protocol.ts'": 1,
  "import { DEFAULT_LOCAL_CONTEXT_TOKENS } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { DEFAULT_TASK_PATHS } from '../node-packages/task/core/task-store.ts'": 1,
  "import { depsCheckerOf } from '../node-packages/comfy/core/comfy-deps-check.ts'": 1,
  "import { deriveAgentId, englishNameOfAgentDoc } from '../node-packages/agent/core/agent-id.ts'": 1,
  "import { driftPersonality, readPersonality } from '../node-packages/memory/core/memory-personality-store.ts'": 1,
  "import { dropChannelPhones, dropMemberPhones } from '../node-packages/net/core/net-phone-sessions.ts'": 1,
  "import { evalScript } from '../node-packages/core-script-run/script-eval.mjs'": 1,
  "import { evictExternalLlamaServers, unloadOllamaModels, restoreEvicted, type EvictedServer } from '../node-packages/llm/core/llm-vram-guard.ts'": 1,
  "import { executeAppearanceControl, APPEARANCE_CONTROL_DEF } from '../node-packages/core-appearance-control/index.mjs'": 1,
  "import { EXECUTOR_MAP } from '../node-packages/executor-loader.ts'": 7,
  "import { EXECUTOR_MAP, ALPHA_NODES } from '../node-packages/executor-loader.ts'": 1,
  "import { fetchAgentPersona, type AgentPersona } from '../node-packages/agent/core/agent-persona.ts'": 1,
  "import { FILE_READ_DEF, FILE_WRITE_DEF, register as registerFileIo } from '../node-packages/core-file-io/index.mjs'": 1,
  "import { findChatInputNode, findChatTerminalNode } from '../node-packages/chat/core/chat-node-lookup.ts'": 1,
  "import { findSkillDocInRoot } from '../node-packages/skill/core/skill-store.ts'": 1,
  "import { forwardComfyProxy, comfyUpstreamBase, resolveComfyUpstream, clearComfyUpstreamCache, looksLikeComfy } from '../node-packages/comfy/core/comfy-proxy.ts'": 1,
  "import { frameError } from '../node-packages/llm/core/llm-error-data.ts';": 1,
  "import { generateWebModelReply as buildWebModelMemberReply } from '../node-packages/net/core/net-web-model-member.ts'": 1,
  "import { getProvidersSummary } from '../node-packages/llm/core/llm-providers.ts'": 1,
  "import { getProvidersSummary, saveProviderConfig, testProvider, fetchModels, getModelRoles, saveModelRoles, getApiKey } from '../node-packages/llm/core/llm-providers.ts';": 1,
  "import { guardExecutor } from '../node-packages/takeover/core/takeover-permissions.ts';": 1,
  "import { H6_APPEARANCE_MODULES } from '../node-packages/h6-canonical-nodes/appearance-modules.mjs'": 7,
  "import { H6_ATOM_DEFS } from '../node-packages/h6-canonical-nodes/atoms.mjs'": 1,
  "import { H6_ATOM_DEFS, H6_ATOM_TYPES } from '../node-packages/h6-canonical-nodes/atoms.mjs'": 2,
  "import { H6_ATOM_TYPES } from '../node-packages/h6-canonical-nodes/atoms.mjs'": 1,
  "import { H6_MODULE_SPECS } from '../node-packages/h6-canonical-nodes/modules.mjs'": 1,
  "import { h6ComposerSubgraph, h6SessionListSubgraph, h6ConversationSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 1,
  "import { h6ConversationSubgraph, h6SessionListSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 1,
  "import { h6SessionListSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 1,
  "import { h6SessionListSubgraph, H6_SESSION_LIST_APPEARANCE } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 2,
  "import { h6SessionListSubgraph, h6ConversationSubgraph, h6ComposerSubgraph, h6ContextSubgraph } from '../node-packages/h6-canonical-nodes/subgraphs.mjs'": 3,
  "import { handleAgentRoutes, wakeTakeoverWaiters } from '../node-packages/routes/core/routes-agents.ts'": 1,
  "import { handleAgentStateRoutes } from '../node-packages/routes/core/routes-agent-state.ts'": 1,
  "import { handleComfyEngineRoutes } from '../node-packages/routes/core/routes-comfy-engine.ts'": 1,
  "import { handleEnvRoutes } from '../node-packages/routes/core/routes-env.ts'": 1,
  "import { handleExperienceRoutes } from '../node-packages/routes/core/routes-experience.ts'": 1,
  "import { handleHdaParmRoutes } from '../node-packages/routes/core/routes-hda-parm.ts'": 2,
  "import { handleLlmRoutes } from '../node-packages/routes/core/routes-llm.ts'": 1,
  "import { handleNodePackageRoutes } from '../node-packages/routes/core/routes-node-packages.ts'": 1,
  "import { handleOauthPluginRoutes } from '../node-packages/routes/core/routes-settings.ts'": 1,
  "import { handlePanelRoutes } from '../node-packages/routes/core/routes-panel.ts'": 1,
  "import { handleProviderProbeRoutes, handleMirrorRoutes, handleProvidersWiringRoutes, handleOauthPluginRoutes } from '../node-packages/routes/core/routes-settings.ts'": 1,
  "import { handleProvidersWiringRoutes } from '../node-packages/routes/core/routes-settings.ts'": 1,
  "import { handleRunRoutes } from '../node-packages/routes/core/routes-run.ts'": 1,
  "import { handleSessionRoutes } from '../node-packages/routes/core/routes-sessions.ts'": 1,
  "import { handleShellBrowserRoutes } from '../node-packages/routes/core/routes-shell-browser.ts'": 1,
  "import { handleSkillRoutes } from '../node-packages/routes/core/routes-skills.ts'": 1,
  "import { handleVerifyRoutes } from '../node-packages/routes/core/routes-verify.ts'": 1,
  "import { handleVoiceRoutes } from '../node-packages/routes/core/routes-voice.ts'": 1,
  "import { handleWorkflowMetaRoutes } from '../node-packages/routes/core/routes-workflow.ts'": 3,
  "import { handleWorkflowMetaRoutes, handleNodeCrudRoutes } from '../node-packages/routes/core/routes-workflow.ts'": 1,
  "import { hasTakeoverOutbound, isTakenOver, takeoverOf } from '../node-packages/agent/core/agent-takeover.ts'": 1,
  "import { heldTakeover } from '../node-packages/takeover/core/takeover-credential.ts'": 1,
  "import { hydrateSkills } from '../node-packages/skill/core/skill-skills.ts'": 1,
  "import { identityText } from '../node-packages/agent/core/agent-identity.ts'": 1,
  "import { importTypeForComfyClass, importedWidgetValues, pickReplicaFamily } from '../node-packages/comfy/core/comfy-import-types.ts';": 1,
  "import { installJobPersistence } from '../node-packages/task/core/task-job-persistence.ts'": 1,
  "import { installSessionCardHost, deliverToSessionCard, noteRoundStarted, noteRoundEnded } from '../node-packages/session/core/session-card.ts'": 1,
  "import { isChatInputBlock, isChatTerminalBlock } from '../node-packages/chat/core/chat-node-lookup.ts';": 1,
  "import { isGroupBoard } from '../node-packages/bridge/core/bridge-board-scope.ts'": 1,
  "import { isNodeOperating } from '../node-packages/agent/core/composable-use-assistant-activity.ts';": 1,
  "import { isTakenOver, takeoverSummary, formatTakeoverRemaining, type TakeoverBearer } from '../node-packages/agent/core/agent-takeover.ts'": 1,
  "import { jobAppend, jobMark, drainJobNotices } from '../node-packages/task/core/task-jobs-registry.ts'": 1,
  "import { jobAppend, jobMark, jobRegister } from '../node-packages/task/core/task-jobs-registry.ts'": 1,
  "import { KB_ASSET_EXT_BY_KIND } from '../node-packages/kb/core/kb-asset-kinds.ts'": 1,
  "import { KB_LLM_MAX_TOKENS } from '../node-packages/kb/core/kb-llm-target.ts'": 1,
  "import { kbAssetKindOf } from '../node-packages/kb/core/kb-asset-kinds.ts'": 1,
  "import { kbSharesFile, loadKbShares, shareGrantsFor } from '../node-packages/kb/core/kb-shares.ts'": 1,
  "import { killTree, pidCommandLine } from '../node-packages/comfy/core/comfy-runtime.ts'": 1,
  "import { kindLabel, originLabel, MIN_EVIDENCE_LESSON, MIN_EVIDENCE_RECIPE } from '../node-packages/experience/core/experience-core.ts'": 1,
  "import { kindOfError } from '../node-packages/llm/core/llm-error-data.ts'": 1,
  "import { kindOfError } from '../node-packages/llm/core/llm-error-data.ts';": 1,
  "import { KNOWN_PLATFORMS, PLATFORM_LABELS } from '../node-packages/session/core/session-key.ts'": 1,
  "import { kvBytesPerTokenOfFile, ggufContextLengthOfFile, planLocalContext } from '../node-packages/llm/core/llm-gguf-meta.ts'": 1,
  "import { listMediaWorkflows, runMediaWorkflow, type MediaRunDeps, type MediaPageDoc } from '../node-packages/comfy/core/comfy-media-run.ts'": 1,
  "import { listSchedules, getSchedule, createSchedule, updateSchedule, deleteSchedule } from '../node-packages/task/core/task-schedule-store.ts'": 1,
  "import { listSkills } from '../node-packages/skill/core/skill-skills.ts'": 1,
  "import { LLAMA_DEFAULT_PORT, llamaBaseUrl } from '../node-packages/llm/core/llm-llama-runtime.ts'": 1,
  "import { llamaIdleSeconds, LLAMA_IDLE_DEFAULT_MINUTES, LLAMA_IDLE_MIN_MINUTES, LLAMA_IDLE_MAX_MINUTES } from '../node-packages/llm/core/llm-llama-idle-policy.ts'": 1,
  "import { LlamaInproc } from '../node-packages/llm/core/llm-llama-inproc.ts'": 1,
  "import { loadChannelsFrom, createChannelFlusher } from '../node-packages/bridge/core/bridge-channels-store.ts'": 1,
  "import { loadComfySettings, persistComfySettings, type ComfySettingsDoc } from '../node-packages/comfy/core/comfy-settings.ts'": 1,
  "import { loadKbDocs, writeKbDoc, removeKbDoc, safeKbFilename } from '../node-packages/kb/core/kb-knowledge-store.ts'": 1,
  "import { loadOrSeedState, persistState, cleanTmpRemnants, docBackedIndex } from '../node-packages/memory/core/memory-state-store.ts'": 1,
  "import { loadRunRecords, outputsText, RUN_RECORDS_STORAGE_KEY, type RunRecord, type RunNodeRecord } from '../node-packages/task/core/task-run-records.ts'": 1,
  "import { loadSkillsFrom, writeSkillState } from '../node-packages/skill/core/skill-store.ts'": 1,
  "import { loadUserMemory, persistUserMemory, normalizeUserMemoryEntry, normalizeMemoryContent, MAX_USER_MEMORY_ENTRIES } from '../node-packages/memory/core/core-user-memory-store.ts'": 1,
  "import { makeAssertExecutor } from '../node-packages/verify-assert/assert-engine.ts'": 1,
  "import { makeAutomationExecutor } from '../node-packages/automation/core/automation-executors.ts'": 1,
  "import { makeTrustExecutor } from '../node-packages/verify-trust/trust-engine.ts'": 1,
  "import { marketItemsFromRegistry } from '../node-packages/stock/core/stock-market.ts'": 1,
  "import { marketItemsFromRegistry } from '../node-packages/stock/core/stock-market.ts';": 1,
  "import { maskApiKey } from '../node-packages/net/core/net-api-credentials.ts'": 1,
  "import { matchSpecOf } from '../node-packages/bridge/core/bridge-group-switch-match.ts';": 2,
  "import { MAX_MEMORY_ENTRIES, normalizeMemoryEntry, loadMemory, persistMemory, nextMemoryEntrySeq, setDeepDistillExecutor } from '../node-packages/memory/core/memory-file-store.ts'": 1,
  "import { MODEL_ROLES, MODEL_ROLE_LABEL, MODEL_ROLE_HINT } from '../node-packages/llm/core/llm-model-roles.ts';": 1,
  "import { modelGroupsFromSummary, providerScopeOf, providerNeedsApiKey, splitModelSources } from '../node-packages/llm/core/llm-provider-models.ts';": 1,
  "import { modelGroupsFromSummary, type ModelGroup } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { modelGroupsFromSummary, type ProviderViewLike } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { NOOP_ALERT_CYCLES } from '../node-packages/experience/core/core-staleness-core.ts'": 1,
  "import { normalizeRoleMapping, resolveRoleModel } from '../node-packages/llm/core/llm-model-roles.ts'": 1,
  "import { normalizeTag, WIKI_LINK_RE, parseWikiTarget } from '../node-packages/kb/core/kb-links.ts'": 1,
  "import { originAllowed, tokenFromRequest, tokenMatches } from '../node-packages/net/core/net-request-guard.ts'": 1,
  "import { PART_PRESETS, resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'": 1,
  "import { PART_PRESETS, resolveBoardStyle, mixOf } from '../node-packages/h6-canonical-nodes/parts.mjs'": 1,
  "import { pickAutoModel } from '../node-packages/llm/core/llm-auto-model.ts'": 1,
  "import { PRESET_IDS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 3,
  "import { PRESET_IDS, PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 1,
  "import { PRESET_IDS, presetStyleOf } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 1,
  "import { PRESET_LAYOUTS } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 2,
  "import { PRESET_STYLES } from '../node-packages/h6-canonical-nodes/preset-styles.mjs'": 2,
  "import { protocolOptionsFor, normalizeProtocol, isApiWhitelisted } from '../node-packages/llm/core/llm-provider-apis.ts';": 1,
  "import { ProviderModelSelect } from '../node-packages/llm/core/llm-model-select.ts'": 2,
  "import { providerModelsOf, normalizeProviderBaseUrl, providerScopeOf, isBuiltinLlamaProvider, explicitContextOf, parseTokenField } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { proxyWithAutostart } from '../node-packages/comfy/core/comfy-autostart.ts'": 1,
  "import { pushSteering, drainSteering, type SteeringItem } from '../node-packages/agent/core/core-steering-bus.ts'": 1,
  "import { readKbVisibleDoc, runKbToolSearch } from '../node-packages/kb/core/kb-knowledge-runtime.ts'": 1,
  "import { readWqState, writeWqState, createEmptyWqState, WQ_STATE_KEY } from '../node-packages/wq-blueprint/shared/state.js'": 1,
  "import { recordCapsuleRouting } from '../node-packages/experience/core/experience-capsule-routing-store.ts'": 1,
  "import { recordExperience } from '../node-packages/experience/core/experience-store.ts'": 1,
  "import { recordGeneSamples } from '../node-packages/experience/core/experience-gene-stats-store.ts'": 1,
  "import { register } from '../node-packages/h6-canonical-nodes/index.mjs'": 6,
  "import { register as registerCanonical } from '../node-packages/h6-canonical-nodes/index.mjs'": 14,
  "import { register as registerCanonicalSync } from '../node-packages/h6-canonical-nodes/index.mjs'": 1,
  "import { register as registerScript } from '../node-packages/core-script-run/index.mjs'": 2,
  "import { register as registerWorkbuddy } from '../node-packages/workbuddy-workflow/index.mjs'": 2,
  "import { registerAllPackages, syncHiddenNodeTypes, bundledTableAdopted } from '../node-packages/index.ts';": 1,
  "import { registerAppBridgeHost } from '../node-packages/agent/core/core-app-tools.ts'": 1,
  "import { registerAppShellHost } from '../node-packages/agent/core/core-app-tools.ts'": 1,
  "import { registerAutomationExecutors } from '../node-packages/automation/core/automation-executors.ts'": 1,
  "import { registerComfyPortTypes } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts'": 1,
  "import { registerComfyPortTypes } from '../node-packages/comfy/core/comfy-comfyui-port-types.ts';": 1,
  "import { registerDataStoreHost } from '../node-packages/agent/core/core-store-tools.ts'": 1,
  "import { registerKbToolHost } from '../node-packages/kb/core/kb-tool.ts'": 1,
  "import { registerMediaRunHost } from '../node-packages/media/core/media-tools.ts'": 1,
  "import { registerMemoryHandler, runMemoryAction, runUserMemoryAction } from '../node-packages/memory/core/memory-tool.ts'": 1,
  "import { registerPageCommandHost } from '../node-packages/agent/core/core-page-tools.ts'": 1,
  "import { registerScheduleHost } from '../node-packages/task/core/task-schedule-dsh-tools.ts'": 1,
  "import { registerSelfProfileHandler } from '../node-packages/agent/core/core-self-profile-tool.ts'": 1,
  "import { registerSubagentJobHost, resolvePresetAgent } from '../node-packages/agent/core/agent-subagent-job-tool.ts'": 1,
  "import { registerTaskBoardHost } from '../node-packages/task/core/task-tools.ts'": 1,
  "import { registerTeamTaskStoreHost } from '../node-packages/agent/core/agent-team-task-tools.ts'": 1,
  "import { rekeySeedAgents, ensureEnglishNames } from '../node-packages/agent/core/agent-rename.ts'": 1,
  "import { relayCandidates, type RelayCandidate } from '../node-packages/voice/core/voice-relay.ts'": 1,
  "import { resolveBoardStyle } from '../node-packages/h6-canonical-nodes/parts.mjs'": 3,
  "import { resolveChatModel } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { restFetch } from '../node-packages/net/core/net-rest.ts'": 17,
  "import { restFetch } from '../node-packages/net/core/net-rest.ts';": 1,
  "import { restWriteGuard } from '../node-packages/net/core/net-rest-write-guard.ts'": 2,
  "import { runDailySweep } from '../node-packages/memory/core/memory-governance.ts'": 1,
  "import { runFileRead, runFileWrite, buildWriteContent } from '../node-packages/core-file-io/file-io-model.mjs'": 1,
  "import { safeKbFilename } from '../node-packages/kb/core/kb-knowledge-store.ts'": 1,
  "import { scanComfyInputs } from '../node-packages/comfy/core/comfy-inputs.ts'": 1,
  "import { scanComfyModels, resolveComfyRoot, defaultComfyRoot, filesForType, splitLlmFiles, COMFY_MODEL_TYPES } from '../node-packages/comfy/core/comfy-models.ts'": 1,
  "import { scanModelsAvailable, resolveModelFile, resolveLlamaGguf, llamaGgufCatalog, llamaNameMatchesModelFile, foldServedModelId, listStoreContents, adoptIntoStore, adoptMany, ourModelsRoot, extraModelRoots, modelRootsOf, dirListOf, gpuTotalBytes } from '../node-packages/llm/core/llm-model-store.ts'": 1,
  "import { scopeBlockCss } from '../node-packages/h6-canonical-nodes/boards.mjs'": 1,
  "import { scopeTabsOf } from '../node-packages/llm/core/llm-provider-models.ts'": 1,
  "import { SCRIPT_RUN_DEF } from '../node-packages/core-script-run/index.mjs'": 2,
  "import { sealSecret, openSecret, loadOrCreateMasterKey } from '../node-packages/takeover/core/takeover-credential-envelope.ts'": 1,
  "import { setAgentRoots } from '../node-packages/agent/core/agent-state-root.ts'": 1,
  "import { setAgentSkillScope, skillPromptFromNames } from '../node-packages/skill/core/skill-skills.ts'": 1,
  "import { setInstructionSource } from '../node-packages/agent/core/core-instruction-bus.ts'": 1,
  "import { setJobNoticeSource } from '../node-packages/task/core/task-job-notice-bus.ts'": 1,
  "import { setTaskPlanLlmExecutor } from '../node-packages/task/core/task-plan-actions.ts'": 1,
  "import { setVoiceModelSettingsReader } from '../node-packages/voice/core/voice-model-dir.ts'": 1,
  "import { startBridgeAdapters } from '../node-packages/bridge/core/bridge-senders.ts'": 1,
  "import { startScheduler } from '../node-packages/automation/core/automation-scheduler.ts'": 1,
  "import { startScheduleTick } from '../node-packages/task/core/task-schedule-service.ts'": 1,
  "import { startTakeoverCloseout } from '../node-packages/takeover/core/takeover-closeout.ts'": 1,
  "import { syncLedgerAndBoard, editBoardCard, editBoardVision, moveBoardCard, undoBoardMove } from '../node-packages/task/core/task-board-store.ts'": 1,
  "import { TAKEOVER_TONES } from '../node-packages/takeover/core/takeover.ts'": 1,
  "import { takeoverShouldDivert } from '../node-packages/takeover/core/takeover-modes.ts'": 2,
  "import { toolCatalog, toolCatalogGroups } from '../node-packages/tool/core/tool-catalog.ts'": 1,
  "import { toToolCallRecord, orderedToolCalls, type TrajectoryTurn, type ToolCallRecord } from '../node-packages/tool/core/tool-call-record.ts'": 1,
  "import { useAgentStore } from '../node-packages/agent/core/agent.ts'": 4,
  "import { useAssistantActivity } from '../node-packages/agent/core/composable-use-assistant-activity.ts'": 1,
  "import { useBoardRun } from '../node-packages/common/board-run.ts'": 1,
  "import { useChatQueueStore } from '../node-packages/chat/core/chat-queue-store.ts'": 1,
  "import { useChatQueueStore } from \"../node-packages/chat/core/chat-queue-store.ts\"": 1,
  "import { useGroupChatStore } from '../node-packages/bridge/core/bridge-group-chat-store.ts'": 1,
  "import { useOrchestration } from '../node-packages/agent/core/composable-use-orchestration.ts'": 1,
  "import { userMessageForRun, inputSeedsForRun } from '../node-packages/task/core/task-user-input-draft.ts';": 1,
  "import { useRunReadiness } from '../node-packages/task/core/composable-use-run-readiness.ts'": 1,
  "import { useSessionStore } from '../node-packages/session/core/session-store.ts'": 1,
  "import { useSessionStore, deliverToSession, createSessionForAgent, findAgentSessionId, upsertTakeoverTurn, takeoverTurnFields, setStaleTurnSweepHandler } from '../node-packages/session/core/session-store.ts'": 1,
  "import { useWiredInputs } from '../node-packages/ui-composables/core/composable-use-wired-inputs.ts'": 1,
  "import { VaultSelect } from '../node-packages/kb/core/kb-vault-select.ts'": 1,
  "import { verifyGeneViaChain, recordGeneHit } from '../node-packages/experience/core/experience-genes.ts'": 1,
  "import { WEB_MODEL_PAGE_SCRIPT } from '../node-packages/net/core/net-web-model-adapters.ts'": 1,
  "import { WORKFLOW_ROLE_CHOICES, ownedFromConfig, roleForPage, workflowsIndex, type WorkflowSummary } from '../node-packages/agent/core/agent-workflows.ts'": 1,
  "import { workflowReadiness } from '../node-packages/task/core/task-run-readiness.ts'": 6,
  "import { workToolsOf } from '../node-packages/experience/core/experience-core.ts'": 1,
  "import { wqCapabilities } from '../node-packages/wq-blueprint/nodes/index.js'": 2,
  "import { wqCapability } from '../node-packages/wq-blueprint/shared/spec-shared.js'": 1,
  "import { writeKbAsset, KB_MEDIA_MAX_BYTES, kbAssetCapOf, declaredContentLength, makeUploadCollector } from '../node-packages/kb/core/kb-assets.ts'": 1,
  "import * as wqConfig from '../node-packages/wq-blueprint/lib/adapters/config.js'": 1,
  "import BoardShell from '../node-packages/common/BoardShell.vue'": 2,
  "import GroupLayer, { createGroup } from '../node-packages/bridge/core/bridge-group-layer.ts';": 1,
  "import type { AgentConfig } from '../node-packages/agent/core/agent-agents.ts'": 3,
  "import type { AgentTool } from '../node-packages/tool/core/tool-registry.ts'": 2,
  "import type { AgentTool, ToolExecutionContext } from '../node-packages/tool/core/tool-registry.ts'": 1,
  "import type { AppShellHost, AppStateSnapshot } from '../node-packages/agent/core/core-app-tools.ts'": 1,
  "import type { AssistantActivityState } from '../node-packages/agent/core/composable-use-assistant-activity.ts'": 2,
  "import type { Gene, GeneSourceState } from '../node-packages/experience/core/experience-genes.ts'": 1,
  "import type { GeneCandidate, GeneStat, Capsule, EvolutionEvent, EvolutionStateWithHygiene } from '../node-packages/experience/core/experience.ts'": 1,
  "import type { HygieneReport, StalenessEntry } from '../node-packages/experience/core/core-staleness-core.ts'": 1,
  "import type { LlmErrorKind } from '../node-packages/llm/core/llm-error-data.ts'": 1,
  "import('../node-packages/kb/core/kb-wire.ts').then(({ setKbWireEdgeSource }) => {": 1,
  "import('../node-packages/net/core/net-rest.ts'),": 2,
  "it('不注入过滤时保留原行为（src/ 与 node-packages/ 全收）', () => {": 1,
  "it('node-packages/AGENTS.md 声明的命令条数与真表一致', () => {": 1,
  "return [`R7 包内缺 ${PACKAGE_CONTRACT_FILE}（规则必须随包走：从 <安装目录>/node-packages/ 复制一份到包根）`]": 1,
  "return apiBase.replace(/\\/+$/, '') + `/api/node-packages/file/${encodeURIComponent(slug)}/index.mjs?t=${Date.now()}`": 1,
  "return norm.startsWith('node-packages/example-node/') || norm.startsWith('~/.aziya/')": 1,
  "return restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(slug)}/invoke`, {": 1,
  "skills = await import('../node-packages/routes/core/routes-skills.ts')": 1,
  "source: 'node-packages/tool/core/tool-searchbar.ts#AnSearch',": 1,
  "verify = await import('../node-packages/routes/core/routes-verify.ts')": 1,
  "vi.doMock('../node-packages/net/core/net-rest.ts', () => ({": 1,
  "vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({": 22,
  "vi.mock('../node-packages/llm/core/llm-error-data.ts', () => ({ kindOfError: () => ({ errorKind: 'unknown' }) }))": 3,
  "vi.mock('../node-packages/task/core/task-run-surface.ts', () => ({": 1,
  "voice = await import('../node-packages/routes/core/routes-voice.ts')": 1,
  "void import('../node-packages/geo3d/geo-blender-node.ts')": 1,
})

function normalizeLeakLine(line) {
  return String(line).trim().replace(/\s+/g, ' ')
}

function toBaselineCounts(input) {
  if (input instanceof Map) return input
  if (input && typeof input === 'object' && !Array.isArray(input) && !(input instanceof Set)) {
    return new Map(Object.entries(input).map(([k, v]) => [normalizeLeakLine(k), Number(v)]))
  }
  const counts = new Map()
  for (const item of input ?? []) {
    const key = normalizeLeakLine(item)
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

function parseBaselineFile(text) {
  const counts = new Map()
  for (const raw of text.split(/\r?\n/)) {
    const key = normalizeLeakLine(raw)
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

const DEFAULT_BASELINE = toBaselineCounts(BASELINE_COUNTS)
const DEFAULT_MAX_LEAKS = [...DEFAULT_BASELINE.values()].reduce((a, b) => a + b, 0)

// ---------------- 注释剥离（保留字符串字面量与行号） ----------------

function stripComments(text) {
  let out = ''
  let i = 0
  const n = text.length
  let quote = ''
  let block = false
  let html = false
  while (i < n) {
    const c = text[i]
    const nx = text[i + 1]
    if (quote) {
      out += c
      if (c === '\\' && i + 1 < n) {
        out += nx
        i += 2
        continue
      }
      if (c === quote) quote = ''
      i++
      continue
    }
    if (block) {
      if (c === '*' && nx === '/') { out += '  '; i += 2; block = false; continue }
      out += c === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (html) {
      if (text.startsWith('-->', i)) { out += '   '; i += 3; html = false; continue }
      out += c === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (c === '/' && nx === '/') {
      while (i < n && text[i] !== '\n') { out += ' '; i++ }
      continue
    }
    if (c === '/' && nx === '*') { out += '  '; i += 2; block = true; continue }
    if (c === '<' && text.startsWith('<!--', i)) { out += '    '; i += 4; html = true; continue }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue }
    out += c
    i++
  }
  return out
}

// ---------------- 文件收集与扫描 ----------------

function isForbiddenDir(name) {
  return FORBIDDEN_DIRS.has(name) || name.startsWith('dist')
}

function collectSourceFiles(root) {
  const files = []
  const forbiddenSkipped = []
  const walk = (dir, relDir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name
      const abs = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        if (isForbiddenDir(ent.name)) { forbiddenSkipped.push(rel + '/'); continue }
        walk(abs, rel)
      } else if (ent.isFile() && SOURCE_EXTS.has(path.extname(ent.name)) && !ent.name.endsWith('.d.ts')) {
        files.push(rel)
      }
    }
  }
  const abs = path.join(root, SCAN_DIR)
  if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) walk(abs, SCAN_DIR)
  files.sort()
  forbiddenSkipped.sort()
  return { files, forbiddenSkipped }
}

export function checkSrcNodePackagesBoundary(rootDir = REPO_ROOT, options = {}) {
  const root = path.resolve(rootDir)
  const baseline = options.baselineLeaks === undefined ? DEFAULT_BASELINE : toBaselineCounts(options.baselineLeaks)
  const baselineCount = [...baseline.values()].reduce((a, b) => a + b, 0)
  const maxLeaks = options.maxLeaks ?? Math.max(baselineCount, DEFAULT_MAX_LEAKS)
  const { files, forbiddenSkipped } = collectSourceFiles(root)
  const leaks = []
  const leakContents = []
  for (const rel of files) {
    const code = stripComments(fs.readFileSync(path.join(root, rel), 'utf8'))
    const codeLines = code.split('\n')
    const seenLines = new Set()
    for (const m of code.matchAll(LEAK_PATTERN)) {
      let line = 1
      for (let k = 0; k < m.index; k++) if (code[k] === '\n') line++
      const key = `${rel}:${line}`
      if (!seenLines.has(key)) {
        seenLines.add(key)
        leaks.push(key)
        leakContents.push(normalizeLeakLine(codeLines[line - 1] ?? ''))
      }
    }
  }
  const currentCounts = new Map()
  for (const content of leakContents) currentCounts.set(content, (currentCounts.get(content) ?? 0) + 1)
  const locationsOf = (content) => leaks.filter((_, i) => leakContents[i] === content)
  const newLeaks = []
  const removedLeaks = []
  for (const [content, baseCount] of baseline) {
    const cur = currentCounts.get(content) ?? 0
    if (cur > baseCount) newLeaks.push(...locationsOf(content).slice(-(cur - baseCount)).map((loc) => `${loc} | ${content}`))
    else if (cur < baseCount) removedLeaks.push(`${content} x${baseCount - cur}`)
  }
  for (const [content, cur] of currentCounts) {
    if (baseline.has(content)) continue
    newLeaks.push(...locationsOf(content).map((loc) => `${loc} | ${content}`))
  }
  newLeaks.sort()
  removedLeaks.sort()
  const leakingFiles = [...new Set(leaks.map((key) => key.slice(0, key.lastIndexOf(':'))))].sort()
  const pass = newLeaks.length === 0 && leaks.length <= maxLeaks
  return {
    root,
    scannedFiles: files.length,
    forbiddenSkipped,
    leaks,
    leakContents,
    leakingFiles,
    baselineCount,
    maxLeaks,
    newLeaks,
    removedLeaks,
    pass,
    criteria: {
      scanDirs: [SCAN_DIR],
      extensions: [...SOURCE_EXTS],
      excludes: '*.d.ts、符号链接及禁扫区（node_modules/out/build/dist*/.scratch/.tmp/.git）',
      leak: '剥离 //、/* */ 与 <!-- --> 注释后，源码每行内出现 node-packages/ 或 node-packages\\ 路径引用即计 1 条（位置记 file:line，身份取该行规范化内容：去首尾空白 + 连续空白归一为单空格）',
      ratchet: '默认锁定实测规范化内容多重集合；任一内容出现次数超基线（含复制已有渗漏行）或总数超阈值即判红；代码行号/文件搬家不误判，只许减不许增',
    },
  }
}

// ---------------- CLI ----------------

function parseArgs(argv) {
  const opts = { root: REPO_ROOT, maxLeaks: undefined, baselineFile: undefined, json: false, quiet: false }
  const val = (flag) => argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined
  for (const a of argv) {
    if (a === '--check') opts.check = true
    else if (a === '--json') opts.json = true
    else if (a === '--quiet') opts.quiet = true
    else if (a === '--help' || a === '-h') opts.help = true
  }
  if (argv.includes('--root')) opts.root = path.resolve(val('--root') ?? REPO_ROOT)
  else {
    const inline = argv.find((a) => a.startsWith('--root='))
    if (inline) opts.root = path.resolve(inline.slice('--root='.length))
  }
  for (const [flag, key] of [['--max-leaks', 'maxLeaks'], ['--baseline-file', 'baselineFile']]) {
    let raw = val(flag)
    const inline = argv.find((a) => a.startsWith(`${flag}=`))
    if (inline) raw = inline.slice(`${flag}=`.length)
    if (raw !== undefined) opts[key] = raw
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('usage: node scripts/check-boundary-leak.mjs [--check] [--root <dir>] [--baseline-file <file>] [--max-leaks <n>] [--json] [--quiet]')
    return
  }
  const options = {}
  if (opts.baselineFile) options.baselineLeaks = parseBaselineFile(fs.readFileSync(path.resolve(opts.baselineFile), 'utf8'))
  if (opts.maxLeaks !== undefined && /^\d+$/.test(opts.maxLeaks)) options.maxLeaks = Number(opts.maxLeaks)
  const report = checkSrcNodePackagesBoundary(opts.root, options)
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    const verdict = report.pass ? 'BOUNDARY=OK' : 'BOUNDARY=FAIL'
    console.log(`${verdict} 存量渗漏=${report.leaks.length}/${report.maxLeaks} 新增渗漏=${report.newLeaks.length} 渗漏文件=${report.leakingFiles.length} 扫描=${report.scannedFiles} 禁扫跳过=${report.forbiddenSkipped.length}`)
    if (!opts.quiet && !report.pass && report.newLeaks.length) {
      console.log(`NEW_LEAKS (${report.newLeaks.length}):`)
      for (const key of report.newLeaks) console.log(`  - ${key}`)
    }
  }
  if (!report.pass) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
