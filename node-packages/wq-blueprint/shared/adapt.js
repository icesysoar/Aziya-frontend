/**
 * node-packages/wq-blueprint/adapt.ts — WqExecResult → execution-engine 端口字典 适配层
 * 独立成模块的理由（与 krea2 的 flow-run 同款分层）：本层是**纯逻辑**（只依赖
 * executors / family-defs / state，零 Vue 依赖），可脱离 DOM 直接单测；
 * index.ts 只负责「注册」这一件事。
 *
 * 三件事：
 *   ① withState —— strategy / memory 的 state_* 入参注入（旧树靠上游连线，本树由 STATE 供给）；
 *   ② persistStatePatch —— memory 成功后 STATE 落盘（E11 回环语义的执行侧承担）；
 *   ③ 形状桥接 —— {ok,data,error,log} → {portName: value}；ok=false → throw（引擎记 error）。
 */
import { getHttpBase, authHeaders } from "../lib/adapters/config.js";
// 取数那一句只有一份：src/lib/num.ts（同款三行在仓里抄了 15 份，T-275 收拢）
import { num } from "../lib/adapters/num.js";
import { WQ_OUTPUT_MAP, WQ_NODE_HINTS } from "../nodes/index.js";
import { WQ_EXECUTORS } from "../nodes/index.js";
import { readWqState, writeWqState, normalizeWqScope, WQ_LESSONS_CAP, WQ_REPAIR_VARIANTS_CAP } from "./state.js";
/**
 * 需要 STATE 注入的节点类型（单一清单，`withState` 的唯一判据）。
 * 为什么要收成一份清单：两轮前它是四类里一条 `if` 链，两个后来者（data-source / hypothesis）
 * 因为没被加进去而整段能力静默失效（各自的具体形状见 withState 里的注释）。
 * **加新节点读 STATE 时必须先加进这里**，否则代码写了、注释也承诺了、真图上一次都不跑。
 */
const STATE_READERS = new Set([
    'wq/strategy',
    'wq/memory',
    'wq/vault',
    'wq/pyramid',
    'wq/data-source',
    'wq/hypothesis',
    // 提交舱读 STATE 的禁投格：真图上 pyramid→submit 现已连线，但单节点裸跑与旧图无这条线，
    // 没有它 `pyramid_cells` 恒为空 ⇒ 格位上限 fail-open（数再多也拦不住）。
    'wq/submit',
]);
/** 当轮 stop 缓存（2026-12-05 STOP 短路）：strategy 本轮新判停时，STATE 落盘的 last_stop
 *  要到**下一轮**才被下游读到 —— 同轮内 scope/hypothesis/launcher 仍会全量空转。
 *  这里以 STATE.round 为键缓存当轮判定，withState 对下游类型注入同形 state_last_stop
 *  （覆盖盘上那份），让 openingStopGuard 同轮即拦。strategy 未判停/进入新轮时失效。
 *  T05：按图槽分桶（键 = normalizeWqScope）—— 旧版全局单槽会让 A 图的判停串进 B 图。 */
const roundStopReasons = new Map();
/** 到货判定：空串不算上游连线产物——它与面板默认值同形。口径本体是 executors.ts 的 pick()
 *  （`inputs[k] !== undefined && inputs[k] !== ''`），这里补的是数据端口那一半：注入排在值袋
 *  之前，值袋里的空串照抄进来就盖掉了注入。实测病形：wq.json 的 `wq_hypothesis` 带
 *  `memory_lessons: ""` ⇒ 跨轮教训恒读不到、memory 通道 auto 时永不启用。 */
function wiredOnly(bag) {
    const out = {};
    for (const [k, v] of Object.entries(bag))
        if (v !== undefined && v !== '')
            out[k] = v;
    return out;
}
/** 值袋裁剪：壳回写的 widgetValues 实测带全族键（vault 44 / alphas_db 85），且数据口被写成 `""`。
 *  规则 = 本型旋钮与端口全留、异族键一律丢、空串一律丢（空串与「面板默认值」同形，会盖掉注入）。 */
