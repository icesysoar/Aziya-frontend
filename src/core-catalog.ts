/**
 * catalog — 市场目录（2026-11-20 宪法② 节点包规范定稿）
 * ============================================================================
 * 市场检测判据：`node-packages/` 下某文件夹带 `workflow.json`（那一个文件）
 * 即识别为节点包 —— 与 executor-loader.ts 的盘上扫描同一口径（包 = 工作流 + 节点们）。
 * 编译期 glob 拾包根 workflow.json（raw），解析成市场条目；坏 JSON 跳过不挡市集。
 * 消费形状：统一节点包面板读 `catalog.catalog`（可用条目）与本文件具名导出的
 * `packageWorkflows`（包内系统默认工作流全文，浏览器侧需要时用）。
 * ============================================================================
 */
export interface CatalogEntry {
  id: string
  name: string
  version: string
  author: string
  description: string
  category: string
}

/** 检测到的节点包（含其系统默认工作流全文） */
export interface PackageWorkflowEntry extends CatalogEntry {
  workflow: Record<string, unknown>
}

const wfModules = import.meta.glob('../node-packages/\x2a/workflow.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const entries: CatalogEntry[] = []
const packageWorkflows: Record<string, Record<string, unknown>> = {}

for (const [path, raw] of Object.entries(wfModules)) {
  try {
    const wf = JSON.parse(raw) as Record<string, any>
    // '../node-packages/<slug>/workflow.json' → slug 在第 4 段
    const slug = path.split('/')[3] || String(wf.package || '')
    if (!slug) continue
    entries.push({
      id: slug,
      name: String(wf.name || slug),
      version: String(wf.version || '0.0.0'),
      author: String(wf.author || ''),
      description: String(wf.description || ''),
      category: String(wf.category || '社区'),
    })
    packageWorkflows[slug] = wf
  } catch {
    /* 坏 workflow.json 跳过：市场不因一个坏包瘫痪 */
  }
}

const catalog: CatalogEntry[] = entries

/** 节点包面板的既有消费形状：default = { catalog: [...] } */
export default { catalog, workflows: packageWorkflows }
export { catalog, packageWorkflows }
