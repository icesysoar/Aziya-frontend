import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  USER_DATA_OVERRIDE_ENV,
  defaultUserDataDir,
  resolveUserDataDir,
  isDefaultUserDataDir,
} from './core-userdata-isolation.ts'

/* 隔离副本的根因：主进程无条件 app.setPath('userData', appData/AziyaShell)，
 * 传进来的 --user-data-dir / env 全被覆盖 → 副本与 8201 共用 userData → Electron 单例锁顶掉用户实例。
 * 本规格钉住一条安全判据：显式绝对路径才隔离；没给/给错一律回退默认，现网 8201 行为不变。 */

const APP_DATA = 'C:\\Users\\Soara\\AppData\\Roaming'
const DEFAULT = path.join(APP_DATA, 'AziyaShell')

describe('userData 隔离判据（绝不顶掉 8201）', () => {
  it('未设覆盖变量 → 回退默认路径，现网行为不变', () => {
    const r = resolveUserDataDir({}, APP_DATA)
    expect(r.dir).toBe(DEFAULT)
    expect(r.isolated).toBe(false)
    expect(r.reason).toMatch(/默认/)
  })

  it('显式绝对路径 → 采用（隔离副本可用）', () => {
    const dir = 'C:\\Temp\\aziya-isolated-001'
    const r = resolveUserDataDir({ [USER_DATA_OVERRIDE_ENV]: dir }, APP_DATA)
    expect(r.dir).toBe(dir)
    expect(r.isolated).toBe(true)
  })

  it('POSIX 绝对路径同样认', () => {
    const dir = '/tmp/aziya-isolated-002'
    const r = resolveUserDataDir({ [USER_DATA_OVERRIDE_ENV]: dir }, APP_DATA)
    expect(r.dir).toBe(dir)
    expect(r.isolated).toBe(true)
  })

  it('相对路径拒绝并回退，防误配把隔离写成默认', () => {
    const r = resolveUserDataDir({ [USER_DATA_OVERRIDE_ENV]: 'relative/ud' }, APP_DATA)
    expect(r.dir).toBe(DEFAULT)
    expect(r.isolated).toBe(false)
  })

  it('空白值拒绝并回退', () => {
    const r = resolveUserDataDir({ [USER_DATA_OVERRIDE_ENV]: '   ' }, APP_DATA)
    expect(r.dir).toBe(DEFAULT)
    expect(r.isolated).toBe(false)
  })

  it('关键证伪：显式目录绝不等于默认目录（相等就会顶掉用户实例）', () => {
    const dir = path.join(APP_DATA, 'AziyaShell-ISOLATED')
    const r = resolveUserDataDir({ [USER_DATA_OVERRIDE_ENV]: dir }, APP_DATA)
    expect(r.dir).not.toBe(DEFAULT)
    expect(isDefaultUserDataDir(r.dir, APP_DATA)).toBe(false)
    expect(isDefaultUserDataDir(DEFAULT, APP_DATA)).toBe(true)
  })

  it('默认路径拼法仍是唯一真相源', () => {
    expect(defaultUserDataDir(APP_DATA)).toBe(DEFAULT)
  })

  it('主进程真的接了判据，不再无条件写死（源码断言，防有函数没接线）', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/sys-electron-main.ts'), 'utf8')
    expect(src).toContain('resolveUserDataDir(')
    expect(src).toContain(USER_DATA_OVERRIDE_ENV)
    // 旧写法必须消失：app.setPath('userData', path.join(app.getPath('appData'), 'AziyaShell'))
    expect(src).not.toMatch(/app\.setPath\('userData'\s*,\s*path\.join\(/)
  })
})
