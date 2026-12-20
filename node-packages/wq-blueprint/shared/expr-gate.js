// 表达式语法门域（§7 迁移自 executors.ts）：screenForQueue 是入队判据本体，verifyExec 为旧 S3.5 留档
import { BRAIN_OPERATORS_BY_NAME, BRAIN_OPERATOR_NAMES, BRAIN_OPERATORS_EXTENDED_BY_NAME, BRAIN_EXTENDED_NAMES, BRAIN_ACCOUNT_BLOCKED, unnamedExtraArgs } from "./brain/valid-ops.js";
import { ok, pick, str } from "./exec-helpers.js";
/** 括号配对：三档共用的底座（在剥注释后的视图上判） */
export function parensBalance(body) {
    let depth = 0;
    for (const ch of body) {
        if (ch === '(')
            depth++;
        else if (ch === ')') {
            depth--;
            if (depth < 0)
                return { ok: false, extraRight: true, missing: 0, reason: '右括号多余' };
        }
    }
    return depth === 0 ? { ok: true } : { ok: false, extraRight: false, missing: depth, reason: `缺 ${depth} 个右括号` };
}
/** 逐算子判据：三档唯一底座；差异（查不查黑名单/扩展层/上限/具名）只由档位决定 */
export function checkCall(c, policy) {
    if (policy !== 'repair') {
        const blocked = BRAIN_ACCOUNT_BLOCKED[c.name];
        if (blocked)
            return { kind: 'blocked', name: c.name, why: blocked };
    }
    let op = BRAIN_OPERATORS_BY_NAME[c.name];
    let extended = false;
    if (!op && policy !== 'repair') {
        op = BRAIN_OPERATORS_EXTENDED_BY_NAME[c.name];
        extended = Boolean(op);
    }
    // 入队宽松档：核心/扩展都没有 ⇒ 放行它可能是新算子；其余档判未知
    if (!op)
        return policy === 'queue-lax' ? { kind: 'ok' } : { kind: 'unknown', name: c.name };
    const issues = [];
    const checkMax = policy.startsWith('syntax') || policy === 'repair';
    const checkNamed = policy.startsWith('syntax');
    if (c.args < op.min)
        issues.push({ type: 'min' });
    else {
        if (checkMax && op.max >= 0 && c.args > op.max)
            issues.push({ type: 'max' });
        if (checkNamed) {
            for (const bad of unnamedExtraArgs(op, c.argTexts))
                issues.push({ type: 'named', expected: bad.expected, index: bad.index });
        }
    }
    if (issues.length)
        return { kind: 'arity', name: c.name, op, issues };
    return extended ? { kind: 'extended', name: c.name, op } : { kind: 'ok', op };
}
/** repair 自检：复用统一判据，最严档（未知算子一律拒）；行为与原 repair/execute.ts 1:1 */
export function repairVariantOk(expr) {
    const s = String(expr);
    if (!s.trim())
        return { ok: false, why: '空表达式' };
    const bal = parensBalance(s);
    if (!bal.ok)
        return { ok: false, why: bal.extraRight ? '括号不配对（右括号多了）' : '括号不配对（左括号多了）' };
    for (const c of scanCalls(s)) {
        const v = checkCall(c, 'repair');
        if (v.kind === 'unknown')
            return { ok: false, why: `未知算子: ${v.name}` };
        if (v.kind === 'arity') {
            const msgs = v.issues.map((it) => it.type === 'min'
                ? `${v.name} 参数不足（签名 ${v.op.sig}，需≥${v.op.min}，实际 ${c.args}）`
                : it.type === 'max'
                    ? `${v.name} 参数过多（签名 ${v.op.sig}，上限 ${v.op.max}，实际 ${c.args}）`
                    : `${v.op.name} 的第 ${Number(it.index) + 1} 个实参必须写成 ${it.expected}…（签名 ${v.op.sig}）`);
            return { ok: false, why: msgs.join('；') };
        }
    }
    return { ok: true };
}
export function screenForQueue(expr, strict = true) {
    const raw = str(expr);
    if (!raw.trim())
        return { ok: false, reason: '空表达式' };
    const body = stripFastExprComments(raw);
    if (!body.trim())
        return { ok: false, reason: '空表达式（剥注释后无有效内容）' };
    const bal = parensBalance(body);
    if (!bal.ok)
        return { ok: false, reason: `括号不配对（${bal.reason}）` };
    const calls = scanCalls(body);
    // 一个调用都没有 ⇒ 那不是表达式（整条只有注释、或只是个词），入池会在平台编译失败并连坐同批。
    if (calls.length === 0)
        return { ok: false, reason: '不像表达式：一个算子调用都没有（整条只有注释、或只是个词）' };
    for (const c of calls) {
        const v = checkCall(c, strict ? 'queue-strict' : 'queue-lax');
        if (v.kind === 'blocked')
            return { ok: false, reason: `${v.name} 本账号实测不可用：${v.why}` };
        if (v.kind === 'unknown')
            return { ok: false, reason: `未知算子 ${v.name}（不在 BRAIN 算子目录内，会编译失败并连坐同批）` };
        if (v.kind === 'arity') {
            const it = v.issues[0];
            if (it && it.type === 'min')
                return { ok: false, reason: `${v.name} 参数不足（需 ≥${v.op.min}，实际 ${c.args}）` };
        }
    }
    return { ok: true, reason: '' };
}
export function stripFastExprComments(expr) {
    return expr.replace(/\/\*[\s\S]*?\*\//g, '').replace(/#.*/g, '');
}
/**
 * 扫出表达式里的每一个「调用」：标识符紧跟左括号 ⇒ 算子调用。
 * 参数个数按该括号作用域内的顶层逗号计（旧的 `op\(([^)]*)\)` 正则遇到嵌套括号会把
 * `ts_delta(rank(x), 5)` 的实参截断成 `rank(x` —— 越合法的嵌套越容易被误杀）。
 */
export function scanCalls(expr) {
    const out = [];
    for (let i = 0; i < expr.length;) {
        const ch = expr[i];
        if (/[a-z_]/i.test(ch)) {
            let j = i;
            while (j < expr.length && /[a-z0-9_]/i.test(expr[j]))
                j++;
            const name = expr.slice(i, j);
            let k = j;
            while (k < expr.length && expr[k] === ' ')
                k++;
            if (expr[k] === '(') {
                // 匹配这个左括号，数顶层逗号（并留下每个实参的原文：具名参数要靠它判）
                let depth = 0, args = 0, sawContent = false;
                const argTexts = [];
                let argFrom = k + 1;
                for (let m = k; m < expr.length; m++) {
                    const c = expr[m];
                    if (c === '(') {
                        depth++;
                        continue;
                    }
                    if (c === ')') {
                        depth--;
                        if (depth === 0) {
                            j = m + 1;
                            if (sawContent || expr.slice(argFrom, m).trim())
                                argTexts.push(expr.slice(argFrom, m).trim());
                            break;
                        }
                        continue;
                    }
                    if (depth === 1) {
                        if (c === ',') {
                            args++;
                            argTexts.push(expr.slice(argFrom, m).trim());
                            argFrom = m + 1;
                        }
                        if (!/\s/.test(c))
                            sawContent = true;
                    }
                }
                out.push({ name, args: sawContent ? args + 1 : 0, start: i, argTexts });
                // 继续从**左括号内侧**扫，而不是跳过整个实参区间：嵌套调用（group_rank(ts_corr(…), g)）
                // 里层也是算子，跳过去就等于内层的参数个数与拼写永远不被检查。
                i = k + 1;
                continue;
            }
            i = j;
            continue;
        }
        i++;
    }
    return out;
}
/**
 * 入队准入（2026-10-07）：一条表达式**进储存器之前**必须过的同步筛查。
 *
 * ★ 为什么储存器需要它（专家评审结论，Munger 的「反过来想」）：
 *   平台实测口径「**1 条坏条连坐 → 同批整单 CANCELLED，配额照扣**」（`SKILL.md` 第 82 行），
 *   而额度是**按条扣**的（`x-ratelimit-limit = 5000`，`brain/wq_refresh_quota.py:10`）。
 *   ⇒ 攒到 10 条一起发，其中 1 条字段不存在 ⇒ **浪费 10 条额度**。
 *   ⇒ 多操作员往池子里灌而无准入 = 规模化烧额度（实测命中率基线 0/7080 = 0.14%）。
 *   所以「填进来 → 先筛 → 合格的才入池」必须排在「攒够 → 发射」**之前**。
 *
 * ⚠️ **诚实边界（这一条不能含糊）**：这里只能做**同步**筛查 ——
 *   括号配对 / 算子是否在目录内 / 参数个数。**字段在该区域是否真实存在**要打平台的
 *   `data-fields` 才答得出来，那是异步的，而 `launcherExec` 是同步函数 ⇒ 做不到。
 *   字段级预检仍发生在两处：① 面板填入时（前端可异步查）；② 发射前
 *   （`wq/digging` 的 `preflight_fields` 旋钮，已实现）。**本函数不是完整准入。**
 *
 * 它是 `verifyExec` 判据的**准入子集**（同源工具函数）。不是同一条代码路径 ——
 *   `verifyExec` 要产出 verified/rejects/warnings 三份名单与目录外算子降级，逻辑更全。
 *   两者的一致性由锁 `wq-launcher-admission.test.ts` 钉住（同一批坏样本跑两遍比对结论），
 *   **verifyExec 加了新的拒因时那条锁会红** ⇒ 不会出现「门里拒了、池里却收了」。
 */
export function nearestSigs(unknown) {
    const out = [];
    for (const name of [...new Set(unknown)]) {
        const direct = BRAIN_OPERATORS_BY_NAME[name];
        if (direct) {
            out.push(direct.sig);
            continue;
        }
        // 常见错拼：ts_argmax ↔ ts_arg_max（下划线丢失/多出）
        const norm = name.replace(/_/g, '');
        const hit = Object.values(BRAIN_OPERATORS_BY_NAME).find((o) => o.name.replace(/_/g, '') === norm);
        out.push(hit ? `${name} → ${hit.sig}` : `${name} 不在平台算子目录内`);
    }
    return out;
}
/** 挖掘会话的投测设置（单批与攒批逐批共用一份口径，避免两处构造 payload 判据分叉） */
export function verifyExec(inputs, wv, ctx) {
    const raw = inputs?.exprs;
    const exprs = Array.isArray(raw) ? raw : [];
    // strict_mode 是这个面板上一直存在的开关，此前 verifyExec 从不读它（标了却不生效的旋钮
    // 就是界面假话）。语义定死：true（缺省）= 未知算子直接拒；false = 只拦结构性错误，
    // 未知算子降级为警告放进 verified，让调用方先看到表达式能跑再说。
    const strict = str(pick(inputs, wv, 'strict_mode'), 'true') !== 'false';
    const verified = [];
    const rejects = [];
    const warnings = [];
    for (const item of exprs) {
        const expr = str(item.expr);
        if (!expr.trim()) {
            rejects.push({ expr, error: '空表达式' });
            continue;
        }
        // 先剥注释再判（老 expr_validator 同款，第 1 批校准）：注释里的 `op(` 不是调用、
        // 注释里的括号不参与配对 —— 否则带注释的表达式会被误杀。
        const body = stripFastExprComments(expr);
        if (!body.trim()) {
            rejects.push({ expr, error: '空表达式（剥注释后无有效内容）' });
            continue;
        }
        // 括号配对（在剥注释后的视图上判；产出仍带原文）
        if (!parensBalance(body).ok) {
            rejects.push({ expr, error: '括号不配对' });
            continue;
        }
        const calls = scanCalls(body);
        // ★ 与 `screenForQueue` 同一条判据：一个调用都没有 ⇒ 那不是表达式。
        //   FASTEXPR 没有 `//` 行注释（stripFastExprComments 只认 /* */ 与 #），
        //   所以「整条只有注释」会走到这里；若不拒，语法门会放它进池，
        //   然后在平台上编译失败并**连坐同批**（额度照扣）。
        if (calls.length === 0) {
            rejects.push({ expr, error: '不像表达式：一个算子调用都没有（整条只有注释、或只是个词）' });
            continue;
        }
        const unknown = [];
        const extendedHits = new Set();
        const arityErr = [];
        for (const c of calls) {
            const v = checkCall(c, strict ? 'syntax-strict' : 'syntax-lax');
            if (v.kind === 'blocked') {
                rejects.push({ expr, error: `${v.name} 本账号实测不可用：${v.why}` });
                continue;
            }
            if (v.kind === 'unknown') {
                unknown.push(v.name);
                continue;
            }
            if (v.kind === 'extended')
                extendedHits.add(v.name);
            if (v.kind === 'arity') {
                for (const it of v.issues) {
                    arityErr.push(it.type === 'min'
                        ? `${v.name} 参数不足（签名 ${v.op.sig}，需 ≥${v.op.min}，实际 ${c.args}）`
                        : it.type === 'max'
                            ? `${v.name} 参数过多（签名 ${v.op.sig}，上限 ${v.op.max}，实际 ${c.args}）`
                            : `${v.op.name} 的第 ${Number(it.index) + 1} 个实参必须写成 ${it.expected}…（签名 ${v.op.sig}；平台按位置传会判「Invalid number of inputs」）`);
                }
            }
        }
        if (arityErr.length) {
            rejects.push({ expr, error: arityErr.join('；') });
            continue;
        }
        if (unknown.length) {
            const tip = `未知算子: ${[...new Set(unknown)].join(', ')}`;
            if (strict) {
                rejects.push({
                    expr,
                    error: `${tip}（核心算子目录 ${BRAIN_OPERATOR_NAMES.size} 件 + 扩展层 ${BRAIN_EXTENDED_NAMES.size} 件都不认识；相近的合法签名：${nearestSigs(unknown).join(' / ')}）`,
                });
                continue;
            }
            warnings.push({ expr, warning: `${tip} —— strict_mode=false 已放行，真投前仍需平台侧确认` });
        }
        if (extendedHits.size) {
            warnings.push({
                expr,
                warning: `目录外算子: ${[...extendedHits].join(', ')} —— 老项目 AST 目录与平台文档语料都认得，但不在本账号核心名单（${BRAIN_OPERATOR_NAMES.size} 件）内；其中 ts_min/ts_max 有编译失败实测（2026-10-01）。挖掘预检会按核心名单单独拦、不连坐好条；真投前建议先单条试跑`,
            });
        }
        verified.push({
            expr,
            family: str(item.family),
            claim: str(item.claim),
            operators: [...new Set(calls.map((c) => c.name))],
            operator_calls: calls.length,
            ...(extendedHits.size ? { extended_ops: [...extendedHits] } : {}),
            ...(warnings.length ? { syntax_warnings: warnings.filter((w) => w.expr === expr).map((w) => w.warning) } : {}),
            verified_at: new Date().toISOString(),
        });
    }
    ctx?.log?.(`[WQ] 语法门: ${verified.length} 过 / ${rejects.length} 拒（核心目录 ${BRAIN_OPERATOR_NAMES.size} 件 + 扩展层 ${BRAIN_EXTENDED_NAMES.size} 件，strict=${strict}）`);
    return ok({ verified, rejects, warnings }, [`语法门 ${verified.length}/${exprs.length} 通过`]);
}
/** 未知算子时给最近的合法签名，别只说「未知」让人去猜拼写 */
export function exprFieldNames(expr) {
    const out = [];
    for (const m of String(expr).matchAll(/[a-zA-Z_][a-zA-Z0-9_]*/g)) {
        const tok = m[0];
        if (BRAIN_OPERATOR_NAMES.has(tok) || BRAIN_OPERATOR_NAMES.has(tok.toLowerCase()))
            continue;
        if (BRAIN_EXTENDED_NAMES.has(tok) || BRAIN_EXTENDED_NAMES.has(tok.toLowerCase()))
            continue;
        if (GROUP_ARGS.has(tok.toLowerCase()))
            continue;
        if (/^[A-Z]$/.test(tok))
            continue; // 单字母大写多为常量/占位
        if (!out.includes(tok))
            out.push(tok);
    }
    return out;
}
/**
 * 本地 Alpha 库（`GET /api/wq/alphas`）—— 这是 scope 自己文档里点名的 alpha_registry 落点。
 * 走既有的 wq-db 端点：不新增 `/api/wq/*`（T-10 把那张面冻成「只许减」），
 * 且与 wq/digging 同一条「只跟后端说话」的路 ⇒ 浏览器宿主与 Node 宿主同形。
 * 拿不到就回 null，调用方按「没有种子」如实处理，不拿空数组冒充「库里是空的」。
 */
export const GROUP_ARGS = new Set(['industry', 'subindustry', 'market', 'exchange', 'sector', 'country', 'region']);
