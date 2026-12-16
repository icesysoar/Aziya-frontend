// @vitest-environment jsdom
/**
 * 聊天页样板契约闸 —— 先于实现写，锁「页面长什么样」的可核验形状：
 *  1. 四块官方积木：messages / composer / toolcard / context，缺一块就是包作者又自己画外壳
 *  2. 22 槽位参数面板由槽位数据驱动，不手写控件
 *  3. 组件样式零硬编码颜色（所有颜色必须走壳 token）
 *  4. 独立 hash 入口是轻启动（副窗不跑主窗那三条定时器 / WebSocket / 工作流加载）
 * 本测试锁的是外壳形状与数据来源，不镜像组件内部实现细节。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url))

describe('聊天页样板 · 四块积木与 22 槽位', () => {
  it('四块官方积木齐全，且每块都声明了落栏', async () => {
    const mod = await import('./chat-workbench-data.ts')
    const ids = mod.CHAT_BLOCKS.map((b) => b.id)
    expect(ids).toEqual(['chat.messages', 'chat.composer', 'chat.toolcard', 'chat.context'])
    for (const b of mod.CHAT_BLOCKS) {
      expect(b.zone, `${b.id} 必须有落栏`).toBeTruthy()
      expect(b.title, `${b.id} 必须有标题`).toBeTruthy()
    }
  })

  it('参数面板 22 槽位由数据驱动，分组覆盖 6 组，控件型都在官方词表', async () => {
    const [data, reg] = await Promise.all([
      import('./chat-workbench-data.ts'),
      import('./core-registry.ts'),
    ])
    expect(data.AGENT_SLOTS).toHaveLength(22)
    const groups = new Set(data.AGENT_SLOTS.map((s) => s.group))
    expect([...groups].sort()).toEqual(['A 身份', 'B 模型', 'C 工具与技能', 'D 连接与凭据', 'E 权限与模式', 'F 预算与上下文'].sort())
    for (const s of data.AGENT_SLOTS) {
      expect(s.slot, '每槽位必须有语义 ID').toBeTruthy()
      expect(reg.uiTypeOf(s.kind), `${s.slot} 的控件型 ${s.kind} 未注册`).not.toBeNull()
    }
    // 新补的两型必须真的出现在页面里，否则等于只补了注册表没接上
    const kinds = new Set(data.AGENT_SLOTS.map((s) => s.kind))
    expect(kinds.has('multi-select')).toBe(true)
    expect(kinds.has('struct-list')).toBe(true)
  })

  it('槽位 ID 与槽位表一一对应，不多不少', async () => {
    const mod = await import('./chat-workbench-data.ts')
    const expected = [
      'agent.name', 'agent.description', 'agent.avatar', 'agent.instructions',
      'model.primary', 'model.tier', 'model.provider', 'model.reasoning', 'model.compact',
      'tools.allowed', 'tools.denied', 'skills.refs',
      'mcp.servers', 'credentials.api_key',
      'permission.mode', 'agent.mode', 'scope.projects',
      'limits.max_turns', 'context.window', 'context.reserve', 'context.keep_recent', 'context.pin_after_plan',
    ]
    expect(mod.AGENT_SLOTS.map((s) => s.slot).sort()).toEqual([...expected].sort())
  })
})

describe('聊天页样板 · 样式与入口', () => {
  it('页面样式零硬编码颜色：颜色只能来自壳 token', () => {
    const css = fs.readFileSync(path.join(SRC_DIR, 'ui-chat-workbench.css'), 'utf8')
    // 只扫真正的颜色字面量；url(#id) / svg#id / 注释不算
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const hex = code.match(/#[0-9a-fA-F]{3,8}\b/g) || []
    const fn = code.match(/\b(?:rgba?|hsla?)\s*\(/gi) || []
    expect({ hex, fn }, `硬编码颜色：${[...hex, ...fn].join(', ')}`).toEqual({ hex: [], fn: [] })
    // 必须有 token 消费，否则「零硬编码」也可以用「什么颜色都不上」蒙混
    expect(/\/\*\s*token/.test(code) || /var\(--/.test(code)).toBe(true)
  })

  it('聊天页 hash 走轻启动：不跑主窗工作流加载与定时器', async () => {
    const [shared, boot] = await Promise.all([
      import('./chat-workbench-shared.ts'),
      import('./sys-boot-entry.ts'),
    ])
    expect(shared.CHAT_WORKBENCH_HASH).toBe('chat')
    expect(boot.isLightBootEntry(`#/${shared.CHAT_WORKBENCH_HASH}`)).toBe(true)
  })

  it('页面组件可挂载，四块积木都出现在真实 DOM，参数面板出 22 行', async () => {
    const [{ default: ChatWorkbench }, { mount }] = await Promise.all([
      import('./ui-ChatWorkbench.vue'),
      import('@vue/test-utils'),
    ])
    const wrapper = mount(ChatWorkbench)
    for (const id of ['chat.messages', 'chat.composer', 'chat.toolcard', 'chat.context']) {
      expect(wrapper.find(`[data-block="${id}"]`).exists(), `${id} 没画出来`).toBe(true)
    }
    expect(wrapper.findAll('[data-slot]')).toHaveLength(22)
  })
})
