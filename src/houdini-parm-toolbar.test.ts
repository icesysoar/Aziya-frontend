// R4 / R6：齿轮菜单三件（备用参数 / 预设 / 删除脚本）+ 表达式语言偏好 + 删除脚本执行 纯函数验收
import { describe, expect, it } from 'vitest'
import {
  DELETE_SCRIPT_HINT,
  EXPR_LANGUAGE_STORAGE_KEY,
  PARM_GEAR_ITEMS,
  addSpareParam,
  deleteParmPreset,
  describeDeleteScriptResults,
  exprLanguageHint,
  exprLanguageLabel,
  exprLanguageShort,
  exprPlaceholderOf,
  findParmPreset,
  loadExprLanguage,
  loadParmPresets,
  normalizeDeleteScript,
  normalizeExprLanguage,
  normalizeSpareParams,
  presetStorageKey,
  presetTypeKeyOf,
  presetWriteEntries,
  removeSpareParam,
  runDeleteScripts,
  saveExprLanguage,
  saveParmPreset,
  snapshotPresetValues,
  spareParmControl,
  spareParamValue,
  spareParmRowOf,
} from './houdini-parm-toolbar.ts'

function memStorage(init: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(init))
  return {
    map,
    getItem(k: string) { return map.has(k) ? map.get(k)! : null },
    setItem(k: string, v: string) { map.set(k, v) },
  }
}

describe('R4 · 齿轮菜单项与表达式语言偏好', () => {
  it('齿轮菜单列出 Houdini 三件：编辑参数界面 / 预设 / 删除脚本', () => {
    const ids = PARM_GEAR_ITEMS.map((i) => i.id)
    expect(ids).toEqual(['edit-parameter-interface', 'presets', 'delete-script'])
    expect(PARM_GEAR_ITEMS.map((i) => i.label).join('|')).toMatch(/编辑参数界面.*预设.*删除脚本/)
    for (const i of PARM_GEAR_ITEMS) expect(i.hint.length).toBeGreaterThan(8)
  })

  it('表达式语言默认 HScript，可切 Python 并持久化；标签/提示不假装有完整 Python 求值器', () => {
    const st = memStorage()
    expect(loadExprLanguage(st)).toBe('hscript')
    expect(saveExprLanguage(st, 'python')).toBe('python')
    expect(st.map.get(EXPR_LANGUAGE_STORAGE_KEY)).toBe('python')
    expect(loadExprLanguage(st)).toBe('python')
    expect(normalizeExprLanguage('nope')).toBe('hscript')
    expect(exprLanguageLabel('hscript')).toBe('HScript')
    expect(exprLanguageLabel('python')).toBe('Python')
    expect(exprLanguageShort('hscript')).toBe('HS')
    expect(exprLanguageShort('python')).toBe('Py')
    expect(exprPlaceholderOf('hscript')).toContain('HScript')
    expect(exprPlaceholderOf('python')).toContain('Python')
    expect(exprLanguageHint('python')).toContain('仅支持 HScript 风格')
    // 读坏数据/无存储都不炸
    expect(loadExprLanguage(null)).toBe('hscript')
  })
})

describe('R4 · 预设（按节点类型存本机，保存 / 应用 / 删除）', () => {
  it('快照只收可序列化纯值、排除 __ 内部键与未声明键', () => {
    const v = snapshotPresetValues({ a: 1, b: 'x', c: false, d: { nested: 1 }, __variant__: 'v1', extra: 9, e: undefined }, ['a', 'b', 'c', 'd', '__variant__'])
    expect(v).toEqual({ a: 1, b: 'x', c: false })
  })

  it('按类型归组：普通节点用 type，蓝图引用用 bp:id', () => {
    expect(presetTypeKeyOf({ type: 'util.text-clean' })).toBe('util.text-clean')
    expect(presetTypeKeyOf({ type: '容器', data: { blueprintId: 'bp1' } })).toBe('bp:bp1')
    expect(presetStorageKey('bp:bp1')).toBe('aziya.parmPresets.v1:bp:bp1')
  })

  it('保存 / 同名覆盖 / 查找 / 应用 / 删除与校验原因', () => {
    const st = memStorage()
    expect(loadParmPresets(st, 't1')).toEqual([])
    expect(saveParmPreset(st, 't1', '  ', { a: 1 })).toMatchObject({ ok: false, reason: '预设名字不能为空' })
    expect(saveParmPreset(st, 't1', '空', {})).toMatchObject({ ok: false })
    const r1 = saveParmPreset(st, 't1', '轻量', { a: 2, label: 'X' })
    expect(r1.ok).toBe(true)
    expect(r1.presets).toEqual([{ name: '轻量', values: { a: 2, label: 'X' } }])
    // 同名覆盖不堆两份
    const r2 = saveParmPreset(st, 't1', '轻量', { a: 9 })
    expect(r2.presets).toEqual([{ name: '轻量', values: { a: 9 } }])
    // 另一类型互不串
    saveParmPreset(st, 't2', '别的', { b: 1 })
    expect(loadParmPresets(st, 't1').map((p) => p.name)).toEqual(['轻量'])
    expect(loadParmPresets(st, 't2').map((p) => p.name)).toEqual(['别的'])
    // 查找 + 应用键值对
    expect(presetWriteEntries(findParmPreset(st, 't1', '轻量'))).toEqual([['a', 9]])
    expect(presetWriteEntries(findParmPreset(st, 't1', '没有'))).toEqual([])
    // 删除
    expect(deleteParmPreset(st, 't1', '没有').ok).toBe(false)
    const d = deleteParmPreset(st, 't1', '轻量')
    expect(d.ok).toBe(true)
    expect(d.presets).toEqual([])
    expect(loadParmPresets(st, 't1')).toEqual([])
    // 坏数据容错
    st.map.set(presetStorageKey('bad'), '{not json')
    expect(loadParmPresets(st, 'bad')).toEqual([])
    st.map.set(presetStorageKey('bad2'), JSON.stringify([{ name: '', values: {} }, { name: 'ok', values: { x: 1, y: { z: 2 } } }]))
    expect(loadParmPresets(st, 'bad2')).toEqual([{ name: 'ok', values: { x: 1 } }])
  })
})

