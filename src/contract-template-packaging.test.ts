import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/* 候选 3 seam：装机骨架必须随包进入安装目录，否则 shell_review 的「契约副本=主契约」永远报 contract-?。
   断言打包配置两处（extraResources 只读区 + extraFiles 安装根）都摆了 _template 目录。 */

const repo = process.cwd()

function readYml(): string {
  return fs.readFileSync(path.join(repo, 'dist-electron', 'electron-builder.yml'), 'utf8')
}

function sectionOf(text: string, name: string): string {
  const start = text.indexOf(`${name}:`)
  if (start < 0) return ''
  const rest = text.slice(start + name.length + 1)
  const next = rest.search(/\n\S/)
  return next < 0 ? rest : rest.slice(0, next)
}

describe('契约骨架随安装包分发', () => {
  const yml = readYml()

  it('仓内 _template 骨架本身齐全（主契约 + my-node 样例）', () => {
    expect(fs.existsSync(path.join(repo, 'node-packages', '_template', 'my-node', 'PACKAGE-CONTRACT.md'))).toBe(true)
    expect(fs.existsSync(path.join(repo, 'node-packages', '_template', 'HOW-TO.md'))).toBe(true)
  })

  it('extraResources 把 _template 目录铺到 resources/node-packages', () => {
    const sec = sectionOf(yml, 'extraResources')
    expect(sec).toMatch(/from:\s*node-packages\/_template/)
    expect(sec).toMatch(/to:\s*node-packages\/_template/)
  })

  it('extraFiles 把 _template 目录铺到安装根 node-packages（自审探测的那一格）', () => {
    const sec = sectionOf(yml, 'extraFiles')
    expect(sec).toMatch(/from:\s*node-packages\/_template/)
    expect(sec).toMatch(/to:\s*node-packages\/_template/)
  })
})
