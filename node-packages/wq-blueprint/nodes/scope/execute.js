// wq/scope 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { openingStopGuard, ok, pick, str, arr, normRegion } from "../../shared/exec-helpers.js";
import { exprFieldNames } from "../../shared/expr-gate.js";
import { fetchLocalAlphas, slowChannelFetch } from "../../shared/brain-channel.js";
export async function scopeExec(inputs, wv, ctx) {
    const stopNote = openingStopGuard(inputs);
    if (stopNote) {
        ctx?.log?.(`[WQ] ${stopNote}（scope 让路）`);
        return ok({ fields: [], exclude: null }, [stopNote]);
    }
    // 当轮开局裁定（wq/strategy.decision ─directives→ 本包）优先于 widget：
    // family-defs 早就把 directives 声明成入参、wq.json 里 e_wq_strategy_scope 也连着，
    // 但此前这里只读 widget ⇒ 那条边是空线 —— strategy 判了 path=C / 别的区宇宙，
    // scope 仍按面板默认值 'B'/KR/TOP300 跑，裁定等于没发生。
    // 注：pick() 的口径是 inputs[name] 优先于 widget，而端口名是 directives（不是 path），
    // 所以必须显式从裁定对象里取。
    const directives = inputs?.directives && typeof inputs.directives === 'object' && !Array.isArray(inputs.directives)
        ? inputs.directives
        : null;
    // 2026-12-02：补 follow_directives 开关（与 data-source/digging 同构）；此前无条件跟随 ⇒ 面板的区/池/路径永远改不动。
    const follow = str(pick(inputs, wv, 'follow_directives'), 'true') !== 'false';
    const directed = (follow && directives && str(directives.region)) ? directives : null;
    // STOP 阻断（2026-12-04）：开局判停后本轮不探索字段 —— 此前 scope 空转一轮才被下游兜底
    if (directives?.stopped) {
        const why = Array.isArray(directives.stopReasons) ? directives.stopReasons.join(' / ') : 'STOP';
        ctx?.log?.(`[WQ] scope 短路：开局已判停（${why}），本轮不探索字段、不烧目录查询配额`);
        return ok({ fields: [], exclude: null, stopped: true, stop_note: why }, ['范围探索短路：本轮已停']);
    }
    const path = str(directed?.path || pick(inputs, wv, 'path'), 'B');
    // 默认值与面板 defaults 对齐（EUR/D1/TOP2500）。旧写法留 KR/TOP300，于是「面板上没有值」
    // 时本节点会暗自查 KR —— 同一张图上「图里跑 EUR、节点查 KR」的静默漂移。
    const region = str(directed ? directed.region : pick(inputs, wv, 'region'), 'EUR');
    const universe = str(directed ? directed.universe : pick(inputs, wv, 'universe'), 'TOP2500');
    const shortlistSize = num(pick(inputs, wv, 'shortlist_size'), 40);
    const instrument = str(pick(inputs, wv, 'instrument_type'), 'EQUITY');
    if (directed?.path) {
        ctx?.log?.(`[WQ] scope 采用当轮裁定: path=${path} ${region}/${universe}（数据集 ${str(directed.dataset_id || pick(inputs, wv, 'dataset_id'), 'korea')}）`);
    }
    else if (directives && !follow) {
        ctx?.log?.('[WQ] scope 跟随开局裁定已关 ⇒ 用本面板的 path/区/池（上游裁定不覆盖）');
    }
    // PATH_A/C 种子反推（seed-reverse-mining）：从入站 seeds 解析字段 → 目标区候选。
    // seeds 有三个真源，按可信度依次退：① 上游 wq/vault 的复用命中（要带年度证据）；
    // ② 本地 Alpha 库（这一轮之前真挖出来、落过盘的那些表达式 —— 语料证明「种子移植 8 变体
    // 4 过线 vs 盲挖 22 变体 0 过线」，复用的是**字段与结构**，不是那条 alpha 本身，
    // 所以不需要它过 vault 的年度提交门）；③ 两个都空才如实回空表。
    // 此前这里只有 ①，而 ① 在真实数据上恒空（缺 margin_zero_years 证据 ⇒ yearly_ok=0
    // ⇒ hits=[]），于是每一轮都在「scope.fields 为空 ⇒ 回落内置占位 close/volume/returns/high」
    // 上打转 —— 假设族被四个通用价量字段锁死，这才是 sharpe 上不去的真瓶颈。
    if (path === 'A' || path === 'C') {
        let seeds = Array.isArray(inputs?.seeds) ? inputs.seeds : [];
        let seedFrom = 'wq/vault 命中';
        if (seeds.length === 0) {
            const rows = await fetchLocalAlphas(num(pick(inputs, wv, 'registry_min_sharpe'), 1.2));
            if (rows && rows.length > 0) {
                seeds = rows;
                seedFrom = '本地 Alpha 库';
            }
        }
        if (seeds.length === 0) {
            ctx?.log?.('[WQ] PATH_A 需种子 alpha 的字段（wq/vault 与本地 Alpha 库都没有种子，返回空）');
            return ok({ fields: [], exclude: null }, ['PATH_A 种子反推：两个种子源都空，请先经 wq/vault 或本地 Alpha 库提供种子']);
        }
        const fields = seeds
            .slice(0, shortlistSize)
            .map((s) => {
            const raw = str(s.recommended_fields || s.fields, '');
            const names = raw.split(',').map((x) => x.trim()).filter(Boolean);
            // 种子没自带字段清单就从表达式里拆（算子用权威目录排除，分组参数也不算字段）
            const derived = names.length > 0 ? names : exprFieldNames(str(s.expression || s.expr || ''));
            const who = str(s.alpha_id || s.id, 'seed-?');
            return derived.map((name) => ({ name, reason: `种子反推自 ${who}（${seedFrom}）`, seed_region: str(s.region, '') }));
        })
            .flat()
            .filter((f) => f.name);
        // 去重 + 同区优先。两条都是实测逼出来的（第七轮）：
        //  · 不去重时 40 个槽位里 `returns` 一个人占了 15 个 ⇒ shortlist 看着长，其实没有信息；
        //  · 本地库里的种子来自 DEU/KOR/EUR 各轮，直接全量反推会让 KR/TOP600 这一轮拿到一堆
        //    目标区根本不存在的字段 ⇒ 投前字段验证把整批拦下、一条仿真都不提交（那本身是对的），
        //    但这一轮就此白跑。同区种子优先才是「种子反推」的本意。
        const wantRegion = region.toUpperCase();
        const seen = new Set();
        const deduped = fields.filter((f) => {
            const k = f.name.toLowerCase();
            if (seen.has(k))
                return false;
            seen.add(k);
            return true;
        });
        // 同区必须**实名相符**：第九轮实测把这条写成了 `!f.seed_region || 相等`，于是
        // 库里那些没带 region 的 DEU 种子被当成「同区」放行 ⇒ 投 6 条被预检拦 5 条，
        // 而应用只读到「1 条没过线」。没有 region 就是「不知道是哪个区」，不是「就是这个区」。
        const wantRegionNorm = normRegion(wantRegion);
        const sameRegion = deduped.filter((f) => !!f.seed_region && normRegion(f.seed_region) === wantRegionNorm);
        const picked = (sameRegion.length > 0 ? sameRegion : deduped).slice(0, shortlistSize);
        if (sameRegion.length === 0 && deduped.length > 0) {
            ctx?.log?.(`[WQ] PATH_A：${deduped.length} 个反推字段没有一个来自目标区 ${region}/${universe} ⇒ 投前字段验证多半会整批拦下；先照带这些跨区字段（跨区移植是种子反推的合法用法，但不是同区复用）`);
        }
        ctx?.log?.(`[WQ] PATH_A 种子反推：${seeds.length} 种子（${seedFrom}）→ 去重 ${deduped.length} / 同区 ${sameRegion.length} → 采用 ${picked.length} 字段（${region}/${universe}）`);
        // 字段类型回填（2026-10-06 补）：PATH_A 产出的字段此前**只有 name + reason**，
        // 没有 `type` ⇒ hypothesis 的 VECTOR/EVENT 包裹判定（needsVec）在这里恒为 false
        // ⇒ 实测走 PATH_A 的轮次一条 `vec_avg` 都没有，平台直接回
        // `Operator rank does not support event inputs`。
        // 去平台目录把这批字段的类型查回来（只读目录、一条仿真都不提交、零配额），
        // 查不到就**不带 type**（不猜）—— 那时包裹不生效，但至少原因会出现在失败行里。
        const pickedNames = picked.map((f) => f.name);
        const typed = await lookupFieldTypes(pickedNames, wantRegion, universe, num(pick(inputs, wv, 'delay'), 1));
        const typeByName = new Map(typed.map((t) => [t.id, t.type]));
        const hitTypes = pickedNames.filter((n) => typeByName.get(n)).length;
        if (hitTypes > 0) {
            ctx?.log?.(`[WQ] PATH_A 字段类型回填：${hitTypes}/${pickedNames.length} 个从平台目录查到 type（VECTOR/EVENT 的 vec_avg 包裹靠它）`);
        }
        else if (pickedNames.length > 0) {
            ctx?.log?.(`[WQ] PATH_A 字段类型回填：${pickedNames.length} 个字段一个 type 都没查到（平台目录没给 ⇒ VECTOR/EVENT 包裹会失效，投测后可能带出「does not support ... inputs」）`);
        }
        return ok({
            fields: picked.map(({ seed_region: _drop, ...rest }) => {
                const t = typeByName.get(rest.name) || '';
                return {
                    ...rest,
                    // type 缺省即空字符串（不是猜一个 MATRIX）—— hypothesis 侧按「查不到就不裹」处理
                    ...(t ? { type: t } : {}),
                };
            }),
            exclude: null,
        }, [
            `PATH_A 种子反推：${picked.length} 个目标区字段（种子来自${seedFrom}${sameRegion.length === 0 && deduped.length > 0 ? '，全部跨区' : ''}）`,
        ]);
    }
    // PATH_B 从零：此前**只能返回空表 + 一句「数据源未配置」**——于是语料红线 24①
    // 那句「撞 PROD_CORR 必须换数据类别」在图里根本无法执行（修复舱只能给建议，
    // 而建议没有字段可绑）。第二十一轮实测正是这个形状：三条 ATOM 候选全部改挂
    // PROD_CORRELATION 0.79–0.83，下一步就是换一个数据集，但 scope 列不出字段。
    // 现在走既有的 /api/wq/digging 发现模式（不新开端点，T-10 把那张表冻成「只许减」）。
    // P0：数据集候选由 wq/data-source 的离线目录（datasets 端口）给。优先级必须是
    // 当轮裁定 dataset_id（人/策略点名）＞ 离线目录首选 ＞ widget dataset_id（面板兜底，
    // wq.json 默认写死 'korea'，只能排最后）。不这么排，面板默认值会恒盖过目录 ⇒
    // 这条边又成空线，等价于 P0 没做。
    const dsFromCatalog = arr(inputs?.datasets).map((d) => str(d?.dataset)).filter(Boolean);
    // 优先级：裁定（仅跟随开时）＞ 离线目录首选 ＞ 面板值；decision.dataset_id 恒有值 ⇒ 跟随开着就恒压过目录。
    const wantDataset = str(directed?.dataset_id, '') || dsFromCatalog[0] || str(pick(inputs, wv, 'dataset_id'), '');
    if (dsFromCatalog.length > 0) {
        ctx?.log?.(`[WQ] PATH_B 数据集取自离线目录（候选 ${dsFromCatalog.length} 个：${dsFromCatalog.slice(0, 5).join('/')}${dsFromCatalog.length > 5 ? '…' : ''}）`);
    }
    const discovered = await discoverFields(wantDataset, region, universe, num(pick(inputs, wv, 'delay'), 1), shortlistSize);
    if (discovered && discovered.length > 0) {
        const dsSeen = [...new Set(discovered.map((f) => f.dataset).filter(Boolean))];
        ctx?.log?.(`[WQ] PATH_B 平台目录取到 ${discovered.length} 个字段（数据集${dsSeen.length ? ` ${dsSeen.join('/')}` : ` ${wantDataset || '未指定'}`}）`);
        return ok({
            // type 必须一起带下去：hypothesis 要靠它决定「这个字段要不要裹 vec_avg(...)」
            // （VECTOR 型不裹就跑出一个没信号的形状，而读数看上去像「这个数据集不行」）
            fields: discovered.map((f) => ({
                name: f.id,
                reason: `平台目录（${f.dataset || '未标注数据集'}）：${f.name}`,
                dataset: f.dataset,
                type: f.type,
                // 数据集级拥挤度**下界**（2026-10-06 补）：cold 通道要「alphaCount 最低的冷门字段」，
                // 而平台的 /data-fields 端点**不返回 alphaCount**（实测：只回 id/name/dataset/type）
                // ⇒ cold 通道每轮都「字段行没有 alphaCount 读数 ⇒ 本轮不探冷门」空转。
                // 离线目录（data-source 的 datasets 口）有**数据集级** alphaCount，
                // 拿它当**代理下界**：同一数据集里的字段共处一个拥挤度区间，
                // 于是「挑冷门数据集里的字段」这个方向至少可执行。
                // **不许把它写成字段级读数** —— 那是替平台说话；字段级 alphaCount 要等平台给这个字段。
                dataset_alpha_count: datasetAlphaCountOf(wantDataset, arr(inputs?.datasets)),
            })),
            exclude: null,
            note: `PATH_B 从零探索：${region}/${universe} 从平台目录取到 ${discovered.length} 个字段${dsSeen.length === 1 ? `（单一数据集 ${dsSeen[0]} ⇒ 构造出来就是 ATOM，免 IS Ladder）` : `（跨 ${dsSeen.length} 个数据集）`}`,
        }, [`PATH_B 平台目录：${discovered.length} 字段（${dsSeen.join('/') || '未标注'}）`]);
    }
    const fields = [];
    const whyEmpty = discovered === null
        ? '后端真实通道不可用（没连上 BRAIN 或本机不带凭据）⇒ 不造字段清单'
        : '平台目录返回空 ⇒ 该数据集在这个区/宇宙下确实没有可用字段（这是查过的空，不是没查）';
    const note = `PATH_B 从零探索：${region}/${universe} 候选字段（≤${shortlistSize}，标的 ${instrument}）；${whyEmpty}`;
    ctx?.log?.(`[WQ] 探索 ${region}/${universe}：${whyEmpty}`);
    return ok({ status: execStatusOf([fields], { passWhenAllEmpty: true }), fields, exclude: null, note }, [note]);
}
/**
 * 拿一批字段的 `type`（VECTOR / EVENT / MATRIX…）—— 走同一个 `/api/wq/digging` 发现模式，
 * **一条仿真都不提交**（只读目录、零配额）。
 *
 * 为什么需要它（2026-10-06 实测）：平台对字段类型有硬限制 ——
 * `Operator rank does not support event inputs` / VECTOR 同样不吃裸标量算子，
 * 而**语法门查不出这一类**（它只验算子白名单与参数个数，不验平台语义）。
 * 唯一能提前防的信号就是目录返回的 `type` 位。
 *
 * 逐页翻找（平台该端点 limit 上限 50、offset 是真参数），最多翻 `maxPages` 页：
 * 字段清单可能很长，一次取不完就取不到后面的 —— 而「取不到」会静默变成「没类型 ⇒ 不包裹」。
 * 翻页不够时**如实返回已取到的部分**并在调用侧记数，不假装查全了。
 */
