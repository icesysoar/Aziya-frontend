#!/usr/bin/env node
/**
 * scripts/verify-nodeflow-unified.mjs — Issue #29 / T12 统一规范样板②验收
 *
 * 目标 S：在不新增业务节点类型、不改引擎核心与六包适配主干的前提下，把一条**非 DSH**
 * 事件流（合成工具调用 / 日志事件，经 core-workflow-adapters + core-particle-schema
 * 封装成 aziya.geo.v1 point 属性）接入现有通用节点 Display 的 nodeflow 图，
 * 在 dt 下分别用默认 TS 求解器与 opts.stepSolver -> createRustSolverBridge().stepDop
 * 执行 executeGraph，逐帧对拍输出载体一致。
 *
 * 同时核查相对本批起点提交 aa49aac：core-data-carrier.ts / core-workflow-adapters.ts /
 * core-execution-engine.ts 的 diff 行数均为 0（T08 那处通用 stepSolver 接缝已在起点提交内），
 * 并实跑 S3 验证器 --require-target（独立临时端口与双数据根）断言退出码 0。
 *
 * 运行：
 *   export ESBUILD_BINARY_PATH=<esbuild 0.21.5>
 *   export CARGO_TARGET_DIR=<%TEMP%/aziya-solver-target>
 *   node scripts/verify-nodeflow-unified.mjs
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { executeGraph } from '../src/core-execution-engine.ts'
import { isDataCarrier, writeAttribute } from '../src/core-data-carrier.ts'
import { DOP_SOLVER_VERSION } from '../src/core-dop-solver.ts'
import { map_workflow_event } from '../src/core-workflow-adapters.ts'
import { createRustSolverBridge } from '../src/core-solver-step-bridge.ts'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const WORKTREE_ROOT = path.resolve(SCRIPT_DIR, '..')
const MAIN_ROOT = path.resolve(path.dirname(WORKTREE_ROOT), 'Aziya_frontend')
const BATCH_BASE = 'aa49aac8e0f95271b42ec8f0f967c87fd29078e7'
const ENGINE_CORE_FILES = [
  'src/core-data-carrier.ts',
  'src/core-workflow-adapters.ts',
  'src/core-execution-engine.ts',
]
const PORT_BLACKLIST = new Set([8201, 8100, 8101, 8095, 8397, 8398, 8399, 33366])
const S3_RUNNER = path.join(MAIN_ROOT, '.workbuddy', 'skills', 'verify-dsh-embedded', 'scripts', 'run-verify.mjs')
const EPS = 1e-9
const DT = 0.125
const ROUNDS = 8

/**
 * 合成非 DSH（workbuddy / trae / evox）工具与日志事件。
 * 运动/寿命值取 2 的负幂倍数，使 TS 与 Rust f64 步进逐位一致；包含短寿命点以覆盖
 * 寿命终止、blastPrimitive 压缩、detail.count 与 topology 同步路径。
 */
