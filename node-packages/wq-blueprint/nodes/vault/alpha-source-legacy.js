// wq/alpha-source 留档（并入 vault，仅旧图/测试参考）
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { ok, fail, pick } from "../../shared/exec-helpers.js";
export async function alphaSourceExec(inputs, wv, ctx) {
    const limit = num(pick(inputs, wv, 'limit'), 500);
    let res;
    try {
        res = await fetch(getHttpBase() + '/api/wq/alphas', { headers: authHeaders() });
    }
    catch (e) {
        return fail(`读取 Alpha 库失败（${getHttpBase()} 不可达）：${e.message}`);
    }
    if (!res.ok)
        return fail(`读取 Alpha 库失败（HTTP ${res.status}）`);
    const data = (await res.json().catch(() => ({})));
    const alphas = Array.isArray(data.alphas) ? data.alphas : [];
    const capped = limit && limit > 0 ? alphas.slice(0, limit) : alphas;
    ctx?.log?.(`[WQ] 读取阿尔法数据库：${capped.length}/${alphas.length} 条候选（limit=${limit}）`);
    return ok({ DOCS: capped, COUNT: capped.length }, [`读取阿尔法数据库：${capped.length} 条候选（库内共 ${alphas.length}）`]);
}
/** `wq/*` 全族执行器表（index.ts 适配器注册源；型数由本表键数自身决定，别处不再抄一遍） */