export async function lookupFieldTypes(names, region, universe, delay, maxPages = 4) {
    const want = new Set(names.map((n) => str(n)).filter(Boolean));
    if (want.size === 0)
        return [];
    const found = [];
    const seen = new Set();
    for (let page = 0; page < maxPages && want.size > 0; page++) {
        const rows = await discoverFields('', region, universe, delay, 50, page * 50);
        if (!rows || rows.length === 0)
            break;
        for (const r of rows) {
            if (want.has(r.id) && !seen.has(r.id)) {
                seen.add(r.id);
                found.push({ id: r.id, type: str(r.type) });
            }
        }
        if (rows.length < 50)
            break; // 翻完了
    }
    return found;
}
/**
 * 从 data-source 的 datasets 口里取某个数据集的 alphaCount（**数据集级**，不是字段级）。
 * 返回 null = 目录里没这条（或没这个字段）⇒ 调用方要据 null 如实说「读数缺失」，
 * **不许拿 0 顶替**（0 会被当成「冷门到没人挖」，那是替平台说话）。
 * 平台 `/data-fields` 端点只回 id/name/dataset/type，**不返回 alphaCount**（实测），
 * 所以这是当前唯一能拿到的拥挤度口径 —— 冷门方向靠它先能跑起来，
 * 字段级读数要等平台给这个字段。
 */