const RAW_EVENTS = [
  {
    workflow: 'workbuddy', eventType: 'tool', name: 'shell.exec',
    tool_calls: [{ name: 'shell.exec' }], payload: { cmd: 'git status', level: 'debug' },
    ts: 1700000000000, id: 301, weight: 1.25, age: 0,
    v: [0.5, -0.25, 0.125], P: [0, 0, 0], Cd: [0.25, 0.5, 0.75], life: 0.5,
  },
  {
    workflow: 'workbuddy', eventType: 'context', name: 'log.flush',
    payload: { text: 'flush tool trace' },
    ts: 1700000000125, id: 302, weight: 0.875, age: 0.125,
    v: [-0.375, 0.5, 0.25], P: [1, 0.5, -1], Cd: [0.5, 0.25, 0.25], life: 0.75,
  },
  {
    workflow: 'trae', kind: 'tool', name: 'patch.apply',
    payload: { file: 'src/core.ts' },
    ts: 1700000000250, id: 303, weight: 1.5, age: 0,
    v: [0.25, 0.75, -0.5], P: [-1, 0.25, 0.5], Cd: [0.75, 0.25, 0.5], life: 1,
  },
  {
    workflow: 'trae', kind: 'message', name: 'agent.log',
    payload: { text: 'patch applied' },
    ts: 1700000000375, id: 304, weight: 1, age: 0.25,
    v: [-0.5, -0.25, 0.75], P: [0.5, -1, 1], Cd: [0.25, 0.75, 0.5], life: 2,
  },
  {
    workflow: 'evox', event: 'tool', name: 'solver.tick',
    payload: { hint: 'dop' },
    ts: 1700000000500, id: 305, weight: 0.75, age: 0,
    v: [0.125, 0.25, 0.5], P: [-0.5, 1.5, 0], Cd: [0.5, 0.5, 0.25], life: 4,
  },
  {
    workflow: 'evox', event: 'context', name: 'trace.log',
    payload: { text: 'tick ok' },
    ts: 1700000000625, id: 306, weight: 1.125, age: 0.125,
    v: [0.75, -0.5, -0.25], P: [2, 0, -0.5], Cd: [0.25, 0.25, 0.75], life: 8,
  },
  {
    workflow: 'workbuddy', eventType: 'file', name: 'src/core.ts',
    payload: { op: 'read' },
    ts: 1700000000750, id: 307, weight: 1, age: 0,
    v: [-0.25, 0.125, -0.75], P: [0, 1, 2], Cd: [0.75, 0.5, 0.25], life: 10,
  },
  {
    workflow: 'trae', kind: 'input', name: 'prompt.submit',
    payload: { text: 'run unified nodeflow' },
    ts: 1700000000875, id: 308, weight: 1.375, age: 0.25,
    v: [0.375, 0.625, 0.25], P: [-2, -0.5, -1], Cd: [0.5, 0.75, 0.25], life: 10,
  },
]

/** 现有通用节点 Display（NODE_EXECUTORS 内置），不新增任何业务节点类型 */
const GRAPH_NODES = [
  { id: 'ev_source', type: 'Display', position: { x: 0, y: 0 }, data: { nodeType: 'Display', widgetValues: {} } },
  { id: 'ev_branch_a', type: 'Display', position: { x: 1, y: -1 }, data: { nodeType: 'Display', widgetValues: {} } },
  { id: 'ev_branch_b', type: 'Display', position: { x: 1, y: 1 }, data: { nodeType: 'Display', widgetValues: {} } },
  { id: 'ev_join', type: 'Display', position: { x: 2, y: 0 }, data: { nodeType: 'Display', widgetValues: {} } },
  { id: 'ev_sink', type: 'Display', position: { x: 3, y: 0 }, data: { nodeType: 'Display', widgetValues: {} } },
]
const GRAPH_EDGES = [
  { id: 'e1', source: 'ev_source', target: 'ev_branch_a', sourceHandle: 'OUTPUT', targetHandle: 'IN' },
  { id: 'e2', source: 'ev_source', target: 'ev_branch_b', sourceHandle: 'OUTPUT', targetHandle: 'IN' },
  { id: 'e3', source: 'ev_branch_a', target: 'ev_join', sourceHandle: 'OUTPUT', targetHandle: 'IN1' },
  { id: 'e4', source: 'ev_branch_b', target: 'ev_join', sourceHandle: 'OUTPUT', targetHandle: 'IN2' },
  { id: 'e5', source: 'ev_join', target: 'ev_sink', sourceHandle: 'OUTPUT', targetHandle: 'IN' },
]

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/** 把合成非 DSH 事件经六包只读适配层 + T3 归一化写入 aziya.geo.v1 载体 */
function buildNonDshCarrier() {
  const carrier = { __carrier__: 'aziya.geo.v1', levels: {} }
  const vertexPoint = {}
  const workflows = new Set()
  const kinds = new Set()
  for (let i = 0; i < RAW_EVENTS.length; i++) {
    const raw = RAW_EVENTS[i]
    if (raw.workflow === 'dsh') throw new Error('测试样本不得包含 DSH 工作流事件')
    const { index, attributes } = map_workflow_event(raw.workflow, raw, { index: i, step: 0 })
    for (const [k, v] of Object.entries(attributes)) writeAttribute(carrier, 'point', index, k, v)
    // 求解器寿命属性由事件日志 TTL 派生，保证 TS / Rust 步进出口径一致
    writeAttribute(carrier, 'point', i, 'life', raw.life)
    vertexPoint[i] = i
    workflows.add(attributes.workflow)
    kinds.add(attributes.kind)
  }
  writeAttribute(carrier, 'detail', 0, 'schema', 'particle.v1')
  writeAttribute(carrier, 'detail', 0, 'count', RAW_EVENTS.length)
  writeAttribute(carrier, 'detail', 0, 'workflow', workflows.size === 1 ? [...workflows][0] : 'mixed')
  // DOP 节拍记账：让默认 TS 求解器走 stepDop，与注入的 bridge.stepDop 同口径
  writeAttribute(carrier, 'detail', 0, 'dop.step', 0)
  writeAttribute(carrier, 'detail', 0, 'dop.time', 0)
  writeAttribute(carrier, 'detail', 0, 'dop.version', DOP_SOLVER_VERSION)
  carrier.topology = { vertexPoint }
  return { carrier, workflows: [...workflows].sort(), kinds: [...kinds].sort() }
}

