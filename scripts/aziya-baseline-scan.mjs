/**
 * az-01 baseline scan (A01)
 * Read-only scan of visible Aziya node shell baseline assets:
 *   - built-in executors (src/node-executors.ts)
 *   - built-in core node defs (src/core-nodes.ts)
 *   - node packages under node-packages/ (+ builtin core-nodes + _template)
 *   - workflows: package workflows, top-level user workflows, A00 baseline graphs
 *   - case catalogs for downstream tasks (semantic/cancel/progress/error/layout)
 *
 * Writes docs/aziya-baseline-manifest.json, docs/aziya-baseline-gaps.json,
 * docs/aziya-evidence-template.md. A01 never reads the manifest as input.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const NP = path.join(ROOT, 'node-packages')
const DOCS = path.join(ROOT, 'docs')
const NOW = new Date().toISOString()

function shortCommit() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return 'unknown'
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

// ---------- 1. built-in executors ----------
function scanExecutors() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'node-executors.ts'), 'utf8')
  const start = src.indexOf('export const NODE_EXECUTORS')
  const lines = src.slice(start).split(/\r?\n/)
  const names = []
  let bodyStart = false
  for (const line of lines) {
    if (!bodyStart) {
      if (line.includes('{')) bodyStart = true
      continue
    }
    if (line === '};' || line.startsWith('};')) break
    if (/^\s*(\/\*|\*|\/\/)/.test(line)) continue
    const m = line.match(/^  (?:async\s+)?([^\s:(]+)\s*[:(]/)
    if (m) names.push(m[1].replace(/['"]/g, ''))
  }
  return [...new Set(names)]
}

// ---------- 2. core node defs ----------
function scanCoreDefs() {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'core-nodes.ts'), 'utf8')
  const start = src.indexOf('export const nodeDefs')
  const end = src.indexOf('export default', start)
  const block = src.slice(start, end === -1 ? undefined : end)
  const names = []
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^  ([^\s:'"{}]+):\s*\{/)
    if (m) names.push(m[1])
  }
  return [...new Set(names)]
}

// ---------- 3. packages ----------
const WIP = [
  { path: 'node-packages/registry.json', kind: 'user-wip', note: '壳生成文件，勿手改；A01 只读' },
  { path: 'node-packages/workbuddy-workflow/', kind: 'user-wip', note: '用户 WIP 包（含 wb.* 节点与 workbuddy 工作流），不取样不改动' },
  { path: '还原 Houdini 合并节点逻辑.miora', kind: 'user-wip', note: '用户 WIP 图文件，不读不改不动' },
  { path: 'src/node-chip-progress.test.ts', kind: 'user-wip', note: '用户 WIP 测试文件，不改不提交' },
  { path: 'src/node-alpha-node-layout-fix.css', kind: 'user-wip', note: '用户 WIP 样式文件，不改不提交' },
]
/** H01 复核（D02/D03 后）：真实最小可用包 id（D05 纯函数包 + E01 子图包）；不造假样本、不扩用途 */
const DEFAULT_REAL_PACKAGE_IDS = new Set([
  'pure-fn', 'sub-text-clean', 'sub-json-map', 'sub-array-filter',
  'util-text-stats', 'util-text-case', 'util-text-trim', 'util-text-pad', 'util-text-split', 'util-text-replace',
  'util-json-flatten', 'util-json-merge', 'util-json-diff', 'util-json-sort-keys',
  'util-array-chunk', 'util-array-uniq', 'util-array-sort', 'util-array-group', 'util-array-flatten', 'util-array-range',
  'util-num-clamp', 'util-num-round', 'util-num-stats', 'util-date-diff', 'util-date-add',
  'util-url-build', 'util-base64-codec', 'util-hash-text',
])

