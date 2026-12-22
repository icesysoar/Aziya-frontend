// @vitest-environment node
/** H02 version parity: release.config.json ↔ package.json ↔ workflows/Dockerfile ↔ latest.yml. */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { collectReleaseConfigIssues, readReleaseConfig } from './sys-release-config-check.ts'

const ROOT = path.join(__dirname, '..')
const run = (script: string) => execFileSync(process.execPath, [path.join(ROOT, script)], {
  cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
})

describe('H02 版本互校', () => {
  it('release.config.json 与 package.json / release.yml / Dockerfile 零漂移，CLI RC=0', () => {
    const cfg = readReleaseConfig(ROOT)
    expect(collectReleaseConfigIssues(ROOT)).toEqual([])
    const out = run('src/sys-release-config-check.ts')
    expect(out).toContain('[release-config] OK')
    expect(out).toContain(`node=${cfg.nodeVersion}`)
    expect(out).toContain(`electron=${cfg.toolchain.electron}`)
    expect(out).toContain(`electron-builder=${cfg.toolchain.electronBuilder}`)
    expect(out).toContain(cfg.docker.baseImage)
  })

  it('latest.yml 与 exe 产物版本互校如实区分一致/跳过，未把陈旧产物当成已对齐', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
    const latest = path.join(ROOT, 'out', 'latest.yml')
    let out = ''
    expect(() => { out = run('src/sys-version-parity.ts') }).not.toThrow()
    expect(out).toContain('CHECK=OK')
    expect(out).toContain(`① package.json（基准） —— ${pkg.version}`)
    if (fs.existsSync(latest)) {
      const yml = fs.readFileSync(latest, 'utf8')
      const hit = /^version:\s*([\d.]+)\s*$/m.exec(yml)
      if (hit && hit[1] !== pkg.version) {
        expect(out).toContain(`③ out/latest.yml —— 实测 ${hit[1]}`)
        expect(out).toContain('跳过')
        expect(out).not.toContain('VERSION-PARITY: OK 5/5')
      }
    }
  })

  it('引入真实版本漂移时检查器判红（合成副本，不触碰本仓文件）', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-h02-'))
    try {
      const rels = [
        'release.config.json', 'package.json',
        '.github/workflows/release.yml', '.github/workflows/docker-publish.yml',
        'docker/Dockerfile',
        'scripts/release/release.mjs', 'scripts/release/release-windows.cmd',
        'scripts/release/release-linux.sh', 'scripts/release/release-docker.sh',
      ]
      for (const rel of rels) {
        const dst = path.join(tmp, rel)
        fs.mkdirSync(path.dirname(dst), { recursive: true })
        fs.copyFileSync(path.join(ROOT, rel), dst)
      }
      expect(collectReleaseConfigIssues(tmp)).toEqual([])
      const pkgPath = path.join(tmp, 'package.json')
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
      pkg.devDependencies.electron = '0.0.0-drift'
      fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2))
      const issues = collectReleaseConfigIssues(tmp)
      expect(issues.some((i) => i.includes('electron 版本漂移'))).toBe(true)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
