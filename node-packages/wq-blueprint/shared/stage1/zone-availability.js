// @ts-nocheck
/**
 * 跨区可用性 —— 「这个表达式的所有字段，在哪些 region/universe/delay 同时可用」（只读借鉴 alpha_yuanfen.py，宪法 §1.3）。
 * 算法照官方三步：抽字段 → 查 `GET /data-fields/{field}` 每字段可用设置 → 取交集。零仿真配额；2026-10-06 因不知道字段在哪些区可用白跑 4 轮。
 * 实测形状（2026-10-07）：可用性在响应的 `data` 键；`data` 项无 instrumentType ⇒ 统一按 EQUITY；字段不存在 = HTTP 404（不是 200+空）。
 * 能：字段级交集 ⇒ 投测前筛掉必然失败的区；不能：判「这区能不能出好因子」—— 交集非空只说明能跑，不说明跑得过闸。
 */
/** 归一成稳定字符串（求交集用；字段顺序固定 ⇒ 同键必同串） */
export function zoneKeyOf(z) {
    return [z.instrumentType || 'EQUITY', z.region, z.universe, z.delay].join('|');
}
/** 反解（展示与报信用） */
export function zoneFromKey(k) {
    const [instrumentType, region, universe, delay] = String(k).split('|');
    return { instrumentType: instrumentType || 'EQUITY', region: region || '', universe: universe || '', delay: Number(delay) || 0 };
}
/**
 * 从平台的 `data` 数组里抽出可用设置。
 *
 * ⚠️ **兜底只认一种已知形状，不猜**（参考实现也是这么做的，且踩过同样的坑）：
 * 没有 `region`/`universe`/`delay` 三者齐全的项直接丢——
 * 拿残缺的项去求交集，会得出一个「看起来有交集、实际投测必失败」的答案。
 */
export function parseAvailability(body) {
    if (!body || typeof body !== 'object')
        return [];
    const o = body;
    // 平台实测在 `data`；官方代码在 7 个候选键里找（`data` 排最后）—— 收齐更抗改名。
    const cands = ['data', 'availability', 'availabilities', 'availableSettings', 'availabilityList', 'regionAvailability'];
    let items = [];
    for (const k of cands) {
        const v = o[k];
        if (Array.isArray(v)) {
            items = v;
            break;
        }
        if (v && typeof v === 'object') {
            const nested = v.availability ?? v.items ?? v.list;
            if (Array.isArray(nested)) {
                items = nested;
                break;
            }
        }
    }
    if (!Array.isArray(items))
        return [];
    const out = [];
    const seen = new Set();
    for (const it of items) {
        if (!it || typeof it !== 'object' || Array.isArray(it))
            continue;
        const x = it;
        const region = String(x.region ?? x.regionCode ?? '');
        const universe = String(x.universe ?? x.universeName ?? '');
        const delay = Number(x.delay ?? x.lag);
        if (!region || !universe || !Number.isFinite(delay))
            continue;
        // ★ 平台 data 项里没有 instrumentType ⇒ 统一 EQUITY（这是平台自己隐含的口径，
        //   归一错了会让交集为空或过大，两种都不可信）。
        const z = { instrumentType: String(x.instrumentType ?? x.instrument_type ?? 'EQUITY'), region, universe, delay };
        const k = zoneKeyOf(z);
        if (seen.has(k))
            continue;
        seen.add(k);
        out.push(z);
    }
    return out;
}
/**
 * 多字段可用性交集。
 *
 * **404 的处理是关键**（官方实现也是这么做的，我们照抄并写清理由）：
 * 字段查不到 ⇒ **跳过它、不构成约束**。理由是表达式里常混着常量与局部变量
 * （如 `-1`、分组名），它们本来就不在字段目录里；
 * 若把 404 当「该字段处处不可用」⇒ 交集恒空 ⇒ 整条链一个区都投不了。
 * 但**字段明确 404 且它真的长得像数据字段**（含下划线）⇒ 由调用方单独提示，
 * 因为那是最常见的「拼错字段名」（实测我们 10-06 踩的就是这个）。
 */
export function commonAvailability(fields) {
    // ★ 不用 `let common: Set<string> | null` + 原地窄化那个写法：
    //   `common = common === null ? set : new Set([...common].filter(...))`
    //   在 TS 里三元里的 `common === null` 会把左支窄化成 never ⇒ 后面 spread 出 never[]
    //   ⇒ `.filter((x) => ...)` 报TS2769（x 是 never，set.has 要 string）。
    //   改成「先取当前值、再算下一个、最后一次性写回」，每一步的类型都是确定的。
    let acc = null;
    for (const f of fields) {
        if (f.status !== 200 || f.zones.length === 0)
            continue;
        const keys = f.zones.map(zoneKeyOf);
        if (acc === null) {
            acc = keys;
        }
        else {
            const keep = acc.filter((x) => keys.includes(x));
            acc = keep;
            if (acc.length === 0)
                break;
        }
    }
    if (acc === null)
        return [];
    return acc.map(zoneFromKey).sort((a, b) => a.region.localeCompare(b.region) || a.universe.localeCompare(b.universe) || a.delay - b.delay);
}
/** 交集为空时，如实说清是「哪个字段把它掐死的」——不然调用方只能干瞪眼 */
export function firstBlocker(fields, common) {
    if (common.length > 0)
        return null;
    const alive = fields.filter((f) => f.status === 200 && f.zones.length > 0);
    if (alive.length === 0)
        return '所有字段平台都 404（字段名拼错，或该区无此字段）';
    if (alive.length === 1)
        return `只有 ${alive[0].field} 能查到，其可用区即为全部`;
    // 逐个去掉一个字段看交集是否恢复 ⇒ 找出掐死的那一个
    for (const drop of alive) {
        const rest = fields.filter((f) => f.field !== drop.field);
        if (commonAvailability(rest).length > 0) {
            return `${drop.field} 与其它字段没有共同可用区（去掉它就能跑）`;
        }
    }
    return '各字段的可用区两两不相交';
}
