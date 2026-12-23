// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const SRC = resolve(process.cwd(), 'src/SettingsModal.vue')
const source = readFileSync(SRC, 'utf8')

// 回归闸：fork 时丢了 scopeOf / renderRoleContextEditor 的定义（调用点还在），
// 文件头 @ts-nocheck 让类型检查看不见，模型页一渲染就 ReferenceError、卡死在「加载中…」。
describe('模型页渲染守卫：被调用的辅助函数必须有定义', () => {
  it('scopeOf 有函数定义（模型页页签过滤器依赖它，缺失即整页崩）', () => {
    expect(source, 'scopeOf 被调用但无定义 → 模型页卡死在加载中').toMatch(/function scopeOf\(/)
  })

  it('renderRoleContextEditor 有函数定义（「模型用途」页上下文编辑器依赖它）', () => {
    expect(source, 'renderRoleContextEditor 被调用但无定义 → 模型用途页报错').toMatch(/function renderRoleContextEditor\(/)
  })

  it('scopeOf 的档位判据走单一真相源 providerScopeOf，import 不得被删', () => {
    expect(source, 'scopeOf 依赖 providerScopeOf，import 被删会再次崩').toMatch(
      /import\s*\{[^}]*providerScopeOf[^}]*\}\s*from\s*['"][^'"]*llm-provider-models/
    )
  })
})
