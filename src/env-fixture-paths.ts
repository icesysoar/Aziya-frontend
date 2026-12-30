/** 清单中属于「开发机可选夹具」的路径前缀（纯判定，零 Node I/O，可进渲染层依赖图）。 */
export function isEnvironmentOnlyFixturePath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/')
  return norm.startsWith('node-packages/example-node/') || norm.startsWith('~/.aziya/')
}
