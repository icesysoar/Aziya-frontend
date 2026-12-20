// wq/ingest 执行器（alphas-db 的写入域，无画布 spec）
import { getHttpBase } from "../../lib/adapters/config.js";
import { ok, fail, pick } from "../../shared/exec-helpers.js";
import { buildLandingBatch, submitAlphaBatch } from "../../shared/alpha-landing.js";
export async function ingestExec(inputs, wv, ctx) {
    const asList = (x) => Array.isArray(x) ? x : [];
    const submittable = asList(inputs.submittable);
    const promising = asList(inputs.promising);
    const keepPromising = String(pick(inputs, wv, 'also_store_promising', 'true')) === 'true';
    const { batch, skipped } = buildLandingBatch([
        ['SUBMITTABLE', submittable],
        ['PROMISING', keepPromising ? promising : []],
    ]);
    if (!batch.length) {
        return ok({ ingested: [], skipped }, [
            `无可入库候选（submittable=${submittable.length} promising=${promising.length}${keepPromising ? '' : '，promising 按开关未收'}）`,
        ]);
    }
    let r;
    try {
        r = await submitAlphaBatch(getHttpBase(), batch, 'throw');
    }
    catch (e) {
        return fail(e.message);
    }
    const dup = batch.length - r.added;
    const added = r.addedRaw ?? '?';
    const total = r.totalRaw ?? '?';
    ctx?.log?.(`[WQ] 落库: 送 ${batch.length} 条 → 新增 ${added} 条（已存在 ${dup} 条）· 库内共 ${total} 条`);
    return ok({ ingested: batch, skipped }, [
        `落库完成：新增 ${added} / 送 ${batch.length}（已存在 ${dup} 条），库内共 ${total} 条`,
    ]);
}
