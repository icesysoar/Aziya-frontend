/**
 * 应用块引用解析（壳侧通用，不认识任何具体业务节点）。
 * 自动化 shell_app_block_move 传来的 nodeId 可能是真实 id，也可能是包的 type / 面板 title；
 * 旧实现只按 allNodes 的 id 精确比，拿 type 就误报「找不到应用块」，收在暂存区的块也走不到 unstash。
 */

export interface AppBlockCandidate {
  id: string
  type?: string
  title?: string
}

export interface AppBlockResolution {
  id: string
  via: 'id' | 'type' | 'title' | 'stashed'
}

/**
 * 解析应用块引用。优先级：id 精确 → type 唯一 → title 唯一 → 暂存名单 id。
 * type / title 命中多个视为歧义，返回 null 让上层报错，绝不猜一个。
 */
export function resolveAppBlockId(
  requested: string,
  candidates: AppBlockCandidate[],
  stashedIds: readonly string[] | null | undefined,
): AppBlockResolution | null {
  const want = String(requested ?? '').trim()
  if (!want) return null
  const list = Array.isArray(candidates) ? candidates : []

  const idHit = list.find((n) => String(n.id) === want)
  if (idHit) return { id: idHit.id, via: 'id' }

  const typeHits = list.filter((n) => String(n.type ?? '') === want)
  if (typeHits.length === 1) return { id: typeHits[0].id, via: 'type' }
  if (typeHits.length > 1) return null

  const titleHits = list.filter((n) => String(n.title ?? '') === want)
  if (titleHits.length === 1) return { id: titleHits[0].id, via: 'title' }
  if (titleHits.length > 1) return null

  const stash = Array.isArray(stashedIds) ? stashedIds.map(String) : []
  if (stash.includes(want)) return { id: want, via: 'stashed' }
  return null
}