/** 注入 executor：仅做观测与透传（无业务节点类型新增、无载体改写） */
function makeObservingExecutor(observations) {
  return (inputs, _widgetValues, ctx) => {
    const keys = Object.keys(inputs)
    if (keys.includes('__carrier__')) throw new Error('非枚举载体视图泄漏为可枚举键')
    if (keys.some((k) => inputs[k] instanceof Promise)) throw new Error('Promise 泄漏到节点输入')
    const value = Object.values(inputs)[0]
    observations.push({ nodeId: ctx?.runtime?.nodeId ?? '?', value, inputKeys: keys })
    return { OUTPUT: value }
  }
}

async function runGraphRound(seedCarrier, opts = {}) {
  const observations = []
  const res = await executeGraph(GRAPH_NODES, GRAPH_EDGES, {
    ...opts,
    dt: DT,
    inputSeeds: { ev_source: { IN: seedCarrier } },
    executors: { Display: makeObservingExecutor(observations) },
  })
  if (res.errors?.length) {
    throw new Error(`executeGraph 报错: ${JSON.stringify(res.errors)}`)
  }
  const out = res.results.get('ev_sink')?.OUTPUT
  if (!isDataCarrier(out)) throw new Error('sink 输出不是 aziya.geo.v1 载体')
  // 整轮共享 stepped 集合：分支 + 扇入也不得重复步进，所有节点看到同一份载体引用
  const distinct = new Set(observations.map((o) => o.value))
  if (observations.length !== GRAPH_NODES.length || distinct.size !== 1) {
    throw new Error(`步进去重失败: nodes=${observations.length} distinctCarriers=${distinct.size}`)
  }
  return { out, observations }
}

/** 载体逐帧全量规范化比对（数值容差 EPS，键集合严格相等） */
function compareCarriers(a, b, at = '$', diffs = [], maxNumericDiff = { value: 0 }) {
  if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
    const d = Math.abs(a - b)
    if (d > maxNumericDiff.value) maxNumericDiff.value = d
    if (!(d < EPS)) diffs.push(`${at}: ${a} vs ${b} (diff=${d})`)
    return { diffs, maxNumericDiff }
  }
  if (a === b) return { diffs, maxNumericDiff }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) { diffs.push(`${at}: array len ${a.length} vs ${b.length}`); return { diffs, maxNumericDiff } }
    for (let i = 0; i < a.length; i++) compareCarriers(a[i], b[i], `${at}[${i}]`, diffs, maxNumericDiff)
    return { diffs, maxNumericDiff }
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).sort()
    const kb = Object.keys(b).sort()
    if (ka.join('\u0000') !== kb.join('\u0000')) {
      diffs.push(`${at}: keys [${ka.join(',')}] vs [${kb.join(',')}]`)
      return { diffs, maxNumericDiff }
    }
    for (const k of ka) compareCarriers(a[k], b[k], `${at}.${k}`, diffs, maxNumericDiff)
    return { diffs, maxNumericDiff }
  }
  diffs.push(`${at}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`)
  return { diffs, maxNumericDiff }
}

function detailValue(carrier, name) {
  return carrier.levels?.detail?.[0]?.[name]
}

