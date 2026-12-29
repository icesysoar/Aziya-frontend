// 存量板块描述符迁移：把 base / 元素级 from 展开成显式元素取值，迁移后删除 base 与 from。
// 纯 ESM、无求值期副作用、不 import 壳源码；migrateBase 为纯函数且幂等（跑两次结果一致）。
export const LEGACY_BASE_IDS = Object.freeze(['fifth', 'workbuddy', 'deepseek', 'trae', 'evox'])

// 五套历史基底在各元素上的签名快照，供拍平时展开成显式值；与运行时中性底子完全解耦
export const LEGACY_ELEMENT_SIGNATURES = Object.freeze({
  fifth: Object.freeze({
    'composer.btn.auto': { shape: 'ghost' },
    'composer.frame': { shape: 'card', geometry: { radius: 'lg' }, vars: { '--az-el-accent': 'var(--an-el-fifth-accent)' } },
    'composer.input': { shape: 'soft' },
    'composer.row': { shape: 'row' },
    'composer.btn.attach': { shape: 'ghost' },
    'composer.btn.tools': { shape: 'ghost' },
    'composer.btn.model': { shape: 'ghost' },
    'composer.btn.agent': { shape: 'ghost' },
    'composer.btn.send': { shape: 'circle', vars: { '--az-el-btn-bg': 'var(--an-el-fifth-accent)' } },
    'composer.btn.mic': { shape: 'ghost' },
    'menu.tools': { shape: 'panel' },
    'menu.model': { shape: 'panel' },
    'menu.agent': { shape: 'panel' },
    'menu.auto': { shape: 'panel' },
    'menu.tools.item': { shape: 'row' },
    'menu.model.item': { shape: 'row' },
    'menu.agent.item': { shape: 'row' },
    'menu.auto.item': { shape: 'row' },
  }),
  workbuddy: Object.freeze({
    'composer.btn.auto': { shape: 'circle' },
    'composer.frame': { shape: 'card', geometry: { radius: 'xl' }, vars: { '--az-el-accent': 'var(--an-el-workbuddy-accent)' } },
    'composer.input': { shape: 'soft' },
    'composer.row': { shape: 'card' },
    'composer.btn.attach': { shape: 'circle' },
    'composer.btn.tools': { shape: 'circle' },
    'composer.btn.model': { shape: 'pill' },
    'composer.btn.agent': { shape: 'pill' },
    'composer.btn.send': { shape: 'pill', vars: { '--az-el-btn-bg': 'var(--an-el-workbuddy-accent)' } },
    'composer.btn.mic': { shape: 'circle' },
    'menu.tools': { shape: 'floating' },
    'menu.model': { shape: 'floating' },
    'menu.agent': { shape: 'floating' },
    'menu.auto': { shape: 'floating' },
    'menu.tools.item': { shape: 'row' },
    'menu.model.item': { shape: 'chip' },
    'menu.agent.item': { shape: 'row' },
    'menu.auto.item': { shape: 'row' },
  }),
  deepseek: Object.freeze({
    'composer.btn.auto': { shape: 'text' },
    'composer.frame': { shape: 'flat', vars: { '--az-el-accent': 'var(--an-el-deepseek-accent)' } },
    'composer.input': { shape: 'plain' },
    'composer.row': { shape: 'row' },
    'composer.btn.attach': { shape: 'text' },
    'composer.btn.tools': { shape: 'text' },
    'composer.btn.model': { shape: 'text' },
    'composer.btn.agent': { shape: 'text' },
    'composer.btn.send': { shape: 'circle', vars: { '--az-el-btn-bg': 'var(--an-el-deepseek-accent)' } },
    'composer.btn.mic': { shape: 'text' },
    'menu.tools': { shape: 'floating' },
    'menu.model': { shape: 'floating' },
    'menu.agent': { shape: 'floating' },
    'menu.auto': { shape: 'floating' },
    'menu.tools.item': { shape: 'plain' },
    'menu.model.item': { shape: 'plain' },
    'menu.agent.item': { shape: 'plain' },
    'menu.auto.item': { shape: 'plain' },
  }),
  trae: Object.freeze({
    'composer.btn.auto': { shape: 'square' },
    'composer.frame': { shape: 'underline', vars: { '--az-el-accent': 'var(--an-el-trae-accent)' } },
    'composer.input': { shape: 'plain' },
    'composer.row': { shape: 'row' },
    'composer.btn.attach': { shape: 'square' },
    'composer.btn.tools': { shape: 'square' },
    'composer.btn.model': { shape: 'square' },
    'composer.btn.agent': { shape: 'square' },
    'composer.btn.send': { shape: 'square', vars: { '--az-el-btn-bg': 'var(--an-el-trae-accent)' } },
    'composer.btn.mic': { shape: 'square' },
    'menu.tools': { shape: 'grouped' },
    'menu.model': { shape: 'grouped' },
    'menu.agent': { shape: 'grouped' },
    'menu.auto': { shape: 'grouped' },
    'menu.tools.item': { shape: 'row' },
    'menu.model.item': { shape: 'row' },
    'menu.model.group': { shape: 'plain' },
    'menu.agent.item': { shape: 'row' },
    'menu.auto.item': { shape: 'row' },
  }),
  evox: Object.freeze({
    'composer.btn.auto': { shape: 'circle' },
    'composer.frame': { shape: 'pill', vars: { '--az-el-accent': 'var(--an-el-evox-accent)' } },
    'composer.input': { shape: 'soft' },
    'composer.row': { shape: 'chip' },
    'composer.btn.attach': { shape: 'circle' },
    'composer.btn.tools': { shape: 'circle' },
    'composer.btn.model': { shape: 'pill' },
    'composer.btn.agent': { shape: 'pill' },
    'composer.btn.send': { shape: 'pill', vars: { '--az-el-btn-bg': 'var(--an-el-evox-accent)' } },
    'composer.btn.mic': { shape: 'circle' },
    'menu.tools': { shape: 'floating' },
    'menu.model': { shape: 'floating' },
    'menu.agent': { shape: 'floating' },
    'menu.auto': { shape: 'floating' },
    'menu.tools.item': { shape: 'row' },
    'menu.model.item': { shape: 'chip' },
    'menu.agent.item': { shape: 'row' },
    'menu.auto.item': { shape: 'row' },
  }),
})

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function clone(value) {
  if (Array.isArray(value)) return value.map(clone)
  if (isPlainObject(value)) {
    const out = {}
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) continue
      out[key] = clone(value[key])
    }
    return out
  }
  return value
}

