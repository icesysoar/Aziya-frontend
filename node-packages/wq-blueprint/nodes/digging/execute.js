// wq/digging 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { launchActionKey, createLaunchActions, localStorageActionsStore } from "../../shared/launch-actions.js";
import { ok, fail, pick, str, arr, runPool } from "../../shared/exec-helpers.js";
import { normCellRegion } from "../../shared/cell-identity.js";
import { screenForQueue } from "../../shared/expr-gate.js";
import { slowChannelFetch } from "../../shared/brain-channel.js";
import { readLaunchQueue, writeLaunchQueue } from "../../shared/launch-queue.js";
/**
 * 类型化载体（T6）：digging 的输出端口 result 是 wq.alphas 批次，但载体形状须为
 * TypedCarrier<wq.alpha> —— { __carrier__: "aziya.geo.v1", levels: {...}, schemaRef: "wq.alpha" }。
 * 契约 R2 禁止包内 import 壳源码，故在此就地构造该形状（不依赖 ctx.tdm）。
 * 行数据统一放 detail 层 index 0（一条 alpha 记录落 detail/0 的 record 内），
 * 与 core-data-carrier 的 createTypedCarrier 口径一致；无行时 detail 为空对象。
 */
function alphaCarrier(rows) {
    const list = Array.isArray(rows) ? rows : [];
    return {
        __carrier__: "aziya.geo.v1",
        schemaRef: "wq.alpha",
        levels: list.length ? { detail: { 0: list } } : { detail: {} },
    };
}
export async function diggingExec(inputs, wv, ctx) {
    const batchMode = str(pick(inputs, wv, 'batch_mode'), 'batch');
    const preflight = str(pick(inputs, wv, 'preflight_fields'), 'true');
    // 2026-12-02 收口：区/池/数据集/延迟优先取**开局裁定**（directives），与「数据源目录」同一口径。
    // 此前本节点只认自己的 panel 值，于是「数据源目录按 EUR 挑集、挖掘在 KR 上投测」可以同时成立
    // 且不报错。follow=false 或本轮无裁定时才回落到本节点面板值（单独跑本节点的场合）。
    const directives = inputs?.directives && typeof inputs.directives === 'object' && !Array.isArray(inputs.directives)
        ? inputs.directives
        : null;
    const follow = str(pick(inputs, wv, 'follow_directives'), 'true') !== 'false';
    const directed = follow && directives && str(directives.region) ? directives : null;
    // STOP 阻断（2026-12-04）：判停后本轮不投测 —— 这是真配额的闸口，空转一轮就是白烧钱
    if (directives?.stopped) {
        const why = Array.isArray(directives.stopReasons) ? directives.stopReasons.join(' / ') : 'STOP';
        ctx?.log?.(`[WQ] digging 短路：开局已判停（${why}），本轮不投测、零配额消耗`);
        return ok({ batch: alphaCarrier([]), stopped: true, stop_note: why }, ['挖掘引擎短路：本轮已停，零配额消耗']);
    }
    const rawRegion = str(directed ? directed.region : pick(inputs, wv, 'region'), 'KR');
    const region = normCellRegion(rawRegion);
    const rawUniverse = str(directed ? directed.universe : pick(inputs, wv, 'universe'), '');
    const universe = region === 'KOR' && (!rawUniverse || rawUniverse === 'TOP300') ? 'TOP600' : rawUniverse;
    // dataset_id：优先按裁定给的那一个（与 region 同源，不会再出现「korea 与 EUR 同框」）；
    // 裁定缺失时用本节点面板值；两者都空才交给后端按区域派生。
    const datasetId = str(directed ? directed.dataset_id : pick(inputs, wv, 'dataset_id'), '');
    const delay = num(directed ? directed.delay : pick(inputs, wv, 'delay'), 1);
    const decay = num(pick(inputs, wv, 'decay'), 5);
    const neutralization = str(pick(inputs, wv, 'neutralization'), 'SUBINDUSTRY');
    // batch 必须和这张卡上其余每一个入参一样走值袋回退。此前它是全函数唯一一处裸读
    // `inputs.batch`：经 workflow_run_node 注入的表达式整袋丢失后并不报错，而是掉进下面
    // 「无上游就用预设」的分支照常「挖成功」⇒ 调用方以为自己指定了表达式，实际拿到的是内置默认。
    const rawBatch = pick(inputs, wv, 'batch');
    const batchSupplied = rawBatch !== undefined && rawBatch !== null;
    const batchItems = arr(rawBatch);
    // ── 攒批发射分支（上游 = wq/launcher）：batch 元素带 exprs 数组即为批包 ──
    // 「满 4 组批 + ≤8 并发」的落地位置：平台单请求装填按 2026-11-14 实测上限 4
    //（>4 静默截到 4 且配额照扣）、multi-sim 并发 ≤8（超发被平台拒）。逐批一发、
    // 按 n_jobs 限流并发；单批失败不连坐，失败原因如实记进 packets（不吞错、不改成成功）。
    const chunkPackets = batchItems.filter((it) => it && typeof it === 'object' && Array.isArray(it.exprs));
    if (chunkPackets.length > 0) {
        // 并发数只认面板（2026-12-10 A 组）：不读 inputs，Agent 经机器面传 n_jobs 一律无效。
        const conc = Math.max(1, Math.min(8, Math.round(num(wv['n_jobs'], 1))));
        const base = {
            region, universe, delay, decay, neutralization, datasetId,
            maxRun: num(pick(inputs, wv, 'max_run'), 10),
            sharpeTh: num(pick(inputs, wv, 'sharpe_th'), 1.25),
            fitnessTh: num(pick(inputs, wv, 'fitness_th'), 1.0),
            nJobs: conc, batchMode, preflight,
            // ★ 2026-10-14 Python Alpha 前端直通透传（launcher 攒批分支）
            language: str(pick(inputs, wv, 'language')) || undefined,
            pythonCode: str(pick(inputs, wv, 'python_code')) || undefined,
            lookback: num(pick(inputs, wv, 'lookback'), 5),
        };
        const jobs = chunkPackets.map((p, i) => {
            const items = arr(p.exprs);
            return {
                chunk: num(p.chunk, i + 1),
                size: items.length,
                // 'drain' 是 2026-10-07 之前的尾批标记（那时余数才留队）；旧队列/旧台账里
                // 可能还带着它，两个都当「尾批」读，别让形状在下游悄悄变一个值。
                mode: ['drain', 'partial'].includes(String(p.mode))
                    ? 'partial'
                    : str(p.mode, items.length < 4 ? 'partial' : 'full'),
                // ★ T-940：compat 必须跟批走 —— 动作账的键由「表达式集合+兼容组」派生，
                //   launcher 侧入账与 digging 侧取活必须算出**同一个键**，compat 断了就是两本账。
                compat: str(p.compat),
                exprs: items.map((x) => str(x.expr ?? x.expression ?? x).trim()).filter(Boolean),
                exprSettings: collectExprSettings(items),
            };
        }).filter((j) => j.exprs.length > 0);
        if (jobs.length === 0)
            return fail('攒批投测：收到批包但批内没有可投表达式（拒绝空跑）');
        // ── T-940 ② 先存后跑：批包**先入动作账**，执行从账里领取（launcher 侧已入账的同批 queued:false）──
        //    crash 遗留的 running 行先回到 pending（带 resumed 标记），重派前逐条重过语法门
        //    （strict 跟随入账时的口径）——「改规则自动重验」落在续跑这一步，不许静默重投旧账。
        const actions = createLaunchActions(localStorageActionsStore());
        let actionsEnqueued = 0;
        const direct = [];
        for (const j of jobs) {
            const r = actions.enqueue({ key: launchActionKey(j.exprs, j.compat), payload: { chunk: j.chunk, size: j.size, mode: j.mode, compat: j.compat, exprs: j.exprs, exprSettings: j.exprSettings } });
            if (r.queued)
                actionsEnqueued += 1;
            // 账写不进（宿主存储故障）：这批退化成直投 —— 不比改动前更差，且如实报「无断点续跑」
            else if (!r.saved)
                direct.push(j);
        }
        const resumedCount = actions.resumeInterrupted();
        const rows = actions.pending().sort((a, b) => a.queued_at.localeCompare(b.queued_at));
        const wp = (row) => row.payload;
        const ledgerResults = await runPool(rows, conc, async (row) => {
            const p = wp(row);
            if (!actions.claim(row.key))
                return { row, taken: true };
            if (row.resumed_at) {
                const bad = p.exprs.map((e) => ({ e, r: screenForQueue(e, p.strict !== false) })).find((x) => !x.r.ok);
                if (bad) {
                    actions.finish(row.key, false, `规则重验未过：${bad.r.reason}`);
                    return { row, rescreen: bad.r.reason };
                }
            }
            const outcome = await postDiggingBatch(p.exprs, { ...base, exprSettings: p.exprSettings }, (m) => ctx?.log?.(`[批 ${p.chunk}] ${m}`));
            actions.finish(row.key, outcome.ok, outcome.error);
            return { row, outcome };
        });
        const directResults = direct.length ? await runPool(direct, conc, (j) => postDiggingBatch(j.exprs, { ...base, exprSettings: j.exprSettings }, (m) => ctx?.log?.(`[WQ] ${m}`))) : [];
        const packetOf = (p, r, resumed, extra) => ({ chunk: p.chunk, size: p.size, mode: p.mode, compat: p.compat, ok: r.ok, engine: r.engine || '', count: r.n ?? p.size, error: r.error || '', resumed, ...(extra ?? {}) });
        const ledgerPackets = ledgerResults.map((r) => {
            const p = wp(r.row);
            if ('taken' in r)
                return packetOf(p, { ok: false }, !!r.row.resumed_at, { error: '动作已被其它宿主领取（不重复投测）' });
            if ('rescreen' in r)
                return packetOf(p, { ok: false }, true, { error: r.rescreen });
            return packetOf(p, r.outcome, !!r.row.resumed_at);
        });
        const directPackets = directResults.map((r, i) => packetOf(direct[i], r, false, { ledgerless: true }));
        // 本轮传入的批若已在账上 done / failed(终态) ⇒ 不再出现在 pending —— 如实报「幂等跳过」，
        // 不许算成失败（它没失败，是不许再烧一遍配额）。
        const rowsKeys = new Set(rows.map((r) => r.key));
        const alreadyPackets = jobs
            .filter((j) => !direct.includes(j) && !rowsKeys.has(launchActionKey(j.exprs, j.compat)))
            .map((j) => packetOf(j, { ok: false }, false, { error: '本批已在动作账执行过（同键幂等，不重复烧配额）', already: true }));
        const packets = [...ledgerPackets, ...directPackets, ...alreadyPackets];
        const okPackets = packets.filter((p) => p.ok).length;
        const problem = actions.problem();
        if (packets.length > 0 && okPackets === 0 && alreadyPackets.length === packets.length) {
            // 全部是「已投过」的幂等跳过：回 ok + 空投测，note 说清 —— 这不是失败，不能报 fail
            return ok({ status: 'empty', engine: '', batch: alphaCarrier([]), packets, note: `本批已在动作账执行过（同键幂等）—— 本轮零投测、零配额；账上 pending=${actions.pending().length}` }, [`攒批投测：同批已执行过，本轮幂等跳过（${alreadyPackets.length} 批）`]);
        }
        if (okPackets === 0) {
            const hint = problem
                ? `；动作账已亮红：连续失败 ${problem.count} 次（${problem.last_error}）—— 待人工`
                : '；未达账批保留在动作账，下轮续跑';
            return fail(`攒批投测全部失败（${packets.length} 批）：${packets[0]?.error || '通道未就绪'}${hint}`);
        }
        const merged = [];
        for (const r of ledgerResults) {
            if (!('outcome' in r) || !r.outcome)
                continue;
            if (r.outcome.ok && Array.isArray(r.outcome.batch))
                merged.push(...r.outcome.batch);
        }
        for (const r of directResults)
            if (r.ok && Array.isArray(r.batch))
                merged.push(...r.batch);
        const engines = [...new Set(packets.filter((p) => p.ok).map((p) => String(p.engine)).filter(Boolean))];
        const engine = engines.length > 1 ? `mixed(${engines.join('/')})` : (engines[0] || 'mock');
        const problemNote = problem ? `；⚠ 连续失败 ${problem.count} 次（${problem.last_error}）已亮红待人工` : '';
        const resumedNote = resumedCount ? `；续跑遗留 ${resumedCount} 条` : '';
        ctx?.log?.(`[WQ] 攒批投测：${okPackets}/${packets.length} 批成功（${conc} 并发，engine=${engine}），共 ${merged.length} 条${resumedNote}${problemNote}`);
        return ok({ engine, batch: alphaCarrier(merged), packets, note: `攒批投测 ${okPackets}/${packets.length} 批（${conc} 并发，engine=${engine}）${resumedNote}${problemNote}` }, [`攒批投测 ${okPackets}/${packets.length} 批`]);
    }
    let exprs = batchItems.map((x) => str(x.expr ?? x.expression ?? x).trim()).filter(Boolean);
    // 修复变体自带的设置（wq/repair 的 settings_hint）必须跟着表达式一起下去 ——
    // 收集口径收口到 collectExprSettings，单批与攒批两条路共用同一份实现。
    const exprSettings = collectExprSettings(batchItems);
    // 留队余数兜底（2026-10-05 整链实测 P1-3）：launcher 把不足一批的余数写进
    // `wq.launcher.pending.v1` 留队，而**本节点此前只读 batch 端口、从不消费那个队列** ——
    // 于是「上游表达式不足 10 条」这一轮必然断在这里（整链 errors 里那唯一一条）。
    //
    // 判据踩过一次坑（第一版写的是 `&& !batchSupplied`）：**整链里 batch 端口恒「已供给」**——
    // 图里 wq_launcher → wq_digging 那条线一直在，launcher 留队时交出的是**空数组**，
    // 于是 batchSupplied=true、兜底被跳过、整链照样断。真正该问的是
    // 「解析出来有几条能投的」，不是「上游给没给」——
    // 「给了但一条都解析不出」和「没给」在结果上是同一件事：这一轮手上是空的。
    if (exprs.length === 0) {
        const queued = readLaunchQueue();
        const picked = queued
            .map((q) => ({ expr: str(q.expr ?? q.expression ?? q).trim(), settings: q.settings_hint }))
            .filter((q) => q.expr);
        if (picked.length > 0) {
            for (const p of picked) {
                exprs.push(p.expr);
                // exprSettings 的值类型是 Record<string,string>（与 collectExprSettings 同口径）；
                // 队列里存的是 settings_hint，形状由写入方负责，这里逐条挑出字符串值 ——
                // 塞进非字符串（对象/数组/数字）会让平台的 /simulations 整批 400（连坐同批兄弟）。
                const s = p.settings;
                if (s && typeof s === 'object') {
                    const only = {};
                    for (const [k, v] of Object.entries(s))
                        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
                            only[k] = String(v);
                    if (Object.keys(only).length > 0)
                        exprSettings[p.expr] = only;
                }
            }
            // 取走即出队：否则同一批表达式会被反复投测（每投一次烧一份真配额）。
            // 写不回不算失败（Node 宿主可能没有 localStorage）——已投出去的账在这里，如实记日志。
            const wrote = writeLaunchQueue([]);
            ctx?.log?.(`[WQ] 本节点没接到 batch 端口，从 launcher 留队队列取 ${picked.length} 条投测（队列${wrote ? '已清空' : '未能写回，宿主无持久队列'}，避免同一批重复投测）`);
        }
    }
    const settingsCount = Object.keys(exprSettings).length;
    if (settingsCount > 0) {
        ctx?.log?.(`[WQ] ${settingsCount} 条表达式带按条设置覆盖：` +
            Object.entries(exprSettings).slice(0, 3).map(([e, s]) => `${Object.entries(s).map(([k, v]) => `${k}=${v}`).join(',')}｜${e.slice(0, 40)}`).join('；'));
    }
    // 到这里还一条都没有，且 batch 端口「已供给」⇒ 形状错（如实失败）。
    // 换成预设就等于把没跑的表达式算成跑过 —— 宁可这一轮空手，也不产假账。
    // 拒因把两种情形分开说：上游给的是空（launcher 留队 + 队列也空）vs 给了但形状不对
    // （每条既不是字符串也没有 {expr}/{expression}）—— 两者的下一步动作不同。
    if (exprs.length === 0 && batchSupplied) {
        const rawLen = batchItems.length;
        return fail(rawLen === 0
            ? 'batch 端口收到空数组，且 launcher 留队队列也空（上游 verified 一条都没产出，或已全部投出）。已拒绝改用内置预设（否则你会拿到一份不是你要求的挖掘结果）'
            : `注入的 batch 不可用：收到 ${rawLen} 条但一条都没解析出表达式（每条须是表达式字符串或 {expr}/{expression}）。已拒绝改用内置预设（否则你会拿到一份不是你要求的挖掘结果）`);
    }
    // 无上游表达式时自动生成预设表达式
    // 策略：returns 族优化（decay 平滑降换手提 Fitness）+ 多字段探索（volume/vwap）
    if (exprs.length === 0) {
        exprs = [
            // returns 族 — 长窗口 + decay 平滑（目标 Fitness≥1.0）
            '-ts_decay_linear(ts_rank(ts_zscore(returns, 20), 5), 10)',
            '-ts_decay_linear(ts_rank(ts_zscore(returns, 60), 5), 15)',
            '-ts_rank(ts_zscore(returns, 60), 10)',
            '-ts_rank(ts_zscore(returns, 120), 10)',
            // volume/vwap 族 — 新字段探索
            '-ts_rank(ts_zscore(volume, 20), 5)',
            '-ts_decay_linear(ts_rank(ts_zscore(vwap, 20), 5), 10)',
            // OHLC 族
            '-ts_rank(ts_zscore(close, 60), 10)',
            '-ts_decay_linear(ts_rank(ts_zscore(high, 20), 5), 10)',
        ];
        ctx?.log?.(`[WQ] 无上游表达式，自动加载 ${exprs.length} 条预设（decay 平滑 + 多字段）`);
    }
    // 真实 BRAIN 回测由后端决定（routes-wq.ts 命中优先真实、否则如实回退 engine:'mock'）——
    // 这里只负责把参数映射成后端契约并说话，两个宿主同一条路，见文件头那条构建约束。
    // payload 构造收口到 postDiggingBatch（与攒批分支共用），保证逐字段一致。
    const outcome = await postDiggingBatch(exprs, {
        region, universe, delay, decay, neutralization, datasetId,
        maxRun: num(pick(inputs, wv, 'max_run'), 10),
        sharpeTh: num(pick(inputs, wv, 'sharpe_th'), 1.25),
        fitnessTh: num(pick(inputs, wv, 'fitness_th'), 1.0),
        nJobs: num(wv['n_jobs'], 1),
        batchMode, preflight, exprSettings,
        // ★ 2026-10-14 Python Alpha 前端直通透传（直接表达式分支）
        language: str(pick(inputs, wv, 'language')) || undefined,
        pythonCode: str(pick(inputs, wv, 'python_code')) || undefined,
        lookback: num(pick(inputs, wv, 'lookback'), 5),
    }, (m) => ctx?.log?.(`[WQ] ${m}`));
    if (!outcome.ok)
        return fail(outcome.error || '挖掘失败');
    // 引擎如实回报：此前这里把日志与小结硬写成「mock 投测完成」，后端真走 BRAIN 时
    // 真实回测的轮次在日志/板块上会被标成 mock —— 数据源口径造假，比报错更坏。
    const engine = outcome.engine || 'mock';
    const n = outcome.n ?? exprs.length;
    // 每行都带 source：后端回落 mock 时 memory 若把这些行当真实回测，就会记出一条不存在的「零过线连败」。
    const outData = (outcome.data && typeof outcome.data === 'object' ? outcome.data : {});
    const rowsKey = Array.isArray(outData.batch) ? 'batch' : (Array.isArray(outData.result) ? 'result' : '');
    if (rowsKey) {
        outData[rowsKey] = outData[rowsKey].map((r) => ({
            ...r,
            source: engine === 'mock' ? 'mock' : 'platform',
        }));
        // T6：batch 输出载体化 —— 裸数组 → TypedCarrier<wq.alpha>（result 口同口径）。
        if (rowsKey === 'batch')
            outData.batch = alphaCarrier(outData.batch);
    }
    outData.engine = engine;
    outData.source = engine === 'mock' ? 'mock' : 'platform';
    ctx?.log?.(`[WQ] 投测完成（engine=${engine}${engine === 'mock' ? '，结果为本地模拟，不计入轮次' : ''}）: ${n} 条（${batchMode} 模式）`);
    return ok(outData, [str(outData?.note) || `投测完成（engine=${engine}，${batchMode} 模式）`]);
}
export function collectExprSettings(items) {
    const out = {};
    for (const it of items) {
        if (!it || typeof it !== 'object')
            continue;
        const e = str(it.expr ?? it.expression).trim();
        const hint = it.settings_hint;
        if (!e || !hint || typeof hint !== 'object' || Array.isArray(hint))
            continue;
        const flat = {};
        for (const [k, v] of Object.entries(hint)) {
            if (typeof v === 'string' && v.trim() !== '')
                flat[k] = v;
            else if (typeof v === 'number' && Number.isFinite(v))
                flat[k] = String(v);
        }
        if (Object.keys(flat).length > 0)
            out[e] = flat;
    }
    return out;
}
/** 一批表达式 → 后端一次请求（/api/wq/digging）。单批路径与攒批路径共用，保证
 *  「同一批表达式无论从哪条路进来，payload 逐字段一致」。 */
