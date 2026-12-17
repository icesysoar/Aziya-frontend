// shell-contribution-invoke.ts — 第 5 步菜单动作通道（用户 2026-12-17 定：复用 ctx.invoke(word) → 包 server.mjs 的 invoke）。
// 界面拿到一个菜单贡献 word，先查贡献表反推包名（不靠前缀猜，防跨包串），再经后端 /api/node-packages/<pkg>/invoke 转交给包的 invoke(route=word)。
// 契约闸只登记 word/label/kind，动作执行在包侧 invoke 里按 route 分发；本模块是 UI→包 的唯一调用口。
import { listMenuContributions } from './node-mode-slots.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { buildConnectionConfig } from './core-connection-config.ts'

/** 从已登记贡献表反查 word 所属包；未登记返回 null（不按前缀猜，跨包同名后缀不串） */
export function pkgOfWord(word: string): string | null {
  const w = String(word || '').trim()
  if (!w) return null
  const hit = listMenuContributions().find((c) => c.word === w)
  return hit ? hit.pkg : null
}

export interface InvokeResult {
  ok: boolean
  value?: unknown
  error?: string
}

/** 点菜单项：word → 包 invoke 路由。payload 原样交给包（通常带 nodeId/context） */
export async function invokeContribution(word: string, payload?: Record<string, unknown>): Promise<InvokeResult> {
  const pkg = pkgOfWord(word)
  if (!pkg) return { ok: false, error: `菜单贡献未登记：${word || '(空)'}` }
  try {
    const res = await restFetch(buildConnectionConfig(), `/api/node-packages/${encodeURIComponent(pkg)}/invoke`, {
      method: 'POST',
      timeout: 30000,
      body: { route: word, body: payload ?? null },
    }) as { ok?: boolean; value?: unknown; error?: string }
    if (res && res.ok === false) return { ok: false, error: res.error || '包调用失败' }
    return { ok: true, value: res && 'value' in res ? res.value : null }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}
