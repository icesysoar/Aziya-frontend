// wq/launcher 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { num } from "../../lib/adapters/num.js";
import { wqPolicyVersion, launchActionKey, createLaunchActions, localStorageActionsStore } from "../../shared/launch-actions.js";
import { openingStopGuard, ok, fail, pick, str, arr } from "../../shared/exec-helpers.js";
import { screenForQueue } from "../../shared/expr-gate.js";
import { readLaunchQueue, writeLaunchQueue } from "../../shared/launch-queue.js";
export function launcherExec(inputs, wv, ctx) {
    const stopNote = openingStopGuard(inputs);
    if (stopNote) {
        ctx?.log?.(`[WQ] ${stopNote}（launcher 让路）`);
        return ok({ batch: [], packets: [], rejected: [], pending: [], ledger: [] }, [stopNote]);
    }
    // 面板日志收集器：canvas 本轮的关键行进 launch_stats.log，Board 与 CLI 的 activity.jsonl 合并显示
    const statsLog = [];
    const say = (m) => { statsLog.push(m); ctx?.log?.(m); };
    // chunk_size 封在 10（2026-12-10 操作员裁定）：平台 2026-11-14 曾实测 >4 的父批静默截到 4 且配额照扣，M1 真发复核。
    const chunkSize = Math.max(1, Math.min(10, Math.round(num(pick(inputs, wv, 'chunk_size'), 10))));
    // strict_mode：原语法门节点的开关，节点合并后搬到这里（2026-10-07）。
    // ⚠️ 必须声明在**入队准入之前** —— 准才是本函数第一段动作，声明放在后面会 TDZ 报错。
    const strict = str(pick(inputs, wv, 'strict_mode'), 'true') !== 'false';
    // emit_at / capacity（2026-10-07 操作员要求）：「攒够几条就发」+「队列容量上限」。
    //   emit_at 按**同一兼容组**数 —— 混组的凑够了平台也不收（multi-sim 要求同批同设置），
    //   那个组才是真正能发的一列。0 = 退回按 chunk_size 攒。
    const emitAtRaw = Math.max(0, Math.round(num(pick(inputs, wv, 'emit_at'), 0)));
    const emitAt = emitAtRaw > 0 ? Math.min(4, emitAtRaw) : chunkSize;
    const capacity = Math.max(0, Math.round(num(pick(inputs, wv, 'capacity'), 0)));
    // ── T-940 ① 规则版本指纹：入队准入用的那套规则算一次，随池行与批包落账 ──
    //    规则任一变化 ⇒ 指纹变 ⇒ 带旧指纹的留队行在本轮准入处按现行规则重验（重验本来
    //    每轮都跑 —— 这里补的是「账上记了哪版规则 + 重验了多少条」的可视与可审计）。
    //    ⚠️ 必须声明在**入队准入之前**（准入环引用它）—— 与 strict 同款 TDZ 教训。
    //    指纹只收**准入口径**（strict）：chunk/emit/capacity/max_wait/drain 是装配参数，
    //    变它们不变「这条表达式合不合法」，收进来只会让重验误报。
    const policyVersion = wqPolicyVersion({ rules: { strict }, mode: 'launcher-admission-v1' });
    // ★ `drain` 旋钮已于 2026-10-07 移除（连面板带执行器一起）—— 余数现在一律照发，
    //   「攒批」这件事改由 chunk_size 表达。留着一个没人读的旋钮就是 §1.6 的
    //   「标了不生效」：面板上能拖、拖了什么都不变。
    const incoming = arr(inputs?.exprs);
    // ── 队列来源：共享文件优先，localStorage 回落（2026-10-07「队列应该是一个文件」）──
    //   共享队列由 `adaptExecutor` 在跑本节点前从后端取回、注入到 `inputs.queue`
    //   （执行器保持同步，不必改成 async —— 那是唯一能不动签名就接上共享的办法）。
    //   回落 localStorage：后端不可达时操作员仍能填能跑（离线兜底）。
    //   ⚠️ 用的是哪一份**必须说**：读数若不标，操作员会以为"大家共池"其实各用各的。
    const sharedQueue = arr(inputs?.queue);
    const localQueue = readLaunchQueue();
    const usedShared = sharedQueue.length > 0 || localQueue.length === 0;
    const queued = usedShared ? sharedQueue : localQueue;
    const seen = new Set();
    // ── 入队准入（2026-10-07）：不合格的**当场挂起**，不进池 ──
    // 顺序很要紧：**先去重再筛查**。否则一条重复的坏表达式会在筛查里报两次，
    // 而「挂起名单」是要给人看的（"你这 30 条里有 12 条不过筛"），重复计数是噪音。
    const screened = [];
    for (const item of [...queued, ...incoming]) {
        const expr = str(item?.expr ?? item?.expression ?? item).trim();
        if (!expr || seen.has(expr))
            continue;
        seen.add(expr);
        screened.push({ ...item, expr });
    }
    const admitted = [];
    const rejected = [];
    // T-940 ①：旧账重验计数 —— 留队行带着上一轮的准入指纹，指纹变了说明规则变过；
    // 筛查本身每轮都跑（本函数结构如此），这里补的是「多少条是拿新规则重验的旧账」的可见性。
    let revalidated = 0;
    for (const it of screened) {
        const r = screenForQueue(str(it.expr), strict);
        if (r.ok) {
            if (it.policy !== undefined && it.policy !== policyVersion)
                revalidated += 1;
            admitted.push({ ...it, policy: policyVersion });
        }
        else
            rejected.push({ expr: str(it.expr), reason: r.reason });
    }
    if (revalidated > 0)
        say(`[WQ] 规则指纹变化：${revalidated} 条旧账按现行规则重验（准入筛每轮都跑，本行报的是重验量）`);
    const pool = admitted;
    if (rejected.length) {
        const kinds = [...new Set(rejected.map((r) => r.reason.split('（')[0]))].slice(0, 3).join('；');
        say(`[WQ] 入队准入（${strict ? '严格' : '放行'}模式）：${rejected.length}/${screened.length} 条**未入池**（${kinds}${rejected.length > 3 ? '…' : ''}）—— 攒批后坏条会连坐整单、额度照扣，所以不合格的不进池`);
    }
    if (pool.length === 0) {
        // 全被准入拦掉时**必须说清是哪一类原因**。只说「储存器为空」会让人以为是池子满了
        // 或者上游没货，而真相是「你填的东西全没过筛」—— 两个的下一步动作完全不同。
        // ⚠️ 全拒时**照样把名单带回去**：fail 只给一句 error 的话，填表的人只知道「没成」，
        //   不知道自己的哪几条被拒 —— 而「哪几条」正是他要改的东西。
        const msg = rejected.length
            ? `储存器无可发内容：${screened.length} 条全部未过入队准入（首个原因：${rejected[0]?.reason}）`
            : '储存器为空：上游无 verified 表达式、留队队列也为空（未发射任何批，不伪造成功）';
        const failed = fail(msg);
        return rejected.length ? { ...failed, data: { rejected, launch_stats: { total: screened.length, admitted: 0, rejected: rejected.length } } } : failed;
    }
    // ── 组批（2026-10-07 重做，对齐「储存器 = 唯一发射闸口」这套架构）──
    // ① **先按兼容性键分组**：平台 multi-sim 硬要求同批同 region/delay/language/instrument_type
    //    （官方 BRAIN API：`POST /simulations` 的 multi 数组必须同 type/instrument/region/delay/language）。
    //    旧形状是「按到达顺序切 chunk_size」，那隐含假设「整批共用节点旋钮的一套设置」——
    //    于是不同区域/延迟的表达式会被塞进同一批，**平台整批 400**（而错在批的构成，看不出原因）。
    //    分组键只看**平台会拒的那几维**；其余设置（decay/neutralization/truncation）可逐条带。
    // ② 组内**凑满 chunk_size 才发** —— 目标就是「减少一列发不满」；池子常满时它自然很快就满。
    // ③ **防饿死兜底**：组内不满、且该组最早一条**已等够 max_wait_s**（默认 300 秒）→ 照发。
    //    纯「凑满才发」在多人共用一个池子时会卡住最后几条（没人再往里填了），这叫队列僵死。
    // ④ `drain=true` 手动强制把每组余数单发（老旋钮，本次恢复：它不是无用项，是兜底闸）。
    const maxWaitS = num(pick(inputs, wv, 'max_wait_s'), 300);
    // drain = 手动兜底闸：强制把每组余数单发（不等凑满、不等超时）。
    // 2026-10-07 曾以「余数一律照发」的名义把它删掉，那是把用户的攒批意图整个否掉了 ——
    // 用户要的是「归并成列、减少一列发不满」，所以照发只能是**兜底**，不能是默认。
    const drain = str(pick(inputs, wv, 'drain'), 'false') === 'true';
    const groups = new Map();
    for (const item of pool) {
        const h = (item?.settings_hint && typeof item.settings_hint === 'object' && !Array.isArray(item.settings_hint))
            ? item.settings_hint : {};
        const dim = (k) => {
            const v = h[k];
            if (v === undefined || v === null || v === '')
                return '';
            return String(v).trim().toUpperCase();
        };
        // 键的维度是「**平台拒批的那几维**」 ∪ 「**我们取证要的那几维**」：
        //   · region/delay/language/instrument_type = 平台 multi-sim 硬要求（少一维就整批 400）
        //   · universe = 本项目的取证按批 region+universe 走（`SKILL.md` 明确「比平台底线严一档」）
        // 多一维只会让批更碎（多几次请求，不拒批）；少一维会拒批或让取证错批。
        const key = [dim('region'), dim('delay'), dim('language'), dim('instrument_type'), dim('universe')].join('|');
        const g = groups.get(key);
        if (g)
            g.push(item);
        else
            groups.set(key, [item]);
    }
    const nowMs = Date.now();
    const batches = [];
    const keep = [];
    let partials = 0;
    for (const [key, items] of groups) {
        const blockSize = Math.min(4, emitAt);
        const blocks = Math.floor(items.length / blockSize);
        for (let i = 0; i < blocks * blockSize; i += blockSize) {
            const part = items.slice(i, i + blockSize);
            batches.push({ chunk: batches.length + 1, size: part.length, mode: 'full', exprs: part, compat: key });
        }
        const rest = items.slice(blocks * blockSize);
        if (rest.length === 0)
            continue;
        // ③ 兜底：这一组最早一条等够 max_wait_s 就照发（队列入队时刻记在 queued_at）
        const oldest = rest.reduce((acc, x) => {
            const t = Date.parse(str(x?.queued_at, '')) || nowMs;
            return Math.min(acc, t);
        }, nowMs);
        const waited = (nowMs - oldest) / 1000;
        if (drain || waited >= maxWaitS) {
            batches.push({ chunk: batches.length + 1, size: rest.length, mode: 'partial', exprs: rest, compat: key });
            partials += 1;
        }
        else {
            // 未满且没等够 ⇒ 留队。**入队时刻必须刷新**，否则下一轮它又被算成「已等够」而发出去
            for (const x of rest)
                keep.push({ ...x, queued_at: str(x?.queued_at, '') || new Date(nowMs).toISOString() });
        }
    }
    // 组内设置随批走（digging 侧本来就有 per-expression 的 settings_hint，这里给一份组内共用的兜底）
    const withSettings = batches.map((b) => {
        const first = b.exprs.find((x) => x && typeof x === 'object' && x.settings_hint
            && typeof x.settings_hint === 'object');
        return { ...b, settings_hint: first?.settings_hint || {} };
    });
    const drained = partials > 0;
    // ── T-940 ② 先存后跑：批包**先入动作账、后清留队队列**（顺序有意）——
    //    launcher→digging 之间崩掉时池子已把这些表达式摘出去，没有动作账它们就丢了；
    //    入账后哪怕整链中断，下一次 digging 攒批会从账里把 pending 恰好领走一次。
    //    同键幂等：同批表达式+同兼容组重放只入一次账，不会烧两遍配额。
    //    账写不进（宿主存储故障）= 退回改动前行为（批照常交下游），launch_stats 如实记 actions_persisted:false。
    const actions = createLaunchActions(localStorageActionsStore());
    let actionsEnqueued = 0;
    let actionsPersisted = true;
    for (const b of withSettings) {
        const exprTexts = b.exprs.map((x) => str(x?.expr ?? x?.expression ?? x).trim()).filter(Boolean);
        const key = launchActionKey(exprTexts, b.compat);
        const r = actions.enqueue({ key, payload: { chunk: b.chunk, size: b.size, mode: b.mode, compat: b.compat, exprs: exprTexts, exprSettings: (b.settings_hint ?? {}), strict, policy: policyVersion } });
        if (r.queued)
            actionsEnqueued += 1;
        // 同批重放且规则已变：pending 旧账刷成现行指纹/口径（本轮准入刚按现行规则重筛过 —— 记真账；
        // running/done/failed 是既成事实，动作账内部会拒绝刷新）
        else if (r.saved)
            actions.refreshPendingPolicy(key, policyVersion, strict);
        if (!r.saved)
            actionsPersisted = false;
    }
    const persisted = writeLaunchQueue(keep);
    const keptGroups = new Set(keep.map((x) => {
        const h = (x?.settings_hint && typeof x.settings_hint === 'object' ? x.settings_hint : {});
        const dim = (k) => String(h[k] ?? '').trim().toUpperCase();
        return [dim('region'), dim('delay'), dim('language'), dim('instrument_type'), dim('universe')].join('|');
    }));
    const pendingNote = keep.length === 0
        ? (partials === 0 ? '全部满批' : `${partials} 批为尾批（照发：drain 或已等 ≥${maxWaitS} 秒）`)
        : `留队 ${keep.length} 条，分属 ${keptGroups.size} 个兼容组（组内凑满 ${chunkSize} 条才发；等够 ${maxWaitS} 秒兜底照发）${persisted ? '' : '（本宿主无持久队列，仅本次运行内保留）'}`;
    const launchStats = {
        run_at: new Date().toISOString(),
        log: statsLog,
        total: pool.length, from_queue: queued.length, from_upstream: incoming.length,
        chunk_size: chunkSize, chunks: batches.length,
        /** 兼容组数与构成：平台拒批的根因是「批内混了不同设置」，所以这个数必须能被看见 */
        compat_groups: groups.size,
        // 空组的键是 '|||'（truthy！）⇒ 判空要看「把分隔符去掉之后还剩不剩东西」，
        //   否则空组会显示成 '|||'，看的人以为那是个真地区。
        compat_breakdown: [...groups.entries()].map(([k, v]) => ({
            key: k.replace(/\|/g, '') ? k : '（未带 settings，走节点旋钮）',
            count: v.length,
        })),
        pending: keep.length, pending_persisted: persisted, drained,
        // T-940：规则指纹 / 旧账重验量 / 动作账入账数与持久化旗标（先存后跑的可视读数）
        policy: policyVersion, revalidated,
        actions_enqueued: actionsEnqueued, actions_persisted: actionsPersisted,
        emit_at: emitAt, capacity,
        // 本轮用的是共享队列还是本机回落（诚实性：不让它看起来像'大家共池'）
        queue_source: usedShared ? 'shared' : 'local_fallback',
        queue_source_note: usedShared
            ? '队列来自共享文件（所有操作员同一份）'
            : '共享队列拿不到，本轮用本机 localStorage（**这意味着你看到的队列别人看不到**）',
        // 「装满」读数：容量 0 = 不限（full 永远 false，别让 0 显示成"装满了 0/0"）。
        // ⚠️⚠️ 2026-10-07 修一个**拿假数当读数**的错误（操作员发现「显示 38 条，那些都是假的」）：
        //   这里原来写的是 `pool.length` —— 那是**本轮入池的条数**（含上游刚送来的、马上要发掉的），
        //   拿它冒充「队列里有多少条」，面板就会显示一个与真实队列无关的数字。
        //   「装满」判的必须是**发射后还留在队列里的**那些（keep），否则操作员会照着一个假数收手。
        queue_size: keep.length,
        full: capacity > 0 && keep.length >= capacity,
        capacity_note: capacity > 0
            ? `留队 ${keep.length}/${capacity}${keep.length >= capacity ? ' · **已装满**（只报不自动丢）' : ''}`
            : `留队 ${keep.length} 条 · 容量不限（本轮入池 ${pool.length}、已发 ${withSettings.length} 批）`,
    };
    // 发射台账行（ledger 出端口）：与脚本侧 vault_ledger.json 的批次行**同构**，但只填到
    // 「已发射」这一段 —— ok/bad/collected_at/results 留空，结算行由 wq_vault.py / purge 写入
    // 权威台账（用掉即删：结算后 run 与 out 文件即清，队列 JSON 里不留 done 残留）。
    // 批 id 前缀 L（launcher-local），与脚本 bXXXX 分属两套编号，不混用。
    const stamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
    const ledger = withSettings.map((b) => ({
        id: `L${stamp}-${b.chunk}`,
        // ★ region/universe/delay 取**该批自己的 settings_hint**，不是节点旋钮 ——
        //   分组之后一批只有一个区域了，写旋钮值会记出一批假账（台账是复盘的第一手材料）。
        region: str(b.settings_hint?.region, str(pick(inputs, wv, 'region'), '')),
        universe: str(b.settings_hint?.universe, str(pick(inputs, wv, 'universe'), '')),
        delay: b.settings_hint?.delay ?? pick(inputs, wv, 'delay') ?? null,
        size: b.size, chunk: b.chunk, mode: b.mode, compat: b.compat,
        state: 'inflight', ok: 0, bad: 0,
        submitted_at: new Date().toISOString(), collected_at: '',
        expr_hash: b.exprs.map((e) => exprHash(str(e?.expr ?? e))),
        results: [],
        origin: 'launcher-local',
    }));
    say(`[WQ] 储存器：入池 ${pool.length} 条（${usedShared ? '共享队列' : '本机 localStorage 回落'}回填 ${queued.length} / 上游 ${incoming.length}）→ 分 ${groups.size} 个兼容组 → ${withSettings.length} 批 × ≤${emitAt} 条；${pendingNote}；台账行 ${ledger.length} 条（inflight，结算行由 wq_vault.py 写 vault_ledger.json）；动作账入账 ${actionsEnqueued} 条${actionsPersisted ? '（先存后跑）' : '（宿主存储写失败，本轮无断点续跑）'}；发射交下游挖掘引擎按 n_jobs 并发逐批投`);
    return ok({
        status: execStatusOf([withSettings]),
        batch: withSettings,
        packets: withSettings.map((b) => ({ chunk: b.chunk, size: b.size, mode: b.mode, compat: b.compat })),
        launch_stats: launchStats,
        /** 入队准入挂起名单（2026-10-07）：不合格的表达式 + 为什么。
         *  这一格是「多人往池子里填」能不能用的关键 —— 填表的人要立刻知道自己哪几条被拒。 */
        rejected,
        pending: keep,
        ledger,
        // 水位（只读回执，不改发射行为）：本轮装出 batches.length 批，单批 ≤chunkSize；
        // 超过平台并发上限 8 批时 over_budget=true —— 这种情况下多余的批应由下游 n_jobs 排队，
        // 不是靠加大单批装填（>10 平台直接 400）去塞。
        watermark: {
            emitted_batches: withSettings.length,
            emitted_exprs: withSettings.reduce((n, b) => n + b.size, 0),
            chunk_size: chunkSize,
            pending: launchStats.pending,
            cap_batches: WQ_PIPE_CAP_BATCHES,
            cap_exprs: WQ_PIPE_CAP_EXPRS,
            over_budget: withSettings.length > WQ_PIPE_CAP_BATCHES,
        },
    }, [`储存器 ${withSettings.length} 批（${pendingNote}）`
            + `${rejected.length ? ` · 准入挂起 ${rejected.length} 条` : ''}`]);
}
/**
 * 平台提交门会数的检查项（19 项，从语料 `wqb-quality-gate` 的 `RA_CHECK_NAMES` 原样搬来；
 * 该清单的源头是 WebDataScope `getAlphaCheckStates`）。
 * 计数规则：名字在清单内且 `result ∉ {PASS, PENDING}` ⇒ 计一次失败 —— **清单内的 WARNING
 * 在提交时就是失败**，不是软通过；清单外的 WARNING（`MATCHES_THEMES` 等）只是诊断信息。
 * 改动这份清单要在 AGENTS.md 点名：它就是「面板说可提交 / 官网说不行」的那条分界线。
 */
export const WQ_PIPE_CAP_BATCHES = 8;
export const WQ_PIPE_CAP_EXPRS = 32;
/** 台账行的表达式标识：浏览器宿主拿不到 node:crypto，用 djb2 出 10 位十六进制。
 *  注意**与脚本侧 wq_vault.py 的 sha1[:10] 不是同一算法、两串不可互认**；对账以脚本写出的
 *  vault_ledger.json 为准，这里只服务于「本条是否已发过」的本地判重与台账行标识。 */
export function exprHash(expr) {
    let h = 5381;
    for (let i = 0; i < expr.length; i++)
        h = ((h << 5) + h + expr.charCodeAt(i)) | 0;
    return (h >>> 0).toString(16).padStart(8, '0') + expr.length.toString(16).padStart(2, '0');
}
