// 缺失证据判定唯一口径：字段没给、空值/空串、恰好 -1 哨兵才算缺。
// -1 是本域「未取到」哨兵；真实数值可以为负（-0.5 是真值），禁止拿 <0 当缺。
// 布尔判定与数值翻译分开；非数字字符串不是哨兵，但 num 翻译仍回退 -1（沿用 submit 原行为）。
import { num } from "../lib/adapters/num.js";
export const EVIDENCE_SENTINEL = -1;
export function evidenceMissing(val) {
    return val === undefined || val === null || val === '' || Number(val) === EVIDENCE_SENTINEL;
}
export function evidenceToSentinel(val) {
    return evidenceMissing(val) ? EVIDENCE_SENTINEL : num(val, EVIDENCE_SENTINEL);
}