function sanitizeWidgets(type, wv) {
    const own = WQ_NODE_HINTS[type];
    if (!own)
        return wv;
    const ownKeys = new Set([...own.widgets, ...own.ports]);
    const foreign = new Set();
    for (const [t, h] of Object.entries(WQ_NODE_HINTS)) {
        if (t !== type)
            for (const k of [...h.widgets, ...h.ports])
                foreign.add(k);
    }
    const out = {};
    for (const [k, v] of Object.entries(wv)) {
        if (v === undefined || v === '')
            continue;
        if (ownKeys.has(k) || !foreign.has(k))
            out[k] = v;
    }
    return out;
}
/** STATE → 执行器入参（只有真到货的值覆盖注入；面板空串不算「已接线」） */
export function withState(type, inputs, scope) {
    // 覆盖清单此前只有四类（strategy / memory / vault / pyramid），另有两类也在读 STATE，
    // 却因为**枚举漏了它们**而整段逻辑静默失效。两条都是同一个形状的病：
    // `withState` 对不在名单的 type 直接 `return inputs` ⇒ 执行器读的那个 STATE 键恒 undefined
    // ⇒ 面板/注释承诺的能力在真图上一次都没跑过。
    // ① `wq/data-source` 读 `inputs.state_in.excluded_datasets` 做「失败族数据集本轮剔除」
    //    （见 dataSourceExec 头注「两个上游都不是装饰」）⇒ 失败族每轮都被重新选中。
    // ② `wq/hypothesis` 读 `inputs.memory_lessons` 做教训回灌（memory 通道据此才 enable，
    //    见 hypothesisExec 的 `enabled.push('memory')`）⇒ 教训通道恒不启用，
    //    假设层每轮对上一轮失忆；而 memoryExec 的注释白纸黑字写着「图上经
    //    wq_memory.lessons_structured → wq_hypothesis.memory_lessons 消费」——
    //    **那条实边会成环**（memory→…→gate→repair→…→hypothesis），所以跨轮回灌
    //    只能走 STATE（E11 回环不画实边这条铁律正是为此），这里把它接上。
    if (!STATE_READERS.has(type))
        return inputs;
    const s = readWqState(scope);
    const base = {
        state_round: s.round,
        state_path: s.path,
        // 停止态（T-211）：strategy 判出的 stop 落到这一格，下一轮 strategy 与 memory 由此读到。
        // 不注入的话 stop 只活在当次执行的返回值里 —— 那正是 2026-10-06 实测到的「算了没人读」。
        state_last_stop: s.last_stop,
        // 禁投格记忆（T-212）：pyramid 读它，把上轮判死的格直接并进 blocked（不必等平台快照）
        state_forbidden_cells: s.forbidden_cells,
        state_streak: s.no_pass_streak,
        // 分线账（2026-10-08）：全局 streak/round 被并行会话共写，按线分账后「连续」才成立
        state_streak_by_line: s.no_pass_streak_by_line,
        state_rounds_by_line: s.rounds_by_line,
        state_excluded: s.excluded_datasets,
        state_submittable_count: s.submittable.length,
        state_family_pass: s.family_pass_count,
        // 可提交清单本体也要给到 memory：memory 要在**已有清单之上**累加去重。
        // 只给 count 的话它无从累加，STOP 条件 #1 就还是死的（见 memoryExec 的注释）。
        state_submittable: s.submittable,
        // 累计回测统计（wq/memory 的 thisRound 增量要在盘上历史之上累加）
        state_total_backtests: s.total_backtests,
        state_total_passed: s.total_passed,
        state_total_failed: s.total_failed,
        state_total_quota_remaining: s.total_quota_remaining,
        // P4：结构化教训本体也要给到 memory —— 它要在**已有教训之上**合并去重（同 submittable 的口径）
        state_lessons: s.lessons,
    };
    if (type === 'wq/strategy') {
        // has_seed：vault 复用通道命中即视为有种子（否则保持原样）
        return { ...base, state_has_seed: Boolean(inputs.state_has_seed) || (Array.isArray(inputs.vault_hits) && inputs.vault_hits.length > 0), ...wiredOnly(inputs) };
    }
    if (type === 'wq/data-source') {
        // dataSourceExec 读的是**嵌套**的 `state_in.excluded_datasets`（它把整个 STATE 当一个
        // 记录读），而上面那批是扁平键（state_excluded 等，给 strategy/memory 各自取用）。
        // 两种形状各有消费者，所以这里**两个都给**：`state_in` 是 data-source 认的那个口。
        return { ...base, state_in: { round: s.round, path: s.path, streak: s.no_pass_streak, excluded_datasets: s.excluded_datasets, submittable: s.submittable, lessons: s.lessons }, ...wiredOnly(inputs) };
    }
    if (type === 'wq/submit') {
        // 格位上限的第二来源：真图已连 pyramid→submit，但裸跑/旧图没这条线 ⇒ 注入 STATE 记过的禁投格，
        // 执行器按 (region,category,delay) 匹配即判 over，并在 reason 里点名来源。
        return { ...base, state_forbidden_cells: s.forbidden_cells, ...wiredOnly(inputs) };
    }
    if (type === 'wq/scope' || type === 'wq/hypothesis' || type === 'wq/launcher') {
        // 当轮新判停 → 注入同形 state_last_stop（覆盖盘上 null），下游头部守卫同轮即拦
        // （T05：停判缓存按图槽取 —— 旧版全局单槽会让 A 图的判停串进 B 图）
        const cached = roundStopReasons.get(normalizeWqScope(scope));
        if (cached && cached.round === s.round) {
            return { ...base, state_last_stop: { round: s.round, stopReasons: cached.reasons, report: '当轮 strategy 判停（适配层缓存）' }, ...wiredOnly(inputs) };
        }
    }
    if (type === 'wq/hypothesis') {
        // hypothesisExec 读的是 `memory_lessons`（不带 state_ 前缀，那是它自己契约里的入端口名），
        // 而 STATE 里那份叫 `state_lessons`。两个键名不同不是笔误，是跨轮注入与实边共用的
        // 同一个语义位 —— 跨轮只能走这里（实边成环），所以把 state_lessons 映射成它认的名字。
        return { ...base, memory_lessons: s.lessons, repair_variants: s.repair_variants, ...wiredOnly(inputs) };
    }
    return { ...base, ...wiredOnly(inputs) };
}
/** state_patch → STATE 回写（memory 成功后；round 单调 +1，其余字段合并） */
export function persistStatePatch(patch, scope) {
    const cur = readWqState(scope);
    writeWqState({
        round: num(patch.round, cur.round + 1),
        path: (patch.path === 'A' || patch.path === 'B' || patch.path === 'C' ? patch.path : cur.path),
        excluded_datasets: Array.isArray(patch.excluded_datasets)
            ? patch.excluded_datasets
            : cur.excluded_datasets,
        family_pass_count: patch.family_pass_count && typeof patch.family_pass_count === 'object'
            ? patch.family_pass_count
            : cur.family_pass_count,
        // 可提交清单：memory 现在会交回**累加去重后的整份**（不是增量）。
        // 原写法 `cur.submittable` 让这份清单永远为空 ⇒ strategy 的 STOP #1 恒不触发，
        // 「挖够了就停」变成「跑到轮次上限才停」，多跑的每一轮都是真配额。
        submittable: Array.isArray(patch.submittable)
            ? patch.submittable
            : cur.submittable,
        no_pass_streak: num(patch.no_pass_streak, cur.no_pass_streak),
        // 分线账同理：不带过来就等于每轮清空，下轮按线判停永远从 0 起算
        no_pass_streak_by_line: patch.no_pass_streak_by_line && typeof patch.no_pass_streak_by_line === 'object'
            ? patch.no_pass_streak_by_line
            : cur.no_pass_streak_by_line,
        rounds_by_line: patch.rounds_by_line && typeof patch.rounds_by_line === 'object'
            ? patch.rounds_by_line
            : cur.rounds_by_line,
        // 累计统计必须跟着走：不带上来的话每轮都被 createEmptyWqState() 的 0 覆盖，
        // 「跨轮累加」直接退化成「永远等于本轮增量」
        total_backtests: num(patch.total_backtests, cur.total_backtests),
        total_passed: num(patch.total_passed, cur.total_passed),
        total_failed: num(patch.total_failed, cur.total_failed),
        // 配额扣减尚无实现（memory 只算前三项）⇒ 原样带过，不改语义
        total_quota_remaining: num(patch.total_quota_remaining, cur.total_quota_remaining),
        // 过线率历史与基线：不带过来的话每轮都被清空 ⇒ 熔断门永远读不到基线（fail-closed 会一直闸住）
        pass_rate_history: Array.isArray(patch.pass_rate_history)
            ? patch.pass_rate_history
            : cur.pass_rate_history,
        pass_rate_baseline: num(patch.pass_rate_baseline, cur.pass_rate_baseline),
        // 结构化教训（P4）：memory 交回**累加后的整份**（含上限裁剪），空/缺失时原样带过
        lessons: Array.isArray(patch.lessons) ? patch.lessons : cur.lessons,
        // 停止态必须跟着走：不带过来的话 memory 每次结算都把它冲成 null，
        // 「已停」会在下一轮结算后自己消失 —— 停止判定退化成一次性的。
        last_stop: patch.last_stop === null ? null : cur.last_stop,
        // 禁投格记忆同理：不带过来就等于每轮清空，下轮 pyramid 又得等平台快照。
        forbidden_cells: Array.isArray(patch.forbidden_cells)
            ? patch.forbidden_cells
            : cur.forbidden_cells,
        // T05：repair 变体回流池不在 memory 补丁里 —— 写回时原样带上旧值，防止被冲掉
        repair_variants: Array.isArray(cur.repair_variants) ? cur.repair_variants : [],
    }, scope);
}
/**
 * 造一个可直接挂 capability.executor 的执行器（入参形状与引擎一致 → 注册即联动 setNodeExecutor）。
 * @param type wq/* 节点类型（必须已在 WQ_EXECUTORS 登记）
 */
