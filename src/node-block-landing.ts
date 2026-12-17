// node-block-landing.ts — 把官方积木目录的落栏规则接进应用态摆放判据。
// 真相源只有一处：目录 lookupBlockDef(kind).zone（见 node-block-catalog.ts）。
// 包只声明「要用哪类积木」（ctx.declareCapability({kind:'block',key})），不决定落哪栏。
// 不按节点类型名猜、不按包名硬编码；多类落栏冲突 / 目录外 key → null，交回均衡分配，绝不猜一个。
import { lookupBlockDef } from './node-block-catalog.ts'
import { declaredBlockKindsOfPkg } from './node-capability-requests.ts'
import type { BalanceZone } from './core-zone-balance.ts'

/** 从能力包节点的 usage.block（`shell:<pkg>:<type>`）解析包 id；非该形状返回空 */
export function pkgOfBlockType(blockType: string | null | undefined): string {
  const v = String(blockType || '')
  if (!v.startsWith('shell:')) return ''
  const parts = v.split(':')
  return parts.length >= 3 ? String(parts[1] || '') : ''
}

/**
 * 由包声明的积木 key 求落栏。目录是 zone 的唯一真相源。
 * 声明多类但落栏一致才认；冲突或无目录命中 → null（歧义不猜，与 type/title 解析同口径）。
 */
export function blockZoneOfDeclaredKinds(kinds: readonly string[] | null | undefined): BalanceZone | null {
  const list = Array.isArray(kinds) ? kinds : []
  const zones = new Set<BalanceZone>()
  for (const raw of list) {
    const def = lookupBlockDef(String(raw ?? '').trim())
    if (def) zones.add(def.zone)
  }
  if (zones.size !== 1) return null
  return [...zones][0] ?? null
}

/**
 * 应用态落栏的声明档（优先级：节点自己的 layout.zone → 包积木目录 zone → center）。
 * 这一条就是 AppDockLayout 直接调用的函数，保证测的就是生产路径。
 * 记录档与画布几何档仍由 core-zone-balance 在外层处理，这里只算「声明」这一档。
 */
export function declaredZoneForNode(
  blockType: string,
  layoutZone: string | null | undefined,
): BalanceZone {
  if (layoutZone === 'left' || layoutZone === 'right' || layoutZone === 'bottom') return layoutZone
  return blockZoneOfDeclaredKinds(declaredBlockKindsOfPkg(pkgOfBlockType(blockType))) ?? 'center'
}
