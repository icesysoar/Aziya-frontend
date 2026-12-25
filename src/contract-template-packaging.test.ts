import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { PACKAGE_DOC_FILES } from './sys-package-docs.ts'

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

/* 给写包的人看的规则必须在安装目录里可见、自洽、不老旧：
 *  - 模板副本与主契约逐字一致（否则自审报「契约副本陈旧」，新作者复制模板拿到旧规则）
 *  - PACKAGE_DOC_FILES 固定清单的每一份，打包两处（extraResources + extraFiles）都摆到安装目录
 *  - §12 外观章节不引用壳源码路径（包作者看不到源码），且写全外观标准（新更新内容）
 */
describe('给包作者的规则：安装版可见、副本同文、不指向源码', () => {
  const yml = readYml()
  const master = fs.readFileSync(path.join(repo, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')

  it('模板副本与主契约逐字一致（防止作者从模板拿到旧规则）', () => {
    const tpl = fs.readFileSync(path.join(repo, 'node-packages', '_template', 'my-node', 'PACKAGE-CONTRACT.md'), 'utf8')
    expect(tpl).toBe(master)
  })

  it('仓内每一份包内契约副本都与主契约逐字一致（R7 不再留陈旧副本）', () => {
    const root = path.join(repo, 'node-packages')
    const copies: string[] = []
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name === 'PACKAGE-CONTRACT.md' && full !== path.join(root, 'PACKAGE-CONTRACT.md')) copies.push(full)
      }
    }
    walk(root)
    expect(copies.length).toBeGreaterThan(0)
    for (const file of copies) {
      expect(fs.readFileSync(file, 'utf8'), `陈旧副本：${path.relative(repo, file)}`).toBe(master)
    }
  })

  it('安装根 + resources 两处都铺 PACKAGE_DOC_FILES 每一份', () => {
    for (const name of PACKAGE_DOC_FILES) {
      expect(fs.existsSync(path.join(repo, 'node-packages', name))).toBe(true)
      expect(yml).toContain(`from: node-packages/${name}`)
      expect(yml).toContain(`to: node-packages/${name}`)
      const occurrences = yml.split(`from: node-packages/${name}`).length - 1
      expect(occurrences, `${name} 应同时进 extraResources 与 extraFiles`).toBeGreaterThanOrEqual(2)
    }
  })

  it('§12 外观标准写给包作者：不出现壳源码路径，关键标准写全', () => {
    const start = master.indexOf('## 12. 节点外观模型')
    const end = master.indexOf('## 13. 参数（Widget）完整规格')
    expect(start).toBeGreaterThan(0)
    expect(end).toBeGreaterThan(start)
    const sec = master.slice(start, end)
    // 包作者看不到壳源码 —— 这节不得再指路 src/ / *.ts
    expect(sec).not.toMatch(/src\//)
    expect(sec).not.toMatch(/\bnode-[a-z-]+\.ts\b/)
    // 本次更新的外观标准都在
    for (const key of ['外观全归壳', '端口位置', '出线角度', '数量逐形状配', '连线样式', '高分屏', '颜色铁律', 'DS-01', 'DS-03', '高对比', '色盲', '设计权归属']) {
      expect(sec, `§12 缺标准：${key}`).toContain(key)
    }
    // 首屏就给作者一句话结论（首屏 = 文首 + 修订台账；台账逐条追加，阈值随台账增长同步放宽）
    expect(master.slice(0, 3200)).toContain('外观全归壳')
  })

  it('contract-10 契约写明 SCM 两态与新官方面板（文档与代码同源）', () => {
    expect(master).toMatch(/契约版本：`contract-11`/)
    expect(master).toMatch(/`ctx\.panels\.agentChat`/)
    expect(master).toMatch(/`ctx\.panels\.explorer`/)
    expect(master).toMatch(/`ctx\.panels\.terminal`/)
    expect(master).toMatch(/mode\?: 'commit' \| 'publish'/)
    expect(master).toMatch(/toolbarStyle\?: 'icons' \| 'more'/)
  })
})