export function adaptExecutor(type) {
    const exec = WQ_EXECUTORS[type];
    if (!exec)
        throw new Error(`wq-blueprint: 未在 WQ_EXECUTORS 找到 ${type}`);
    const map = WQ_OUTPUT_MAP[type] || {};
    return async (inputs = {}, wv = {}, 
    // 引擎契约的 ctx 是 unknown（可被注入任意上下文）；本层只取 log 一个可选能力
    ctx = {}) => {
        const log = ctx?.log;
        // T05：STATE 按图分槽 —— cook 上下文的 page（工作流页键）即图的身份；
        // 无 page（单节点裸跑 / 旧调用）落默认槽，与旧版全局态同一落点。
        const scope = ctx && typeof ctx.page === 'string' && ctx.page.trim() ? ctx.page.trim() : undefined;
        // 数据端口也要能看到值袋。原形状是「数据端口只读 inputs，旋钮才走 pick(inputs,wv)」，
        // 于是**单节点跑**（/api/run/node 与 workflow_run_node 工具面）必然丢数据：
        // T-54 把注入的 inputs 并进的是值袋（wv），而这些执行器读的是端口字典（inputs），
        // 两边对不上 ⇒ 实测 `wq/verify` 收到 0 条表达式仍回 ok:true + verified:[]，
        // `wq/gate` 收到 0 条候选同样回 ok:true ——「你没喂我」与「这一轮真的空」长得一样。
        // 合并顺序：端口值优先（上游连线产物 > 面板默认，T-56 的空串遮蔽教训同一条口径）。
        const portBag = { ...sanitizeWidgets(type, wv), ...inputs };
        // ── 共享队列接线（2026-10-07「队列应该是一个文件，每个人都读那一个」）──
        //   跑 launcher 之前从后端取共享队列，注入 `portBag.queue`；执行器保持同步不必改签名。
        //   拿不到就**不注入**：执行器会回落本机 localStorage，并在读数里标明用的是哪一份
        //   （悄悄用本机的、却让人以为大家共池，是最坏的一种）。
        if (type === 'wq/launcher') {
            const shared = await fetchSharedQueue();
            if (shared.length)
                portBag.queue = shared;
        }
        const res = await exec(withState(type, portBag, scope), wv, { log });
        // 执行器日志透传给引擎（旧树直接在 Board 内收集）
        for (const line of res.log || [])
            log?.(line);
        // ⚠️ 回灌必须排在 `if (!res.ok) throw` **之前**（2026-10-07 实测踩出来的）：
        //   `wq/launcher` 在**全拒**时会 fail（fail-closed 是对的：宁可不发也不发一批坏条），
        //   而原来这条回灌挂在 verify 的成功路径上 —— verify 永不 fail 所以从没暴露。
        //   合并之后「全拒」恰恰是**最需要记住这些写法**的场景（一次投了 40 条全被拒），
        //   挂在 throw 之后就等于这条回路在最该生效时静默消失。
        //   数据从 `res.data` 取（fail 时 launcher 也会带 data，见 executors 的全拒分支）。
        const data = (res.data || {});
        if (type === 'wq/launcher') {
            // ★ 字段名随合并变了一处：verify 出的是 `rejects`（{expr,error}），
            //   launcher 出的是 `rejected`（{expr,reason}）。两个名字都读，兼容旧快照。
            const rawRejects = Array.isArray(data.rejected)
                ? data.rejected
                : (Array.isArray(data.rejects) ? data.rejects : []);
            const rejects = rawRejects.map((r) => ({
                expr: r?.expr,
                error: r.reason ?? r.error,
            }));
            if (rejects.length > 0) {
                const cur = readWqState(scope);
                const seen = new Set(cur.lessons.map((l) => `${l.kind} ${l.attribution}`));
                const fresh = rejects
                    .map((r) => ({
                    kind: 'verify_reject',
                    attribution: `语法门拒：${String(r?.expr ?? '').slice(0, 80)} —— ${String(r?.error ?? '未知原因')}`,
                    counter_measure: '按 error 修算子名或参数个数；同一 error 出现 ≥3 次说明骨架本身有问题，换骨架',
                    at: new Date().toISOString(),
                }))
                    .filter((l) => {
                    const key = `${l.kind} ${l.attribution}`;
                    if (seen.has(key))
                        return false;
                    seen.add(key);
                    return true;
                });
                if (fresh.length > 0) {
                    const lessons = [...cur.lessons, ...fresh].slice(-WQ_LESSONS_CAP);
                    writeWqState({ ...cur, lessons }, scope);
                    log?.(`[WQ] 语法门回灌 ${fresh.length} 条拒绝教训进 STATE（去重后新增；教训池 ${lessons.length}/${WQ_LESSONS_CAP}）`);
                }
            }
        }
        // 抛异常放在回灌**之后**：全拒也是有效输入（fail-closed 是对的），但那些被拒的写法
        // 恰恰是最该被记住的 —— 抛出去之前先记账。
        // 发射之后把**剩下的**写回共享文件（keep 覆盖写）—— 这就是「用掉就消失」：
        // 发出去的那批从共享队列里除去了，留队的还留着。
        if (type === 'wq/launcher' && res.ok) {
            const keep = Array.isArray(data.pending) ? data.pending : [];
            void postSharedQueueKeep(keep).catch(() => { });
        }
        if (!res.ok)
            throw new Error(res.error || `${type} 执行失败`);
        // strategy 的 stop 落 STATE（T-211）—— 这是 `wq/strategy → stop` 出端口**唯一**的消费者通道：
        // 真图上该出端口零实边，而按 E11 跨轮回灌不许画实边，所以只能由适配器把判定结果送进 STATE。
        if (type === 'wq/strategy') {
            const stop = data.stop;
            const reasons = Array.isArray(stop?.stopReasons) ? stop.stopReasons : [];
            if (stop && reasons.length > 0) {
                const rec = { round: Number(stop?.round ?? 0) || 0, stopReasons: reasons, report: String(stop?.report ?? '') };
                writeWqState({ ...readWqState(scope), last_stop: rec }, scope);
                roundStopReasons.set(normalizeWqScope(scope), { round: Number(stop?.round ?? 0) || 0, reasons });
                log?.(`[WQ] 停止判定已写入 STATE（第 ${rec.round} 轮：${reasons.join(' / ')}）⇒ 本轮下游立即短路，下一轮 strategy / memory 可读`);
            }
            else if (readWqState(scope).last_stop) {
                // 本轮没判停 ⇒ 必须清掉残留，否则「已停」会挂在 STATE 里骗过下一轮开局
                writeWqState({ ...readWqState(scope), last_stop: null }, scope);
                roundStopReasons.delete(normalizeWqScope(scope));
                log?.('[WQ] 本轮未判停 ⇒ 清除 STATE 里残留的停止态（与当轮缓存）');
            }
        }
        // T-212 · 两条回灌通路（同样只能走 STATE：真图上这两个出端口都零实边，
        //   而它们要影响的是**下一轮**，按 E11 跨轮不许画实边）。
        //   ① **入队准入的挂起 → 结构化教训 ⇒ hypothesis 的 memory 通道下一轮就能避开**
        //      （教训通道本来就有消费者：withState 给 hypothesis 注入 memory_lessons）。
        //      ⚠️ 2026-10-07 合并前这条挂在 `wq/verify` 的 rejects 上；语法门并进 launcher 后
        //      **必须一并搬过来**，否则「记住被拒的写法」这个能力会跟着节点一起消失
        //      —— 而它正是让 hypothesis 越挖越准的那条回路。
        //   ② `wq/submit` 的 forbidden → 禁投格记忆 ⇒ pyramid 下一轮直接并进 blocked。
        // 两者都**必须去重**：verify 每轮都会拒同一批坏表达式，不去重 lessons 会被灌满、
        // 挤掉真正的归因教训（WQ_LESSONS_CAP 只有 32 条）。
        if (type === 'wq/submit') {
            const forb = Array.isArray(data.forbidden) ? data.forbidden : [];
            if (forb.length > 0) {
                const cur = readWqState(scope);
                const keyOf = (c) => `${c.region}|${c.category}|${c.delay}`;
                const seen = new Set(cur.forbidden_cells.map(keyOf));
                const fresh = forb
                    .map((a) => ({
                    region: String(a?.region ?? '?'),
                    category: String(a?.category ?? '?'),
                    delay: String(a?.delay ?? '?'),
                    reason: String(a?.reason ?? '提交舱判死'),
                    at: new Date().toISOString(),
                }))
                    .filter((c) => {
                    const key = keyOf(c);
                    if (seen.has(key))
                        return false;
                    seen.add(key);
                    return true;
                });
                if (fresh.length > 0) {
                    const forbidden_cells = [...cur.forbidden_cells, ...fresh].slice(-64);
                    writeWqState({ ...cur, forbidden_cells }, scope);
                    log?.(`[WQ] 提交舱回灌 ${fresh.length} 张禁投格进 STATE（共 ${forbidden_cells.length} 张；下一轮 pyramid 会直接避开）`);
                }
            }
        }
        // T05 · repair → hypothesis 闭环：变体经 STATE 回流（E11：跨轮不画实边 —— repair 在
        // gate 下游，加边会把环闭成环流）。下一轮 hypothesis 的 repair 通道从这里直接取；
        // 发射队列那条回流路（P2-1）并行不悖。
        if (type === 'wq/repair') {
            const kept = Array.isArray(data.variants) ? data.variants : [];
            if (kept.length > 0) {
                const cur = readWqState(scope);
                const prev = Array.isArray(cur.repair_variants) ? cur.repair_variants : [];
                const seen = new Set(prev.map((v) => String(v.expr || '')));
                const fresh = kept
                    .filter((v) => v && typeof v.expr === 'string' && v.expr && !seen.has(v.expr))
                    .map((v) => ({
                    expr: v.expr,
                    strategy: String(v.strategy || ''),
                    parent_id: String(v.parent_id || ''),
                    at: new Date().toISOString(),
                }));
                if (fresh.length > 0) {
                    const repair_variants = [...prev, ...fresh].slice(-WQ_REPAIR_VARIANTS_CAP);
                    writeWqState({ ...cur, repair_variants }, scope);
                    log?.(`[WQ] repair 回流 ${fresh.length} 条变体进 STATE（池 ${repair_variants.length}/${WQ_REPAIR_VARIANTS_CAP}）⇒ 下一轮 hypothesis 的 repair 通道直接取用`);
                }
            }
        }
        // memory 结算：STATE 落盘（回环语义由执行承担，Board 不再自持）
        if (type === 'wq/memory' && data.state_patch) {
            persistStatePatch(data.state_patch, scope);
        }
        const out = {};
        for (const [port, key] of Object.entries(map))
            out[port] = data[key];
        return out;
    };
}
/** 取共享队列；拿不到（后端不可达 / 文件坏）一律当空 —— 执行器会回落本机队列。 */
async function fetchSharedQueue() {
    try {
        const r = await fetch(`${getHttpBase()}/api/run/wq/queue`, { headers: authHeaders() });
        if (!r.ok)
            return [];
        const j = await r.json();
        return Array.isArray(j?.queue) ? j.queue : [];
    }
    catch {
        return [];
    }
}
/** 把发射后剩下的写回共享文件（keep 覆盖写）。 */
async function postSharedQueueKeep(keep) {
    const r = await fetch(`${getHttpBase()}/api/run/wq/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ keep }),
    });
    if (!r.ok)
        throw new Error(`共享队列回写失败 HTTP ${r.status}`);
}
