// 格位身份唯一口径：地区归一 + 格位标识拼法 + 同格判定；别名表仍只有 exec-helpers 一份。
import { str, normRegion } from "./exec-helpers.js";
export function normCellRegion(r) {
    return normRegion(str(r));
}
const normDelay = (v) => str(v).trim().toLowerCase().replace(/^d/, '') || '1';
export function cellKey(cell) {
    return `${normCellRegion(cell.region)}/${str(cell.category).trim()}/d${normDelay(cell.delay)}`;
}
export function sameCell(a, b) {
    return cellKey(a) === cellKey(b);
}
