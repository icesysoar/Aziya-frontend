// shell-builtin-defs.ts — 壳内置 def 登记（内置节点/通用 Agent 资产归壳，包只能声明式引用）
export const SHELL_BUILTIN_TYPE_IDS: readonly string[] = ['合并', '几何源', '分裂', '循环', '决策循环', 'shell.agent']

// 保留给壳资产（如 shell.* 通用 Agent 资产）的命名空间，包不得声明或占用
export const SHELL_RESERVED_TYPE_PREFIXES: readonly string[] = ['shell.']

export function isShellBuiltinType(type: string): boolean {
  return SHELL_BUILTIN_TYPE_IDS.includes(String(type || ''))
}

export function isShellReservedNamespace(type: string): boolean {
  const t = String(type || '')
  return SHELL_RESERVED_TYPE_PREFIXES.some((prefix) => t.startsWith(prefix))
}
