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
}

const KEYS = new Set([
  'specVersion', 'id', 'name', 'version', 'description', 'category', 'author', 'license',
  'entry', 'server', 'types', 'workflows', 'permissions',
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
  return errors
}
