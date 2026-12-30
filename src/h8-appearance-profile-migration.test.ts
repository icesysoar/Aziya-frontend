// @vitest-environment jsdom
// H8：契约加法修订 + Trae/WorkBuddy/EvoX 三档迁入壳目录（先写失败测试，再写实现）
// 口径：不改 H1 四档闭表与 DSH H2 档；颜色只用语义 token 名，禁硬编码色值与私有 CSS 变量。
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  HDA_APPEARANCE_PROFILE_IDS,
  HDA_APPEARANCE_PROFILES,
  loadDshProfile,
  loadEvoXProfile,
  loadHdaProfile,
  loadTraeProfile,
  loadWorkbuddyProfile,
  validateHdaAppearanceProfile,
} from './hda-appearance-registry.ts'
import { checkHdaAppearanceGate } from '../scripts/aziya-gates.mjs'
import {
  buildScopedProfileCss,
  injectScopedProfile,
  scopedProfileDeclarations,
} from './ui-hda-appearance-injector.ts'

const ROOT = path.resolve(__dirname, '..')
const MASTER = path.join(ROOT, 'node-packages', 'PACKAGE-CONTRACT.md')
const SHELL_TOKEN_REF = /^var\(--an-[a-z0-9-]+\)$/
const RAW_OR_PRIVATE = /(#[\da-f]{3,8}\b|rgba?\(|hsla?\(|var\(--(?!an-))/i

describe('H8 · 契约加法修订（r37 + §9.4 壳托管外观档）', () => {
  it('台账 r37 追加在 r36 之后、不升版本号，§9.4 写明壳托管外观档规则', () => {
    const text = fs.readFileSync(MASTER, 'utf8')
    expect(text).toMatch(/契约版本：`contract-11`/)
    expect(text).toMatch(/> r36 · 2026-12-28 ·[\s\S]*\n> r37 · 2026-12-30 ·/)
    const r37 = text.match(/^> r37 · .*$/m)?.[0] ?? ''
    for (const key of ['纯加法', '一份通用 HDA', '变体', '四档', '档名闭表', '白名单', '作用域注入', '档外判红', '样式归壳', '§9.4']) {
      expect(r37, `r37 台账缺：${key}`).toContain(key)
    }
    const secStart = text.indexOf('### 9.4 HDA 资产模型')
    const secEnd = text.indexOf('## 10. 后端连接标准')
    expect(secStart).toBeGreaterThan(0)
    expect(secEnd).toBeGreaterThan(secStart)
    const sec = text.slice(secStart, secEnd)
    for (const key of ['壳托管外观档', '一份通用 HDA', '档名闭表', '白名单', '作用域注入', '档外判红', '样式归壳', '包不 DIY']) {
      expect(sec, `§9.4 缺：${key}`).toContain(key)
    }
  })

  it('仓内每一份包内契约副本与主契约逐字一致（同步判据真源）', () => {
    const master = fs.readFileSync(MASTER, 'utf8')
    const pkgRoot = path.join(ROOT, 'node-packages')
    const copies: string[] = []
    const walk = (dir: string): void => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) walk(full)
        else if (entry.name === 'PACKAGE-CONTRACT.md' && full !== MASTER) copies.push(full)
      }
    }
    walk(pkgRoot)
    expect(copies.length).toBeGreaterThan(0)
    for (const file of copies) {
      expect(fs.readFileSync(file, 'utf8'), `陈旧副本：${path.relative(ROOT, file)}`).toBe(master)
    }
  })
})

describe('H8 · Trae / WorkBuddy / EvoX 三档迁入壳目录', () => {
  it('四档 load* 均可用、纯函数确定性、不为 H1 闭表增档', () => {
    expect(HDA_APPEARANCE_PROFILE_IDS).toEqual(['dsh', 'workbuddy', 'evox', 'trae'])
    const loaders = {
      dsh: loadDshProfile,
      workbuddy: loadWorkbuddyProfile,
      evox: loadEvoXProfile,
      trae: loadTraeProfile,
    }
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      const a = loadHdaProfile(id)
      const b = loaders[id]()
      expect(a, `${id} loadHdaProfile`).toBeTruthy()
      if (!a) throw new Error(`${id} loadHdaProfile 返回空`)
      expect(a).toEqual(b)
      expect(a).toEqual(loadHdaProfile(id))
      expect(validateHdaAppearanceProfile(a)).toEqual([])
      expect(a.accentToken).toBe(HDA_APPEARANCE_PROFILES[id].accentToken)
      expect(a.label).toBe(HDA_APPEARANCE_PROFILES[id].label)
      expect(a.workflow).toBe(HDA_APPEARANCE_PROFILES[id].workflow)
      expect(a.sourcePanels).toEqual(HDA_APPEARANCE_PROFILES[id].sourcePanels)
      expect(a.panelVariants).toEqual(HDA_APPEARANCE_PROFILES[id].panelVariants)
      for (const key of ['gap', 'padding', 'height']) {
        expect(a.metrics[key], `${id}.metrics.${key}`).toMatch(SHELL_TOKEN_REF)
      }
      expect(JSON.stringify(a)).not.toMatch(RAW_OR_PRIVATE)
    }
    expect(loadHdaProfile('fifth')).toBeNull()
  })

  it('三档按原版度量/语义 token 登记，零硬编码色值与零私有 CSS 变量', () => {
    const trae = loadTraeProfile()
    const workbuddy = loadWorkbuddyProfile()
    const evox = loadEvoXProfile()
    expect(trae.metrics.gap).toMatch(SHELL_TOKEN_REF)
    expect(workbuddy.metrics.gap).toMatch(SHELL_TOKEN_REF)
    expect(evox.metrics.gap).toMatch(SHELL_TOKEN_REF)
    for (const p of [trae, workbuddy, evox]) {
      for (const [role, value] of Object.entries(p.semanticTokens)) {
        expect(role, `${p.id} 语义角色`).toMatch(/^[a-zA-Z]+$/)
        expect(value, `${p.id}.${role}`).toMatch(SHELL_TOKEN_REF)
      }
      expect('nativeControlExceptions' in p ? p.nativeControlExceptions : {}).toEqual({})
    }
  })

  it('injectScopedProfile 对四档均可用，CSS 全在实例作用域内且通过 H5 契约闸', () => {
    for (const id of HDA_APPEARANCE_PROFILE_IDS) {
      const instanceId = `hda-h8-${id}`
      const css = buildScopedProfileCss(id, instanceId)
      const res = injectScopedProfile({ profileId: id, instanceId })
      expect(css, `${id} CSS 非空`).toBeTruthy()
      expect(res.ok, `${id} 注入成功`).toBe(true)
      expect(res.css).toBe(css)
      expect(res.gate.ok).toBe(true)
      expect(css).not.toContain('undefined')
      expect(css).not.toMatch(RAW_OR_PRIVATE)
      for (const sel of css.matchAll(/([^{}]+)\{/g)) {
        expect(sel[1].trim(), `${id} 选择器作用域`).toMatch(/^\[data-hda-instance-id="hda-h8-[a-z]+"\]/)
      }
      const decls = scopedProfileDeclarations(id, instanceId)
      const verdict = checkHdaAppearanceGate({ profileId: id, declarations: decls })
      expect(verdict.violations, `${id} 档内声明全部放行`).toEqual([])
      if (id !== 'dsh') expect(decls.some((d: any) => d.kind === 'native-control')).toBe(false)
    }
  })
})
