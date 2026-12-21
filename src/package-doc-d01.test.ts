import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'

/* D01 包说明文件守门：
 * ① 当前契约版本唯一真源 = contract-11，不升 contract-12；
 * ② README（包说明文件）把「类型/参数/端口/版本/权限/依赖」六类声明写到可查（字段 + 位置 + 判据）；
 * ③ README 字段表覆盖 schema 全部属性；样例代码不示范裸色值；
 * ④ 主契约 §3/§13.3 与 README 同源（依赖/导出/弃用行、C01 五种新参数词）。
 * 规则文件是给写包的人看的：不一致 = 写包的人按旧规则写、再被闸拦下。
 */
const repo = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8')
const readme = read('node-packages/README.md')
const contract = read('node-packages/PACKAGE-CONTRACT.md')
const schema = JSON.parse(read('node-packages/aziya.package.schema.json')) as { description: string; properties: Record<string, unknown> }
const tableLines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim().startsWith('|'))
const fenceAfter = (text: string, heading: string) => {
  const start = text.indexOf(heading)
  if (start < 0) return ''
  const open = text.indexOf('```', start)
  if (open < 0) return ''
  const bodyStart = text.indexOf('\n', open)
  const close = text.indexOf('```', bodyStart + 1)
  return close < 0 ? '' : text.slice(bodyStart + 1, close)
}

describe('D01 包说明文件：contract-11 为准，六类声明可查', () => {
  it('契约版本保持 contract-11，不升 contract-12', () => {
    expect(SHELL_PACKAGE_CONTRACT_VERSION).toBe('11')
    expect(contract).toMatch(/契约版本：`contract-11`/)
  })

  it('README 首屏以 contract-11 为准，不再写旧版本 contract-7', () => {
    expect(readme).toContain('contract-11')
    expect(readme).not.toMatch(/当前\s*contract-7/)
    expect(schema.description).toContain('contract-11')
    expect(schema.description).not.toContain('contract-7')
  })

  it('README 字段表覆盖 schema 全部 manifest 字段', () => {
    const rows = tableLines(readme)
    for (const field of Object.keys(schema.properties)) {
      expect(rows.some((row) => row.includes(`\`${field}\``)), `README 字段表缺：${field}`).toBe(true)
    }
    // permissions 行必须留在表内（内置布局段落之后会被解析成正文）
    expect(readme.indexOf('| `permissions` |')).toBeGreaterThan(0)
    expect(readme.indexOf('| `permissions` |')).toBeLessThan(readme.indexOf('内置布局（可选，锁定版）'))
  })

  it('README 有「六类声明总表」：类型/参数/端口/版本/权限/依赖各有字段与判据', () => {
    expect(readme).toContain('声明总表')
    for (const label of ['类型', '参数', '端口', '版本', '权限', '依赖']) {
      expect(readme).toMatch(new RegExp(`\\|\\s*${label}\\s*\\|`))
    }
    const start = readme.indexOf('声明总表')
    const end = readme.indexOf('## 4.', start)
    const section = readme.slice(start, end > start ? end : undefined)
    for (const token of ['types', 'widgets', 'inputs', 'outputs', 'version', 'permissions', 'dependencies', 'R1', 'R11', 'P6']) {
      expect(section, `声明总表缺：${token}`).toContain(token)
    }
  })

  it('README 前端样例不示范裸色值', () => {
    const sample = fenceAfter(readme, '## 4. 前端入口')
    expect(sample.length).toBeGreaterThan(50)
    expect(sample).not.toMatch(/color:\s*['"`](#[0-9a-fA-F]{3,8}|rgba?\(|hsla?\()/)
  })

  it('README 控件类型含 C01 五种新词，且端口规则含 contract-11 P4/P5/P6', () => {
    const widgetStart = readme.indexOf('### 4.3 控件类型')
    const widgetEnd = readme.indexOf('#### 4.3.1', widgetStart)
    const widgetSec = readme.slice(widgetStart, widgetEnd)
    for (const word of ['expression', 'color4', 'button', 'separator', 'directory']) {
      expect(widgetSec, `README 4.3 缺控件词：${word}`).toContain(word)
    }
    const portStart = readme.indexOf('### 4.4 端口规则')
    const portEnd = readme.indexOf('### 4.5', portStart)
    const portSec = readme.slice(portStart, portEnd)
    for (const token of ['P4', 'P5', 'P6', 'required: true', 'required: false', 'max_inputs', '端口']) {
      expect(portSec, `README 4.4 缺端口规则：${token}`).toContain(token)
    }
  })

  it('主契约 R7 副本仍全覆盖，模板副本逐字一致（不动用户 WIP 目录里的旧副本）', () => {
    const tpl = read('node-packages/_template/my-node/PACKAGE-CONTRACT.md')
    expect(tpl).toBe(contract)
    // 主契约本次不改内容（改了会让 WIP 目录 workbuddy-workflow 里的副本变陈旧，而 WIP 不许动）：
    // 新增说明只进 README.md（本文件），契约版本仍是 contract-11。
    expect(contract).toMatch(/契约版本：`contract-11`/)
  })
})
