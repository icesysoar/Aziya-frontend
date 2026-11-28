// ============================================================================
// W1-③: 依赖预检（用户 2026-11-07 改口径：结论只进日志，不再挂画布横幅）
// ============================================================================
// `/api/run/capabilities` 此前只有 Agent / MCP 在读。打开工作流（alpha-load-graph）
// 与点运行前各刷一次，把「为什么跑不了 / 缺什么 / 去哪配」折成**一行汇总**写进
// 统一日志（网页日志面板可见 + 经 /api/logs/ui 落文件），一次失败只记一条。
// 重跑入口在 tab 右键菜单「预检并记录」，不新造常驻横幅。
// ============================================================================
import { onMounted, onUnmounted, ref } from 'vue'
import { buildConnectionConfig } from '../../../src/core-connection-config.ts'
import { restFetch } from '../../net/core/net-rest.ts'
import { isLightBootEntry } from '../../../src/sys-boot-entry.ts'
import { readinessLogLine, type ReadinessLike } from './task-run-readiness-log.ts'
import { logNotice } from '../../../src/core-execution-status.ts'
interface CapabilityItem {
    page?: unknown
    nodes?: unknown
    edges?: unknown
    runnable?: unknown
    missingExecutors?: unknown
    ready?: unknown
    blockedBy?: unknown
}

interface CapabilitiesPayload {
    workflows?: CapabilityItem[]
}

export interface RunReadiness {
    page: string
    /** 盘上有没有这份文档的预检记录（false = 未知，不是"就绪"） */
    known: boolean
    runnable: boolean | null
    ready: boolean | null
    missingExecutors: string[]
    blockedBy: string[]
    nodes: number | null
    error: string
}

function emptyReadiness(page: string, error = ''): RunReadiness {
    return { page, known: false, runnable: null, ready: null, missingExecutors: [], blockedBy: [], nodes: null, error }
}

function currentPage(): string {
    return String((window as unknown as { __NODE_PAGE?: unknown }).__NODE_PAGE || '')
}

function stringsOf(v: unknown): string[] {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []
}

/**
 * 一个画布实例一份：CanvasPanel 用它取当前页的预检结论；
 * 换页事件（alpha-load-graph）与显式 refresh() 都会刷新。
 */
export function useRunReadiness() {
    const readiness = ref<RunReadiness>(emptyReadiness(''))
    const loading = ref(false)
    let inflight = 0
    /** 上一次写进日志的整行（一次失败只记一条：同一条不重复刷） */
    let lastLogged = ''

    /** 日志落盘（经既有的界面日志入口，不新增独立通道）——写不进去不影响预检 */
    async function persistLog(line: string, page: string) {
        try {
            await restFetch(buildConnectionConfig(), '/api/logs/ui', {
                method: 'POST',
                timeout: 4000,
                body: { level: 'warn', page, message: line },
            })
        } catch { /* 后端不可达时日志面板里那条已经在了，文件这半失败不报 */ }
    }

    function maybeLog(page: string) {
        const line = readinessLogLine(readiness.value as ReadinessLike)
        if (!line) {
            lastLogged = '' // 恢复正常后清签名：下次再坏要能重新记一条
            return
        }
        if (line === lastLogged) return
        lastLogged = line
        logNotice('warning', line)
        void persistLog(line, page)
    }

    async function refresh(page = currentPage()) {
        const seq = ++inflight
        if (!page) {
            readiness.value = emptyReadiness('')
            return
        }
        loading.value = true
        try {
            const data = (await restFetch(buildConnectionConfig(), '/api/run/capabilities', {
                timeout: 8000,
            })) as CapabilitiesPayload
            if (seq !== inflight) return
            const list = Array.isArray(data?.workflows) ? data.workflows : []
            const item = list.find((w) => String(w?.page || '') === page)
            if (!item) {
                // 空白工作流 / 盘上还没落过这份文档 = 无预检记录（不冒充"就绪"）
                readiness.value = emptyReadiness(page)
                return
            }
            readiness.value = {
                page,
                known: true,
                runnable: typeof item.runnable === 'boolean' ? item.runnable : null,
                ready: typeof item.ready === 'boolean' ? item.ready : null,
                missingExecutors: stringsOf(item.missingExecutors),
                blockedBy: stringsOf(item.blockedBy),
                nodes: typeof item.nodes === 'number' ? item.nodes : null,
                error: '',
            }
        } catch (e) {
            if (seq !== inflight) return
            const msg = e instanceof Error ? e.message : String(e)
            readiness.value = emptyReadiness(page, msg || '后端不可达')
        } finally {
            if (seq === inflight) {
                loading.value = false
                maybeLog(page)
            }
        }
    }

    function onGraphLoaded() {
        void refresh()
    }

    /**
     * 副窗（设置 / 仓库 / 日志 / 内置浏览器）不跑工作流 ⇒ 依赖预检对它没有意义：
     * 每次点开都白打两次 GET（`/api/logs/ui` + `/api/run/capabilities`），2026-11-12 收口。
     * 判据读 `lib/boot-entry.ts` 的 `isLightBootEntry`（唯一出处，与渲染层同一张表）。
     * ⚠ 早退点在 `onMounted` 之前 —— 下面那三个画布事件监听也是主窗的事，副窗一个都不触发。
     */
    if (typeof window !== 'undefined' && isLightBootEntry(window.location.hash)) {
        return { readiness, loading, refresh, currentPage }
    }

    onMounted(() => {
        window.addEventListener('alpha-load-graph', onGraphLoaded)
        window.addEventListener('alpha-workflow-saved', onGraphLoaded)
        // 画布点运行前也会刷一次（CanvasPanel → 事件 → 这里），避免刚补好的缺口还显示旧的
        window.addEventListener('w1-refresh-readiness', onGraphLoaded)
        void refresh()
    })
    onUnmounted(() => {
        window.removeEventListener('alpha-load-graph', onGraphLoaded)
        window.removeEventListener('alpha-workflow-saved', onGraphLoaded)
        window.removeEventListener('w1-refresh-readiness', onGraphLoaded)
        inflight++
    })

    return { readiness, loading, refresh, currentPage }
}
