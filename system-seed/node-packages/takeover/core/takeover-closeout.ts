/**
 * takeover-closeout.ts — 租约结束后的回合收口驱动（）
 * ============================================================================
 * 症状：接管者静默消失、租约自然到期后，她的对话里那张工具卡永远停在
 * 「执行中 · 计时在涨」——服务端不写会话文档（浏览器才是唯一写者），
 * 所以收口必须由渲染层拿「解除/到期」这件事来做。
 *
 * 为什么是独立驱动而不是塞回 App.vue：App.vue 的取件循环只覆盖「有代答要取」，
 * 到期且出件箱为空时它一次请求都不发；而这里要的是一个不看取件、只看
 * 「还有没有未定稿回合」的兜底。两者共用 session-store 的同一个收口口，
 * 判据不在这里复制。
 *
 * 判据取**当下的名册**：agentStore 有 30s 缓存，刚接管的助手会被缓存读成空闲；
 * 只有缓存说「没人接」时才强制刷一次，刷新失败（loadedAt 没动）就不拿旧表收口。
 */
import type { Pinia } from 'pinia'
import { useAgentStore } from '../../agent/core/agent.ts'
import { isTakenOver } from '../../agent/core/agent-takeover.ts'
import { closeTakeoverTurns, openTakeoverTurnAgents } from '../../session/core/session-store.ts'
const SWEEP_MS = 5000

async function sweep(pinia: Pinia): Promise<void> {
  const owners = openTakeoverTurnAgents()
  if (!owners.length) return
  const store = useAgentStore(pinia)
  const suspicious = owners.filter((id) => {
    const a = store.byId(id)
    return a ? !isTakenOver(a) : true
  })
  if (!suspicious.length) return
  const before = store.loadedAt
  await store.ensure(true)
  if (store.loadedAt === before) return
  const active = new Set(store.agents.filter((a) => isTakenOver(a)).map((a) => String(a.id)))
  for (const id of suspicious) if (!active.has(id)) closeTakeoverTurns(id)
}

let started = false

/** 应用启动时挂一次；挂载前 sessions 可能还没水合，首拍 + 5s 节拍会补上 */
export function startTakeoverCloseout(pinia: Pinia): void {
  if (started || typeof window === 'undefined') return
  started = true
  void sweep(pinia)
  window.setInterval(() => { void sweep(pinia) }, SWEEP_MS)
}