export function datasetAlphaCountOf(wantDataset, dsRows) {
    const key = str(wantDataset).trim();
    if (!key)
        return null;
    const hit = dsRows.find((r) => str(r?.dataset) === key);
    if (!hit)
        return null;
    const n = Number(hit.alphaCount);
    return Number.isFinite(n) ? n : null;
}
/**
 * 从平台目录按数据集列字段（走既有的 /api/wq/digging 发现模式，不新开 HTTP 端点）。
 * 返回 null = 「没查到」（通道不可用），返回 [] = 「查过、这个数据集在该区/宇宙下没有字段」
 * —— 这两种必须分开，否则下一次有人拿空数组当「平台说没有」就是替平台说话。
 */
export async function discoverFields(datasetId, region, universe, delay, limit, offset = 0) {
    try {
        const res = await slowChannelFetch(getHttpBase() + '/api/wq/digging', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ discover_dataset: datasetId, discover_limit: limit, discover_offset: offset, region, universe, delay }),
        });
        if (!res.ok)
            return null;
        const data = (await res.json());
        if (!data.ok || data.data?.mode !== 'discover')
            return null;
        if (data.data.catalog_ok === false)
            return null;
        const fields = Array.isArray(data.data.fields) ? data.data.fields : [];
        return fields.filter((f) => f && typeof f.id === 'string' && f.id);
    }
    catch {
        return null;
    }
}
/** 从表达式里抠窗口字面量（整数 3..504），供 bandit 的窗口臂统计与扰动计划用。
 *  近似口径：只认整数字面量，不区分它是 lookback 还是常数 —— 对「哪个窗口历史上
 *  出过好 alpha」这个用途足够，且不引入第二套表达式解析器（§0 硬规则 2）。 */
