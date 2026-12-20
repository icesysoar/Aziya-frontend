/**
 * sys-release-config-check.ts —— 发版参数固定化闸门。
 *
 * 三处必须说同一句话：release.config.json（配置）↔ package.json / workflows / Dockerfile（真实构建参数）。
 * 任何一处漂了（比如悄悄升级 electron、换 runner、换 nginx 基础镜像），这里直接红灯，不让「不同版本参数不一样」的坑再出现。
 *
 * 用法：node src/sys-release-config-check.ts
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export type ReleaseConfig = {
  schemaVersion: number
  repo: string
  releaseWorkflow: string
  nodeVersion: string
  runners: { windows: string; linux: string }
  toolchain: { electron: string; electronBuilder: string }
  docker: { baseImage: string; platforms: string[] }
  targets: Record<string, unknown>
}

export function readReleaseConfig(root: string): ReleaseConfig {
  return JSON.parse(fs.readFileSync(path.join(root, 'release.config.json'), 'utf8')) as ReleaseConfig
}

/** 返回问题列表（空 = 通过）。导出给单测。 */
export function collectReleaseConfigIssues(root: string): string[] {
  const issues: string[] = []
  const cfg = readReleaseConfig(root)
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
  const pkg = JSON.parse(read('package.json')) as {
    version: string
    devDependencies: Record<string, string>
    dependencies: Record<string, string>
  }
  const wf = read(`.github/workflows/${cfg.releaseWorkflow}`)
  const dockerWf = read('.github/workflows/docker-publish.yml')
  const dockerfile = read('docker/Dockerfile')

  if (cfg.schemaVersion !== 1) issues.push(`release.config.json schemaVersion=${cfg.schemaVersion} 不支持（期望 1）`)
  if (pkg.devDependencies.electron !== cfg.toolchain.electron) {
    issues.push(`electron 版本漂移：package.json=${pkg.devDependencies.electron}，release.config.json=${cfg.toolchain.electron}`)
  }
  if (pkg.devDependencies['electron-builder'] !== cfg.toolchain.electronBuilder) {
    issues.push(`electron-builder 版本漂移：package.json=${pkg.devDependencies['electron-builder']}，release.config.json=${cfg.toolchain.electronBuilder}`)
  }
  if (!wf.includes(`NODE_VERSION: "${cfg.nodeVersion}"`)) {
    issues.push(`release.yml 未把 node 固定在 ${cfg.nodeVersion}（期望出现 NODE_VERSION: "${cfg.nodeVersion}"）`)
  }
  if (!wf.includes(`runs-on: ${cfg.runners.windows}`)) {
    issues.push(`release.yml Windows runner 未固定为 ${cfg.runners.windows}`)
  }
  if (!wf.includes(`runs-on: ${cfg.runners.linux}`)) {
    issues.push(`release.yml Linux runner 未固定为 ${cfg.runners.linux}`)
  }
  if (!dockerfile.includes(`FROM ${cfg.docker.baseImage}`)) {
    issues.push(`docker/Dockerfile 基础镜像未固定为 ${cfg.docker.baseImage}`)
  }
  for (const platform of cfg.docker.platforms) {
    if (!dockerWf.includes(platform)) issues.push(`docker-publish.yml 未包含固定平台 ${platform}`)
  }
  if (!dockerWf.includes('workflow_call')) {
    issues.push('docker-publish.yml 需要支持 workflow_call，才能随 release.yml 一体发版')
  }
  for (const rel of ['scripts/release/release.mjs', 'scripts/release/release-windows.cmd', 'scripts/release/release-linux.sh', 'scripts/release/release-docker.sh']) {
    if (!fs.existsSync(path.join(root, rel))) issues.push(`缺少发版脚本：${rel}`)
  }
  return issues
}

function main(): number {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const issues = collectReleaseConfigIssues(root)
  if (issues.length) {
    console.error('[release-config] 发版参数不一致：')
    for (const i of issues) console.error('  - ' + i)
    return 1
  }
  const cfg = readReleaseConfig(root)
  console.log(`[release-config] OK · node=${cfg.nodeVersion} electron=${cfg.toolchain.electron} electron-builder=${cfg.toolchain.electronBuilder}`)
  console.log(`[release-config] runners: windows=${cfg.runners.windows} linux=${cfg.runners.linux} · docker=${cfg.docker.baseImage}`)
  return 0
}

if ((process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/sys-release-config-check.ts')) {
  process.exit(main())
}
