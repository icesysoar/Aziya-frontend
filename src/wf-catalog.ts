/**
 * wf-catalog.ts — 工作流版本历史 + 自定义模板同步层（，数据本地化 Phase H）
 * ============================================================================
 * 口径：盘上（data/workflow-versions.json + data/custom-templates.json，经 mock
 * /api/workflow-versions 与 /api/custom-templates）= 真相源；localStorage 降离线兜底。
 * - 开机 hydrateWfCatalog()（main.ts 设置闸门后 await）：盘上有表 → 覆写本地镜像；
 *   盘上空 + 本地有存量 → 一次性上行迁移（幂等闸门，重放由服务端按 id upsert 兜底幂等）。
 * - 写口：版本整表 PUT（单一写者，store 每次全量序列化）；模板按 id POST/DELETE
 *   （服务端增删，防多写点 read-all-write-all 丢项）。失败=console.warn 不阻断。
 * - 本模块只做传输与水合，不持有响应式状态（template-store 消费返回值，防循环依赖）。
 */
// ⚠️ 带 .ts 扩展是硬要求：本模块进 vitest/Node 直跑单测图（type-stripping 无扩展名解析）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { lsGet, lsSet } from './core-safe-storage.ts'
import { buildConnectionConfig } from './core-connection-config.ts'
const VERSIONS_LS_KEY = 'openaziya:workflow-versions'
export const CUSTOM_TPL_LS_KEY = 'alpha_custom_templates'
const MIGRATED_VERSIONS_KEY = 'openaziya.wfCatalog.versionsMigrated'
const MIGRATED_TPL_KEY = 'openaziya.wfCatalog.templatesMigrated'

export type CatalogMode = 'server' | 'migrated' | 'empty' | 'offline'

export interface WfCatalogResult {
  /** 水合后的权威列表；null = 该域离线（本地镜像原样生效） */
  versions: any[] | null
  templates: any[] | null
  mode: { versions: CatalogMode; templates: CatalogMode }
}

/** 解析 localStorage 里的 JSON 数组；非数组/坏串 → null（不参与迁移判定） */
function parseLocalArray(key: string): any[] | null {
  const raw = lsGet(key)
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) && v.length > 0 ? v : null
  } catch { return null }
}

async function getDoc(path: string): Promise<any | null> {
  try {
    return await restFetch(buildConnectionConfig(), path, { timeout: 2000 })
  } catch (e) {
    console.warn('[wf-catalog] ' + path + ' 不可达（离线兜底）:', String(e))
    return null
  }
}

/**
 * 开机水合两域（永不抛错）。两域独立判定：一域离线不拖累另一域。
 * 须在 Pinia store 初始化之前 await —— store setup 直读 localStorage 即得水合值。
 */
export async function hydrateWfCatalog(): Promise<WfCatalogResult> {
  const [serverVersions, serverTemplates] = await Promise.all([
    getDoc('/api/workflow-versions'),
    getDoc('/api/custom-templates'),
  ])
  const mode: { versions: CatalogMode; templates: CatalogMode } = { versions: 'offline', templates: 'offline' }

  // ── 版本域 ──
  let versions: any[] | null = null
  if (Array.isArray(serverVersions)) {
    if (serverVersions.length > 0) {
      lsSet(VERSIONS_LS_KEY, JSON.stringify(serverVersions))
      versions = serverVersions
      mode.versions = 'server'
    } else {
      const local = parseLocalArray(VERSIONS_LS_KEY)
      if (local && !lsGet(MIGRATED_VERSIONS_KEY)) {
        try {
          await restFetch(buildConnectionConfig(), '/api/workflow-versions', { method: 'PUT', body: local, timeout: 5000 })
          lsSet(MIGRATED_VERSIONS_KEY, '1')
          versions = local
          mode.versions = 'migrated'
        } catch (e) {
          console.warn('[wf-catalog] 版本上行迁移失败（下次启动重试）:', String(e))
        }
      } else {
        mode.versions = 'empty'
      }
    }
  }

  // ── 模板域（POST 按 id upsert，服务端幂等 → 重放/多窗口同推都安全）──
  let templates: any[] | null = null
  if (Array.isArray(serverTemplates)) {
    if (serverTemplates.length > 0) {
      lsSet(CUSTOM_TPL_LS_KEY, JSON.stringify(serverTemplates))
      templates = serverTemplates
      mode.templates = 'server'
    } else {
      const local = parseLocalArray(CUSTOM_TPL_LS_KEY)
      if (local && !lsGet(MIGRATED_TPL_KEY)) {
        try {
          for (const tpl of local) {
            await restFetch(buildConnectionConfig(), '/api/custom-templates', { method: 'POST', body: tpl, timeout: 5000 })
          }
          lsSet(MIGRATED_TPL_KEY, '1')
          templates = local
          mode.templates = 'migrated'
        } catch (e) {
          console.warn('[wf-catalog] 模板上行迁移失败（下次启动重试）:', String(e))
        }
      } else {
        mode.templates = 'empty'
      }
    }
  }

  return { versions, templates, mode }
}

/** 版本整表上盘（store persistVersions 收口调用；fire-and-forget，断网=下次写再推） */
export async function pushVersions(versions: any[]): Promise<void> {
  try {
    await restFetch(buildConnectionConfig(), '/api/workflow-versions', { method: 'PUT', body: versions, timeout: 5000 })
  } catch (e) {
    console.warn('[wf-catalog] 版本上盘失败（离线兜底）:', String(e))
  }
}

/** 模板按 id 新增/覆盖上盘（template-store addCustomTemplate 调用） */
export async function postTemplate(tpl: any): Promise<void> {
  try {
    await restFetch(buildConnectionConfig(), '/api/custom-templates', { method: 'POST', body: tpl, timeout: 5000 })
  } catch (e) {
    console.warn('[wf-catalog] 模板上盘失败（离线兜底）:', String(e))
  }
}

/** 模板按 id 删除上盘（removeCustomTemplate 调用） */
export async function deleteTemplate(id: string): Promise<void> {
  try {
    await restFetch(buildConnectionConfig(), '/api/custom-templates/' + encodeURIComponent(id), { method: 'DELETE', timeout: 5000 })
  } catch (e) {
    console.warn('[wf-catalog] 模板删除上盘失败（离线兜底）:', String(e))
  }
}