function signatureOf(baseId) {
  return (isPlainObject(LEGACY_ELEMENT_SIGNATURES[baseId]) ? LEGACY_ELEMENT_SIGNATURES[baseId] : null)
    || LEGACY_ELEMENT_SIGNATURES.fifth
}

/** 把一条签名与用户已显式写下的元素取值合并：显式取值优先，geometry / vars 逐键覆盖 */
function flattenEntry(id, baseId, entry) {
  const own = isPlainObject(entry) ? entry : {}
  const signature = signatureOf((typeof own.from === 'string' ? own.from : null) || baseId)
  const sig = signature[id] || {}
  const out = {}
  if (typeof sig.shape === 'string') out.shape = sig.shape
  const geometry = { ...(isPlainObject(sig.geometry) ? sig.geometry : {}), ...(isPlainObject(own.geometry) ? own.geometry : {}) }
  if (Object.keys(geometry).length) out.geometry = geometry
  const sigVars = isPlainObject(sig.vars) ? sig.vars : {}
  const ownStyle = isPlainObject(own.style) ? own.style : {}
  const vars = { ...sigVars, ...(isPlainObject(ownStyle.vars) ? ownStyle.vars : {}) }
  const css = typeof ownStyle.css === 'string' ? ownStyle.css : (typeof sig.css === 'string' ? sig.css : undefined)
  if (Object.keys(vars).length || css !== undefined) {
    out.style = {}
    if (Object.keys(vars).length) out.style.vars = vars
    if (css !== undefined) out.style.css = css
  }
  for (const key of Object.keys(own)) {
    if (DANGEROUS_KEYS.has(key) || key === 'from' || key === 'position' || key === 'shape' || key === 'geometry' || key === 'style') continue
    out[key] = clone(own[key])
  }
  return out
}

/** 幂等迁移：把描述符的 base 与元素级 from 展开成显式元素取值并删掉这两个字段；不改入参 */
export function migrateBase(raw) {
  if (typeof raw === 'string') {
    const text = raw.trim()
    if (!text) return raw
    try {
      return migrateBase(JSON.parse(text))
    } catch {
      return raw
    }
  }
  if (!isPlainObject(raw)) return raw

  const baseId = typeof raw.base === 'string' && LEGACY_BASE_IDS.includes(raw.base.trim()) ? raw.base.trim() : null
  const ownElements = isPlainObject(raw.elements) ? raw.elements : null
  const hasFrom = !!ownElements && Object.keys(ownElements).some((id) => isPlainObject(ownElements[id]) && typeof ownElements[id].from === 'string')
  const out = clone(raw)
  delete out.base

  if (baseId || hasFrom) {
    const baseSignature = signatureOf(baseId)
    const ids = new Set([...Object.keys(baseSignature), ...(ownElements ? Object.keys(ownElements) : [])])
    const elements = {}
    for (const id of ids) {
      const entry = ownElements && isPlainObject(ownElements[id]) ? ownElements[id] : null
      if (!entry && !baseSignature[id]) continue
      const flattened = flattenEntry(id, baseId, entry)
      if (Object.keys(flattened).length) elements[id] = flattened
    }
    if (Object.keys(elements).length) out.elements = elements
    else delete out.elements
  } else if (isPlainObject(out.elements)) {
    for (const entry of Object.values(out.elements)) {
      if (isPlainObject(entry)) delete entry.position
    }
  }
  return out
}
