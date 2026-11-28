/**
 * backend-health.ts — 应用态「后端到底在不在」的唯一探针
 * ============================================================================
 * 为什么需要这一格（F-P0-01，实操员 2026-11-07）：mock 停掉后打开应用，三栏只剩
 * 空占位 + 「空白工作流 1」，界面把「后端没连上」表现成「没有数据」——两者分不开。
 *
 * `/api/health` 是后端唯一**免鉴权**的公开探针（server.ts 鉴权门只放它一条），
 * 所以这里用 restFetch 问它，而不是去聚合面板各自的失败请求：
 *   - 面板级的 404/422 是业务语义（空态/损坏态），不能拿来判断「后端挂了」；
 *   - 只有探针失败才代表「这台机器上没人应答」或「端口被别的程序占着」。
 *
 * 探测结果三分：ok / unreachable（连不上）/ wrong-door（端口有应答但不是本应用）。
 * 后两种都算「没连上」，只是给用户的话不一样 —— 不谎报成空数据。
 */
import { buildConnectionConfig } from './core-connection-config.ts'
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { backendOfflineHeadline } from './sys-backend-offline.ts'
export type BackendProbeKind = 'ok' | 'unreachable' | 'wrong-door'

export interface BackendProbe {
  ok: boolean
  kind: BackendProbeKind
  /** 给用户看的话（不再出现 `Failed to fetch` 这类原文） */
  detail: string
  /** 技术原文：只进 title / 日志 */
  raw: string
}

/** 当前连接配置里的后端基址（注入 > 开发期 ?api= > 127.0.0.1:8787） */
export function backendBase(): string {
  return buildConnectionConfig().httpBase
}

export async function probeBackend(timeoutMs = 1500): Promise<BackendProbe> {
  try {
    await restFetch(buildConnectionConfig(), '/api/health', { timeout: timeoutMs })
    return { ok: true, kind: 'ok', detail: '', raw: '' }
  } catch (e) {
    // restFetch 的 RestFailure 带 status：端口有人应答，但不是本应用 / 或代理挡了
    const status = (e as { status?: unknown })?.status
    if (typeof status === 'number') {
      return {
        ok: false,
        kind: 'wrong-door',
        detail: `端口有应答，但 /api/health 返回 HTTP ${status}（可能被别的程序占用）`,
        raw: e instanceof Error ? e.message : `HTTP ${status}`,
      }
    }
    const msg = e instanceof Error
      ? (e.name === 'AbortError' ? `探测超时（${timeoutMs}ms）` : e.message)
      : String(e)
    // 复验 2026-11-08：`Failed to fetch` 不再摊给用户 —— 统一说「连不上本地后端 <addr>」，
    // 原文只留在 raw（横幅 title / 日志）。
    return {
      ok: false,
      kind: 'unreachable',
      detail: e instanceof Error && e.name === 'AbortError'
        ? `${backendOfflineHeadline()}（探测超时）`
        : backendOfflineHeadline(),
      raw: msg,
    }
  }
}