/** 统计相对本批起点提交的引擎核心 diff 行数（新增 + 删除） */
function engineCoreDiffVsBase() {
  const baseType = spawnSync('git', ['-C', WORKTREE_ROOT, 'cat-file', '-t', BATCH_BASE], { encoding: 'utf8' })
  if (baseType.status !== 0 || baseType.stdout.trim() !== 'commit') {
    throw new Error(`本批起点提交不存在: ${BATCH_BASE}`)
  }
  const anc = spawnSync('git', ['-C', WORKTREE_ROOT, 'merge-base', '--is-ancestor', BATCH_BASE, 'HEAD'])
  if (anc.status !== 0) throw new Error(`HEAD 非 ${BATCH_BASE} 后代`)
  const res = spawnSync('git', ['-C', WORKTREE_ROOT, 'diff', '--numstat', BATCH_BASE, '--', ...ENGINE_CORE_FILES], { encoding: 'utf8' })
  if (res.status !== 0) throw new Error(`git diff --numstat 失败: ${res.stderr}`)
  const perFile = Object.fromEntries(ENGINE_CORE_FILES.map((f) => [f, 0]))
  for (const line of res.stdout.trim().split('\n').filter(Boolean)) {
    const [add, del, name] = line.split('\t')
    const n = (add === '-' ? 0 : Number(add)) + (del === '-' ? 0 : Number(del))
    if (Object.prototype.hasOwnProperty.call(perFile, name)) perFile[name] += n
  }
  const total = Object.values(perFile).reduce((a, b) => a + b, 0)
  return { base: BATCH_BASE, perFile, engineCoreDiffLines: total }
}

function isTcpPortOpen(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port })
    let settled = false
    const done = (val) => {
      if (settled) return
      settled = true
      try { sock.destroy() } catch { /* ignore */ }
      resolve(val)
    }
    sock.setTimeout(timeoutMs)
    sock.once('connect', () => done(true))
    sock.once('timeout', () => done(false))
    sock.once('error', () => done(false))
  })
}

async function findFreeNonBlacklistedPort() {
  for (let port = 8402; port <= 8499; port++) {
    if (PORT_BLACKLIST.has(port)) continue
    if (!(await isTcpPortOpen(port))) return port
  }
  throw new Error('未找到 8402..8499 内的非黑名单空闲端口')
}

function resolveDshRepo() {
  const parent = path.dirname(MAIN_ROOT)
  const candidates = [path.join(parent, 'DSH-w2'), path.join(parent, 'DSH')]
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, '.build', 'dsh-workflow', 'server.mjs'))) return c
  }
  throw new Error(`未找到含 .build/dsh-workflow 的 DSH 仓: ${candidates.join(', ')}`)
}

/** 独立临时端口与双数据根实跑 S3 验证器 --require-target，只精确清理自己 spawn 的子进程 */
async function runS3RequireTarget() {
  if (!fs.existsSync(S3_RUNNER)) throw new Error(`S3 验证器不存在: ${S3_RUNNER}`)
  const dshRepo = resolveDshRepo()
  const port = await findFreeNonBlacklistedPort()
  if (PORT_BLACKLIST.has(port) || (await isTcpPortOpen(port))) {
    throw new Error(`端口 ${port} 命中黑名单或已被占用，拒绝启动`)
  }
  const outDir = path.join(os.tmpdir(), `aziya-t12-s3-${process.pid}-${Date.now()}`)
  fs.mkdirSync(outDir, { recursive: true })
  const args = [
    S3_RUNNER,
    '--require-target',
    `--dsh-repo=${dshRepo}`,
    `--out-dir=${outDir}`,
    `--port=${port}`,
  ]
  const child = spawn(process.execPath, args, {
    cwd: MAIN_ROOT,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let out = ''
  child.stdout?.setEncoding('utf8')
  child.stderr?.setEncoding('utf8')
  child.stdout?.on('data', (d) => { out += d })
  child.stderr?.on('data', (d) => { out += d })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { child.kill() } catch { /* ignore */ }
  }, 240_000)
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (c) => resolve(c))
  })
  clearTimeout(timer)
  const tail = out.trim().split('\n').slice(-30).join('\n')
  console.log(`[T12] S3 --require-target dshRepo=${dshRepo} port=${port} outDir=${outDir} exit=${String(code)}${timedOut ? ' TIMEOUT' : ''}`)
  console.log(tail)
  return { exit: timedOut ? 1 : (code ?? 1), port, outDir, dshRepo, tail }
}

