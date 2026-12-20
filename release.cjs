// release.cjs — 兼容旧入口：统一转交 scripts/release/release.mjs（旧的本地打包/上传流程已退役）
// 用法不变：双击 release.cmd 或 node release.cjs [x.y.z]
import('./scripts/release/release.mjs').catch((e) => {
  console.error(e)
  process.exit(1)
})
