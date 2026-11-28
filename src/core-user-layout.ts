/**
 * user-layout.ts — 用户工作区（隐私根）那一格**根上只留文件夹**的布局表（）。
 * 为什么要单独一个叶子：这些文件名此前有 8 处各自 `join(根, 'xxx.json')`，而根这一格在壳侧、
 * 后端侧、测试侧是三套求值方式（env / 常量 / 形参）—— 拼法散着就迟早有一处先漂。
 * 判据只在这一处：目录名 + 哪些文件归它 + 唯一一处拼法。
 */
import path from 'node:path'
/** 设置类那一格（13 枚配置从隐私根根上搬进来） */
export const SETTINGS_DIR = 'settings'

/** 归 `settings/` 的那些文件名（旧落点 = 隐私根根上的同名文件，迁移那一步按这张表搬） */
export const SETTINGS_BASENAMES = [
  'providers.json', 'default-model.json', 'kb-vaults.json', 'kb-shares.json',
  'comfy-settings.json', 'comfy-runtime.json', 'user-settings.json', 'ui-state.json',
  'wf-tabs.json', 'workflow-versions.json', 'subgraphs.json', 'skills-state.json',
  'custom-templates.json', 'path-guard.json',
] as const

export type SettingsBasename = (typeof SETTINGS_BASENAMES)[number]

/**
 * runtime-data 是两侧共读的：浏览器侧也会在模块加载时算出这些常量（值是死字符串，不读盘）。
 * 所以这里不能在浏览器里碰 `node:path` —— Vite 会把 node:path 替成 browser-external，
 * 一访问 `.join` 就是「Module node:path has been externalized」整页起不来（2026-10-20 实测）。
 * Node 侧仍走 path.join（Windows 盘符/分隔符语义不变），浏览器侧只拼展示用字符串。
 */
const isNode = typeof process !== 'undefined' && !!(process as { versions?: { node?: string } }).versions?.node

/** 设置类文件在隐私根下的落点 —— 唯一一处拼法，两侧（壳 / 后端）与测试都走它 */
export function settingsFile(privateRoot: string, name: SettingsBasename | string): string {
  if (isNode) return path.join(privateRoot, SETTINGS_DIR, String(name))
  return `${String(privateRoot).replace(/[\\/]+$/, '')}/${SETTINGS_DIR}/${String(name)}`
}

/**
 * 个人工作区那一格（`~/.aziya`）—— **唯一拼法**（）。
 * 此前壳侧 `main.ts:privateRoot()` 与后端 `runtime-data.ts` 各推一遍，两处注释还停在旧口径；
 * 现在两侧共 import 这一枚叶子，改根只改这里。浏览器侧同样不碰 `node:path`（同 settingsFile 的分档）。
 */
export function homeWorkspace(homeDir: string): string {
  return isNode ? path.join(homeDir, '.aziya') : `${String(homeDir).replace(/[\\/]+$/, '')}/.aziya`
}

/** 「我的」那一格收成 agents/me 之后，根上留下的旧落点文件的去处（只搬不删） */
export const LEGACY_DIR = 'legacy'