/** 验收主流程 */
export async function main() {
  const { carrier: initial, workflows, kinds } = buildNonDshCarrier()
  if (workflows.length < 2 || workflows.includes('dsh')) {
    throw new Error(`非 DSH 事件流样本不合格: workflows=${workflows.join(',')}`)
  }
  if (!kinds.includes('tool') || !kinds.includes('context')) {
    throw new Error(`非 DSH 事件流样本缺少工具/日志事件: kinds=${kinds.join(',')}`)
  }

  const bridge = await createRustSolverBridge()
  let tsCur = initial
  let rsCur = initial
  let rustStepCalls = 0
  let totalMismatches = 0
  let maxNumericDiff = 0
  const frameReports = []
  try {
    for (let r = 1; r <= ROUNDS; r++) {
      const tsRound = await runGraphRound(tsCur)
      const rsRound = await runGraphRound(rsCur, {
        stepSolver: (c, stepDt) => {
          rustStepCalls++
          return bridge.stepDop(c, stepDt)
        },
      })
      tsCur = tsRound.out
      rsCur = rsRound.out
      const { diffs, maxNumericDiff: md } = compareCarriers(tsCur, rsCur)
      if (md.value > maxNumericDiff) maxNumericDiff = md.value
      totalMismatches += diffs.length
      const stepOk = detailValue(tsCur, 'dop.step') === r && detailValue(rsCur, 'dop.step') === r
      const timeOk = Math.abs(Number(detailValue(tsCur, 'dop.time')) - r * DT) < EPS
      if (!stepOk || !timeOk) diffs.push(`frame ${r}: 节拍记账不一致 tsStep=${detailValue(tsCur, 'dop.step')} rsStep=${detailValue(rsCur, 'dop.step')}`)
      frameReports.push({
        round: r,
        points: Object.keys(rsCur.levels?.point ?? {}).length,
        count: detailValue(rsCur, 'count'),
        dopStep: detailValue(rsCur, 'dop.step'),
        dopTime: detailValue(rsCur, 'dop.time'),
        mismatchCount: diffs.length,
      })
      if (diffs.length) console.error(`[T12] frame ${r} 不一致: ${diffs.slice(0, 8).join(' | ')}`)
    }
  } finally {
    await bridge.close()
  }

  const initialPoints = RAW_EVENTS.length
  const survivingPoints = Object.keys(rsCur.levels?.point ?? {}).length
  const parityOk = rustStepCalls === ROUNDS
    && totalMismatches === 0
    && maxNumericDiff < EPS
    && survivingPoints < initialPoints
    && detailValue(rsCur, 'dop.step') === ROUNDS
    && detailValue(rsCur, 'count') === survivingPoints
    && detailValue(rsCur, 'dop.version') === DOP_SOLVER_VERSION
    && Object.keys(rsCur.topology?.vertexPoint ?? {}).length === survivingPoints
  console.log(`[T12] non-DSH event flow: workflows=${workflows.join('+')} kinds=${kinds.join('+')} initialPoints=${initialPoints} survivingPoints=${survivingPoints}`)
  console.log(`[T12] graph: nodes=${GRAPH_NODES.length} edges=${GRAPH_EDGES.length} nodeType=Display(existing generic) rounds=${ROUNDS} dt=${DT} rustStepCalls=${rustStepCalls} mismatchFrames=${frameReports.filter((f) => f.mismatchCount > 0).length} totalMismatches=${totalMismatches} maxNumericDiff=${maxNumericDiff}`)
  console.log(`[T12] frames=${JSON.stringify(frameReports)}`)
  if (!parityOk) throw new Error(`Rust/TS 逐帧对拍失败: totalMismatches=${totalMismatches} maxNumericDiff=${maxNumericDiff}`)

  const diff = engineCoreDiffVsBase()
  console.log(`[T12] engine core diff vs ${diff.base}: ${JSON.stringify(diff.perFile)} engineCoreDiffLines=${diff.engineCoreDiffLines}`)
  if (diff.engineCoreDiffLines !== 0) {
    throw new Error(`引擎核心相对 ${diff.base} 有 ${diff.engineCoreDiffLines} 行改动，违反零改动约束`)
  }

  const s3 = await runS3RequireTarget()
  const s3RequireTargetExit = s3.exit
  if (s3RequireTargetExit !== 0) {
    throw new Error(`S3 --require-target 退出码 ${s3RequireTargetExit}（期望 0）`)
  }

  console.log(`UNIFIED_NODE_FLOW=OK nonDshWorkflowParity=${parityOk} engineCoreDiffLines=${diff.engineCoreDiffLines} s3RequireTargetExit=${s3RequireTargetExit}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    console.error(`UNIFIED_NODE_FLOW=FAIL ${String(err?.stack ?? err)}`)
    process.exitCode = 1
  })
}
