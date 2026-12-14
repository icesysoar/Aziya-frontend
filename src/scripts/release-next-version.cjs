// release-next-version.js — release.cmd 专用帮手：打印 package.json version 的下一 patch 版本号
// 为什么独立成文件：批处理 for /f 里嵌 node -p 的双引号会被 cmd 剥一层，脆弱（实测炸）——文件调用零嵌套。
const path = require('path')
const pkg = require(path.join(__dirname, '..', '..', 'package.json'))
const v = String(pkg.version || '0.0.0').split('.')
console.log(`${v[0]}.${v[1]}.${Number(v[2]) + 1}`)
