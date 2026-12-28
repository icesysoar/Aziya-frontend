// wq/hypothesis 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { num } from "../../lib/adapters/num.js";
import { BRAIN_OPERATOR_NAMES } from "../../shared/brain/valid-ops.js";
import { openingStopGuard, ok, fail, pick, str, arr } from "../../shared/exec-helpers.js";
import { fetchLocalAlphas } from "../../shared/wq-data-plane.js";
export async function hypothesisExec(inputs, wv, ctx) {
    const stopNote = openingStopGuard(inputs);
    if (stopNote) {
        ctx?.log?.(`[WQ] ${stopNote}（hypothesis 让路）`);
        return ok({ exprs: [] }, [stopNote]);
    }
    const template = str(pick(inputs, wv, 'template'), 'rank(ts_delta({field}, {window}))');
    const count = num(pick(inputs, wv, 'hypothesis_count'), 4);
    const fields = arr(inputs?.fields);
    const feedback = inputs?.feedback ? arr(inputs.feedback) : null;
    const priorArtIn = Array.isArray(inputs?.prior_art) ? arr(inputs.prior_art) : [];
    // T05 闭环：repair 变体经 STATE 回流（adapt.js repair 分支写进本图槽位）。
    // 不新增端口 —— 图的边冻结在 24 条，闭环走 STATE 而非实边（E11 口径）。
    const repairIn = arr(inputs?.repair_variants);
    // prior_art 兜底（2026-10-06）：图上那个入端口**没有任何连线**（实测 24 条边里
    // 指向 hypothesis 的只有 scope.fields），而 mutation / crossover 的 enable 判据
    // 正是 `priorArt.length > 0` ⇒ 两个通道每轮静默不启用。
    // 这里自己去本地 alpha 库取一份（零配额、只读本机）—— 与 wq/scope 的 PATH_A
    // 走的是同一个 `fetchLocalAlphas`，**同一份真相源**，不新开读法。
    // 显式传入的 prior_art 优先（人点名的父本不能被库里的替换掉）。
    let priorArt = priorArtIn;
    if (priorArt.length === 0) {
        // 取库可关（2026-10-06 补旋钮）：默认**开**（修「六通道只出货 3 个」），
        // 但要能关 —— 自取会让「本机库存有多少条」决定六通道开哪几条，
        // 于是同一张图在两台机器上走出不同结果；而「不想用父本骨架、就想从零挖」
        // 这个诉求也要能表达。旋钮让两件事都可选。
        const selfLoad = str(pick(inputs, wv, 'prior_art_self_load'), 'true') !== 'false';
        if (!selfLoad) {
            ctx?.log?.('[WQ] prior_art 端口未接线，且「自取库存骨架」旋钮已关（prior_art_self_load=false）⇒ mutation / crossover 通道不启用');
        }
        else {
            const rows = await fetchLocalAlphas(num(pick(inputs, wv, 'registry_min_sharpe'), 1.2));
            if (rows && rows.length > 0) {
                priorArt = rows;
                ctx?.log?.(`[WQ] prior_art 入端口未接线 ⇒ 本函数自取本地 alpha 库 ${rows.length} 条当父本骨架（sharpe≥${num(pick(inputs, wv, 'registry_min_sharpe'), 1.2)}；不想自取设 prior_art_self_load=false）`);
            }
            else {
                ctx?.log?.('[WQ] prior_art 入端口未接线，且本地 alpha 库无可用骨架 ⇒ mutation / crossover 通道本轮不启用（mutation/crossover 都要父本）');
            }
        }
    }
    const lessonsIn = Array.isArray(inputs?.memory_lessons) ? arr(inputs.memory_lessons) : [];
    // 字段槽：入站 fields 优先，缺省用占位符（真实字段名待数据源接入）。
    // 名字有三种写法都得认：`name`（wq/scope 的出口）、`field`（本卡老契约）、
    // **`id`（平台目录/发现模式的原文字段名）**。第二十四轮就栽在这儿的：探针把发现结果
    // 的 `{id, type}` 原样递进来 ⇒ 一个名字都没读出来 ⇒ 静默回落内置占位符
    // ⇒ 真投了 16 条 `close/volume/returns/high` 的仿真，烧的是用户的日配额，
    // 而返回体看着像「这一批价格因子没过线」。静默换预设是本文件开头就写下的病，不许再犯。
    const fieldPool = fields.map((f) => str(f.name || f.field || f.id)).filter(Boolean);
    if (fields.length > 0 && fieldPool.length === 0) {
        return fail(`入站 fields ${fields.length} 条，但一个字段名都没读出来（期望 name / field / id 之一）⇒ 拒绝改用内置占位符：那样投出去的是一条你从没要求过的表达式`);
    }
    // 字段数此前无条件截到 4：请求 8 条假设、scope 也给了 6 个真字段，结果还是只在前 4 个里
    // 绕圈（第二十二轮 8 条里 4 条逐字重复的另一半原因）。改成跟着「要几条」走 ——
    // 截断本身没问题，**没人知道的截断**才是问题，所以少了就点名。
    const fieldCap = Math.max(4, Math.min(count, 8));
    // 占位字段回落必须带标志（清单 P1-3：此前 4 条「正常」表达式全是 close/volume 占位，data 无任何标识）
    const placeholderFields = fieldPool.length === 0;
    const usedFields = fieldPool.length > 0 ? fieldPool.slice(0, fieldCap) : ['close', 'volume', 'returns', 'high'];
    if (placeholderFields)
        ctx?.log?.('[WQ] hypothesis ⚠ 本轮用的是内置占位字段（close/volume/returns/high）—— 上游没喂真字段，产出仅供链路自检，不要当研究结论');
    if (fieldPool.length > usedFields.length) {
        ctx?.log?.(`[WQ] scope 给了 ${fieldPool.length} 个字段，本轮按假设条数上限只取前 ${usedFields.length} 个`);
    }
    // 窗口此前写死 [5,10,20]。语料（ai-worker-skill improvement-workflow）给的是**经济窗口白名单**
    // 5/22/66/120/252/504 —— 短窗口是 LOW_2Y_SHARPE 与低 fitness 的直接来源（本轮实测：
    // 同一字段 window=5 得 sharpe 0.57、window=20 得 0.06，全在 5/10/20 里出不来）。
    // 所以这里开一个旋钮而不是改默认：默认照旧（不破坏既有断言与用户已存的图），
    // 调用方按语料设 '22,66,120,252' 就能把批次搬到长窗口上。
    const rawWindows = pick(inputs, wv, 'windows');
    const windows = (Array.isArray(rawWindows)
        ? rawWindows.map((x) => Number(x))
        : String(rawWindows ?? '').split(','))
        .map((x) => Number(x))
        .filter((x) => Number.isFinite(x) && x > 0);
    if (windows.length === 0)
        windows.push(5, 10, 20);
    // 长窗池：变异 / 配方 / 冷门 / 记忆四个通道的经济窗口（语料白名单的 5/22/66/120/252/504 里取长段）
    const LONG_WINDOWS = [22, 66, 120, 252];
    // 模板里没有 `{field}` 槽 ⇒ 选出来的字段根本进不了表达式。此前 claim 照旧写
    // 「close 窗口 5」，于是四条假设各自被贴上一个自己没用过的字段名（实测：模板
    // `ts_mean(rank(total_top_buy_transaction_count),{window})` 生成的四条全说 close/volume/
    // returns/high —— 下游 board、memory 与「哪条字段过了线」的复盘全都读错）。
    const templateHasFieldSlot = template.includes('{field}');
    if (!fieldPool.length)
        ctx?.log?.('[WQ] scope.fields 为空 ⇒ 字段槽回落内置占位 close/volume/returns/high（不是数据源真字段）');
    if (!templateHasFieldSlot)
        ctx?.log?.('[WQ] 模板不含 {field} 槽 ⇒ 本轮字段选择无效，字段由模板写死');
    // VECTOR 型字段（如 ai_equity_alpha 那族）不吃裸标量算子：实测必须裹 `vec_avg(...)`。
    // 字段类型是 wq/scope 从平台目录带回来的（type 位），模板自己没裹时由这里补 ——
    // 否则换一个新数据集就会得到一串没有信号的形状（第二十二轮我是人工挑的 VECTOR 字段）。
    //
    // **EVENT 型同样要裹**（2026-10-06 实测）：平台回
    // `Operator rank does not support event inputs`（linkToCommonErrorMessages）。
    // 那条错误是**投测之后**才回来的，而语法门只查算子白名单与参数个数 ⇒ 查不出来；
    // 于是 mutation/crossover 通道从库存骨架变异出的表达式在语法上合法、在平台上被拒，
    // 账面只留一行「child ERROR」，排查要多跑一次探针。**这属语法门的口径缺口**：
    // 它验的是「能不能被解析」，不是「平台上跑不跑得起来」。
    // 诚实边界：**我们只能按目录给出的 type 位防这一类**；目录没标 type 的字段
    // （typeOf 里查不到）仍会漏 —— 那种只能在投测后才发现，而那条失败行会自带原因
    // （见 brain-node 的 pollChild 四键扫）。不许在这里假装「全部防住了」。
    const typeOf = new Map(fields.map((f) => [str(f.name || f.field || f.id), String(f.type || '').toUpperCase()]));
    const templateWrapsVec = /vec_[a-z]+\(\s*\{field\}/u.test(template);
    // 需裹 vec_avg 的两种类型：VECTOR（实测）与 EVENT（实测同样被平台拒）
    const needsVec = (t) => t === 'VECTOR' || t === 'EVENT';
    // ★「查不到类型」与「类型不是向量」必须分开（2026-10-06 round 15 实测事故）：
    //   `search_interest` 这批字段 discover 里**搜不到**（实测 type 为空），
    //   旧写法 `typeOf.get(field) || ''` 把「没查到」折成空串⇒ `needsVec('')===false`
    //   ⇒ **不包 vec_avg** ⇒ 整批投测被平台拒（`does not support event inputs`）
    //   ⇒ 3 ERROR + 7 CANCELLED 整批报废，而错误信息指向表达式形状、不指向「类型未知」。
    // 处置：类型未知时**照向量处理**（多包一层 vec_avg 的代价是这一个表达式弱一点，
    // 而漏包的代价是整批被平台拒 —— 两者不对称，所以选「宁可多包」）。
    // 且必须把这件事**写进点名**，否则复盘时又会被读成「字段没信号」。
    const slotText = (field) => {
        if (templateWrapsVec)
            return field;
        const t = typeOf.get(field) || '';
        if (!t) {
            // 类型未知的字段：标出来（复盘要能解释「为什么这条被多包了一层」）
            unknownTypeFields.add(field);
            return `vec_avg(${field})`;
        }
        return needsVec(t) ? `vec_avg(${field})` : field;
    };
    // prior_art 形状：/api/wq/alphas 的行（ingest 落库时 expression 必写）。
    // 分数排序用 sharpe+fitness，都缺就排后面——排序只影响谁先被变异，不影响能不能用。
    // 类型未知的字段（discover 没查到 / 没报type）—— 多包了一层 vec_avg 的那些。
    // 要单独点名：否则复盘看到「表达式被套了 vec_avg」会以为是配方的一部分，
    // 而真因是「我们不知道它是什么类型」。
    const unknownTypeFields = new Set();
    const priorSeen = new Set();
    const priorExprs = [];
    for (const row of priorArt) {
        const e = str(row.expression || row.expr || row.full_expression).trim();
        if (!e || priorSeen.has(e))
            continue;
        priorSeen.add(e);
        priorExprs.push({ expr: e, score: num(row.sharpe, 0) + num(row.fitness, 0) });
    }
    priorExprs.sort((a, b) => b.score - a.score);
    // 通道启用：显式列表优先（未知通道点名丢弃）；auto 按到货输入收缩/展开。
    const CHANNELS_ALL = ['template', 'mutation', 'crossover', 'recipe', 'memory', 'cold', 'repair'];
    const rawChannels = str(pick(inputs, wv, 'channels'), 'auto').trim().toLowerCase();
    let enabled;
    if (!rawChannels || rawChannels === 'auto') {
        enabled = ['template'];
        if (priorArt.length > 0 || lessonsIn.length > 0) {
            if (priorArt.length > 0)
                enabled.push('mutation', 'crossover');
            if (fieldPool.length > 0)
                enabled.push('recipe', 'cold');
            if (lessonsIn.length > 0)
                enabled.push('memory');
        }
        // T05 闭环：上一轮 repair 变体经 STATE 回流 ⇒ repair 通道独立点亮
        // （与 prior_art / lessons 无关 —— 变体池到货本身就是信号）。
        if (repairIn.length > 0)
            enabled.push('repair');
    }
    else {
        enabled = rawChannels.split(',').map((s) => s.trim()).filter(Boolean);
        const unknown = enabled.filter((c) => !CHANNELS_ALL.includes(c));
        if (unknown.length)
            ctx?.log?.(`[WQ] channels 里的未知通道被丢弃：${unknown.join(', ')}（可选：${CHANNELS_ALL.join(', ')}）`);
        enabled = enabled.filter((c) => CHANNELS_ALL.includes(c));
        if (enabled.length === 0) {
            ctx?.log?.('[WQ] channels 过滤后为空 ⇒ 回落 template 一条');
            enabled = ['template'];
        }
    }
    // 教训对策解析（与 memoryExec 的 counter_measure 词表对齐）：
    //   window:widen → 长窗模板；wrap:ts_decay_linear → 衰减包裹；wrap:rank → 归一包裹；
    //   neutralize:group → 组内中性包裹；skip_family:* / inspect:* 不产式子，只留声。
    const measures = new Set();
    let reviewRound = false;
    for (const l of lessonsIn) {
        if (str(l.kind) === 'review')
            reviewRound = true;
        for (const m of str(l.counter_measure).split(';').map((s) => s.trim()).filter(Boolean))
            measures.add(m);
    }
    // ── bandit 后验学习（2026-11-22 吸收莫言包 wqb-hypothesis-designer 的 Thompson
    //   template-cell 思路，本地化到本节点的模板通道）──
    //   arm = 模板窗口。bandit_learning=true 时用 Thompson sampling 给窗口排实例化优先级：
    //   历史成功率高的窗口先实例化（exploitation），其余窗口仍在池里（exploration 不丢）。
    //   后验两路，都零额外查询：① priorArt（本地 alpha 库）里各窗口出现过的表达式按分数
    //   记成功/失败；② memory_lessons 的 window:widen 教训给长窗加成功先验。窗口从未出现
    //   ⇒ (α,β)=(1,1) 均匀先验。只重排模板通道的窗口迭代序，不动其它通道的 LONG_WINDOWS。
    const banditOn = str(pick(inputs, wv, 'bandit_learning'), 'false') === 'true';
    let bandit = null;
    if (banditOn && windows.length > 0) {
        const poolSet = new Set(windows);
        const arms = new Map();
        const ensure = (w) => {
            let a = arms.get(w);
            if (!a) {
                a = { alpha: 1, beta: 1, success: 0, failure: 0 };
                arms.set(w, a);
            }
            return a;
        };
        for (const w of windows)
            ensure(w);
        const scores = priorExprs.map((p) => p.score);
        const median = scores.length ? [...scores].sort((a, b) => a - b)[Math.floor(scores.length / 2)] : 0;
        for (const p of priorExprs) {
            for (const w of extractWindowLiterals(p.expr)) {
                if (!poolSet.has(w))
                    continue;
                const arm = ensure(w);
                // 后验更新：成功增 α（含先验 +1 已在初始），失败增 β。success/failure 为可人读计数。
                if (p.score >= median) {
                    arm.alpha += 1;
                    arm.success += 1;
                }
                else {
                    arm.beta += 1;
                    arm.failure += 1;
                }
            }
        }
        for (const m of measures) {
            if (m.startsWith('window:widen'))
                for (const w of windows)
                    if (w >= 22) {
                        ensure(w).alpha += 1;
                        ensure(w).success += 1;
                    }
        }
        const sampled = windows.map((w) => ({ w, v: betaSample(ensure(w).alpha, ensure(w).beta) }));
        sampled.sort((a, b) => b.v - a.v);
        const order = sampled.map((s) => s.w);
        windows.length = 0;
        windows.push(...order);
        bandit = {
            enabled: true,
            arms: windows.map((w) => {
                const a = ensure(w);
                return { window: w, alpha: a.alpha, beta: a.beta, success: a.success, failure: a.failure };
            }),
            sampled_order: order,
        };
        ctx?.log?.(`[WQ] bandit 学习开启：窗口按 Thompson 后验重排为 [${order.join(',')}]（各窗 α/β 见 diversity.bandit）`);
    }
    const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 通道 1 template —— 与历史逐字节同款的组合循环（字段 × 窗口，去重即跳）。
    function* templateGen() {
        const combos = [];
        for (const f of usedFields)
            for (const w of windows)
                combos.push({ field: f, window: w });
        for (let i = 0; i < combos.length; i++) {
            const { field, window } = combos[i];
            const expr = template.replaceAll('{field}', slotText(field)).replaceAll('{window}', String(window));
            const family = i < 2 ? 'exploitation' : 'exploration';
            yield {
                expr,
                claim: `假设 ${i + 1}（${family}）：${templateHasFieldSlot ? `${field} 窗口 ${window}` : `模板写死字段，窗口 ${window}`}`,
                family,
                channel: 'template',
            };
        }
    }
    // 通道 2 mutation —— 库存高分骨架的参数抖动。只做结构性包裹/窗口替换，不发明新算子：
    // 产出的每一条后面都要过 verify 的算子白名单，这里先不给自己埋雷。
    function* mutationGen() {
        const ops = [
            { name: '衰减包裹', apply: (e, w) => `ts_decay_linear(${e}, ${w})` },
            { name: 'rank 归一', apply: (e) => `rank(${e})` },
            { name: '窗口漂移', apply: (e, w) => e.replace(/(\d+)/g, (d) => { const n = Number(d); return n >= 3 && n <= 30 ? String(w) : d; }) },
        ];
        let k = 0;
        for (const p of priorExprs.slice(0, 3)) {
            for (const op of ops) {
                const w = LONG_WINDOWS[k % LONG_WINDOWS.length];
                yield {
                    expr: op.apply(p.expr, w),
                    claim: `mutation：对库存骨架（分数 ${p.score.toFixed(2)}）${op.name} → 窗口 ${w}`,
                    family: 'mutation',
                    channel: 'mutation',
                };
                k++;
            }
        }
    }
    // 通道 3 crossover —— 父骨架 × 当前字段。父本里认得出的数据字段换血；一个都认不出
    // 就退化为「父骨架 × 新字段」的差分包裹，并点名说清（不装作真的换了血）。
    function* crossoverGen() {
        if (priorExprs.length === 0)
            return;
        const parent = priorExprs[0].expr;
        const brainOps = new Set(BRAIN_OPERATOR_NAMES);
        const parentFields = [];
        for (const m of parent.matchAll(/[a-z_][a-z0-9_]*/gi)) {
            const t = m[0];
            if (!brainOps.has(t) && fieldPool.includes(t) && !parentFields.includes(t))
                parentFields.push(t);
        }
        if (parentFields.length > 0) {
            let k = 0;
            for (const f of fieldPool) {
                if (parentFields.includes(f))
                    continue;
                const src = parentFields[k % parentFields.length];
                const child = parent.replace(new RegExp(`\\b${escapeRe(src)}\\b`, 'g'), slotText(f));
                yield { expr: child, claim: `crossover：父骨架字段 ${src} → ${f}（父分数 ${priorExprs[0].score.toFixed(2)}）`, family: 'crossover', channel: 'crossover' };
                k++;
            }
        }
        else {
            ctx?.log?.('[WQ] crossover：父本字段一个都认不出（父骨架来自别的字段集）⇒ 退化为骨架×新字段差分包裹');
            for (const f of usedFields) {
                yield { expr: `ts_delta(${parent} - rank(${slotText(f)}), 22)`, claim: `crossover：父骨架 × ${f} 差分包裹`, family: 'crossover', channel: 'crossover' };
            }
        }
    }
    // 通道 4 recipe —— 内置配方库（语料口径的保守形状）× 字段 × 长窗。
    // 配方刻意保持 2 参算子以内：verify 的算子白名单与参数个数闸是它们的下一关。
    function* recipeGen() {
        const recipes = [
            'rank(ts_mean({field}, {window}))',
            'ts_rank(ts_delta({field}, {window}), {window2})',
            'group_rank(ts_zscore({field}, {window}), industry)',
            'signed_power(ts_rank({field}, {window}), 2)',
        ];
        const window2s = [5, 22];
        for (const f of usedFields) {
            for (const r of recipes) {
                for (const w of LONG_WINDOWS) {
                    const expr = r
                        .replaceAll('{field}', slotText(f))
                        .replaceAll('{window2}', String(window2s[w % window2s.length]))
                        .replaceAll('{window}', String(w));
                    yield { expr, claim: `recipe：配方「${r}」× ${f} 窗口 ${w}`, family: 'recipe', channel: 'recipe' };
                }
            }
        }
    }
    // 通道 5 memory —— 教训对策实例化（P4 消费口）。没有可产对策时点名，不静默空转。
    function* memoryGen() {
        const active = [...measures].filter((m) => m.startsWith('window:') || m.startsWith('wrap:') || m.startsWith('neutralize:'));
        if (!templateHasFieldSlot) {
            ctx?.log?.('[WQ] memory 通道：模板不含 {field} 槽 ⇒ 对策无处可施');
            return;
        }
        if (active.length === 0 && !reviewRound) {
            ctx?.log?.('[WQ] memory 通道：教训里没有可执行的对策（只有 skip/inspect 类）⇒ 本轮不产补偿式');
            return;
        }
        const suffix = (e) => {
            let out = e;
            if (measures.has('wrap:ts_decay_linear'))
                out = `ts_decay_linear(${out}, 22)`;
            if (measures.has('wrap:rank'))
                out = `rank(${out})`;
            if (measures.has('neutralize:group'))
                out = `group_neutralize(${out}, industry)`;
            return out;
        };
        for (const f of usedFields) {
            for (const w of LONG_WINDOWS) {
                const base = template.replaceAll('{field}', slotText(f)).replaceAll('{window}', String(w));
                yield {
                    expr: suffix(base),
                    claim: `memory：对策 ${active.join('+') || '复盘轮加码'} × ${f} 窗口 ${w}`,
                    family: 'memory',
                    channel: 'memory',
                };
            }
        }
    }
    // 通道 6 cold —— alphaCount 最低的字段 × 长窗。字段行没带 alphaCount 就产不出：点名说清
    // 为什么（scope 从平台目录带读数；占位池没有），不装作探过冷门。
    function* coldGen() {
        // 拥挤度读数两个来源，按**精度**排：
        //   ① `alphaCount` —— 字段级真读数（平台哪天给了就是它，直接用）；
        //   ② `dataset_alpha_count` —— **数据集级代理下界**（2026-10-06 补）。平台的
        //      /data-fields 端点实测**不返回 alphaCount**，而离线目录有数据集级的
        //      ⇒ 此前这条通道每轮都「没有 alphaCount 读数 ⇒ 本轮不探冷门」空转。
        //      代理值只够支撑「挑冷门数据集里的字段」这一个方向，**不等于该字段的拥挤度** ——
        //      所以这里把它标成 `proxy`，让 diversity 读数与 issue 都能说清这一批是怎么排出来的。
        // 拿不到任何一个就照旧不探冷门（不拿 0 顶替：0 会被当成「冷门到没人挖」，是替平台说话）。
        const withCount = fields
            .map((f) => {
            const own = num(f.alphaCount, Number.NaN);
            const proxy = num(f.dataset_alpha_count, Number.NaN);
            const useOwn = Number.isFinite(own);
            const value = useOwn ? own : proxy;
            return { name: str(f.name || f.field || f.id), alphaCount: value, proxy: !useOwn && Number.isFinite(proxy) };
        })
            .filter((x) => x.name && Number.isFinite(x.alphaCount))
            .sort((a, b) => a.alphaCount - b.alphaCount)
            .slice(0, 4);
        if (withCount.length === 0) {
            ctx?.log?.('[WQ] cold 通道：字段行既无字段级 alphaCount 也无数据集级代理值（目录没这条数据集）⇒ 本轮不探冷门');
            return;
        }
        const proxyCount = withCount.filter((x) => x.proxy).length;
        if (proxyCount > 0) {
            ctx?.log?.(`[WQ] cold 通道：${proxyCount}/${withCount.length} 个字段的拥挤度用的是**数据集级代理**（平台字段目录不返回字段级 alphaCount）—— 按冷门数据集挑字段，非字段级排序`);
        }
        if (!templateHasFieldSlot) {
            ctx?.log?.('[WQ] cold 通道：模板不含 {field} 槽 ⇒ 无处安放冷门字段');
            return;
        }
        for (const f of withCount) {
            for (const w of LONG_WINDOWS) {
                yield {
                    expr: `rank(ts_delta(${slotText(f.name)}, ${w}))`,
                    claim: `cold：冷门字段 ${f.name}（alphaCount=${f.alphaCount}）× 窗口 ${w}`,
                    family: 'cold',
                    channel: 'cold',
                };
            }
        }
    }
    // 通道 7 repair —— T05 闭环：repair 上一轮经 STATE 回写的变体（gate 降级/归因修复的产物）。
    // 本通道只复排不再改：变体已经过一轮质检，再加工等于二次判官。
    function* repairGen() {
        for (const v of repairIn) {
            const expr = str(v.expr).trim();
            if (!expr)
                continue;
            yield {
                expr,
                claim: 'repair：回流的变体（父本 ' + str(v.parent_id, '?') + (v.strategy ? '，策略 ' + str(v.strategy) : '') + '）',
                family: 'repair',
                channel: 'repair',
            };
        }
    }
    const genOf = {
        template: templateGen,
        mutation: mutationGen,
        crossover: crossoverGen,
        recipe: recipeGen,
        memory: memoryGen,
        cold: coldGen,
        repair: repairGen,
    };
    // 配额：复盘轮（lessons 带 kind=review）时 memory 强制 ≥50%，其余均分（余数从 template 起
    // 轮转）。第二遍补齐 = 谁还有料谁上：配额只是首轮摊派，不是硬上限。
    const want = Math.min(count, 8);
    const quota = new Map();
    {
        const memShare = enabled.includes('memory') && reviewRound ? Math.ceil(want / 2) : 0;
        if (memShare > 0)
            quota.set('memory', memShare);
        const rest = enabled.filter((c) => c !== 'memory' || memShare === 0);
        const base = Math.floor((want - memShare) / rest.length);
        let rem = (want - memShare) - base * rest.length;
        for (const c of rest)
            quota.set(c, base + (rem-- > 0 ? 1 : 0));
    }
    if (reviewRound)
        ctx?.log?.(`[WQ] 复盘轮：memory 通道配额 ${quota.get('memory')}/${want}（≥50% 强制加码）`);
    const pool = [];
    const seenExpr = new Set(priorSeen); // 对历史表达式也去重：挖过的不再挖
    const gens = new Map();
    for (const c of enabled)
        gens.set(c, genOf[c]());
    for (const pass of [1, 2]) {
        for (const c of enabled) {
            const g = gens.get(c);
            const cap = pass === 1 ? (quota.get(c) || 0) : want;
            let took = 0;
            while (took < cap) {
                const n = g.next();
                if (n.done)
                    break;
                if (seenExpr.has(n.value.expr))
                    continue;
                seenExpr.add(n.value.expr);
                pool.push(n.value);
                took++;
            }
        }
        if (pool.length >= want)
            break;
    }
    if (pool.length < want) {
        ctx?.log?.(`[WQ] 只要 ${want} 条，但启用的通道（${enabled.join(' + ')}）去重后只产出 ${pool.length} 条 —— 少于请求是事实，凑数只会白烧配额`);
    }
    if (feedback)
        ctx?.log?.(`[WQ] 收到 verify 修正反馈 ${feedback.length} 条`);
    // 2026-12-02：「最小骨架族数」原为假旋钮（判据写死 2，此值只拼文案）⇒ 现为真判据，不达标走重写轮。
    const minFams = Math.max(1, num(pick(inputs, wv, 'min_skeleton_families'), 2));
    const diversityOf = (list) => {
        const fams = new Set(list.map((e) => e.family));
        const ops = new Set();
        for (const e of list)
            for (const m of String(e.expr).matchAll(/[a-z_]+(?=\()/g))
                ops.add(m[0]);
        return { fams, ops, ok: fams.size >= minFams && ops.size >= 2 };
    };
    // `rewrite_limit` 此前在两层面板都标着（画布 + Board），而**全仓零消费** ——
    // diversity 自查不过时只留一句 issues「建议重写假设」叫人手改，面板那个数字纯属摆设。
    // 现在它有真实现：自查不过就换窗口/换字段再生成，最多 rewrite_limit 轮；
    // 次数与每轮读数都进 log 与 diversity.rewrite_rounds（不许静默重试）。
    const rewriteLimit = Math.max(0, num(pick(inputs, wv, 'rewrite_limit'), 2));
    let d = diversityOf(pool);
    let rewriteRounds = 0;
    const rewriteTrace = [];
    // 重写有两条硬边界，否则它会从「兑现旋钮」变成「另一个 bug」（实测踩过）：
    // ① **不突破 want**：`hypothesis_count` 是调用方要的上限，重写是补救不是扩容 ——
    //    第一版无上限，于是 `hypothesis_count: 2` 的用例产出 4 条（调用方要 2 条拿到 4 条）。
    // ② **没有重写空间就不空转**：单一字段 + 单一通道时族数恒为 1、diversity 永远 false，
    //    循环会白跑满 rewrite_limit 轮且每轮「新增 0 条」。判据是「本轮能不能多出货」：
    //    出不了货就直接停，并如实说「无可重写空间」——否则面板上的旋钮又成了一个
    //    「拖了只会白等」的东西。
    for (let r = 0; !d.ok && rewriteRounds < rewriteLimit; r++) {
        if (pool.length >= want) {
            rewriteTrace.push(`第 ${rewriteRounds + 1} 轮未跑：已出货 ${pool.length}/${want} 条，重写不再补量（重写是补救不是扩容）`);
            break;
        }
        rewriteRounds += 1;
        // 换掉窗口（最长的一档优先 —— 短窗是 LOW_2Y_SHARPE 的直接来源，见 LONG_WINDOWS 注）
        const w0 = windows[0];
        windows.shift();
        windows.push(w0 === LONG_WINDOWS[0] ? LONG_WINDOWS[1] : LONG_WINDOWS[0]);
        // 换掉字段：把用得最多的那个踢掉（少字段 ⇒ 少重复）
        if (fieldPool.length > 1) {
            const seenField = new Map();
            for (const e of pool) {
                for (const f of usedFields)
                    if (e.expr.includes(f))
                        seenField.set(f, (seenField.get(f) || 0) + 1);
            }
            let worst = usedFields[0];
            for (const f of usedFields)
                if ((seenField.get(f) || 0) > (seenField.get(worst) || 0))
                    worst = f;
            const idx = usedFields.indexOf(worst);
            if (idx >= 0)
                usedFields.splice(idx, 1);
            const spare = fieldPool.find((f) => !usedFields.includes(f));
            if (spare)
                usedFields.push(spare);
        }
        const added = [];
        for (const c of enabled) {
            const g = gens.get(c);
            while (added.length < want - pool.length) {
                const n = g.next();
                if (n.done)
                    break;
                if (seenExpr.has(n.value.expr))
                    continue;
                seenExpr.add(n.value.expr);
                added.push(n.value);
                pool.push(n.value);
            }
            if (added.length >= want - pool.length)
                break;
        }
        d = diversityOf(pool);
        const line = `第 ${rewriteRounds} 轮重写：窗口换到 [${windows.join(',')}]，用 ${usedFields.length} 个字段，新增 ${added.length} 条 ⇒ 族 ${d.fams.size} / 算子 ${d.ops.size}${d.ok ? '（自查通过）' : '（仍待改善）'}`;
        rewriteTrace.push(line);
        ctx?.log?.(`[WQ] diversity 自查未过 → ${line}`);
        if (added.length === 0) {
            // 换了窗口与字段还是多不出一条 ⇒ 这批输入没有更多可生成的组合，停。
            rewriteTrace.push(`第 ${rewriteRounds + 1} 轮未跑：换窗口/换字段后仍新增 0 条（输入没有更多组合，diversity 口径在单一字段下达不到）`);
            break;
        }
    }
    const families = d.fams;
    const operators = d.ops;
    const channelsHit = [...new Set(pool.map((e) => e.channel))];
    const diversityOk = d.ok;
    const diversity = {
        ok: diversityOk,
        skeleton_families: families.size,
        distinct_operators: [...operators],
        channels: { enabled, produced: channelsHit },
        rules: [
            `骨架族 ≥${minFams} 要求：实际 ${families.size}${families.size >= minFams ? '（达标）' : '（**未达标 ⇒ 触发重写/标待改善**）'}（${[...families].join(' + ')}）`,
            `通道覆盖：启用 ${enabled.join(' + ')} ⇒ 出货 ${channelsHit.join(' + ') || '无'}`,
            `单 alpha 算子 ≤8 / 字段 ≤3（六维平均值口径）`,
        ],
        issues: !diversityOk
            ? [
                families.size < minFams ? `骨架族 ${families.size} < 要求 ${minFams}` : '',
                operators.size < 2 ? `算子只有 ${operators.size} 个（要求 ≥2）` : '',
            ].filter(Boolean)
            : [],
        // 重写轮数与逐轮读数必须**落进返回体**：只在 log 里的话，界面与下游都看不到
        // 「重写真的发生过几轮」，而这正是 rewrite_limit 那个旋钮的兑现凭据。
        rewrite_rounds: rewriteRounds,
        rewrite_limit: rewriteLimit,
        rewrite_trace: rewriteTrace,
    };
    ctx?.log?.(`[WQ] 假设 ${pool.length} 条（通道 ${channelsHit.join(' + ') || '无'}）+ diversity 自查（族 ${families.size} / 算子 ${operators.size}）`);
    return ok({
        status: placeholderFields ? 'empty' : execStatusOf([fields]),
        exprs: pool,
        diversity,
        ...(placeholderFields ? { flags: { placeholder_fields: true } } : {}),
        // bandit 读数必须带出来：否则「窗口为什么按这个序实例化」在界面与复盘里都看不见，
        // 而那正是 bandit_learning 那个旋钮的兑现凭据（与 rewrite_rounds 同一条纪律）。
        ...(bandit ? { bandit } : {}),
        ...(unknownTypeFields.size ? { unknown_type_fields: [...unknownTypeFields] } : {}),
    }, [
        `生成 ${pool.length} 条候选表达式（通道 ${channelsHit.join(' + ') || '无'}；多样性自查 ${diversityOk ? '通过' : '待改善'}）`
            + (bandit ? `；bandit 窗口序 [${bandit.sampled_order.join(',')}]` : '')
            + (unknownTypeFields.size
                ? `；⚠ ${unknownTypeFields.size} 个字段类型未知（${[...unknownTypeFields].slice(0, 5).join(',')}${unknownTypeFields.size > 5 ? '…' : ''}）已按向量处理包 vec_avg —— discover 没报上类型，不是配方设计`
                : ''),
    ]);
}
/**
 * ~~4. wq/verify — 语法门~~（**2026-10-07 已合并进 `wq/launcher` 的入队准入，节点从族里摘掉**）
 *
 * 为什么合并（操作员裁定）：「语法门合并到表达式储存器…语法门就不要了，减少一些没有必要的节点。
 * 因为它的功能也只是开关，你同样在表达式储存器里面加上这个开关就行了。」
 * ⇒ 节点定义已删、`strict_mode` 旋钮搬进 launcher、`screenForQueue` 是两处共用的判据。
 * 下列函数**保留**：它是那套判据的完整版（产出 verified/rejects/warnings 三档 + 目录外降级），
 * 单测直接调它，且 launcher 的准入与它由一条一致性锁钉住。
 *
 * 原始头注（保留原文以便追溯）：
 * 语法门（S3.5 永不跳过；算子白名单 + 参数个数，权威口径 = BRAIN 双层目录：
 *  核心 84 件实测口径 + 扩展 102 件老项目 AST 目录）。三层分工各守一道：
 *  本门管「语言合法性」（语法/括号/算子名/参数个数）；账号可用性归挖掘预检（brain_client 核心名单）；
 *  质量阈值归 wq/gate。 */
// T-940（2026-11-01）：规则版本指纹 + 先存后跑动作账 —— 单件住在包内（R8：消费者只有本包 executors）
/**
 * 剥注释再校验（老项目 expr_validator.py 同款口径，第 1 批校准吸收）：
 * FASTEXPR 支持「斜杠星号…星号斜杠」块注释与 `#` 行注释 —— 注释里解释思路的 `op(` 文本
 * 不是算子调用，注释里的括号也不该参与配对。只对校验用视图生效，
 * verified/rejects 里的 expr 永远是原文。
 */
export function extractWindowLiterals(expr) {
    const out = [];
    for (const m of String(expr).matchAll(/\b(\d{1,3})\b/g)) {
        const w = Number(m[1]);
        if (w >= 3 && w <= 504 && !out.includes(w))
            out.push(w);
    }
    return out;
}
/** 标准正态采样（Box-Muller），供伽马采样用。 */
export function normSample() {
    let u = 0;
    let v = 0;
    while (u === 0)
        u = Math.random();
    while (v === 0)
        v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
/** 伽马采样（Marsaglia-Tsang，α>1；α≤1 用「升档回推」），供 Beta 采样用。 */
export function gammaSample(alpha) {
    if (alpha <= 0)
        return 0;
    if (alpha === 1)
        return -Math.log(1 - Math.random());
    if (alpha < 1)
        return gammaSample(alpha + 1) * Math.pow(Math.random(), 1 / alpha);
    const d = alpha - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
        let x = 0;
        let v = 0;
        do {
            x = normSample();
            v = 1 + c * x;
        } while (v <= 0);
        v = v * v * v;
        if (Math.random() < 1 - 0.0331 * x * x * x * x)
            return d * v;
    }
}
/** Beta(α,β) 采样（Thompson sampling 用，α,β>0）：两伽马法 Beta = G(α)/(G(α)+G(β))。 */
export function betaSample(alpha, beta) {
    const ga = gammaSample(alpha);
    const gb = gammaSample(beta);
    return ga / (ga + gb);
}
/** 3. wq/hypothesis — 多通道假设生成（P3 六通道；S2.5/S3 真实模板渲染 + diversity 自查）
 *
 * 通道（channels 旋钮，默认 auto = 按到货输入自动启用）：
 *   template  模板 × 字段 × 窗口（原 L0 逻辑原样保留，family 仍是 exploitation/exploration）
 *   mutation  库存高分骨架的参数抖动（长窗漂移 / 衰减包裹 / rank 归一）
 *   crossover 库存骨架 × 当前字段杂交（父本字段可识别则换血，否则骨架×新字段包裹）
 *   recipe    内置配方库（语料口径）× 字段 × 长窗实例化
 *   memory    教训对策实例化（P4 回灌消费口；复盘轮强制 ≥50% 配额）
 *   cold      alphaCount 最低的冷门字段 × 长窗（拥挤度低的地方）
 * 去重两层：通道之间互去重 + 对 prior_art 的历史表达式去重（挖过的不再挖）。
 * 兼容边界：无 prior_art 且无 memory_lessons 时 auto 收缩为 template 一条，
 * 输出与历史单通道行为逐字节一致（旧断言照绿）。 */
/** 六通道假设生成。**async 的理由（2026-10-06）**：prior_art 端口在真图上悬空，
 *  而 `mutation` / `crossover` 两个通道的 enable 判据就是 `priorArt.length > 0`
 *  ⇒ 每一轮它们都静默不启用（实测「假设 25 条（通道 template + recipe + memory）」，
 *  六通道只出货 3 个）。本函数自己去本地 alpha 库取 prior_art 兜底（与 wq/scope
 *  同一个 `fetchLocalAlphas`），所以必须能 await。引擎侧本来就支持 async 执行器
 *  （scope / dataSource 早就是），调用方（adapt.adaptExecutor）已 await。 */
