// 9 个功能模块：端口、默认参数与执行器复用原子定义。
import { H6_ATOM_DEFS, H6_ATOM_TYPES } from './atoms.mjs'

const portsOf = (raw) => Object.entries(raw || {}).map(([name, spec]) => ({
  name,
  type: String(spec?.type || 'STRING'),
  ...(typeof spec?.required === 'boolean' ? { required: spec.required } : {}),
  ...(spec?.max_inputs !== undefined ? { maxInputs: spec.max_inputs } : {}),
  ...(spec?.cardinality ? { cardinality: spec.cardinality } : {}),
  ...(spec?.label ? { label: spec.label } : {}),
}))

export const H6_MODULE_SPECS = H6_ATOM_TYPES.map((type) => {
  const def = H6_ATOM_DEFS[type]
  return {
    id: type,
    kind: 'function',
    title: def.title,
    description: def.description,
    atomType: type,
    executorType: type,
    inputs: portsOf(def.inputs),
    outputs: portsOf(def.outputs),
    widgetKeys: Object.keys(def.widgets || {}),
    defaults: { ...(def.defaults || {}) },
    autoProvided: true,
  }
})
