// @vitest-environment node
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildLatestLinuxYml, metaFileOf, parseUpdateYml, verifyUpdateMeta } from './sys-release-update-meta.ts'
import { collectReleaseConfigIssues } from './sys-release-config-check.ts'

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-release-meta-test-'))
}

describe('发布更新元数据 latest.yml / latest-linux.yml', () => {
  it('合并的 latest-linux.yml 同时挂 AppImage 与 deb，且校验通过', () => {
    const dir = tmpDir()
    const ver = '9.9.9'
    const app = `Aziya-${ver}-Linux-x86_64.AppImage`
    const deb = `Aziya-${ver}-Linux-amd64.deb`
    fs.writeFileSync(path.join(dir, app), 'fake-appimage-content')
    fs.writeFileSync(path.join(dir, deb), 'fake-deb-content-longer')
    const yml = buildLatestLinuxYml({ version: ver, appImage: metaFileOf(dir, app), deb: metaFileOf(dir, deb), releaseDate: '2026-01-02T03:04:05.000Z' })
    fs.writeFileSync(path.join(dir, 'latest-linux.yml'), yml)
    const parsed = parseUpdateYml(yml)
    expect(parsed.version).toBe(ver)
    expect(parsed.path).toBe(app)
    expect(parsed.files.map((f) => f.name)).toEqual([app, deb])
    expect(verifyUpdateMeta({ platform: 'linux', outDir: dir, version: ver })).toEqual([])
  })

  it('Windows latest.yml：文件被改动/缺失都能判红', () => {
    const dir = tmpDir()
    const ver = '1.2.3'
    const exe = `Aziya-${ver}-Windows-x64.exe`
    fs.writeFileSync(path.join(dir, exe), 'exe-bytes')
    fs.writeFileSync(path.join(dir, exe + '.blockmap'), 'bm')
    const meta = metaFileOf(dir, exe)
    fs.writeFileSync(
      path.join(dir, 'latest.yml'),
      `version: ${ver}\nfiles:\n  - url: ${exe}\n    sha512: ${meta.sha512}\n    size: ${meta.size}\npath: ${exe}\nsha512: ${meta.sha512}\n`,
    )
    expect(verifyUpdateMeta({ platform: 'win', outDir: dir, version: ver })).toEqual([])
    // 篡改文件内容 → sha512/大小不符
    fs.writeFileSync(path.join(dir, exe), 'tampered')
    const bad = verifyUpdateMeta({ platform: 'win', outDir: dir, version: ver })
    expect(bad.join('\n')).toMatch(/大小不符|sha512/)
    // 版本号不符
    const badVer = verifyUpdateMeta({ platform: 'win', outDir: dir, version: '9.9.9' })
    expect(badVer.join('\n')).toContain('version')
  })

  it('Linux 只有单条目（缺 deb）时判红', () => {
    const dir = tmpDir()
    const ver = '2.0.0'
    const app = `Aziya-${ver}-Linux-x86_64.AppImage`
    fs.writeFileSync(path.join(dir, app), 'app')
    const meta = metaFileOf(dir, app)
    const yml = `version: ${ver}\nfiles:\n  - url: ${app}\n    sha512: ${meta.sha512}\n    size: ${meta.size}\npath: ${app}\nsha512: ${meta.sha512}\n`
    const issues = verifyUpdateMeta({ platform: 'linux', outDir: dir, version: ver, ymlText: yml })
    expect(issues.join('\n')).toContain('deb')
  })
})

describe('发版参数固定化闸门', () => {
  it('当前仓库的 release.config.json 与 package.json / workflows / Dockerfile 一致', () => {
    const root = path.resolve(__dirname, '..')
    expect(collectReleaseConfigIssues(root)).toEqual([])
  })
})
