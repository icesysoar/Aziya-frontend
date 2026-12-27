// 测试夹具：由包内 HDA 子图派生旧轨 NodeCodeSpec，供壳通用 codeSpec 接缝断言使用（非生产路径）
import type { NodeCodeSpec } from './node-code-spec.ts'
import { registerNodeCodeSpec } from './node-code-spec.ts'
import {
  H6_SESSION_LIST_SUBGRAPH, H6_CONVERSATION_SUBGRAPH, H6_COMPOSER_SUBGRAPH, H6_CONTEXT_SUBGRAPH,
  H6_SESSION_LIST_APPEARANCE, H6_CONVERSATION_APPEARANCE, H6_COMPOSER_APPEARANCE, H6_CONTEXT_APPEARANCE,
} from '../node-packages/h6-canonical-nodes/subgraphs.mjs'

const ATOM_SHAPES = ['tilted', 'squared', 'tabbed_left', 'diamond', 'circle', 'subnet_input']

function toLegacySpec(id: string, sub: any, app: any): NodeCodeSpec {
  const presets: Record<string, { shell: { shape: string; label: string } }> = {}
  for (const [key, value] of Object.entries(app.presets as Record<string, { shape: string; label: string }>)) {
    presets[key] = { shell: { shape: value.shape, label: value.label } }
  }
  const exposedInputs = (sub.paramInterface || []).map((p: any) => ({
    id: String(p.key),
    promotedFrom: `${p.importedFrom.nodeId}.${p.importedFrom.widgetKey}`,
  }))
  return {
    internalName: id,
    shell: {
      shape: app.default.shape,
      label: app.default.label,
      parmInterface: app.default.parmInterface,
    },
    graph: {
      nodes: sub.nodes.map((n: any, i: number) => {
        const widgets = { ...(n.data?.widgetValues || {}) }
        return {
          id: n.id,
          prim: n.type,
          shape: ATOM_SHAPES[i % ATOM_SHAPES.length],
          atomKey: n.id,
          ...(Object.keys(widgets).length ? { widgets } : {}),
        }
      }),
      links: sub.links.map((l: any) => ({
        source: l.source,
        target: l.target,
        sourcePort: 'OUT',
        targetPort: 'INPUT',
      })),
      exposedInputs,
      exposedOutputs: [],
    },
    presets,
  }
}

export const H6_LEGACY_FIXTURE_SPECS: Record<string, NodeCodeSpec> = {
  'canonical::session-list::1': toLegacySpec('canonical::session-list::1', H6_SESSION_LIST_SUBGRAPH, H6_SESSION_LIST_APPEARANCE),
  'canonical::conversation::1': toLegacySpec('canonical::conversation::1', H6_CONVERSATION_SUBGRAPH, H6_CONVERSATION_APPEARANCE),
  'canonical::composer::1': toLegacySpec('canonical::composer::1', H6_COMPOSER_SUBGRAPH, H6_COMPOSER_APPEARANCE),
  'canonical::context::1': toLegacySpec('canonical::context::1', H6_CONTEXT_SUBGRAPH, H6_CONTEXT_APPEARANCE),
}

/** 把夹具 spec 登记进壳登记表（测试隔离用）；返回注销函数 */
export function registerH6FixtureCodeSpecs(): () => void {
  const disposers: Array<() => void> = []
  for (const [type, spec] of Object.entries(H6_LEGACY_FIXTURE_SPECS)) {
    disposers.push(registerNodeCodeSpec(type, spec))
  }
  return () => { for (const d of disposers.reverse()) d() }
}
