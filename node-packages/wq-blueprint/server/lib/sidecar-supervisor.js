const EPIPE_CODES = new Set(['EPIPE', 'ERR_STREAM_DESTROYED']);
/**
 * stdio 死管道守卫：三个管道的 'error' 事件里只吞 EPIPE / ERR_STREAM_DESTROYED
 * （子已退，父侧写/读死 fd 是预期噪声，吞掉防 libuv 每轮唤醒烧核）；其余错误照常抛
 * （真错误静默 = 把事故藏起来，EvoX 守卫的 rethrow 语义同款）。
 * 幂等：重复调用重复挂监听无害（同事件多监听都吞同一批码），但 disposer 场景无重复挂的必要。
 */
export function installStdioGuards(child, log = () => { }) {
    for (const stream of [child.stdout, child.stderr, child.stdin]) {
        if (!stream)
            continue;
        stream.on('error', (err) => {
            if (EPIPE_CODES.has(String(err?.code || ''))) {
                log(`[sidecar] 死管道噪声已吞（code=${err.code}）—— 子进程已退，此路是预期残响`);
                return;
            }
            throw err;
        });
    }
}
/** 监督一个刚 spawn 的侧车：stdio 守卫 + 登记 + exit 自动清账；返回 disposer（主动杀 + 清账） */
export function superviseSidecar(child, opts = { tag: 'sidecar' }) {
    const deps = opts.deps || {};
    const log = deps.log || ((m) => console.log(m));
    const isAlive = deps.isAlive || ((pid) => { try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    } });
    const killDefault = deps.kill || ((pid) => { try {
        process.kill(pid, 'SIGKILL');
    }
    catch { /* 已死 = 目的已达 */ } });
    installStdioGuards(child, log);
    const pid = child.pid ?? 0;
    const record = pid
        ? { pid, cmd: String(opts.cmd || opts.tag), tag: opts.tag, spawnedAt: new Date((deps.now || Date.now)()).toISOString() }
        : null;
    if (record && deps.writeLedger) {
        const rest = deps.readLedger ? deps.readLedger() : [];
        deps.writeLedger([...rest.filter((r) => r.pid !== pid), record]);
    }
    /** exit / error 都清账（error 时 spawn 没成不产生 pid；close 兜住正常退出路径） */
    const clear = () => {
        if (!record || !deps.writeLedger)
            return;
        const rest = deps.readLedger ? deps.readLedger() : [];
        deps.writeLedger(rest.filter((r) => r.pid !== pid));
    };
    child.on('close', clear);
    child.on('error', () => { });
    return {
        dispose: () => {
            if (pid && isAlive(pid))
                killDefault(pid);
            clear();
        },
    };
}
/**
 * 重启孤儿回收：读登记残账（上次进程没来得及清的），还活着的逐个杀，然后清空账。
 * 只动**账上有的** pid —— 账外进程（Comfy-Desktop GUI / 手动启动）绝不能碰，归属铁律同 comfy-runtime。
 * 返回 { killed, dead, cleared } 供启动日志点名。
 */
export function recoverSidecars(opts = {}) {
    const deps = opts.deps || {};
    const log = deps.log || ((m) => console.log(m));
    const isAlive = deps.isAlive || ((pid) => { try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    } });
    const kill = deps.kill || ((pid) => { try {
        process.kill(pid, 'SIGKILL');
    }
    catch { /* 同上 */ } });
    const list = deps.readLedger ? deps.readLedger() : [];
    const killed = [];
    const dead = [];
    for (const r of Array.isArray(list) ? list : []) {
        const pid = Number(r?.pid);
        if (!Number.isFinite(pid) || pid <= 0)
            continue;
        if (isAlive(pid)) {
            try {
                kill(pid);
                killed.push(pid);
            }
            catch (e) {
                log(`[sidecar] 杀孤儿 ${pid} 失败: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        else {
            dead.push(pid);
        }
    }
    if (deps.writeLedger)
        deps.writeLedger([]);
    if (killed.length)
        log(`[sidecar] 重启孤儿回收：杀掉 ${killed.join(', ')}（上次运行的遗留）`);
    else if (dead.length)
        log(`[sidecar] 残账 ${dead.length} 条均已自然退出，清账即可`);
    return { killed, dead, cleared: list.length };
}