function scanPackages() {
  const registry = readJson(path.join(NP, 'registry.json'))
  const regById = new Map((registry.packages || []).map((p) => [p.id, p]))
  const entries = []

  // builtin core-nodes package (installBuiltin('core-nodes'))
  entries.push({
    id: 'core-nodes',
    name: '核心节点包',
    path: 'src/core-nodes.ts',
    kind: 'builtin',
    registered: false,
    version: '1.0.0',
    types: [],
    workflows: [],
    permissions: [],
    server: false,
    wip: false,
    usable: true,
    gapReason: '',
    notes: '壳内置包（installBuiltin），类型来自 core-nodes.nodeDefs，执行器走 NODE_EXECUTORS 回落；几何源缺执行器',
  })

  // flat / workflow packages under node-packages/
  const dirs = fs.readdirSync(NP, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  for (const dir of dirs) {
    if (dir.startsWith('_')) continue
    const abs = path.join(NP, dir)
    const markers = ['package.json', 'workflow.json', 'index.mjs', 'index.ts', 'node.json'].filter((f) => fs.existsSync(path.join(abs, f)))
    if (markers.length === 0) continue
    let pkgJson = null
    if (fs.existsSync(path.join(abs, 'package.json'))) {
      try { pkgJson = readJson(path.join(abs, 'package.json')) } catch { pkgJson = null }
    }
    const wfFiles = []
    if (fs.existsSync(path.join(abs, 'workflows'))) {
      for (const f of fs.readdirSync(path.join(abs, 'workflows')).sort()) {
        if (f.endsWith('.json')) wfFiles.push(`node-packages/${dir}/workflows/${f}`)
      }
    }
    // types: package.json.types > registry.types > node.json names > capability scan
    let types = []
    if (pkgJson && Array.isArray(pkgJson.types)) types = [...pkgJson.types]
    else if (regById.get(dir) && Array.isArray(regById.get(dir).types)) types = [...regById.get(dir).types]
    else if (dir === 'canvas-board') types = ['canvas-board']
    else if (dir === 'common') types = ['common/seed']
    else if (dir === 'latency-probe') types = ['latency.probe']
    else if (dir === 'llm') types = ['LLM调用']
    entries.push({
      id: pkgJson?.id || dir,
      name: pkgJson?.name || dir,
      path: `node-packages/${dir}`,
      kind: pkgJson ? (dir === 'llm' ? 'workflow-package-unregistered' : 'node-package') : 'flat-capability-package',
      registered: regById.has(pkgJson?.id || dir),
      version: pkgJson?.version || (regById.get(dir)?.version) || 'unknown',
      types,
      workflows: wfFiles,
      permissions: pkgJson?.permissions || [],
      server: Boolean(pkgJson?.server),
      markers,
      wip: dir === 'workbuddy-workflow',
      usable: false, // resolved below
      gapReason: '',
      notes: '',
    })
  }

  // template package (not registered / not installed)
  const tplRoot = path.join(NP, '_template')
  if (fs.existsSync(tplRoot)) {
    for (const t of fs.readdirSync(tplRoot).sort()) {
      const abs = path.join(tplRoot, t)
      if (!fs.existsSync(path.join(abs, 'package.json'))) continue
      let pj = null
      try { pj = readJson(path.join(abs, 'package.json')) } catch { pj = null }
      const wfFiles = []
      if (fs.existsSync(path.join(abs, 'workflows'))) {
        for (const f of fs.readdirSync(path.join(abs, 'workflows')).sort()) {
          if (f.endsWith('.json')) wfFiles.push(`node-packages/_template/${t}/workflows/${f}`)
        }
      }
      entries.push({
        id: pj?.id || `_template/${t}`,
        name: pj?.name || `_template/${t}`,
        path: `node-packages/_template/${t}`,
        kind: 'template',
        registered: false,
        version: pj?.version || 'unknown',
        types: Array.isArray(pj?.types) ? [...pj.types] : [],
        workflows: wfFiles,
        permissions: pj?.permissions || [],
        server: Boolean(pj?.server),
        wip: false,
        usable: false,
        gapReason: '模板包（node-packages/_template/my-node），仅供新建包套用，未注册未安装，不作样本',
        notes: 'A02/D02 可参考结构，不得当可用样本直接跑',
      })
    }
  }
  // resolve package-level usability / gapReason (single place, explicit)
  for (const p of entries) {
    if (p.id === 'core-nodes') {
      p.usable = true
      p.gapReason = ''
    } else if (p.id === 'example-node') {
      p.usable = true
      p.gapReason = ''
      p.notes = '本地样板包（.gitignore 忽略）；纯函数 example.hello，可作最小可用样本'
    } else if (DEFAULT_REAL_PACKAGE_IDS.has(p.id)) {
      // H01 复核（D02/D03 后）：D05/E01 落地的真实最小可用包，离线确定性、契约与运行闸 PACKAGE=OK
      p.usable = true
      p.gapReason = ''
      p.notes = 'D02/D03 真实最小可用包（D05/E01 落地）：离线确定性样本；C05b 已完成外观四表显式登记'
    } else if (p.id === 'workbuddy-workflow') {
      p.usable = false
      p.gapReason = '用户 WIP（受保护路径 node-packages/workbuddy-workflow/），不取样不改动'
    } else if (p.id === 'wq-blueprint') {
      p.usable = false
      p.gapReason = '依赖包自带 sidecar（127.0.0.1:8210）+ ~/.aziya/wq-brain 真数据 + network.fetch，离线不可复现'
    } else if (p.id === 'llm') {
      p.usable = false
      p.gapReason = '未登记于 node-packages/registry.json；执行依赖 LLM provider 网络'
    } else if (p.id === 'canvas-board') {
      p.usable = false
      p.gapReason = '扁平能力包（index.ts）依赖 UI/知识库画布读写，非离线数据样本'
    } else if (p.id === 'common') {
      p.usable = false
      p.gapReason = '扁平能力包（seed）依赖会话 store 与随机档位，非离线确定样本'
    } else if (p.id === 'latency-probe') {
      p.usable = false
      p.gapReason = '孤立 node.json 且 JSON 非法，无 package.json/workflow.json/index/执行器'
    } else if (p.kind === 'template') {
      p.usable = false
      p.gapReason = '模板包（node-packages/_template/my-node），仅作新建包模板，未注册未安装'
    } else if (!p.gapReason) {
      p.usable = false
      p.gapReason = '未分类包（扫描器未识别其用途），保守不可用'
    }
  }
  return entries
}

// ---------- 4. nodes ----------
function buildNodes(execNames, coreDefs, packages) {
  const nodes = []
  // core defs
  for (const t of coreDefs) {
    const hasExecutor = execNames.includes(t)
    let usable = hasExecutor
    let gapReason = hasExecutor ? '' : '缺执行器：NODE_EXECUTORS 无「几何源」，引擎会落 _passthrough 假透传'
    let notes = t === '循环' ? '容器节点：引擎按 data.subgraph 递归执行，NODE_EXECUTORS 亦有 循环 执行器' : ''
    if (t === '合并') notes = 'A00 回归基线节点（提交 0c12231），唯一已委托到受控进程验证的节点'
    nodes.push({ id: `node:${t}`, type: t, package: 'core-nodes', source: 'builtin-core-def', hasDef: true, hasExecutor, wip: false, usable, gapReason, notes })
  }
  // executor-only builtins (exclude _passthrough helper + ones already listed with defs)
  for (const t of execNames) {
    if (t === '_passthrough') continue
    if (coreDefs.includes(t)) continue
    const isHttp = t === 'HTTP'
    nodes.push({
      id: `node:${t}`,
      type: t,
      package: 'core-nodes',
      source: 'builtin-executor',
      hasDef: false,
      hasExecutor: true,
      wip: false,
      usable: !isHttp,
      gapReason: isHttp ? '外部网络依赖（fetchWithTimeout 请求任意 URL），不可作离线确定性对照样本' : '',
      notes: isHttp ? '' : '仅内置执行器：缺 nodeDef（不在 core-nodes.nodeDefs / 包注册表），画布目录不可见，引擎可执行；A00 已实跑 ArraySrc',
    })
  }
  // package-declared types
  const pkgMeta = new Map(packages.map((p) => [p.id, p]))
  const known = new Set(nodes.map((n) => n.type))
  for (const p of packages) {
    for (const t of p.types) {
      if (known.has(t)) continue
      known.add(t)
      let usable = true
      let gapReason = ''
      let notes = ''
      if (p.kind === 'builtin') {
        // handled above for core defs
        continue
      }
      if (p.id === 'example-node') {
        notes = '本地样板包（node-packages/example-node，.gitignore 忽略）；execute 纯函数，mode=dated 拼接当日日期'
      } else if (DEFAULT_REAL_PACKAGE_IDS.has(p.id)) {
        notes = 'D02/D03 真实最小可用包节点（D05/E01 落地）'
      } else if (p.id === 'workbuddy-workflow') {
        usable = false
        gapReason = '用户 WIP：node-packages/workbuddy-workflow/ 受保护，不取样'
      } else if (p.id === 'wq-blueprint') {
        usable = false
        gapReason = '依赖 wq-blueprint sidecar（127.0.0.1:8210）+ ~/.aziya/wq-brain 真数据 + network.fetch，离线不可复现'
      } else if (p.id === 'llm') {
        usable = false
        gapReason = '依赖 LLM provider 网络；包 llm 未登记于 node-packages/registry.json'
      } else if (p.id === 'canvas-board') {
        usable = false
        gapReason = '面板节点依赖 UI/知识库画布读写（kb-canvases），非离线纯数据执行器'
      } else if (p.id === 'common') {
        usable = false
        gapReason = 'seed 节点依赖会话级 store 与随机档位，非离线确定性样本'
      } else if (p.id === 'latency-probe') {
        usable = false
        gapReason = '孤立 node.json 且 JSON 非法（无法解析），无包清单/执行器/工作流'
      } else if (p.kind === 'template') {
        usable = false
        gapReason = '模板包 _template/my-node 的示例节点，未注册未安装'
      }
      nodes.push({
        id: `node:${t}`,
        type: t,
        package: p.id,
        source: 'package-type',
        hasDef: p.id !== 'latency-probe',
        hasExecutor: p.id !== 'latency-probe' && p.id !== 'common' ? true : p.id === 'common' ? true : false,
        wip: p.wip,
        usable,
        gapReason,
        notes,
      })
    }
  }
  return nodes
}

// ---------- 5. workflows ----------
function scanWorkflows(packages, nodeByType) {
  const out = []

  // 5a package workflows
  for (const p of packages) {
    for (const rel of p.workflows) {
      const abs = path.join(ROOT, rel)
      const entry = analyzeWorkflowFile(abs, rel, 'package-workflow', p.id, p.wip, nodeByType)
      out.push(entry)
    }
  }

  // 5b top-level user workflows
  const wfDir = path.join(os.homedir(), '.aziya', 'workflows')
  if (fs.existsSync(wfDir)) {
    for (const f of fs.readdirSync(wfDir).sort()) {
      if (!f.endsWith('.json') || f.includes('.bak')) continue
      const abs = path.join(wfDir, f)
      if (!fs.statSync(abs).isFile()) continue
      out.push(analyzeWorkflowFile(abs, `~/.aziya/workflows/${f}`, 'user-workflow', 'user-store', false, nodeByType))
    }
  }

  // 5c A00 baseline graphs (verified in A00 evidence, commit 0c12231)
  const A00 = '.scratch/verify-aziya/211557-single-node-delegate'
  const rn = (id, type, data = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } })
  const re = (s, t, sh, th) => ({ id: `${s}->${t}`, source: s, target: t, sourceHandle: sh, targetHandle: th })
  const base = (id, name, nodes, edges, nodes2, notes) => ({
    id,
    name,
    source: 'a00-baseline',
    path: `${A00}/after-baseline-graph.json`,
    format: 'engine-graph',
    nodeCount: nodes.length,
    edgeCount: edges.length,
    typesUsed: [...new Set(nodes.map((n) => n.data.nodeType))],
    unknownTypes: [],
    wip: false,
    usable: true,
    gapReason: '',
    notes,
    graph: { nodes, edges },
  })
  out.push(base(
    'a00-arraySrc-merge',
    'A00 基线：ArraySrc(1,2,3) → 合并',
    [rn('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }), rn('merge', '合并')],
    [re('src', 'merge', 'OUTPUT', 'IN')],
    null,
    'A00 arraySrc_merge 实跑：MERGED=["1","2","3"]；ArraySrc 无 nodeDef（缺定义缺口已登记）',
  ))
  out.push(base(
    'a00-split-merge',
    'A00 基线：分裂(注入源) → 合并',
    [rn('s', '分裂'), rn('m', '合并')],
    [re('s', 'm', 'OUT1', 'IN')],
    null,
    'A00 split_merge 实跑：s 输出由注入执行器给出 OUT1=[1,2]；合并为真实执行器 → MERGED=[1,2]',
  ))
  out.push(base(
    'a00-merge-limit-error',
    'A00 基线：合并 10000 输入超上限报错',
    [rn('m', '合并')],
    [],
    null,
    'A00 merge_limit_error 实跑（inputSeeds IN 10000 项）：合并抛 [合并] 输入数 ... 超过 Houdini 上限 9999',
  ))
  out.push(base(
    'a00-merge-empty',
    'A00 基线：合并 空输入',
    [rn('m', '合并')],
    [],
    null,
    'A00 merge_empty 实跑：MERGED=undefined',
  ))
  return out
}

function analyzeWorkflowFile(abs, relPath, source, packageId, wip, nodeByType) {
  let raw
  try {
    raw = readJson(abs)
  } catch (e) {
    return {
      id: `${source}:${relPath}`,
      name: path.basename(relPath),
      source,
      package: packageId,
      path: relPath,
      wip,
      usable: false,
      gapReason: `JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
      notes: '',
    }
  }
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : []
  const edges = Array.isArray(raw.edges) ? raw.edges : []
  const types = []
  for (const n of nodes) {
    const t = n?.data?.nodeType || n?.type
    if (t && !types.includes(t)) types.push(String(t))
  }
  const unknown = types.filter((t) => !nodeByType.has(t))
  const unusableKnown = types.filter((t) => nodeByType.has(t) && !nodeByType.get(t).usable)
  let usable = true
  let gapReason = ''
  if (wip) {
    usable = false
    gapReason = '用户 WIP（受保护路径），不取样'
  } else if (nodes.length === 0) {
    usable = false
    gapReason = '空工作流（0 节点），不能作执行样本'
  } else if (unknown.length > 0) {
    usable = false
    gapReason = `含仓内未知节点类型 ${unknown.length} 个（${unknown.slice(0, 4).join(', ')}${unknown.length > 4 ? ', ...' : ''}），无法解析定义/执行器`
  } else if (unusableKnown.length > 0) {
    usable = false
    gapReason = `含不可用样本节点 ${unusableKnown.slice(0, 4).join(', ')}${unusableKnown.length > 4 ? ', ...' : ''}`
  }
  return {
    id: `${source}:${relPath.replace(/\\/g, '/')}`,
    name: raw.name || path.basename(relPath),
    source,
    package: packageId,
    path: relPath,
    format: 'workflow-json',
    nodeCount: nodes.length,
    edgeCount: edges.length,
    typesUsed: types,
    unknownTypes: unknown,
    wip,
    usable,
    gapReason,
    notes: source === 'package-workflow' && packageId === 'example-node'
      ? '本地样板包工作流（example.hello，mode=dated 依赖当日日期）；同刻对照可复现'
      : '',
  }
}

// ---------- 6. case catalogs ----------
function node(id, type, data = {}) {
  return { id, type, position: { x: 0, y: 0 }, data: { nodeType: type, widgetValues: {}, ...data } }
}
function edge(s, t, sh, th) {
  return { id: `${s}->${t}`, source: s, target: t, sourceHandle: sh, targetHandle: th }
}
function baseCase(o) {
  return { wip: false, usable: true, gapReason: '', ...o }
}

function buildCases() {
  const gArrayMerge = {
    nodes: [
      node('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }),
      node('merge', '合并'),
    ],
    edges: [edge('src', 'merge', 'OUTPUT', 'IN')],
  }
  const gArraySplit = {
    nodes: [
      node('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }),
      node('split', '分裂'),
    ],
    edges: [edge('src', 'split', 'OUTPUT', 'IN')],
  }
  const gMergeDisplay = {
    nodes: [
      node('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }),
      node('merge', '合并'),
      node('disp', 'Display'),
    ],
    edges: [edge('src', 'merge', 'OUTPUT', 'IN'), edge('merge', 'disp', 'MERGED', 'VALUE')],
  }
  const gArraySplitMerge = {
    nodes: [
      node('src', 'ArraySrc', { widgetValues: { value: '1,2,3' } }),
      node('split', '分裂'),
      node('merge', '合并'),
    ],
    edges: [edge('src', 'split', 'OUTPUT', 'IN'), edge('split', 'merge', 'OUT1', 'IN')],
  }

  const semanticCases = [
    // ---- cache ----
    baseCase({
      id: 'semantic-cache-array-merge',
      semantic: 'cache',
      title: '缓存：ArraySrc→合并 同输入二次 cook 命中缓存',
      graph: gArrayMerge,
      setup: { defPatch: { 合并: { cacheable: true } }, cookCache: 'new NodeCookCache() 两次 executeGraph 共用' },
      opts: { cacheNamespace: 'a01-cache-merge' },
      expect: { secondRunOnNodeRuntimeStatus: 'cached', outputsEqualFirstRun: true, executorCalls: 1 },
      references: ['src/core-execution-engine.ts:546-570', 'src/node-cook-cache.ts:122'],
      notes: '内置 core-nodes.ts 当前未给 合并 声明 cacheable:true，用例需在测试里用 node-registry 桩给真实定义补 cacheable 标记（真实节点+真实执行器）',
    }),
    baseCase({
      id: 'semantic-cache-array-split',
      semantic: 'cache',
      title: '缓存：ArraySrc→分裂 同输入二次 cook 命中缓存',
      graph: gArraySplit,
      setup: { defPatch: { 分裂: { cacheable: true } }, cookCache: 'new NodeCookCache() 两次 executeGraph 共用' },
      opts: { cacheNamespace: 'a01-cache-split' },
      expect: { secondRunOnNodeRuntimeStatus: 'cached', outputsEqualFirstRun: true, executorCalls: 1 },
      references: ['src/core-execution-engine.ts:546-570'],
      notes: '同上：分裂 定义缺 cacheable 声明，测试桩补标记',
    }),
    // ---- bypass ----
    baseCase({
      id: 'semantic-bypass-merge-mid',
      semantic: 'bypass',
      title: '绕过：ArraySrc→合并(bypass)→分裂，接线跨过合并',
      graph: gArraySplitMerge,
      patchNodes: { merge: { dataPatch: { bypass: true } } },
      expect: { bypassed: ['merge'], 'results.merge': undefined, 'results.split': { OUT1: '1', OUT2: '2', OUT3: '3' }, errors: [] },
      references: ['src/core-execution-engine.ts:275-291', 'src/node-bypass.ts'],
      notes: '合并 data.bypass=true 被摘除，上游 OUTPUT 直连下游 IN',
    }),
    baseCase({
      id: 'semantic-bypass-split-mid',
      semantic: 'bypass',
      title: '绕过：ArraySrc→分裂(bypass)→合并，合并直接吃上游数组',
      graph: gArraySplitMerge,
      patchNodes: { split: { dataPatch: { bypass: true } } },
      expect: { bypassed: ['split'], 'results.merge': { MERGED: ['1', '2', '3'] }, errors: [] },
      references: ['src/core-execution-engine.ts:275-291'],
    }),
    // ---- mute ----
    baseCase({
      id: 'semantic-mute-merge',
      semantic: 'mute',
      title: '静音：ArraySrc→合并(muted)，产物不存在',
      graph: gArrayMerge,
      patchNodes: { merge: { dataPatch: { muted: true } } },
      expect: { 'results.merge': undefined, mutedLogContains: '静音', errors: [] },
      references: ['src/core-execution-engine.ts:279-289', 'src/node-bypass.ts'],
    }),
    baseCase({
      id: 'semantic-mute-split',
      semantic: 'mute',
      title: '静音：分裂(muted) 不产出，下游合并收到空输入',
      graph: gArraySplitMerge,
      patchNodes: { split: { dataPatch: { muted: true } } },
      expect: { 'results.split': undefined, 'results.merge': { MERGED: undefined }, mutedLogContains: '静音', errors: [] },
      references: ['src/core-execution-engine.ts:279-289'],
    }),
    // ---- freeze ----
    baseCase({
      id: 'semantic-freeze-merge',
      semantic: 'freeze',
      title: '冻结：合并 data.frozen=true 直接返回冻结快照',
      graph: gArrayMerge,
      patchNodes: { merge: { dataPatch: { frozen: true, frozenResults: { MERGED: ['frozen'] } } } },
      expect: { 'results.merge': { MERGED: ['frozen'] }, frozenLogContains: '已冻结', evaluationStatus: 'frozen' },
      references: ['src/core-execution-engine.ts:358-372'],
    }),
    baseCase({
      id: 'semantic-freeze-split',
      semantic: 'freeze',
      title: '冻结：分裂 data.frozen=true 返回冻结快照',
      graph: gArraySplit,
      patchNodes: { split: { dataPatch: { frozen: true, frozenResults: { OUT1: 'F', OUT2: 'F2', OUT3: 'F3' } } } },
      expect: { 'results.split': { OUT1: 'F', OUT2: 'F2', OUT3: 'F3' }, frozenLogContains: '已冻结' },
      references: ['src/core-execution-engine.ts:358-372'],
    }),
    // ---- required ----
    baseCase({
      id: 'semantic-required-array-src',
      semantic: 'required',
      title: '必填：ArraySrc 缺必填 IN（实例级 input_order.required）',
      graph: { nodes: [node('src', 'ArraySrc', { input_order: { required: ['IN'], optional: [] } })], edges: [] },
      expect: { errors: [ { nodeId: 'src', port: 'IN', reason: 'required-input-unwired' } ], stalledNames: ['src'] },
      references: ['src/core-execution-engine.ts:515-538'],
      notes: 'ArraySrc 无 nodeDef（走实例级 input_order.required 分支）；可用核心定义均无 required 数据口，该缺口已登记',
    }),
    baseCase({
      id: 'semantic-required-json-parse',
      semantic: 'required',
      title: '必填：JSON解析 缺必填 data（实例级 input_order.required）',
      graph: { nodes: [node('jp', 'JSON解析', { input_order: { required: ['data'], optional: [] } })], edges: [] },
      expect: { errors: [ { nodeId: 'jp', port: 'data', reason: 'required-input-unwired' } ] },
      references: ['src/core-execution-engine.ts:515-538'],
      notes: '同上：JSON解析 为仅执行器内置节点，无 nodeDef',
    }),
    // ---- errorStop ----
    baseCase({
      id: 'semantic-error-stop-executor-throw',
      semantic: 'errorStop',
      title: '报错即停：合并超 9999 输入抛错，下游 Display 不执行',
      graph: gMergeDisplay,
      opts: { inputSeeds: { merge: { IN: 'Array.from({length:10000},(_,i)=>i)' } } },
      expect: { errorsLength: 1, errorNode: 'merge', 'results.disp': undefined, logContains: '⛔' },
      references: ['src/core-execution-engine.ts:638-650', 'A00 merge_limit_error'],
    }),
    baseCase({
      id: 'semantic-error-stop-required',
      semantic: 'errorStop',
      title: '报错即停：上游 ArraySrc 缺必填口，下游合并不执行',
      graph: {
        nodes: [node('src', 'ArraySrc', { input_order: { required: ['IN'], optional: [] } }), node('merge', '合并')],
        edges: [edge('src', 'merge', 'OUTPUT', 'IN')],
      },
      expect: { errorsLength: 1, errorNode: 'src', 'results.merge': undefined, logContains: '⛔' },
      references: ['src/core-execution-engine.ts:638-650'],
    }),
    // ---- partial ----
    baseCase({
      id: 'semantic-partial-target-merge',
      semantic: 'partial',
      title: '部分执行：targetIds=[merge] 只跑 src+merge，不跑 split',
      graph: gArraySplitMerge,
      opts: { targetIds: ['merge'] },
      expect: { order: ['src', 'merge'], 'results.split': undefined, 'results.merge': { MERGED: '1' } },
      references: ['src/core-execution-engine.ts:300-314'],
    }),
    baseCase({
      id: 'semantic-partial-target-src',
      semantic: 'partial',
      title: '部分执行：targetIds=[src] 只跑源节点',
      graph: gArraySplitMerge,
      opts: { targetIds: ['src'] },
      expect: { order: ['src'], 'results.split': undefined, 'results.merge': undefined },
      references: ['src/core-execution-engine.ts:300-314'],
    }),
  ]

  const cancelCases = [
    baseCase({
      id: 'cancel-engine-abort-loop',
      title: '取消：循环(count=200) 引擎层 AbortController 中止，2 秒内收束且无错误',
      graph: {
        nodes: [node('loop', '循环', { widgetValues: { count: 200 } })],
        edges: [],
      },
      opts: { signal: 'AbortController.signal（运行 50ms 后 abort）' },
      expect: { abortedLogContains: '已被用户停止', errors: [], settleMsMax: 2000, residualRunId: null },
      references: ['src/core-execution-engine.ts:670-676', 'A00 ui-cancel 证据'],
      notes: '画布取消按钮同一条 onCancelRun → runAbortController.abort() 链路',
    }),
    baseCase({
      id: 'cancel-canvas-ui-button',
      title: '取消：画布真实取消按钮（循环 count=200），isRunning=false + 状态文案「已取消」+ 无残留 runId ≤2s',
      graph: {
        nodes: [node('loop', '循环', { widgetValues: { count: 200 } })],
        edges: [],
      },
      opts: { ui: '点击 [data-testid="runbar-cancel"]，localStorage["aziya.graphDelegate.enabled"]=1' },
      expect: { isRunning: false, statusTexts: ['已取消'], residualRunId: null, exitRunningMsMax: 2000 },
      references: ['A00 .scratch/verify-aziya/211557-single-node-delegate/ui-cancel-result.json'],
      notes: 'A00 真机隔离副本已跑通（6ms 退出运行态）；B03 整图化后需复跑',
    }),
  ]

  const progressCases = [
    baseCase({
      id: 'progress-loop-clock',
      title: '进度：循环(count=50) 运行中 nodeProgress 有 value/max=100/source/node 且按真实时长推进',
      graph: { nodes: [node('loop', '循环', { widgetValues: { count: 50 } })], edges: [] },
      expect: { fields: ['value', 'max', 'source', 'node'], max: 100, monotonic: true, doneValue: 100 },
      references: ['src/core-node-status.ts:53-137', 'src/node-time-progress.test.ts'],
    }),
    baseCase({
      id: 'progress-cancel-reset',
      title: '进度：停止后归零（value=0、max=0，无残留时钟）',
      graph: { nodes: [node('loop', '循环', { widgetValues: { count: 200 } })], edges: [] },
      opts: { cancelAfterMs: 50 },
      expect: { afterStopValue: 0, afterStopMax: 0, residualClocks: 0 },
      references: ['src/core-node-status.ts:44-47', 'src/core-node-status.ts:135-138'],
      notes: '当前实现停止时直接 delete 条目；读数按归一化 value=0/max=0 断言',
    }),
  ]

  const errorCases = [
    baseCase({
      id: 'error-required-port',
      title: '错误：缺必填口可定位到 nodeId/port/reason',
      graph: { nodes: [node('src', 'ArraySrc', { input_order: { required: ['IN'], optional: [] } })], edges: [] },
      expect: { nodeId: 'src', port: 'IN', reason: 'required-input-unwired', messageContains: '缺少必填输入端口' },
      references: ['src/core-execution-engine.ts:515-538'],
    }),
    baseCase({
      id: 'error-type-incompatible',
      title: '错误：类型不兼容连线（合并 MERGED:DATA → 循环 count:INT）被连线上闸拒绝并给原因',
      graph: {
        nodes: [node('merge', '合并'), node('loop', '循环')],
        edges: [],
      },
      opts: { check: 'checkConnectionRules({source:"merge",target:"loop",sourceHandle:"type:MERGED:DATA",targetHandle:"type:count:INT"})' },
      expect: { ok: false, reasonStartsWith: '端口类型不匹配' },
      references: ['src/node-port-types.ts:861-887', 'src/composable-use-connection-guard.ts:7'],
    }),
    baseCase({
      id: 'error-executor-throws',
      title: '错误：合并 10000 输入抛错，带 nodeId/port/errorKind 可定位',
      graph: { nodes: [node('merge', '合并')], edges: [] },
      opts: { inputSeeds: { merge: { IN: 'Array.from({length:10000},(_,i)=>i)' } } },
      expect: { errorsLength: 1, nodeId: 'merge', messageContains: '超过 Houdini 上限 9999', hasErrorKind: true },
      references: ['src/core-execution-engine.ts:611-626', 'A00 merge_limit_error'],
    }),
  ]

  const layoutCases = [
    baseCase({
      id: 'layout-reload-roundtrip',
      title: '布局保持：保存含位置/折叠/缩放/面板尺寸的图，CDP Page.reload 后逐字段一致',
      expect: { identicalFields: ['nodes[].position', 'nodes[].data.collapsed', 'viewport.zoom', 'panelSizes'] },
      references: ['src/composable-use-workflow-persistence.ts', 'src/wf-workflow-io.ts:24-82', 'MEMORY 001913 Page.reload 代理验证'],
      notes: '用 CDP Page.reload 代理验证，不重启壳；布局字段以现有持久化快照为准',
    }),
    baseCase({
      id: 'layout-export-roundtrip',
      title: '布局保持：exportWorkflow → importWorkflow 往返，nodes[].position/collapsed/layout 不丢',
      expect: { exportedKeys: ['version', 'app', 'exportedAt', 'nodes', 'edges', 'layout'], roundtripEqual: true },
      references: ['src/wf-workflow-io.ts:24-82'],
    }),
  ]

  return { semanticCases, cancelCases, progressCases, errorCases, layoutCases }
}

// ---------- main ----------
function main() {
  const execNames = scanExecutors()
  const coreDefs = scanCoreDefs()
  const packages = scanPackages()
  if (!packages.find((p) => p.id === 'core-nodes')) throw new Error('core-nodes missing')
  packages.find((p) => p.id === 'core-nodes').types = [...coreDefs]

  const nodes = buildNodes(execNames, coreDefs, packages)
  const nodeByType = new Map(nodes.map((n) => [n.type, n]))
  const workflows = scanWorkflows(packages, nodeByType)
  const cases = buildCases()

  const builtinExecutors = execNames.map((name) => {
    const internal = name === '_passthrough'
    const isHttp = name === 'HTTP'
    return {
      name,
      definedIn: 'src/node-executors.ts',
      kind: internal ? 'internal-passthrough' : (coreDefs.includes(name) ? 'core-node-executor' : 'legacy-node-executor'),
      wip: false,
      usable: !isHttp,
      gapReason: isHttp ? '外部网络依赖，不作离线确定样本' : '',
      notes: internal ? '内部透传助手，不是节点类型' : '',
    }
  })

  const manifest = {
    schema: 'aziya-baseline-manifest/v1',
    generatedAt: NOW,
    commit: shortCommit(),
    generator: 'scripts/aziya-baseline-scan.mjs',
    scope: {
      executors: 'src/node-executors.ts export const NODE_EXECUTORS（含内部 _passthrough）',
      coreDefs: 'src/core-nodes.ts export const nodeDefs',
      packages: 'node-packages/ 下含 package.json|workflow.json|index.mjs|index.ts|node.json 的目录 + 内置 core-nodes + _template/my-node',
      workflows: '包 workflows/*.json + ~/.aziya/workflows 顶层 *.json（排除 *.bak*）+ A00 基线图（4）',
      caseCatalogs: '按提示词固定枚举生成：7 语义×2、cancel 2、progress 2、error 3、layout 2',
      excluded: '*.bak* 备份、~/.aziya/workflows 子目录运行记录、node_modules/.scratch/.cursor',
    },
    wip: WIP,
    nodes,
    builtinExecutors,
    packages,
    workflows,
    semanticCases: cases.semanticCases,
    cancelCases: cases.cancelCases,
    progressCases: cases.progressCases,
    errorCases: cases.errorCases,
    layoutCases: cases.layoutCases,
    summary: {},
  }

  const usableNodes = nodes.filter((n) => n.usable && !n.wip)
  const usableWorkflows = workflows.filter((w) => w.usable && !w.wip)
  const usablePackages = packages.filter((p) => p.usable && !p.wip)
  manifest.summary = {
    nodes: nodes.length,
    nodesUsable: usableNodes.length,
    builtinExecutors: builtinExecutors.length,
    packages: packages.length,
    packagesUsable: usablePackages.length,
    packagesRegistered: packages.filter((p) => p.registered).length,
    workflows: workflows.length,
    workflowsUsable: usableWorkflows.length,
    userWorkflows: workflows.filter((w) => w.source === 'user-workflow').length,
    userWorkflowsUsable: workflows.filter((w) => w.source === 'user-workflow' && w.usable).length,
    semanticCases: cases.semanticCases.length,
    cancelCases: cases.cancelCases.length,
    progressCases: cases.progressCases.length,
    errorCases: cases.errorCases.length,
    layoutCases: cases.layoutCases.length,
    wipPaths: WIP.length,
  }

  // ---- gaps ----
  const gapList = []
  for (const n of nodes) {
    if (!n.usable) {
      gapList.push({
        id: `gap-node-${n.type}`,
        category: 'node',
        target: `node:${n.type}`,
        gapReason: n.gapReason,
        impact: '该节点不可作可用样本或无法在画布/执行链路中使用',
        suggestedTask: n.package === 'wq-blueprint' ? 'D02/D03（需离线替身或明确排除）' : (n.wip ? '保持 WIP 不动' : 'C/D 相关任务'),
      })
    }
  }
  for (const p of packages) {
    if (!p.usable) {
      gapList.push({
        id: `gap-package-${p.id}`,
        category: 'package',
        target: `package:${p.id}`,
        gapReason: p.gapReason,
        impact: '该包不可作离线可用样本',
        suggestedTask: p.wip ? '保持 WIP 不动' : 'D02/D03/D04',
      })
    }
  }
  const userUnusable = workflows.filter((w) => w.source === 'user-workflow' && !w.usable)
  if (userUnusable.length > 0) {
    gapList.push({
      id: 'gap-workflows-user-unusable',
      category: 'workflow',
      target: 'user-workflows',
      gapReason: `用户工作流顶层 ${workflows.filter((w) => w.source === 'user-workflow').length} 个中 ${userUnusable.length} 个不可用：引用仓内不存在的节点类型或外部服务（auto.*/comfy/krea2*/wq sidecar 等）`,
      impact: '整图对照只能使用 A00 基线图 + example-node 样板流；不能假装用户大图可跑',
      suggestedTask: 'A03 用 A00 基线图；D02/D03 补真实最小包后 H01 复核',
    })
  }
  for (const w of workflows) {
    if (w.source === 'package-workflow' && !w.usable && !w.wip) {
      gapList.push({
        id: `gap-workflow-${w.id}`,
        category: 'workflow',
        target: w.id,
        gapReason: w.gapReason,
        impact: '该包工作流不可作可用样本',
        suggestedTask: 'H01/D02',
      })
    }
  }
  // target gaps (do not fake counts)
  const targets = [
    { key: 'nodes', current: usableNodes.length, target: 20, note: '可用节点目标（D02/D03 补真实最小包后 H01 复核）' },
    { key: 'workflows', current: usableWorkflows.length, target: 10, note: '可用工作流目标（D02/D03 后 H01 复核）' },
    { key: 'packages', current: packages.filter((p) => p.wip === false && p.kind !== 'template' && p.usable).length, target: 30, note: '真实可用包目标（D02/D03 后 H01 复核）' },
  ]
  for (const t of targets) {
    if (t.current < t.target) {
      gapList.push({
        id: `gap-target-${t.key}`,
        category: 'target',
        target: t.key,
        gapReason: `${t.note}：当前 ${t.current}/${t.target}`,
        impact: '最终目标计数未达，不得硬造空包/假工作流',
        suggestedTask: 'D02/D03 → H01',
      })
    }
  }
  gapList.push(
    {
      id: 'gap-semantic-cacheable-defs',
      category: 'semanticCase',
      target: 'cache',
      gapReason: 'core-nodes.ts 当前未给 合并/分裂 等定义声明 cacheable:true；cache 语义样本需在测试中给真实定义补标记才能触发缓存分支',
      impact: 'A05 缓存语义走测试桩补标记；生产定义是否该 opt-in 留给 A05/后续票决策',
      suggestedTask: 'A05',
    },
    {
      id: 'gap-semantic-required-defs',
      category: 'semanticCase',
      target: 'required',
      gapReason: '可用内置定义（合并/分裂/循环）均无 required 纯数据输入口；required 样本改用无 nodeDef 的 ArraySrc/JSON解析 实例级 input_order.required 分支',
      impact: 'A05 必填语义验证的是引擎实例级分支；缺真实定义级 required 样本',
      suggestedTask: 'A05（D02 补带 required 口的真实包后可替换）',
    },
    {
      id: 'gap-default-loop-workflow-runtime-seed',
      category: 'sample',
      target: 'E03 默认循环工作流',
      gapReason: 'E03 3 条默认循环工作流（源→循环→合并）由运行时播种 src/sys-seed-default-loop-workflows.ts 物化到私有根，不在包 workflows/ 或用户工作流目录，未计入本清单可用工作流计数（E03 已实测内部路径连续 10 次一致）',
      impact: 'G01/G03 取 3 条默认循环工作流需经临时私有根播种后读取，不当作包/用户工作流样本',
      suggestedTask: 'H01 / G01 / G03',
    },
    ...(usableWorkflows.length < 20 ? [{
      id: 'gap-f01-preset-workflows',
      category: 'sample',
      target: 'F01 preset workflows',
      gapReason: `预设工作流可用样本当前 ${usableWorkflows.length} 条（包工作流 + A00 基线图），另有 3 条 E03 默认循环工作流运行时播种；仍不足快捷入口 20 上限，如实写 gap`,
      impact: 'F01 快捷入口按实有数量返回，不足 20 不硬造',
      suggestedTask: 'F01',
    }] : []),
    {
      id: 'gap-f02-comment-node',
      category: 'sample',
      target: 'F02 编辑动作·注释',
      gapReason: '节点图画布当前没有注释对象（无数据字段、无渲染消费者）；F02 自动化复现 19/20 动作，注释不造假动作',
      impact: 'F02 注释动作未自动复现；补注释功能时需同时落数据与画布渲染',
      suggestedTask: 'F02 后续',
    },
    ...(usableWorkflows.length < 30 ? [{
      id: 'gap-g01-target-workflows',
      category: 'sample',
      target: 'G01 场景保存恢复',
      gapReason: `场景保存恢复目标 30 条工作流，当前可用样本 ${usableWorkflows.length} 条（7 包工作流 + 4 A00 基线图）另有 3 条 E03 默认循环工作流运行时播种；仍不足 30，如实留 gap 不硬造工作流`,
      impact: 'G01 往返只覆盖真实可用样本；30 条目标由 H01 复核',
      suggestedTask: 'G01 / H01',
    }] : []),
  )

  const gaps = {
    schema: 'aziya-baseline-gaps/v1',
    generatedAt: NOW,
    commit: manifest.commit,
    source: 'docs/aziya-baseline-manifest.json',
    summary: {
      total: gapList.length,
      byCategory: gapList.reduce((acc, g) => { acc[g.category] = (acc[g.category] || 0) + 1; return acc }, {}),
      usableNodes: usableNodes.length,
      usablePackages: usablePackages.length,
      usableWorkflows: usableWorkflows.length,
    },
    gaps: gapList,
  }

  fs.mkdirSync(DOCS, { recursive: true })
  fs.writeFileSync(path.join(DOCS, 'aziya-baseline-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  fs.writeFileSync(path.join(DOCS, 'aziya-baseline-gaps.json'), JSON.stringify(gaps, null, 2) + '\n', 'utf8')

  const template = `# Aziya 基线验证证据模板（A01 建立）

> 每个任务在 \`.scratch/verify-aziya/<HHMMSS>-<task-id>/EVIDENCE.md\` 按本模板填写；G04 只汇总本模板产出的证据，不另建模板。.scratch 只作本地证据，不入库。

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

\`\`\`json
{"id":"","status":"","commit":"","files":[],"evidenceDir":"","commands":[],"results":[],"blockers":[],"unverified":[]}
\`\`\`
`
  fs.writeFileSync(path.join(DOCS, 'aziya-evidence-template.md'), template, 'utf8')

  console.log(JSON.stringify(manifest.summary, null, 2))
  console.log('GAPS', gapList.length)
}

main()
