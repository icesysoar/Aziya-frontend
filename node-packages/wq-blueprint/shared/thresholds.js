/**
 * thresholds.ts — 「这条可提交吗」的门槛唯一读口（TS 侧）
 * ============================================================================
 * 表在 `region-gates.json`，Python 侧 `brain_client.gate_for` 与这里共读**同一份**。
 * 2026-10-30 补上这一支：表的 `_why` 一直声称「Node 侧 wq-blueprint/thresholds.ts 共读」，
 * 而当时这个文件**不存在** —— 一句写在数据里的假话，比没写更坏（下一个人会以为改表就跟着读）。
 *
 * 为什么必须读表而不是写常数（挖掘会话 2026-10-30 对账量到的真缺陷）：
 *   原来 `executors.ts` 的「真可提交」判据把 `1.58 / 1.0 / 0.4 / 1.58 / 0.7` 直接写死在两处，
 *   这对 d1 是对的，但对 **d0（2.69 / 1.5 / 2.69）**、**CHN（2Y 要 2.07）** 就是
 *   「本地判可提交、平台判 403」—— 与今晚五个 `mine_*.py` 各写 `pc=0.78` 把 5 条假绿涂成绿
 *   完全同一型。读数口径一旦和平台红线分叉，面板就在替一个不存在的门背书。
 *
 * 三条判据（都是 fail-closed 那一族）：
 *   ① 五项读数缺任何一项 ⇒ 不算可提交（缺 = 未知 ≠ 通过）；
 *   ② `NaN / null / 字符串数字` 都不认作读数（`typeof NaN === 'number'` 是最容易漏的一个）；
 *   ③ 表读不到 ⇒ 抛，不静默退回一份内嵌常数（静默退常数就等于把这条链交回给一个不存在的表）。
 *
 * ⚠ 与 STATE 里那个 `1.25` 无关：那一格是**取证地板**（本轮挖出来几条够格进证据），
 *   不是提交闸，属人的判断，不归本表管（挖掘会话同一条口径：只有 PC 写成别的数才报红）。
 */
import gatesRaw from "./region-gates-data.js";
const TABLE = gatesRaw;
/** 表必须有的三段都在，缺一段就是表被改坏了 —— 抛，不退回常数 */
if (!TABLE || typeof TABLE !== 'object' || !TABLE.default || !TABLE.delay0 || !TABLE.regions) {
    throw new Error('wq-blueprint/thresholds: region-gates.json 缺 default/delay0/regions 三段，判据不可用（不退回内嵌常数）');
}
/** 本 TS 读的是哪一份、哪一档 —— 给读数带上出处，别让人把「本地判过」读成「平台会收」 */
export const GATES_TABLE_NOTE = 'TS 侧读 region-gates.json（与 brain_client.gate_for 同一份表）';
/** 取某一档门槛：delay=0 走 delay0，其余走 default；区级覆盖目前只有 CHN 的 y2 */
export function gateFor(region, delay) {
    const d = Number(delay);
    const isDelay0 = Number.isFinite(d) && d === 0;
    const base = isDelay0 ? TABLE.delay0 : TABLE.default;
    const key = String(region ?? '').trim().toUpperCase();
    const ov = TABLE.regions[key];
    const basis = `region-gates:${isDelay0 ? 'delay0' : 'default'}${ov && ov.y2 !== undefined ? `+${key}.y2=${ov.y2}` : ''}`;
    if (ov && ov.y2 !== undefined)
        return { ...base, y2: ov.y2, basis };
    return { ...base, basis };
}
/** 区级的次区域 sharpe 下限（GLB：总闸之外每个子区还要 ≥1.0） */
export function subRegionSharpeMin(region) {
    const ov = TABLE.regions[String(region ?? '').trim().toUpperCase()];
    return ov && typeof ov.sub_region_sharpe === 'number' ? ov.sub_region_sharpe : null;
}
const isReading = (v) => typeof v === 'number' && Number.isFinite(v);
/**
 * 「这条真可提交吗」的判据本体（六项 + yearly）。
 * 返回缺哪项 / 哪项超限，调用方要么计数要么如实打印 —— 不再是一个裸布尔。
 */
export function submittableCheck(row) {
    const g = gateFor(row.region, row.delay);
    const reasons = [];
    const need = (key, label) => {
        const v = row[key];
        if (!isReading(v)) {
            reasons.push(`${label} 缺读数（缺=未知，不算过）`);
            return null;
        }
        return v;
    };
    const sh = need('sharpe', 'sharpe');
    const fit = need('fitness', 'fitness');
    const to = need('turnover', 'turnover');
    const y2 = need('two_year_sharpe', '2Y sharpe');
    // 2026-10-31：SC 原本**没进这把尺子** —— 表里有 `sc` 这一格，判据却不读它，
    // 于是面板的「真可提交」把会被 SELF_CORRELATION 拒收的条也算成可交。
    // 这正是我们最贵的一堵墙（同族第二条 SC 0.89–0.91），必须与 PC 同一档 fail-closed。
    const sc = need('self_corr', 'SELF_CORRELATION');
    const pc = need('prod_corr', 'PROD_CORRELATION');
    if (sh !== null && sh < g.sh)
        reasons.push(`sharpe ${sh} < ${g.sh}`);
    if (fit !== null && fit < g.fit)
        reasons.push(`fitness ${fit} < ${g.fit}`);
    if (to !== null && to > g.to)
        reasons.push(`turnover ${to} > ${g.to}`);
    if (y2 !== null && y2 < g.y2)
        reasons.push(`2Y ${y2} < ${g.y2}`);
    if (sc !== null && sc > g.sc)
        reasons.push(`SC ${sc} > ${g.sc}`);
    if (pc !== null && pc > g.pc)
        reasons.push(`PC ${pc} > ${g.pc}`);
    if (row.yearly_ok !== 1)
        reasons.push('yearly 期数据未齐（yearly_ok≠1）');
    return { pass: reasons.length === 0, basis: g.basis, reasons };
}
/** 只看 sharpe 的那一档（= 现有 `selected` 的口径，用来把两个数分开报，不给判据背书） */
export function sharpeOk(row) {
    return isReading(row.sharpe) && row.sharpe >= gateFor(row.region, row.delay).sh;
}
