// @vitest-environment node
// M4-c 呈现层性能守卫：对话滚动同步必须按帧合并（vnode 每次 patch 都量 scrollHeight 会强制整棵对话 DOM 重排，
// 131 气泡时单帧上百次强制布局，CPU 热点过半）。断言 vnode 更新走 scheduleChatScrollSync 且 rAF 合并。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve('src/workbench-panels.ts'), 'utf-8')

describe('对话滚动同步按帧合并', () => {
  it('vnode 更新不再直接调 syncChatScroll', () => {
    expect(src).toContain('if (el) scheduleChatScrollSync(el, str(p.scrollKey))')
    expect(src).not.toContain('if (el) syncChatScroll(el, str(p.scrollKey))')
  })

  it('调度器同帧只排队一次、保留最后一次 key', () => {
    const i = src.indexOf('function scheduleChatScrollSync')
    expect(i).toBeGreaterThan(-1)
    const body = src.slice(i, i + 900)
    expect(body).toContain('chatScrollQueued.has(root)')
    expect(body).toContain('requestAnimationFrame')
    expect(body).toContain('chatScrollQueued.set(root, key)')
  })
})
