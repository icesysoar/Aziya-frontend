/**
 * 测试环境夹具的显式判定（唯一出处）。
 *
 * 区分「仓内可复现资源」与「开发机可选夹具」：
 * - 仓内资源缺失 ⇒ 照常判红，绝不掩盖回归；
 * - 本机可选夹具（gitignore 的 example-node、用户 ~/.aziya/workflows、
 *   隔壁 DSH 仓原版样式、本地 dist 构建产物）在场时全量断言，缺席时明确标注
 *   「环境未在场」并按场景跳过或走确定性最小产物，不编造用户数据。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
export { isEnvironmentOnlyFixturePath } from './env-fixture-paths.ts'

export const TEST_REPO_ROOT = path.resolve(__dirname, '..')
export const LOCAL_SAMPLE_NODE = path.join(TEST_REPO_ROOT, 'node-packages', 'example-node')
export const DSH_REPO_ROOT = path.resolve(TEST_REPO_ROOT, '..', 'DSH')
export const USER_WORKFLOW_DIR = process.env.AZIYA_LOCK_WORKFLOWS || path.join(os.homedir(), '.aziya', 'workflows')
export const LOCAL_DIST_DIR = path.join(TEST_REPO_ROOT, 'dist')
export const LOCAL_DIST_ELECTRON_DIR = path.join(TEST_REPO_ROOT, 'dist-electron')
export const LOCAL_ASAR_BIN = path.join(TEST_REPO_ROOT, 'node_modules', '@electron', 'asar', 'bin', 'asar.js')

export function hasLocalSampleNode(): boolean {
  return fs.existsSync(path.join(LOCAL_SAMPLE_NODE, 'package.json'))
}

/** 隔壁 DSH 仓原版样式完整在场（h9 对照 / injector 原版样式断言用）。 */
export function hasDshOriginals(): boolean {
  const required = [
    '.build/shell-dsh-tokens.css',
    'scripts/dsw-to-an.mjs',
    'src/compiled-vendor/assets/dsh-tokens.css',
    'src/styles/dsh-sidebar-original.css',
  ]
  return required.every((rel) => fs.existsSync(path.join(DSH_REPO_ROOT, rel)))
}

/** 清单路径映射为本机实际路径；~/.aziya/ 前缀展开到当前用户数据根。 */
export function resolveFixturePath(relPath: string): string {
  const norm = relPath.replace(/\\/g, '/')
  if (norm.startsWith('~/.aziya/')) {
    return path.join(os.homedir(), '.aziya', norm.slice('~/.aziya/'.length))
  }
  return path.join(TEST_REPO_ROOT, norm)
}

/** 列出用户工作流目录中实际存在的 .json 文件（相对名，排除备份）。 */
export function listUserWorkflowFiles(): string[] {
  if (!fs.existsSync(USER_WORKFLOW_DIR)) return []
  return fs.readdirSync(USER_WORKFLOW_DIR)
    .filter((f) => f.endsWith('.json') && !f.includes('.bak') && fs.statSync(path.join(USER_WORKFLOW_DIR, f)).isFile())
    .sort()
}
