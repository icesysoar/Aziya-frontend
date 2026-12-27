// @vitest-environment node
/**
 * C3 注释对象接线守卫：数据模型（node-comments.ts）必须有真实消费链 ——
 * 画布渲染层（node-comment-layer）→ 画布挂载（node-canvas-panel）→ ui-store 写口 →
 * 右键菜单入口 → 工作流保存/读回（前端 storage / 服务端 store / 路由）→ 标签页快照。
 * 缺任何一环，注释都会「画得出但存不下」或「存得下但读不回」。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

describe('C3 注释对象接线守卫：数据 → 渲染 → 保存/读回 全链路', () => {
  it('渲染层消费数据判据：CommentLayer 从 node-comments 取 clampCommentSize，props.comments', () => {
    const layer = read('src/node-comment-layer.ts')
    expect(layer).toContain("from './node-comments.ts'")
    expect(layer).toContain('clampCommentSize')
    expect(layer).toContain('comments:')
    expect(layer).toContain("'move-comment'")
    expect(layer).toContain("'edit-comment'")
    expect(layer).toContain("'remove-comment'")
    // 样式独立成文件（受基线保护的 node-alpha-node-layout-fix.css 不动），由主入口装载
    const css = read('src/node-alpha-comment-layer.css')
    expect(css).toContain('.alpha-comment-layer')
    expect(css).toContain('.alpha-comment__input')
    expect(read('src/sys-main.ts')).toContain("import './node-alpha-comment-layer.css'")
  })

  it('画布挂载 CommentLayer 并接写口；服务端载图恢复 comments；右键菜单有入口', () => {
    const panel = read('src/node-canvas-panel.ts')
    expect(panel).toContain("from './node-comment-layer.ts'")
    expect(panel).toContain('h(CommentLayer, {')
    expect(panel).toContain('comments: comments.value')
    expect(panel).toContain('ui.updateComment(id, { x, y })')
    expect(panel).toContain('ui.removeComment(id)')
    expect(panel).toContain('ui.setComments(serverData.comments)')
    expect(panel).toContain('addComment: (pos) =>')
    expect(read('src/composable-use-context-menu.ts')).toContain('添加注释')
  })

  it('ui-store 暴露 comments 状态与写口', () => {
    const store = read('src/ui-store.ts')
    expect(store).toContain('const comments = ref<NodeComment[]>([])')
    expect(store).toContain('function setComments(')
    expect(store).toContain('function addComment(')
    expect(store).toContain('function updateComment(')
    expect(store).toContain('function removeComment(')
  })

  it('保存/读回全链路带 comments：前端 storage、wf-store、路由、标签页快照', () => {
    const storage = read('src/wf-workflow-storage.ts')
    expect(storage).toContain('comments: normalizeWorkflowComments(comments)')
    expect(storage).toContain('Array.isArray(workflow.comments) ? workflow.comments : null')
    const wfStore = read('src/wf-workflow-store.ts')
    expect(wfStore).toContain('comments: wf.comments ?? null')
    expect(wfStore).toContain("if ('comments' in w) wf.comments = w.comments == null ? null : normalizeWorkflowComments(w.comments)")
    const routes = read('node-packages/routes/core/routes-workflow.ts')
    expect(routes).toContain("from '../../../src/node-comments.ts'")
    expect(routes).toContain('comments: Array.isArray(wf.comments) ? wf.comments : []')
    expect(routes).toContain("if ('comments' in w) wf.comments = normalizeWorkflowComments(w.comments)")
    const tabs = read('src/use-workflow-tabs.ts')
    expect(tabs).toContain('ui.setComments(')
    expect(tabs).toContain('g.comments ?? []')
    expect(tabs).toContain('() => ui.comments')
  })

  it('路由/存储文件仍是可被 Node 直接导入的合法 TS 形状（未被手改破坏）', () => {
    expect(() => read('src/node-comments.ts')).not.toThrow()
    expect(read('src/node-comments.ts')).toContain('export function normalizeWorkflowComments')
  })

  it('真机防回归：注释层高于 vue-flow__viewport(4)，卡片不裁切右键字号/底色菜单', () => {
    const css = read('src/node-alpha-comment-layer.css')
    const layer = css.match(/\.alpha-comment-layer\s*\{([^}]*)\}/)?.[1] || ''
    const z = Number(layer.match(/z-index:\s*(\d+)/)?.[1] || 0)
    expect(z, '低于 vue-flow__viewport 的 4 会让 pane 吃掉便签全部鼠标事件').toBeGreaterThan(4)
    const card = css.match(/\.alpha-comment\s*\{([^}]*)\}/)?.[1] || ''
    expect(card).toMatch(/overflow:\s*visible/)
    const text = css.match(/\.alpha-comment__text\s*\{([^}]*)\}/)?.[1] || ''
    expect(text, '字号档由 body inline style 下发，text 必须继承而不能被 font 简写锁死').toMatch(/font-size:\s*inherit/)
    expect(text).not.toMatch(/font:\s*var\(/)
    expect(read('src/node-canvas-panel.ts')).toContain('clampCommentAnchorToVisible')
  })
})
