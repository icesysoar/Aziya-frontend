/**
 * capability-renderers.ts — 板块节点使用状态渲染器注册表 (nodes-02 系列)
 * ============================================================================
 * 能力包 usage.block 标识 → 使用状态区块渲染器组件。
 * PageModeView / PageLayoutEditor / AppShellView 渲染带 capability 的区块时,
 * 经此注册表分发到对应板块 UI。
 *
 * N7.3: 静态 import → 动态注册 API (registerUsageRenderer / unregisterUsageRenderer)。
 *   usageRendererFor 未命中 → 返回 JSON fallback 组件 (对标 dsh renderSlot fallback),
 *   根治"白条占位"。C7: 本文件保留 (注册表职能不变)。
 * ============================================================================
 */
import type { Component } from 'vue'
// 后端（npm run mock）也会加载本文件，静态 import .vue 会炸 ERR_UNKNOWN_FILE_EXTENSION —— 真组件由前端入口经 setCapabilityJsonFallback 注册
let _jsonFallback: Component | null = null
export function setCapabilityJsonFallback(comp: Component): void { _jsonFallback = comp }
const JsonFallbackShell = (props: { block?: unknown }) => null
/** 能力包 usage.block → 使用状态渲染器组件 (动态注册表) */
const _renderers = new Map<string, Component>()

/** 注册 (覆盖) 一个使用状态渲染器。@returns 注销函数 */
export function registerUsageRenderer(blockType: string, comp: Component): () => void {
  if (!blockType || !comp) return () => {}
  _renderers.set(blockType, comp)
  return () => { unregisterUsageRenderer(blockType) }
}

/** 注销一个使用状态渲染器 */
export function unregisterUsageRenderer(blockType: string): boolean {
  return _renderers.delete(blockType)
}

/** 取指定区块类型的使用状态渲染器 (未注册 → JSON fallback 兜底, 恒非 null) */
export function usageRendererFor(blockType: string | null | undefined): Component {
  if (blockType && _renderers.has(blockType)) return _renderers.get(blockType)!
  return _jsonFallback || JsonFallbackShell
}

/** 列出全部已注册的渲染器键 (供调试/治理) */
export function listUsageRenderers(): string[] {
  return [..._renderers.keys()]
}