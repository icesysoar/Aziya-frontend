/* core-tar.ts —— 系统 tar 解析：Windows 10+ 自带 bsdtar（System32\tar.exe）；PATH 里的 tar 可能是 Git/MSYS 的 GNU tar，它会把 `E:\...` 当远程主机（Cannot connect to E: resolve failed），所以 Windows 优先用 System32\tar.exe，找不到才回落 PATH。 */
import fs from 'node:fs'
import path from 'node:path'

export function tarBinary(): string {
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
    const sys = path.join(root, 'System32', 'tar.exe')
    if (fs.existsSync(sys)) return sys
  }
  return 'tar'
}
