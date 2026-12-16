/* node-range.ts —— Node 版本范围工具的读取与判定（dev-shell.ts 等开发脚本共用）。
 * 唯一真相源：仓根 package.json 的 engines.node。这里只读它，不另抄一份版本。 */
import fs from 'node:fs'
import path from 'node:path'

/** 读 package.json 的 engines.node；读不到返回 null（由调用方决定报错还是降级）。 */
export function declaredNodeRange(root: string): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const range = pkg?.engines?.node
    return typeof range === 'string' && range.length > 0 ? range : null
  } catch {
    return null
  }
}

/** range 是否写法合法：当前只接受「>=x <y」或单个 semver 片段；空/非字符串不合法。 */
export function isValidNodeRange(range: string | null): boolean {
  if (typeof range !== 'string' || range.length === 0) return false
  return /^[v>=<\s\d.^~|-]+$/.test(range)
}

/** 当前 Node 版本是否满足 range（保守判定：逐段数字比较，支持 >= / < / 裸版本前缀）。 */
export function nodeSatisfies(version: string, range: string | null): boolean {
  if (!isValidNodeRange(range)) return false
  const cur = version.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0)
  const r = range as string
  const ge = r.match(/>=?\s*v?(\d+)(?:\.(\d+))?/)
  const lt = r.match(/<\s*v?(\d+)(?:\.(\d+))?/)
  if (ge) {
    const min = [Number(ge[1]), Number(ge[2] ?? 0)]
    if (cur[0] < min[0] || (cur[0] === min[0] && cur[1] < min[1])) return false
  }
  if (lt) {
    const max = [Number(lt[1]), Number(lt[2] ?? 0)]
    if (cur[0] > max[0] || (cur[0] === max[0] && cur[1] >= max[1])) return false
  }
  return true
}