describe('R4 · 备用参数（Edit Parameter Interface 的 spare parms）', () => {
  it('归一化：丢掉非法/重名键，补默认值与标签', () => {
    const defs = normalizeSpareParams([
      { key: 'count', label: 'Count', type: 'number', defaultValue: 3 },
      { key: 'count', label: '重复', type: 'string' },
      { key: '1bad', type: 'number' },
      { key: 'flag', type: 'toggle' },
      { key: 'note', type: 'weird', defaultValue: 5 },
      'garbage',
    ])
    expect(defs).toEqual([
      { key: 'count', label: 'Count', type: 'number', defaultValue: 3 },
      { key: 'flag', label: 'flag', type: 'toggle', defaultValue: false },
      { key: 'note', label: 'note', type: 'string', defaultValue: '' },
    ])
  })

  it('添加校验：空名/非法字符/与已有备用或节点自带参数重名都拒绝并说明原因', () => {
    const defs = addSpareParam([], { key: 'amount', label: '数量', type: 'number', defaultValue: '5' }).defs
    expect(defs).toEqual([{ key: 'amount', label: '数量', type: 'number', defaultValue: 5 }])
    expect(addSpareParam(defs, { key: '' }).reason).toContain('不能为空')
    expect(addSpareParam(defs, { key: 'a-b' }).reason).toContain('字母、数字、下划线')
    expect(addSpareParam(defs, { key: 'amount' }).reason).toContain('已经有')
    expect(addSpareParam(defs, { key: 'gain' }, ['gain']).reason).toContain('重名')
    const str = addSpareParam(defs, { key: 'note', label: '', type: 'string', defaultValue: 'hi' })
    expect(str.ok).toBe(true)
    expect(str.defs[1]).toEqual({ key: 'note', label: 'note', type: 'string', defaultValue: 'hi' })
    const flag = addSpareParam(defs, { key: 'flag', type: 'toggle', defaultValue: 'true' })
    expect(flag.defs[1]).toMatchObject({ type: 'toggle', defaultValue: true })
    expect(removeSpareParam(addSpareParam(defs, { key: 'x' }).defs, 'amount').map((d) => d.key)).toEqual(['x'])
  })

  it('渲染：默认值回退 / widgetValues 覆盖 / 控件映射 / 行形状', () => {
    const def = { key: 'amount', label: '数量', type: 'number' as const, defaultValue: 5 }
    expect(spareParamValue(def, {})).toBe(5)
    expect(spareParamValue(def, { amount: 9 })).toBe(9)
    expect(spareParamValue(def, { amount: undefined })).toBe(5)
    expect(spareParmControl(def)).toBe('number')
    expect(spareParmControl({ ...def, type: 'string' })).toBe('text')
    expect(spareParmControl({ ...def, type: 'toggle' })).toBe('toggle')
    const row = spareParmRowOf(def, { amount: 7 })
    expect(row).toMatchObject({ key: 'amount', label: '数量', value: 7, defaultValue: 5, control: 'number', resettable: true })
    expect(row.help).toContain('备用参数')
  })
})

describe('R4 · 删除脚本（节点被删时执行的受限表达式）', () => {
  it('执行：读本节点 widgetValues、deletedCount、ch(本节点参数)；无脚本的节点跳过', () => {
    const nodes = [
      { id: 'n1', data: { title: '甲', widgetValues: { count: 4, gain: 2 }, deleteScript: "ch('count') * ch('gain') + deletedCount" } },
      { id: 'n2', data: { title: '乙', widgetValues: {} } },
      { id: 'n3', data: { title: '丙', widgetValues: { x: 2 }, deleteScript: 'ch(\'x\') + 1' } },
    ]
    const res = runDeleteScripts(nodes, { deletedCount: 3 })
    expect(res.map((r) => [r.nodeId, r.ok, r.value])).toEqual([
      ['n1', true, 11],
      ['n3', true, 3],
    ])
  })

  it('报错不静默：跨节点 ch 引用 / 非法表达式都进结果 error，描述区分成功与报错', () => {
    const nodes = [
      { id: 'ok1', data: { title: '好', widgetValues: { x: 1 }, deleteScript: 'x + 2' } },
      { id: 'bad1', data: { title: '坏', widgetValues: { x: 1 }, deleteScript: "ch('other/x')" } },
      { id: 'bad2', data: { title: '语法', widgetValues: {}, deleteScript: '1 +' } },
    ]
    const res = runDeleteScripts(nodes)
    expect(res.map((r) => r.ok)).toEqual([true, false, false])
    expect(res[1].error).toContain('只读本节点参数')
    expect(res[2].error).toBeTruthy()
    const text = describeDeleteScriptResults(res)
    expect(text).toContain('删除脚本 → 好=3')
    expect(text).toContain('坏失败')
    expect(text).toContain('语法失败')
    expect(describeDeleteScriptResults([])).toBe('')
    expect(normalizeDeleteScript('  x + 1  ')).toBe('x + 1')
    expect(normalizeDeleteScript(null)).toBe('')
    expect(DELETE_SCRIPT_HINT).toContain('不是完整 Python')
  })
})
