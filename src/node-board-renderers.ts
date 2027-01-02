/**
 * board-renderers.ts — 应用形态 Board 渲染器惰性解析（nodes-66 PM 十次迭代抽提）
 * ============================================================================
 * 原实现内联在 node-registry.ts。抽到本模块的原因：节点态（node-registry）与应用态
 * （app-dock/NodeContent）必须共用**同一条**解板链路，而 node-registry 需要静态 import
 * 内容组件 —— 若内容组件反过来 import node-registry 取这两个函数，就形成 ESM 环
 * （本项目历史上 rollup 环内 TDZ 已两次造成白屏）。抽出后依赖是单向的:
 *
 *   node-registry ─┐
 *                  ├─→ board-renderers ──(动态 import)──→ capability-renderers
 *   node-content  ─┘
 *
 * capability-renderers.ts 内联各 Board.vue，**不能顶层静态 import**（Node 不认 .vue），
 * 故用异步 import() + 模块级缓存：首帧渲染占位，解析完成后由消费方触发重渲染。
 * 本模块自身无 import（除动态那一处）→ 进任何 chunk 都无环。
 */

/** 已解析的 capability-renderers 模块（导出 usageRendererFor / getFallbackRenderer） */
let _cache: any = null
/** 进行中的异步解析（幂等） */
let _pending: Promise<any> | null = null

/** 异步解析 capability-renderers（幂等，模块级单例）。无 import.meta（纯 Node）时 resolve null。 */
export function resolveBoardRenderers(): Promise<any> {
  if (_cache) return Promise.resolve(_cache)
  if (_pending) return _pending
  _pending = import('./core-capability-renderers.ts')
    .then((mod) => {
      _cache = mod
      return mod
    })
    .catch(() => {
      _pending = null
      return null
    })
  return _pending
}

/** 从缓存取板渲染器（未就绪返回 null，由调用方渲染占位壳）。 */
export function getBoardRendererFromCache(blockType: string): any {
  const mod = _cache
  if (!mod || typeof mod.usageRendererFor !== 'function') return null
  return mod.usageRendererFor(blockType) || null
}

/**
 * DIY 板源选择（逐节点，零业务硬编码）：canonical 升级节点保留 `h6LegacyAlias`，
 * 当节点显式设 `data.h6BoardSource === 'legacy'` 时，优先查外置包以该别名注册的
 * `shell:<包id>:<别名>` 渲染器；查不到或开关未开则照旧返回 canonical 渲染器。
 */
export function getBoardRendererForNode(node: {
  type?: unknown
  data?: Record<string, unknown> | null
} | null | undefined, blockType: string): any {
  const d = (node && typeof node.data === 'object' && node.data ? node.data : {}) as Record<string, unknown>
  const alias = d.h6BoardSource === 'legacy' && typeof d.h6LegacyAlias === 'string' ? d.h6LegacyAlias : ''
  if (alias) {
    const mod = _cache
    if (mod && typeof mod.listUsageRenderers === 'function' && typeof mod.usageRendererFor === 'function') {
      const key = mod.listUsageRenderers().find((k: string) => k === alias || k.endsWith(':' + alias))
      const legacy = key ? mod.usageRendererFor(key) : null
      if (legacy && !legacy.__isFallback) return legacy
    }
  }
  return getBoardRendererFromCache(blockType)
}

/** 是否已解析完成（供消费方判定要不要再等一帧） */
