/**
 * backend-offline.ts — 「连不上后端」的统一判据与文案（冷启动列表 / 运行态横幅共用）
 * ============================================================================
 * 复验 2026-11-08：两套断线实现各写各的，一边把 `Failed to fetch` 原文摊给用户，
 * 另一边是「后端未连接」——同一件事两种说法，改一处必漏另一处。
 * 这里收敛成一组纯函数：
 *   · `isConnectFailure`  判断是「没连上」还是「后端应答了但拒绝」；
 *   · `describeBackendError` 给人看的话 + 给 title/日志的原文；
 *   · `backendOfflineHeadline` 横幅/列表共用的标题式文案。
 * 界面只许用 `text`；`raw` 只进 hover title 或日志，不再直接显示。
 * ============================================================================
 */
import { buildConnectionConfig } from './core-connection-config.ts'
/** 当前连接配置里的后端基址（注入 > 开发期 ?api= > 127.0.0.1:8787） */
export function backendAddress(): string {
  return buildConnectionConfig().httpBase
}

/** 共用标题文案：连不上本地后端 <addr> */
export function backendOfflineHeadline(addr = backendAddress()): string {
  return `连不上本地后端 ${addr}`
}

/** 断线出现的四处位置（收尾句按场景不同，但句式与用词只在这一张表里） */
export type BackendOfflineScene = 'runtime-panel' | 'workflow-list' | 'workflow-caps' | 'node-defs'

const OFFLINE_TAIL: Record<BackendOfflineScene, string> = {
  /** 应用态横幅：面板是空的那一刻 */
  'runtime-panel': '面板空白是没连上后端，不是没有数据',
  /** 冷启动工作流列表：列表是空的那一刻 */
  'workflow-list': '这里空不是「盘上没有工作流」，是没连上后端',
  /** 冷启动工作流列表：能力预检读不到的那一刻 */
  'workflow-caps': '依赖预检没读到，下面每条都标「未预检」，不代表它们能跑',
  /** 冷启动节点定义加载失败屏：连画布都还没起来 */
  'node-defs': '节点清单读不到，画布与面板会是空的，不是这里没有节点',
}

/** 场景收尾句（同一张表；界面只许从这里取，不许再各自拼） */
export function backendOfflineTail(scene: BackendOfflineScene): string {
  return OFFLINE_TAIL[scene]
}

/** 断线整句：<标题> —— <场景收尾>。运行态横幅 / 冷启动列表共用这一个句式 */
export function backendOfflineSentence(scene: BackendOfflineScene, addr = backendAddress()): string {
  return `${backendOfflineHeadline(addr)} —— ${backendOfflineTail(scene)}`
}

export interface BackendErrorCopy {
  /** true = fetch 层就没连上（TypeError/超时/断网）；false = 后端应答了但拒绝 */
  offline: boolean
  /** 给用户看的一句话（不含技术原文） */
  text: string
  /** 技术原文：只进 title / 日志 */
  raw: string
}

/**
 * 把 fetch 异常翻成用户能读的话。
 * restFetch 的 RestFailure 带 status：后端在，只是拒绝了请求 —— 不说成「未连接」。
 */
export function describeBackendError(e: unknown, addr = backendAddress()): BackendErrorCopy {
  const status = (e as { status?: unknown })?.status
  if (typeof status === 'number') {
    const raw = e instanceof Error ? e.message : String(e)
    return { offline: false, text: `后端返回 HTTP ${status}`, raw }
  }
  const name = e instanceof Error ? e.name : ''
  const raw = e instanceof Error ? e.message : String(e)
  const isConn = name === 'AbortError' || name === 'TypeError' || /Failed to fetch|NetworkError|fetch failed|ECONNREFUSED|aborted/i.test(raw)
  if (isConn) {
    const text = name === 'AbortError'
      ? `${backendOfflineHeadline(addr)}（探测超时）`
      : backendOfflineHeadline(addr)
    return { offline: true, text, raw }
  }
  return { offline: false, text: raw || '未知错误', raw }
}

/** 仅判「是不是连接层失败」（面板级空态/损坏态不在此列） */
export function isConnectFailure(e: unknown): boolean {
  if (e && typeof e === 'object' && typeof (e as { status?: unknown }).status === 'number') return false
  const name = e instanceof Error ? e.name : ''
  const msg = e instanceof Error ? e.message : String(e)
  return name === 'AbortError' || name === 'TypeError' || /Failed to fetch|NetworkError|fetch failed|ECONNREFUSED|aborted/i.test(msg)
}
