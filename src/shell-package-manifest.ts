export const SHELL_PACKAGE_SPEC_VERSION = 2

export interface ShellPackageManifest {
  specVersion: 2
  id: string
  name: string
  version: string
  description?: string
  category?: string
  author?: string
  license?: string
  entry: 'index.mjs'
  server?: 'server.mjs'
  types: string[]
  /** R1：包内预设工作流（相对包根，`workflows/*.json`）；至少一项，缺了整包不装载 */
  workflows: string[]
  permissions?: string[]
  /** 依赖的其他包（本包工作流/面板引用了它们的节点）；version 精确匹配被依赖包 manifest.version */
  dependencies?: Array<{ id: string; version: string }>
  /** 对外共享哪些节点（收窄用）；缺省 = types 全部可被依赖方引用 */
  exports?: string[]
  /** 弃用标记：装载照常但面板与日志告警，提示迁移 */
  deprecated?: boolean
  /** R16：随包分发的蓝图定义文件（相对包根 `blueprints/*.json`） */
  blueprints?: string[]
}

const KEYS = new Set([
  'specVersion', 'id', 'name', 'version', 'description', 'category', 'author', 'license',
  'entry', 'server', 'types', 'workflows', 'permissions', 'dependencies',   'exports', 'deprecated', 'blueprints',
])

export function checkShellPackageManifest(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['manifest 必须是对象']
  const manifest = value as Record<string, unknown>
  const errors: string[] = []
  for (const key of Object.keys(manifest)) if (!KEYS.has(key)) errors.push(`未知字段：${key}`)
  if (manifest.specVersion !== SHELL_PACKAGE_SPEC_VERSION) errors.push(`specVersion 必须为 ${SHELL_PACKAGE_SPEC_VERSION}`)
  if (typeof manifest.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id) || manifest.id.length > 64) {
    errors.push('id 必须是小写字母、数字或连字符，且不超过 64 字符')
  }
  if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 120) errors.push('name 必须是 1–120 字符的非空字符串')
  if (typeof manifest.version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(manifest.version)) errors.push('version 必须是 SemVer')
  if (manifest.entry !== 'index.mjs') errors.push('entry 必须为 index.mjs')
  if (manifest.server !== undefined && manifest.server !== 'server.mjs') errors.push('server 必须为 server.mjs')
  if (!Array.isArray(manifest.types) || !manifest.types.length || manifest.types.some((type) => typeof type !== 'string' || !type || type.length > 200)) errors.push('types 必须是非空字符串数组，每项不超过 200 字符')
  if (Array.isArray(manifest.types) && new Set(manifest.types).size !== manifest.types.length) errors.push('types 不允许重复')
  // R1（contract-1）：预设工作流是交付物的一半，不是可选件
  if (!Array.isArray(manifest.workflows) || !manifest.workflows.length) {
    errors.push('workflows 必须是非空数组：每个包至少交付一张包内预设工作流（workflows/*.json）')
  } else {
    for (const rel of manifest.workflows) {
      if (typeof rel !== 'string' || !/^workflows\/[^\\/]+\.json$/.test(rel) || rel.length > 200) {
        errors.push(`workflows 每项必须是 workflows/<文件名>.json：${String(rel)}`)
      }
    }
    if (new Set(manifest.workflows).size !== manifest.workflows.length) errors.push('workflows 不允许重复')
  }
  if (manifest.description !== undefined && (typeof manifest.description !== 'string' || manifest.description.length > 2000)) errors.push('description 必须是不超过 2000 字符的字符串')
  for (const [key, max] of [['category', 80], ['author', 120], ['license', 80]] as const) {
    if (manifest[key] !== undefined && (typeof manifest[key] !== 'string' || manifest[key].length > max)) errors.push(`${key} 必须是不超过 ${max} 字符的字符串`)
  }
  if (manifest.permissions !== undefined) {
    if (!Array.isArray(manifest.permissions) || manifest.permissions.some((permission) => typeof permission !== 'string' || !/^[a-z0-9]+(?:\.[a-z0-9]+)+$/.test(permission))) {
      errors.push('permissions 必须是小写点分权限名数组')
    } else if (new Set(manifest.permissions).size !== manifest.permissions.length) errors.push('permissions 不允许重复')
  }
  if (manifest.dependencies !== undefined) {
    if (!Array.isArray(manifest.dependencies)) errors.push('dependencies 必须是数组')
    else {
      const seenIds = new Set<string>()
      for (const dep of manifest.dependencies) {
        const depId = (dep as { id?: unknown })?.id
        const depVer = (dep as { version?: unknown })?.version
        if (!dep || typeof dep !== 'object') { errors.push('dependencies 每项必须是 {id, version} 对象'); continue }
        if (typeof depId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(depId) || depId.length > 64) errors.push(`dependencies.id 不合法：${String(depId)}（与包 id 同一格式）`)
        if (depId === manifest.id) errors.push('dependencies 不允许自引用')
        if (seenIds.has(String(depId))) errors.push(`dependencies 不允许重复：${String(depId)}`)
        seenIds.add(String(depId))
        if (typeof depVer !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(depVer)) errors.push(`dependencies.version 必须是 SemVer：${String(depVer)}`)
      }
    }
  }
  if (manifest.exports !== undefined) {
    if (!Array.isArray(manifest.exports) || manifest.exports.some((t) => typeof t !== 'string' || !t)) errors.push('exports 必须是非空字符串数组')
    else if (Array.isArray(manifest.types)) {
      const local = new Set(manifest.types)
      for (const t of manifest.exports) if (!local.has(String(t))) errors.push(`exports 里的类型必须在 types 里声明过：${String(t)}`)
      if (new Set(manifest.exports).size !== manifest.exports.length) errors.push('exports 不允许重复')
    }
  }
  if (manifest.deprecated !== undefined && typeof manifest.deprecated !== 'boolean') errors.push('deprecated 必须是布尔')
  if (manifest.blueprints !== undefined) {
    if (!Array.isArray(manifest.blueprints) || manifest.blueprints.some((f) => typeof f !== 'string' || !/^blueprints\/[^\\/]+\.json$/.test(f) || f.length > 200)) {
      errors.push('blueprints 必须是 blueprints/<文件名>.json 路径数组')
    } else if (new Set(manifest.blueprints).size !== manifest.blueprints.length) errors.push('blueprints 不允许重复')
  }
  return errors
}
