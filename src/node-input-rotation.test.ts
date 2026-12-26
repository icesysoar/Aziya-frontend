// @vitest-environment jsdom
/**
 * node-input-rotation.test.ts — Shift+R「旋转输入连接」（Houdini 21.0.440）。
 * 一手：本机 houdini/python3.11libs/nodegraphutils.py:1098-1129 rotateInputs +
 *       nodegraphhotkeys.py(sw_inputs) → 选中节点的入边向左循环移一格，原 0 号口绕到最大已用槽位。
 * 官方页 wire.html "Reordering inputs → Quickly rotate input order: Shift+R"。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { rotateInputConnections } from './node-input-rotation.ts'
import { matchShortcut } from './node-canvas-keymap.ts'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')
const H = ['type:a:A', 'type:b:B', 'type:c:C', 'type:d:D']
const edge = (id: string, handle: string, target = 'n1') => ({
  id, source: 'src' + id, sourceHandle: 'type:o:O', target, targetHandle: handle,
})
/** 取 n1 的入边按 targetHandle 排序，便于断言槽位映射 */
const slots = (es: any[]) => es.filter(e => e.target === 'n1').map(e => H.indexOf(String(e.targetHandle)))

describe('rotateInputConnections（nodegraphutils.py:1098-1129 移植）', () => {
  it('无入边 / 仅 0 号口一条连接：不动（返回原引用）', () => {
    const none: any[] = [edge('x', 'type:o:O', 'other')]
    expect(rotateInputConnections('n1', none, H)).toBe(none)
    const one = [edge('e0', H[0])]
    expect(rotateInputConnections('n1', one, H)).toBe(one)
  })

  it('0/1/2 三口全连：循环左移一格 0←1,1←2,2←0', () => {
    const es = [edge('e0', H[0]), edge('e1', H[1]), edge('e2', H[2])]
    const out = rotateInputConnections('n1', es, H)
    expect(slots(out).sort()).toEqual([0, 1, 2])
    expect(out.find(e => e.id === 'e0')!.targetHandle).toBe(H[2])
    expect(out.find(e => e.id === 'e1')!.targetHandle).toBe(H[0])
    expect(out.find(e => e.id === 'e2')!.targetHandle).toBe(H[1])
  })

  it('有缺口 0/2/3：1 号口空 → 原 2 挪到 1、原 3 挪到 2、原 0 绕到 3，0 口清空', () => {
    const es = [edge('e0', H[0]), edge('e2', H[2]), edge('e3', H[3])]
    const out = rotateInputConnections('n1', es, H)
    expect(out.find(e => e.id === 'e0')!.targetHandle).toBe(H[3])
    expect(out.find(e => e.id === 'e2')!.targetHandle).toBe(H[1])
    expect(out.find(e => e.id === 'e3')!.targetHandle).toBe(H[2])
  })

  it('0 号口未连接 2/3：左移成 1/2，3 号口清空', () => {
    const es = [edge('e2', H[2]), edge('e3', H[3])]
    const out = rotateInputConnections('n1', es, H)
    expect(out.find(e => e.id === 'e2')!.targetHandle).toBe(H[1])
    expect(out.find(e => e.id === 'e3')!.targetHandle).toBe(H[2])
  })

  it('只有 1 号口一条连接：挪到 0 号口', () => {
    const es = [edge('e1', H[1])]
    const out = rotateInputConnections('n1', es, H)
    expect(out.find(e => e.id === 'e1')!.targetHandle).toBe(H[0])
  })

  it('别家节点的边与出边原样保留', () => {
    const outsider = edge('out', 'type:o:O', 'other')
    const es = [edge('e0', H[0]), edge('e1', H[1]), outsider]
    const out = rotateInputConnections('n1', es, H)
    expect(out.find(e => e.id === 'out')).toBe(outsider)
  })

  it('不认识的 targetHandle 不参与旋转（防脏数据被打散）', () => {
    const dirty = edge('dirty', 'type:ghost:GHOST')
    const es = [edge('e0', H[0]), edge('e1', H[1]), dirty]
    const out = rotateInputConnections('n1', es, H)
    expect(out.find(e => e.id === 'dirty')!.targetHandle).toBe('type:ghost:GHOST')
  })
})

describe('Shift+R 快捷键接线', () => {
  it('Shift+R 命中 rotateInputConnections，单键 R 是 Houdini 显示旗（S2 旗标热键行）', () => {
    expect(matchShortcut({ key: 'R', shiftKey: true })!.action).toBe('rotateInputConnections')
    expect(matchShortcut({ key: 'r', shiftKey: true })!.action).toBe('rotateInputConnections')
    expect(matchShortcut({ key: 'r' })!.action).toBe('toggleDisplayFlag')
  })

  it('输入框内 Shift+R 不命中', () => {
    expect(matchShortcut({ key: 'R', shiftKey: true, inInput: true })).toBeNull()
  })

  it('改 shift 通用判定后既有按键不回归：单键 M/F、Ctrl+Z、Ctrl+Shift+Z 照旧', () => {
    expect(matchShortcut({ key: 'm' })!.action).toBe('toggleBypass')
    expect(matchShortcut({ key: 'f' })!.action).toBe('fitViewSingle')
    expect(matchShortcut({ key: 'z', ctrlKey: true })!.action).toBe('undo')
    expect(matchShortcut({ key: 'z', ctrlKey: true, shiftKey: true })!.action).toBe('redo')
    // S4 起 Shift+M 归网络框收缩到内容（Houdini organize.txt），只有不带 Shift 的单键 M 才是忽略
    expect(matchShortcut({ key: 'm', shiftKey: true })!.action).toBe('shrinkBox')
  })

  it('分发与调用点接线（keymap → composable → CanvasPanel）', () => {
    expect(src('node-canvas-keymap.ts')).toContain("action: 'rotateInputConnections'")
    expect(src('composable-use-drag-and-keys.ts')).toContain("case 'rotateInputConnections'")
    expect(src('node-canvas-panel.ts')).toContain('onRotateInputConnections')
  })
})
