/**
 * stock-board/api.ts — 炒股板块打自己后端那一条口的唯一写法（）
 * ============================================================================
 * 病灶：`st-alphalib` / `st-alphaedit` / `st-mainstation` 三块板各抄了一份 `api()`，
 * 措辞与「端点自己回 ok:false」的处理各不相同 —— 改一处漏两处，正是本仓反复数的那类缺陷
 * （同一件事只在一处定义）。这里收一份：鉴权、HTTP 码、信封里的 `ok:false` 三件事一次做全。
 *
 * 口径：
 *  · 抛错而不是回 null —— 板块侧的 catch 才有东西可显示；静默折成空值就是「读不到却说没有」；
 *  · `ok:false` 是真失败（不是结果），带 `error` 原文抛出，别让它长成一句成功；
 *  · POST 的 body 由调用方给对象，本件负责 stringify 与 Content-Type。
 */
import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts'
export async function stockApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders() }
  let body: string | undefined
  if (init?.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(init.body)
  }
  const r = await fetch(getHttpBase() + path, { method: init?.method || 'GET', headers, body })
  const j = await r.json().catch(() => null) as (T & { ok?: boolean; error?: string }) | null
  if (!j) throw new Error(`HTTP ${r.status}（${path} 没回 JSON）`)
  // 422 那类「文件在、但读不出来」要把 detail / file / chars 一起带出去，面板才说得清坏在哪
  if (j.ok === false) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { payload: j })
  return j as T
}

/** 打不动时的统一措辞：错误要能被读出来，不许让面板白屏 */
export function errText(e: unknown): string {
  return String((e as Error)?.message || e).slice(0, 160)
}