export async function postDiggingBatch(exprs, s, onTick) {
    // datasetId 提为局部名：payload 里必须继续写 `dataset_id: datasetId` —— 锁
    // wq-digging-dataset.test.ts 正是按这行源码断言「节点的 dataset_id 没被吞掉」，
    // 挪进共用函数后若改成 s.datasetId，锁会因为「换了写法」而脱离契约变红。语义不变。
    const datasetId = s.datasetId;
    const payload = {
        exprs, region: s.region, universe: s.universe, delay: s.delay, decay: s.decay,
        neutralization: s.neutralization, dataset_id: datasetId,
        max_run: s.maxRun, sharpe_th: s.sharpeTh, fitness_th: s.fitnessTh,
        n_jobs: s.nJobs, batch_mode: s.batchMode, preflight_fields: s.preflight,
        expr_settings: s.exprSettings,
    };
    // ── 真通道异步化（2026-12-07 第二批）：start 受理即返回 → 轮询 status ——
    //   此前走同步端点 /api/wq/digging（slowChannelFetch 720s）：单批平台仿真几分钟、
    //   多批叠加必然顶满 720s，操作员只看到「转圈 12 分钟后一句超时」。
    //   两段式后：job 在后端后台跑（job runner 已换真通道），execute 轮询读进度，
    //   心跳写统一日志（操作员随时知道「还在跑、等了多久」），完成即取结果。
    //   兼容边界：start 端点不可达（旧壳/降级）时回落同步端点 —— 旧行为保底，不硬断。
    const tick = (m) => { try {
        onTick?.(m);
    }
    catch { /* 回调异常不影响轮询 */ } };
    try {
        const startRes = await fetch(getHttpBase() + '/api/run/wq/digging/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(payload),
        });
        const startJ = await startRes.json().catch(() => null);
        if (startJ && startJ.ok && startJ.job_id) {
            const jobId = String(startJ.job_id);
            tick(`挖掘已受理（job ${jobId}，${exprs.length} 条）—— 后台跑真通道，本节点轮询进度`);
            const t0 = Date.now();
            const POLL_MS = 5000;
            const HEARTBEAT_EVERY = 6; // 5s × 6 = 30s 一条心跳
            const HARD_MS = 30 * 60_000;
            let polls = 0;
            while (Date.now() - t0 < HARD_MS) {
                await new Promise((r) => setTimeout(r, POLL_MS));
                polls++;
                const st = await fetch(getHttpBase() + '/api/run/wq/digging/status?job_id=' + encodeURIComponent(jobId), { headers: authHeaders() });
                const j = (await st.json().catch(() => null));
                const job = j?.job;
                if (!job) {
                    tick(`轮询第 ${polls} 次：job 记录暂不可读（后端可能在重启）——继续等`);
                    continue;
                }
                if (job.state === 'done') {
                    const out = (job.result || {});
                    const engine = str(out.data?.engine, 'mock');
                    tick(`挖掘完成（${Math.round((Date.now() - t0) / 1000)}s，引擎 ${engine}${job.simulated ? '【simulated 降级】' : ''}）`);
                    if (!out.ok)
                        return { ok: false, error: String(out.error || job.error || '投测未成功') };
                    const batch = Array.isArray(out.data?.batch) ? out.data.batch : [];
                    return { ok: true, engine, data: (out.data || {}), batch, n: batch.length };
                }
                if (job.state === 'failed')
                    return { ok: false, error: job.error || '投测失败（引擎未给出原因）' };
                if (job.state === 'interrupted')
                    return { ok: false, error: '后端重启中断了这批发测（job 已存档不续跑）—— 重新点运行即可重发' };
                if (polls % HEARTBEAT_EVERY === 0)
                    tick(`挖掘进行中（已等 ${Math.round((Date.now() - t0) / 1000)}s，平台仿真通常 1-10 分钟）`);
            }
            return { ok: false, error: '轮询 30 分钟仍未完成 —— job 仍在后台跑（GET /api/run/wq/digging/status 可查），本轮如实失败不装绿' };
        }
        tick('start 端点不可达（降级同步端点 —— 旧行为保底）');
    }
    catch (e) {
        tick(`start 受理失败（${e instanceof Error ? e.message : String(e)}），降级同步端点`);
    }
    try {
        const res = await slowChannelFetch(getHttpBase() + '/api/wq/digging', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            return { ok: false, error: `挖掘会话失败（${res.status}）：${body.error || '引擎未就绪'}` };
        }
        const data = (await res.json());
        if (!data.ok)
            return { ok: false, error: data.error || '挖掘会话返回失败' };
        return {
            ok: true,
            engine: str(data.data?.engine, 'mock'),
            data: (data.data || {}),
            batch: Array.isArray(data.data?.batch) ? data.data.batch : [],
            n: Array.isArray(data.data?.batch) ? data.data.batch.length : exprs.length,
        };
    }
    catch (e) {
        return { ok: false, error: `挖掘请求失败：${e instanceof Error ? e.message : String(e)}` };
    }
}
/**
 * launcher 留队队列（4.9 wq/launcher 与 5 wq/digging 共用）
 * 队列本体与两个读写口。**定义放在 digging 上方**是刻意的：digging 要消费它
 * （2026-10-05 整链实测 P1-3：launcher 写队列、digging 从不读 ⇒ 上游不足一批时整链必断），
 * 而 `const` 声明有 TDZ —— 留在 launcher 段里会让 digging 在运行时 ReferenceError。
 *
 * 队列语义见 launcherExec 头注（同 wq_vault.py 口径）：按表达式文本去重、
 * 不满一批的余数**照发**（平台 multi-sim 下限 2 条），不再留队等续填。
 */
/**
 * 储存器队列在 localStorage 里的键。**导出**是为了让测试能清场 ——
 * launcher 每次运行都会 `readLaunchQueue()` 回填留队，于是上一条测试留下的队列
 * 会让下一条「全被拒」的用例变成 ok=true（实测踩过）。
 * 测试里抄一份字面量就是第二真相：改了这里那边不会跟着变。
 */
