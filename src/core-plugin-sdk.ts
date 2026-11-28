// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * plugin-sdk.ts — 插件 SDK（纯 JS，可在 node ESM 单测）。
 * definePlugin({ id, name, version, nodes: [{ type, def, executor }] }) 向节点库注册；
 * 校验 id 唯一、版本合法、节点含 type/def/executor；类型冲突经 hasType 查询；返回句柄可 unregister。
 */

// 已注册插件表：id -> plugin manifest
const _registry = new Map()

/**
 * 校验插件 manifest，返回错误数组（空数组表示通过）。
 * @param {object} plugin
 * @returns {string[]}
 */
function validateManifest(plugin) {
  const errors = []
  if (!plugin || typeof plugin !== 'object') {
    return ['manifest 必须是对象']
  }
  const { id, name, version, nodes } = plugin
  if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9-_]+$/.test(id)) {
    errors.push('id 缺失或非法（仅允许字母数字 - _）')
  }
  if (!name || typeof name !== 'string') {
    errors.push('name 缺失或非法')
  }
  if (!version || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    errors.push('version 非法（需 semver x.y.z）')
  }
  if (!Array.isArray(nodes) || nodes.length === 0) {
    errors.push('nodes 必须是非空数组')
  } else {
    nodes.forEach((n, i) => {
      if (!n || typeof n !== 'object') {
        errors.push(`nodes[${i}] 非法`)
        return
      }
      if (typeof n.type !== 'string' || !n.type) {
        errors.push(`nodes[${i}].type 缺失`)
      }
      if (!n.def || typeof n.def !== 'object') {
        errors.push(`nodes[${i}].def 缺失`)
      }
      if (typeof n.executor !== 'function') {
        errors.push(`nodes[${i}].executor 必须是函数`)
      }
    })
  }
  return errors
}

/**
 * 注册一个插件。
 * @param {object} plugin manifest：{ id, name, version, nodes:[{type,def,executor}] }
 * @param {object} [opts]
 * @param {(type:string)=>boolean} [opts.hasType] 查询某节点类型是否已注册（冲突检测）
 * @returns {{ id:string, plugin:object, unregister:()=>void }}
 * @throws 校验失败时抛出含 errors 的错误
 */
export function definePlugin(plugin, opts = {}) {
  const hasType = typeof opts.hasType === 'function' ? opts.hasType : () => false
  const errors = validateManifest(plugin)
  if (Array.isArray(plugin.nodes)) {
    plugin.nodes.forEach((n) => {
      if (n && typeof n.type === 'string' && hasType(n.type)) {
        errors.push(`节点类型冲突：${n.type}`)
      }
    })
  }
  if (errors.length) {
    const err = new Error('插件 manifest 校验失败：' + errors.join('；'))
    err.errors = errors
    throw err
  }
  if (_registry.has(plugin.id)) {
    throw new Error(`插件 id 已存在：${plugin.id}`)
  }
  _registry.set(plugin.id, plugin)
  return {
    id: plugin.id,
    plugin,
    unregister() {
      _registry.delete(plugin.id)
    },
  }
}

export function getPlugin(id) {
  return _registry.get(id) || null
}

export function listPlugins() {
  return [..._registry.values()]
}
