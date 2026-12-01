/**
 * 后端入口 —— 可选。要了就在 package.json 写 "server": "server.mjs"。
 * executors 的键必须全部出现在 manifest.types 里，否则判红。
 *
 * context 只给这几样（别自己拼路径）：
 *   context.readPackageFile(rel)  → Buffer，读包内文件
 *   context.store.read/write      → 同步；包私有持久化，落 <隐私根>/package-data/<id>/
 *   context.fetchJson(url)        → 需要 manifest.permissions 里登记 network.fetch
 *   context.log / context.signal
 */
export const executors = {
  'my.hello': async (inputs, context) => {
    const mode = String(inputs?.mode ?? 'plain')
    const base = String(inputs?.SRC ?? '你好')
    let prev = null
    try { prev = context.store.read('last-run') } catch { /* 第一次没有记录 */ }
    try { context.store.write('last-run', { at: new Date().toISOString(), base }) } catch { /* 只读盘时忽略 */ }
    const today = new Date().toISOString().slice(0, 10)
    return { OUT: mode === 'dated' ? `${base} @ ${today}` : base, prev }
  },
}
