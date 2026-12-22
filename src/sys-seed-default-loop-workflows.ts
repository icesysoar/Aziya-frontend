/**
 * sys-seed-default-loop-workflows.ts — E03 三条默认循环工作流（内置节点 · 循环批处理）
 *
 * 三条默认图都走「源 → 循环子图 → 合并」：
 *   1) loop-default-array：数组源 → 循环子图（按项带下标处理）→ 合并
 *   2) loop-default-text ：多输入文本（ArraySrc 按行拆）→ 循环处理 → 合并
 *   3) loop-default-json ：多 JSON（数组里每条 JSON 对象）→ 循环取值（JSON解析）→ 合并
 * 只用壳内置节点（ArraySrc / 循环 / 合并 / 文本模板 / JSON解析），因此应用内部路径（受控执行进程）
 * 与浏览器路径用同一批执行器跑，不需要外置包。
 *
 * 边界（与包预设工作流物化同口径）：① 只补少的，目标已有 ⇒ 一个字节不动；
 * ② 用户删过的默认图不复活（记账在隐私根 settings/default-loop-workflows.json）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { PRIVATE_ROOT, WORKFLOWS_ROOT } from './core-runtime-data.ts'
import { settingsFile } from './core-user-layout.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'

export const DEFAULT_LOOP_WORKFLOW_PAGES = [
  'loop-default-array',
  'loop-default-text',
  'loop-default-json',
] as const

const RECEIPT_FILE = 'default-loop-workflows.json'

function templateBody(template: string, withIndex: boolean) {
  const inputs: Array<Record<string, unknown>> = [
    { id: 'IN', name: 'item', type: 'STRING', from: { nodeId: 'body', handle: 'type:item:STRING' } },
  ]
  if (withIndex) {
    inputs.push({ id: 'i', name: 'i', type: 'INT', from: { nodeId: 'body', handle: 'type:i:INT' } })
  }
  return {
    inputs,
    outputs: [{ id: 'OUT', name: 'OUT', type: 'STRING', from: { nodeId: 'body', handle: 'type:TEXT:STRING' } }],
    nodes: [
      {
        id: 'body',
        type: '文本模板',
        position: { x: 0, y: 0 },
        data: { label: '循环体 · 文本处理', nodeType: '文本模板', widgetValues: { template } },
      },
    ],
    links: [],
  }
}

function jsonBody() {
  return {
    inputs: [{ id: 'IN', name: 'data', type: 'JSON', from: { nodeId: 'body', handle: 'type:data:JSON' } }],
    outputs: [{ id: 'OUT', name: 'OUT', type: 'JSON', from: { nodeId: 'body', handle: 'type:RESULT:JSON' } }],
    nodes: [
      {
        id: 'body',
        type: 'JSON解析',
        position: { x: 0, y: 0 },
        data: { label: '循环体 · JSON取值', nodeType: 'JSON解析', widgetValues: {} },
      },
    ],
    links: [],
  }
}

function loopNode(id: string, subgraph: Record<string, unknown>, count: number, title: string) {
  return {
    id,
    type: '循环',
    position: { x: 260, y: 0 },
    data: {
      nodeType: '循环',
      title,
      widgetValues: { count },
      inputs: JSON.parse(JSON.stringify(subgraph.inputs)),
      outputs: JSON.parse(JSON.stringify(subgraph.outputs)),
      subgraph: JSON.parse(JSON.stringify(subgraph)),
    },
  }
}

function workflowDoc(
  page: string,
  name: string,
  sourceValue: string,
  sourceTitle: string,
  subgraph: Record<string, unknown>,
  count: number,
  loopTitle: string,
) {
  return {
    name,
    page,
    version: 1,
    systemDefault: true,
    package: 'core-nodes',
    nodes: [
      {
        id: 'src',
        type: 'ArraySrc',
        position: { x: 0, y: 0 },
        data: { nodeType: 'ArraySrc', title: sourceTitle, widgetValues: { value: sourceValue } },
      },
      loopNode('loop', subgraph, count, loopTitle),
      {
        id: 'merge',
        type: '合并',
        position: { x: 520, y: 0 },
        data: { nodeType: '合并', title: '合并输出', widgetValues: {} },
      },
    ],
    edges: [
      { id: 'e_src_loop', source: 'src', target: 'loop', sourceHandle: 'ARRAY', targetHandle: 'type:IN:DATA' },
      { id: 'e_loop_merge', source: 'loop', target: 'merge', sourceHandle: 'type:OUT:DATA', targetHandle: 'type:IN:DATA' },
    ],
  }
}

export function defaultLoopWorkflowDocs(): Array<Record<string, unknown>> {
  const docs = [
    workflowDoc(
      'loop-default-array',
      '默认循环：数组源 → 循环子图 → 合并',
      JSON.stringify(['甲', '乙', '丙']),
      '数组源',
      templateBody('第{{i}}项={{item}}', true),
      3,
      '循环子图（数组批处理）',
    ),
    workflowDoc(
      'loop-default-text',
      '默认循环：多输入文本 → 循环处理 → 合并',
      '  文本A  \n  文本B  \n  文本C  ',
      '多输入文本',
      templateBody('处理:{{item}}', false),
      3,
      '循环子图（文本批处理）',
    ),
    workflowDoc(
      'loop-default-json',
      '默认循环：多 JSON → 循环取值 → 合并',
      JSON.stringify([{ name: '甲', score: 1 }, { name: '乙', score: 2 }]),
      '多 JSON',
      jsonBody(),
      2,
      '循环子图（JSON 批处理）',
    ),
  ]
  return JSON.parse(JSON.stringify(docs))
}

function readApplied(file: string): Set<string> {
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf8')) as { applied?: unknown }
    return new Set(Array.isArray(o?.applied) ? o.applied.map(String) : [])
  } catch {
    return new Set()
  }
}

export interface DefaultLoopWorkflowSeedReport {
  seeded: string[]
  skipped: string[]
  error: string
}

export function seedDefaultLoopWorkflows(
  workflowsRoot: string = WORKFLOWS_ROOT,
  privateRoot: string = PRIVATE_ROOT,
): DefaultLoopWorkflowSeedReport {
  const out: DefaultLoopWorkflowSeedReport = { seeded: [], skipped: [], error: '' }
  try {
    fs.mkdirSync(workflowsRoot, { recursive: true })
    const receiptFile = settingsFile(privateRoot, RECEIPT_FILE)
    const applied = readApplied(receiptFile)
    const docs = new Map(defaultLoopWorkflowDocs().map((d: any) => [String(d.page), d]))
    let dirty = false
    for (const page of DEFAULT_LOOP_WORKFLOW_PAGES) {
      const target = path.join(workflowsRoot, `${page}.json`)
      if (fs.existsSync(target)) { out.skipped.push(page); continue }
      // 用户删过的默认图不复活
      if (applied.has(page)) { out.skipped.push(page); continue }
      const doc = docs.get(page)
      if (!doc) { out.error = `缺少默认循环工作流定义：${page}`; continue }
      writeJsonAtomic(target, doc)
      applied.add(page)
      out.seeded.push(page)
      dirty = true
    }
    if (dirty) {
      fs.mkdirSync(path.dirname(receiptFile), { recursive: true })
      writeJsonAtomic(receiptFile, { applied: [...applied].sort() })
    }
  } catch (error) {
    out.error = error instanceof Error ? error.message : String(error)
  }
  return out
}
