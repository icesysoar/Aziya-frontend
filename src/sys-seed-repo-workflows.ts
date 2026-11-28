/**
 * seed-repo-workflows.ts —— 开发/裸跑状态下，出厂工作流与示例资产怎么进到用户根。
 *
 * 装机档走的是 `resources/system/{workflows,assets}` → `seedSystemRoots`（Electron 首启播种）；
 * 但开发态的 `process.resourcesPath` 指向 `node_modules/electron/dist/resources`，
 * 那一格里没有 `system/` ⇒ 播种整步报缺源、用户列表永远看不到出厂的图。
 * 这一手就是把仓库里入库的 `system-seed/` 接到应用真正读的那几根
 * （`WORKFLOWS_ROOT` + 隐私根下的 `media/inputs`、`media/geo3d`、`verify`）。
 *
 * 边界与 seed-repo-tasks 同型：① 只补少的，目标已有 ⇒ 一个字节不动（用户改过的不会被洗回出厂版）；
 * ② 源一个字节不动；③ 打包态 PROJECT_ROOT 在 asar 里、`system-seed` 本来就不在场 ⇒ 安静跳过。
 * 多一条：**用户删过的出厂件不复活** —— 记账落在 settings 那一格（与 Electron 侧共读同一份）。
 * 资产三格与装机首启共用 `seedFactoryAssets`：落点、指纹键都只在那处定义。
 */
import fs from 'node:fs'
import path from 'node:path'
import { PROJECT_ROOT, WORKFLOWS_ROOT, settingsFile, PRIVATE_ROOT } from './core-runtime-data.ts'
import {
  SEED_FACTORY_FINGERPRINTS,
  SEED_WORKFLOWS_RECEIPT,
  seedFactoryAssets,
  seedWorkspace,
  type SeedResult,
  type SystemSeedAssetKey,
} from './sys-seed-workspace.ts'
export interface RepoWorkflowsSeed {
  /** 本次真的铺下去的出厂工作流文件名 */
  copied: string[]
  /** 本次刷新的出厂工作流（出厂件更新 + 用户没动过 ⇒ 换新版；与装机侧同一份指纹记账） */
  refreshed: string[]
  /** 目标已有 / 用户删过 ⇒ 一个字节没动的文件名 */
  skipped: string[]
  /** 只有「该补而没补成」才写这里；正当跳过（源不在场 / 已在盘上）留空串 */
  error: string
  /** 出厂示例资产三格（media/inputs、media/geo3d、verify）的播种读数 */
  assets: Partial<Record<SystemSeedAssetKey, SeedResult>>
}

/** 仓库那份出厂工作流目录（`system-seed/` 是入库的、审得动的出厂件） */
function repoWorkflowsDir(): string {
  return path.join(PROJECT_ROOT, 'system-seed', 'workflows')
}

/** 仓库那份出厂件根（其下有 `assets/`，与装机 `resources/system` 同形） */
function repoFactoryRoot(): string {
  return path.join(PROJECT_ROOT, 'system-seed')
}

/** 播种记账落点：隐私根 settings 那一格，与 Electron 侧 `seedSystemRoots` 同一份 */
function workflowSeedReceipt(): string {
  return settingsFile(PRIVATE_ROOT, SEED_WORKFLOWS_RECEIPT)
}

export function seedRepoWorkflows(
  srcDir = repoWorkflowsDir(),
  dstDir = WORKFLOWS_ROOT,
  receiptFile = workflowSeedReceipt(),
  factoryRoot = repoFactoryRoot(),
  privateRoot = PRIVATE_ROOT,
): RepoWorkflowsSeed {
  const out: RepoWorkflowsSeed = { copied: [], refreshed: [], skipped: [], error: '', assets: {} }
  const fingerprintsFile = settingsFile(privateRoot, SEED_FACTORY_FINGERPRINTS)
  try {
    if (srcDir && dstDir && fs.existsSync(srcDir)) {
      const r = seedWorkspace(srcDir, dstDir, { receiptFile, fingerprintsFile, fingerprintRoot: 'workflows' })
      out.copied = r.copied
      out.refreshed = r.refreshed
      out.skipped = r.skipped
    }
  } catch (e) {
    out.error = (e as Error).message
  }
  // 开发态首启同样要拿到示例资产：`comp` / `geo3d` 缺资产时会在运行期报缺，
  // 而这一档的 `resources/system` 本来就不在场，只能从仓库那份铺。
  try {
    out.assets = seedFactoryAssets(factoryRoot, privateRoot, fingerprintsFile)
  } catch (e) {
    out.error = out.error || (e as Error).message
  }
  return out
}
