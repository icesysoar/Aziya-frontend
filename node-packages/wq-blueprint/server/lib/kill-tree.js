let execFileImpl = null;
// ⚠ 连"试一下"都不许在浏览器侧发生：vite 会把 `node:child_process` 换成一个**取属性就抛**的桩模块
// （`__vite-browser-external`），那个抛即便被下面的 catch 吃掉，也照样会被页面的错误遮罩当成未捕获错误报出来
//（实测遮罩写的是 `Cannot access "node:child_process.execFileSync" in client code`）。
// 所以先用 `typeof process` 把自己挡在 Node 侧：浏览器里连那个 import 都不发起。
if (typeof process !== 'undefined' && process.versions?.node) {
    void import('node:child_process')
        .then((m) => { execFileImpl = m.execFileSync; })
        .catch(() => { execFileImpl = null; });
}
function singleKill(pid, label, prior, warn, killImpl) {
    try {
        (killImpl || ((p) => process.kill(p, 'SIGTERM')))(pid);
        return prior ? { mode: 'single', ok: true, error: prior } : { mode: 'single', ok: true };
    }
    catch (e) {
        const code = e?.code;
        // 两头的读数都要带上：只说'树杀失败'会把'进程其实已经不在了'这件事吞掉，而只说 ESRCH 会吞掉
        // 我们并没有收掉树 —— 调用方要的是这两句都在（对面 kill_error 的同形）。
        if (code === 'ESRCH')
            return { mode: 'single', ok: false, error: prior ? prior + '；进程已经不在（ESRCH）' : '进程已经不在（ESRCH）' };
        warn(`[${label}] 单进程 SIGTERM 失败（pid=${pid}）：${code || String(e)}`);
        return { mode: 'single', ok: false, error: `${prior ? prior + '；' : ''}单进程杀失败 ${code || '未知错误'}` };
    }
}
/**
 * 收掉 `pid` 那一整棵树。Windows 走 `taskkill /F /T`，其余平台退到 `SIGTERM` 单杀并如实标 `single`
 * —— 标成 `tree` 就是一句假话（POSIX 这条并没有连孙进程一起收）。
 */
export function killProcessTree(pid, label = 'kill-tree', deps = {}) {
    const exec = deps.execFileSync || execFileImpl;
    const platform = deps.platform || process.platform;
    const warn = deps.warn || ((m) => console.warn(m));
    if (!Number.isSafeInteger(pid) || pid <= 0) {
        return { mode: 'none', ok: false, error: `pid 非法：${String(pid)}（没 pid 就谈不上收树，也不许拿 0 去杀）` };
    }
    if (platform === 'win32') {
        if (!exec) {
            // 说清"为什么没树杀"：这一支只在**拿不到 node:child_process 的那一侧**出现（浏览器包）。
            // 不许让它读起来像"树已经收了"，也不许让下面那个 catch 的文案冒充 taskkill 的失败原因。
            const why = '这一侧拿不到 taskkill 实现（本进程没有 node:child_process）';
            warn(`[${label}] ${why}（pid=${pid}），落到单进程杀`);
            return singleKill(pid, label, `${why}；这一杀只收直接子进程，孙进程可能还在`, warn, deps.killImpl);
        }
        try {
            exec('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { timeout: 6000, windowsHide: true });
            return { mode: 'tree', ok: true };
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            warn(`[${label}] taskkill /T 失败（pid=${pid}），落到单进程杀：${msg}`);
            return singleKill(pid, label, `树杀失败：${msg}`, warn, deps.killImpl);
        }
    }
    return singleKill(pid, label, undefined, warn, deps.killImpl);
}
