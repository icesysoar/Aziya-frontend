/**
 * meta-tools.ts — 节点包装卸 Agent 工具（MS-2 · nodes-62）
 * ============================================================================
 * 把「安装 / 卸载 / 列举节点包」暴露成 Agent 可调用的工具，使 Agent 能**自主造血**：
 * 自己造节点、装进画布、用完再卸，全程结构化返回（每步轨迹，不抛裸异常）。
 *
 * 与画布节点 `meta.install` / `meta.uninstall` **同源**：
 *   两者都只调 `workflow-engine/node-package/meta-node.ts` 的编排函数，
 *   不各写一套流程；改流程只改那一处。
 *
 * 危险性：`dangerous: true` —— 装卸会改动画布节点库这一共享状态，
 *   与 write/bash 同级，交由 agent-loop 的 V4 审批闸拦截。
 * ============================================================================
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import type { PackageSpec } from '../../takeover/core/core-meta-node.ts'
/**
 * 装配口按需装载（2026-11-05）：`meta-node.ts` 静态拉起 `installer.ts` → `packages/core-nodes/index.ts`
 * （整份核心节点定义），本机实测这一跳在**模块装载期**要 ~5s。本文件的三件工具只有真正被调用时
 * 才需要它；静态挂在这里会让每一位 import `executors/index` 的调用方（含只读路由与单测）一起等，
 * 于是 `goal-loop` 那类"装载路由模块"的用例还没开始跑就先撞 5s 超时。
 * 装/卸/列举都是动作本身该付的钱，放这儿不改变语义，只把时机挪到执行那一刻。
 */
async function loadMetaNode() {
  return import('../../takeover/core/core-meta-node.ts')
}

/** 安装节点包：生成骨架 → K1 门禁 → 同名冲突 → Fiber 装载 → 注册（含权限沙箱） */
const installNodePackageTool: AgentTool = {
  name: 'install_node_package',
  description:
    '把一个节点包安装进画布节点库。流程：生成骨架（补齐 name/display_name/category/description/color）→ K1 门禁校验 → 同名冲突检查 → 注册（含权限沙箱）。返回每步轨迹（steps）；安装后该节点类型立即可用。包已存在时会被拒绝（如需更新请先卸载）。',
  parameters: {
    type: 'object',
    properties: {
      package_id: { type: 'string', description: '包 id（字母数字开头，仅含 . _ -，≤64），如 my.tools' },
      node_type: { type: 'string', description: '要生成的节点类型名（画布上的节点名），如 my.tool' },
      category: { type: 'string', description: '节点分类（缺省「生成」）' },
      description: { type: 'string', description: '节点说明（缺省自动生成）' },
      permissions: {
        type: 'array',
        items: { type: 'string' },
        description: '声明权限（可选）。声明的执行器在运行期经权限沙箱校验，未授权即拒绝执行',
      },
    },
    required: ['package_id', 'node_type'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const nodeType = String(args.node_type || '').trim()
    const spec: PackageSpec = {
      id: String(args.package_id || '').trim(),
      kind: 'inline',
      nodeDefs: nodeType ? { [nodeType]: {} } : {},
      permissions: Array.isArray(args.permissions) ? (args.permissions as unknown[]).map(String) : [],
    }
    const category = String(args.category || '').trim()
    const description = String(args.description || '').trim()
    if (category) spec.category = category
    if (description) spec.description = description
    const { installNodePackage } = await loadMetaNode()
    return installNodePackage(spec)
  },
}

/** 卸载节点包：存在性 → 引用计数/运行中校验（QB3）→ 注销 → 零残留自检 */
const uninstallNodePackageTool: AgentTool = {
  name: 'uninstall_node_package',
  description:
    '卸载一个已安装的节点包。流程：存在性检查 → 引用计数/运行中校验（有画布实例或正在运行则拒绝）→ 注销（注册表 + 画布桥）→ 零残留自检。返回每步轨迹（steps）；被拒绝时给出可执行理由。',
  parameters: {
    type: 'object',
    properties: { package_id: { type: 'string', description: '要卸载的包 id' } },
    required: ['package_id'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const { uninstallNodePackage } = await loadMetaNode()
    return uninstallNodePackage(String(args.package_id || '').trim())
  },
}

/** 列举已安装节点包（装卸前的「先看看有什么」步骤） */
const listNodePackagesTool: AgentTool = {
  name: 'list_node_packages',
  description: '列出当前已安装的节点包（id / 名称 / 版本 / 包含的节点类型 / 启用态）。用于装卸前先确认现状。',
  parameters: { type: 'object', properties: {}, required: [] },
  async execute() {
    const { listMetaPackages } = await loadMetaNode()
    const packages = listMetaPackages()
    return { count: packages.length, packages }
  },
}

/** 元节点工具集（顺序：先看 → 再装 → 最后卸，符合实际决策流） */
export const metaTools: AgentTool[] = [listNodePackagesTool, installNodePackageTool, uninstallNodePackageTool]
